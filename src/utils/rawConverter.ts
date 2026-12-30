import { RawConversionMode } from '../types/studio';
import { isRawConverterFilename } from './rawConverterQueue';

export const JPEG_QUALITY_LEVELS: Record<number, { q: number; label: string }> = {
  1: { q: 0.1, label: '1 · Minimum Size' },
  2: { q: 0.2, label: '2 · Very Low' },
  3: { q: 0.3, label: '3 · Low' },
  4: { q: 0.4, label: '4 · Low' },
  5: { q: 0.5, label: '5 · Medium' },
  6: { q: 0.6, label: '6 · Medium' },
  7: { q: 0.7, label: '7 · Good' },
  8: { q: 0.78, label: '8 · High' },
  9: { q: 0.85, label: '9 · Very High' },
  10: { q: 0.92, label: '10 · Excellent' },
  11: { q: 0.96, label: '11 · Max Detail' },
  12: { q: 1.0, label: '12 · Lossless Copy' },
};

export const LIBRAW_IDLE_TERMINATE_MS = 15_000;

// Exclusive mutex lock so LibRaw WASM memory never collides across concurrent I/O workers
let wasmMutex: Promise<unknown> = Promise.resolve();
let cachedLibRawClass: any = null;
let libRawLoadPromise: Promise<any> | null = null;
let activeLibRawInstance: any = null;
let activeLibRawJobs = 0;
let libRawIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearLibRawIdleTimer(): void {
  if (libRawIdleTimer !== null) {
    clearTimeout(libRawIdleTimer);
    libRawIdleTimer = null;
  }
}

/**
 * Terminates the live LibRaw WASM worker immediately so V8 reclaims ~300–500 MB
 * of linear WASM memory. The next demosaic request lazily spawns a fresh worker.
 */
export function terminateLibRawWorkerNow(): boolean {
  clearLibRawIdleTimer();
  const inst = activeLibRawInstance;
  activeLibRawInstance = null;
  if (!inst) return false;
  try {
    if (typeof inst.dispose === 'function') {
      inst.dispose();
    } else if (typeof inst.delete === 'function') {
      inst.delete();
    }
  } catch {
    // Ignore already-disposed worker
  }
  return true;
}

function scheduleLibRawIdleTerminate(): void {
  clearLibRawIdleTimer();
  if (activeLibRawJobs > 0 || !activeLibRawInstance) return;
  libRawIdleTimer = setTimeout(() => {
    libRawIdleTimer = null;
    if (activeLibRawJobs === 0) {
      terminateLibRawWorkerNow();
    }
  }, LIBRAW_IDLE_TERMINATE_MS);
}

function runInWasmMutex<T>(task: () => Promise<T>): Promise<T> {
  clearLibRawIdleTimer();
  activeLibRawJobs++;
  const next = wasmMutex.then(() => task());
  wasmMutex = next
    .catch(() => {})
    .finally(() => {
      activeLibRawJobs = Math.max(0, activeLibRawJobs - 1);
      scheduleLibRawIdleTerminate();
    });
  return next;
}

async function getLibRawClass(): Promise<any> {
  if (cachedLibRawClass) return cachedLibRawClass;
  if (libRawLoadPromise) return libRawLoadPromise;

  libRawLoadPromise = (async () => {
    try {
      const mod: any = await import('libraw-wasm');
      cachedLibRawClass = mod.default || mod.LibRaw || mod;
      return cachedLibRawClass;
    } catch (err) {
      libRawLoadPromise = null;
      throw new Error(
        `Could not initialize local RAW sensor decoder: ${err instanceof Error ? err.message : 'unavailable'}`
      );
    }
  })();

  return libRawLoadPromise;
}

async function acquireLibRawInstance(): Promise<any> {
  clearLibRawIdleTimer();
  if (activeLibRawInstance && !activeLibRawInstance.disposed) {
    return activeLibRawInstance;
  }
  const LibRaw = await getLibRawClass();
  const inst = new LibRaw();
  activeLibRawInstance = inst;
  return inst;
}

/**
 * Comprehensive TIFF / Canon CR2 / Nikon NEF / Sony ARW parser that scans IFDs, SubIFDs,
 * ExifIFDs, standard JPEG previews (0x0201/0x0202), and CR2 IFD0 StripOffsets (0x0111/0x0117),
 * returning candidate embedded JPEG streams sorted from largest byte length to smallest.
 */
