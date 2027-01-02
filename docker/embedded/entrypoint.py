"""Distroless entrypoint for the Stirling-PDF main image.

The runtime image has no shell, so this replaces the environment setup and
JVM launch from scripts/init.sh / scripts/init-without-ocr.sh. PUID/PGID
remapping cannot run without root; the image runs as the baked-in UID/GID
1000, which matches the default PUID/PGID pair.
"""

import glob
import os
import re
import shutil
import subprocess
import sys

JAVA = "/opt/java/openjdk/bin/java"
TESSDATA_SYSTEM = "/usr/share/tesseract-ocr/5/tessdata"
TESSDATA_MOUNT = "/usr/share/tessdata"
WORK_DIR = "/tmp/stirling-pdf"
PRIVATE_SHARED_DIRS = {
    "/",
    "/tmp",
    "/var",
    "/var/tmp",
    "/dev/shm",
    "/home",
    "/run",
    "/usr",
    "/etc",
    "/opt",
}
WRITABLE_MOUNTS = ("/configs", "/logs", "/customFiles", "/pipeline", "/storage")
FONT_CLASSPATH_ROOT = "/usr/share/fonts/truetype/stirling"
JEMALLOC_DEFAULT_CONF = "narenas:1,tcache:false,dirty_decay_ms:0,muzzy_decay_ms:0"
JEMALLOC_LIB_PATHS = (
    "/usr/lib/aarch64-linux-gnu/libjemalloc.so.2",
    "/usr/lib/x86_64-linux-gnu/libjemalloc.so.2",
    "/usr/lib/libjemalloc.so.2",
)
DEFAULT_JVM_OPTS = (
    "-XX:+ExitOnOutOfMemoryError -XX:+HeapDumpOnOutOfMemoryError "
    "-XX:HeapDumpPath=/tmp/stirling-pdf/heap_dumps -XX:+UnlockExperimentalVMOptions "
    "-XX:+UseShenandoahGC -XX:ShenandoahGCMode=generational "
    "-XX:ShenandoahGCHeuristics=adaptive -XX:ShenandoahUncommitDelay=1000 "
    "-XX:ShenandoahGuaranteedYoungGCInterval=10000 "
    "-XX:ShenandoahGuaranteedOldGCInterval=30000 -XX:+UseCompactObjectHeaders "
    "-XX:+UseStringDeduplication -XX:+ExplicitGCInvokesConcurrent "
    "-XX:ConcGCThreads={conc} -XX:ReservedCodeCacheSize=96m -XX:CICompilerCount=2 "
    "-XX:-UseBASE64Intrinsics -Dspring.threads.virtual.enabled=true -Djava.awt.headless=true"
)


def log(message):
    print(message, file=sys.stderr, flush=True)


def detect_container_memory_mb():
    mem_bytes = ""
    no_cgroup_limit = False
    try:
        with open("/sys/fs/cgroup/memory.max", encoding="utf-8") as fh:
            mem_bytes = fh.read().strip()
        if mem_bytes == "max":
            mem_bytes = ""
            no_cgroup_limit = True
    except OSError:
        pass
    if not mem_bytes:
        try:
            with open(
                "/sys/fs/cgroup/memory/memory.limit_in_bytes", encoding="utf-8"
            ) as fh:
                mem_bytes = fh.read().strip()
            if len(mem_bytes) >= 19:
                mem_bytes = ""
                no_cgroup_limit = True
        except OSError:
            pass
    if not mem_bytes:
        try:
            with open("/proc/meminfo", encoding="utf-8") as fh:
                for line in fh:
                    if line.startswith("MemTotal:"):
                        kb = int(line.split()[1])
                        mem_bytes = str(kb * 1024)
                        break
        except (OSError, ValueError, IndexError):
            mem_bytes = ""
        if mem_bytes and no_cgroup_limit:
            log(
                "No container memory limit set; sizing from host RAM "
                f"({int(mem_bytes) // 1048576}MB). Set mem_limit / -m to cap it."
            )
    try:
        if mem_bytes and int(mem_bytes) > 0:
            return int(mem_bytes) // 1048576
    except ValueError:
        pass
    return 0


def compute_dynamic_memory(mem_mb):
    if mem_mb <= 0:
        return 2, 70, 512
    if mem_mb <= 512:
        initial, max_ram, max_meta = 2, 55, 256
    elif mem_mb <= 1024:
        initial, max_ram, max_meta = 2, 60, 384
    elif mem_mb <= 2048:
        initial, max_ram, max_meta = 2, 65, 512
    elif mem_mb <= 4096:
        initial, max_ram, max_meta = 2, 70, 512
    else:
        initial, max_ram, max_meta = 2, 70, 768
    log(
        f"Container memory {mem_mb}MB: InitialRAM={initial}%, "
        f"MaxRAM={max_ram}%, MaxMeta={max_meta}m"
    )
    return initial, max_ram, max_meta


