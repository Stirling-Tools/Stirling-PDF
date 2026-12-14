# Stirling-PDF Base Image
# Pre-built tools: Ghostscript, QPDF, Python venv with OCR packages
# This image is reused by Dockerfile and Dockerfile.fat to avoid rebuilding tools on every app release

ARG TARGETPLATFORM
# Frozen apt snapshot for the apt-base stage (reproducible OS layer; bump monthly).
ARG APT_SNAPSHOT=20261201T000000Z

# Ghostscript built with -Os (-1.5MB gzip vs -O2 on the 31MB binary; stripped
# after install below).
# --without-tesseract: the bundled Tesseract/Leptonica statically links into gs
# even with OCR devices excluded by --with-drivers (~5.1 MB stripped, and it
# drags libstdc++/libgcc_s into NEEDED). Stirling OCR uses the external
# tesseract binary via OCRmyPDF, never gs OCR devices.
# The embedded romfs is trimmed to the 14 Base14 substitute fonts (non-Base14 URW
# extras removed; unembedded AvantGarde/Palatino/Bookman then substitute silently)
# and the CIDFSubst Droid copy is dropped in favour of a runtime symlink to the
# shipped DroidSansFallbackFull.ttf. All CMaps stay: dropping legacy named
# encodings silently mojibakes unembedded CJK PDFs.
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS gs-build
ARG TARGETPLATFORM
ARG GS_VERSION=10.08.1

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/gs-build,id=gs-build-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl ca-certificates libfontconfig1-dev && rm -rf /var/lib/apt/lists/* && \
    GS_TAG="gs$(printf '%s' "${GS_VERSION}" | tr -d '.')" && \
    cd /tmp/gs-build && \
    rm -rf ghostscript-* && \
    (test -d "ghostscript-${GS_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/${GS_TAG}/ghostscript-${GS_VERSION}.tar.gz" | tar xz) && \
    cd "ghostscript-${GS_VERSION}" && \
    CFLAGS="-Os" CXXFLAGS="-Os" ./configure \
      --prefix=/usr/local \
      --without-x \
      --disable-cups \
      --disable-gtk \
      --without-tesseract \
      --with-drivers=JPEG,PNG,pdfwrite && \
    grep -q "pdfwrite.dev" Makefile && \
    rm -f obj/gsromfs1_*.c obj/gsromfs1*.o && \
    make -j"$(nproc)" \
      PS_FONT_RESOURCE_LIST="-B -b Font/StandardSymbolsPS Font/D050000L" \
      PS_RESOURCE_LIST='SubstCID$(D)* CIDFont$(D)* -C $(PDF_RESOURCE_LIST) ColorSpace$(D)* Decoding$(D)* Encoding$(D)* -c -C ProcSet$(D)* -P $(PSRESDIR)$(D)Init$(D) -d Resource/Init/ -B $(MISC_INIT_FILES)' && \
    make install && \
    strip --strip-unneeded /usr/local/bin/gs && \
    ! ldd /usr/local/bin/gs | grep -q libstdc++ && \
    ! strings /usr/local/bin/gs | grep -q URWGothic && \
    ! strings /usr/local/bin/gs | grep -q 'CIDFSubst/DroidSansFallback' && \
    strings /usr/local/bin/gs | grep -q 'CMap/Identity-H' && \
    rm -rf /usr/local/share/ghostscript && \
    for d in pdfwrite pnggray pngmonod png256 png16m jpeggray bbox; do \
      /usr/local/bin/gs -h 2>&1 | grep -qw "$d" || { echo "missing GS device $d" >&2; exit 1; }; \
    done && \
    ! /usr/local/bin/gs -h 2>&1 | grep -qw tiff24nc && \
    cd ..


# Stage 3: Build QPDF
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS pdf-tools-build
ARG TARGETPLATFORM
ARG QPDF_VERSION=12.4.3

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/pdf-tools-build,id=pdf-tools-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake libssl-dev libjpeg-dev zlib1g-dev curl ca-certificates pkg-config \
      && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/pdf-tools-build && \
    rm -rf qpdf-* && \
    (test -d "qpdf-${QPDF_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/qpdf/qpdf/releases/download/v${QPDF_VERSION}/qpdf-${QPDF_VERSION}.tar.gz" | tar xz) && \
    cd "qpdf-${QPDF_VERSION}" && \
    cmake -S . -B build -DCMAKE_BUILD_TYPE=MinSizeRel -DBUILD_SHARED_LIBS=ON -DBUILD_STATIC_LIBS=OFF -DUSE_IMPLICIT_CRYPTO=OFF -DREQUIRE_CRYPTO_OPENSSL=ON -DDEFAULT_CRYPTO=openssl && \
    cmake --build build --parallel "$(nproc)" && \
    cmake --install build --strip


# Stage 3a: OpenSSL 3.0.x slim build (drop-in libssl/libcrypto). The distro
# libs carry unused algorithms/providers; this config was symbol-swept against
# every shipped consumer (python, qpdf, pikepdf, curl, tesseract, poppler).
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS openssl-build
ARG TARGETPLATFORM
ARG OPENSSL_VERSION=3.0.18

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/openssl-build,id=openssl-build-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl ca-certificates perl && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/openssl-build && \
    rm -rf openssl-* && \
    (test -d "openssl-${OPENSSL_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://www.openssl.org/source/openssl-${OPENSSL_VERSION}.tar.gz" | tar xz) && \
    cd "openssl-${OPENSSL_VERSION}" && \
    case "${TARGETPLATFORM}" in \
      *arm64*) OPENSSL_TARGET=linux-aarch64; LIBDIR=/usr/lib/aarch64-linux-gnu ;; \
      *amd64*) OPENSSL_TARGET=linux-x86_64; LIBDIR=/usr/lib/x86_64-linux-gnu ;; \
      *) echo "unsupported TARGETPLATFORM ${TARGETPLATFORM}" >&2; exit 1 ;; \
    esac && \
    ./Configure "$OPENSSL_TARGET" --prefix=/usr --libdir="$LIBDIR" --openssldir=/usr/lib/ssl \
      shared no-tests no-autoload-config no-capieng no-afalgeng no-async \
      no-idea no-md2 no-md4 no-whirlpool no-mdc2 \
      no-camellia no-aria no-sm2 no-sm3 no-sm4 no-gost \
      no-ts no-cms no-ocb no-siv no-ec2m no-cmp no-ct no-dgram \
      -Os && \
    make -j"$(nproc)" build_sw && \
    make install_sw DESTDIR=/tmp/openssl-install && \
    mkdir -p /opt/openssl/lib/ossl-modules && \
    cp -a /tmp/openssl-install"$LIBDIR"/libcrypto.so.3* /tmp/openssl-install"$LIBDIR"/libssl.so.3* /opt/openssl/lib/ && \
    cp -a "$(find /tmp/openssl-install -name legacy.so | head -1)" /opt/openssl/lib/ossl-modules/ && \
    strip --strip-unneeded /opt/openssl/lib/libcrypto.so.3 /opt/openssl/lib/libssl.so.3 /opt/openssl/lib/ossl-modules/legacy.so

# libxml2 without ICU: Ubuntu's libxml2 is the image's only ICU consumer
# (5 ucnv_* symbols); this copy lets the runtime stage delete all libicu*.
# iconv covers the encodings libxml2 meets; runtime asserts a Shift_JIS parse.
# http/ftp/legacy/catalog/docbook off.
# modules/valid/xinclude/debug/c14n/schemas/writer/xptr stay -- distro
# libxslt/libarchive and lxml link their symbols, so disabling any of them
# breaks those loads. Schematron also stays: lxml is compiled in
# python-venv-build against apt's full libxml2-dev headers (not these), so it
# references xmlSchematron* symbols this library must provide (build-proven).
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS libxml2-build
ARG TARGETPLATFORM
ARG LIBXML2_VERSION=2.9.14

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/libxml2-build,id=libxml2-build-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl ca-certificates xz-utils zlib1g-dev liblzma-dev \
      && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/libxml2-build && \
    rm -rf libxml2-* && \
    (test -d "libxml2-${LIBXML2_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://download.gnome.org/sources/libxml2/2.9/libxml2-${LIBXML2_VERSION}.tar.xz" | tar xJ) && \
    cd "libxml2-${LIBXML2_VERSION}" && \
    ./configure --prefix=/usr/local --disable-static --without-icu --without-python \
      --without-http --without-ftp --without-legacy --without-catalog --without-docbook \
      --with-threads --with-zlib --with-lzma --with-iconv && \
    make -j"$(nproc)" && \
    make install && \
    strip --strip-unneeded /usr/local/lib/libxml2.so.* && \
    for s in xmlReadMemory xmlParseFile xmlInitParser xmlNewParserCtxt; do \
      nm -D /usr/local/lib/libxml2.so.2.9.14 | grep -qw "$s" || { echo "missing libxml2 symbol $s" >&2; exit 1; }; \
    done


# Stage 3b2: minimal libtiff 4.5.1 (same version as noble's libtiff6). Distro
# libtiff links libLerc/libjbig/libdeflate solely for its LERC/JBIG/deflate codecs
# (~672 KB of orphan packages); this build keeps only None/LZW/PackBits/JPEG/CCITT/
# Deflate -- every codec Stirling paths exercise (PNG-first OCR; the venv Pillow
# wheel bundles its own libtiff and is unaffected). Consumers need only LIBTIFF_4.0
# symbols (verified by the runtime VERNEED assert). We own CVE patching for this
# file: bump TIFF_VERSION/SHA256 deliberately (noble point updates no longer land).
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS libtiff-build
ARG TARGETPLATFORM
ARG TIFF_VERSION=4.5.1
ARG TIFF_SHA256=d7f38b6788e4a8f5da7940c5ac9424f494d8a79eba53d555f4a507167dca5e2b

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/libtiff-build,id=libtiff-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake curl ca-certificates pkg-config binutils \
      libjpeg-dev zlib1g-dev \
      && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/libtiff-build && rm -rf tiff-* tiff-*.tar.gz && \
    curl -fsSL --max-time 300 --retry 3 --retry-delay 5 \
      "https://download.osgeo.org/libtiff/tiff-${TIFF_VERSION}.tar.gz" -o tiff.tar.gz && \
    echo "${TIFF_SHA256}  tiff.tar.gz" | sha256sum -c - && \
    tar xzf tiff.tar.gz && cd "tiff-${TIFF_VERSION}" && \
    cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr/local \
      -DBUILD_SHARED_LIBS=ON \
      -Dccitt=ON -Dlzw=ON -Dpackbits=ON -Djpeg=ON -Dzlib=ON \
      -Dold-jpeg=OFF -Dthunder=OFF -Dnext=OFF -Dlogluv=OFF -Dmdi=OFF \
      -Dpixarlog=OFF -Dwebp=OFF -Dzstd=OFF -Dlzma=OFF \
      -Dlerc=OFF -Djbig=OFF -Dlibdeflate=OFF -Dcxx=OFF \
      -Dtiff-tools=OFF -Dtiff-tests=OFF -Dtiff-contrib=OFF -Dtiff-docs=OFF \
      -Dsphinx=OFF -Dld-version-script=ON && \
    cmake --build build --parallel "$(nproc)" && \
    cmake --install build --strip


# Tesseract without training tools. Leptonica built without GIF/JPEG
# (find-disabled) and JP2K (dev package absent); WebP stays (libtiff-dev
# Depends on libwebp-dev; removing it cascades). Every OCR path feeds PNG
# from Ghostscript/Pillow; BMP/PNM are builtin. TIFF stays ENABLED:
# leptonica's bitmap-font loader reads TIFF (pixReadMemTiff) and
# tesseract --list-langs, probed by OCRmyPDF at startup, fails without it.
# Direct CLI on JPG/GIF/WEBP/JP2 inputs degrades -- accepted.
# Noble's apt tesseract is stuck
# at 5.3.4 (newer security fixes are ESM-only) and its training tools drag in the
# Pango/X11 chain this image otherwise avoids. Language data still comes from the
# apt tesseract-ocr-<lang> packages (data-only; they Recommend, not Depend on,
# the binary package). Leptonica is built here too: tesseract's CMake needs its
# LeptonicaConfig.cmake, which noble's libleptonica-dev package does not ship.
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS tesseract-build
ARG TARGETPLATFORM
ARG TESSERACT_VERSION=5.5.5
ARG LEPTONICA_VERSION=1.82.0

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/tesseract-build,id=tesseract-build-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake pkg-config curl ca-certificates \
      libarchive-dev \
      libpng-dev libtiff-dev zlib1g-dev \
      && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/tesseract-build && \
    rm -rf tesseract-* leptonica-* build leptonica-build && \
    (test -d "tesseract-${TESSERACT_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/tesseract-ocr/tesseract/archive/refs/tags/${TESSERACT_VERSION}.tar.gz" | tar xz) && \
    (test -d "leptonica-${LEPTONICA_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/DanBloomberg/leptonica/releases/download/${LEPTONICA_VERSION}/leptonica-${LEPTONICA_VERSION}.tar.gz" | tar xz) && \
    cmake -S "leptonica-${LEPTONICA_VERSION}" -B leptonica-build \
      -DCMAKE_BUILD_TYPE=Release -DBUILD_PROG=OFF -DBUILD_SHARED_LIBS=ON \
      -DENABLE_CURL=OFF -DWITH_CURL=OFF \
      -DCMAKE_DISABLE_FIND_PACKAGE_GIF=ON \
      -DCMAKE_DISABLE_FIND_PACKAGE_JPEG=ON && \
    cmake --build leptonica-build --parallel "$(nproc)" && \
    cmake --install leptonica-build && \
    mkdir -p /stage/usr/local/lib && \
    ( cp -a /usr/local/lib/libleptonica.so* /stage/usr/local/lib/ 2>/dev/null || true ) && \
    ( cp -a /usr/local/lib/*/libleptonica.so* /stage/usr/local/lib/ 2>/dev/null || true ) && \
    test -e /stage/usr/local/lib/libleptonica.so && \
    cmake -S "tesseract-${TESSERACT_VERSION}" -B build \
      -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_TRAINING_TOOLS=OFF \
      -DBUILD_TESTS=OFF \
      -DOPENMP_BUILD=ON \
      -DENABLE_NATIVE=OFF \
      -DDISABLE_CURL=ON \
      -DDISABLED_LEGACY_ENGINE=OFF && \
    cmake --build build --parallel "$(nproc)" && \
    DESTDIR=/stage cmake --install build && \
    strip --strip-unneeded /stage/usr/local/bin/tesseract && \
    find /stage/usr/local/lib \( -name 'libtesseract.so*' -o -name 'libleptonica.so*' \) -exec strip --strip-unneeded {} + && \
    LD_LIBRARY_PATH=/stage/usr/local/lib /stage/usr/local/bin/tesseract --version | head -1


