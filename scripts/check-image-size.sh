#!/usr/bin/env bash
# Post-build image-size gate. Budgets are MiB of `docker save <image> | gzip -1`
# output (the pull-size metric in docs/developer/DOCKER_SIZE_AUDIT.md), with
# ~15% headroom over the measured known variants.
#
# Usage: scripts/check-image-size.sh <variant> <image-ref>
#        scripts/check-image-size.sh --bytes <variant> <size-in-bytes>
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage: check-image-size.sh <variant> <image-ref>
       check-image-size.sh --bytes <variant> <size-in-bytes>
Variants: base latest fat ultra-lite slim distroless backend frontend engine
EOF
  exit 2
}

budget_mib() {
  case "$1" in
    base) echo 110 ;;       # 95 MiB measured
    latest) echo 300 ;;     # 255 MiB measured
    fat) echo 400 ;;        # 335 MiB measured
    ultra-lite) echo 200 ;; # 172 MiB measured
    slim) echo 245 ;;       # 207 MiB measured
    distroless) echo 305 ;; # 258 MiB measured
    backend) echo 320 ;;    # 267 MiB measured
    frontend) echo 55 ;;    # 42 MiB measured
    engine) echo 70 ;;      # 58 MiB measured
    *) return 1 ;;
  esac
}

if [[ "${1:-}" == "--bytes" ]]; then
  [[ $# -eq 3 ]] || usage
  variant="$2"
  bytes="$3"
  [[ "$bytes" =~ ^[0-9]+$ ]] || { echo "Size must be an integer byte count: $bytes" >&2; exit 2; }
else
  [[ $# -eq 2 ]] || usage
  variant="$1"
  image="$2"
  docker image inspect "$image" >/dev/null
  bytes="$(docker save "$image" | gzip -1 | wc -c | tr -d ' ')"
fi

budget="$(budget_mib "$variant")" || { echo "Unknown image variant: $variant" >&2; exit 2; }
budget_bytes=$((budget * 1024 * 1024))
measured_mib="$(awk -v b="$bytes" 'BEGIN { printf "%.1f", b / 1048576 }')"

if (( bytes > budget_bytes )); then
  echo "Image size budget exceeded for ${variant}: ${measured_mib} MiB > ${budget} MiB (${bytes} > ${budget_bytes} bytes)" >&2
  exit 1
fi
printf 'Image size OK for %s: %s MiB / %s MiB budget\n' "$variant" "$measured_mib" "$budget"
