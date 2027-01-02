#!/usr/bin/env bash
set -euo pipefail

VERSION_TAG="${1:-dev}"
STAGING=/staging

MULTIARCH=$(find /usr/lib -maxdepth 1 -type d -name '*-linux-gnu' -printf '%f\n' | head -n1)
if [ -z "$MULTIARCH" ]; then
  echo "Could not determine the multiarch lib directory" >&2
  exit 1
fi

mkdir -p \
  "$STAGING/opt" \
  "$STAGING/usr/bin" \
  "$STAGING/usr/local/bin" \
  "$STAGING/usr/local/lib" \
  "$STAGING/usr/local/share" \
  "$STAGING/usr/lib/$MULTIARCH" \
  "$STAGING/usr/lib/python3" \
  "$STAGING/usr/share" \
  "$STAGING/etc/ssl" \
  "$STAGING/etc/fonts" \
  "$STAGING/var/cache/fontconfig" \
  "$STAGING/configs/cache" \
  "$STAGING/configs/heap_dumps" \
  "$STAGING/logs" \
  "$STAGING/customFiles" \
  "$STAGING/pipeline/watchedFolders" \
  "$STAGING/pipeline/finishedFolders" \
  "$STAGING/storage" \
  "$STAGING/tmp/stirling-pdf/heap_dumps" \
  "$STAGING/home/stirlingpdfuser"

cp -a /opt/java /opt/venv "$STAGING/opt/"
cp -a /usr/local/bin/. "$STAGING/usr/local/bin/"
cp -a /usr/local/share/. "$STAGING/usr/local/share/"
if [ -d /usr/local/lib ]; then
  cp -a /usr/local/lib/. "$STAGING/usr/local/lib/"
fi

for bin in env qpdf tesseract unpaper pngquant python3.12 fc-cache fc-list fc-match tini; do
  cp -a "/usr/bin/$bin" "$STAGING/usr/bin/"
done
cp -a /usr/bin/pdf* "$STAGING/usr/bin/"

cp -a /usr/share/fonts /usr/share/tesseract-ocr /usr/share/poppler /usr/share/fontconfig \
      /usr/share/ghostscript "$STAGING/usr/share/"
# Distroless already ships these four DejaVu files; copying them again only
# duplicates layer bytes.
rm -f \
  "$STAGING/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf" \
  "$STAGING/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf" \
  "$STAGING/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" \
  "$STAGING/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"

cp -a /usr/lib/python3.12 "$STAGING/usr/lib/"
cp -a /usr/lib/python3/dist-packages "$STAGING/usr/lib/python3/"

cp -a /etc/fonts/. "$STAGING/etc/fonts/"
cp -a /var/cache/fontconfig/. "$STAGING/var/cache/fontconfig/" 2>/dev/null || true
if [ -f /etc/ssl/openssl.cnf ]; then
  cp -a /etc/ssl/openssl.cnf "$STAGING/etc/ssl/openssl.cnf"
