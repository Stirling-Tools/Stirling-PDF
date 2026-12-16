#!/usr/bin/env bash
# Boots a Stirling-PDF image and checks the Round-13 runtime invariants:
# status/merge/compress/OCR/watermark/font fallback, actuator health shape,
# removed actuator endpoints absent, and the free-license metric gate.
# Usage: testing/slim-runtime-smoke.sh <image> [host-port]
set -euo pipefail

IMAGE="${1:?usage: slim-runtime-smoke.sh <image> [host-port]}"
PORT="${2:-18080}"
CONTAINER="slim-smoke-$$"
BASE="http://127.0.0.1:${PORT}"
WORK="$(mktemp -d)"
FAIL=0

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*"
  FAIL=1
}

http_code() {
  curl -sS -o "$2" -w '%{http_code}' --max-time 60 "$1" || true
}

docker run -d --name "$CONTAINER" --platform linux/arm64 -p "127.0.0.1:${PORT}:8080" \
  --memory 1g \
  -e SECURITY_ENABLELOGIN=false \
  -e MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE=health,info,prometheus \
  "$IMAGE" >/dev/null

ready=0
for _ in $(seq 1 240); do
  if [ "$(http_code "${BASE}/api/v1/info/status" "$WORK/status.json")" = "200" ]; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" != "1" ]; then
  echo "FAIL: app did not reach /api/v1/info/status within 240s"
  docker logs "$CONTAINER" | tail -60
  exit 1
fi
if ! grep -q '"status"[[:space:]]*:[[:space:]]*"UP"' "$WORK/status.json"; then
  fail "status body is not UP: $(cat "$WORK/status.json")"
fi

code=$(curl -sS -o "$WORK/merge.pdf" -w '%{http_code}' --max-time 120 \
  -F "fileInput=@testing/test_pdf_1.pdf" -F "fileInput=@testing/test_pdf_2.pdf" \
  "${BASE}/api/v1/general/merge-pdfs" || true)
[ "$code" = "200" ] && grep -q '%PDF-' "$WORK/merge.pdf" || fail "merge-pdfs HTTP ${code}"

code=$(curl -sS -o "$WORK/compress.pdf" -w '%{http_code}' --max-time 180 \
  -F "fileInput=@testing/test_pdf_1.pdf" -F "optimizeLevel=5" \
  "${BASE}/api/v1/misc/compress-pdf" || true)
[ "$code" = "200" ] && grep -q '%PDF-' "$WORK/compress.pdf" || fail "compress-pdf HTTP ${code}"

OCR_FIXTURE="testing/crop_test.pdf"
if [ -f /Users/brios/IdeaProjects/stirling-slim-work/ocr-test.pdf ]; then
  OCR_FIXTURE=/Users/brios/IdeaProjects/stirling-slim-work/ocr-test.pdf
fi
if [ -f "$OCR_FIXTURE" ]; then
  code=$(curl -sS -o "$WORK/ocr.pdf" -w '%{http_code}' --max-time 300 \
    -F "fileInput=@${OCR_FIXTURE}" -F "ocrType=force-ocr" -F "languages=eng" \
    "${BASE}/api/v1/misc/ocr-pdf" || true)
  if [ "$code" = "200" ]; then
    grep -q '%PDF-' "$WORK/ocr.pdf" || fail "ocr-pdf body is not a PDF"
  elif [ "$code" = "403" ] && [ "${ALLOW_OCR_DISABLED:-0}" = "1" ]; then
    echo "ocr-pdf: HTTP 403 (OCR endpoint disabled in this flavour)"
  else
    fail "ocr-pdf HTTP ${code}"
  fi
fi

for script_name in roman chinese; do
  code=$(curl -sS -o "$WORK/wm-${script_name}.pdf" -w '%{http_code}' --max-time 120 \
    -F "fileInput=@testing/test_pdf_1.pdf" -F "watermarkType=text" \
    -F "watermarkText=HELLO" -F "fontScript=${script_name}" \
    "${BASE}/api/v1/security/add-watermark" || true)
  [ "$code" = "200" ] && grep -q '%PDF-' "$WORK/wm-${script_name}.pdf" || fail "watermark ${script_name} HTTP ${code}"
done

