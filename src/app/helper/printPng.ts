// Canvas PNGs often carry the browser's default 96 ppi. Set the physical
// resolution explicitly without re-encoding or changing the image samples.
export const PRINT_PPI = 300;

function densityChunk(dpi: number) {
  const chunk = new Uint8Array(21);
  const fields = new DataView(chunk.buffer);
  fields.setUint32(0, 9);
  chunk.set([112, 72, 89, 115], 4); // pHYs
  const perMeter = Math.round(dpi / 0.0254);
  fields.setUint32(8, perMeter);
  fields.setUint32(12, perMeter);
  chunk[16] = 1; // metres

  // PNG CRC-32 covers the chunk type and its nine bytes of data.
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  fields.setUint32(17, ~crc);
  return chunk;
}

export async function withPrintDensity(png: Blob, dpi = PRINT_PPI): Promise<Blob> {
  const data = new DataView(await png.arrayBuffer());
  if (data.byteLength >= 8 && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a) {
    for (let offset = 8; offset + 12 <= data.byteLength;) {
      const end = offset + 12 + data.getUint32(offset);
      if (end > data.byteLength) break;
      const type = data.getUint32(offset + 4);
      // Replace pHYs when present, otherwise insert it before the first IDAT.
      if (type === 0x70485973 || type === 0x49444154) {
        const tail = type === 0x70485973 ? end : offset;
        return new Blob([png.slice(0, offset), densityChunk(dpi), png.slice(tail)], { type: "image/png" });
      }
      offset = end;
    }
  }
  throw new Error("Invalid PNG data.");
}