# Stage 4: Build Python venv
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS python-venv-build
ARG TARGETPLATFORM
ARG LXML_VERSION=6.1.3

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv python3-dev build-essential libxml2-dev libxslt1-dev \
      libtiff6 libopenjp2-7 libxcb1 libfreetype6 \
      cmake ninja-build libjpeg-turbo8-dev \
      ca-certificates binutils && \
    rm -rf /var/lib/apt/lists/*

# pikepdf is rebuilt from source against the shared libqpdf built in
# pdf-tools-build, so one libqpdf serves both the CLI and pikepdf (was: static
# CLI binary + pikepdf's vendored copy). Headers/libs come from that stage.
COPY --from=pdf-tools-build /usr/local/include/qpdf /usr/local/include/qpdf
COPY --from=pdf-tools-build /usr/local/lib/ /usr/local/lib/

RUN --mount=type=cache,target=/root/.cache/pip,sharing=locked \
    python3 -m venv /opt/venv --system-site-packages && \
    /opt/venv/bin/pip install --no-cache-dir --prefer-binary --only-binary=:all: \
      ocrmypdf==17.15.1 \
      cryptography "pillow>=13.0.0" "Brotli>=1.2.1"

# Use distribution XML libraries so their package updates also cover lxml.
RUN --mount=type=cache,target=/root/.cache/pip,sharing=locked \
    /opt/venv/bin/pip install --no-cache-dir --no-binary=lxml --force-reinstall \
      "lxml==${LXML_VERSION}" && \
    /opt/venv/bin/python -c \
      "from lxml import etree; assert etree.LIBXML_VERSION == (2, 9, 14), etree.LIBXML_VERSION"

# Rebuild pikepdf against the shared system libqpdf (12.4.3, same as the CLI);
# the wheel's vendored libqpdf copy is deleted in the prune step below.
RUN --mount=type=cache,target=/root/.cache/pip,sharing=locked \
    LD_LIBRARY_PATH=/usr/local/lib /opt/venv/bin/pip install --no-cache-dir \
      --no-binary=pikepdf --no-deps --force-reinstall "pikepdf==10.18.4" && \
    LD_LIBRARY_PATH=/usr/local/lib /opt/venv/bin/python -c \
      "import pikepdf; v = pikepdf._core.qpdf_version(); assert v.endswith('12.4.3'), v; print('pikepdf on shared libqpdf', v)" && \
    rm -f /opt/venv/lib/python*/site-packages/pikepdf.libs/libqpdf-*

