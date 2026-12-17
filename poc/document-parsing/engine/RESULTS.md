# Engine results (2026-12-17)

All numbers below were measured in this run. Nothing is carried over from the earlier demos or bake-off.

## Deviations from the brief

- **Granite location:** granite-docling runs in the docling sidecar, not in the engine. It needs torch, docling and transformers, which would make the engine image about 5 GB. As a result:
  - the engine stays ONNX-only;
  - `docker-compose.gpu.yml` gives the GPU to the `docling` service, not to `engine`;
  - `visionBackend=granite` proxies to `DOCLING_URL/vlm`.
- **Licence gate:** it excluded docling's default TableFormer V1 weights and CodeFormulaV2, both CDLA-Permissive-2.0. The sidecar uses TableFormerV2 (Apache-2.0).
- **arm64:** the wheels resolve, but no arm64 image was built or run (see arm64).
- **OpenAI-compatible vision backend:** tested only against a local mock. No real VLM endpoint was available.

## Hardware and setup

| Item | Value |
|---|---|
| Host | Windows 11 Pro, AMD Ryzen 7 7800X3D (8 cores / 16 threads), Docker Desktop 29.9.2 (16 CPUs, 24 GB to the VM) |
| GPU | NVIDIA RTX 5070 12 GB. Used **only** by `docparse-docling:cuda` (torch 2.16.0+cu132). Inside that container `torch.cuda.is_available()` is True and the sidecar reports `device: cuda`. |
| Engine | `docparse-engine:latest`, ONNX Runtime 1.32.0, **CPU only**, `ENGINE_THREADS=4` (intra-op), no container CPU cap |
| Stack | Plain `docker compose --profile docling up`: the gateway container supplies the real fast tier for `auto` through `gateway:8600/internal/fast`, with the CPU docling sidecar |
| Timing | Every mode ran twice over all 10 samples; the table shows the second (warm) pass. ms/page = HTTP wall time / pages, measured from a client container on the compose network. |

## Offline proof

The sweep ran once on a compose network with `internal: true`; a DNS lookup of huggingface.co failed inside it.
- **Result:** 26/26 runs were schema-valid.
- **What ran:** layout, order, tables, ocr, forms and auto on the bestModes samples; docling on research-paper; granite vision on scanned-letter (GPU).
- **Conclusion:** nothing downloads at run time.

## Sample x mode matrix (warm ms per page; ok = HTTP 200 + schema-valid)

The engine validates every response with jsonschema 4.25.1 against `spec/stirling-document.schema.json` and puts problems in `run.notes`. Docling ran on CPU.

| sample (pages) | layout | layout-pp | order | tables | ocr | forms | docling (CPU) | auto |
|---|---|---|---|---|---|---|---|---|
| invoice (1) | ok 392 | ok 443 | ok 870 | ok 408 | ok 1204 | ok 815 | ok 1971 | ok 84 |
| research-paper (2) | ok 356 | ok 463 | ok 881 | ok 395 | ok 1887 | ok 826 | ok 589 | ok 227 |
| annual-report (3) | ok 363 | ok 438 | ok 821 | ok 380 | ok 970 | ok 856 | ok 1184 | ok 32 |
| form (1) | ok 333 | ok 495 | ok 870 | ok 349 | ok 790 | ok 905 | ok 1192 | ok 41 |
| flat-form (1) | ok 331 | ok 424 | ok 801 | ok 349 | ok 803 | ok 818 | ok 1391 | ok 1136 |
| scanned-letter (1) | ok 383 | ok 438 | ok 807 | ok 326 | ok 1031 | ok 837 | ok 3449 | ok 1435 |
| hidden-text (1) | ok 351 | ok 428 | ok 958 | ok 402 | ok 1059 | ok 831 | ok 611 | ok 34 |
| mixed (4) | ok 334 | ok 441 | ok 851 | ok 350 | ok 853 | ok 837 | ok 1769 | ok 275 |
| tagged (1) | ok 345 | ok 407 | ok 797 | ok 324 | ok 788 | ok 929 | ok 1064 | ok 76 |
| attachments (1) | ok 384 | ok 445 | ok 799 | ok 370 | ok 738 | ok 849 | ok 582 | ok 29 |
| **median** | 354 | 440 | 836 | 360 | 912 | 837 | 1188 | 80 |

80/80 ok. The results are saved in `samples/results/<id>.<mode>.json`:
- `layout` is heron, and `layout-heron` is a copy of it because apps/web asks for `layout-<model>` first.
- `layout-pp` is PP-DocLayout_plus-L.
- `<id>.fast.json` is left to the gateway.

**What the numbers include:**
- Every page is rendered with PDFium at 144 dpi, and text is filled from the PDF text layer.
- `order` runs two models (heron and PP-DocLayoutV2).
- `auto` pays for models only on flagged pages. Fast-only documents take 29 to 84 ms per page; the scan and flat-form pages pay for OCR or FFDetr.