export function extractAllEmbeddedJpegs(arrayBuffer: ArrayBuffer): Uint8Array[] {
  const view = new DataView(arrayBuffer);
  const uint8 = new Uint8Array(arrayBuffer);
  const len = arrayBuffer.byteLength;

  if (len < 16) return [];

  const endianMark = view.getUint16(0, false);
  let littleEndian: boolean;
  if (endianMark === 0x4949) littleEndian = true;
  else if (endianMark === 0x4d4d) littleEndian = false;
  else return [];

  if (view.getUint16(2, littleEndian) !== 42) return [];

  const candidates: Array<{ offset: number; length: number }> = [];
  const visitedIfds = new Set<number>();

  const typeSizes: Record<number, number> = {
    1: 1,
    2: 1,
    3: 2,
    4: 4,
    5: 8,
    7: 1,
    9: 4,
    10: 8,
  };

  function readTagValues(entryPos: number, type: number, count: number): number[] {
    const unitSize = typeSizes[type] || 1;
    const totalBytes = count * unitSize;
    const dataOffset =
      totalBytes <= 4 ? entryPos + 8 : view.getUint32(entryPos + 8, littleEndian);
    if (dataOffset + totalBytes > len) return [];

    const vals: number[] = [];
    for (let k = 0; k < count; k++) {
      const pos = dataOffset + k * unitSize;
      if (type === 3) vals.push(view.getUint16(pos, littleEndian));
      else if (type === 4) vals.push(view.getUint32(pos, littleEndian));
      else if (type === 1 || type === 7) vals.push(view.getUint8(pos));
    }
    return vals;
  }

  function parseIfd(ifdOffset: number) {
    if (!ifdOffset || ifdOffset <= 0 || ifdOffset + 2 > len || visitedIfds.has(ifdOffset)) {
      return;
    }
    visitedIfds.add(ifdOffset);

    const entryCount = view.getUint16(ifdOffset, littleEndian);
    if (entryCount > 500 || ifdOffset + 2 + entryCount * 12 > len) return;

    let jpegOffset = 0;
    let jpegLength = 0;
    let stripOffsets: number[] = [];
    let stripByteCounts: number[] = [];

    for (let i = 0; i < entryCount; i++) {
      const entryPos = ifdOffset + 2 + i * 12;
      const tag = view.getUint16(entryPos, littleEndian);
      const type = view.getUint16(entryPos + 2, littleEndian);
      const count = view.getUint32(entryPos + 4, littleEndian);

      if (tag === 0x0111) {
        stripOffsets = readTagValues(entryPos, type, count);
      } else if (tag === 0x0117) {
        stripByteCounts = readTagValues(entryPos, type, count);
      } else if (tag === 0x0201) {
        const v = readTagValues(entryPos, type, count);
        if (v.length) jpegOffset = v[0];
      } else if (tag === 0x0202) {
        const v = readTagValues(entryPos, type, count);
        if (v.length) jpegLength = v[0];
      } else if (tag === 0x014a || tag === 0x8769) {
        const subOffsets = readTagValues(entryPos, type, count);
        for (const subOff of subOffsets) parseIfd(subOff);
      }
    }

    if (
      jpegOffset > 0 &&
      jpegLength > 10000 &&
      jpegOffset + jpegLength <= len &&
      uint8[jpegOffset] === 0xff &&
      uint8[jpegOffset + 1] === 0xd8 &&
      uint8[jpegOffset + 2] === 0xff
    ) {
      candidates.push({ offset: jpegOffset, length: jpegLength });
    }

    if (stripOffsets.length === 1 && stripByteCounts.length === 1) {
      const sOff = stripOffsets[0];
      const sLen = stripByteCounts[0];
      if (
        sOff > 0 &&
        sLen > 50000 &&
        sOff + sLen <= len &&
        uint8[sOff] === 0xff &&
        uint8[sOff + 1] === 0xd8 &&
        uint8[sOff + 2] === 0xff
      ) {
        candidates.push({ offset: sOff, length: sLen });
      }
    }

    const nextIfdPos = ifdOffset + 2 + entryCount * 12;
    if (nextIfdPos + 4 <= len) {
      const nextIfdOffset = view.getUint32(nextIfdPos, littleEndian);
      if (nextIfdOffset > 0) parseIfd(nextIfdOffset);
    }
  }

  const firstIfdOffset = view.getUint32(4, littleEndian);
  parseIfd(firstIfdOffset);

  candidates.sort((a, b) => b.length - a.length);
  return candidates.map((c) => uint8.subarray(c.offset, c.offset + c.length));
}

