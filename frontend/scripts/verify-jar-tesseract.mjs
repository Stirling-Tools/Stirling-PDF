#!/usr/bin/env node
// Fails the build when the staged backend jar lacks the Tesseract natives for a
// target platform. Without them the app still starts, but with OCR disabled.
//
// Usage: verify-jar-tesseract.mjs <libsDir> <all|csv of JPDFium platforms>
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Must stay in sync with jpdfiumToJavacpp in app/common/build.gradle. Platforms
// missing here (musl, windows-arm64) have no JavaCPP build and ship without OCR.
const JAVACPP_CLASSIFIERS = {
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-arm64",
  "darwin-x64": "macosx-x86_64",
  "darwin-arm64": "macosx-arm64",
  "windows-x64": "windows-x86_64",
};
const LIBRARIES = ["tesseract", "leptonica", "javacpp"];

const [libsDir, platformsArg] = process.argv.slice(2);
if (!libsDir || !platformsArg) {
  console.error("Usage: verify-jar-tesseract.mjs <libsDir> <platforms>");
  process.exit(1);
}

function zipDirectory(file) {
  const bytes = readFileSync(file);
  const end = bytes.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (end < 0) {
    console.error(`${file} is not a readable jar`);
    process.exit(1);
  }
  const size = bytes.readUInt32LE(end + 12);
  const offset = bytes.readUInt32LE(end + 16);
  return bytes.toString("latin1", offset, offset + size);
}

const jars = readdirSync(libsDir).filter((name) =>
  /^stirling-pdf-.*\.jar$/.test(name),
);
if (jars.length !== 1) {
  console.error(`Expected one backend jar in ${libsDir}, found ${jars.length}`);
  process.exit(1);
}

const platforms =
  platformsArg === "all"
    ? Object.keys(JAVACPP_CLASSIFIERS)
    : platformsArg.split(",").map((platform) => platform.trim());
const classifiers = platforms
  .map((platform) => JAVACPP_CLASSIFIERS[platform])
  .filter(Boolean);
const directory = zipDirectory(join(libsDir, jars[0]));
const missing = classifiers.flatMap((classifier) =>
  LIBRARIES.filter(
    (library) =>
      !new RegExp(`BOOT-INF/lib/${library}-[\\d.-]+-${classifier}\\.jar`).test(
        directory,
      ),
  ).map((library) => `${library} (${classifier})`),
);

if (missing.length > 0) {
  console.error(
    `${jars[0]} is missing Tesseract natives: ${missing.join(", ")}. ` +
      "OCR would be disabled in the desktop app; check tesseractPlatforms in app/common/build.gradle.",
  );
  process.exit(1);
}
console.log(
  classifiers.length > 0
    ? `${jars[0]} has the Tesseract natives for ${classifiers.join(", ")}`
    : `No Tesseract natives are published for ${platformsArg}; OCR will be disabled`,
);
