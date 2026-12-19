# syntax=docker/dockerfile:1

# Stirling-PDF Base Image
# Pre-built tools: Ghostscript, QPDF, unpaper, Tesseract, Python venv with OCR packages, jlinked JRE
# This image is reused by Dockerfile and Dockerfile.fat to avoid rebuilding tools on every app release

ARG TARGETPLATFORM

# Stage 2: Build Ghostscript from source
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS gs-build
ARG TARGETPLATFORM
ARG GS_VERSION=10.08.0

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/gs-build,id=gs-build-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl ca-certificates libfontconfig1-dev && rm -rf /var/lib/apt/lists/* && \
    GS_TAG="gs$(printf '%s' "${GS_VERSION}" | tr -d '.')" && \
    cd /tmp/gs-build && \
    rm -rf ghostscript-* && \
    (test -d "ghostscript-${GS_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/${GS_TAG}/ghostscript-${GS_VERSION}.tar.gz" | tar xz) && \
    cd "ghostscript-${GS_VERSION}" && \
    ./configure \
      --prefix=/usr/local \
      --without-x \
      --disable-cups \
      --disable-gtk && \
    make -j"$(nproc)" && \
    make install && \
    cd ..


# Stage 3: Build QPDF
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS pdf-tools-build
ARG TARGETPLATFORM
ARG QPDF_VERSION=12.4.2

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/tmp/pdf-tools-build,id=pdf-tools-${TARGETPLATFORM:-local} \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake libssl-dev libjpeg-dev zlib1g-dev curl ca-certificates pkg-config \
      && rm -rf /var/lib/apt/lists/* && \
    cd /tmp/pdf-tools-build && \
    rm -rf qpdf-* && \
    (test -d "qpdf-${QPDF_VERSION}" || curl -fsSL --max-time 300 --retry 3 --retry-delay 5 "https://github.com/qpdf/qpdf/releases/download/v${QPDF_VERSION}/qpdf-${QPDF_VERSION}.tar.gz" | tar xz) && \
    cd "qpdf-${QPDF_VERSION}" && \
    cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DALLOW_CRYPTO_OPENSSL=ON -DDEFAULT_CRYPTO=openssl && \
    cmake --build build --parallel "$(nproc)" && \
    cmake --install build --strip


# Stage 4: Build Python venv
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS python-venv-build
ARG TARGETPLATFORM

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv python3-dev build-essential libxml2-dev libxslt1-dev \
      ca-certificates binutils && \
    rm -rf /var/lib/apt/lists/*

RUN --mount=type=cache,target=/root/.cache/pip,sharing=locked \
    python3 -m venv /opt/venv --system-site-packages && \
    /opt/venv/bin/pip install --no-cache-dir --prefer-binary --only-binary=:all: \
      pdf2image ocrmypdf \
      cryptography "pillow>=13.0.0" "Brotli>=1.2.1"

RUN find /opt/venv -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true && \
    find /opt/venv \( -name '*.pyc' -o -name '*.pyi' \) -delete 2>/dev/null || true && \
    rm -rf /opt/venv/lib/python*/site-packages/pip \
           /opt/venv/lib/python*/site-packages/pip-*.dist-info \
           /opt/venv/lib/python*/site-packages/setuptools \
           /opt/venv/lib/python*/site-packages/setuptools-*.dist-info && \
    find /opt/venv -name '*.so' -exec strip --strip-unneeded {} + 2>/dev/null || true


