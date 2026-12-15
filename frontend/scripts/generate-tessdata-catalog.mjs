#!/usr/bin/env node
// Builds the OCR language catalogue the backend installs from (and
// fetch-tessdata.mjs bundles from): every model in one tesseract-ocr tessdata
// repository at a pinned commit, with its size and SHA-256. Codes listed after
// a second repository and commit come from that one instead, for languages its
// models read better. Git symlinks are skipped, because their raw URL serves
// the target's name, not a model. So are models without an LSTM network, which
// the engine (LSTM only) cannot read with; osd is kept, as orientation
// detection uses the legacy engine by design.
// Downloads every model once to hash it (about 1 GB).
//
// Usage: generate-tessdata-catalog.mjs <owner/repo> <commit> <out.json>
//          [<owner/repo> <commit> <code>...]
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const [repo, commit, outPath, otherRepo, otherCommit, ...otherCodes] =
  process.argv.slice(2);
if (
  !repo ||
  !commit ||
  !outPath ||
  (otherRepo && (!otherCommit || otherCodes.length === 0))
) {
  console.error(
    "Usage: generate-tessdata-catalog.mjs <owner/repo> <commit> <out.json> [<owner/repo> <commit> <code>...]",
  );
  process.exit(1);
}

async function listModels(repo, commit) {
  const tree = await (
    await fetch(`https://api.github.com/repos/${repo}/git/trees/${commit}`)
  ).json();
  if (!Array.isArray(tree.tree) || tree.truncated) {
    console.error(`Could not list ${repo}@${commit}: ${JSON.stringify(tree)}`);
    process.exit(1);
  }
  return new Map(
    tree.tree
      .filter((e) => e.path.endsWith(".traineddata") && e.mode !== "120000")
      .map((e) => [e.path.slice(0, -".traineddata".length), e.size]),
  );
}

const rawUrl = (repo, commit) =>
  `https://raw.githubusercontent.com/${repo}/${commit}/`;
const baseUrl = rawUrl(repo, commit);
const models = [...(await listModels(repo, commit))]
  .map(([code, size]) => ({ code, size, from: baseUrl }))
  .sort((a, b) => a.code.localeCompare(b.code));
if (otherRepo) {
  const other = await listModels(otherRepo, otherCommit);
  const otherUrl = rawUrl(otherRepo, otherCommit);
  for (const code of otherCodes) {
    const model = models.find((m) => m.code === code);
    if (!model || !other.has(code)) {
      console.error(`${code} is not in both repositories`);
      process.exit(1);
    }
    Object.assign(model, { size: other.get(code), from: otherUrl });
  }
}

// A traineddata file starts with its entry count and offset table; entry 17 is
// the LSTM network, at offset -1 when the file has none.
const LSTM_ENTRY = 17;
const HEADER_BYTES = 4 + (LSTM_ENTRY + 1) * 8;
const hasLstm = (header) =>
  header.readInt32LE(0) > LSTM_ENTRY &&
  header.readBigInt64LE(4 + LSTM_ENTRY * 8) !== -1n;

async function hash({ code, size, from }) {
  const response = await fetch(`${from}${code}.traineddata`);
  if (!response.ok) throw new Error(`${code}: HTTP ${response.status}`);
  const digest = createHash("sha256");
  let header = Buffer.alloc(0);
  let read = 0;
  for await (const chunk of response.body) {
    digest.update(chunk);
    if (header.length < HEADER_BYTES) header = Buffer.concat([header, chunk]);
    read += chunk.length;
  }
  if (read !== size)
    throw new Error(`${code}: ${read} bytes, tree says ${size}`);
  const entry = { code, sizeBytes: size, sha256: digest.digest("hex") };
  if (from !== baseUrl) entry.baseUrl = from;
  return { entry, usable: code === "osd" || hasLstm(header) };
}

const results = new Array(models.length);
let next = 0;
async function worker() {
  while (next < models.length) {
    const i = next++;
    results[i] = await hash(models[i]);
    console.log(`${i + 1}/${models.length} ${models[i].code}`);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

const skipped = results.filter((r) => !r.usable).map((r) => r.entry.code);
if (skipped.length)
  console.log(`Skipped, no LSTM network: ${skipped.join(", ")}`);
const lines = results
  .filter((r) => r.usable)
  .map(
    ({ entry }) =>
      `  ${JSON.stringify(entry).replaceAll('":', '": ').replaceAll(',"', ', "')}`,
  );
writeFileSync(
  outPath,
  `{\n "source": "${repo}",\n "commit": "${commit}",\n "baseUrl": "${baseUrl}",\n "languages": [\n${lines.join(",\n")}\n ]\n}\n`,
);
console.log(`Wrote ${lines.length} models to ${outPath}`);
