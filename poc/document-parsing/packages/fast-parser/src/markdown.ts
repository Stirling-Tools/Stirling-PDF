// Markdown view of a parsed document.
import { BULLET } from './patterns.js';
import type { Block, StirlingDocument } from './types.js';

export interface MarkdownOptions {
  /** Include page headers, footers and numbers. Default false. */
  furniture?: boolean;
  /** Insert an HTML comment at each page start. Default true. */
  pageMarkers?: boolean;
}

const FURNITURE = new Set(['page_header', 'page_footer', 'page_number']);

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

export function tableToMarkdown(block: Block): string {
  const cells = block.cells ?? [];
  if (!cells.length) return block.text;
  const rows = Math.max(...cells.map((c) => c.row + (c.rowSpan ?? 1)));
  const cols = Math.max(...cells.map((c) => c.col + (c.colSpan ?? 1)));
  const grid: string[][] = Array.from({ length: rows }, () => Array<string>(cols).fill(''));
  for (const c of cells) grid[c.row][c.col] = escapeCell(c.text);
  const line = (r: string[]) => `| ${r.join(' | ')} |`;
  return [line(grid[0]), line(Array<string>(cols).fill('---')), ...grid.slice(1).map(line)].join('\n');
}

export function blockToMarkdown(block: Block): string {
  const text = block.text.trim();
  switch (block.type) {
    case 'title':
      return `# ${text}`;
    case 'heading':
      return `${'#'.repeat(Math.min(6, (block.level ?? 1) + 1))} ${text}`;
    case 'list_item':
      return BULLET.test(text) ? `- ${text.replace(BULLET, '')}` : text;
    case 'table':
      return tableToMarkdown(block);
    case 'figure':
      return `![figure](#${block.id})`;
    case 'caption':
      return `*${text}*`;
    case 'key_value': {
      const i = text.indexOf(':');
      return i > 0 ? `**${text.slice(0, i).trim()}:** ${text.slice(i + 1).trim()}` : text;
    }
    case 'footnote':
      return `> ${text}`;
    case 'code':
      return '```\n' + block.text + '\n```';
    case 'checkbox':
    case 'form_field':
    case 'signature':
      return `[${block.type}] ${text}`;
    default:
      return text;
  }
}

export function toMarkdown(doc: StirlingDocument, opts: MarkdownOptions = {}): string {
  const out: string[] = [];
  let page = 0;
  const blocks = [...doc.blocks].sort((a, b) => a.order - b.order);
  for (const b of blocks) {
    if (!opts.furniture && FURNITURE.has(b.type)) continue;
    if (b.page !== page) {
      page = b.page;
      if (opts.pageMarkers !== false) out.push(`<!-- page ${page} -->`);
    }
    const md = blockToMarkdown(b);
    if (md) out.push(md);
  }
  return out.join('\n\n') + '\n';
}
