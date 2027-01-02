#!/bin/sh
set -eu

if [ ! -x /opt/stirling-mip/bin/stirling-mip ]; then
  exit 0
fi

apt-get update
xargs apt-get install -y --no-install-recommends < "$(dirname "$0")/runtime-packages.txt"
rm -rf /var/lib/apt/lists/*

missing="$(ldd /opt/stirling-mip/bin/stirling-mip /opt/stirling-mip/lib/*.so | grep 'not found' || true)"
if [ -n "$missing" ]; then
  echo "$missing"
  exit 1
fi
/opt/stirling-mip/bin/stirling-mip version