fi
cp -a /usr/lib/ssl "$STAGING/usr/lib/"
# jemalloc is preloaded by entrypoint.py, not linked by any binary, so the ldd
# closure below never discovers it. Include it when the base image ships it.
for jemalloc in /usr/lib/*-linux-gnu/libjemalloc.so.2 /usr/lib/libjemalloc.so.2; do
  [ -f "$jemalloc" ] || continue
  mkdir -p "$STAGING$(dirname "$jemalloc")"
  cp -L "$jemalloc" "$STAGING$jemalloc"
  break
done
cp -a /etc/ld.so.conf /etc/ld.so.conf.d /etc/ld.so.cache "$STAGING/etc/"
cp -a /etc/nsswitch.conf "$STAGING/etc/nsswitch.conf"
cp -a /etc/localtime "$STAGING/etc/localtime"
cp -a /etc/timezone "$STAGING/etc/timezone" 2>/dev/null || true

cat > "$STAGING/etc/passwd" <<'EOF'
root:x:0:0:root:/root:/sbin/nologin
nobody:x:65534:65534:nobody:/nonexistent:/sbin/nologin
nonroot:x:65532:65532:nonroot:/home/nonroot:/sbin/nologin
stirlingpdfuser:x:1000:1000:Stirling PDF:/home/stirlingpdfuser:/usr/sbin/nologin
EOF
cat > "$STAGING/etc/group" <<'EOF'
root:x:0:
nobody:x:65534:
tty:x:5:
staff:x:50:
nonroot:x:65532:
stirlingpdfgroup:x:1000:
EOF

ln -sf python3.12 "$STAGING/usr/bin/python3"
ln -sf python3.12 "$STAGING/usr/bin/python"
ln -sf /opt/venv/bin/ocrmypdf "$STAGING/usr/local/bin/ocrmypdf"

/usr/bin/python3.12 - <<'PY'
import glob
import lzma
import os
import platform
import zipfile

machine = platform.machine()
if machine in ("aarch64", "arm64"):
    arch_tokens = ("linux-arm64", "linux-aarch64")
elif machine in ("x86_64", "amd64"):
    arch_tokens = ("linux-x64", "linux-amd64", "x86_64")
else:
    raise SystemExit(f"Unsupported build architecture: {machine}")

out_root = "/tmp/natives"
os.makedirs(out_root, exist_ok=True)
for jar in glob.glob("/staging/app/lib/*.jar"):
    try:
        zf = zipfile.ZipFile(jar)
    except zipfile.BadZipFile:
        continue
    with zf:
        for info in zf.infolist():
            name = info.filename
            if not (name.endswith(".so") or ".so." in name):
                continue
            if "musl" in name:
                continue
            if not any(token in name for token in arch_tokens):
                continue
            target = os.path.join(out_root, name)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            data = zf.read(info)
            if name.endswith(".xz"):
                target = target[:-3]
                data = lzma.decompress(data)
            with open(target, "wb") as fh:
                fh.write(data)
            os.chmod(target, 0o755)
PY

# Some native jars name a library differently from its SONAME (for example
# onnxruntime ships libonnxruntime.so with SONAME libonnxruntime.so.1). Alias
# each SONAME in the extraction tree so ldd resolves cross-library deps.
/usr/bin/python3.12 - <<'PY'
import os
import struct


def soname(path):
    with open(path, "rb") as fh:
        data = fh.read()
    if data[:4] != b"\x7fELF" or data[4] != 2 or data[5] != 1:
        return None
    shoff = struct.unpack_from("<Q", data, 0x28)[0]
    shentsize = struct.unpack_from("<H", data, 0x3A)[0]
    shnum = struct.unpack_from("<H", data, 0x3C)[0]
    sections = []
    for i in range(shnum):
        off = shoff + i * shentsize
        sh_type = struct.unpack_from("<I", data, off + 4)[0]
        sh_offset = struct.unpack_from("<Q", data, off + 0x18)[0]
        sh_size = struct.unpack_from("<Q", data, off + 0x20)[0]
        sh_link = struct.unpack_from("<I", data, off + 0x28)[0]
        sections.append((sh_type, sh_offset, sh_size, sh_link))
    for sh_type, sh_offset, sh_size, sh_link in sections:
        if sh_type != 6 or sh_link >= len(sections):
            continue
        _, str_offset, str_size, _ = sections[sh_link]
        strtab = data[str_offset:str_offset + str_size]
        for entry in range(0, sh_size, 16):
            tag, val = struct.unpack_from("<qQ", data, sh_offset + entry)
            if tag == 0:
                break
            if tag == 14:
                end = strtab.find(b"\0", val)
                return strtab[val:end].decode("utf-8", "replace")
    return None


for root, _dirs, files in os.walk("/tmp/natives"):
    for name in files:
        if ".so" not in name:
            continue
        path = os.path.join(root, name)
        try:
            target = soname(path)
        except OSError:
            continue
        if target and target != name:
            link = os.path.join(root, target)
            if not os.path.lexists(link):
                os.symlink(name, link)
PY

DISTROLESS_LIBS="
libBrokenLocale.so.1 libanl.so.1 libbrotlicommon.so.1 libbrotlidec.so.1 libbrotlienc.so.1
libbz2.so.1 libbz2.so.1.0 libc.so.6 libc_malloc_debug.so.0 libcrypt.so.1 libdl.so.2
libexpat.so.1 libexpatw.so.1 libfontconfig.so.1 libfreetype.so.6 libgcc_s.so.1
libjpeg.so.62 liblcms2.so.2 libm.so.6 libmvec.so.1 libnsl.so.1 libnss_compat.so.2
libnss_dns.so.2 libnss_files.so.2 libnss_hesiod.so.2 libpcprofile.so libpng16.so.16
libpthread.so.0 libresolv.so.2 librt.so.1 libstdc++.so.6 libthread_db.so.1 libutil.so.1
libuuid.so.1 libz.so.1
"
DISTROLESS_LIBS=$(echo "$DISTROLESS_LIBS" | tr '\n' ' ')

LDD_LOG=/tmp/ldd-closure.txt
unresolved=0
: > "$LDD_LOG"
# Bundled natives stay in their jars for JavaCPP to extract at runtime; the
# /tmp/natives tree is only scanned to collect their system library closure.
native_libpath=$(find /tmp/natives -type f -name '*.so*' -printf '%h\n' | sort -u | paste -sd: -)
while IFS= read -r f; do
  case "$f" in
    /tmp/natives/*)
      out=$(LD_LIBRARY_PATH="${native_libpath}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$f" 2>/dev/null || true)
      ;;
    *)
      out=$(ldd "$f" 2>/dev/null || true)
      ;;
  esac
  while IFS= read -r missing; do
    [ -n "$missing" ] || continue
    if [[ "$missing" == ld-linux* || " $DISTROLESS_LIBS " == *" $missing "* ]]; then
      continue
    fi
    echo "Unresolved runtime dependency for $f: $missing" >&2
    unresolved=1
  done < <(printf '%s\n' "$out" | awk '/=> not found/ {print $1}')
  printf '%s\n' "$out" >> "$LDD_LOG"
done < <(
  find "$STAGING/usr/bin" "$STAGING/usr/local/bin" -maxdepth 1 -type f -print
  find "$STAGING/usr/lib/python3.12" "$STAGING/usr/lib/python3" -type f -name '*.so*' -print
  find "$STAGING/opt/venv" -type f -name '*.so*' -print
  find /tmp/natives -type f -name '*.so*' -print
)
if [ "$unresolved" -ne 0 ]; then
  exit 1
fi
awk '/=> \// {print $3}' "$LDD_LOG" | sort -u > /tmp/runtime-deps.txt

while IFS= read -r lib; do
  base=$(basename "$lib")
  case "$base" in
    ld-linux*) continue ;;
  esac
  if [[ " $DISTROLESS_LIBS " == *" $base "* ]]; then
    continue
  fi
  real=$(readlink -f "$lib")
  case "$real" in
    /opt/venv/*|/staging/opt/venv/*|/tmp/natives/*|/staging/tmp/*) continue ;;
  esac
  case "$real" in
    /usr/local/lib/*) dest="$STAGING/usr/local/lib" ;;
    *) dest="$STAGING/usr/lib/$MULTIARCH" ;;
  esac
  mkdir -p "$dest"
  cp -a "$real" "$dest/"
  bn=$(basename "$real")
  if [ "$base" != "$bn" ]; then
    ln -sf "$bn" "$dest/$base"
  fi
done < /tmp/runtime-deps.txt

for bin in "$STAGING/usr/local/bin/gs" "$STAGING/usr/bin/qpdf" "$STAGING/usr/bin/tesseract" \
           "$STAGING/usr/bin/unpaper" "$STAGING/usr/bin/pngquant" "$STAGING/usr/bin/python3.12"; do
  if ldd "$bin" 2>/dev/null | grep -q 'not found'; then
    echo "Unresolved runtime library for $bin:" >&2
    ldd "$bin" >&2 || true
    exit 1
  fi
done

ln -s /logs "$STAGING/app/logs"
ln -s /configs "$STAGING/app/configs"
ln -s /customFiles "$STAGING/app/customFiles"
ln -s /pipeline "$STAGING/app/pipeline"
ln -s /storage "$STAGING/app/storage"
chown -h 1000:1000 \
  "$STAGING/app/logs" "$STAGING/app/configs" "$STAGING/app/customFiles" \
  "$STAGING/app/pipeline" "$STAGING/app/storage"
chown 1000:1000 "$STAGING/app"
chown -R 1000:1000 \
  "$STAGING/configs" "$STAGING/logs" "$STAGING/customFiles" \
  "$STAGING/pipeline" "$STAGING/storage" "$STAGING/tmp/stirling-pdf" \
  "$STAGING/home/stirlingpdfuser"
chmod 1777 "$STAGING/tmp"
chmod 750 "$STAGING/tmp/stirling-pdf" "$STAGING/tmp/stirling-pdf/heap_dumps"
chmod 750 "$STAGING/home/stirlingpdfuser"

printf '%s\n' "$VERSION_TAG" > "$STAGING/etc/stirling_version"

echo "Staged runtime rootfs:"
du -sh "$STAGING" "$STAGING/usr/lib/$MULTIARCH" "$STAGING/opt" "$STAGING/app"
