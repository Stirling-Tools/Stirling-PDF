#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
init_script="$repo_root/scripts/init-without-ocr.sh"
ca_preflight="$repo_root/scripts/prepare-temurin-ca.sh"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

bash -n "$init_script" || fail "init-without-ocr.sh shell syntax"
sh -n "$ca_preflight" || fail "prepare-temurin-ca.sh shell syntax"

# Simulate a writable tmpfs mounted at /tmp, which hides build-time directories.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/mounted-tmp"
USE_SYSTEM_CA_CERTS=1 TMPDIR="$scratch/mounted-tmp/stirling-pdf" \
  sh "$ca_preflight" /bin/sh -c 'test -d "$TMPDIR" && test -w "$TMPDIR"' \
  || fail "CA startup does not create its writable TMPDIR before Temurin"

# No-CA runs must not create directories just because the wrapper is present.
TMPDIR="$scratch/no-ca/stirling-pdf" USE_SYSTEM_CA_CERTS='' \
  sh "$ca_preflight" /bin/sh -c 'test ! -e "$TMPDIR"' \
  || fail "no-CA startup should not modify TMPDIR"

sh "$ca_preflight" /bin/sh -c 'test "$1" = "forwarded"' sh forwarded \
  || fail "startup command arguments were not forwarded"
printf 'PASS: CA tmpdir creation, no-CA behavior, and argument forwarding\n'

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
  local expected="ENTRYPOINT [\"/scripts/prepare-temurin-ca.sh\", \"/__cacert_entrypoint.sh\", \"tini\", \"--\", \"$startup\"]"
  grep -Fxq "$expected" "$repo_root/$file" || fail "$file: Temurin CA entrypoint is not chained"
  printf 'PASS: %s\n' "$file"
}

check_entrypoint 'docker/backend/Dockerfile' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile.fat' '/scripts/init.sh'
check_entrypoint 'docker/embedded/Dockerfile.ultra-lite' '/scripts/init-without-ocr.sh'

# The base, embedded and fat images COPY all scripts and mark them executable.
for dockerfile in docker/backend/Dockerfile docker/embedded/Dockerfile docker/embedded/Dockerfile.fat; do
  grep -Fq 'COPY --link --chown=1000:1000 scripts/ /scripts/' "$repo_root/$dockerfile" \
    || fail "$dockerfile does not copy the CA preflight script"
  grep -Fq 'chmod +x /scripts/*' "$repo_root/$dockerfile" \
    || fail "$dockerfile does not make the CA preflight executable"
done

grep -Fq 'COPY --chown=1000:1000 scripts/prepare-temurin-ca.sh /scripts/prepare-temurin-ca.sh' \
  "$repo_root/docker/embedded/Dockerfile.ultra-lite" \
  || fail "ultra-lite does not include the CA preflight script"
grep -Fq 'RUN chmod +x /scripts/*.sh' "$repo_root/docker/embedded/Dockerfile.ultra-lite" \
  || fail "ultra-lite does not make the CA preflight executable"

printf 'PASS: CA bootstrap static regression tests\n'
