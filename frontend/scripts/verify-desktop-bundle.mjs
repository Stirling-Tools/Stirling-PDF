#!/usr/bin/env node
// Guards desktop builds against a wrong-flavor/stale backend JAR, a stale JRE,
// or a missing native runtime. Runs both from `desktop:jlink` after staging and
// from Tauri's beforeBuildCommand, so a direct `npx tauri build` cannot bypass
// it.
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import path from "node:path";

// Keep in sync with .taskfiles/desktop.yml (JLINK_MODULES / JLINK_LOCALES / REQUIRED_JAVA).
const REQUIRED_JAVA = 25;
const REQUIRED_MODULES =
  "java.base,java.compiler,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.prefs,java.rmi,java.scripting,java.security.jgss,java.security.sasl,java.sql,java.transaction.xa,java.xml,java.xml.crypto,jdk.crypto.ec,jdk.crypto.cryptoki,jdk.unsupported,jdk.dynalink,jdk.charsets,jdk.localedata".split(
    ",",
  );
const REQUIRED_LOCALES =
  "ar,az,bg,bo,ca,cs,da,de,el,en,es,eu,fa,fr,ga,gl,hi,hr,hu,id,it,ja,ko,ml,nl,no,pl,pt,ro,ru,sk,sl,sr,sv,th,tr,uk,vi,zh";

const TESSERACT_CLASSIFIERS = {
  "darwin-arm64": "macosx-arm64",
  "darwin-x64": "macosx-x86_64",
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-arm64",
  "linux-musl-x64": null,
  "linux-musl-arm64": null,
  "windows-x64": "windows-x86_64",
  "windows-arm64": null,
};

const frontendDir = path.resolve(import.meta.dirname, "..");
const libsDir = path.join(frontendDir, "src-tauri", "libs");
const jreDir = path.join(frontendDir, "src-tauri", "runtime", "jre");
const releasePath = path.join(jreDir, "release");
const specPath = path.join(jreDir, ".stirling-jlink-spec");

function fail(message) {
  console.error(`FATAL: desktop bundle check failed: ${message}`);
  process.exit(1);
}

