import { terms } from "./text";

export interface Hit<T> {
  item: T;
  score: number;
  matched: string[];
}

// Okapi BM25 over in-memory texts; k1 and b are the usual defaults.
export function bm25<T>(items: T[], text: (t: T) => string, query: string, k1 = 1.2, b = 0.75): Array<Hit<T>> {
  const docs = items.map((it) => terms(text(it)));
  const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  const q = [...new Set(terms(query))];
  const df = new Map(q.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
  return items
    .map((item, i) => {
      const d = docs[i];
      let score = 0;
      const matched: string[] = [];
      for (const t of q) {
        const tf = d.filter((w) => w === t).length;
        if (!tf) continue;
        matched.push(t);
        const n = df.get(t)!;
        const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
        score += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.length) / avg));
      }
      return { item, score, matched };
    })
    .filter((h) => h.score > 0)
    .sort((a, z) => z.score - a.score);
}
