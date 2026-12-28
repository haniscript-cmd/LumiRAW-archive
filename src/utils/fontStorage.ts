import {
  detectFontFormatFromFilename,
  deriveFontFamilyFromFilename,
  isSupportedFontFilename,
  sanitizeFontFamilyName,
} from './fontSystem';

export interface UploadedFontRecord {
  id: string;
  familyName: string;
  fileName: string;
  format: 'woff2' | 'woff' | 'opentype' | 'truetype';
  byteLength: number;
  createdAt: number;
  data: ArrayBuffer;
}

export interface UploadedFontSummary {
  id: string;
  familyName: string;
  fileName: string;
  format: 'woff2' | 'woff' | 'opentype' | 'truetype';
  byteLength: number;
  createdAt: number;
}

const FONT_DB_NAME = 'lumiraw_custom_fonts_v1';
const FONT_STORE_NAME = 'fonts';
const registeredFontFamilies = new Set<string>();

function openFontDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(FONT_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FONT_STORE_NAME)) {
          db.createObjectStore(FONT_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function registerFontFaceRecord(record: UploadedFontRecord): Promise<boolean> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return false;
  const family = sanitizeFontFamilyName(record.familyName);
  if (!family) return false;
  try {
    const face = new FontFace(family, record.data.slice(0), {
      style: 'normal',
      weight: '100 900',
    });
    const loaded = await face.load();
    (document.fonts as any).add(loaded);
    registeredFontFamilies.add(family);
    return true;
  } catch {
    // Fallback without variable weight descriptor (older font files)
    try {
      const face = new FontFace(family, record.data.slice(0));
      const loaded = await face.load();
      (document.fonts as any).add(loaded);
      registeredFontFamilies.add(family);
      return true;
    } catch {
      return false;
    }
  }
}

export async function listUploadedFonts(): Promise<UploadedFontSummary[]> {
  const db = await openFontDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readonly');
      const req = tx.objectStore(FONT_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as UploadedFontRecord[];
        resolve(
          rows
            .map(({ data: _data, ...meta }) => meta)
            .sort((a, b) => b.createdAt - a.createdAt)
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function loadAndRegisterAllUploadedFonts(): Promise<UploadedFontSummary[]> {
  const db = await openFontDb();
  if (!db) return [];
  const rows: UploadedFontRecord[] = await new Promise((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readonly');
      const req = tx.objectStore(FONT_STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result || []) as UploadedFontRecord[]);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  const summaries: UploadedFontSummary[] = [];
  for (const row of rows) {
    if (!registeredFontFamilies.has(row.familyName)) {
      await registerFontFaceRecord(row);
    }
    const { data: _data, ...meta } = row;
    summaries.push(meta);
  }
  return summaries.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveAndLoadUploadedFontFile(
  file: File,
  customFamilyName?: string
): Promise<UploadedFontSummary> {
  if (!isSupportedFontFilename(file.name)) {
    throw new Error('Unsupported font format. Please choose a .ttf, .otf, .woff, or .woff2 file.');
  }
  const familyName =
    sanitizeFontFamilyName(customFamilyName || '') || deriveFontFamilyFromFilename(file.name);
  const data = await file.arrayBuffer();
  const record: UploadedFontRecord = {
    id: `font_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    familyName,
    fileName: file.name,
    format: detectFontFormatFromFilename(file.name),
    byteLength: data.byteLength,
    createdAt: Date.now(),
    data,
  };

  const ok = await registerFontFaceRecord(record);
  if (!ok) {
    throw new Error(`Could not load font "${file.name}". The file may be invalid or corrupted.`);
  }

  const db = await openFontDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
        tx.objectStore(FONT_STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const { data: _data, ...summary } = record;
  return summary;
}

export async function deleteUploadedFont(id: string): Promise<void> {
  const db = await openFontDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FONT_STORE_NAME, 'readwrite');
      tx.objectStore(FONT_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
