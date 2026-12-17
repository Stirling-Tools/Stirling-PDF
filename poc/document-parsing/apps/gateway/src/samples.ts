import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface ManifestEntry {
  id: string;
  title: string;
  description: string;
  tags: string[];
  file: string;
  pages?: number;
  bestModes: string[];
}

export interface SampleSummary {
  id: string;
  title: string;
  description: string;
  tags: string[];
  pages: number | null;
  bestModes: string[];
}

const MODE_KEY = /^[a-z][a-z0-9-]{0,31}$/;

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
}

function asEntry(raw: unknown): ManifestEntry | null {
  const r = raw as Partial<ManifestEntry> | null;
  if (!r || typeof r.id !== "string" || typeof r.file !== "string") return null;
  return {
    id: r.id,
    title: typeof r.title === "string" ? r.title : r.id,
    description: typeof r.description === "string" ? r.description : "",
    tags: strings(r.tags),
    file: r.file,
    pages: typeof r.pages === "number" ? r.pages : undefined,
    bestModes: strings(r.bestModes),
  };
}

export function countPdfPages(bytes: Buffer): number | null {
  const n = (bytes.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
  return n > 0 ? n : null;
}

export class SampleStore {
  private readonly pageCache = new Map<string, number | null>();

  constructor(private readonly dir: string) {}

  async manifest(): Promise<ManifestEntry[]> {
    try {
      const raw = JSON.parse(await readFile(path.join(this.dir, "manifest.json"), "utf8"));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.samples) ? raw.samples : [];
      return list.map(asEntry).filter((e: ManifestEntry | null): e is ManifestEntry => e !== null);
    } catch {
      return [];
    }
  }

  async list(): Promise<SampleSummary[]> {
    const entries = await this.manifest();
    return Promise.all(
      entries.map(async (e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        tags: e.tags,
        bestModes: e.bestModes,
        pages: e.pages ?? (await this.pages(e)),
      })),
    );
  }

  async pdfPath(id: string): Promise<string | null> {
    const entry = (await this.manifest()).find((e) => e.id === id);
    if (!entry) return null;
    const full = this.inside(entry.file);
    return full && (await isFile(full)) ? full : null;
  }

  async resultPath(id: string, mode: string): Promise<string | null> {
    if (!MODE_KEY.test(mode)) return null;
    const entry = (await this.manifest()).find((e) => e.id === id);
    if (!entry) return null;
    const full = this.inside(path.join("results", `${entry.id}.${mode}.json`));
    return full && (await isFile(full)) ? full : null;
  }

  // Resolves a manifest path and refuses anything that escapes the samples folder.
  private inside(rel: string): string | null {
    const root = path.resolve(this.dir);
    const full = path.resolve(root, rel);
    return full.startsWith(root + path.sep) ? full : null;
  }

  private async pages(entry: ManifestEntry): Promise<number | null> {
    if (this.pageCache.has(entry.id)) return this.pageCache.get(entry.id) ?? null;
    const full = await this.pdfPath(entry.id);
    const count = full ? countPdfPages(await readFile(full)) : null;
    this.pageCache.set(entry.id, count);
    return count;
  }
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}