# The source-built pikepdf creates no pikepdf.libs/, but Pillow's vendored libjpeg
# must stay the wheel's libjpeg62 copy (system libjpeg.so.8 lacks LIBJPEG_6.2).
# Recreate pikepdf.libs/ holding only that one file, extracted from the wheel.
RUN --mount=type=cache,target=/root/.cache/pip,sharing=locked \
    set -eu; \
    SP=$(echo /opt/venv/lib/python*/site-packages); \
    /opt/venv/bin/pip download --no-cache-dir --no-deps --only-binary=:all: \
      --dest /tmp/pw "pikepdf==10.18.4" && \
    mkdir -p /tmp/pw-x "$SP/pikepdf.libs" && \
    /opt/venv/bin/python -m zipfile -e /tmp/pw/pikepdf-10.18.4-*.whl /tmp/pw-x && \
    cp -a /tmp/pw-x/pikepdf.libs/libjpeg-*.so.* "$SP/pikepdf.libs/" && \
    rm -rf /tmp/pw /tmp/pw-x

# Venv deletions and why each is safe (hide-tested against real OCR jobs):
# - pygments: rich works without it. cryptography: only via pdfminer AES on
#   encrypted PDFs, unreachable (pikepdf rejects encrypted input first;
#   patch makes the import lazy). cffi/pycparser/Brotli go with them.
# - Pillow WebP natives: plugin is lazy/fail-soft, OCR rasterizes PNG/JPEG.
#   Vendored libs symlink to system copies (libtiff/libopenjp2/libxcb/libXau/
#   libfreetype; libjpeg to pikepdf's LIBJPEG_6.2 copy, needs the libtiff swap).
#   libharfbuzz/liblcms2 stay vendored (no suitable system copy).
# - pypdfium2: OCRmyPDF's Ghostscript fallback is upstream-supported.
# - libopenjp2 stays: PIL _imaging hard-links it (DT_NEEDED).
# - fontTools stays: ocrmypdf.fpdf_renderer imports fpdf -> fontTools on the
#   main OCR path. Its Cython .c/.so accelerators go (pure-Python twins exist).
# - Unreachable ocrmypdf/pikepdf files (verapdf shim, semfree/pyinstaller
#   scaffolding, sRGB.icc, pikepdf.pdfa subtree): Stirling pins
#   --output-type pdf, so pdfa/jsonschema paths are never reached.
# - charset_normalizer: deleted after the lazy-import patch.
# - pdfminer legacy CMaps: Uni*/to-unicode/generic kept; whole-dir removal
#   silently empties legacy-CMap text decode, so the subset stays.
# - lxml: only lxml.etree is imported. dist-info dirs: no runtime path queries
#   importlib.metadata in this venv; system python3-packaging satisfies
#   ocrmypdf's requirement via the fallback path.
COPY patch_pdfminer.py patch_pdfminer_charset.py patch_rapidocr.py patch_ocrmypdf_plugins.py /tmp/
RUN python3 /tmp/patch_pdfminer.py && python3 /tmp/patch_pdfminer_charset.py && python3 /tmp/patch_rapidocr.py && python3 /tmp/patch_ocrmypdf_plugins.py

RUN set -eu; \
    find /opt/venv -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true; \
    find /opt/venv \( -name '*.pyc' -o -name '*.pyi' \) -delete 2>/dev/null || true && \
    rm -f /opt/venv/bin/pip /opt/venv/bin/pip3 /opt/venv/bin/pip3.12 \
          /opt/venv/bin/jsonschema /opt/venv/bin/markdown-it /opt/venv/bin/normalizer \
          /opt/venv/bin/fonttools /opt/venv/bin/pyftmerge /opt/venv/bin/pyftsubset \
          /opt/venv/bin/ttx /opt/venv/bin/img2pdf-gui && \
    rm -rf /opt/venv/lib/python*/site-packages/pip \
           /opt/venv/lib/python*/site-packages/pip-*.dist-info \
           /opt/venv/lib/python*/site-packages/setuptools \
           /opt/venv/lib/python*/site-packages/setuptools-*.dist-info \
           /opt/venv/lib/python*/site-packages/pygments \
           /opt/venv/lib/python*/site-packages/pygments-*.dist-info \
           /opt/venv/lib/python*/site-packages/cryptography \
           /opt/venv/lib/python*/site-packages/cryptography-*.dist-info \
           /opt/venv/lib/python*/site-packages/cffi \
           /opt/venv/lib/python*/site-packages/cffi-*.dist-info \
           /opt/venv/lib/python*/site-packages/_cffi_backend*.so \
           /opt/venv/lib/python*/site-packages/pycparser \
           /opt/venv/lib/python*/site-packages/pycparser-*.dist-info \
           /opt/venv/lib/python*/site-packages/brotli.py \
           /opt/venv/lib/python*/site-packages/_brotli*.so \
           /opt/venv/lib/python*/site-packages/brotli-*.dist-info \
           /opt/venv/lib/python*/site-packages/pillow.libs/libwebp* \
           /opt/venv/lib/python*/site-packages/pillow.libs/libwebpmux* \
           /opt/venv/lib/python*/site-packages/pillow.libs/libwebpdemux* \
           /opt/venv/lib/python*/site-packages/pypdfium2 \
           /opt/venv/lib/python*/site-packages/pypdfium2_raw \
           /opt/venv/lib/python*/site-packages/pypdfium2-*.dist-info \
           /opt/venv/lib/python*/site-packages/pypdfium2_cli \
           /opt/venv/lib/python*/site-packages/pypdfium2_cfg \
           /opt/venv/lib/python*/site-packages/charset_normalizer \
           /opt/venv/lib/python*/site-packages/jsonschema \
           /opt/venv/lib/python*/site-packages/rpds \
           /opt/venv/lib/python*/site-packages/referencing \
           /opt/venv/lib/python*/site-packages/jsonschema_specifications \
           /opt/venv/lib/python*/site-packages/attrs \
           /opt/venv/lib/python*/site-packages/markdown_it \
           /opt/venv/lib/python*/site-packages/mdurl \
           /opt/venv/lib/python*/site-packages/packaging \
           /opt/venv/lib/python*/site-packages/lxml/html \
           /opt/venv/lib/python*/site-packages/lxml/objectify* \
           /opt/venv/lib/python*/site-packages/lxml/sax* \
           /opt/venv/lib/python*/site-packages/lxml/builder* \
           /opt/venv/lib/python*/site-packages/lxml/isoschematron \
           /opt/venv/lib/python*/site-packages/lxml/includes \
           /opt/venv/lib/python*/site-packages/lxml/doctestcompare.py \
           /opt/venv/lib/python*/site-packages/lxml/ElementInclude.py \
           /opt/venv/lib/python*/site-packages/lxml/cssselect.py \
           /opt/venv/lib/python*/site-packages/lxml/usedoctest.py \
           /opt/venv/lib/python*/site-packages/lxml/pyclasslookup.py \
           /opt/venv/lib/python*/site-packages/uharfbuzz/_harfbuzz_test*.so \
           /opt/venv/lib/python*/site-packages/pydantic/v1 \
           /opt/venv/lib/python*/site-packages/pydantic/mypy.py \
           /opt/venv/lib/python*/site-packages/PIL/_imagingft*.so \
           /opt/venv/lib/python*/site-packages/pillow.libs/libharfbuzz-* \
           /opt/venv/lib/python*/site-packages/lxml/_elementpath*.so \
           /opt/venv/lib/python*/site-packages/*.dist-info && \
    rm -f /opt/venv/bin/pypdfium2 /opt/venv/bin/pygmentize /opt/venv/bin/cffi-gen-src && \
    find /opt/venv/lib/python*/site-packages/fontTools -name '*.c' -delete && \
    for f in $(find /opt/venv/lib/python*/site-packages/fontTools -name '*.so'); do \
      base=$(basename "$f" | cut -d. -f1); \
      [ -f "$(dirname "$f")/$base.py" ] && rm -f "$f"; \
    done || true; \
    rm -rf /opt/venv/lib/python*/site-packages/ocrmypdf/_exec/verapdf.py \
           /opt/venv/lib/python*/site-packages/ocrmypdf/rapidocr \
           /opt/venv/lib/python*/site-packages/ocrmypdf/builtin_plugins/rapidocr_ocr.py \
           /opt/venv/lib/python*/site-packages/ocrmypdf/builtin_plugins/pypdfium.py \
           /opt/venv/lib/python*/site-packages/ocrmypdf/builtin_plugins/null_ocr.py \
           /opt/venv/lib/python*/site-packages/ocrmypdf/extra_plugins/semfree.py \
           /opt/venv/lib/python*/site-packages/ocrmypdf/_pyinstaller \
           /opt/venv/lib/python*/site-packages/ocrmypdf/data/sRGB.icc \
           /opt/venv/lib/python*/site-packages/pikepdf/pdfa \
           /opt/venv/lib/python*/site-packages/pikepdf/form.py \
           /opt/venv/lib/python*/site-packages/pikepdf/canvas.py \
           /opt/venv/lib/python*/site-packages/pikepdf/jbig2.py && \
    find /opt/venv/lib/python*/site-packages/lxml \( -name '*.pyx' -o -name '*.pxi' -o -name '*.pxd' \) -delete && \
    find /opt/venv/lib/python*/site-packages/lxml -maxdepth 1 -name '*.h' -delete && \
    find /opt/venv/lib/python*/site-packages/rich/_unicode_data -name 'rich-*.py' ! -name 'rich-15.0.0.py' -delete && \
    find /opt/venv/lib/python*/site-packages/pdfminer/cmap -type f \( \
        -name '78-*' -o -name '78ms-*' -o -name '83pv-*' -o -name '90ms-*' -o -name '90msp-*' -o -name '90pv-*' -o \
        -name 'B5-*' -o -name 'B5pc-*' -o -name 'EUC-*' -o -name 'RKSJ-*' -o -name 'Add-*' -o -name 'Ext-*' -o \
        -name 'KSC-*' -o -name 'KSCms-UHC-*' -o -name 'KSCpc-*' -o -name 'Hankaku-*' -o -name 'GBK-*' -o \
        -name 'GBK2K-*' -o -name 'GBKp-EUC-*' -o -name 'GBpc-*' -o -name 'GBTpc-*' -o -name 'GB-*' -o \
        -name 'HKscs-*' -o -name 'HKm*-*' -o -name 'HKset-*' -o -name 'HK*-B5-*' -o -name 'HKgccs-*' -o \
        -name 'ETHK-B5-*' -o -name 'GBT-*' -o -name 'NWP-*' -o -name 'WP-Symbol*' -o \
        -name 'CNS-*' -o -name 'CNS1-*' -o -name 'CNS2-*' -o -name 'ETen-*' -o -name 'ETenms-*' -o \
        -name 'GB-EUC-*' -o -name 'H.json.gz' -o -name 'V.json.gz' \
        -o -name 'Uni*-UTF8-*.json.gz' -o -name 'Uni*-UTF32-*.json.gz' \) -delete && \
    test -f /opt/venv/lib/python*/site-packages/pdfminer/cmap/UniGB-UCS2-H.json.gz && \
    MULTIARCH_LIBDIR=$(find /usr/lib -maxdepth 1 -type d -name '*-linux-gnu' | head -1) && \
    for spec in "libtiff-*:libtiff.so.6" "libopenjp2-*:libopenjp2.so.7" \
                "libxcb-*:libxcb.so.1" "libXau-*:libXau.so.6" \
                "libfreetype-*:libfreetype.so.6"; do \
      soname="${spec##*:}"; \
      for f in /opt/venv/lib/python*/site-packages/pillow.libs/${spec%%:*}; do \
        [ -e "$f" ] && ln -sf "$MULTIARCH_LIBDIR/$soname" "$f"; \
      done; \
    done && \
    JPEG_LIB=$(ls /opt/venv/lib/python*/site-packages/pikepdf.libs/libjpeg-*.so.* 2>/dev/null | head -1); \
    for f in /opt/venv/lib/python*/site-packages/pillow.libs/libjpeg-*; do \
      if [ -n "$JPEG_LIB" ]; then \
        ln -sf "../pikepdf.libs/$(basename "$JPEG_LIB")" "$f"; \
      else \
        ln -sf "$MULTIARCH_LIBDIR/libjpeg.so.8" "$f"; \
      fi; \
    done; \
    rm -f /opt/venv/lib/python*/site-packages/pillow.libs/libzstd-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/liblzma-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/libpng16-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/libbrotlidec-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/libbrotlicommon-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/libavif-* \
          /opt/venv/lib/python*/site-packages/pillow.libs/libsharpyuv-* \
          /opt/venv/lib/python*/site-packages/PIL/_avif*.so \
          /opt/venv/lib/python*/site-packages/PIL/_webp*.so \
          /opt/venv/lib/python*/site-packages/PIL/_imagingtk*.so \
          /opt/venv/lib/python*/site-packages/PIL/_imagingmath*.so \
          /opt/venv/lib/python*/site-packages/PIL/_imagingmorph*.so && \
    PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "import pdfminer.pdfdocument, ocrmypdf, ocrmypdf.fpdf_renderer; print('pdfminer+ocrmypdf import OK without cryptography')" && \
    PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "from PIL import features; assert features.check('jpg') and features.check('jpg_2000') and features.check('libtiff'), 'pillow feature check failed'; print('pillow features OK')"; \
    find /opt/venv \( -name '*.so' -o -name '*.so.*' \) -type f -exec strip --strip-unneeded {} + 2>/dev/null || true; \
    find /opt/venv -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true