def available_cpus():
    try:
        return len(os.sched_getaffinity(0))
    except (AttributeError, OSError):
        return os.cpu_count() or 2


def probe_compact_headers():
    env = {
        k: v
        for k, v in os.environ.items()
        if k not in ("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS")
    }
    try:
        result = subprocess.run(
            [JAVA, "-XX:+UseCompactObjectHeaders", "-version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
            check=False,
        )
        return result.returncode == 0
    except OSError:
        return False


def resolve_java_tool_options(mem_mb, machine):
    initial, max_ram, max_meta = compute_dynamic_memory(mem_mb)
    memory_flags = (
        f"-XX:InitialRAMPercentage={initial} -XX:MaxRAMPercentage={max_ram} "
        f"-XX:MaxMetaspaceSize={max_meta}m"
    )
    cpus = available_cpus()
    if cpus >= 16:
        conc = 4
    elif cpus >= 8:
        conc = 3
    elif cpus >= 4:
        conc = 2
    else:
        conc = 1

    java_base = os.environ.get("JAVA_BASE_OPTS", "").strip()
    if not java_base:
        if os.environ.get("STIRLING_JVM_PROFILE"):
            log(
                "STIRLING_JVM_PROFILE is deprecated; use _JVM_OPTS or "
                "JAVA_BASE_OPTS instead"
            )
        jvm_opts = os.environ.get("_JVM_OPTS", "")
        if jvm_opts:
            stripped = re.sub(r"-XX:ConcGCThreads=\S*", "", jvm_opts)
            java_base = f"{stripped} -XX:ConcGCThreads={conc}"
        else:
            log("JAVA_BASE_OPTS and _JVM_OPTS unset; applying fallback defaults.")
            java_base = DEFAULT_JVM_OPTS.format(conc=conc)
        for pattern in (
            r"-XX:InitialRAMPercentage=\S*",
            r"-XX:MinRAMPercentage=\S*",
            r"-XX:MaxRAMPercentage=\S*",
            r"-XX:MaxMetaspaceSize=\S*",
            r"-XX:SharedArchiveFile=\S*",
            r"-Xshare:(?:auto|on|off)",
            r"-XX:AOTCache=\S*",
            r"-XX:AOTMode=\S*",
            r"-XX:AOTConfiguration=\S*",
        ):
            java_base = re.sub(pattern, "", java_base)
        java_base = f"{java_base} {memory_flags}"
    else:
        if "MaxRAMPercentage" not in java_base:
            java_base = f"{java_base} {memory_flags}"
            log("Appended dynamic memory flags to JAVA_BASE_OPTS")
        else:
            log("JAVA_BASE_OPTS already contains memory flags; keeping user values")

    if probe_compact_headers():
        if "UseCompactObjectHeaders" not in java_base:
            log(
                f"JVM supports Compact Object Headers ({machine}). "
                "Enabling Project Lilliput..."
            )
            java_base = f"{java_base} -XX:+UseCompactObjectHeaders"
    else:
        log(
            f"JVM does not support Compact Object Headers on {machine}. "
            "Skipping Project Lilliput flags."
        )

    java_base = re.sub(r"-XX:[+-]UseCompressedClassPointers", "", java_base)
    if os.environ.get("STIRLING_AOT_ENABLE", "false").lower() == "true":
        log(
            "AOT cache generation is not available in the distroless entrypoint; "
            "starting without the AOT cache."
        )
    java_base = " ".join(java_base.split())
    java_tool_options = f"{java_base} {os.environ.get('JAVA_CUSTOM_OPTS', '')}".strip()
    if "java.awt.headless" not in java_tool_options:
        java_tool_options = f"-Djava.awt.headless=true {java_tool_options}".strip()
    return java_tool_options


def merge_no_clobber(src, dst, strict=False):
    try:
        names = os.listdir(src)
    except OSError as exc:
        if strict:
            raise
        log(f"[init][warn] Skipping unreadable tessdata directory {src}: {exc}")
        return
    for name in names:
        source = os.path.join(src, name)
        target = os.path.join(dst, name)
        try:
            if os.path.islink(source) and os.path.isdir(source):
                # Symlinked directories can point at ancestors and recurse in cycles.
                continue
            if os.path.isdir(source):
                os.makedirs(target, exist_ok=True)
                merge_no_clobber(source, target, strict=strict)
            elif not os.path.exists(target):
                tmp = f"{target}.tmp-{os.getpid()}"
                try:
                    shutil.copy2(source, tmp)
                    os.replace(tmp, target)
                finally:
                    if os.path.lexists(tmp):
                        os.unlink(tmp)
        except OSError as exc:
            if strict:
                raise
            log(f"[init][warn] Skipping unusable tessdata entry {source}: {exc}")


def symlink_no_clobber(src, dst):
    for name in os.listdir(src):
        source = os.path.join(src, name)
        target = os.path.join(dst, name)
        if os.path.islink(source) and os.path.isdir(source):
            continue
        if os.path.isdir(source):
            os.makedirs(target, exist_ok=True)
            symlink_no_clobber(source, target)
        elif not os.path.lexists(target):
            os.symlink(os.path.abspath(source), target)


def clear_tree(path):
    if not os.path.lexists(path):
        return
    for root, _dirs, _files in os.walk(path):
        os.chmod(root, 0o700)
    shutil.rmtree(path)


def make_tree_read_only(path):
    for root, dirs, files in os.walk(path, topdown=False):
        for name in files:
            entry = os.path.join(root, name)
            if not os.path.islink(entry):
                os.chmod(entry, 0o444)
        for name in dirs:
            entry = os.path.join(root, name)
            if not os.path.islink(entry):
                os.chmod(entry, 0o555)
    os.chmod(path, 0o555)


def setup_tessdata():
    prefix = TESSDATA_SYSTEM
    try:
        mount_entries = (
            os.listdir(TESSDATA_MOUNT) if os.path.isdir(TESSDATA_MOUNT) else []
        )
    except OSError as exc:
        log(f"[init][warn] Could not read tessdata mount {TESSDATA_MOUNT}: {exc}")
        mount_entries = []

    if mount_entries:
        merged = os.path.join(WORK_DIR, "tessdata")
        log(f"Found user-mounted tessdata in {TESSDATA_MOUNT}, copying to {merged}")
        try:
            clear_tree(merged)
            os.makedirs(merged, exist_ok=True)
            if os.path.isdir(TESSDATA_SYSTEM):
                # Symlink packaged languages instead of copying them: the
                # overlay only needs writable space for user-mounted additions.
                # If linking fails, discard the overlay and fall back to the
                # intact packaged directory.
                symlink_no_clobber(TESSDATA_SYSTEM, merged)
            merge_no_clobber(TESSDATA_MOUNT, merged)
            # Read-only: this is an ephemeral per-container overlay, not the
            # persistent language store. A writable tessdata directory tells
            # the admin language API installs will survive, but writes here
            # vanish when the container is recreated. Keeping it non-writable
            # restores the base image's manual-install flow into the mount.
            make_tree_read_only(merged)
            prefix = merged
        except OSError as exc:
            log(
                f"[init][warn] Could not prepare merged tessdata in {merged}: {exc}; "
                f"using {TESSDATA_SYSTEM}"
            )
            try:
                clear_tree(merged)
            except OSError:
                pass
            prefix = TESSDATA_SYSTEM

    os.environ["TESSDATA_PREFIX"] = prefix
    log(f"[init][warn] Using TESSDATA_PREFIX={prefix}")


def setup_jemalloc():
    if os.environ.get("STIRLING_USE_JEMALLOC", "true") != "true":
        return
    lib = next((path for path in JEMALLOC_LIB_PATHS if os.path.isfile(path)), None)
    if not lib:
        log(
            "STIRLING_USE_JEMALLOC=true but libjemalloc.so.2 was not found; "
            "using the system allocator"
        )
        return
    os.environ.setdefault("MALLOC_CONF", JEMALLOC_DEFAULT_CONF)
    preload = os.environ.get("LD_PRELOAD", "")
    os.environ["LD_PRELOAD"] = f"{lib}:{preload}" if preload else lib
    log(f"Configured jemalloc ({lib}) with MALLOC_CONF={os.environ['MALLOC_CONF']}")


def setup_environment():
    machine = os.uname().machine
    lib_dirs = sorted(glob.glob("/usr/lib/*-linux-gnu"))
    if lib_dirs:
        lib_dir = lib_dirs[0]
        current = os.environ.get("LD_LIBRARY_PATH", "")
        if lib_dir not in current.split(":"):
            os.environ["LD_LIBRARY_PATH"] = (
                f"{lib_dir}:{current}" if current else lib_dir
            )

    os.environ["MALLOC_ARENA_MAX"] = "2"
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = "/dev/null"
    setup_jemalloc()

    path_entries = os.environ.get("PATH", "").split(":")
    if os.path.isdir("/opt/venv/bin") and "/opt/venv/bin" not in path_entries:
        os.environ["PATH"] = ":".join(["/opt/venv/bin"] + path_entries)

    py_tag = f"python{sys.version_info.major}.{sys.version_info.minor}"
    site = f"/opt/venv/lib/{py_tag}/site-packages"
    if os.path.isdir(site):
        current = os.environ.get("PYTHONPATH", "")
        if site not in current.split(":"):
            os.environ["PYTHONPATH"] = f"{site}:{current}" if current else site

    if not os.environ.get("VERSION_TAG"):
        try:
            with open("/etc/stirling_version", encoding="utf-8") as fh:
                os.environ["VERSION_TAG"] = fh.read().strip()
        except OSError:
            pass

    try:
        os.umask(int(os.environ.get("UMASK", "022"), 8))
    except ValueError:
        os.umask(0o022)

    for directory in (
        WORK_DIR,
        "/tmp/stirling-pdf/heap_dumps",
        "/logs",
        "/configs",
        "/configs/heap_dumps",
        "/configs/cache",
        "/customFiles",
        "/pipeline",
        "/storage",
    ):
        try:
            os.makedirs(directory, exist_ok=True)
        except OSError as exc:
            log(f"[init][warn] Could not prepare directory {directory}: {exc}")
            continue
        if directory in WRITABLE_MOUNTS and not os.access(directory, os.W_OK):
            log(
                f"[init][warn] Directory {directory} is not writable by UID "
                f"{os.getuid()}; create host bind mounts owned by 1000:1000 "
                "(e.g. sudo mkdir -p ... && sudo chown -R 1000:1000 ...)"
            )

    for private_dir in (
        WORK_DIR,
        os.environ.get("STIRLING_TEMPDIR") or "/tmp/stirling-files",
    ):
        resolved = os.path.realpath(private_dir)
        if resolved in PRIVATE_SHARED_DIRS:
            log(f"Not locking down shared dir {private_dir}")
            continue
        try:
            os.makedirs(private_dir, exist_ok=True)
            os.chmod(private_dir, 0o700)
        except OSError as exc:
            log(f"[init][warn] Could not prepare private directory {private_dir}: {exc}")

    xdg_runtime = f"/tmp/xdg-{os.getuid()}"
    try:
        os.makedirs(xdg_runtime, mode=0o700, exist_ok=True)
        os.chmod(xdg_runtime, 0o700)
    except OSError as exc:
        log(f"[init][warn] Could not prepare XDG runtime directory {xdg_runtime}: {exc}")
    os.environ["XDG_RUNTIME_DIR"] = xdg_runtime

    try:
        setup_tessdata()
    except OSError as exc:
        log(
            f"[init][warn] Tessdata setup failed: {exc}; using {TESSDATA_SYSTEM}"
        )
        os.environ["TESSDATA_PREFIX"] = TESSDATA_SYSTEM
    os.environ["JAVA_TOOL_OPTIONS"] = resolve_java_tool_options(
        detect_container_memory_mb(), machine
    )


def java_command():
    cmd = [
        JAVA,
        "-Dfile.encoding=UTF-8",
        "-Djava.io.tmpdir=/tmp/stirling-pdf",
    ]
    if os.path.isfile("/app.jar"):
        cmd += ["-jar", "/app.jar"]
    elif os.path.isfile("/app/app.jar"):
        classpath = "/app/app.jar:/app/lib/*"
        if os.path.isdir(FONT_CLASSPATH_ROOT):
            classpath = f"{classpath}:{FONT_CLASSPATH_ROOT}"
        cmd += ["-cp", classpath, "stirling.software.SPDF.SPDFApplication"]
    else:
        os.environ["JAVA_MAIN_CLASS"] = (
            "org.springframework.boot.loader.launch.JarLauncher"
        )
        cmd += ["org.springframework.boot.loader.launch.JarLauncher"]
    return cmd


def main():
    setup_environment()
    version = os.environ.get("VERSION_TAG", "<unset>") or "<unset>"
    extra = os.environ.get("DISABLE_ADDITIONAL_FEATURES")
    suffix = f" (DISABLE_ADDITIONAL_FEATURES={extra})" if extra else ""
    log(f"Running Stirling PDF {version}{suffix}")
    log("Starting Stirling PDF")
    cmd = java_command()
    os.execv(cmd[0], cmd)


if __name__ == "__main__":
    main()