async function encodeImageBitmapToJpeg(
  bitmap: ImageBitmap,
  jpegQuality: number
): Promise<Blob> {
  const w = bitmap.width;
  const h = bitmap.height;

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0);
      return await canvas.convertToBlob({ type: 'image/jpeg', quality: jpegQuality });
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas context');
  ctx.drawImage(bitmap, 0, 0);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      jpegQuality
    );
  });
}

async function encodeRgbToJpeg(
  width: number,
  height: number,
  rgbData: Uint8Array,
  jpegQuality: number
): Promise<Blob> {
  const totalPixels = width * height;

  const drawInto = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => {
    const imgData = ctx.createImageData(width, height);
    if (rgbData.length >= totalPixels * 4) {
      imgData.data.set(rgbData.subarray(0, totalPixels * 4));
    } else {
      const buf32 = new Uint32Array(imgData.data.buffer);
      let s = 0;
      for (let p = 0; p < totalPixels; p++) {
        const r = rgbData[s++];
        const g = rgbData[s++];
        const b = rgbData[s++];
        buf32[p] = (255 << 24) | (b << 16) | (g << 8) | r;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  };

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (ctx) {
      drawInto(ctx);
      return await canvas.convertToBlob({ type: 'image/jpeg', quality: jpegQuality });
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  drawInto(ctx);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      jpegQuality
    );
  });
}

async function decodeFullRawSensor(
  uint8Data: Uint8Array,
  userQual: number,
  jpegQuality: number
): Promise<{ blob: Blob; dims: string; method: string }> {
  return runInWasmMutex(async () => {
    const rawProcessor = await acquireLibRawInstance();

    await rawProcessor.open(uint8Data, {
      useCameraWb: true,
      outputColor: 1,
      outputBps: 8,
      noAutoBright: true,
      userQual,
    });

    let meta: any = {};
    if (typeof rawProcessor.metadata === 'function') {
      try {
        meta = await rawProcessor.metadata();
      } catch {
        // Optional metadata
      }
    }

    const imgResult = await rawProcessor.imageData();
    const rgbData: Uint8Array =
      imgResult instanceof Uint8Array
        ? imgResult
        : imgResult?.data || new Uint8Array(imgResult?.buffer || 0);

    let width = Math.floor(
      Number(
        imgResult?.width ||
          imgResult?.sizes?.width ||
          meta?.width ||
          meta?.sizes?.width ||
          0
      )
    );
    let height = Math.floor(
      Number(
        imgResult?.height ||
          imgResult?.sizes?.height ||
          meta?.height ||
          meta?.sizes?.height ||
          0
      )
    );

    const totalPixels = Math.floor(rgbData.length / 3);
    if (width > 0 && !height) height = Math.floor(totalPixels / width);
    if (height > 0 && !width) width = Math.floor(totalPixels / height);

    if (!width || !height) {
      throw new Error('Invalid decoded RAW dimensions');
    }

    const blob = await encodeRgbToJpeg(width, height, rgbData, jpegQuality);
    return { blob, dims: `${width}×${height}`, method: 'RAW Sensor' };
  });
}

/**
 * Decodes a Camera RAW byte buffer via local LibRaw WASM at 100% native sensor dimensions
 * with zero downscaling (used as seamless fallback when embedded JPEG preview is smaller
 * than sensor resolution or missing).
 */
