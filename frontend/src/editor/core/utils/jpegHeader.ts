/** Whether `bytes` start with a JPEG SOI marker. */
export function isJpegBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

/**
 * Visit each header segment of a JPEG up to the start of scan, with the offset
 * of its payload (just past the length field) and the payload's length. Stops
 * early when `visit` returns true, or at the first malformed segment.
 */
function forEachJpegSegment(
  bytes: Uint8Array,
  visit: (marker: number, payload: number, length: number) => boolean | void,
): void {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let off = 2;
  while (off + 4 <= bytes.length) {
    if (bytes[off] !== 0xff) return;
    const marker = bytes[off + 1];
    if (marker === 0xff) {
      off += 1;
      continue;
    }
    // Standalone markers have no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      off += 2;
      continue;
    }
    // SOS/EOI: image data begins - no header segments ahead.
    if (marker === 0xda || marker === 0xd9) return;
    const size = (bytes[off + 2] << 8) | bytes[off + 3];
    if (size < 2) return;
    if (visit(marker, off + 4, size - 2)) return;
    off += 2 + size;
  }
}

/** Read a JPEG's EXIF orientation (1-8); 1 when absent or unreadable. */
export function jpegExifOrientation(bytes: Uint8Array): number {
  let orientation = 1;
  forEachJpegSegment(bytes, (marker, seg, length) => {
    const isExif =
      marker === 0xe1 &&
      length >= 8 &&
      bytes[seg] === 0x45 && // E
      bytes[seg + 1] === 0x78 && // x
      bytes[seg + 2] === 0x69 && // i
      bytes[seg + 3] === 0x66 && // f
      bytes[seg + 4] === 0 &&
      bytes[seg + 5] === 0;
    if (!isExif) return false;
    orientation = readTiffOrientation(bytes, seg + 6);
    return true;
  });
  return orientation;
}

function readTiffOrientation(bytes: Uint8Array, tiff: number): number {
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
  if (!little && !big) return 1;
  const u16 = (p: number): number =>
    little ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1];
  const u32 = (p: number): number =>
    little
      ? (bytes[p] |
          (bytes[p + 1] << 8) |
          (bytes[p + 2] << 16) |
          (bytes[p + 3] << 24)) >>>
        0
      : ((bytes[p] << 24) |
          (bytes[p + 1] << 16) |
          (bytes[p + 2] << 8) |
          bytes[p + 3]) >>>
        0;
  if (tiff + 8 > bytes.length) return 1;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > bytes.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > bytes.length) return 1;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/** EXIF orientations 5-8 turn the image a quarter, so width and height swap. */
export function exifSwapsAxes(orientation: number): boolean {
  return orientation >= 5 && orientation <= 8;
}

/** Size and colour component count from a JPEG's start-of-frame marker. */
export function readJpegFrame(
  bytes: Uint8Array,
): { width: number; height: number; components: number } | null {
  let frame: { width: number; height: number; components: number } | null =
    null;
  forEachJpegSegment(bytes, (marker, seg, length) => {
    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (!isStartOfFrame) return false;
    if (length >= 6 && seg + 6 <= bytes.length) {
      frame = {
        height: (bytes[seg + 1] << 8) | bytes[seg + 2],
        width: (bytes[seg + 3] << 8) | bytes[seg + 4],
        components: bytes[seg + 5],
      };
    }
    return true;
  });
  return frame;
}

const ICC_SIGNATURE = "ICC_PROFILE\0";

/**
 * Whether a JPEG's embedded ICC profile is sRGB, judged by its description tag;
 * true when it carries no profile, since untagged JPEGs are treated as sRGB.
 * Only the first ICC chunk is read, so a description past it counts as not sRGB.
 */
export function jpegColourProfileIsSrgb(bytes: Uint8Array): boolean {
  let isSrgb = true;
  forEachJpegSegment(bytes, (marker, seg, length) => {
    if (marker !== 0xe2 || length < ICC_SIGNATURE.length + 2) return false;
    for (let i = 0; i < ICC_SIGNATURE.length; i++) {
      if (bytes[seg + i] !== ICC_SIGNATURE.charCodeAt(i)) return false;
    }
    const start = seg + ICC_SIGNATURE.length + 2; // + chunk sequence and count
    const end = Math.min(seg + length, bytes.length);
    isSrgb = /sRGB/.test(iccDescription(bytes.subarray(start, end)));
    return true;
  });
  return isSrgb;
}

/**
 * The text of an ICC profile's 'desc' tag, with the NULs of UTF-16 (mluc)
 * strings dropped so v2 and v4 profiles read alike. Empty when not found.
 */
function iccDescription(profile: Uint8Array): string {
  const u32 = (p: number): number =>
    ((profile[p] << 24) |
      (profile[p + 1] << 16) |
      (profile[p + 2] << 8) |
      profile[p + 3]) >>>
    0;
  if (profile.length < 132) return "";
  const tagCount = u32(128);
  for (let i = 0; i < tagCount; i++) {
    const entry = 132 + i * 12;
    if (entry + 12 > profile.length) return "";
    const signature = new TextDecoder("latin1").decode(
      profile.subarray(entry, entry + 4),
    );
    if (signature !== "desc") continue;
    const offset = u32(entry + 4);
    const size = u32(entry + 8);
    const text = profile.subarray(
      offset,
      Math.min(offset + size, profile.length),
    );
    return new TextDecoder("latin1").decode(text).replace(/\0/g, "");
  }
  return "";
}
