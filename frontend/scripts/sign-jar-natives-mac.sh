#!/usr/bin/env bash
# Signs the macOS binaries packed inside the backend jar in <libs dir> with a
# Developer ID, because notarization rejects any unsigned binary in the app,
# even one inside a jar. JavaCPP (Tesseract, Leptonica) publishes its natives
# unsigned, in nested jars named *-macosx-*.jar: dylibs, plus a tesseract
# executable, so files are picked by being Mach-O rather than by name.
# JPDFium's arrive signed and are left alone. Nested jars go back uncompressed,
# as Spring Boot requires.
#
# Fail loudly when the expected native jars are absent or contain no Mach-O
# binaries, so a classification/build regression cannot silently ship an
# unsigned or OCR-less bundle.
#
# Usage: sign-jar-natives-mac.sh <libs dir> <signing identity> <platforms>
set -euo pipefail

libs_dir=${1:?libs directory required}
identity=${2:?signing identity required}
platforms=${3:-${JPDFIUM_PLATFORMS:-}}
if [ -z "$platforms" ]; then
  echo "ERROR: platforms required (pass darwin-arm64,darwin-x64 or set JPDFIUM_PLATFORMS)" >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

shopt -s nullglob
jars=("$libs_dir"/*.jar)
if [ "${#jars[@]}" -ne 1 ]; then
  echo "ERROR: expected exactly one backend jar in $libs_dir, found ${#jars[@]}" >&2
  exit 1
fi
boot_jar="$(cd "$(dirname "${jars[0]}")" && pwd)/$(basename "${jars[0]}")"

case "$platforms" in
  all) platform_list="darwin-arm64 darwin-x64" ;;
  none) platform_list="" ;;
  *)
    platform_list=$(printf '%s' "$platforms" | tr ',' ' ')
    ;;
esac

classifiers=()
for platform in $platform_list; do
  case "$platform" in
    darwin-arm64) classifiers+=("macosx-arm64") ;;
    darwin-x64) classifiers+=("macosx-x86_64") ;;
    linux-* | windows-*) ;;
    *)
      echo "ERROR: unknown platform '$platform'" >&2
      exit 1
      ;;
  esac
done
if [ "${#classifiers[@]}" -eq 0 ]; then
  echo "ERROR: no macOS platforms in '$platforms'" >&2
  exit 1
fi

# Verify the expected JavaCPP native jars for every macOS architecture are in
# the jar before signing anything.
for classifier in "${classifiers[@]}"; do
  for artifact in tesseract leptonica javacpp; do
    entry=$(unzip -Z1 "$boot_jar" "BOOT-INF/lib/${artifact}-*-${classifier}.jar" 2>/dev/null | head -n 1 || true)
    if [ -z "$entry" ]; then
      echo "ERROR: missing ${artifact} native jar for ${classifier} in $boot_jar" >&2
      exit 1
    fi
  done
done

nested=$(unzip -Z1 "$boot_jar" 'BOOT-INF/lib/*-macosx-*.jar' 2>/dev/null || true)
if [ -z "$nested" ]; then
  echo "ERROR: no macOS native jars found in $boot_jar" >&2
  exit 1
fi

signed_total=0
for entry in $nested; do
  rm -rf "${work:?}"/*
  (cd "$work" && unzip -q "$boot_jar" "$entry")
  mkdir "$work/unpacked"
  (cd "$work/unpacked" && unzip -q "../$entry")
  binaries=$(cd "$work/unpacked" && find . -type f -exec sh -c 'file -b "$1" | grep -q "^Mach-O"' _ {} \; -print | sed 's#^\./##')
  if [ -z "$binaries" ]; then
    echo "ERROR: $entry contains no Mach-O binaries to sign" >&2
    exit 1
  fi
  for binary in $binaries; do
    codesign --force --timestamp --options runtime --sign "$identity" "$work/unpacked/$binary"
    codesign --verify --strict "$work/unpacked/$binary"
  done
  # shellcheck disable=SC2086 # one path per word; JavaCPP paths have no spaces
  (cd "$work/unpacked" && zip -q "../$entry" $binaries)
  (cd "$work" && zip -q -0 "$boot_jar" "$entry")
  count=$(echo "$binaries" | wc -l | tr -d ' ')
  signed_total=$((signed_total + count))
  echo "Signed $count binaries in $entry"
done

if [ "$signed_total" -eq 0 ]; then
  echo "ERROR: signed no binaries in $boot_jar" >&2
  exit 1
fi
