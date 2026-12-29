import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readBinaryExifSummary } from './nefExtractor';
import {
  computeFileTypeCounts,
  computeMissingFolderTagNames,
  computeUnseenSubfolders,
  formatHoverExifReadout,
  getPhotoRawExtension,
  isPlaceholderCameraLabel,
  joinTargetFilePath,
  matchesFileTypeFilter,
  readJpegDimensionsFromBytes,
} from './releasePolish';
import { computeFolderRangeSelection, filterPhotosByFolderIds } from './projectSources';
import { shortenProjectPath, upsertRecentProject } from './projectFile';
import type { Category, PhotoAsset, ProjectSource } from '../types/studio';

function makePhoto(overrides: Partial<PhotoAsset> & { id: string; displayFilename: string }): PhotoAsset {
  return {
    basename: overrides.displayFilename.replace(/\.[^.]+$/, ''),
    format: 'JPG',
    fileSize: 1000,
    lastModified: 1,
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: '',
      lens: '',
      focalLength: '—',
      aperture: '—',
      shutterSpeed: '—',
      iso: 0,
      dimensions: '',
    },
    ...overrides,
  };
}

function buildSyntheticJpegWithExif(options: {
  includeXmpBeforeExif?: boolean;
  make?: string;
  model?: string;
  lens?: string;
  dateTaken?: string;
  iso?: number;
  width?: number;
  height?: number;
}): Uint8Array {
  const le = true;
  const make = options.make ?? 'Nikon';
  const model = options.model ?? 'Z 6II';
  const lens = options.lens ?? 'NIKKOR Z 24-70mm f/4 S';
  const dateTaken = options.dateTaken ?? '2026:12:20 14:35:00';
  const iso = options.iso ?? 400;

  // Build TIFF payload with IFD0 (Make, Model, ExifIFD) + ExifIFD (ExposureTime, FNumber, ISO, DateTimeOriginal, FocalLength, LensModel)
  const buf = new Uint8Array(1024);
  const view = new DataView(buf.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i);
    buf[off + s.length] = 0;
  };

  // TIFF Header at offset 0
  buf[0] = 0x49; buf[1] = 0x49; // II
  view.setUint16(2, 42, le);
  view.setUint32(4, 8, le); // IFD0 at 8

  // IFD0: 3 entries (Make, Model, ExifIFD)
  const ifd0Off = 8;
  view.setUint16(ifd0Off, 3, le);
  const ifd0DataOff = ifd0Off + 2 + 3 * 12 + 4; // 50
  const exifIfdOff = 160;
  const exifDataOff = exifIfdOff + 2 + 6 * 12 + 4; // 238

  let cursor = ifd0DataOff;
  // Make (0x010F)
  view.setUint16(ifd0Off + 2, 0x010f, le);
  view.setUint16(ifd0Off + 4, 2, le);
  view.setUint32(ifd0Off + 6, make.length + 1, le);
  view.setUint32(ifd0Off + 10, cursor, le);
  writeStr(cursor, make);
  cursor += make.length + 1;

  // Model (0x0110)
  view.setUint16(ifd0Off + 14, 0x0110, le);
  view.setUint16(ifd0Off + 16, 2, le);
  view.setUint32(ifd0Off + 18, model.length + 1, le);
  view.setUint32(ifd0Off + 22, cursor, le);
  writeStr(cursor, model);
  cursor += model.length + 1;

  // ExifIFD pointer (0x8769)
  view.setUint16(ifd0Off + 26, 0x8769, le);
  view.setUint16(ifd0Off + 28, 4, le);
  view.setUint32(ifd0Off + 30, 1, le);
  view.setUint32(ifd0Off + 34, exifIfdOff, le);

  // ExifIFD: 6 entries
  view.setUint16(exifIfdOff, 6, le);
  let eCursor = exifDataOff;

  // ExposureTime (0x829A) = 1/250
  const e0 = exifIfdOff + 2;
  view.setUint16(e0, 0x829a, le);
  view.setUint16(e0 + 2, 5, le);
  view.setUint32(e0 + 4, 1, le);
  view.setUint32(e0 + 8, eCursor, le);
  view.setUint32(eCursor, 1, le);
  view.setUint32(eCursor + 4, 250, le);
  eCursor += 8;

  // FNumber (0x829D) = 2.8 (28/10)
  const e1 = e0 + 12;
  view.setUint16(e1, 0x829d, le);
  view.setUint16(e1 + 2, 5, le);
  view.setUint32(e1 + 4, 1, le);
  view.setUint32(e1 + 8, eCursor, le);
  view.setUint32(eCursor, 28, le);
  view.setUint32(eCursor + 4, 10, le);
  eCursor += 8;

  // ISOSpeedRatings (0x8827) SHORT
  const e2 = e1 + 12;
  view.setUint16(e2, 0x8827, le);
  view.setUint16(e2 + 2, 3, le);
  view.setUint32(e2 + 4, 1, le);
  view.setUint16(e2 + 8, iso, le);

  // DateTimeOriginal (0x9003)
  const e3 = e2 + 12;
  view.setUint16(e3, 0x9003, le);
  view.setUint16(e3 + 2, 2, le);
  view.setUint32(e3 + 4, dateTaken.length + 1, le);
  view.setUint32(e3 + 8, eCursor, le);
  writeStr(eCursor, dateTaken);
  eCursor += dateTaken.length + 1;

  // FocalLength (0x920A) = 50mm (500/10)
  const e4 = e3 + 12;
  view.setUint16(e4, 0x920a, le);
  view.setUint16(e4 + 2, 5, le);
  view.setUint32(e4 + 4, 1, le);
  view.setUint32(e4 + 8, eCursor, le);
  view.setUint32(eCursor, 500, le);
  view.setUint32(eCursor + 4, 10, le);
  eCursor += 8;

  // LensModel (0xA434)
  const e5 = e4 + 12;
  view.setUint16(e5, 0xa434, le);
  view.setUint16(e5 + 2, 2, le);
  view.setUint32(e5 + 4, lens.length + 1, le);
  view.setUint32(e5 + 8, eCursor, le);
  writeStr(eCursor, lens);
  eCursor += lens.length + 1;

  const tiff = buf.subarray(0, eCursor);

  const chunks: number[] = [0xff, 0xd8];
  if (options.includeXmpBeforeExif) {
    const xmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>');
    const segLen = xmp.length + 2;
    chunks.push(0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff, ...xmp);
  }
  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  const exifSegLen = exifHeader.length + tiff.length + 2;
  chunks.push(
    0xff,
    0xe1,
    (exifSegLen >> 8) & 0xff,
    exifSegLen & 0xff,
    ...exifHeader,
    ...tiff
  );
  if (options.width && options.height) {
    const h = options.height;
    const w = options.width;
    chunks.push(
      0xff, 0xc0, 0x00, 0x11, 0x08,
      (h >> 8) & 0xff, h & 0xff,
      (w >> 8) & 0xff, w & 0xff,
      0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01
    );
  }
  chunks.push(0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9);
  return new Uint8Array(chunks);
}

