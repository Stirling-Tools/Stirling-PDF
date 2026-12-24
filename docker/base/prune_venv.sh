#!/usr/bin/env bash
set -eu

V=/opt/venv
SP=$(echo "$V"/lib/python*/site-packages)
MULTIARCH=$(find /usr/lib -maxdepth 1 -type d -name '*-linux-gnu' | head -n1)

python3 /tmp/patch_pdfminer.py
python3 /tmp/patch_pdfminer_charset.py
python3 /tmp/patch_rapidocr.py

rm -f "$V"/bin/pip "$V"/bin/pip3 "$V"/bin/pip3.12 \
      "$V"/bin/jsonschema "$V"/bin/markdown-it "$V"/bin/normalizer \
      "$V"/bin/fonttools "$V"/bin/pyftmerge "$V"/bin/pyftsubset "$V"/bin/ttx \
      "$V"/bin/img2pdf-gui "$V"/bin/pypdfium2 "$V"/bin/pygmentize "$V"/bin/cffi-gen-src

rm -rf "$SP"/pip "$SP"/pip-*.dist-info \
       "$SP"/setuptools "$SP"/setuptools-*.dist-info \
       "$SP"/pygments "$SP"/pygments-*.dist-info \
       "$SP"/cryptography "$SP"/cryptography-*.dist-info \
       "$SP"/cffi "$SP"/cffi-*.dist-info "$SP"/_cffi_backend*.so \
       "$SP"/pycparser "$SP"/pycparser-*.dist-info \
       "$SP"/brotli.py "$SP"/_brotli*.so "$SP"/brotli-*.dist-info \
       "$SP"/pypdfium2 "$SP"/pypdfium2_raw "$SP"/pypdfium2_cli \
       "$SP"/pypdfium2_cfg "$SP"/pypdfium2-*.dist-info \
       "$SP"/charset_normalizer \
       "$SP"/jsonschema "$SP"/rpds "$SP"/referencing \
       "$SP"/jsonschema_specifications "$SP"/attrs "$SP"/attr \
       "$SP"/markdown_it "$SP"/mdurl \
       "$SP"/packaging \
       "$SP"/lxml/html "$SP"/lxml/objectify* "$SP"/lxml/sax* \
       "$SP"/lxml/builder* "$SP"/lxml/isoschematron "$SP"/lxml/includes \
       "$SP"/lxml/_elementpath*.so \
       "$SP"/uharfbuzz/_harfbuzz_test*.so \
       "$SP"/pydantic/v1 "$SP"/pydantic/mypy.py \
       "$SP"/PIL/_avif*.so "$SP"/PIL/_webp*.so "$SP"/PIL/_imagingtk*.so \
       "$SP"/PIL/_imagingmath*.so "$SP"/PIL/_imagingmorph*.so \
       "$SP"/PIL/_imagingft*.so \
       "$SP"/pillow.libs/libwebp* "$SP"/pillow.libs/libavif* \
       "$SP"/pillow.libs/libsharpyuv* "$SP"/pillow.libs/libharfbuzz-* \
       "$SP"/pillow.libs/libzstd-* "$SP"/pillow.libs/liblzma-* \
       "$SP"/pillow.libs/libpng16-* "$SP"/pillow.libs/libbrotlidec-* \
       "$SP"/pillow.libs/libbrotlicommon-* \
       "$SP"/*.dist-info

rm -rf "$SP"/ocrmypdf/_exec/verapdf.py \
       "$SP"/ocrmypdf/rapidocr \
       "$SP"/ocrmypdf/builtin_plugins/rapidocr_ocr.py \
       "$SP"/ocrmypdf/extra_plugins/semfree.py \
       "$SP"/ocrmypdf/_pyinstaller \
       "$SP"/ocrmypdf/data/sRGB.icc \
       "$SP"/pikepdf/pdfa \
       "$SP"/pikepdf/form.py \
       "$SP"/pikepdf/canvas.py \
       "$SP"/pikepdf/jbig2.py

find "$SP"/pdfminer/cmap -type f \( \
    -name '78-*' -o -name '78ms-*' -o -name '83pv-*' -o -name '90ms-*' \
    -o -name '90msp-*' -o -name '90pv-*' -o -name 'B5-*' -o -name 'B5pc-*' \
    -o -name 'EUC-*' -o -name 'RKSJ-*' -o -name 'Add-*' -o -name 'Ext-*' \
    -o -name 'KSC-*' -o -name 'KSCms-UHC-*' -o -name 'KSCpc-*' \
    -o -name 'Hankaku-*' -o -name 'GBK-*' -o -name 'GBK2K-*' \
    -o -name 'GBKp-EUC-*' -o -name 'GBpc-*' -o -name 'GBTpc-*' \
    -o -name 'GB-*' -o -name 'HKscs-*' -o -name 'HKm*-*' -o -name 'HKset-*' \
    -o -name 'HK*-B5-*' -o -name 'HKgccs-*' -o -name 'ETHK-B5-*' \
    -o -name 'GBT-*' -o -name 'NWP-*' -o -name 'WP-Symbol*' \
    -o -name 'CNS-*' -o -name 'CNS1-*' -o -name 'CNS2-*' \
    -o -name 'ETen-*' -o -name 'ETenms-*' -o -name 'GB-EUC-*' \
    -o -name 'H.json.gz' -o -name 'V.json.gz' \
  \) -delete

find "$SP"/fontTools -name '*.c' -delete
while IFS= read -r -d '' f; do
  base=$(basename "$f" | cut -d. -f1)
  if [ -f "$(dirname "$f")/$base.py" ]; then rm -f "$f"; fi
done < <(find "$SP"/fontTools -name '*.so' -print0)

swap_lib() {
  pattern=$1
  soname=$2
  for f in "$SP"/pillow.libs/$pattern; do
    if [ -e "$f" ]; then ln -sf "$MULTIARCH/$soname" "$f"; fi
  done
}
swap_lib 'libtiff-*' libtiff.so.6
swap_lib 'libopenjp2-*' libopenjp2.so.7
swap_lib 'libxcb-*' libxcb.so.1
swap_lib 'libXau-*' libXau.so.6
swap_lib 'libfreetype-*' libfreetype.so.6
JPEG_LIB=$(ls "$SP"/pikepdf.libs/libjpeg-*.so.* 2>/dev/null | head -n1 || true)
for f in "$SP"/pillow.libs/libjpeg-*; do
  [ -e "$f" ] || continue
  if [ -n "$JPEG_LIB" ]; then
    ln -sf "../pikepdf.libs/$(basename "$JPEG_LIB")" "$f"
  else
    ln -sf "$MULTIARCH/libjpeg.so.8" "$f"
  fi
done

find "$SP"/lxml \( -name '*.pyx' -o -name '*.pxi' -o -name '*.pxd' \) -delete
find "$SP"/lxml -maxdepth 1 -name '*.h' -delete

find "$SP" \( -name '*.so' -o -name '*.so.*' \) -type f -exec strip --strip-unneeded {} + 2>/dev/null || true
find "$V" -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
find "$V" \( -name '*.pyc' -o -name '*.pyi' \) -delete 2>/dev/null || true

du -sh "$V" "$SP"
