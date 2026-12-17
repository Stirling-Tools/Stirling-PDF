# Sample PDFs

Eleven sample PDFs for the document-parsing POC (ten documents plus `invoice-v2`, a revised invoice for the version diff). We generate all of them here with
`generate.py`. Nothing is downloaded, and every company and person in them is fictional.
`check.py` inspects each PDF with pypdf, asserts the features it is meant to show, and
writes `CHECK.md`.

## Regenerate

Run from this `samples/` folder. The build step installs the pinned dependencies
(`requirements.txt`) and is the only step that uses the network. Generation and checking run with
`--network=none` and mount only this folder.

macOS, Linux or Git Bash on Windows:

```bash
docker build -t stirling-docparse-samples -f Dockerfile.gen . && MSYS_NO_PATHCONV=1 docker run --rm --network=none -v "$(pwd):/work" stirling-docparse-samples
```

Windows PowerShell:

```powershell
docker build -t stirling-docparse-samples -f Dockerfile.gen . ; if ($?) { docker run --rm --network=none -v "${PWD}:/work" stirling-docparse-samples }
```

The command rewrites `pdfs/*.pdf`, `manifest.json` and `CHECK.md`, and exits non-zero if any check
fails. The output is byte-for-byte reproducible: reportlab runs in invariant mode, pikepdf saves
with deterministic ids, and the scan noise uses a seeded RNG.

## Files

| path | what |
|---|---|
| `generate.py` | builds every sample and `manifest.json` |
| `check.py` | pypdf inspection and assertions, writes `CHECK.md` |
| `Dockerfile.gen`, `requirements.txt` | pinned generator image (python 3.12.16-slim) |
| `pdfs/` | generated PDFs |
| `results/` | precomputed engine results, plus `<id>.trust.json` and `scanned-letter.searchable.json` |
| `precompute_features.py` | refreshes the feature-demo results through a running gateway |
| `manifest.json` | `[{ id, title, description, tags, file, pages, bestModes }]` |

## Tools and licences

| tool | licence | used for |
|---|---|---|
| reportlab | BSD | page content, tables, chart, AcroForm fields, outline, page labels |
| pikepdf | MPL-2.0 | signature field, tagged structure tree, embedded file, XMP |
| pypdfium2 | Apache-2.0 / BSD-3 | rendering the letter and delivery note to 150 dpi for the scans |
| Pillow | MIT-CMU | rotation, blur and noise on the scans |
| pypdf | BSD | checks only |

reportlab has no API for tagged PDF. `tagged.pdf` therefore uses a hand-written content stream
with `BDC`/`EMC` marked content (MCIDs), and pikepdf builds the `StructTreeRoot`, `ParentTree`,
`MarkInfo` and `Lang`.
