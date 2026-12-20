"""Structure-aware packing of Markdown blocks into chunks.

Java's PDF-to-Markdown converter supplies page-attributed blocks; whole blocks are
packed up to chunk_size so a heading is never separated from the text it introduces.
Oversized blocks are split according to ``chunk_mode``: ``characters`` keeps the
legacy paragraph/sentence splitter, while ``structure`` and ``lines`` split tables on
row boundaries (repeating the header when enabled) and other blocks on line
boundaries. Sizes are characters, matching the rest of the engine; no tokenizer is
bundled, so no token counts are claimed.
"""

from __future__ import annotations

import re

from stirling.contracts.docparse import ChunkMode, DocChunk, MarkdownBlock
from stirling.contracts.documents import PageText
from stirling.documents.chunker import chunk_text, tail_overlap

_ATX_HEADING = re.compile(r"^#{1,6} \S")


def _is_heading(markdown: str) -> bool:
    return _ATX_HEADING.match(markdown) is not None


def _chunk_headings(buffer: list[MarkdownBlock]) -> list[str]:
    """The chain of the chunk's own first heading, or of its first block when it holds none.

    The first block's chain alone would label a chunk whose heading sits mid-chunk with the
    previous section, which is the mistake the breadcrumb exists to avoid.
    """
    for block in buffer:
        if _is_heading(block.markdown):
            return list(block.heading_path)
    return list(buffer[0].heading_path)


def _is_table_separator(line: str) -> bool:
    stripped = line.strip()
    if "-" not in stripped or "|" not in stripped:
        return False
    cells = [cell.strip() for cell in stripped.strip("|").split("|")]
    return bool(cells) and all(cell and "-" in cell and set(cell) <= {"-", ":"} for cell in cells)


def _table_parts(markdown: str) -> tuple[list[str], list[str]] | None:
    """Return header lines (header row(s) plus separator) and data rows for a GFM table block.

    Only a block made entirely of pipe rows counts, so prose surrounding a table is never
    mistaken for table content and split as rows.
    """
    lines = markdown.split("\n")
    for index in range(1, len(lines)):
        if not _is_table_separator(lines[index]):
            continue
        if all("|" in line for line in lines):
            return lines[: index + 1], lines[index + 1 :]
        return None
    return None


def _table_chunk(prefix: str, rows: list[str]) -> str:
    return "\n".join([prefix, *rows]) if prefix else "\n".join(rows)


def _split_table_without_repeat(prefix: str, rows: list[str], chunk_size: int) -> list[str]:
    pieces: list[str] = []
    batch: list[str] = []
    batch_len = 0
    with_prefix = True
    for row in rows:
        if batch:
            chunk_prefix = prefix if with_prefix else ""
            total = len(chunk_prefix) + (1 if chunk_prefix else 0) + batch_len + 1 + len(row)
            if total > chunk_size:
                pieces.append(_table_chunk(chunk_prefix, batch))
                with_prefix = False
                batch = []
                batch_len = 0
        batch_len += len(row) if not batch else 1 + len(row)
        batch.append(row)
    if batch:
        pieces.append(_table_chunk(prefix if with_prefix else "", batch))
    return pieces


def _split_table_repeating(prefix: str, rows: list[str], chunk_size: int) -> list[str]:
    pieces: list[str] = []
    batch: list[str] = []
    batch_len = 0
    head_len = len(prefix) + 1
    for row in rows:
        if batch and head_len + batch_len + 1 + len(row) > chunk_size:
            pieces.append(_table_chunk(prefix, batch))
            batch = []
            batch_len = 0
        batch_len += len(row) if not batch else 1 + len(row)
        batch.append(row)
    if batch:
        pieces.append(_table_chunk(prefix, batch))
    return pieces


def _split_table(header: list[str], rows: list[str], chunk_size: int, repeat_header: bool) -> list[str]:
    """Split table rows into chunks, never cutting a row.

    Repeating the header only makes sense while at least one row fits beside it; when the
    header alone consumes the budget it stays on the first chunk and later chunks carry
    whole rows without it. An atomic row larger than the budget still gets its own chunk.
    """
    prefix = "\n".join(header)
    if not rows:
        return [prefix]
    if not repeat_header:
        return _split_table_without_repeat(prefix, rows, chunk_size)
    shortest_row = min(len(row) for row in rows)
    if len(prefix) + 1 + shortest_row > chunk_size:
        return _split_table_without_repeat(prefix, rows, chunk_size)
    return _split_table_repeating(prefix, rows, chunk_size)


def _line_overlap(current: list[str], next_line: str, chunk_size: int, overlap: int) -> list[str]:
    """Whole trailing lines from ``current`` that fit the overlap and still leave room for ``next_line``."""
    if overlap <= 0 or not current:
        return []
    budget = min(overlap, chunk_size - 1 - len(next_line))
    if budget <= 0:
        return []
    seeded: list[str] = []
    used = 0
    for line in reversed(current):
        addition = len(line) + (1 if seeded else 0)
        if used + addition > budget:
            break
        seeded.insert(0, line)
        used += addition
    return seeded