# Static unpaper on a minimal FFmpeg; Ubuntu's unpaper pulls the full codec stack
# (libavcodec + codec2/aom/x265/vpx/rav1e/librsvg…, ~70 MB) for two image formats.
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS unpaper-build
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends build-essential nasm pkg-config meson ninja-build curl ca-certificates xz-utils python3 python3-sphinx zlib1g-dev >/dev/null
RUN curl -fsSL https://ffmpeg.org/releases/ffmpeg-7.1.2.tar.xz | tar xJ -C /tmp && cd /tmp/ffmpeg-7.1.2 && \
    CFLAGS="-Os -fno-unwind-tables -fno-asynchronous-unwind-tables" CXXFLAGS="-Os -fno-unwind-tables -fno-asynchronous-unwind-tables" \
    ./configure --prefix=/opt/ff --enable-static --disable-shared --disable-programs --disable-doc --disable-network \
      --disable-autodetect --disable-everything --disable-avdevice --disable-avfilter --disable-swscale --disable-swresample --disable-postproc \
      --enable-protocol=file --enable-demuxer=image2 --enable-muxer=image2 \
      --enable-small \
      --enable-zlib --enable-decoder=png,pbm,pgm,ppm,pam --enable-parser=png --enable-encoder=pbm,pgm,ppm >/dev/null && \
    make -j"$(nproc)" >/dev/null && make install >/dev/null
RUN curl -fsSL https://github.com/unpaper/unpaper/archive/refs/tags/unpaper-7.0.0.tar.gz | tar xz -C /tmp && cd /tmp/unpaper-unpaper-7.0.0 && \
    PKG_CONFIG_PATH=/opt/ff/lib/pkgconfig CFLAGS="-fno-unwind-tables -fno-asynchronous-unwind-tables" meson setup build --buildtype=release -Doptimization=s -Dprefer_static=true >/dev/null && ninja -C build >/dev/null && \
    install -m755 build/unpaper /usr/local/bin/unpaper && strip --strip-unneeded /usr/local/bin/unpaper

# Minimal JRE: the full Temurin JRE ships every module plus four CDS archives (191 MB).
# Measured locally: this module set links to 66 MB. Java SE, legacy charsets, locale
# data and the crypto providers cover the app; jdk.management.agent is for JMX attach.
# Empirically trimmed (batch-drop + boot/smoke): prefs/rmi/scripting/jfr/
# incubator.vector/security.auth/sasl/transaction.xa/jdk.net all dropped from the root list
# (several return transitively). java.compiler MUST stay — Spring Data's AOT processor loads
# javax.lang.model.SourceVersion at boot. jdk.dynalink MUST stay — veraPDF's Rhino rule engine
# loads jdk.dynalink.Namespace (dropping it 500s every validation endpoint).
# jdk.crypto.cryptoki dropped: PKCS11 signing is desktop-only (server builds reject it).
# jdk.net MUST stay: HttpClient's system-connection factory (OAuth2 token clients)
# loads jdk.net.Sockets at startup; without it any oauth2.enabled=true boot dies.
FROM eclipse-temurin:25-jdk-noble@sha256:92587adbac1fd834b99eec8f7730ea84cd31e950f298655c43097f156a5583ca AS jre-build

RUN jlink \
      --add-modules java.base,java.compiler,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.sql,java.sql.rowset,java.xml,java.xml.crypto,jdk.dynalink,jdk.localedata,jdk.management,jdk.charsets,jdk.net,jdk.unsupported,jdk.zipfs,jdk.xml.dom \
      --strip-debug --no-man-pages --no-header-files --compress=zip-0 --include-locales=en,de,fr,es,pt,it,nl,pl,ru,ja,ko,zh-cn,zh-tw \
      --output /opt/jlinked \
    && find /opt/jlinked -name '*.so' -type f -exec strip --strip-unneeded {} + \
    && rm -f /opt/jlinked/lib/libawt_xawt.so /opt/jlinked/lib/libsplashscreen.so \
            /opt/jlinked/lib/libjsound.so /opt/jlinked/lib/libjawt.so \
            /opt/jlinked/lib/libjsig.so \
            /opt/jlinked/bin/rmiregistry \
            /opt/jlinked/conf/sound.properties \
            /opt/jlinked/conf/jaxp-strict.properties.template \
            /opt/jlinked/conf/net.properties \
            /opt/jlinked/conf/security/policy/README.txt \
            /opt/jlinked/conf/security/policy/unlimited/default_US_export.policy \
            /opt/jlinked/lib/classlist \
            /opt/jlinked/lib/jrt-fs.jar \
            /opt/jlinked/lib/psfont.properties.ja \
            /opt/jlinked/lib/psfontj2d.properties \
    && rm -rf /opt/jlinked/conf/sdp /opt/jlinked/conf/security/policy/limited \
    && find /opt/jlinked -exec touch -h -d '@315532800' {} +