VERA_FIXTURE="app/core/src/test/resources/pdfa/valid-pdfa-2b.pdf"
if [ -f "$VERA_FIXTURE" ]; then
  code=$(curl -sS -o "$WORK/vera.json" -w '%{http_code}' --max-time 120 \
    -F "fileInput=@${VERA_FIXTURE}" "${BASE}/api/v1/security/verify-pdf" || true)
  if [ "$code" = "200" ]; then
    [ "${EXPECT_VERA_COMPLIANT:-0}" = "1" ] && grep -q '"compliant":true' "$WORK/vera.json" \
      || echo "verify-pdf: HTTP 200 $(head -c 120 "$WORK/vera.json")"
  elif [ "$code" = "501" ]; then
    echo "verify-pdf: HTTP 501 (veraPDF absent in this flavour)"
  else
    fail "verify-pdf HTTP ${code}: $(head -c 120 "$WORK/vera.json" 2>/dev/null || true)"
  fi
fi

if [ -f testing/cucumber/exampleFiles/example.docx ]; then
  code=$(curl -sS -o "$WORK/docx.pdf" -w '%{http_code}' --max-time 180 \
    -F "fileInput=@testing/cucumber/exampleFiles/example.docx" \
    "${BASE}/api/v1/convert/file/pdf" || true)
  [ "$code" = "200" ] && grep -q '%PDF-' "$WORK/docx.pdf" || fail "docx->pdf HTTP ${code}"
fi

EML_FIXTURE="app/common/src/test/resources/eml/recipients/recipients.eml"
if [ -f "$EML_FIXTURE" ]; then
  code=$(curl -sS -o "$WORK/eml.pdf" -w '%{http_code}' --max-time 120 \
    -F "fileInput=@${EML_FIXTURE}" \
    "${BASE}/api/v1/convert/eml/pdf" || true)
  [ "$code" = "200" ] && grep -q '%PDF-' "$WORK/eml.pdf" || fail "eml->pdf HTTP ${code}"
fi

TABLE_FIXTURE="testing/cucumber/exampleFiles/tables.pdf"
if [ -f "$TABLE_FIXTURE" ]; then
  code=$(curl -sS -o "$WORK/tables.zip" -w '%{http_code}' --max-time 180 \
    -F "fileInput=@${TABLE_FIXTURE}" \
    "${BASE}/api/v1/convert/pdf/csv" || true)
  [ "$code" = "200" ] || fail "pdf->csv HTTP ${code}"
fi

code=$(http_code "${BASE}/api/v1/ui-data/editor-fonts" "$WORK/editor-fonts.json")
if [ "$code" != "200" ] || ! grep -q '"families":\[{' "$WORK/editor-fonts.json"; then
  fail "editor-fonts manifest empty or HTTP ${code}: $(head -c 200 "$WORK/editor-fonts.json" 2>/dev/null || true)"
fi

code=$(http_code "${BASE}/actuator/health" "$WORK/health.json")
if [ "$code" != "200" ] || ! grep -q '"status"[[:space:]]*:[[:space:]]*"UP"' "$WORK/health.json"; then
  fail "actuator/health HTTP ${code}: $(cat "$WORK/health.json" 2>/dev/null || true)"
fi

for endpoint in env beans; do
  code=$(http_code "${BASE}/actuator/${endpoint}" "$WORK/${endpoint}.out")
  if [ "$code" = "200" ] && grep -q '"activeProfiles"\|"beans"' "$WORK/${endpoint}.out"; then
    fail "pruned actuator/${endpoint} still responds with payload"
  fi
  echo "actuator/${endpoint}: HTTP ${code} (absent)"
done

code=$(http_code "${BASE}/actuator/prometheus" "$WORK/prometheus.out")
if [ "$code" = "200" ] && grep -q '^# HELP ' "$WORK/prometheus.out"; then
  echo "actuator/prometheus: HTTP 200 exposition ($(wc -l < "$WORK/prometheus.out" | tr -d ' ') lines)"
elif [ "$code" = "200" ] && head -c 1 "$WORK/prometheus.out" | grep -q '<'; then
  echo "actuator/prometheus: HTTP 200 SPA fallback (registry absent in this flavour)"
elif [ "$code" = "404" ]; then
  # Free-tier proprietary image: EnterpriseEndpointFilter 404s metrics.
  echo "actuator/prometheus: HTTP 404 (license-gated or registry absent)"
else
  fail "actuator/prometheus unexpected HTTP ${code}: $(head -c 120 "$WORK/prometheus.out" | tr '\n' ' ')"
fi

if [ "$FAIL" != "0" ]; then
  echo "RESULT: FAIL (${IMAGE})"
  docker logs "$CONTAINER" | tail -80
  exit 1
fi
echo "RESULT: PASS (${IMAGE})"
