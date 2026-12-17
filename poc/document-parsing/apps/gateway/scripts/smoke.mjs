// Starts the built gateway on a spare port and hits every API route once.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gatewayDir = path.resolve(here, "..");
const port = Number(process.env.SMOKE_PORT ?? 8697);
const base = `http://127.0.0.1:${port}`;
const results = [];

function record(name, ok, info) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? `  (${info})` : ""}`);
}

async function waitUp() {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("gateway did not start");
}

async function check(name, url, init, test) {
  try {
    const res = await fetch(`${base}${url}`, init);
    const info = await test(res);
    record(name, info !== false, typeof info === "string" ? info : `${res.status}`);
  } catch (err) {
    record(name, false, err.message);
  }
}

async function samplePdf(samples) {
  if (samples.length) {
    const res = await fetch(`${base}/api/samples/${samples[0].id}/pdf`);
    return new Uint8Array(await res.arrayBuffer());
  }
  return new TextEncoder().encode("%PDF-1.4\n1 0 obj<</Type /Page>>endobj\n%%EOF\n");
}

function form(bytes) {
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type: "application/pdf" }), "smoke.pdf");
  return fd;
}

const server = spawn(process.execPath, ["dist/server.js"], {
  cwd: gatewayDir,
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", ENGINE_URL: process.env.ENGINE_URL ?? "http://127.0.0.1:8601" },
  stdio: ["ignore", "ignore", "inherit"],
});

try {
  await waitUp();
  let samples = [];
  await check("GET /", "/", undefined, async (r) => r.ok && (await r.text()).includes("<"));
  await check("GET /pdfjs worker", "/pdfjs/build/pdf.worker.min.mjs", undefined, (r) => r.ok);
  await check("GET /api/samples", "/api/samples", undefined, async (r) => {
    samples = await r.json();
    return r.ok && Array.isArray(samples) ? `${samples.length} samples` : false;
  });
  await check("GET /api/capabilities", "/api/capabilities", undefined, async (r) => {
    const caps = await r.json();
    const up = caps.modes.filter((m) => m.available).map((m) => m.id);
    return r.ok ? `available: ${up.join(", ")}` : false;
  });
  if (samples[0]) {
    await check("GET /api/samples/:id/pdf", `/api/samples/${samples[0].id}/pdf`, undefined, (r) => r.ok);
    await check("GET /api/samples/:id/result/fast", `/api/samples/${samples[0].id}/result/fast`, undefined, (r) =>
      r.ok || r.status === 404 ? `${r.status}` : false,
    );
  }
  const pdf = await samplePdf(samples);
  await check("POST /api/parse fast", "/api/parse?mode=fast&runtime=server", { method: "POST", body: form(pdf) }, async (r) => {
    const doc = await r.json();
    return r.ok && doc.schema === "stirling.document" ? `${doc.blocks.length} blocks, notes: ${doc.run?.notes?.length ?? 0}` : false;
  });
  await check("POST /internal/fast", "/internal/fast", { method: "POST", body: form(pdf) }, (r) => r.ok);
  await check("POST /api/parse layout", "/api/parse?mode=layout&layoutModel=heron", { method: "POST", body: form(pdf) }, async (r) => {
    const body = await r.json();
    return r.ok || body.error ? `${r.status} ${body.error ?? "ok"}` : false;
  });
  const pkg = JSON.parse(await readFile(path.join(gatewayDir, "package.json"), "utf8"));
  console.log(`\n${pkg.name}: ${results.filter((r) => r.ok).length}/${results.length} checks passed`);
} finally {
  server.kill();
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