# OS layer: ubuntu plus the apt install/prune in one stage, squashed into the
# final image below (the apt layer overwrites ~38 MB of ubuntu files and
# whiteouts ~23 MB more; separate layers would still pull those dead bytes).
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS apt-base
ARG APT_SNAPSHOT
# CA bootstrap for the https-only snapshot repos (minimal noble ships no bundle).
COPY --from=jre-build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

# Tesseract language packs beyond English are opt-in (each is 1.5-2.5 MB).
ARG TESSERACT_LANG_PACKAGES=tesseract-ocr-eng

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV DEBIAN_FRONTEND=noninteractive \
    LANGUAGE=en_US:en \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    set -eux; \
    cp -a /etc/apt/sources.list.d/ubuntu.sources /tmp/ubuntu.sources.live; \
    sed -i -E "s#^URIs:.*#URIs: https://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/#" \
      /etc/apt/sources.list.d/ubuntu.sources; \
    grep -qx "URIs: https://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/" \
      /etc/apt/sources.list.d/ubuntu.sources; \
    apt-get update > /tmp/apt-update.log 2>&1; \
    ! grep -q "Failed to fetch" /tmp/apt-update.log; \
    apt-get upgrade -y --no-install-recommends; \
    apt-get install -y --no-install-recommends \
      # Core tools
      ca-certificates tzdata tini bash fontconfig \
      # ffmpeg disabled due to raised CVEs
      # ffmpeg \
      # pngquant dropped: only reachable via OCRmyPDF -O>=2, which Stirling never
      # passes (stock _exec/pngquant.py tolerates the missing binary at -O1).
      # Fonts: full coverage for standard + fat variants. CJK comes from the compact
      # Droid fallback copied in below, not fonts-noto-cjk (45 MB of .ttc).
      # fonts-freefont-ttf dropped: its charsets resolve via DejaVu/Noto (verified
      # with fc-match for 2260/221e/1D11E/2708 with the package hidden).
      # fonts-liberation2/crosextra stay: PDFBox's font provider scans only system
      # font dirs, so dropping them silently degrades PDF/A embedding (Bold ->
      # Regular) even though fontconfig resolves via the jar-extracted copies.
      fonts-liberation2 \
      fonts-crosextra-caladea fonts-crosextra-carlito \
      # fonts-noto-* moved to the fat image only (docker/embedded/Dockerfile.fat
      # fat-fonts-build stage): exotic-script fontconfig coverage the jar-extracted
      # fonts + Liberation/Carlito/Caladea already cover for full/backend paths.
      # Python runtime
      python3 python3-packaging \
      libxml2 libxslt1.1 \
      # OCR binary is source-built in tesseract-build (apt's is stuck at 5.3.4 with
      # ESM-only security fixes); only the data packages install from apt here.
      # libarchive13t64 + the leptonica format libs are the source-built binary's
      # runtime closure (libleptonica.so itself comes from the same build stage).
      libarchive13t64 libpng16-16t64 libjpeg-turbo8 libtiff6 libwebp7 libwebpmux3 libopenjp2-7 \
      ${TESSERACT_LANG_PACKAGES} \
      # Tesseract OSD for orientation detection (load-bearing: --rotate-pages)
      tesseract-ocr-osd \
      # OpenMP runtime for the source-built tesseract (was transitive via pngquant)
      libgomp1 \
      # Graphics / AWT headless (no X11 libs: headless AWT and --without-x Ghostscript
      # link none of them, verified by ldd scan; libxcb1 stays for Pillow's _imaging)
      libfreetype6 libfontconfig1 libxcb1 \
      coreutils \
    ; \
    \
    # Force font cache rebuild
    fc-cache -f -v 2>&1 | awk 'NR <= 20'; \
    \
    # Cleanup stage.
    \
    apt-get autoremove --purge -y || true; \
    apt-get purge -y --allow-remove-essential apt gpgv libapt-pkg6.0t64 || true; \
    cp -a /tmp/ubuntu.sources.live /etc/apt/sources.list.d/ubuntu.sources; \
    rm -rf /var/lib/apt/lists/*; \
    \
    # Docs / man / info / icons / themes / GUI assets (headless server)
    rm -rf /usr/share/doc/* /usr/share/man/* /usr/share/info/* \
           /usr/share/lintian/* /usr/share/linda/* \
           /usr/share/icons/* /usr/share/themes/* \
           /usr/share/javascript/* \
           /usr/share/gtk-3.0/* \
           /usr/share/liblangtag/* \
           /usr/share/tcltk/* \
           /usr/share/python-wheels/* \
           /usr/share/glib-2.0/schemas/* \
           /usr/share/mime/* \
           /usr/share/xml/iso-codes \
           /usr/share/GConf \
           /usr/share/bash-completion \
           /usr/share/zsh \
           /usr/share/libmysofa \
           /usr/share/alsa \
           /usr/share/iso-codes \
           /usr/share/perl5 \
           /usr/share/libthai \
           /usr/share/libexttextcat \
           /usr/share/openal \
           /usr/share/gcc; \
    \
    find /usr/share/locale -mindepth 1 -maxdepth 1 -type d \
      ! -name 'en*' -exec rm -rf {} + 2>/dev/null || true; \
    rm -rf /usr/share/i18n/locales /usr/share/i18n/charmaps; \
    \
    rm -rf /usr/lib/python3.12/test \
           /usr/lib/python3.12/idlelib \
           /usr/lib/python3.12/tkinter \
           /usr/lib/python3.12/lib2to3 \
           /usr/lib/python3.12/pydoc_data; \
    \
    # Stdlib dead weight (hide-tested: full OCR jobs pass in both renderers).
    # unittest/asyncio/http stay: fpdf imports unittest.mock on the hOCR path.
    rm -rf /usr/lib/python3.12/xml/dom /usr/lib/python3.12/xml/sax \
           /usr/lib/python3.12/xmlrpc /usr/lib/python3.12/wsgiref \
           /usr/lib/python3.12/venv /usr/lib/python3.12/curses \
           /usr/lib/python3.12/dbm \
           /usr/share/python3; \
    rm -f /usr/lib/python3.12/turtle.py /usr/lib/python3.12/pydoc.py \
          /usr/lib/python3.12/doctest.py /usr/lib/python3.12/pdb.py \
          /usr/lib/python3.12/bdb.py /usr/lib/python3.12/trace.py \
          /usr/lib/python3.12/pstats.py /usr/lib/python3.12/profile.py \
          /usr/lib/python3.12/cProfile.py /usr/lib/python3.12/tabnanny.py \
          /usr/lib/python3.12/modulefinder.py /usr/lib/python3.12/pyclbr.py \
          /usr/lib/python3.12/antigravity.py /usr/lib/python3.12/this.py \
          /usr/lib/python3.12/mailbox.py /usr/lib/python3.12/imaplib.py \
          /usr/lib/python3.12/smtplib.py /usr/lib/python3.12/nntplib.py \
          /usr/lib/python3.12/ftplib.py /usr/lib/python3.12/aifc.py \
          /usr/lib/python3.12/telnetlib.py /usr/lib/python3.12/wave.py \
          /usr/lib/python3.12/sunau.py /usr/lib/python3.12/poplib.py \
          /usr/lib/python3.12/sndhdr.py /usr/lib/python3.12/imghdr.py \
          /usr/lib/python3.12/crypt.py /usr/lib/python3.12/http/server.py \
          /usr/lib/python3.12/_distutils_system_mod.py; \
    rm -f /usr/lib/python3.12/_sysconfigdata__linux_*.py; \
    rm -f /usr/lib/python3.12/lib-dynload/_test*.so \
          /usr/lib/python3.12/lib-dynload/_ctypes_test*.so \
          /usr/lib/python3.12/lib-dynload/_curses*.so \
          /usr/lib/python3.12/lib-dynload/ossaudiodev*.so \
          /usr/lib/python3.12/lib-dynload/audioop*.so \
          /usr/lib/python3.12/lib-dynload/_dbm*.so \
          /usr/lib/python3.12/lib-dynload/_lsprof*.so \
          /usr/lib/python3.12/lib-dynload/_crypt*.so \
          /usr/lib/python3.12/lib-dynload/readline*.so \
          /usr/lib/python3.12/lib-dynload/xx*.so \
          /usr/lib/python3.12/lib-dynload/_xx*.so; \
    \
    rm -rf /usr/lib/python3/dist-packages/scipy \
           /usr/lib/python3/dist-packages/sympy \
           /usr/lib/python3/dist-packages/mpmath; \
    \
    rm -rf \
      /usr/lib/python3/dist-packages/cffi \
      /usr/lib/python3/dist-packages/cffi-*.dist-info \
      /usr/lib/python3/dist-packages/_cffi_backend*.so \
      /usr/lib/python3/dist-packages/_cffi_backend*.cpython*.so \
      2>/dev/null || true; \
    \
    # Strip debug symbols from ALL shared libraries
    find /usr/lib -name '*.so*' -type f \
        -not -path '*/jvm/*' \
        -exec strip --strip-unneeded {} + 2>/dev/null || true; \
    \
    # Remove GPU backends not needed for headless operation.
    MULTIARCH_LIBDIR=$(dpkg-architecture -qDEB_HOST_MULTIARCH 2>/dev/null \
      || find /usr/lib -maxdepth 1 -type d -name '*-linux-gnu' | head -1); \
    rm -f \
      "${MULTIARCH_LIBDIR}"/libLLVM*.so* \
      "${MULTIARCH_LIBDIR}"/libgallium*.so* \
      2>/dev/null || true; \
    \
    find /usr/lib/python3* -type d -name __pycache__ \
        -exec rm -rf {} + 2>/dev/null || true; \
    find /usr/lib/python3* \( -name '*.pyc' -o -name '*.pyi' \) \
        -delete 2>/dev/null || true; \
    \
    rm -rf /usr/share/bug /usr/share/lintian /usr/share/linda \
           /var/lib/dpkg/info/*.list \
           /var/lib/dpkg/info/*.md5sums \
           /var/lib/dpkg/info/*.conffiles \
           /var/lib/dpkg/info/*.postinst \
           /var/lib/dpkg/info/*.preinst \
           /var/lib/dpkg/info/*.prerm \
           /var/lib/dpkg/info/*.postrm \
           /var/lib/dpkg/info/*.triggers \
           /var/lib/dpkg/info/*.shlibs \
           /var/lib/dpkg/info/*.symbols \
           /var/lib/dpkg/info/*.templates \
           /var/log/dpkg.log /var/log/apt/* \
           /usr/local/share/ghostscript/*/doc \
           /usr/local/share/ghostscript/*/examples; \
    \
    # Tesseract training configs (not needed for OCR, but keep configs/ for hocr/txt output)
    rm -rf /usr/share/tesseract-ocr/*/tessdata/tessconfigs; \
    rm -f /usr/bin/ambiguous_words /usr/bin/classifier_tester /usr/bin/cntraining \
          /usr/bin/combine_lang_model /usr/bin/combine_tessdata /usr/bin/dawg2wordlist \
          /usr/bin/lstmeval /usr/bin/lstmtraining /usr/bin/merge_unicharsets /usr/bin/mftraining \
          /usr/bin/text2image /usr/bin/shapeclustering /usr/bin/set_unicharset_properties \
          /usr/bin/unicharset_extractor /usr/bin/wordlist2dawg; \
    \
    find /usr/share/fonts/opentype -type f \
        ! -name '*Regular*' -delete 2>/dev/null || true; \
    # DejaVu: keep Regular and Bold only
    find /usr/share/fonts/truetype -name '*DejaVu*' \
        ! -name '*-Regular*' ! -name '*-Bold*' ! -name '*Bold.ttf' \
        ! -name 'DejaVuSans.ttf' ! -name 'DejaVuSerif.ttf' ! -name 'DejaVuSansMono.ttf' \
        -type f -delete 2>/dev/null || true; \
    # Remove empty font directories after cleanup
    find /usr/share/fonts -type d -empty -delete 2>/dev/null || true; \
    \
    # gconv: keep only essential charset conversion modules
    GCONV_DIR=$(find /usr/lib -type d -name gconv 2>/dev/null | head -1); \
    if [ -n "$GCONV_DIR" ] && [ -d "$GCONV_DIR" ]; then \
      mkdir -p /tmp/gconv-keep; \
      for mod in UTF-8.so UTF-16.so UTF-32.so UTF-7.so \
                 ISO8859-1.so ISO8859-15.so ISO8859-2.so ISO8859-9.so \
                 UNICODE.so CP1252.so CP1251.so CP1250.so \
                 EUC-JP.so EUC-KR.so EUC-CN.so \
                 SJIS.so SHIFT_JISX0213.so EUC-JP-MS.so GB18030.so BIG5.so \
                 gconv-modules gconv-modules.d gconv-modules.cache; do \
        [ -e "$GCONV_DIR/$mod" ] && \
          cp -a "$GCONV_DIR/$mod" /tmp/gconv-keep/ 2>/dev/null || true; \
      done; \
      rm -rf "$GCONV_DIR"/*; \
      cp -a /tmp/gconv-keep/* "$GCONV_DIR/" 2>/dev/null || true; \
      rm -rf /tmp/gconv-keep; \
    fi; \
    \
    # python encodings: keep only codecs reachable from startup + the OCR venv
    # (mirrors the gconv keep-list; lxml uses libxml2/iconv, pdfminer uses its own
    # CMap tables). __init__/aliases/utf_8 are startup-fatal if removed;
    # utf_16_be (pdfminer CMaps) and utf_32_be (fontTools subset via fpdf) are
    # exercised on every OCR job.
    ENC_DIR=$(find /usr/lib -maxdepth 3 -type d -name encodings 2>/dev/null | head -1); \
    if [ -n "$ENC_DIR" ]; then \
      mkdir -p /tmp/enc-keep; \
      for mod in __init__.py aliases.py charmap.py ascii.py latin_1.py utf_8.py \
                 utf_16.py utf_16_le.py utf_16_be.py utf_32.py utf_32_le.py utf_32_be.py \
                 utf_8_sig.py utf_7.py \
                 base64_codec.py bz2_codec.py zlib_codec.py hex_codec.py quopri_codec.py \
                 uu_codec.py rot_13.py unicode_escape.py raw_unicode_escape.py \
                 idna.py punycode.py \
                 iso8859_2.py iso8859_9.py iso8859_15.py cp1250.py cp1251.py cp1252.py cp437.py \
                 euc_jp.py euc_kr.py euc_jis_2004.py euc_jisx0213.py \
                 gb2312.py gbk.py gb18030.py big5.py big5hkscs.py \
                 cp932.py cp949.py cp950.py shift_jis.py shift_jis_2004.py shift_jisx0213.py \
                 iso2022_jp.py iso2022_jp_1.py iso2022_jp_2.py iso2022_jp_3.py \
                 iso2022_jp_2004.py iso2022_jp_ext.py iso2022_kr.py johab.py hz.py \
                 mac_roman.py; do \
        [ -e "$ENC_DIR/$mod" ] && cp -a "$ENC_DIR/$mod" /tmp/enc-keep/ 2>/dev/null || true; \
      done; \
      rm -rf "$ENC_DIR"/*; \
      cp -a /tmp/enc-keep/* "$ENC_DIR/" 2>/dev/null || true; \
      rm -rf /tmp/enc-keep; \
    fi; \
    \
    # Round-7 dead weight: perl-base (nothing invokes it), apt itself,
    # dpkg/debconf metadata caches, Mozilla CA sources (bundle file stays),
    # niche Noto faces, PAM debug modules, e2fs tools, X11 data, tini-static
    # and other never-invoked utilities.
    rm -f /usr/bin/perl /usr/bin/perl5.38.2 /usr/bin/tini-static \
          /usr/bin/ps /usr/bin/top /usr/bin/free /usr/bin/pgrep /usr/bin/pkill \
          /usr/bin/vmstat /usr/bin/w /usr/bin/uptime /usr/bin/watch /usr/bin/slabtop \
          /usr/lib/*-linux-gnu/libprocps* /usr/lib/*-linux-gnu/libproc2* \
          /usr/bin/localedef /usr/bin/tic /usr/bin/clear /usr/bin/tput \
          /usr/bin/dir /usr/bin/vdir /usr/bin/install \
          /usr/sbin/e2fsck /usr/sbin/debugfs /usr/sbin/mke2fs /usr/sbin/tune2fs \
          /usr/sbin/dumpe2fs /usr/sbin/resize2fs /usr/sbin/badblocks \
          /usr/sbin/fsck /usr/sbin/e2label; \
    rm -rf /usr/lib/*-linux-gnu/perl-base /usr/share/perl /usr/share/perl5 \
           /usr/share/ca-certificates /usr/share/X11 \
           /var/cache/debconf/*; \
    rm -f /var/lib/dpkg/status-old /var/lib/dpkg/available \
          /var/lib/apt/extended_states /var/lib/dpkg/info/*.config \
          /var/log/alternatives.log /var/log/fontconfig.log; \
    # libicu*: only libxml2 linked it, and the runtime stage overwrites libxml2
    # with the --without-icu build. X11/pango/cairo island: no shipped binary links
    # them (ldd-verified; headless AWT, --without-x GS, training-tools-free
    # tesseract). libXau/libxcb stay for Pillow. libsqlite3 stays: the fat image's
    # engine (system Python 3.12) imports sqlite3/sqlite-vec through it.
    rm -f /usr/lib/*-linux-gnu/libicu*.so* \
          /usr/lib/*-linux-gnu/libX11.so* /usr/lib/*-linux-gnu/libXext.so* \
          /usr/lib/*-linux-gnu/libXrender.so* /usr/lib/*-linux-gnu/libcairo*.so* \
          /usr/lib/*-linux-gnu/libpango*.so* /usr/lib/*-linux-gnu/libpixman*.so* \
          /usr/lib/*-linux-gnu/libharfbuzz.so*; \
    # Orphan clusters with zero runtime consumers (reverse-ldd verified over 475
    # ELFs): the p11-kit/GnuTLS stack (installed for the dropped PKCS11 module;
    # jdk.crypto.cryptoki dropped), libdb-5.3 (dbm.gnu loader deleted in the
    # Python trim), readline/ncurses leftovers (bash links only libtinfo),
    # the openssl CLI (libraries stay for qpdf/python), the dpkg suite (apt is
    # purged above; nothing at runtime invokes dpkg), setuid account tools
    # (init drops privileges via setpriv; useradd/getent stay), and fc-* tools
    # beyond fc-cache/fc-match (build asserts + BundledFontsExtractor use only
    # those two).
    rm -f /usr/lib/*-linux-gnu/libLerc.so* /usr/lib/*-linux-gnu/libjbig.so* \
          /usr/lib/*-linux-gnu/libdeflate.so* \
          /usr/lib/*-linux-gnu/libgnutls.so* /usr/lib/*-linux-gnu/libunistring.so* \
          /usr/lib/*-linux-gnu/libidn2.so* /usr/lib/*-linux-gnu/libtasn1.so* \
          /usr/lib/*-linux-gnu/libhogweed.so* /usr/lib/*-linux-gnu/libp11-kit.so* \
          /usr/lib/*-linux-gnu/libdb-5.3.so* \
          /usr/lib/*-linux-gnu/libbrotlienc.so* \
          /usr/lib/*-linux-gnu/libreadline.so* /usr/lib/*-linux-gnu/libhistory.so* \
          /usr/lib/*-linux-gnu/libncurses.so* /usr/lib/*-linux-gnu/libncursesw.so* \
          /usr/lib/*-linux-gnu/libformw.so* /usr/lib/*-linux-gnu/libmenu.so* \
          /usr/lib/*-linux-gnu/libpanel.so* \
          /usr/bin/openssl /usr/bin/c_rehash /usr/bin/trust /usr/bin/p11-kit \
          /usr/bin/dpkg /usr/bin/dpkg-deb /usr/bin/dpkg-query /usr/bin/dpkg-split \
          /usr/bin/dpkg-divert /usr/bin/dpkg-statoverride /usr/bin/dpkg-trigger \
          /usr/bin/su /usr/bin/mount /usr/bin/umount /usr/bin/passwd \
          /usr/bin/chfn /usr/bin/chsh /usr/bin/newgrp /usr/bin/gpasswd \
          /usr/bin/expiry /usr/bin/chage /sbin/unix_chkpwd \
          /usr/bin/fc-cat /usr/bin/fc-conflist /usr/bin/fc-list /usr/bin/fc-pattern \
          /usr/bin/fc-query /usr/bin/fc-scan /usr/bin/fc-validate; \
    rm -rf /usr/libexec/p11-kit* /usr/lib/*-linux-gnu/pkcs11; \
    iconvconfig 2>/dev/null || true; \
    find /usr/lib -path '*/security/pam_*.so' | while read -r mod; do \
      case "$mod" in \
        */pam_unix.so|*/pam_env.so|*/pam_limits.so|*/pam_deny.so| \
        */pam_permit.so|*/pam_securetty.so|*/pam_umask.so|*/pam_keyinit.so) ;; \
        *) rm -f "$mod" ;; \
      esac; \
    done; \
    \
    # /usr/sbin sweep: ~107 one-shot util-linux/e2fs/shadow binaries (~6 MB raw)
    # are never invoked in this image. Keep only what build-time runtime RUNs
    # and init touch (ldconfig pair, account tools for the user-create RUN,
    # update-ca-certificates); this deletion must stay in apt-base (pre-squash)
    # and after the iconvconfig call above, or the bytes still pull.
    find /usr/sbin -mindepth 1 -maxdepth 1 \( -type f -o -type l \) \
      ! -name ldconfig ! -name ldconfig.real ! -name useradd ! -name groupadd \
      ! -name userdel ! -name groupdel ! -name update-ca-certificates -delete; \
    # Slim OpenSSL leftovers from the distro libssl3: engines-3 (afalg/padlock/
    # loader_attic, ~200 KB) and the CA.pl/tsget scripts. The slim build's own
    # legacy.so is copied in the runtime stage; openssl.cnf stays (12 KB, the
    # default-provider section libcrypto reads at init).
    rm -rf /usr/lib/*-linux-gnu/engines-3 /usr/lib/ssl/misc; \
    \
    # Misc caches
    rm -rf /var/cache/fontconfig/* /tmp/*

# Strip lstm-word-dawg from the apt traineddata packs (accuracy-neutral, -3.7 MB
# per language measured); user-mounted tessdata is unaffected.
COPY strip_tessdata_dawg.py /tmp/strip_tessdata_dawg.py
RUN python3 /tmp/strip_tessdata_dawg.py && rm -f /tmp/strip_tessdata_dawg.py

# Subset osd.traineddata to Latin+Common+Cyrillic+Greek templates (10.6MB -> 0.53MB;
# excluded scripts abstain below the confidence gate instead of mis-rotating, measured).
COPY subset_osd.py /tmp/subset_osd.py
RUN python3 /tmp/subset_osd.py && rm -f /tmp/subset_osd.py

# Final runtime image - the actual base image, squashed to a single OS layer.
RUN     find /usr/lib/python3* -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true; \
    find /usr/lib/python3* \( -name '*.pyc' -o -name '*.pyi' \) -delete 2>/dev/null || true

FROM scratch AS runtime

COPY --from=apt-base / /

# Pre-create the JRE destination with normalized timestamps so the COPY layer
# below is byte-identical across variants (registry dedup): COPY stamps any
# parent dir it creates with build time, which the jre-build touch cannot reach.
RUN mkdir -p /opt/java/openjdk && touch -h -d '@315532800' /opt /opt/java /opt/java/openjdk

COPY --from=jre-build /opt/jlinked /opt/java/openjdk
COPY --from=jre-build /__cacert_entrypoint.sh /__cacert_entrypoint.sh

ENV DEBIAN_FRONTEND=noninteractive \
    LANGUAGE=en_US:en \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    JAVA_HOME=/opt/java/openjdk \
    JAVA_VERSION=jdk-25.0.5.1+2 \
    PATH=/opt/java/openjdk/bin:$PATH \
    TESS_BASE_PATH=/usr/share/tesseract-ocr/5/tessdata \
    TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata \
    PYTHONPYCACHEPREFIX=/tmp/stirling-pdf/pycache \
    GS_OPTIONS=-sFONTMAP=/usr/local/share/ghostscript/fonts/Fontmap

# Compact CJK fallback replaces fonts-noto-cjk; aliases cover common PDF families.
COPY fonts/DroidSansFallbackFull.ttf /usr/share/fonts/truetype/stirling/
COPY fonts/DroidSansFallbackFull-LICENSE.txt fonts/NotoSansCJK-OFL.txt /usr/share/doc/fonts-stirling/
COPY fontconfig/99-stirling-cjk.conf /etc/fonts/conf.d/
COPY fontconfig/98-stirling-extracted.conf /etc/fonts/conf.d/
COPY fonts/Fontmap.GS /usr/local/share/ghostscript/fonts/Fontmap
RUN fc-cache -f && \
    mkdir -p /usr/local/share/ghostscript/fonts/CIDFSubst && \
    ln -sf /usr/share/fonts/truetype/stirling/DroidSansFallbackFull.ttf \
      /usr/local/share/ghostscript/fonts/CIDFSubst/DroidSansFallback.ttf && \
    test -e /usr/local/share/ghostscript/fonts/CIDFSubst/DroidSansFallback.ttf && \
    test "$(fc-match -f '%{family}' 'Noto Sans CJK SC')" = "Droid Sans Fallback Full" && \
    test "$(fc-match -f '%{family}' 'sans-serif:lang=zh-tw')" = "Droid Sans Fallback Full" && \
    test "$(fc-match -f '%{file}' ':charset=9fa6')" = "/usr/share/fonts/truetype/stirling/DroidSansFallbackFull.ttf" && \
    test "$(fc-match -f '%{file}' ':charset=1100')" = "/usr/share/fonts/truetype/stirling/DroidSansFallbackFull.ttf" && \
    test "$(fc-match -f '%{file}' ':charset=2000b')" = "/usr/share/fonts/truetype/stirling/DroidSansFallbackFull.ttf" && \
    rm -rf /var/cache/fontconfig/*

# External tool layers, all use --link for independent layer caching and parallel pulls.
COPY --link --from=unpaper-build   /usr/local/bin/unpaper /usr/local/bin/unpaper
COPY --link --from=pdf-tools-build /usr/local/bin/qpdf    /usr/bin/qpdf
COPY --link --from=gs-build        /usr/local/bin/gs                /usr/local/bin/gs
# No /usr/local/share/ghostscript layer: GS serves resources from its embedded
# romfs (hide-tested: repair/compress/crop/OCR/PDF-X all pass with it absent).
# Python venv pre-built (no pip install at runtime, no build tools needed)
COPY --link --from=python-venv-build /opt/venv /opt/venv
COPY check_elf_deps.py /tmp/check_elf_deps.py

# Source-built artefacts placed by bind mount (no extra layers): tesseract +
# libtesseract + its configs, the non-ICU libxml2 over the distro library, and
# the shared libqpdf serving both the qpdf CLI and pikepdf.
RUN --mount=type=bind,from=tesseract-build,source=/stage/usr/local,target=/tess \
    --mount=type=bind,from=libxml2-build,source=/usr/local/lib,target=/xml2lib \
    --mount=type=bind,from=libtiff-build,source=/usr/local/lib,target=/tifflib \
    --mount=type=bind,from=pdf-tools-build,source=/usr/local/lib,target=/qpdflib \
    --mount=type=bind,from=openssl-build,source=/opt/openssl/lib,target=/ossllib \
    set -eux; \
    MULTIARCH_LIBDIR=$(find /usr/lib -maxdepth 1 -type d -name '*-linux-gnu' | head -1); \
    cp -a /tess/bin/tesseract /usr/bin/tesseract && chmod 0755 /usr/bin/tesseract; \
    find /tess/lib -maxdepth 2 \( -name 'libtesseract.so*' -o -name 'libleptonica.so*' \) -exec cp -a {} /usr/local/lib/ \; && \
    test -e /usr/local/lib/libleptonica.so && \
    mkdir -p /usr/share/tesseract-ocr/5/tessdata/configs; \
    cp -a /tess/share/tessdata/configs/pdf /tess/share/tessdata/configs/hocr \
      /tess/share/tessdata/configs/txt /usr/share/tesseract-ocr/5/tessdata/configs/; \
    cp -a /xml2lib/libxml2.so.2.9.14 "$MULTIARCH_LIBDIR/libxml2.so.2.9.14" && chmod 0644 "$MULTIARCH_LIBDIR/libxml2.so.2.9.14"; \
    cp -a /tifflib/libtiff.so.6.0.1 "$MULTIARCH_LIBDIR/libtiff.so.6.0.1" && chmod 0644 "$MULTIARCH_LIBDIR/libtiff.so.6.0.1"; \
    cp -a /ossllib/libcrypto.so.3* /ossllib/libssl.so.3* "$MULTIARCH_LIBDIR/" && \
    mkdir -p "$MULTIARCH_LIBDIR/ossl-modules" && cp -a /ossllib/ossl-modules/legacy.so "$MULTIARCH_LIBDIR/ossl-modules/"; \
    cp -a /qpdflib/libqpdf.so* /usr/local/lib/; \
    ldconfig /usr/local/lib; \
    ldconfig; \
    /usr/bin/tesseract --version | head -1; \
    lang_stderr="$(/usr/bin/tesseract --list-langs 2>&1 >/dev/null)"; \
    test -z "$lang_stderr" || { echo "tesseract --list-langs wrote to stderr: $lang_stderr" >&2; exit 1; }; \
    /usr/bin/tesseract --list-langs | grep -qx eng; \
    /usr/bin/tesseract --list-langs | grep -qx osd; \
    printf 'test' | iconv -f SHIFT_JIS -t UTF-8 >/dev/null; \
    PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "from lxml import etree; etree.fromstring(b'<?xml version=\"1.0\" encoding=\"Shift_JIS\"?><a/>'); print('lxml Shift_JIS parse OK')"; \
    PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "import io; from PIL import Image; im=Image.new('RGB', (8, 8), (255, 0, 0)); buf=io.BytesIO(); im.save(buf, 'TIFF'); buf.seek(0); out=Image.open(buf); out.load(); assert out.size == (8, 8) and out.getpixel((0, 0)) == (255, 0, 0), 'TIFF roundtrip failed'; print('pillow TIFF roundtrip OK')"; \
    python3 /tmp/check_elf_deps.py /usr/lib /usr/local/lib /usr/bin /opt/venv && rm -f /tmp/check_elf_deps.py

# Removing a package can silently drop a shared library another tool links; fail the build instead.
RUN ldconfig /usr/local/lib && \
    for bin in /usr/local/bin/gs /usr/bin/qpdf /usr/bin/tesseract /usr/local/bin/unpaper; do \
      if ldd "$bin" | grep 'not found'; then echo "missing library for $bin" >&2; exit 1; fi; \
    done && \
    PYTHONDONTWRITEBYTECODE=1 \
      /opt/venv/bin/python -c "import pdfminer.pdfdocument; print('pdfminer OK (cryptography pruned, lazy import)')" && \
    PYTHONDONTWRITEBYTECODE=1 \
      /opt/venv/bin/python -c "import ocrmypdf; print('ocrmypdf OK')" && \
    find /opt/venv -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true; \
    rm -rf /var/cache/fontconfig/*

# GS Fontmap assert runs here, after the bind-mount swap above: before it,
# PIL still resolved the distro libtiff whose orphan codecs are deleted.
# Unembedded Base14 must resolve through the shipped Fontmap (romfs Nimbus
# faces are trimmed); a silent empty page here is the failure this guards.
RUN PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "from fpdf import FPDF; pdf = FPDF(); pdf.add_page(); pdf.set_font('helvetica', size=12); pdf.cell(text='Hello'); pdf.output('/tmp/gs-fonttest.pdf')" && \
    test -f /usr/local/share/ghostscript/fonts/Fontmap && \
    gs -sDEVICE=pnggray -r72 -o /tmp/gs-out.png /tmp/gs-fonttest.pdf && \
    PYTHONDONTWRITEBYTECODE=1 /opt/venv/bin/python -c "from PIL import Image; assert Image.open('/tmp/gs-out.png').convert('L').getextrema()[0] < 128, 'no ink: unembedded Helvetica did not render'" && \
    gs -sDEVICE=pnggray -r200 -o /tmp/gs-ocr.png /tmp/gs-fonttest.pdf >/dev/null 2>&1 && \
    /usr/bin/tesseract /tmp/gs-ocr.png stdout 2>/dev/null | grep -q 'Hello' && \
    rm -f /tmp/gs-fonttest.pdf /tmp/gs-out.png /tmp/gs-ocr.png && \
    rm -rf /var/cache/fontconfig/*

# Non-root user
ARG PUID=1000
ARG PGID=1000

RUN set -eux; \
    userdel -r ubuntu 2>/dev/null || true; \
    groupdel ubuntu 2>/dev/null || true; \
    if ! getent group stirlingpdfgroup >/dev/null 2>&1; then \
      groupadd -g "${PGID}" stirlingpdfgroup 2>/dev/null \
        || groupadd stirlingpdfgroup; \
    fi; \
    if ! id -u stirlingpdfuser >/dev/null 2>&1; then \
      useradd -m -u "${PUID}" -g stirlingpdfgroup \
        -d /home/stirlingpdfuser -s /bin/bash stirlingpdfuser 2>/dev/null \
        || useradd -m -g stirlingpdfgroup \
          -d /home/stirlingpdfuser -s /bin/bash stirlingpdfuser; \
    fi

# Application directories
RUN set -eux; \
    mkdir -p /configs /configs/cache /configs/heap_dumps /logs /customFiles \
             /pipeline/watchedFolders /pipeline/finishedFolders \
             /storage \
             /tmp/stirling-pdf/heap_dumps; \
    chown -R stirlingpdfuser:stirlingpdfgroup \
      /home/stirlingpdfuser /configs /logs /customFiles /pipeline /storage \
      /tmp/stirling-pdf; \
    chmod 750 /tmp/stirling-pdf; \
    chmod 750 /tmp/stirling-pdf/heap_dumps

# Tool symlinks
RUN set -eux; \
    ln -sf /opt/venv/bin/ocrmypdf   /usr/local/bin/ocrmypdf

# Metadata labels - base image
LABEL org.opencontainers.image.title="Stirling-PDF Base" \
      org.opencontainers.image.description="Pre-built base image with Ghostscript, QPDF, OCRmyPDF and dependencies" \
      org.opencontainers.image.source="https://github.com/Stirling-Tools/Stirling-PDF" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.vendor="Stirling-Tools" \
      org.opencontainers.image.url="https://www.stirlingpdf.com" \
      org.opencontainers.image.documentation="https://docs.stirlingpdf.com" \
      maintainer="Stirling-Tools" \
      org.opencontainers.image.authors="Stirling-Tools"

ENTRYPOINT ["/__cacert_entrypoint.sh"]
CMD ["bash"]
