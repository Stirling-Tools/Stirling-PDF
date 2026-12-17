# Document parsing POC: build contract

Standalone proof of concept, not wired into Stirling-PDF. Pass in a PDF, pick a mode (and where
fast mode runs), see what was extracted and a visual labeller over the PDF. Show each engine on its
own, then our combined pipeline, side by side.

## Layout

```
poc/document-parsing/
  CONTRACT.md            this file
  README.md              how to run (Mac and Windows) and a demo script
  docker-compose.yml     gateway + engine (+ optional docling profile)
  package.json           npm workspaces: packages/*, apps/*
  spec/stirling-document.schema.json   the output contract
  packages/fast-parser/  TS rules parser (+ spec types, validate()), runs in a browser worker and Node
  apps/gateway/          Node server: serves the web app, samples, routes parse requests
  apps/web/              React + Vite viewer and labeller
  engine/                Python FastAPI model engine (ONNX models, vision adapter, docling baseline)
  samples/               generator script, generated sample PDFs, precomputed results
```

## Output

Every engine returns one JSON document valid against `spec/stirling-document.schema.json`:
- `pages[]`: page, width, height (PDF points), engine, textLayer, route (why), ms.
- `blocks[]`: id, type, level, page, order, text, box {left,top,width,height} 0-1 top-left,
  cells[] for tables, confidence 0-1 or null, engine, boxSource (engine | matched | none).
- `facts`: PDF-native data read without models (see Fast parser).
- `fields`: extracted values `{ name: { value, confidence, citations: [{ block, page }] } }`.
- `run`: { mode, runtime, engines: [...], totalMs, notes: [...], compare?: {...} }.

Engine ids (also the viewer's colour key): `fast`, `layout-heron`, `layout-pp`, `order-xycut`,
`order-pp`, `table-slanet`, `ocr-rapid`, `forms-ffdetr`, `vision`, `docling`.

## Modes

"Solo" modes show one engine on its own, exactly as that engine sees the page. `auto` is our
combined pipeline. The viewer can run any two modes on the same PDF and show them side by side.

| mode | runs | solo or combined | what it does |
|---|---|---|---|
| `fast` | browser or server | solo (ours) | TS rules on the PDF text layer. No models. |
| `layout` | server | solo | Layout model boxes and labels only (`layoutModel`: `heron` or `pp`). Text inside each box from the PDF text layer. |
| `order` | server | solo | Reading order: `order-xycut` (our rules) vs `order-pp` (model). Both in `run.compare.orders`. |
| `tables` | server | solo | SLANet cell grid on table regions; cell text from the PDF text layer. |
| `ocr` | server | solo | RapidOCR on the rendered page; words with boxes. Works on scans. |
| `forms` | server | solo | FFDetr form-field detector plus the PDF's real AcroForm fields. |
| `vision` | server | solo | Page image to a vision model via an OpenAI-compatible endpoint (VLM_BASE_URL, VLM_MODEL). Its text is matched back to the PDF text layer for boxes. |
| `docling` | server, optional | solo (third party) | Whole Docling pipeline mapped into the spec. Baseline. |
| `auto` | server | COMBINED | Page check per page; fast tier by default; models only on flagged pages or regions (tables to SLANet, scans to OCR, complex layout to the layout model, forms to FFDetr); vision only if enabled and still low confidence. Each page records `route`. |

## HTTP API

Gateway (port 8600, serves the web app at `/`):
- `GET  /api/samples` -> `[{ id, title, description, tags, pages }]`
- `GET  /api/samples/:id/pdf` -> PDF bytes
- `GET  /api/samples/:id/result/:mode` -> precomputed result JSON (404 if none)
- `GET  /api/capabilities` -> `{ modes: [{ id, available, reason?, runtimes }], models: [{ id, licence, sizeMb }] }`
- `POST /api/parse?mode=<mode>&runtime=server&layoutModel=heron` multipart field `file` -> spec JSON.
  `fast` runs in the gateway (Node worker pool). Other modes go to the engine.
- `POST /internal/fast` multipart `file` -> fast result (used by the engine for `auto`).
- `POST /api/feature/<op>` -> the engine's `/feature/<op>` (multipart streams through, JSON is re-sent);
  ops: `searchable`, `redact`, `fill`, `trust`, `extract-llm`. Capabilities also carry
  `features: { searchable, redact, fill, trust, llm: { available, reason? } }`.

Engine (port 8601, internal):
- `GET  /health`, `GET /capabilities`
- `POST /parse?mode=...&layoutModel=...` multipart `file` -> spec JSON
- `POST /feature/searchable[?force=1]` multipart `file` -> `{ pdf (base64), pages, ms }`: OCR layer in render mode 3
- `POST /feature/redact[?ocr=1]` multipart `file` + `targets=[{page, text}]` -> `{ pdf, hits, missed }`: every page rasterised
- `POST /feature/fill` multipart `file` + `values={name: value}` -> `{ pdf, applied, skipped }`
- `POST /feature/trust` multipart `file` -> `{ fonts, attachments, signatures, encrypted }`
- `POST /feature/extract-llm` JSON `{ schema, blocks }` -> `{ fields }` (503 unless `VLM_BASE_URL` and `VLM_MODEL` are set)

Browser fast mode: the web app runs `packages/fast-parser` in a web worker. No upload.

## Fast parser (packages/fast-parser)

```ts
parsePdf(data: Uint8Array, opts?: { onPage?: (page: number, total: number) => void }): Promise<StirlingDocument>
pageCheck(data: Uint8Array): Promise<PageCheck[]>
// PageCheck: { page, hasText, charCount, imageCoverage, garbledRatio, ruledLines, columns,
//              likelyTable, likelyForm, likelyScan, tagged }
```
pdf.js (pdfjs-dist, Apache-2.0) so the same code runs in a browser worker and Node. Production would
use PDFium; pdf.js is the POC stand-in for the same role.

`facts` it fills: metadata (title, author, producer, dates), outline (bookmarks with levels), page
labels, AcroForm fields (name, type, value, page, box), attachments (name, size), annotations and
links, signature fields present, hidden-text warnings (white, off-page, tiny or invisible-render text),
tagged (has a structure tree).

## Rules for every part

- No em dashes anywhere. Code comments at most 2 lines.
- Pin every dependency version. Models: source URL, licence, sha256, size in `engine/models.json`.
- Licence gate: Apache-2.0 / MIT / BSD code and weights only. No AGPL, no revenue-capped weights.
- `docker compose up --build` must work on Apple Silicon (arm64) and x86_64. Models baked in at build.
- Sample PDFs are generated by us, never downloaded.
