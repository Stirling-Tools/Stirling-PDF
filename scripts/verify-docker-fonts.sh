#!/usr/bin/env bash
# Build-time coverage checks for the final Docker images' font set.
# The base image keeps only the crosextra italics; the app layer mounts the 39
# shared faces on the system classpath; fat adds exotic Noto faces (--exotic).
set -euo pipefail

exotic=false
if [ "${1:-}" = "--exotic" ]; then
  exotic=true
fi

fail() {
  echo "FONT CHECK FAILED: $*" >&2
  exit 1
}

font_covers() {
  local file="$1" cp="$2" range lo hi charset
  charset=$(fc-query -f '%{charset}' "$file") || return 1
  for range in $charset; do
    lo=${range%%-*}
    hi=${range#*-}
    if (( 16#$cp >= 16#$lo && 16#$cp <= 16#$hi )); then
      return 0
    fi
  done
  return 1
}

find /usr/share/fonts -type f \( -name '*.ttf' -o -name '*.otf' -o -name '*.ttc' -o -name '*.pfb' \) -printf '%f\n' | sort > /tmp/font-names.txt
duplicates=$(uniq -d /tmp/font-names.txt)
[ -z "$duplicates" ] || fail "duplicate font copies: $duplicates"
find /usr/share/fonts -type f -name '*.br' -printf '%f\n' | sort -u > /tmp/font-br-names.txt
if find /usr/share/fonts -type f -name '*.gz' | grep -q .; then
  fail "gzip font siblings shipped"
fi

while read -r name; do
  grep -qxF "$name" /tmp/font-names.txt || fail "missing app font $name"
  grep -qxF "$name.br" /tmp/font-br-names.txt || fail "missing precompressed $name.br"
done <<'FONTS'
Caladea-Bold.ttf
Caladea-Regular.ttf
Carlito-Bold.ttf
Carlito-Regular.ttf
DejaVuSans-Bold.ttf
DejaVuSans-BoldOblique.ttf
DejaVuSans-Oblique.ttf
DejaVuSans.ttf
DejaVuSansMono-Bold.ttf
DejaVuSansMono-BoldOblique.ttf
DejaVuSansMono-Oblique.ttf
DejaVuSansMono.ttf
DejaVuSerif-Bold.ttf
DejaVuSerif-BoldItalic.ttf
DejaVuSerif-Italic.ttf
DejaVuSerif.ttf
DroidSansFallbackFull.ttf
LiberationMono-Bold.ttf
LiberationMono-BoldItalic.ttf
LiberationMono-Italic.ttf
LiberationMono-Regular.ttf
LiberationSans-Bold.ttf
LiberationSans-BoldItalic.ttf
LiberationSans-Italic.ttf
LiberationSans-Regular.ttf
LiberationSerif-Bold.ttf
LiberationSerif-BoldItalic.ttf
LiberationSerif-Italic.ttf
LiberationSerif-Regular.ttf
NotoSans-Bold.ttf
NotoSans-BoldItalic.ttf
NotoSans-Italic.ttf
NotoSans-Regular.ttf
NotoSansArabic-Regular.ttf
NotoSansDevanagari-Regular.ttf
NotoSansHebrew-Regular.ttf
NotoSansMalayalam-Regular.ttf
NotoSansThai-Regular.ttf
NotoSerifTibetan-Regular.ttf
FONTS

for italic in Caladea-Italic.ttf Caladea-BoldItalic.ttf Carlito-Italic.ttf Carlito-BoldItalic.ttf; do
  grep -qxF "$italic" /tmp/font-names.txt || fail "missing crosextra italic $italic"
done
for fixture in NotoSansSC-Regular.ttf NotoSansTC-Regular.ttf NotoSansJP-Regular.ttf NotoSansKR-Regular.ttf; do
  ! grep -qxF "$fixture" /tmp/font-names.txt || fail "test fixture shipped: $fixture"
done

# Every required script must have a covering face.
while read -r cp; do
  [ -n "$(fc-list -f '%{file}\n' ":charset=$cp" | head -n 1)" ] || fail "no font covers U+$cp"
done <<'CHARSETS'
0041
03a9
0410
0531
05d0
0627
0905
0d15
0e01
0e81
0f40
10d0
2260
221e
2708
CHARSETS

# The compact Droid face must serve every CJK family alias and language query.
while IFS= read -r query; do
  got=$(fc-match -f '%{family}' "$query" | head -n 1)
  case "$got" in
    *"Droid Sans Fallback Full"*) ;;
    *) fail "fc-match '$query' -> '$got', expected Droid Sans Fallback Full" ;;
  esac
done <<'ALIASES'
Noto Sans CJK SC
Noto Sans CJK TC
Noto Sans CJK JP
Noto Sans CJK KR
Noto Sans CJK HK
Noto Serif CJK SC
Noto Serif CJK TC
Noto Serif CJK JP
Noto Serif CJK KR
Noto Sans SC
Noto Sans TC
Noto Sans JP
Noto Sans KR
Noto Serif SC
Noto Serif TC
Noto Serif JP
Noto Serif KR
Source Han Sans SC
Source Han Sans TC
Source Han Sans JP
Source Han Sans KR
Source Han Serif SC
Source Han Serif TC
Source Han Serif JP
Source Han Serif KR
SimSun
SimHei
Microsoft YaHei
Microsoft JhengHei
MS Gothic
Yu Gothic
Malgun Gothic
WenQuanYi Micro Hei
AR PL UMing CN
Droid Sans Fallback
sans-serif:lang=zh-cn
sans-serif:lang=zh-tw
sans-serif:lang=ja
sans-serif:lang=ko
ALIASES

for cp in 9fa6 1100 2000b; do
  got=$(fc-match -f '%{file}' ":charset=$cp" | head -n 1)
  case "$got" in
    *DroidSansFallbackFull.ttf) ;;
    *) fail "U+$cp resolved to '$got', expected DroidSansFallbackFull.ttf" ;;
  esac
  font_covers "$got" "$cp" || fail "DroidSansFallbackFull.ttf lacks glyph for U+$cp"
