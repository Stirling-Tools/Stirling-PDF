# Stirling-PDF backend-only image — JAR built with -PbuildWithFrontend=false, UI ships separately.

ARG BASE_VERSION=1.2.0@sha256:2e97e233a716a4f32acb14c6af93999d6d9735a4e4b711338a24c8574a8c409f
ARG BASE_IMAGE=stirlingtools/stirling-pdf-base:${BASE_VERSION}

# Stage 1: Build the Java application (backend only, no frontend)
FROM gradle:9.9.2-jdk25@sha256:a16370cdf4fab2bdec80810ba7f7d577fc2ce86eb1332b067031fcc19d947ed5 AS app-build

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && update-ca-certificates \
    && rm -rf /var/lib/apt/lists/*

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

# buildWithFrontend=false → backend-only JAR with API landing page.
# Bundle only the JPDFium native for this image's target arch.
ARG TARGETARCH
RUN JPDFIUM_PLATFORM="$([ "$TARGETARCH" = arm64 ] && echo linux-arm64 || echo linux-x64)" && \
    STIRLING_FLAVOR=${STIRLING_FLAVOR} \
    gradle clean build \
      -PbuildWithFrontend=false \
      -PjpdfiumPlatforms="$JPDFIUM_PLATFORM" \
      -x spotlessApply -x spotlessCheck -x test -x sonarqube \
      --no-daemon

# Normalize restart-helper timestamps for cross-variant layer dedup.
RUN touch -h -d '@315532800' /app/build/libs/restart-helper.jar

# Stage 2: Extract Spring Boot Layers
FROM eclipse-temurin:25-jre-noble@sha256:a98128a57de944a72bd31fbc79b898edd5a5864d3652071d5bbd2160ab7d7dce AS jar-extract
WORKDIR /tmp
COPY --from=app-build /app/app/core/build/libs/*.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --layers --destination /layers

COPY scripts/slim-onnxruntime.sh /tmp/slim-onnxruntime.sh
COPY scripts/slim-jar-surgery.py /tmp/slim-jar-surgery.py
COPY scripts/check-spi-providers.py /tmp/check-spi-providers.py
COPY scripts/check-log4j-shim-linkage.py /tmp/check-log4j-shim-linkage.py
COPY scripts/strip-app-fonts.py /tmp/strip-app-fonts.py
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
# spring-messaging has no consumer (hide-test proven); see docker/embedded/Dockerfile.
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/spring-messaging-*.jar; \
    done
# Drop the PostgreSQL JDBC driver unless INCLUDE_POSTGRES_DRIVER=true (see embedded Dockerfile).
ARG INCLUDE_POSTGRES_DRIVER=false
RUN if [ "$INCLUDE_POSTGRES_DRIVER" != "true" ]; then \
      for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
        rm -f $d/postgresql-*.jar $d/checker-qual-*.jar; \
      done; \
    fi
# httpclient5-cache + httpcore5-h2: see embedded Dockerfile.
RUN for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
      rm -f $d/httpclient5-cache-*.jar $d/httpcore5-h2-*.jar; \
    done
# Drop the SMTP sending stack unless INCLUDE_MAIL=true (see embedded Dockerfile).
ARG INCLUDE_MAIL=false
RUN if [ "$INCLUDE_MAIL" != "true" ]; then \
      for d in /layers/dependencies/lib /layers/dependencies-enterprise/lib; do \
        rm -f $d/spring-boot-mail-*.jar $d/angus-mail-*.jar; \
      done; \
    fi
# Drop the ONNX runtime jar (manifest Class-Path stays identical across variants).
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

# No locale strip here: the backend-only jar ships no frontend locales and the
# template's ui.languages must stay unrestricted for the separately deployed UI.

# Strip the jar copy of the bundled TTFs (~19.9 MB compressed): the loose flat
# system copy below is the single shipped copy (PDFBox/fontconfig scan system
# dirs only). Boot extraction falls back to it and direct readers resolve via
# BundledFontsExtractor.openBundledFont -- see strip-app-fonts.py.
RUN APP_JAR="$(find /layers/snapshot-dependencies /layers/application -name 'app.jar' | head -n1)"; \
    test -n "$APP_JAR" && python3 /tmp/strip-app-fonts.py "$APP_JAR"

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
     scripts/init.sh scripts/init-without-ocr.sh scripts/stirling-diagnostics.sh scripts/healthcheck.sh \
     scripts/aot-diagnostics.sh scripts/download-security-jar.sh scripts/installFonts.sh \
     /scripts/

# No baked form-detection model: the runtime is not bundled either (see embedded Dockerfile).

# Fonts go to system dir, root ownership is correct (world-readable). This flat
# copy is now the ONLY shipped copy: the jar copy is stripped in jar-extract
# above, and boot extraction fills /tmp/stirling-pdf/fonts from here.
COPY app/core/src/main/resources/static/fonts/*.ttf /usr/share/fonts/truetype/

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

# Version file for scripts (init-without-ocr.sh reads /etc/stirling_version).
RUN echo "${VERSION_TAG:-dev}" > /etc/stirling_version

# Environment variables
ENV VERSION_TAG=$VERSION_TAG \
    FORMDETECTION_PREINSTALLEDMODELDIR="/opt/stirling/preinstalled-models" \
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
    PYTHONPYCACHEPREFIX=/tmp/stirling-pdf/pycache \
    STIRLING_EXTRACT_SYSTEM_FONTS="true"

# Metadata labels
LABEL org.opencontainers.image.title="Stirling-PDF Backend" \
      org.opencontainers.image.description="Backend-only version (no embedded UI) with Tesseract, OCRmyPDF" \
      org.opencontainers.image.source="https://github.com/Stirling-Tools/Stirling-PDF" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.vendor="Stirling-Tools" \
      org.opencontainers.image.url="https://www.stirlingpdf.com" \
      org.opencontainers.image.documentation="https://docs.stirlingpdf.com" \
      maintainer="Stirling-Tools" \
      org.opencontainers.image.authors="Stirling-Tools" \
      org.opencontainers.image.version="${VERSION_TAG}" \
      org.opencontainers.image.keywords="PDF, manipulation, backend, API, Spring Boot"

EXPOSE 8080/tcp
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=15s --start-period=120s --retries=5 \
  CMD ["timeout", "10", "/scripts/healthcheck.sh"]

ENTRYPOINT ["tini", "--", "/scripts/init.sh"]
CMD []
