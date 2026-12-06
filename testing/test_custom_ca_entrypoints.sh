#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
init_script="$repo_root/scripts/init-without-ocr.sh"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

bash -n "$init_script" || fail "init-without-ocr.sh shell syntax"

assignment=$(grep '^export JAVA_TOOL_OPTIONS=' "$init_script") || fail "missing JAVA_TOOL_OPTIONS assignment"
expected_assignment='export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} ${JAVA_BASE_OPTS:-} ${JAVA_CUSTOM_OPTS:-}"'
[[ "$assignment" == "$expected_assignment" ]] || fail "JAVA_TOOL_OPTIONS must preserve Temurin options"

check_options() {
  local name="$1" inherited="$2" base="$3" custom="$4" expected="$5"
  (
    export JAVA_TOOL_OPTIONS="$inherited" JAVA_BASE_OPTS="$base" JAVA_CUSTOM_OPTS="$custom"
    eval "$assignment"
    [[ "$JAVA_TOOL_OPTIONS" == "$expected" ]] || fail "$name: JVM option order or preservation changed"
  )
  printf 'PASS: %s\n' "$name"
}

check_options "default JVM options" '' '-XX:MaxRAMPercentage=70' '' \
  ' -XX:MaxRAMPercentage=70 '
check_options "non-root temporary CA truststore" \
  '-Djavax.net.ssl.trustStore=/tmp/test/cacerts -Djavax.net.ssl.trustStorePassword=changeit' \
  '-XX:MaxRAMPercentage=70' '-Duser.country=ES' \
  '-Djavax.net.ssl.trustStore=/tmp/test/cacerts -Djavax.net.ssl.trustStorePassword=changeit -XX:MaxRAMPercentage=70 -Duser.country=ES'
check_options "user-provided Java flags" '-Duser.timezone=UTC' '' '-Dfile.encoding=UTF-8' \
  '-Duser.timezone=UTC  -Dfile.encoding=UTF-8'

check_entrypoint() {
  local file="$1" startup="$2"
  local expected="ENTRYPOINT [\"/__cacert_entrypoint.sh\", \"tini\", \"--\", \"$startup\"]"
  grep -Fxq "$expected" "$repo_root/$file" || fail "$file: Temurin CA entrypoint is not chained"
  printf 'PASS: %s\n' "$file"
}

check_entrypoint 'docker/backend/Dockerfile' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile.fat' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile.ultra-lite' '/scripts/init-without-ocr.sh'

printf 'PASS: CA bootstrap static regression tests\n'