export async function decodeFullRawSensorToBlob(
  uint8Data: Uint8Array,
  userQual = 3,
  jpegQuality = 0.98,
  signal?: AbortSignal
): Promise<{ blob: Blob; width: number; height: number; method: string }> {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('RAW decode aborted', 'AbortError');
    }
  };
  throwIfAborted();
  return runInWasmMutex(async () => {
    throwIfAborted();
    const rawProcessor = await acquireLibRawInstance();
    throwIfAborted();
    let failedOrAborted = false;

    try {
      await rawProcessor.open(uint8Data, {
        useCameraWb: true,
        outputColor: 1,
        outputBps: 8,
        noAutoBright: true,
        userQual,
      });
      throwIfAborted();

      let meta: any = {};
      if (typeof rawProcessor.metadata === 'function') {
        try {
          meta = await rawProcessor.metadata();
        } catch {
          // Optional metadata
        }
      }
      throwIfAborted();

      const imgResult = await rawProcessor.imageData();
      throwIfAborted();
      const rgbData: Uint8Array =
        imgResult instanceof Uint8Array
          ? imgResult
          : imgResult?.data || new Uint8Array(imgResult?.buffer || 0);

      let width = Math.floor(
        Number(
          imgResult?.width ||
            imgResult?.sizes?.width ||
            meta?.width ||
            meta?.sizes?.width ||
            0
        )
      );
      let height = Math.floor(
        Number(
          imgResult?.height ||
            imgResult?.sizes?.height ||
            meta?.height ||
            meta?.sizes?.height ||
            0
        )
      );

      const totalPixels = Math.floor(rgbData.length / 3);
      if (width > 0 && !height) height = Math.floor(totalPixels / width);
      if (height > 0 && !width) width = Math.floor(totalPixels / height);

      if (!width || !height) {
        throw new Error('Invalid decoded RAW dimensions');
      }

      throwIfAborted();
      const blob = await encodeRgbToJpeg(width, height, rgbData, jpegQuality);
      throwIfAborted();
      return { blob, width, height, method: 'libraw-wasm' };
    } catch (err) {
      failedOrAborted = true;
      throw err;
    } finally {
      if (failedOrAborted || signal?.aborted) {
        // Terminate immediately on abort/error to reclaim WASM memory cleanly
        terminateLibRawWorkerNow();
      }
    }
  });
}

export async function processRawBlobToJpeg(
  sourceBlob: Blob,
  mode: RawConversionMode,
  qLevel: number
): Promise<{ blob: Blob; dims: string; method: string }> {
  const clampedQ = Math.max(1, Math.min(12, Math.round(qLevel)));
  const jpegQuality = JPEG_QUALITY_LEVELS[clampedQ].q;

  // Direct JPEG/image blob fallback (used for already-extracted sample or catalog blobs)
  if (
    sourceBlob.type === 'image/jpeg' ||
    sourceBlob.type === 'image/png' ||
    sourceBlob.type === 'image/webp'
  ) {
    const bitmap = await createImageBitmap(sourceBlob);
    const dims = `${bitmap.width}×${bitmap.height}`;
    if (clampedQ === 12 && sourceBlob.type === 'image/jpeg') {
      bitmap.close();
      return { blob: sourceBlob, dims, method: 'Direct Copy' };
    }
    const reencoded = await encodeImageBitmapToJpeg(bitmap, jpegQuality);
    bitmap.close();
    return { blob: reencoded, dims, method: `JPEG Q${clampedQ}` };
  }

  const arrayBuffer = await sourceBlob.arrayBuffer();
  const uint8Data = new Uint8Array(arrayBuffer);

  if (mode === 'embedded_auto') {
    const embeddedList = extractAllEmbeddedJpegs(arrayBuffer);
    for (const jpegBytes of embeddedList) {
      try {
        const copy = new Uint8Array(jpegBytes.byteLength);
        copy.set(jpegBytes);
        const originalBlob = new Blob([copy], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(originalBlob);
        const w = bitmap.width;
        const h = bitmap.height;

        if (w >= 1600 && h >= 1000) {
          if (clampedQ === 12) {
            bitmap.close();
            return { blob: originalBlob, dims: `${w}×${h}`, method: 'Embedded Full-Res' };
          }
          const reencodedBlob = await encodeImageBitmapToJpeg(bitmap, jpegQuality);
          bitmap.close();
          return { blob: reencodedBlob, dims: `${w}×${h}`, method: `Embedded Q${clampedQ}` };
        }
        bitmap.close();
      } catch {
        // Try next embedded preview candidate
      }
    }

    // Fallback to LibRaw WASM sensor decoder
    return await decodeFullRawSensor(uint8Data, 0, jpegQuality);
  }

  const userQual = mode === 'raw_linear' ? 0 : 3;
  return await decodeFullRawSensor(uint8Data, userQual, jpegQuality);
}

export async function scanDirectoryForRawHandles(
  dirHandle: any,
  recursive: boolean
): Promise<any[]> {
  const found: any[] = [];
  if (!dirHandle || typeof dirHandle.values !== 'function') return found;
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'file' && isRawConverterFilename(entry.name)) {
      found.push(entry);
    } else if (entry.kind === 'directory' && recursive) {
      const subFiles = await scanDirectoryForRawHandles(entry, true);
      found.push(...subFiles);
    }
  }
  return found;
}
