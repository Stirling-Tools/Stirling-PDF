#!/usr/bin/env node
// Stages the bootJar the desktop bundle expects under src-tauri/libs.
//
// tauri.conf.json bundles the whole libs/*.jar glob, so exactly one artifact
// must be present. The build's own version.properties names that artifact;
// scanning by mtime would be wrong because Gradle leaves an up-to-date bootJar
// output untouched, which lets a previously built jar look newer and get staged
// instead of the version that actually shipped.
//
// Usage: stage-backend-jar.mjs <sourceDir> <destDir> [version]
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [sourceDir, destDir, versionArg] = process.argv.slice(2);

const VERSION_PROPERTIES = "app/common/src/main/resources/version.properties";

function resolveVersion() {
  if (versionArg) return versionArg;
  if (!existsSync(VERSION_PROPERTIES)) {
    console.error(
      `Missing ${VERSION_PROPERTIES}; run the backend build or pass a version.`,
    );
    process.exit(1);
  }
  const match = readFileSync(VERSION_PROPERTIES, "utf8").match(
    /^version=(.+)$/m,
  );
  if (!match) {
    console.error(`No version= entry in ${VERSION_PROPERTIES}`);
    process.exit(1);
  }
  return match[1].trim();
}

const jarName = `stirling-pdf-${resolveVersion()}.jar`;
const source = join(sourceDir, jarName);

if (!existsSync(source)) {
  console.error(
    `Expected ${jarName} in ${sourceDir}; the backend build did not produce it.`,
  );
  process.exit(1);
}

mkdirSync(destDir, { recursive: true });
const staged = existsSync(destDir)
  ? readdirSync(destDir).filter((name) => /^stirling-pdf-.*\.jar$/.test(name))
  : [];
for (const name of staged) {
  rmSync(join(destDir, name), { force: true });
}
copyFileSync(source, join(destDir, jarName));
console.log(`Staged ${jarName} in ${destDir}`);

// Strip dead bytes from nested jars (signatures, versions/ trees, LVT) the way
// the Docker images already do — the desktop bundle otherwise ships them raw.
// Opt out with STIRLING_DESKTOP_SKIP_JAR_SURGERY=1. No python at all ships the
// unstripped jar with a warning; a surgery failure fails the build.
if (process.env.STIRLING_DESKTOP_SKIP_JAR_SURGERY !== "1") {
  const surgery = fileURLToPath(
    new URL("../../scripts/slim-fat-jar.py", import.meta.url),
  );
  const stagedJar = join(destDir, jarName);
  let ran = false;
  for (const python of ["python3", "python", "py"]) {
    const result = spawnSync(python, [surgery, stagedJar], {
      stdio: "inherit",
    });
    if (result.error?.code === "ENOENT") {
      continue;
    }
    if (result.status !== 0) {
      console.error(`Jar surgery failed via ${python}; aborting staging.`);
      process.exit(1);
    }
    ran = true;
    break;
  }
  if (!ran) {
    console.warn(
      "No python3/python/py found; staged jar was NOT surgared. " +
        "Install python3 or set STIRLING_DESKTOP_SKIP_JAR_SURGERY=1 to silence.",
    );
  }
}