describe('releasePolish helpers', () => {
  it('parses JPEG APP1 Exif tags accurately even after an XMP APP1 segment', () => {
    const jpeg = buildSyntheticJpegWithExif({
      includeXmpBeforeExif: true,
      make: 'Canon',
      model: 'EOS R5',
      lens: 'RF 28-70mm F2 L',
      iso: 800,
      dateTaken: '2026:12:25 09:10:11',
      width: 8192,
      height: 5464,
    });
    const exif = readBinaryExifSummary(jpeg);
    assert.equal(exif.camera, 'Canon EOS R5');
    assert.equal(exif.lens, 'RF 28-70mm F2 L');
    assert.equal(exif.focalLength, '50mm');
    assert.equal(exif.aperture, 'f/2.8');
    assert.equal(exif.shutterSpeed, '1/250s');
    assert.equal(exif.iso, 800);
    assert.equal(exif.dateTaken, '2026:12:25 09:10:11');

    const dims = readJpegDimensionsFromBytes(jpeg);
    assert.deepEqual(dims, { width: 8192, height: 5464 });
  });

  it('computes FileType counts and filters dynamic RAW extensions', () => {
    const photos = [
      makePhoto({ id: '1', displayFilename: 'a.jpg', format: 'JPG' }),
      makePhoto({ id: '2', displayFilename: 'b.NEF', format: 'RAW', rawExtension: 'NEF' }),
      makePhoto({ id: '3', displayFilename: 'c.NEF', format: 'RAW+JPG', rawExtension: 'NEF', jpgFilename: 'c.JPG' }),
      makePhoto({ id: '4', displayFilename: 'd.CR3', format: 'RAW', rawExtension: 'CR3' }),
      makePhoto({ id: '5', displayFilename: 'e.ARW', format: 'RAW', rawExtension: 'ARW' }),
    ];
    const counts = computeFileTypeCounts(photos);
    assert.equal(counts.all, 5);
    assert.equal(counts.jpeg, 2);
    assert.equal(counts.rawTotal, 4);
    assert.deepEqual(counts.rawByExt, [
      { ext: 'NEF', count: 2 },
      { ext: 'ARW', count: 1 },
      { ext: 'CR3', count: 1 },
    ]);
    assert.equal(getPhotoRawExtension(photos[0]), null);
    assert.equal(getPhotoRawExtension(photos[3]), 'CR3');
    assert.equal(matchesFileTypeFilter(photos[0], { kind: 'jpeg' }), true);
    assert.equal(matchesFileTypeFilter(photos[1], { kind: 'jpeg' }), false);
    assert.equal(matchesFileTypeFilter(photos[2], { kind: 'jpeg' }), true);
    assert.equal(matchesFileTypeFilter(photos[1], { kind: 'raw', ext: 'NEF' }), true);
    assert.equal(matchesFileTypeFilter(photos[3], { kind: 'raw', ext: 'NEF' }), false);
    assert.equal(matchesFileTypeFilter(photos[3], { kind: 'raw' }), true);
  });

  it('formats live hover EXIF readout cleanly and omits placeholder JPEG camera', () => {
    assert.equal(isPlaceholderCameraLabel('JPEG'), true);
    assert.equal(isPlaceholderCameraLabel('Nikon Z 6II'), false);

    const rich = makePhoto({
      id: 'p1',
      displayFilename: 'DSC_0001.JPG',
      exif: {
        camera: 'Nikon Z 6II',
        lens: '50mm f/1.8',
        focalLength: '50mm',
        aperture: 'f/2.0',
        shutterSpeed: '1/500s',
        iso: 400,
        dimensions: '6048 × 4024',
      },
    });
    assert.equal(
      formatHoverExifReadout(rich),
      'DSC_0001.JPG · Nikon Z 6II · 50mm · f/2.0 · 1/500s · ISO 400 · 6048 × 4024'
    );

    const bare = makePhoto({
      id: 'p2',
      displayFilename: 'RAW_0002.JPG',
      exif: {
        camera: 'JPEG',
        lens: '',
        focalLength: '—',
        aperture: '—',
        shutterSpeed: '—',
        iso: 0,
        dimensions: '',
      },
    });
    assert.equal(formatHoverExifReadout(bare), 'RAW_0002.JPG');
  });

  it('deduplicates Tag from Folders names and filters rejected subfolders on resync', () => {
    const sources: ProjectSource[] = [
      { id: 's1', name: 'Ceremony', kind: 'folder', enabled: true, photoCount: 5, addedAt: 1, relativePath: 'Ceremony' },
      { id: 's2', name: 'Portraits', kind: 'folder', enabled: true, photoCount: 3, addedAt: 1, relativePath: 'Portraits' },
      { id: 's3', name: 'portraits', kind: 'folder', enabled: true, photoCount: 2, addedAt: 1, relativePath: 'Day2/portraits' },
      { id: 's4', name: 'Imported Batch', kind: 'files', enabled: true, photoCount: 2, addedAt: 1 },
    ];
    const existingCats: Category[] = [
      { id: 'c1', name: 'ceremony', color: '#fff', createdAt: 1 },
    ];
    assert.deepEqual(computeMissingFolderTagNames(sources, existingCats), ['Portraits']);

    const unseen = computeUnseenSubfolders(
      ['Ceremony', 'Reception', 'Afterparty', 'Day2/Skipped'],
      sources,
      ['Day2/Skipped']
    );
    assert.deepEqual(unseen, ['Reception', 'Afterparty']);
  });

  it('joins Windows and POSIX target file paths accurately', () => {
    assert.equal(joinTargetFilePath('D:\\Photos\\Wedding\\', 'IMG_001.JPG'), 'D:\\Photos\\Wedding\\IMG_001.JPG');
    assert.equal(joinTargetFilePath('/photos/wedding/', 'IMG_001.JPG'), '/photos/wedding/IMG_001.JPG');
  });

  it('computes multi-folder Shift range selection forward, backward, and with missing anchor', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    assert.deepEqual(computeFolderRangeSelection(order, 'b', 'd'), ['b', 'c', 'd']);
    assert.deepEqual(computeFolderRangeSelection(order, 'd', 'b'), ['b', 'c', 'd']);
    assert.deepEqual(computeFolderRangeSelection(order, 'missing', 'c'), ['c']);
    assert.deepEqual(computeFolderRangeSelection(order, null, 'e'), ['e']);
  });

  it('filters photos by multiple selected folder IDs and includeSubfolders flag', () => {
    const sources: ProjectSource[] = [
      { id: 'root1', name: 'Day 1', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1 },
      { id: 'sub1', name: 'Ceremony', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1, parentSourceId: 'root1' },
      { id: 'root2', name: 'Day 2', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1 },
      { id: 'root3', name: 'Day 3', kind: 'folder', enabled: true, photoCount: 1, addedAt: 1 },
    ];
    const photos = [
      makePhoto({ id: 'p1', displayFilename: '1.JPG', sourceId: 'root1' }),
      makePhoto({ id: 'p2', displayFilename: '2.JPG', sourceId: 'sub1' }),
      makePhoto({ id: 'p3', displayFilename: '3.JPG', sourceId: 'root2' }),
      makePhoto({ id: 'p4', displayFilename: '4.JPG', sourceId: 'root3' }),
    ];

    assert.equal(filterPhotosByFolderIds(photos, sources, [], true).length, 4);
    assert.deepEqual(
      filterPhotosByFolderIds(photos, sources, ['root1', 'root2'], false).map((p) => p.id),
      ['p1', 'p3']
    );
    assert.deepEqual(
      filterPhotosByFolderIds(photos, sources, ['root1', 'root2'], true).map((p) => p.id),
      ['p1', 'p2', 'p3']
    );
  });

  it('deduplicates recent projects by normalized path and shortens paths cleanly', () => {
    const initial = [
      { id: 'p1', name: 'Wedding', filePath: 'D:\\Projects\\Wedding.lumiraw', lastOpenedAt: 100 },
      { id: 'p2', name: 'Studio', filePath: 'D:\\Projects\\Studio.lumiraw', lastOpenedAt: 200 },
    ];
    const updated = upsertRecentProject(initial, {
      id: 'p1-reopened',
      name: 'Wedding Final',
      filePath: 'd:/projects/wedding.lumiraw',
      lastOpenedAt: 300,
    });
    assert.equal(updated.length, 2);
    assert.equal(updated[0].name, 'Wedding Final');
    assert.equal(updated[1].name, 'Studio');

    assert.equal(shortenProjectPath('D:\\Work\\2026\\Wedding.lumiraw'), '…\\2026\\Wedding.lumiraw');
    assert.equal(shortenProjectPath('/home/user/projects/Shoot.lumiraw'), '…/projects/Shoot.lumiraw');
    assert.equal(shortenProjectPath('Shoot.lumiraw'), 'Shoot.lumiraw');
  });
});
