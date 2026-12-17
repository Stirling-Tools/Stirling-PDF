#!/bin/sh
# Inside rust:1-bookworm with bench/rust at /src and a PDF corpus at /corpus: are renamed libpdfium.so copies separate,
# is their output identical to one locked copy, and what does one copy without a lock do.
set -e
apt-get update -qq >/dev/null && apt-get install -y -qq python3-pip >/dev/null 2>&1
pip3 install --break-system-packages -q pypdfium2==5.* >/dev/null 2>&1
SO=$(python3 -c "import pypdfium2_raw,os;print(os.path.join(os.path.dirname(pypdfium2_raw.__file__),'libpdfium.so'))")
cp "$SO" /tmp/copy_a.so; cp "$SO" /tmp/copy_b.so
python3 -c "
import ctypes
f=lambda p: ctypes.cast(ctypes.CDLL(p).FPDF_InitLibrary, ctypes.c_void_p).value
a=[f('/tmp/copy_a.so'), f('/tmp/copy_b.so'), f('$SO')]
print('separate instances:', len(set(a))==3, [hex(x) for x in a])"
cd /src && CARGO_TARGET_DIR=/tmp/t cargo build --release -q 2>/dev/null; B=/tmp/t/release/docbench
same() { for f in /tmp/o/l/*; do cmp -s "$f" "$1/$(basename "$f")" && echo y; done | wc -l; }
mkdir -p /tmp/o/l /tmp/o/m /tmp/o/u
$B pdfium-locked 1 /tmp/o/l "$SO" /corpus/*.pdf >/tmp/l.json
N=$(ls /tmp/o/l | wc -l)
for e in "pdfium-locked 16" "pdfium-multi 16"; do
  set -- $e; $B $1 $2 - "$SO" /corpus/*.pdf >/tmp/r.json
  python3 -c "import json;d=json.load(open('/tmp/r.json'));print(d['engine'],d['threads'],round(d['pages_per_s']),'pages/s')"
done
for r in 1 2 3; do $B pdfium-multi 16 /tmp/o/m "$SO" /corpus/*.pdf >/dev/null; echo "N copies run $r: identical $(same /tmp/o/m)/$N"; done
for r in 1 2 3 4 5; do
  rm -f /tmp/o/u/*
  if $B pdfium-unsafe 16 /tmp/o/u "$SO" /corpus/*.pdf >/tmp/u.json 2>/dev/null; then
    echo "no lock run $r: finished, identical $(same /tmp/o/u)/$N, load errors $(grep -o '"error"' /tmp/u.json | wc -l)"
  else echo "no lock run $r: crashed ($?)"; fi
done
