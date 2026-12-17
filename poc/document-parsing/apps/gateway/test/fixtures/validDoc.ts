import type { StirlingDocument } from "../../src/types.js";

export function validDoc(mode = "fast"): StirlingDocument {
  return {
    schema: "stirling.document",
    version: "1.0",
    pages: [{ page: 1, width: 612, height: 792, engine: mode, textLayer: "native", route: "fast: text layer ok", ms: 12 }],
    blocks: [
      {
        id: "b1",
        type: "title",
        page: 1,
        order: 0,
        text: "Invoice",
        box: { left: 0.1, top: 0.05, width: 0.4, height: 0.05 },
        confidence: 0.9,
        engine: mode,
        boxSource: "engine",
      },
    ],
    run: { mode, runtime: "server", engines: [mode], totalMs: 12, notes: [] },
  };
}
