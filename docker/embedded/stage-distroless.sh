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

for bin in qpdf tesseract unpaper pngquant python3.12 fc-cache fc-list fc-match tini; do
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

{
  find "$STAGING/usr/bin" "$STAGING/usr/local/bin" -maxdepth 1 -type f -print
  find "$STAGING/usr/lib/python3.12" "$STAGING/usr/lib/python3" -type f -name '*.so*' -print
  find "$STAGING/opt/venv" -type f -name '*.so*' -print
  find /tmp/natives -type f -name '*.so*' -print
} | while IFS= read -r f; do ldd "$f" 2>/dev/null || true; done \
  | awk '/=> \// {print $3}' | sort -u > /tmp/runtime-deps.txt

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