### Vision: granite-docling-258M (`visionBackend=granite`)

| sample | device | run 1 (cold) | run 2 | result |
|---|---|---|---|---|
| scanned-letter | GPU | 23.6 s | 13.0 s | **ok**: 14 blocks, correct text (`samples/results/scanned-letter.vision.json`) |
| scanned-letter | CPU | 26.9 s | not run | ok: 14 blocks |
| hidden-text | GPU | 90.3 s | 92.6 s | **fail (degenerate)**: 171 blocks of a repeated Arabic digit; not saved |
| invoice | GPU | 116 s | 102 s | **fail (degenerate)**: an empty figure plus Arabic-script text; not saved |
| invoice | CPU (--cpus=4) | 226 s | not run | fail: same degenerate output |

**Granite pipeline check:** on a bake-off page (01030000000001) the same GPU sidecar returned 8 sensible blocks in 15.7 s. So the failure is specific to these generated born-digital pages, not to the wiring.

**auto with `vision=always`** (a test switch: vision on every page): on scanned-letter with granite on the GPU it ran OCR, then layout, then vision.
- 34.7 s in total.
- The route reads `scan: ocr-rapid + layout-heron; then vision (granite)`.
- 14 blocks with engine `vision`; schema-valid.

The normal trigger, `vision=1`, never fired on the samples, because no page fell below confidence 0.6.

### Docling standard pipeline: CPU vs GPU (warm ms per page, earlier pass, same images)

| | invoice | research | annual | form | flat-form | scan | hidden | mixed | tagged | attach |
|---|---|---|---|---|---|---|---|---|---|---|
| CPU image (OMP 4 threads) | 2172 | 617 | 1151 | 1236 | 1290 | 2752 | 589 | 1755 | 1060 | 556 |
| CUDA image | 670 | 218 | 244 | 779 | 889 | 3228 | 197 | 1038 | 331 | 76 |

**TableFormerV2 output:**
- annual-report: an 11x6 table with correct cells (`GBP million`, `H1`, `Revenue`, `612.4`...).
- invoice: a 10x6 table where `# Item code Description` is repeated across merged header cells, plus a spurious empty 1x5 table.

## Auto routes (real fast tier, gateway container)

| sample | route per page |
|---|---|
| invoice | table: table-slanet on 1 region(s) from fast |
| research-paper | p1: complex layout (2 columns): layout-heron + order-xycut; table: table-slanet on 1 region(s) from layout-heron. p2: simple: fast |
| annual-report | simple: fast; simple: fast; table: table-slanet on 1 region(s) from fast |
| form | AcroForm with 15 widget(s): fast reads the real fields |
| flat-form | form without AcroForm: + forms-ffdetr (16 field(s)) |
| scanned-letter | scan: ocr-rapid + layout-heron |
| hidden-text, attachments | simple: fast |
| mixed | p1 simple: fast; p2 scan: ocr-rapid + layout-heron; p3 table: table-slanet on 1 region(s) from fast; p4 AcroForm with 14 widget(s) |
| tagged | table: table-slanet on 1 region(s) from fast |

`mixed` shows four different routes.

**How the page check works:**
- It takes the fast parser's `extra.fast.pageChecks`.
- The engine adds the AcroForm widget count (from pypdf) and its own column count (from 12 pt text bands). Where both give a column count, the larger wins.
- Fast pages scored 0.78 to 0.85, so the "low fast confidence" route did not fire.

**research-paper page 2:** it stays on fast because neither checker counts two columns there.

## Quality notes (measured)

**FFDetr port (Python, from OnnxFormDetector + RfDetr):**
- On flat-form, its 16 detections cover all 15 real widgets of form.pdf (the same layout) at IoU > 0.3, with a median best IoU of 0.76.
- On form.pdf, `run.compare.acroform` reports a recall of 15/15.
- It needs ONNX Runtime 1.32.0, because 1.23.2 has no `ConvInteger` kernel for this int8 graph.

**Tables (SLANet_plus):**
- Grids: invoice 10x6, annual-report 12x6, tagged 4x4, research-paper 4x5.
- Words go whole to the cell holding their centre.
- On the invoice, the total `7,966.00` lands outside every cell. This is noted in `run.notes`.
- SLANet emitted no `<thead>`, so `header` is false.

**Reading order:**
- XY-cut now rejoins bands that share a column gutter, which fixed row-wise interleaving on two-column pages.
- One residual on research-paper p1: the heading `3 Method` (bottom of the left column) is read last.

**Order agreement:**
- Computed over pairs of blocks matched to a V2 box (IoU > 0.5), on the same page only.
- Results: research-paper 0.978 (496 pairs, 1 unmatched), invoice 0.982 (55, 4), annual-report 0.994 (161, 4), mixed 0.973 (112, 4), tagged 1.0.

