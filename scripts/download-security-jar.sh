#!/bin/bash
# Curl-free security-jar download via python3 urllib.
# Primary URL: $SECURITY_JAR_BASE_URL/$VERSION_TAG/Stirling-PDF-with-login.jar
# Fallback (on HTTPError etc.): $SECURITY_JAR_BASE_URL/v$VERSION_TAG/...
# (skipped when VERSION_TAG already starts with 'v').
# Bytes land in app-security.jar.tmp, must start with PK (zip magic),
# then are atomically renamed over app-security.jar.
echo "Running Stirling PDF with DISABLE_ADDITIONAL_FEATURES=${DISABLE_ADDITIONAL_FEATURES:-} and VERSION_TAG=${VERSION_TAG:-}"
# Check for DISABLE_ADDITIONAL_FEATURES and download the appropriate JAR if required
if [ "${VERSION_TAG:-}" != "alpha" ] && [ "${VERSION_TAG:-}" != "ALPHA" ]; then
    if [ "${DISABLE_ADDITIONAL_FEATURES:-}" = "false" ] || [ "${DISABLE_ADDITIONAL_FEATURES:-}" = "FALSE" ] || [ "${DOCKER_ENABLE_SECURITY:-}" = "true" ] || [ "${DOCKER_ENABLE_SECURITY:-}" = "TRUE" ]; then
        if [ ! -f app-security.jar ]; then
            if ! command -v python3 >/dev/null 2>&1; then
                echo "python3 not available; cannot download app-security.jar" >&2
                exit 1
            fi
            base="${SECURITY_JAR_BASE_URL:-https://files.stirlingpdf.com}"
            base="${base%/}"
            python3 - "$base" "${VERSION_TAG:-}" app-security.jar <<'PY'
import os, sys, urllib.request, urllib.error
base, tag, dest = sys.argv[1], sys.argv[2], sys.argv[3]
fname = "Stirling-PDF-with-login.jar"
urls = [f"{base}/v{tag}/{fname}"]
if not tag.startswith("v"):
    urls.append(f"{base}/{tag}/{fname}")
tmp = dest + ".tmp"
for url in urls:
    print(f"Trying to download from: {url}")
    try:
        with urllib.request.urlopen(url, timeout=30) as resp:
            data = resp.read()
    except urllib.error.HTTPError as exc:
        print(f"HTTP {exc.code} for {url}; trying next URL if any")
        continue
    except Exception as exc:
        print(f"Download failed for {url}: {exc}; trying next URL if any")
        continue
    if data[:2] != b"PK":
        print(f"Downloaded {url} does not start with PK magic; discarding")
        continue
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, dest)
    print(f"Downloaded {url} -> {dest} ({len(data)} bytes)")
    sys.exit(0)
if os.path.exists(tmp):
    os.unlink(tmp)
print("All download attempts failed", file=sys.stderr)
sys.exit(1)
PY
            if [ $? -eq 0 ]; then  # python3 reported success
                rm -f app.jar
                ln -s app-security.jar app.jar
                chown stirlingpdfuser:stirlingpdfgroup app.jar 2>/dev/null || true
                chmod 755 app.jar 2>/dev/null || true
            fi
        fi
    fi
fi
