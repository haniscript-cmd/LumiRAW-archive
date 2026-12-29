export const DEV_PASSCODE_SALT = 'lumiraw-dev-salt:';
export const DEV_PASSCODE_HASH_HEX =
  '6b1ccb66dd739504c1d03c425cb276fb820aca70dfd33551dc71291e1a09d91b';

export const RAW_DEEP_ZOOM_DEBOUNCE_MS = 500;

function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Computes hex-encoded SHA-256 of `${DEV_PASSCODE_SALT}${input}` using Web Crypto.
 * Never embeds or logs plaintext passcodes.
 */
export async function computeSaltedSha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto API is unavailable.');
  }
  const encoded = new TextEncoder().encode(`${DEV_PASSCODE_SALT}${input}`);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(digest);
}

/**
 * Verifies a candidate developer passcode against the stored salted SHA-256 hash.
 */
export async function verifyDeveloperPasscode(input: string): Promise<boolean> {
  if (!input || typeof input !== 'string') return false;
  const candidateHex = await computeSaltedSha256Hex(input);
  return constantTimeEqualHex(candidateHex, DEV_PASSCODE_HASH_HEX);
}

export interface DevToolsState {
  showPreviewSourceBadge: boolean;
  forceTrueRaw: boolean;
  showPerfHud: boolean;
}

export const DEFAULT_DEV_TOOLS_STATE: DevToolsState = {
  showPreviewSourceBadge: false,
  forceTrueRaw: false,
  showPerfHud: false,
};

export function isTrueRawSource(source?: string): boolean {
  return source === 'libraw-wasm' || source === 'native-libraw';
}

export function formatPreviewSourceLabel(source?: string): string {
  switch (source) {
    case 'libraw-wasm':
    case 'native-libraw':
      return 'True RAW 1:1';
    case 'embedded-largest':
    case 'embedded-full':
      return 'Embedded JPEG';
    case 'original-file':
      return 'Original File';
    case 'paired-jpeg':
      return 'Paired JPEG';
    case 'lumi-media':
      return 'Original Media';
    case 'direct-image':
      return 'Direct Image';
    default:
      return 'Preview';
  }
}

export function shouldTriggerRawDeepZoomUpgrade(params: {
  isRaw: boolean;
  zoom: number;
  fitMode: 'fit' | 'fill' | 'actual';
  alreadyTrueRaw: boolean;
  forceTrueRaw: boolean;
}): boolean {
  if (!params.isRaw || params.alreadyTrueRaw) return false;
  if (params.forceTrueRaw) return true;
  return params.zoom > 1.005 || params.fitMode === 'actual';
}

export function formatHeapMb(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return 'N/A';
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