done

# Explicit font families keep priority over the CJK language fallback.
while IFS='|' read -r query expected; do
  got=$(fc-match -f '%{family}' "$query" | head -n 1)
  case "$got" in
    *"$expected"*) ;;
    *) fail "fc-match '$query' -> '$got', expected $expected" ;;
  esac
done <<'FAMILIES'
Liberation Mono:lang=zh-cn|Liberation Mono
DejaVu Serif:lang=ja|DejaVu Serif
FAMILIES

# Carlito/Caladea regular+bold come from the app layer; italics from base.
for spec in "Carlito:style=Regular:Carlito-Regular.ttf" "Carlito:style=Bold:Carlito-Bold.ttf" \
            "Carlito:style=Italic:Carlito-Italic.ttf" "Carlito:style=Bold Italic:Carlito-BoldItalic.ttf" \
            "Caladea:style=Regular:Caladea-Regular.ttf" "Caladea:style=Bold:Caladea-Bold.ttf" \
            "Caladea:style=Italic:Caladea-Italic.ttf" "Caladea:style=Bold Italic:Caladea-BoldItalic.ttf"; do
  query=${spec%%:*}
  rest=${spec#*:}
  style=${rest%%:*}
  file=${rest#*:}
  got=$(fc-match -f '%{file}' "$query:$style" | head -n 1)
  case "$got" in
    *"/$file") ;;
    *) fail "$query $style -> '$got', expected $file" ;;
  esac
done

notice=/usr/share/doc/stirling-pdf/fonts/NOTICE.txt
[ -f "$notice" ] || fail "missing font NOTICE.txt"
for licence in $(grep -o 'FONT-[A-Za-z0-9.-]*\.txt' "$notice" | sort -u); do
  [ -f "/usr/share/doc/stirling-pdf/fonts/$licence" ] || fail "missing licence file $licence"
  for reference in $(grep -o 'FONT-[A-Za-z0-9.-]*\.txt' "/usr/share/doc/stirling-pdf/fonts/$licence" | sort -u); do
    [ -f "/usr/share/doc/stirling-pdf/fonts/$reference" ] ||
      fail "$licence references missing $reference"
  done
done

if $exotic; then
  while read -r cp; do
    [ -n "$(fc-list -f '%{file}\n' ":charset=$cp" | head -n 1)" ] || fail "fat image misses exotic script U+$cp"
  done <<'EXOTIC'
0995
0b85
0c95
1200
1d11e
EXOTIC
fi

rm -f /tmp/font-names.txt /tmp/font-br-names.txt
if $exotic; then echo "Docker font checks passed (fat exotic coverage)"; else echo "Docker font checks passed"; fi
