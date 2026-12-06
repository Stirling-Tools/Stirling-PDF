#!/bin/sh
set -eu

# Stirling creates TMPDIR later, but Temurin needs it before that startup script.
# A tmpfs mounted over /tmp hides directories prepared at image-build time.
if [ -n "${USE_SYSTEM_CA_CERTS:-}" ]; then
    ca_tmpdir="${TMPDIR:-/tmp}"
    mkdir -p -- "$ca_tmpdir"
    if [ ! -w "$ca_tmpdir" ]; then
        printf 'CA import requires a writable TMPDIR: %s\n' "$ca_tmpdir" >&2
        exit 1
    fi
fi

exec "$@"