# Stage 5: Build unpaper on a minimal static FFmpeg (file I/O, PNG and PNM only)
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS unpaper-build
ARG FFMPEG_VERSION=7.1.2
ARG FFMPEG_SHA256=089bc60fb59d6aecc5d994ff530fd0dcb3ee39aa55867849a2bbc4e555f9c304
ARG UNPAPER_VERSION=7.0.0
ARG UNPAPER_SHA256=2575fbbf26c22719d1cb882b59602c9900c7f747118ac130883f63419be46a80

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential nasm pkg-config meson ninja-build curl ca-certificates xz-utils \
      python3 python3-sphinx zlib1g-dev && \
    rm -rf /var/lib/apt/lists/*

RUN <<EOF
set -eux
cd /tmp
curl -fsSL --retry 3 -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz"
echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c -
tar xJf ffmpeg.tar.xz
cd "ffmpeg-${FFMPEG_VERSION}"
./configure \
  --prefix=/opt/ff \
  --enable-static --disable-shared \
  --disable-programs --disable-doc --disable-network --disable-autodetect --disable-everything \
  --disable-avdevice --disable-avfilter --disable-swscale --disable-swresample --disable-postproc \
  --enable-protocol=file \
  --enable-demuxer=image2 --enable-muxer=image2 \
  --enable-zlib \
  --enable-parser=png \
  --enable-decoder=png,pbm,pgm,pgmyuv,ppm,pam \
  --enable-encoder=pbm,pgm,pgmyuv,ppm,pam
make -j"$(nproc)"
make install
EOF

RUN <<EOF
set -eux
cd /tmp
curl -fsSL --retry 3 -o unpaper.tar.xz \
  "https://github.com/unpaper/unpaper/releases/download/unpaper-${UNPAPER_VERSION}/unpaper-${UNPAPER_VERSION}.tar.xz"
echo "${UNPAPER_SHA256}  unpaper.tar.xz" | sha256sum -c -
tar xJf unpaper.tar.xz
cd "unpaper-${UNPAPER_VERSION}"
PKG_CONFIG_PATH=/opt/ff/lib/pkgconfig meson setup build --buildtype=release -Dprefer_static=true
ninja -C build
install -m755 -s build/unpaper /usr/local/bin/unpaper
EOF


# Stage 6: Build Tesseract on a static Leptonica (no curl, archive, graphics or training tools)
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS tesseract-build
ARG LEPTONICA_VERSION=1.87.0
ARG LEPTONICA_SHA256=c73363397f96eb1295602bf44d708a994ad42046c791bf03ea0505d829bdb6a7
ARG TESSERACT_VERSION=5.5.5
ARG TESSERACT_SHA256=b02cf6f37cfc95be5bf7e4b2d39e51997b1ac41f7beb4e2bd16777bb67561c79

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake pkg-config curl ca-certificates \
      libpng-dev libjpeg-turbo8-dev zlib1g-dev libtiff-dev && \
    rm -rf /var/lib/apt/lists/*

RUN <<EOF
set -eux
cd /tmp
curl -fsSL --retry 3 -o leptonica.tar.gz \
  "https://github.com/DanBloomberg/leptonica/releases/download/${LEPTONICA_VERSION}/leptonica-${LEPTONICA_VERSION}.tar.gz"
echo "${LEPTONICA_SHA256}  leptonica.tar.gz" | sha256sum -c -
tar xzf leptonica.tar.gz
cmake -S "leptonica-${LEPTONICA_VERSION}" -B lept-build \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=/opt/lept \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_PROG=OFF -DSW_BUILD=OFF \
  -DENABLE_PNG=ON -DENABLE_JPEG=ON -DENABLE_ZLIB=ON -DENABLE_TIFF=ON \
  -DENABLE_OPENJPEG=OFF -DENABLE_WEBP=OFF -DENABLE_GIF=OFF
cmake --build lept-build -j"$(nproc)"
cmake --install lept-build
EOF

RUN <<EOF
set -eux
cd /tmp
curl -fsSL --retry 3 -o tesseract.tar.gz \
  "https://github.com/tesseract-ocr/tesseract/archive/refs/tags/${TESSERACT_VERSION}.tar.gz"
echo "${TESSERACT_SHA256}  tesseract.tar.gz" | sha256sum -c -
tar xzf tesseract.tar.gz
cmake -S "tesseract-${TESSERACT_VERSION}" -B tess-build \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_PREFIX_PATH=/opt/lept \
  -DCMAKE_INSTALL_PREFIX=/opt/tess \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_TRAINING_TOOLS=OFF -DBUILD_TESTS=OFF \
  -DDISABLE_CURL=ON -DDISABLE_ARCHIVE=ON -DGRAPHICS_DISABLED=ON \
  -DOPENMP_BUILD=OFF -DSW_BUILD=OFF -DENABLE_LTO=OFF
cmake --build tess-build -j"$(nproc)"
cmake --install tess-build
strip /opt/tess/bin/tesseract
EOF


# Stage 7: jlink a trimmed Corretto JRE; Temurin has no build with the Base64 intrinsic fix yet
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS jre-build
ARG TARGETARCH
ARG CORRETTO_VERSION=25.0.5.1.2
# Generic tarball bundles libjpeg/giflib; the AL2023 image's JDK links system libs Ubuntu lacks
ARG CORRETTO_SHA256_AMD64=8d2be3f035dbdb7f7475e2f7009b7dc20683bfc351ad41064218c8de596c9644
ARG CORRETTO_SHA256_ARM64=9370d3e5bcf0d165e6be4a78c3f6b57160af16d3033319af583800251eb91df2

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends binutils curl ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY jre-modules.txt /tmp/jre-modules.txt
RUN <<EOF
set -eux
case "${TARGETARCH:-amd64}" in
  amd64) arch=x64;     sha="${CORRETTO_SHA256_AMD64}" ;;
  arm64) arch=aarch64; sha="${CORRETTO_SHA256_ARM64}" ;;
  *) echo "unsupported arch ${TARGETARCH}" >&2; exit 1 ;;
esac
cd /tmp
curl -fsSL --retry 3 -o corretto.tar.gz \
  "https://corretto.aws/downloads/resources/${CORRETTO_VERSION}/amazon-corretto-${CORRETTO_VERSION}-linux-${arch}.tar.gz"
echo "${sha}  corretto.tar.gz" | sha256sum -c -
mkdir jdk && tar xzf corretto.tar.gz -C jdk --strip-components=1
jdk/bin/jlink \
  --add-modules "$(grep -v '^#' /tmp/jre-modules.txt | paste -sd, -)" \
  --strip-debug --no-header-files --no-man-pages \
  --output /opt/jre
EOF


# Final runtime image - the actual base image
FROM ubuntu:noble@sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852 AS runtime

ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"
COPY --link --from=jre-build /opt/jre ${JAVA_HOME}

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    TESS_BASE_PATH=/usr/share/tesseract-ocr/5/tessdata \
    TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    set -eux; \
    apt-get update; \
    apt-get upgrade -y --no-install-recommends; \
    apt-get install -y --no-install-recommends \
      # Core tools
      ca-certificates tzdata tini bash fontconfig curl \
      # ffmpeg disabled due to raised CVEs
      # ffmpeg \
      poppler-utils \
      pngquant \
      # Fonts: full coverage for standard + fat variants
      fonts-dejavu \
      fonts-liberation2 \
      fonts-crosextra-caladea fonts-crosextra-carlito \
      fonts-noto-core fonts-noto-mono fonts-noto-extra \
      fonts-noto-cjk poppler-data \
      fonts-freefont-ttf fonts-terminus \
      # Python runtime
      python3 python3-packaging \
      libxml2 \
      # OCR (libs below are what the source-built tesseract links)
      libtiff6 libpng16-16t64 libjpeg-turbo8 \
      tesseract-ocr-eng tesseract-ocr-deu tesseract-ocr-fra \
      tesseract-ocr-por tesseract-ocr-chi-sim \
      # Tesseract OSD for orientation detection
      tesseract-ocr-osd \
      # Graphics / AWT headless
      libfreetype6 libfontconfig1 libx11-6 libxt6 libxext6 libxrender1 \
      libxtst6 libxi6 libxinerama1 libxkbcommon0 libsm6 libice6 \
      coreutils \
    ; \
    \
    # Force font cache rebuild
    fc-cache -f -v 2>&1 | awk 'NR <= 20'; \
    \
    # Cleanup stage.
    \
    apt-get autoremove --purge -y || true; \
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
    \
    # Noto fonts: keep Regular weight only (~370MB savings)
    find /usr/share/fonts/truetype/noto -type f \
        ! -name '*Regular*' -delete 2>/dev/null || true; \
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
                 SHIFT_JIS.so GB18030.so BIG5.so \
                 gconv-modules gconv-modules.d gconv-modules.cache; do \
        [ -e "$GCONV_DIR/$mod" ] && \
          cp -a "$GCONV_DIR/$mod" /tmp/gconv-keep/ 2>/dev/null || true; \
      done; \
      rm -rf "$GCONV_DIR"/*; \
      cp -a /tmp/gconv-keep/* "$GCONV_DIR/" 2>/dev/null || true; \
      rm -rf /tmp/gconv-keep; \
    fi; \
    \
    # Misc caches
    rm -rf /var/cache/fontconfig/* /tmp/*

# External tool layers, all use --link for independent layer caching and parallel pulls.
COPY --link --from=pdf-tools-build /usr/local/bin/qpdf    /usr/bin/qpdf
COPY --link --from=gs-build        /usr/local/bin/gs                /usr/local/bin/gs
COPY --link --from=gs-build        /usr/local/share/ghostscript     /usr/local/share/ghostscript
COPY --link --from=unpaper-build   /usr/local/bin/unpaper           /usr/local/bin/unpaper
COPY --link --from=tesseract-build /opt/tess/bin/tesseract          /usr/local/bin/tesseract
COPY --link --from=tesseract-build /opt/tess/share/tessdata/configs/ /usr/share/tesseract-ocr/5/tessdata/configs/
# Python venv pre-built (no pip install at runtime, no build tools needed)
COPY --link --from=python-venv-build /opt/venv /opt/venv

# Removing a package can silently drop a shared library another tool links; fail the build instead.
RUN ldconfig /usr/local/lib && \
    for bin in /usr/local/bin/gs /usr/bin/qpdf /usr/local/bin/tesseract /usr/local/bin/unpaper \
               /usr/bin/pngquant /usr/bin/pdftoppm; do \
      test -x "$bin" || { echo "missing $bin" >&2; exit 1; }; \
      if ldd "$bin" | grep 'not found'; then echo "missing library for $bin" >&2; exit 1; fi; \
    done && \
    # libjsound needs ALSA, which headless runs never load
    for lib in "${JAVA_HOME}"/lib/*.so; do \
      [ "${lib##*/}" = libjsound.so ] && continue; \
      if LD_LIBRARY_PATH="${JAVA_HOME}/lib/server" ldd "$lib" | grep 'not found'; then echo "missing library for $lib" >&2; exit 1; fi; \
    done && \
    tesseract --version && tesseract --list-langs && unpaper --version && java -version && \
    PYTHONDONTWRITEBYTECODE=1 \
      /opt/venv/bin/python -c "import cffi; print('cffi OK:', cffi.__version__)" && \
    PYTHONDONTWRITEBYTECODE=1 \
      /opt/venv/bin/python -c "import ocrmypdf; print('ocrmypdf OK')" && \
    { find /opt/venv -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true; }

# Non-root user
ARG PUID=1000
ARG PGID=1000

RUN set -eux; \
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
    ln -sf /opt/venv/bin/ocrmypdf   /usr/local/bin/ocrmypdf; \
    fc-cache -f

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

