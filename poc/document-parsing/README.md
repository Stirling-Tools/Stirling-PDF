# Document parsing POC

A standalone demo of Stirling-PDF document parsing: pick a PDF, pick a mode and where it runs, and
see every block, table, field and fact labelled on the page. It compares our rules, small ONNX
models, fat models (Docling, granite-docling VLM) and our combined pipeline (`auto`) side by side.
Not part of the Stirling-PDF build.

- **Parse view:** samples, modes grouped Rules / Lite / Fat / Combined, labelled viewer, compare,
  per-page routing, Markdown, chunks and JSON.
- **Schemas view:** each engine's native output next to our spec, field by field.
- **Architecture view:** the full plan (`ARCHITECTURE.md`) and the Fable 5.2 review (`docs/fable-review.md`).
- **Features view:** what buyers do with the parse: extract with citations, ask the document,
  auto-tag, searchable scan, redact and pre-fill, version diff and a trust card. Each demo says
  what Stirling-PDF would ship and which POC shortcut it takes.
- **Demo script:** the button at top right walks through the scenes in order.

## Run it (Mac or Windows)

Needs Docker Desktop (about 10 GB free for the default stack, 20 GB more for the Docling profile).

```sh
cd poc/document-parsing
docker compose up --build
```

Open http://localhost:8600. The first build downloads the models (about 600 MB) into the engine
image; after that nothing is fetched at run time.

Every sample already has precomputed results for every mode (`samples/results/`), so the demo
works instantly even for modes whose container is not running. Press **Run live** to re-run.

### Optional: Docling baseline and granite-docling vision

```sh
docker compose --profile docling up --build
```

On an NVIDIA machine add the GPU override:

```sh
docker compose -f docker-compose.yml -f docker-compose.gpu.yml --profile docling up --build
```

### Optional: a vision model on a Mac with Ollama

Docker on a Mac has no GPU, so point the engine at Ollama on the host:

```sh
ollama pull qwen2.5vl:7b
VLM_BASE_URL=http://host.docker.internal:11434/v1 VLM_MODEL=qwen2.5vl:7b docker compose up --build
```

Any OpenAI-compatible endpoint works the same way (`VLM_API_KEY` if it needs one). This path was
only tested against a mock endpoint, not a real model.

### Without Docker (fast mode and the UI only)

```sh
npm install
npm run build
npm run dev
```

Starts the gateway (:8600) and Vite (http://localhost:5173); model modes need the engine container.

## Modes

| Class | Mode | What runs | Licence |
|---|---|---|---|
| Rules | fast | Our TS parser on pdf.js, in the browser or a Node worker | ours |
| Lite (ONNX, CPU) | layout | docling-layout-heron (171 MB) or PP-DocLayout_plus-L (130 MB) | Apache-2.0 |
| | order | heron + PP-DocLayoutV2 (214 MB), compared with XY-cut | Apache-2.0 |
| | tables | heron + SLANet_plus (7 MB), text from the PDF | Apache-2.0 |
| | ocr | RapidOCR (PP-OCRv6 small) + heron | Apache-2.0 |
| | forms | FFDetr int8 (37 MB), the model Stirling-PDF ships today | Apache-2.0 |
| Fat | docling | Docling standard pipeline (sidecar, baseline only) | MIT code, Apache-2.0 weights |
| | vision | granite-docling-258M (sidecar) or any OpenAI-compatible VLM | Apache-2.0 |
| Combined | auto | Rules on every page; per page, models only where the page check flags it | |

## Measured (one machine, 10 single-page to 4-page samples; directional)

Warm median ms per page on a Ryzen 7 7800X3D, engine on CPU with 4 threads (`engine/RESULTS.md`):

| fast | layout | layout-pp | order | tables | ocr | forms | docling (CPU) | auto |
|---|---|---|---|---|---|---|---|---|
| 3 to 12 | 354 | 440 | 836 | 360 | 912 | 837 | 1,188 | 80 |

granite-docling: 13.0 s per page on an RTX 5070 for the scan; it loops on two born-digital samples.
No Pi, ARM or Mac measurement exists yet.

## Layout

```
apps/web               React viewer and labeller (Parse, Schemas, Architecture, Features)
apps/gateway           Fastify: samples, fast parser in worker threads, proxy to the engine
packages/fast-parser   Our rules parser (TS), emits the spec
engine/                Python ONNX engine (FastAPI) and the Docling sidecar
spec/                  stirling.document JSON Schema
samples/               10 generated PDFs, generator, checks, precomputed results
docs/                  Screenshots and the Fable review
```

Tests: `npm test` (fast parser, web, gateway); `samples/check.py` checks the PDFs.

## Known shortcuts

pdf.js stands in for PDFium; ONNX runs in Python; `auto` replaces whole pages rather than merging
regions; block ids are positional. `ARCHITECTURE.md` section 11 says how the real design differs.
