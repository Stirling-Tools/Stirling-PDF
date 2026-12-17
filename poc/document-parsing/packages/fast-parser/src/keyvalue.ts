// Key/value lines: "Label: value", several such pairs on one line, or a bold label then a gap and a value.
import type { Line } from './model.js';
import { keyValue } from './patterns.js';
import type { Word } from './text.js';
import { joinWords } from './words.js';

export interface KeyValue {
  key: string;
  value: string;
}

function segments(words: Word[]): Word[][] {
  const out: Word[][] = [];
  for (const w of words) {
    const last = out[out.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && w.rect.x0 - prev.rect.x1 <= 1.5 * w.size) last.push(w);
    else out.push([w]);
  }
  return out;
}

export function keyValuePairs(line: Line): KeyValue[] {
  const segs = segments(line.words);
  const texts = segs.map(joinWords);
  if (segs.length >= 2) {
    const each = texts.map(keyValue);
    if (each.every((kv) => kv)) return each as KeyValue[];
    // "Label:" and its value can sit in separate segments.
    if (texts.length % 2 === 0 && texts.every((t, i) => i % 2 === 1 || /:$/.test(t))) {
      const pairs: KeyValue[] = [];
      for (let i = 0; i < texts.length; i += 2) pairs.push({ key: texts[i].replace(/:$/, '').trim(), value: texts[i + 1] });
      return pairs;
    }
    const boldLabel = segs[0].every((w) => w.bold) && !segs[1].every((w) => w.bold);
    if (segs.length === 2 && boldLabel && segs[0].length <= 5 && !/[.!?]$/.test(texts[0])) {
      return [{ key: texts[0].replace(/:$/, '').trim(), value: texts[1] }];
    }
  }
  return inlinePairs(line.text);
}

/** "Invoice No: 1 Date: 2 May" holds two pairs: split before a label only when the left part is a pair. */
function inlinePairs(text: string): KeyValue[] {
  if (!keyValue(text)) return [];
  const label = /\s+(?=(?:[A-Z(][\w%()&/.-]*\s?){1,4}:\s)/g;
  const pairs: KeyValue[] = [];
  let start = 0;
  for (const m of text.matchAll(label)) {
    const left = keyValue(text.slice(start, m.index));
    if (left && keyValue(text.slice(m.index))) {
      pairs.push(left);
      start = m.index + m[0].length;
    }
  }
  pairs.push(keyValue(text.slice(start))!);
  return pairs;
}