def _split_lines(markdown: str, chunk_size: int, overlap: int) -> list[str]:
    """Split on line boundaries; only a line that alone exceeds the budget goes to chunk_text."""
    pieces: list[str] = []
    current: list[str] = []
    current_len = 0
    for line in markdown.split("\n"):
        if len(line) > chunk_size:
            if current:
                pieces.append("\n".join(current))
                current = []
                current_len = 0
            pieces.extend(chunk_text(line, chunk_size=chunk_size, overlap=overlap))
            continue
        if current and current_len + 1 + len(line) > chunk_size:
            pieces.append("\n".join(current))
            current = _line_overlap(current, line, chunk_size, overlap)
            current_len = len("\n".join(current))
        current_len += (1 if current else 0) + len(line)
        current.append(line)
    if current:
        pieces.append("\n".join(current))
    return [piece for piece in pieces if piece.strip()]


def pack_blocks(
    blocks: list[MarkdownBlock],
    chunk_size: int,
    overlap: int,
    chunk_mode: ChunkMode = ChunkMode.STRUCTURE,
    repeat_table_headers: bool = True,
) -> list[DocChunk]:
    """Pack whole blocks up to ``chunk_size``, splitting only a block too big to fit alone.

    ``chunk_size`` bounds the new text a chunk holds; on top of that a chunk carries the
    overlap tail of the one before it and two characters per joiner, which is the same
    approximation ``chunk_text`` makes. ``characters`` preserves the legacy fallback
    exactly; ``structure`` and ``lines`` split tables by rows (repeating the header on
    each chunk when enabled) and other oversized blocks by lines, falling back to
    ``chunk_text`` only for a single over-long line. Table chunks take no overlap tail so
    no partial row or delimiter is duplicated across chunks.
    """
    mode = ChunkMode(chunk_mode)
    chunks: list[DocChunk] = []
    buffer: list[MarkdownBlock] = []
    buffer_len = 0
    carry = ""

    def emit() -> None:
        """Turn the buffer into one chunk, then reseed the overlap carry from it."""
        nonlocal buffer, buffer_len, carry
        if not buffer:
            return
        parts = ([carry] if carry else []) + [block.markdown for block in buffer]
        text = "\n\n".join(parts).strip()
        if text:
            chunks.append(
                DocChunk(
                    index=len(chunks),
                    text=text,
                    page_start=min(block.page_start for block in buffer),
                    page_end=max(block.page_end for block in buffer),
                    heading_path=_chunk_headings(buffer),
                )
            )
        buffer = []
        carry = tail_overlap(chunks[-1].text, overlap) if chunks else ""
        buffer_len = len(carry)

    for block in blocks:
        markdown = block.markdown.strip()
        if not markdown:
            continue
        length = len(markdown)

        if length > chunk_size:
            # Too big to pack whole, so flush the buffer and split this block on its own
            # boundaries; no outer carry enters the first piece.
            emit()
            buffer = []
            carry = ""
            pieces: list[str]
            table_split = False
            if mode == ChunkMode.CHARACTERS:
                pieces = chunk_text(markdown, chunk_size=chunk_size, overlap=overlap)
            else:
                table = _table_parts(markdown)
                if table is not None:
                    pieces = _split_table(table[0], table[1], chunk_size, repeat_table_headers)
                    table_split = True
                else:
                    pieces = _split_lines(markdown, chunk_size, overlap)
            for piece in pieces:
                chunks.append(
                    DocChunk(
                        index=len(chunks),
                        text=piece,
                        page_start=block.page_start,
                        page_end=block.page_end,
                        heading_path=list(block.heading_path),
                    )
                )
            if table_split:
                carry = ""
            else:
                carry = tail_overlap(chunks[-1].text, overlap) if chunks else ""
            buffer_len = len(carry)
            continue

        if buffer and buffer_len + length > chunk_size:
            # Keep a heading with the text it introduces: a trailing run of heading-only
            # blocks moves to the front of the next chunk instead of ending this one.
            held: list[MarkdownBlock] = []
            while buffer and _is_heading(buffer[-1].markdown):
                held.insert(0, buffer.pop())
            if not buffer:
                buffer = held
                held = []
            emit()
            for heading in held:
                buffer.append(heading)
                buffer_len += len(heading.markdown)
            if buffer and buffer_len + length > chunk_size:
                # A long heading run plus this block will not fit either; emit the headings
                # rather than let the migration push the chunk past chunk_size.
                emit()

        buffer.append(block.model_copy(update={"markdown": markdown}))
        buffer_len += length

    emit()
    return chunks


def page_texts(blocks: list[MarkdownBlock]) -> list[PageText]:
    """The whole-document read representation, one entry per page that has content.

    A block stitched across a page break is attributed to where it started, so its
    text appears once rather than on every page it touches.
    """
    by_page: dict[int, list[str]] = {}
    for block in blocks:
        markdown = block.markdown.strip()
        if markdown:
            by_page.setdefault(block.page_start, []).append(markdown)
    return [PageText(page_number=number, text="\n\n".join(by_page[number])) for number in sorted(by_page)]
