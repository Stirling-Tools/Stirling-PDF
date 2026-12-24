import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { type Target, request, root } from "./lib.mts";

/** Checks admitted PDF dispatch or membership denial on the lab's optional MCP endpoint. */
export async function checkMcp(c: Target, token: string, denied = false) {
  if (!c.testMcp) return;
  const rpc = (method: string, params: {name?: string; arguments?: object}, expected = [200]) =>
    request(`${c.apiUrl.replace(/\/$/, "")}/mcp`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        ...(params.name ? { "Mcp-Name": params.name } : {}),
      },
      body: {
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
        },
      },
      expected,
    });
  if (denied) {
    const rejection = await rpc("tools/list", {}, [403]);
    assert.equal(rejection.error, "insufficient_account", "SAML-04/06: MCP did not reject the company account.");
    return;
  }
  const input = await readFile(path.join(root, "app/common/src/test/resources/example.pdf"));
  const rotated = await rpc("tools/call", {
    name: "stirling_pages",
    arguments: {
      operation: "rotate-pdf",
      file: input.toString("base64"),
      fileName: "saml-lab.pdf",
      parameters: { angle: 90 },
    },
  });
  assert.ok(
    !rotated.result?.isError && rotated.result?.structuredContent?.fileId,
    "SAML-04: Admitted MCP PDF dispatch failed.",
  );
  const downloaded = await rpc("tools/call", {
    name: "stirling_download",
    arguments: { fileId: rotated.result.structuredContent.fileId },
  });
  const blob = downloaded.result?.content?.find((entry: {type: string}) => entry.type === "resource")?.resource?.blob;
  assert.ok(blob, "SAML-04: MCP did not return the processed PDF.");
  const { PDFDocument } = createRequire(path.join(root, "frontend/package.json"))("@cantoo/pdf-lib");
  const [before, after] = await Promise.all([PDFDocument.load(input), PDFDocument.load(Buffer.from(blob, "base64"))]);
  assert.equal(after.getPageCount(), before.getPageCount());
  assert.equal(after.getPage(0).getRotation().angle, (before.getPage(0).getRotation().angle + 90) % 360);
}