// Minimal ZIP central-directory reader: enough for entry names on bootJar
// archives (including ZIP64), with no unzip dependency on Windows.
function zipEntries(file) {
  const size = statSync(file).size;
  const fd = openSync(file, "r");
  try {
    const tailLen = Math.min(size, 65557 + 20);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("end of central directory not found");

    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);

    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locator = eocd - 20;
      if (locator < 0 || tail.readUInt32LE(locator) !== 0x07064b50) {
        throw new Error("ZIP64 locator not found");
      }
      const z64Offset = Number(tail.readBigUInt64LE(locator + 8));
      const z64 = Buffer.alloc(56);
      readSync(fd, z64, 0, z64.length, z64Offset);
      if (z64.readUInt32LE(0) !== 0x06064b50) {
        throw new Error("ZIP64 end of central directory not found");
      }
      count = Number(z64.readBigUInt64LE(32));
      cdSize = Number(z64.readBigUInt64LE(40));
      cdOffset = Number(z64.readBigUInt64LE(48));
    }

    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const entries = [];
    let pos = 0;
    for (let i = 0; i < count; i++) {
      if (pos + 46 > cd.length || cd.readUInt32LE(pos) !== 0x02014b50) {
        throw new Error("invalid central directory entry");
      }
      const nameLen = cd.readUInt16LE(pos + 28);
      const extraLen = cd.readUInt16LE(pos + 30);
      const commentLen = cd.readUInt16LE(pos + 32);
      entries.push(cd.toString("utf8", pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

function readRelease() {
  if (!existsSync(releasePath)) {
    fail(
      `missing JRE release file at ${releasePath}; run 'task desktop:jlink'`,
    );
  }
  return readFileSync(releasePath, "utf8");
}

function checkJre() {
  const release = readRelease();
  const version = release.match(/JAVA_VERSION="?(\d+)/);
  const major = version ? Number(version[1]) : 0;
  if (!major || major < REQUIRED_JAVA) {
    fail(
      `bundled JRE is Java ${major || "unknown"}, app requires Java ${REQUIRED_JAVA}`,
    );
  }

  const modulesMatch = release.match(/^MODULES="([^"]*)"/m);
  const modules = new Set(
    (modulesMatch?.[1] ?? "").split(/\s+/).filter(Boolean),
  );
  const missing = REQUIRED_MODULES.filter((module) => !modules.has(module));
  if (missing.length > 0) {
    fail(`JRE is missing modules: ${missing.join(", ")}`);
  }

  if (!existsSync(specPath)) {
    fail(`JRE has no jlink config stamp at ${specPath}`);
  }
  let spec;
  try {
    spec = JSON.parse(readFileSync(specPath, "utf8"));
  } catch {
    fail(`unreadable jlink config stamp at ${specPath}`);
  }
  if (
    spec.java !== String(REQUIRED_JAVA) ||
    spec.modules !== REQUIRED_MODULES.join(",") ||
    spec.locales !== REQUIRED_LOCALES
  ) {
    fail("JRE was built with different jlink modules or locales");
  }
}

function checkJar() {
  if (!existsSync(libsDir)) {
    fail(`missing libs directory ${libsDir}; run 'task desktop:jlink:jar'`);
  }
  const jars = readdirSync(libsDir).filter((name) => name.endsWith(".jar"));
  if (jars.length !== 1) {
    fail(
      `expected exactly one backend jar in ${libsDir}, found ${jars.length}: ${jars.join(", ") || "none"}`,
    );
  }
  if (!/^stirling-pdf-.*\.jar$/.test(jars[0])) {
    fail(`unexpected desktop jar name: ${jars[0]}`);
  }

  const jarPath = path.join(libsDir, jars[0]);
  const entries = zipEntries(jarPath);
  const entrySet = new Set(entries);

  if (
    entries.some((entry) =>
      /^BOOT-INF\/lib\/proprietary[^/]*\.jar$/.test(entry),
    ) ||
    entries.some((entry) =>
      entry.startsWith("BOOT-INF/classes/stirling/software/proprietary/"),
    )
  ) {
    fail(
      `${jars[0]} is not the core desktop flavor (proprietary content found)`,
    );
  }

  if (entries.some((entry) => /^BOOT-INF\/lib\/jpdfium-natives-/.test(entry))) {
    fail(`${jars[0]} still bundles JPDFium natives inside the JAR`);
  }

  if (entrySet.has("BOOT-INF/classes/static/samples/Sample.pdf")) {
    fail(`${jars[0]} still carries the duplicate backend-only sample PDF`);
  }

  const platforms = new Set();
  for (const entry of entries) {
    const match = entry.match(
      /^BOOT-INF\/lib\/jpdfium-licenses-(.+)-(\d[^/]*)\.jar$/,
    );
    if (match) platforms.add(match[1]);
  }
  if (platforms.size === 0) {
    fail(`cannot determine JPDFium native platforms from ${jars[0]}`);
  }
  const classifiers = new Set();
  for (const platform of platforms) {
    if (!(platform in TESSERACT_CLASSIFIERS)) {
      fail(`unknown JPDFium platform '${platform}' in ${jars[0]}`);
    }
    const classifier = TESSERACT_CLASSIFIERS[platform];
    if (classifier) classifiers.add(classifier);
  }
  for (const classifier of classifiers) {
    for (const artifact of ["tesseract", "leptonica", "javacpp"]) {
      if (
        !entries.some((entry) =>
          new RegExp(`^BOOT-INF/lib/${artifact}-.*-${classifier}\\.jar$`).test(
            entry,
          ),
        )
      ) {
        fail(
          `missing ${artifact} ${classifier} native jar in ${jars[0]} for platform(s) ${[...platforms].join(",")}`,
        );
      }
    }
  }

  for (const platform of platforms) {
    if (platform.startsWith("windows-")) {
      const manifest = path.join(jreDir, "bin", "jpdfium-natives.txt");
      if (!existsSync(manifest)) {
        fail(`missing staged JPDFium native manifest at ${manifest}`);
      }
      const libs = readFileSync(manifest, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (libs.length === 0) {
        fail(`empty JPDFium native manifest at ${manifest}`);
      }
      for (const lib of libs) {
        if (!existsSync(path.join(jreDir, "bin", lib))) {
          fail(`missing staged JPDFium native ${lib} in JRE bin`);
        }
      }
    } else {
      const dir = path.join(jreDir, "natives", platform);
      if (!existsSync(dir) || readdirSync(dir).length === 0) {
        fail(`missing staged JPDFium natives for ${platform} at ${dir}`);
      }
    }
  }

  console.log(
    `Desktop bundle verified: ${jars[0]}, Tesseract ${[...classifiers].join(", ") || "none"}, JRE modules/locales current, JPDFium natives staged for ${[...platforms].join(", ")}`,
  );
}

checkJre();
checkJar();
