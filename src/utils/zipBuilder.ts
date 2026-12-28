/**
 * Pure TypeScript PKZIP archive builder (STORE method 0 with IEEE 802.3 CRC-32).
 * Produces standard .zip files compatible with Windows Explorer, 7-Zip, WinRAR, and macOS Archive Utility.
 */

export interface ZipEntryInput {
  name: string;
  content: string | Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipArchiveBytes(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes =
      typeof entry.content === 'string'
        ? encoder.encode(entry.content)
        : entry.content;
    const crc32 = computeCrc32(dataBytes);
    return {
      nameBytes,
      dataBytes,
      crc32,
    };
  });

  // Calculate total size
  let localAreaSize = 0;
  let centralDirSize = 0;
  for (const item of prepared) {
    localAreaSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralDirSize += 46 + item.nameBytes.length;
  }
  const totalSize = localAreaSize + centralDirSize + 22;

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // MS-DOS current date/time
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localOffsets: number[] = [];
  let offset = 0;

  // 1. Write Local File Headers + File Data
  for (const item of prepared) {
    localOffsets.push(offset);
    // Local file header signature = 0x04034b50
    view.setUint32(offset, 0x04034b50, true);
    // Version needed to extract (2.0)
    view.setUint16(offset + 4, 20, true);
    // General purpose bit flag (0x0800 = UTF-8 filename)
    view.setUint16(offset + 6, 0x0800, true);
    // Compression method (0 = STORE)
    view.setUint16(offset + 8, 0, true);
    // Last mod file time & date
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    // CRC-32
    view.setUint32(offset + 14, item.crc32, true);
    // Compressed size
    view.setUint32(offset + 18, item.dataBytes.length, true);
    // Uncompressed size
    view.setUint32(offset + 22, item.dataBytes.length, true);
    // File name length
    view.setUint16(offset + 26, item.nameBytes.length, true);
    // Extra field length
    view.setUint16(offset + 28, 0, true);

    out.set(item.nameBytes, offset + 30);
    offset += 30 + item.nameBytes.length;

    out.set(item.dataBytes, offset);
    offset += item.dataBytes.length;
  }

  const centralDirOffset = offset;

  // 2. Write Central Directory Headers
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    const localOffset = localOffsets[i];

    // Central file header signature = 0x02014b50
    view.setUint32(offset, 0x02014b50, true);
    // Version made by (2.0)
    view.setUint16(offset + 4, 20, true);
    // Version needed to extract (2.0)
    view.setUint16(offset + 6, 20, true);
    // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, 0x0800, true);
    // Compression method (0 = STORE)
    view.setUint16(offset + 10, 0, true);
    // Last mod file time & date
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    // CRC-32
    view.setUint32(offset + 16, item.crc32, true);
    // Compressed size
    view.setUint32(offset + 20, item.dataBytes.length, true);
    // Uncompressed size
    view.setUint32(offset + 24, item.dataBytes.length, true);
    // File name length
    view.setUint16(offset + 28, item.nameBytes.length, true);
    // Extra field length
    view.setUint16(offset + 30, 0, true);
    // File comment length
    view.setUint16(offset + 32, 0, true);
    // Disk number start
    view.setUint16(offset + 34, 0, true);
    // Internal file attributes
    view.setUint16(offset + 36, 0, true);
    // External file attributes
    view.setUint32(offset + 38, 0, true);
    // Relative offset of local header
    view.setUint32(offset + 42, localOffset, true);

    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // 3. Write End of Central Directory Record (EOCD = 0x06054b50)
  view.setUint32(offset, 0x06054b50, true);
  // Number of this disk
  view.setUint16(offset + 4, 0, true);
  // Disk where central directory starts
  view.setUint16(offset + 6, 0, true);
  // Number of central directory records on this disk
  view.setUint16(offset + 8, prepared.length, true);
  // Total number of central directory records
  view.setUint16(offset + 10, prepared.length, true);
  // Size of central directory
  view.setUint32(offset + 12, centralDirSize, true);
  // Offset of start of central directory
  view.setUint32(offset + 16, centralDirOffset, true);
  // Comment length
  view.setUint16(offset + 20, 0, true);

  return out;
}

export function createZipArchiveBlob(entries: ZipEntryInput[]): Blob {
  const bytes = createZipArchiveBytes(entries);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}
