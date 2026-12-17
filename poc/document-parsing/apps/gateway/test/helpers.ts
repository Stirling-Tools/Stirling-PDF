import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { GatewayConfig } from "../src/config.js";

// Smallest PDF shape the page counter recognises: two page objects.
export const TINY_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type /Pages /Count 2>>endobj\n2 0 obj<</Type /Page>>endobj\n3 0 obj<</Type /Page>>endobj\n%%EOF\n",
  "latin1",
);

export function multipart(file: Buffer, name = "file", filename = "doc.pdf"): { body: Buffer; contentType: string } {
  const boundary = "----pocboundary" + Math.random().toString(16).slice(2);
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head), file, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function makeSamplesDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "poc-samples-"));
  await mkdir(path.join(dir, "pdfs"));
  await mkdir(path.join(dir, "results"));
  await writeFile(path.join(dir, "pdfs", "invoice.pdf"), TINY_PDF);
  await writeFile(path.join(dir, "results", "invoice.fast.json"), JSON.stringify({ schema: "stirling.document" }));
  await writeFile(path.join(dir, "secret.json"), "{}");
  const manifest = [
    { id: "invoice", title: "Invoice", description: "One page invoice", tags: ["fields"], file: "pdfs/invoice.pdf", bestModes: ["fast", "tables", 7] },
    { id: "escape", title: "Escape", description: "", tags: [], file: "../outside.pdf" },
    { title: "no id" },
  ];
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

export function testConfig(over: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    port: 0,
    host: "127.0.0.1",
    engineUrl: "http://127.0.0.1:9",
    samplesDir: path.join(os.tmpdir(), "poc-no-samples-here"),
    webDist: path.join(os.tmpdir(), "poc-no-web-dist"),
    poolSize: 1,
    parseTimeoutMs: 2_000,
    engineTimeoutMs: 5_000,
    capabilitiesTimeoutMs: 500,
    maxUploadBytes: 1024 * 1024,
    ...over,
  };
}
