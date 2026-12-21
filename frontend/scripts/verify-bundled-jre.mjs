// Fail the desktop build if the bundled jlink runtime is older than the Java
// version the app JAR is compiled for. A too-old runtime ships happily today
// (the jlink task short-circuits on a stale runtime/jre, and nothing checks the
// version), then dies at launch with UnsupportedClassVersionError -> the
// backend never starts and every tool shows "backend offline".
//
// Reads JAVA_VERSION from the jlink `release` file (always present in a jlink
// output) so it needs no shell and behaves identically on Windows/macOS/Linux.
//
// Required major comes from REQUIRED_JAVA (wired from .taskfiles/desktop.yml,
// which mirrors build.gradle `modernJavaVersion`). Keep them in sync.
// Required modules/locales come from REQUIRED_MODULES/REQUIRED_LOCALES (the
// same values the runtime task passes), and the jlink config stamp must match.
// The runtime task reuses an existing runtime/jre when release and stamp say it
// is current; without this check a stale JRE built before jdk.charsets,
// jdk.localedata or the locale trim ships silently.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const required = Number(process.env.REQUIRED_JAVA ?? "25");
const requiredModules = (process.env.REQUIRED_MODULES ?? "")
  .split(",")
  .map((module) => module.trim())
  .filter(Boolean);
const requiredLocales = (process.env.REQUIRED_LOCALES ?? "").trim();
const releasePath = process.argv[2] ?? "runtime/jre/release";

let raw;
try {
  raw = readFileSync(releasePath, "utf8");
} catch (err) {
  console.error(
    `FATAL: cannot read bundled JRE release file at "${releasePath}": ${err.message}. ` +
      `Is the runtime built? Run 'task desktop:jlink'.`,
  );
  process.exit(1);
}

const match = raw.match(/JAVA_VERSION="?(\d+)/);
const major = match ? Number(match[1]) : 0;

console.log(
  `Bundled JRE major: ${major || "unknown"} (required >= ${required})`,
);

if (!major || major < required) {
  console.error(
    `FATAL: bundled runtime/jre is Java ${major || "unknown"} but the app JAR requires ` +
      `Java ${required}. Run 'task desktop:jlink:clean' and rebuild with JDK ${required} active ` +
      `(check 'java -version' / JAVA_HOME).`,
  );
  process.exit(1);
}

if (requiredModules.length > 0 || requiredLocales) {
  const specPath = path.join(path.dirname(releasePath), ".stirling-jlink-spec");
  if (!existsSync(specPath)) {
    console.error(
      `FATAL: bundled runtime/jre has no jlink config stamp (${specPath}); ` +
        "run 'task desktop:jlink:clean' and rebuild the runtime.",
    );
    process.exit(1);
  }
  const spec = JSON.parse(readFileSync(specPath, "utf8"));
  if (
    spec.java !== String(required) ||
    spec.modules !== requiredModules.join(",") ||
    (requiredLocales && spec.locales !== requiredLocales)
  ) {
    console.error(
      "FATAL: bundled runtime/jre was built with different jlink modules or locales; " +
        "run 'task desktop:jlink:clean' and rebuild the runtime.",
    );
    process.exit(1);
  }
}

if (requiredModules.length > 0) {
  const modulesMatch = raw.match(/^MODULES="([^"]*)"/m);
  const present = new Set(
    (modulesMatch?.[1] ?? "").split(/\s+/).filter(Boolean),
  );
  const missing = requiredModules.filter((module) => !present.has(module));
  if (missing.length > 0) {
    console.error(
      `FATAL: bundled runtime/jre is missing required modules: ${missing.join(", ")}. ` +
        "Run 'task desktop:jlink:clean' and rebuild the JBR runtime.",
    );
    process.exit(1);
  }
  console.log(
    `Bundled JRE includes all ${requiredModules.length} required modules`,
  );
}
