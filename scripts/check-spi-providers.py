#!/usr/bin/env python3
"""Fail the build if a surviving jar's SPI declarations name a class that no
surviving jar provides.

The jar-extract stages prune whole jars (Redis stack, PostgreSQL driver, veraPDF,
onnxruntime, Netty, spring-messaging). If a future prune removes the jar carrying
a provider named by a surviving jar's META-INF/services/<iface>, ServiceLoader
throws ServiceConfigurationError at first use in production -- a build-time
decision surfacing at runtime. This is the build-time mirror. Read-only.

Checks (hard fail):
  META-INF/services/*        strict binary-name lookup, as ServiceLoader does
  META-INF/spring/...AutoConfiguration.imports
                             nested-tolerant lookup, as ClassUtils.forName does
Warn only:
  META-INF/spring.factories values -- they name optional implementations by
  design, and spring-aop ships one stale entry today.

Not checked: module-info `provides` (runtime is -cp, where module-info is
ignored), and constant-pool references (2k+ legitimately-absent optional refs).

Usage: check-spi-providers.py <layers-dir>
"""

import re
import sys
import zipfile
from pathlib import Path

SVC_RE = re.compile(r"^(?:META-INF/versions/(\d+)/)?META-INF/services/(.+)$")
VER_RE = re.compile(r"^META-INF/versions/(\d+)/(.*\.class)$")
IMPORTS = "META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports"
JDK_OK = ("java.", "jdk.", "sun.", "com.sun.")  # bootstrap-resolvable; javax.* excluded on purpose
RUNTIME = 25


def is_multi_release(z: zipfile.ZipFile) -> bool:
    try:
        raw = z.read("META-INF/MANIFEST.MF").decode("utf-8", "replace")
    except KeyError:
        return False
    raw = re.sub(r"\r?\n ", "", raw)  # unfold continuations
    return bool(re.search(r"(?im)^Multi-Release:\s*true\s*$", raw))


def nested_paths(fqcn: str):
    parts = fqcn.split(".")
    for i in range(len(parts), 0, -1):
        yield "/".join(parts[:i]) + "".join("$" + p for p in parts[i:]) + ".class"


def main() -> int:
    root = Path(sys.argv[1])
    jars = sorted(root.rglob("*.jar"))
    if not jars:
        print(f"spi-check: no jars under {root} -- wrong path?", file=sys.stderr)
        return 1

    index: set[str] = set()
    for p in root.rglob("*.class"):  # loose classes (spring-boot-loader layer)
        rel = p.relative_to(root).parts
        if len(rel) > 1:
            index.add("/".join(rel[1:]))

    services: list[tuple[str, str, str]] = []
    imports: list[tuple[str, str, str]] = []
    factories: list[tuple[str, str, str]] = []
    for jar in jars:
        try:
            z = zipfile.ZipFile(jar)
        except zipfile.BadZipFile:
            print(f"spi-check: unreadable jar {jar}", file=sys.stderr)
            return 1
        with z:
            mr = None  # lazy: read manifest only if versions/ present
            for name in z.namelist():
                if not name.endswith(".class"):
                    continue
                index.add(name)
                m = VER_RE.match(name)
                if m:
                    if mr is None:
                        mr = is_multi_release(z)
                    if mr and int(m.group(1)) <= RUNTIME:
                        index.add(m.group(2))
            for name in z.namelist():
                m = SVC_RE.match(name)
                if m and not name.endswith("/"):
                    if m.group(1) and int(m.group(1)) > RUNTIME:
                        continue
                    for line in z.read(name).decode("utf-8", "replace").splitlines():
                        prov = line.split("#")[0].strip().lstrip("\ufeff")
                        if prov:
                            services.append((f"{jar.name}!{name}", name, prov))
                elif name == IMPORTS:
                    for line in z.read(name).decode("utf-8", "replace").splitlines():
                        prov = line.split("#")[0].strip()
                        if prov:
                            imports.append((f"{jar.name}!{name}", IMPORTS, prov))
                elif name == "META-INF/spring.factories":
                    txt = re.sub(r"\\\r?\n", "", z.read(name).decode("utf-8", "replace"))
                    for line in txt.splitlines():
                        line = line.strip()
                        if line and not line.startswith("#") and "=" in line:
                            key, vals = line.split("=", 1)
                            for prov in (v.strip() for v in vals.split(",")):
                                if prov:
                                    factories.append((f"{jar.name}!{name}", key.strip(), prov))

    missing: list[str] = []
    for origin, iface, prov in services:  # strict: ServiceLoader uses binary names
        if not prov.startswith(JDK_OK) and prov.replace(".", "/") + ".class" not in index:
            missing.append(
                f"MISSING provider {prov} for service {iface.rsplit('/', 1)[-1]} declared in {origin}"
            )
    for origin, _, prov in imports:  # tolerant: Spring resolves X.Y.Inner
        if not any(path in index for path in nested_paths(prov)):
            missing.append(f"MISSING auto-configuration {prov} declared in {origin}")
    for origin, key, prov in factories:  # warn only
        if not any(path in index for path in nested_paths(prov)):
            print(f"WARN factories value {prov} (key {key}) declared in {origin} not on classpath")

    print(
        f"spi-check: {len(jars)} jars, {len(index)} classes, "
        f"{len(services)} service providers, {len(imports)} auto-config imports"
    )
    for line in sorted(missing):
        print(line, file=sys.stderr)
    if missing:
        print(
            "spi-check: a prune orphaned the provider(s) above -- "
            "restore the providing jar or drop the prune",
            file=sys.stderr,
        )
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
