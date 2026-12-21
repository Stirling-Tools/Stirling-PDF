/** True for the sfnt/TrueType/OpenType/WOFF headers the fallback fonts use. */
export function isFontBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const [a, b, c, d] = bytes;
  return (
    (a === 0x00 && b === 0x01 && c === 0x00 && d === 0x00) || // TrueType
    (a === 0x4f && b === 0x54 && c === 0x54 && d === 0x4f) || // OTTO (CFF)
    (a === 0x74 && b === 0x72 && c === 0x75 && d === 0x65) || // true
    (a === 0x74 && b === 0x79 && c === 0x70 && d === 0x31) || // typ1
    (a === 0x77 && b === 0x4f && c === 0x46 && d === 0x46) || // wOFF
    (a === 0x77 && b === 0x4f && c === 0x46 && d === 0x32) // wOF2
  );
}
