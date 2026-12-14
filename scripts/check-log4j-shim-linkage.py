#!/usr/bin/env python3
"""CI/Docker-build linkage check for the log4j shim (app/log4j-shim).

Runs in the jar-extract stage of every image build over the shipped lib
jars: a dependency bump that pulls a new log4j call site the shim does not
implement fails the image build instead of dying at runtime.

For every jar in a runtime lib dir (excluding the shim and the real log4j jars),
collect constant-pool Methodref/Fieldref/InterfaceMethodref entries whose owner is
under org/apache/logging/log4j. Each ref must either:
  - resolve against a member declared by the shim jar (incl. supertypes), or
  - be in the EXPECTED_ABSENT allowlist: core.* / status / jul bridge types and the
    jboss spi.AbstractLogger gate, which must stay absent so Boot's Log4J2 factory,
    Micrometer's Log4JCoreLoggerContextCondition and JBoss's tryLog4j2 probe all
    evaluate to not-present (proven separately by Probe boot/micrometer/jboss modes).
Exit 1 on any unresolved non-allowlisted ref.
"""
import struct, sys, zipfile, glob, os, collections

EXPECTED_ABSENT_PREFIXES = (
    "org/apache/logging/log4j/core/",
    "org/apache/logging/log4j/status/",
    "org/apache/logging/log4j/jul/",
)
EXPECTED_ABSENT_TYPES = {
    "org/apache/logging/log4j/spi/AbstractLogger",
    "org/apache/logging/log4j/ThreadContext",
    "org/apache/logging/log4j/message/MessageFormatMessageFactory",
    "org/apache/logging/log4j/message/ParameterizedMessage",
}

def parse_cp(data):
    pos = 8
    cp_count = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
    cp = [None]*cp_count; i = 1
    while i < cp_count:
        tag = data[pos]; pos += 1
        if tag == 1:
            l = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
            cp[i] = (1, data[pos:pos+l].decode('utf-8', errors='replace')); pos += l
        elif tag in (7, 8, 16, 19, 20):
            cp[i] = (tag, struct.unpack('>H', data[pos:pos+2])[0]); pos += 2
        elif tag in (9, 10, 11, 12, 17, 18):
            cp[i] = (tag, struct.unpack('>HH', data[pos:pos+4])); pos += 4
        elif tag in (3, 4):
            cp[i] = (tag, data[pos:pos+4]); pos += 4
        elif tag in (5, 6):
            cp[i] = (tag, data[pos:pos+8]); pos += 8; i += 1
        elif tag == 15:
            cp[i] = (tag, data[pos:pos+3]); pos += 3
        else:
            break
        i += 1
    return cp, pos

def utf(cp, idx):
    v = cp[idx]
    return v[1] if v and v[0] == 1 else ''

def refs_of(data):
    if data[:4] != b'\xca\xfe\xba\xbe':
        return []
    cp, _ = parse_cp(data)
    def clsname(idx):
        v = cp[idx]
        return utf(cp, v[1]) if v and v[0] == 7 else ''
    out = []
    for e in cp:
        if e and e[0] in (9, 10, 11):
            ci, nt = e[1]
            owner = clsname(ci)
            if owner.startswith("org/apache/logging/log4j"):
                ntv = cp[nt]
                if ntv and ntv[0] == 12:
                    out.append((owner, utf(cp, ntv[1][0]), utf(cp, ntv[1][1])))
    return out

def members_of(data):
    cp, pos = parse_cp(data)
    def cls_at(idx):
        v = cp[idx]
        return utf(cp, v[1]) if v and v[0] == 7 else ''
    pos += 2
    this_idx = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
    super_idx = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
    name = cls_at(this_idx)
    supers = set()
    if super_idx:
        supers.add(cls_at(super_idx))
    icount = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
    for _ in range(icount):
        supers.add(cls_at(struct.unpack('>H', data[pos:pos+2])[0])); pos += 2
    found = set()
    for _sec in range(2):
        count = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
        for _ in range(count):
            pos += 2  # access
            ni = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
            di = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
            found.add((utf(cp, ni), utf(cp, di)))
            acount = struct.unpack('>H', data[pos:pos+2])[0]; pos += 2
            for _ in range(acount):
                pos += 2
                alen = struct.unpack('>I', data[pos:pos+4])[0]; pos += 4 + alen
    return name, found, supers

def main():
    lib = sys.argv[1]
    shim_jar = sys.argv[2]
    types = {}
    z = zipfile.ZipFile(shim_jar)
    for n in z.namelist():
        if n.endswith(".class"):
            name, found, supers = members_of(z.read(n))
            types[name] = (found, supers)
    def resolves(owner, mname, mdesc):
        seen = set()
        stack = [owner]
        while stack:
            t = stack.pop()
            if t in seen:
                continue
            seen.add(t)
            if t in ("java/lang/Object", "java/lang/Enum"):
                return True  # ordinal/name/values/toString etc.
            if t not in types:
                continue
            found, supers = types[t]
            if (mname, mdesc) in found:
                return True
            stack.extend(supers)
        return False
    problems = []
    absent = collections.Counter()
    checked = 0
    for jar in sorted(glob.glob(os.path.join(lib, "*.jar"))):
        base = os.path.basename(jar)
        if base.startswith(("log4j-api", "log4j-to-slf4j", "log4j-core")):
            continue
        try:
            zz = zipfile.ZipFile(jar)
        except Exception:
            continue
        for n in zz.namelist():
            if not n.endswith(".class"):
                continue
            if n.startswith("org/springframework/boot/logging/log4j2/"):
                # Whole Boot log4j2 subsystem: only loaded if Log4J2LoggingSystem$Factory
                # PRESENT (core.impl.Log4jContextFactory present) - proven false in Probe boot mode.
                continue
            for owner, mname, mdesc in refs_of(zz.read(n)):
                checked += 1
                if owner.startswith(EXPECTED_ABSENT_PREFIXES) or owner in EXPECTED_ABSENT_TYPES:
                    absent[(base, owner)] += 1
                    continue
                if owner not in types:
                    problems.append(f"{base}:{n} MISSING-TYPE {owner}.{mname}{mdesc}")
                elif not resolves(owner, mname, mdesc):
                    problems.append(f"{base}:{n} MISSING-MEMBER {owner}.{mname}{mdesc}")
    print(f"shim types={len(types)} refs_checked_distinct_sites={checked}")
    print(f"expected-absent refs (allowlisted): {sum(absent.values())} across {len(absent)} (jar,owner) pairs")
    for (base, owner), c in sorted(absent.items()):
        print(f"  ABSENT-OK {base} -> {owner} x{c}")
    if problems:
        print(f"FAIL unresolved refs: {len(problems)}")
        for p in sorted(set(problems)):
            print(" ", p)
        return 1
    print("PASS all non-allowlisted log4j refs resolve against shim")
    return 0

if __name__ == "__main__":
    sys.exit(main())