**OpenAI-compatible vision backend:**
- Plumbing tested against a local mock that returned fixed Markdown.
- Markdown converts to typed blocks.
- Text is matched back to PDF text, case-sensitive first, giving boxSource `matched`.
- Scans give boxSource `none`.
- No real VLM was run.

**Default compose without the docling profile:**
- `/capabilities` answers in 13 ms cold and 3 ms warm (a background probe; no request waits on DNS).
- `mode=docling` and `mode=vision` return 503 with the reason "docling sidecar not reachable ... start compose with --profile docling".

## Licences

| Model | Licence | Size |
|---|---|---|
| docling-layout-heron-onnx (layout-heron) | Apache-2.0 (HF repo tag) | 171.2 MB |
| PP-DocLayout_plus-L ONNX (layout-pp) | Apache-2.0 (HF repo tag) | 129.7 MB |
| PP-DocLayoutV2 ONNX (order-pp) | Apache-2.0 (HF repo tag) | 214.0 MB |
| SLANet_plus ONNX (table-slanet) | Apache-2.0 (HF repo tag) | 7.8 MB |
| FFDetr int8 (forms-ffdetr) | Apache-2.0 (HF repo tag + Stirling model-catalog.json) | 37.1 MB |
| RapidOCR PP-OCRv6 det/rec small + cls mobile (ocr-rapid) | The files ship inside the rapidocr 3.10.1 wheel, whose LICENSE is Apache-2.0 (read in the image). The upstream PaddleOCR weight licence is asserted Apache-2.0, not separately verified. | 31.7 MB |
| Sidecar: docling-layout-heron, TableFormerV2, form-field-classifier | Apache-2.0 (HF repo tags) | 172 / 210 / 0.6 MB |
| granite-docling-258M | Apache-2.0 (HF repo tag) | 515 MB |

Model URLs and sha256 values are in `engine/models.json`. Engine model files are sha256-checked at build; the sidecar values were recorded from the built image.

**Python packages, read from `importlib.metadata` inside the images:**
- **Engine:** MIT, BSD or Apache-2.0, except:
  - certifi: MPL-2.0
  - tqdm: MPL-2.0 AND MIT
  - typing_extensions: PSF-2.0
  - Pillow: MIT-CMU
  - pypdfium2: BSD-3 / Apache-2.0, plus PDFium third-party notices

  None of these are AGPL or GPL, and there is no PyMuPDF.
- **Docling CPU image:** the same set plus defusedxml (PSF) and shellingham (ISC). docling, docling-parse and docling-ibm-models are MIT; torch is a mix of Apache, BSD and MIT; transformers is Apache-2.0.
- **Docling CUDA image:** adds the NVIDIA CUDA runtime wheels (cublas, cudnn, nccl and others), which are **NVIDIA proprietary** (`LicenseRef-NVIDIA-Proprietary`). They are redistributable runtime libraries, but they fall outside the Apache/MIT/BSD gate. They are only in the opt-in GPU override.

## Image sizes (`docker images`, disk / content)

| Image | Disk | Content |
|---|---|---|
| docparse-engine:latest | 1.89 GB | 722 MB |
| docparse-docling:cpu | 5.29 GB | 1.71 GB |
| docparse-docling:cuda | 13.1 GB | 4.64 GB |
| docparse-gateway:latest (built from apps/gateway/Dockerfile, not mine) | 519 MB | 125 MB |

## Pinning

- **Engine:** `engine/requirements.txt` is the full pip freeze of the built image, so every transitive dependency is pinned.
- **Sidecar:** `engine/docling/constraints.txt` is the CPU sidecar's freeze minus torch and torchvision, which come from `TORCH_INDEX`.
- **Base image:** pinned by multi-arch digest.
- **Engine models:** pinned by URL revision and sha256.
- **Sidecar models:** fetched by `docling-tools` 2.159.1 at build; the revision is whatever that release pins.

## arm64

**Not run.** This Docker Desktop has no arm64 emulation (`exec format error`), and installing binfmt was not done.

**What was checked instead:** `pip download --platform manylinux*_aarch64 --only-binary=:all:` for cp312 resolved every engine wheel and every sidecar wheel, including:
- onnxruntime 1.32.0
- pypdfium2 4.30.1
- opencv-python-headless 5.1.0.95
- torch 2.16.0+cpu
- docling-parse 7.29.1

## Left

- **Real VLM:** run the `openai` backend against a real endpoint (for example, Ollama with a vision model on a Mac).
- **Granite loops:** find out why granite degenerates on the generated born-digital samples (invoice, hidden-text).
- **arm64:** build and run the images on Apple Silicon.
- **SLANet headers:** SLANet header detection and the invoice total row.
- **Reading order:** the residual heading order on research-paper p1.
