import type { PhotoAsset } from '../types/studio';

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Converts Persian/Arabic-Indic numerals to standard ASCII digits so pasted
 * client lists like "۰۱۴۲، ۰۱۵۸" match "DSC_0142.NEF" and "DSC_0158.NEF".
 */
export function normalizeDigitsToAscii(raw: string): string {
  if (!raw) return '';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx >= 0) {
      out += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    if (aIdx >= 0) {
      out += String(aIdx);
      continue;
    }
    out += ch;
  }
  return out;
}

export interface ParsedSmartSearch {
  raw: string;
  /** True when the input contains multiple filename/frame tokens (OR matching) */
  isMultiToken: boolean;
  /** Extracted lowercase tokens for matching */
  tokens: string[];
}

const KNOWN_EXTENSIONS_RE = /\.(nef|nrw|cr2|cr3|crw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|raw|jpe?g|png|webp|heic|tiff?)$/i;
const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'these', 'those', 'from', 'please',
  'want', 'need', 'send', 'give', 'file', 'files', 'photo', 'photos', 'pic', 'pics',
  'image', 'images', 'select', 'selects', 'edit', 'edits', 'hi', 'hello', 'hey', 'thanks',
]);

/**
 * Determines whether a single cleaned token looks like a filename/frame identifier
 * (e.g. "0142", "IMG_0201", "DSC0754", "A1B2", "photo.nef") rather than conversational prose.
 */
function isLikelyFileOrFrameToken(token: string): boolean {
  if (!token) return false;
  // Pure digits with 3+ chars (frame numbers like 0142, 1234, 007)
  if (/^\d{3,}$/.test(token)) return true;
  // Known image/RAW filename with extension
  if (KNOWN_EXTENSIONS_RE.test(token)) return true;
  // Contains letters + digits + optional _/- (e.g. IMG_0201, DSC0754, _MG_1234)
  if (/^[a-z0-9_-]{3,}$/i.test(token) && /\d/.test(token) && /[a-z]/i.test(token)) {
    return true;
  }
  return false;
}

/**
 * Parses a search query into either a single-term query (preserving exact standard search)
 * or a smart multi-token OR list extracted from pasted client messages (newlines, commas,
 * Persian commas `،`, spaces, semicolons, mixed Persian/English text).
 */
export function parseSmartSearchQuery(rawQuery: string): ParsedSmartSearch {
  const trimmed = normalizeDigitsToAscii((rawQuery || '').trim());
  if (!trimmed) {
    return { raw: '', isMultiToken: false, tokens: [] };
  }

  // Split on whitespace, ASCII/Persian commas, semicolons, pipes, parens, brackets, quotes, colons, slashes
  const rawParts = trimmed
    .split(/[\s,،;؛|()[\]{}"'«»:/\\!?؟]+/)
    .map((t) => t.trim().replace(/^[.\-_]+|[.\-_]+$/g, ''))
    .filter(Boolean);

  // Single token query -> keep exact standard search semantics
  if (rawParts.length <= 1) {
    return {
      raw: trimmed.toLowerCase(),
      isMultiToken: false,
      tokens: [trimmed.toLowerCase()],
    };
  }

  // Multi-part input: extract filename tokens & 3+ digit frame numbers first
  const fileTokens: string[] = [];
  const seen = new Set<string>();
  const addToken = (tok: string) => {
    const low = tok.toLowerCase();
    if (!low || seen.has(low)) return;
    seen.add(low);
    fileTokens.push(low);
  };

  for (const part of rawParts) {
    if (isLikelyFileOrFrameToken(part)) {
      addToken(part);
      continue;
    }
    // Check for embedded 3+ digit sequences inside mixed tokens like "شماره0142" or "#0158"
    const cleanLead = part.replace(/^#+/, '');
    if (isLikelyFileOrFrameToken(cleanLead)) {
      addToken(cleanLead);
      continue;
    }
    const embeddedFrames = part.match(/\d{3,}/g);
    if (embeddedFrames) {
      for (const f of embeddedFrames) addToken(f);
    }
  }

  if (fileTokens.length >= 2) {
    return {
      raw: trimmed.toLowerCase(),
      isMultiToken: true,
      tokens: fileTokens,
    };
  }

  // If exactly 1 filename/frame token was extracted from a noisy pasted sentence (e.g. "سلام 0142 رو می‌خوام")
  if (fileTokens.length === 1) {
    return {
      raw: trimmed.toLowerCase(),
      isMultiToken: true,
      tokens: fileTokens,
    };
  }

  // Otherwise check if it's a clean comma/newline-separated list of short non-filler words
  const hasListDelimiter = /[\n,،;؛]/.test(trimmed);
  if (hasListDelimiter) {
    for (const part of rawParts) {
      if (part.length >= 2 && !ENGLISH_STOPWORDS.has(part.toLowerCase())) {
        addToken(part);
      }
    }
    if (fileTokens.length > 0) {
      return {
        raw: trimmed.toLowerCase(),
        isMultiToken: fileTokens.length > 1,
        tokens: fileTokens,
      };
    }
  }

  // Fall back to standard single-phrase search (e.g. "Nikon Z8" or "Sara Alavi")
  return {
    raw: trimmed.toLowerCase(),
    isMultiToken: false,
    tokens: [trimmed.toLowerCase()],
  };
}

/**
 * Matches a PhotoAsset against a parsed smart search query (filename, basename,
 * paired RAW/JPG filenames, and optionally raw extension).
 */
export function matchesPhotoSmartSearch(
  photo: Pick<PhotoAsset, 'displayFilename' | 'basename' | 'nefFilename' | 'jpgFilename' | 'rawExtension'>,
  parsed: ParsedSmartSearch
): boolean {
  if (parsed.tokens.length === 0) return true;

  const displayLow = (photo.displayFilename || '').toLowerCase();
  const baseLow = (photo.basename || '').toLowerCase();
  const nefLow = (photo.nefFilename || '').toLowerCase();
  const jpgLow = (photo.jpgFilename || '').toLowerCase();
  const extLow = (photo.rawExtension || '').toLowerCase();

  return parsed.tokens.some(
    (tok) =>
      displayLow.includes(tok) ||
      baseLow.includes(tok) ||
      (nefLow && nefLow.includes(tok)) ||
      (jpgLow && jpgLow.includes(tok)) ||
      (!parsed.isMultiToken && extLow && extLow.includes(tok))
  );
}

/**
 * Matches a folder name/relative path against a parsed smart search query.
 */
export function matchesFolderSmartSearch(
  folderName: string,
  relativePath: string | undefined,
  parsed: ParsedSmartSearch
): boolean {
  if (parsed.tokens.length === 0) return true;
  const nameLow = (folderName || '').toLowerCase();
  const relLow = (relativePath || '').toLowerCase();
  return parsed.tokens.some((tok) => nameLow.includes(tok) || (relLow && relLow.includes(tok)));
}
