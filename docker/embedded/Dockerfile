# Stirling-PDF - Full version (embedded frontend)
# Uses pre-built base image for fast builds

ARG BASE_VERSION=1.2.0@sha256:2e97e233a716a4f32acb14c6af93999d6d9735a4e4b711338a24c8574a8c409f
ARG BASE_IMAGE=stirlingtools/stirling-pdf-base:${BASE_VERSION}

# Stage 1: Build the Java application and frontend
FROM gradle:9.9.2-jdk25@sha256:a16370cdf4fab2bdec80810ba7f7d577fc2ce86eb1332b067031fcc19d947ed5 AS app-build

ARG TASK_VERSION=3.54.0
ARG NODE_MAJOR_VERSION=24
# Ubuntu 26.04's uutils `env` rejects `#!/usr/bin/env …` shebangs when QEMU
# emulates this stage (arm64), killing npm/npx. Point `env` at GNU env.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && update-ca-certificates \
    && curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR_VERSION}.x" | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && if [ -e /usr/bin/gnuenv ]; then ln -sf /usr/bin/gnuenv /usr/bin/env; fi \
    && ARCH=$(dpkg --print-architecture) \
    && curl -fsSL "https://github.com/go-task/task/releases/download/v${TASK_VERSION}/task_${TASK_VERSION}_linux_${ARCH}.deb" -o /tmp/task.deb \
    && dpkg -i /tmp/task.deb \
    && rm /tmp/task.deb \
    && rm -rf /var/lib/apt/lists/*

# The standard image does not bake the detection model or the ONNX runtime: the
# download-on-first-use path (FormDetectionModelManager) fetches the model by
# pinned URL+SHA256 when an admin enables the feature. The fat image bakes both
# for air-gapped deployments. To bake here instead, restore the URL below and pass
# -PbundleOnnxRuntime=true to the gradle build.
ARG FORM_DETECTION_MODEL_URL="" 
ARG FORM_DETECTION_MODEL_SHA256="de43bb39adb08459fe62fa1a7be6bfb4f2d397bb034c46055f3b8fa3d04fc8f4"
ARG FORM_DETECTION_MODEL_ID="ffdetr"
RUN mkdir -p /preinstalled-models \
    && if [ -n "${FORM_DETECTION_MODEL_URL}" ]; then \
         curl -fSL "${FORM_DETECTION_MODEL_URL}" -o "/preinstalled-models/${FORM_DETECTION_MODEL_ID}.onnx" \
         && echo "${FORM_DETECTION_MODEL_SHA256}  /preinstalled-models/${FORM_DETECTION_MODEL_ID}.onnx" | sha256sum -c -; \
       else \
         echo "No form-detection model pre-bundled (FORM_DETECTION_MODEL_URL unset)"; \
       fi && touch -h -d '@315532800' /preinstalled-models/* 2>/dev/null || true

# JDK 25+: --add-exports is no longer accepted via JAVA_TOOL_OPTIONS; use JDK_JAVA_OPTIONS instead
ENV JDK_JAVA_OPTIONS="--add-exports=jdk.compiler/com.sun.tools.javac.api=ALL-UNNAMED \
  --add-exports=jdk.compiler/com.sun.tools.javac.file=ALL-UNNAMED \
  --add-exports=jdk.compiler/com.sun.tools.javac.parser=ALL-UNNAMED \
  --add-exports=jdk.compiler/com.sun.tools.javac.tree=ALL-UNNAMED \
  --add-exports=jdk.compiler/com.sun.tools.javac.util=ALL-UNNAMED"

WORKDIR /app

COPY build.gradle settings.gradle gradlew ./
COPY gradle/                               gradle/
COPY buildSrc/build.gradle                 buildSrc/
COPY buildSrc/src/main/                    buildSrc/src/main/
COPY app/core/build.gradle                  app/core/
COPY app/common/build.gradle                app/common/
COPY app/log4j-shim/build.gradle          app/log4j-shim/
COPY app/proprietary/build.gradle           app/proprietary/

# Use system gradle instead of gradlew to avoid SSL issues downloading gradle distribution on emulated arm64
RUN gradle dependencies --no-daemon || true

COPY . .

ARG STIRLING_FLAVOR=proprietary
ENV STIRLING_FLAVOR=${STIRLING_FLAVOR}
# Include the processor (admin portal) in the bundled editor; false leaves it out.
ARG BUILD_PORTAL=true

# Which Stirling account the portal connects to. Build-time because Vite inlines VITE_* into the
# bundle; there is no runtime override. Empty keeps the committed frontend .env defaults, which are
# production Stirling, so a stock image links with no build args. Overriding VITE_SAAS_API_URL
# also means setting STIRLING_BILLING_ACCOUNT_LINK_SAAS_BASE_URL on the container, or the browser
# and the server link against different SaaS. The publishable key is client-side by design, not a
# secret. Pass the URL and the key from the same Supabase project or the browser accepts the pair
# and Supabase rejects it, which surfaces later as "session expired".
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY=""
ARG VITE_SAAS_API_URL=""

# Bundle only the JPDFium native for this image's target arch.
ARG TARGETARCH
# Every ARG reaches RUN as an environment variable, empty ones included, and Vite lets any VITE_*
# in process.env beat the .env files. Unset the empty ones or they blank the committed defaults.
RUN JPDFIUM_PLATFORM="$([ "$TARGETARCH" = arm64 ] && echo linux-arm64 || echo linux-x64)" && \
    if [ -z "${VITE_SUPABASE_URL}" ]; then unset VITE_SUPABASE_URL; fi; \
    if [ -z "${VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}" ]; then unset VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY; fi; \
    if [ -z "${VITE_SAAS_API_URL}" ]; then unset VITE_SAAS_API_URL; fi; \
    STIRLING_FLAVOR=${STIRLING_FLAVOR} \
    gradle clean build \
      -PbuildWithFrontend=true \
      -PbuildWithPortal=${BUILD_PORTAL} \
      -PjpdfiumPlatforms="$JPDFIUM_PLATFORM" \
      -PexcludeBrotliSiblings=true \
      -x spotlessApply -x spotlessCheck -x test -x sonarqube \
      --no-daemon

# Normalize restart-helper timestamps for cross-variant layer dedup.
RUN touch -h -d '@315532800' /app/build/libs/restart-helper.jar

# Stage 2: Extract Spring Boot Layers
FROM eclipse-temurin:25-jre-noble@sha256:a98128a57de944a72bd31fbc79b898edd5a5864d3652071d5bbd2160ab7d7dce AS jar-extract
WORKDIR /tmp
COPY --from=app-build /app/app/core/build/libs/*.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --layers --destination /layers

# Strip the bundled ONNX Runtime's natives down to the target Linux arch (~42MB jar -> ~8MB).
COPY scripts/slim-onnxruntime.sh /tmp/slim-onnxruntime.sh
COPY scripts/slim-jar-surgery.py /tmp/slim-jar-surgery.py
COPY scripts/check-spi-providers.py /tmp/check-spi-providers.py
COPY scripts/check-log4j-shim-linkage.py /tmp/check-log4j-shim-linkage.py
COPY scripts/strip-app-locales.py /tmp/strip-app-locales.py
RUN apt-get update \
    && apt-get install -y --no-install-recommends zip python3 \
    && rm -rf /var/lib/apt/lists/* \
    && sh /tmp/slim-onnxruntime.sh /layers \
    && python3 /tmp/slim-jar-surgery.py /layers/dependencies/lib --drop-versions --drop-lvt && python3 /tmp/slim-jar-surgery.py /layers/dependencies-enterprise/lib --drop-versions --drop-lvt

# spring-boot-jarmode-tools only serves the build-stage `extract` invocation (the
# fat jar's own copy runs it); the extracted lib copy is dead at runtime.
# jetty-xml's XmlConfiguration path only runs on a jetty-web.xml embedded Boot
# never supplies (XmlParser descriptor classes stay with ee11-servlet).
# SAML tail jars with zero CP reachability from the POST-binding RP path:
# velocity (Shibboleth IdP templates), soap api/impl (WS-* bindings), storage
# api (replay services), shib-security (IdP sealing). Boot smoke gates these.
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/spring-boot-jarmode-tools-*.jar $d/jetty-xml-*.jar \
              $d/velocity-engine-core-*.jar $d/shib-velocity-*.jar \
              $d/opensaml-soap-api-*.jar $d/opensaml-soap-impl-*.jar \
              $d/opensaml-storage-api-*.jar $d/shib-security-*.jar; \
    done

# Drop the cluster-only Redis client stack unless INCLUDE_REDIS_CLIENT=true (multinode builds).
# The valkey beans are property-gated with in-process fallbacks in :common, and ClusterConfig
# fails fast naming this flag when valkey is configured without the client.
ARG INCLUDE_REDIS_CLIENT=false
RUN if [ "$INCLUDE_REDIS_CLIENT" != "true" ]; then \
      for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
        rm -f $d/lettuce-core-*.jar $d/spring-data-redis-*.jar \
              $d/spring-boot-data-redis-*.jar $d/commons-pool2-*.jar \
              $d/bucket4j_jdk17-lettuce-*.jar $d/bucket4j_jdk17-redis-common-*.jar \
              $d/redis-authx-core-*.jar $d/reactor-core-*.jar \
              $d/reactive-streams-*.jar $d/spring-boot-netty-*.jar \
              $d/netty-*.jar; \
      done; \
    fi
# Netty is only reachable via the pruned Redis stack (Lettuce) and optional
# messaging/RSocket paths that are already absent; spring-messaging likewise has
# no consumer. Both are hide-test proven on the standard image.
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/spring-messaging-*.jar; \
    done
# Drop the PostgreSQL JDBC driver unless INCLUDE_POSTGRES_DRIVER=true: custom
# databases are licence-gated and DatabaseConfig fails fast naming this flag.
ARG INCLUDE_POSTGRES_DRIVER=false
RUN if [ "$INCLUDE_POSTGRES_DRIVER" != "true" ]; then \
      for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
        rm -f $d/postgresql-*.jar $d/checker-qual-*.jar; \
      done; \
    fi
# Drop httpclient5-cache + httpcore5-h2: only Shibboleth's caching builders reference
# the cache jar and nothing enables HTTP/2 (hide-tested: boot + SP metadata + signed
# AuthnRequest pass without them). httpclient5/httpcore5 core stay: OpenSAML's
# shib-networking uses them for remote SAML metadata fetch. McpMetadataHttp runs on
# the JDK client since slim19, so no first-party HC5 consumer remains.
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/httpclient5-cache-*.jar $d/httpcore5-h2-*.jar; \
    done
# Drop the SMTP sending stack unless INCLUDE_MAIL=true: the mail beans are
# @ConditionalOnProperty(mail.enabled) + string-form @ConditionalOnClass, and
# MailGuardConfig fails fast naming this flag. jakarta.mail-api stays: it backs
# EML/MSG parsing (simple-java-mail), not sending.
ARG INCLUDE_MAIL=false
RUN if [ "$INCLUDE_MAIL" != "true" ]; then \
      for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
        rm -f $d/spring-boot-mail-*.jar $d/angus-mail-*.jar; \
      done; \
    fi
# Drop the ONNX runtime jar: onnxruntime is unconditionally on the manifest
# Class-Path (full/fat app.jar stays byte-identical) but the file ships only in
# fat. Form detection stays disabled here (model download needs the runtime).
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/onnxruntime-*.jar; \
    done
# Drop veraPDF unless INCLUDE_VERAPDF=true: the validation beans are
# @ConditionalOnClass-gated and their controllers fail closed with 501.
ARG INCLUDE_VERAPDF=false
RUN if [ "$INCLUDE_VERAPDF" != "true" ]; then \
      rm -f /layers/dependencies/lib/core-1.30.2.jar \
            /layers/dependencies/lib/parser-1.30.2.jar \
            /layers/dependencies/lib/pdf-model-1.30.2.jar \
            /layers/dependencies/lib/validation-model-1.30.2.jar \
            /layers/dependencies/lib/verapdf-xmp-core-1.30.2.jar \
            /layers/dependencies/lib/rhino-1.9.1.jar \
            /layers/dependencies/lib/jaxb-api-2.3.1.jar \
            /layers/dependencies/lib/jaxb-core-4.0.9.jar \
            /layers/dependencies/lib/jaxb-impl-2.3.9.jar; \
    fi

# Strip non-en-US UI locales from app.jar and pin ui.languages to en-US so the
# offered languages match the shipped files (the fat image keeps every locale).
ARG STRIP_LOCALES=true
RUN if [ "$STRIP_LOCALES" = "true" ]; then \
      APP_JAR="$(find /layers/snapshot-dependencies /layers/application -name 'app.jar' | head -n1)"; \
      test -n "$APP_JAR" && python3 /tmp/strip-app-locales.py "$APP_JAR"; \
    fi

# Fail the build if a prune orphaned an SPI provider or auto-configuration.
RUN python3 /tmp/check-spi-providers.py /layers

# Log4j-shim linkage gate: every log4j reference in the shipped jars must
# resolve against :log4j-shim (or be an allowlisted probe-gate type).
RUN mkdir -p /tmp/linklib; \
    ln -sf /layers/dependencies/lib/*.jar /layers/dependencies-enterprise/lib/*.jar /tmp/linklib/ 2>/dev/null || true; \
    SHIM_JAR="$(ls /tmp/linklib/log4j-shim-*.jar 2>/dev/null | head -n1)"; \
    test -n "$SHIM_JAR" && python3 /tmp/check-log4j-shim-linkage.py /tmp/linklib "$SHIM_JAR"

# Normalize extracted-layer timestamps so full/fat/ultra builds produce identical layer
# digests for identical content (registry dedup across variants and rebuilds).
RUN find /layers -exec touch -h -d '@315532800' {} +



# Stage 3: Final runtime image on top of pre-built base
FROM ${BASE_IMAGE}

ARG VERSION_TAG

WORKDIR /app

# Application layers
COPY --link --from=jar-extract --chown=1000:1000 /layers/dependencies/           /app/
COPY --link --from=jar-extract --chown=1000:1000 /layers/dependencies-enterprise/    /app/
COPY --link --from=jar-extract --chown=1000:1000 /layers/snapshot-dependencies/  /app/
COPY --link --from=jar-extract --chown=1000:1000 /layers/application/            /app/

COPY --link --from=app-build --chown=1000:1000 \
     /app/build/libs/restart-helper.jar /restart-helper.jar
COPY --link --chmod=755 --chown=1000:1000 \
     scripts/init.sh scripts/init-without-ocr.sh scripts/stirling-diagnostics.sh \
     scripts/aot-diagnostics.sh scripts/download-security-jar.sh scripts/installFonts.sh scripts/healthcheck.sh \
     /scripts/

# Baked-in detection model; FormDetectionModelManager seeds it into /configs on startup.
COPY --link --from=app-build --chown=1000:1000 /preinstalled-models/ /opt/stirling/preinstalled-models/

# No fonts COPY layer: BundledFontsExtractor extracts /static/fonts from the jar at
# first boot into /tmp/stirling-pdf/fonts (fontconfig conf.d in the base image points there),
# so the TTFs ship once, inside the jar, instead of twice.

# Permissions and configuration
RUN set -eux; \
    ln -s /logs /app/logs; \
    ln -s /configs /app/configs; \
    ln -s /customFiles /app/customFiles; \
    ln -s /pipeline /app/pipeline; \
    ln -s /storage /app/storage; \
    chown -h stirlingpdfuser:stirlingpdfgroup /app/logs /app/configs /app/customFiles /app/pipeline /app/storage; \
    chown stirlingpdfuser:stirlingpdfgroup /app; \
    chmod 750 /tmp/stirling-pdf; \
    chmod 750 /tmp/stirling-pdf/heap_dumps

# Write version to a file so it is readable by scripts without env-var inheritance.
# init-without-ocr.sh reads /etc/stirling_version for the AOT cache fingerprint.
RUN echo "${VERSION_TAG:-dev}" > /etc/stirling_version

# Environment variables
ENV VERSION_TAG=$VERSION_TAG \
    FORMDETECTION_PREINSTALLEDMODELDIR="/opt/stirling/preinstalled-models" \
    STIRLING_EXTRACT_SYSTEM_FONTS="true" \
    STIRLING_PRECOMPRESS_STATIC="true" \
    ORT_DISABLE_TELEMETRY=1 \
    STIRLING_AOT_ENABLE="false" \
    _JVM_OPTS="-XX:+ExitOnOutOfMemoryError -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/configs/heap_dumps -XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1PeriodicGCInterval=10000 -XX:G1PeriodicGCSystemLoadThreshold=0.0 -XX:+G1PeriodicGCInvokesConcurrent -XX:+UseCompactObjectHeaders -XX:+UseStringDeduplication -XX:+ExplicitGCInvokesConcurrent -XX:ReservedCodeCacheSize=96m -XX:CICompilerCount=2 -XX:-UseBASE64Intrinsics -Dspring.threads.virtual.enabled=true -Djdk.httpclient.allowRestrictedHeaders=host -Djava.awt.headless=true" \
    JAVA_CUSTOM_OPTS="" \
    HOME=/home/stirlingpdfuser \
    PUID=1000 \
    PGID=1000 \
    UMASK=022 \
    STIRLING_TEMPFILES_DIRECTORY=/tmp/stirling-pdf \
    TMPDIR=/tmp/stirling-pdf \
    TEMP=/tmp/stirling-pdf \
    TMP=/tmp/stirling-pdf \
    DBUS_SESSION_BUS_ADDRESS=/dev/null \
    SAL_TMP=/tmp/stirling-pdf/libre \
    PYTHONPYCACHEPREFIX=/tmp/stirling-pdf/pycache

# Metadata labels
LABEL org.opencontainers.image.title="Stirling-PDF" \
      org.opencontainers.image.description="Full version with Tesseract, OCRmyPDF" \
      org.opencontainers.image.source="https://github.com/Stirling-Tools/Stirling-PDF" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.vendor="Stirling-Tools" \
      org.opencontainers.image.url="https://www.stirlingpdf.com" \
      org.opencontainers.image.documentation="https://docs.stirlingpdf.com" \
      maintainer="Stirling-Tools" \
      org.opencontainers.image.authors="Stirling-Tools" \
      org.opencontainers.image.version="${VERSION_TAG}" \
      org.opencontainers.image.keywords="PDF, manipulation, API, Spring Boot, React"

EXPOSE 8080/tcp
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=15s --start-period=120s --retries=5 \
  CMD ["timeout", "10", "/scripts/healthcheck.sh"]

ENTRYPOINT ["tini", "--", "/scripts/init.sh"]
CMD []
