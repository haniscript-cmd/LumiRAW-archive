import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeDownloadFilename,
  inferMimeFromFilename,
  buildDownloadUrlPayload,
  shouldAttachPlainTextInClipboard,
  populateExternalDragData,
} from './externalExport';
import {
  generateCSharpLauncherSource,
  generateDirectZipCompilerBatchScript,
} from './exeBuilderGenerator';
import { setNativeBridgeHealth } from './folderOpener';
import { PhotoAsset } from '../types/studio';

function makePhoto(overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id: 'p1',
    displayFilename: 'DSC_0001.JPG',
    baseName: 'DSC_0001',
    format: 'JPG',
    thumbnailUrl: '',
    fullResUrl: '',
    categoryIds: [],
    rotation: 0,
    rating: 0,
    rejected: false,
    exif: { camera: 'Nikon', lens: '50mm', focalLength: '50mm', aperture: 'f/1.8', shutter: '1/200', iso: '100' },
    importedAt: 1000,
    ...overrides,
  } as PhotoAsset;
}

function makeMockDataTransfer() {
  const data = new Map<string, string>();
  const files: File[] = [];
  const dt = {
    setData(type: string, value: string) {
      data.set(type, value);
    },
    getData(type: string) {
      return data.get(type) ?? '';
    },
    items: {
      add(file: File) {
        files.push(file);
      },
    },
  };
  return { dt: dt as unknown as DataTransfer, data, files };
}

test('sanitizeDownloadFilename strips colons and Windows-invalid characters', () => {
  assert.equal(sanitizeDownloadFilename('DSC:0001/foo*bar?.JPG'), 'DSC_0001_foo_bar_.JPG');
  assert.equal(sanitizeDownloadFilename('   '), 'photo.jpg');
  assert.equal(sanitizeDownloadFilename('Portrait_01.NEF'), 'Portrait_01.NEF');
});

test('inferMimeFromFilename detects image types and preserves fallback for RAW', () => {
  assert.equal(inferMimeFromFilename('a.JPG'), 'image/jpeg');
  assert.equal(inferMimeFromFilename('b.jpeg'), 'image/jpeg');
  assert.equal(inferMimeFromFilename('c.png'), 'image/png');
  assert.equal(inferMimeFromFilename('d.webp'), 'image/webp');
  assert.equal(inferMimeFromFilename('e.NEF'), 'application/octet-stream');
  assert.equal(inferMimeFromFilename('f.ARW', 'image/x-sony-arw'), 'image/x-sony-arw');
});

test('buildDownloadUrlPayload validates URLs and sanitizes colons in filename', () => {
  assert.equal(
    buildDownloadUrlPayload('image/jpeg', 'IMG:01.jpg', 'http://127.0.0.1:5000/drag-file/t/IMG_01.jpg'),
    'image/jpeg:IMG_01.jpg:http://127.0.0.1:5000/drag-file/t/IMG_01.jpg'
  );
  assert.equal(
    buildDownloadUrlPayload('image/jpeg', 'IMG_01.jpg', 'blob:https://example.com/1234'),
    'image/jpeg:IMG_01.jpg:blob:https://example.com/1234'
  );
  assert.equal(buildDownloadUrlPayload('image/png', 'x.png', 'data:image/svg+xml;utf8,<svg/>'), null);
  assert.equal(buildDownloadUrlPayload('image/jpeg', 'x.jpg', 'file:///C:/x.jpg'), null);
  assert.equal(buildDownloadUrlPayload('image/jpeg', 'x.jpg', '/relative/x.jpg'), null);
  assert.equal(buildDownloadUrlPayload('image/jpeg', 'x.jpg', ''), null);
});

test('shouldAttachPlainTextInClipboard keeps text/plain off by default', () => {
  assert.equal(shouldAttachPlainTextInClipboard(false), false);
  assert.equal(shouldAttachPlainTextInClipboard(true), true);
});

test('populateExternalDragData attaches real File + DownloadURL and omits text/plain filename', () => {
  const realFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'DSC_1001.JPG', {
    type: 'image/jpeg',
  });
  const photo = makePhoto({ jpgFile: realFile, displayFilename: 'DSC_1001.JPG' });
  const { dt, data, files } = makeMockDataTransfer();

  const origWindow = (globalThis as any).window;
  (globalThis as any).window = { location: { search: '', origin: 'http://localhost:3000' } };
  try {
    populateExternalDragData(dt, [photo]);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, 'DSC_1001.JPG');
    assert.equal(data.has('text/plain'), false, 'must NOT set text/plain when real file is attached');
    assert.equal(data.has('text/uri-list'), false, 'must NOT set blob text/uri-list');
    assert.ok(data.get('DownloadURL')?.startsWith('image/jpeg:DSC_1001.JPG:blob:'));
  } finally {
    (globalThis as any).window = origWindow;
  }
});

test('populateExternalDragData converts fullBlob to File when jpgFile is absent', () => {
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
  const photo = makePhoto({ id: 'p_blob', fullBlob: blob, displayFilename: 'DSC_2002.NEF' });
  const { dt, data, files } = makeMockDataTransfer();

  const origWindow = (globalThis as any).window;
  (globalThis as any).window = { location: { search: '', origin: 'http://localhost:3000' } };
  try {
    populateExternalDragData(dt, [photo]);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, 'DSC_2002.jpg');
    assert.equal(data.has('text/plain'), false);
    assert.ok(data.get('DownloadURL')?.startsWith('image/jpeg:DSC_2002.jpg:blob:'));
  } finally {
    (globalThis as any).window = origWindow;
  }
});

test('populateExternalDragData falls back to text/plain only when no File or DownloadURL exists', () => {
  const photo = makePhoto({ id: 'p_empty', displayFilename: 'ORPHAN.NEF', fullResUrl: '', thumbnailUrl: '' });
  const { dt, data, files } = makeMockDataTransfer();

  const origWindow = (globalThis as any).window;
  (globalThis as any).window = { location: { search: '', origin: 'http://localhost:3000' } };
  try {
    populateExternalDragData(dt, [photo]);
    assert.equal(files.length, 0);
    assert.equal(data.has('DownloadURL'), false);
    assert.equal(data.get('text/plain'), 'ORPHAN.NEF');
  } finally {
    (globalThis as any).window = origWindow;
  }
});

test('populateExternalDragData falls back to blob DownloadURL when bridgePort is dead', () => {
  const realFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'DSC_9974 copy.jpg', {
    type: 'image/jpeg',
  });
  const photo = makePhoto({ id: 'p_dead', jpgFile: realFile, displayFilename: 'DSC_9974 copy.jpg' });
  const { dt, data, files } = makeMockDataTransfer();

  const origWindow = (globalThis as any).window;
  (globalThis as any).window = { location: { search: '?bridgePort=13609', origin: 'file://' } };
  setNativeBridgeHealth('13609', false);
  try {
    populateExternalDragData(dt, [photo]);
    assert.equal(files.length, 1);
    assert.equal(data.has('text/plain'), false);
    const dl = data.get('DownloadURL') || '';
    assert.ok(dl.startsWith('image/jpeg:DSC_9974 copy.jpg:blob:'), `expected blob fallback, got: ${dl}`);
  } finally {
    (globalThis as any).window = origWindow;
  }
});

test('populateExternalDragData emits encoded localhost DownloadURL when bridgePort is alive', () => {
  const realFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'DSC_9974 copy.jpg', {
    type: 'image/jpeg',
  });
  const photo = makePhoto({ id: 'p_alive', jpgFile: realFile, displayFilename: 'DSC_9974 copy.jpg' });
  const { dt, data, files } = makeMockDataTransfer();

  const origWindow = (globalThis as any).window;
  const origFetch = globalThis.fetch;
  (globalThis as any).window = { location: { search: '?bridgePort=13609', origin: 'file://' } };
  globalThis.fetch = async () => new Response('{"ok":true}', { status: 200 });
  setNativeBridgeHealth('13609', true);
  try {
    populateExternalDragData(dt, [photo]);
    assert.equal(files.length, 1);
    assert.equal(data.has('text/plain'), false);
    const dl = data.get('DownloadURL') || '';
    assert.ok(
      dl.startsWith('image/jpeg:DSC_9974 copy.jpg:http://127.0.0.1:13609/drag-file/'),
      `expected alive bridge URL, got: ${dl}`
    );
    assert.ok(dl.endsWith('/DSC_9974%20copy.jpg'));
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
  }
});

test('LumiRawLauncher.cs and batch compiler include native Windows clipboard, drag bridge, icon embedding, and keep-alive', () => {
  const cs = generateCSharpLauncherSource();
  const bat = generateDirectZipCompilerBatchScript();

  assert.ok(cs.includes('AssemblyVersion("3.4.0.0")'));
  assert.ok(cs.includes('/health'));
  assert.ok(cs.includes('/stage-file'));
  assert.ok(cs.includes('/drag-file/'));
  assert.ok(cs.includes('/copy-commit'));
  assert.ok(cs.includes('/prepare-drag'));
  assert.ok(cs.includes('StartNativeBridgeSync'));
  assert.ok(cs.includes('LastActivityTicks'));
  assert.ok(cs.includes('Access-Control-Allow-Private-Network'));
  assert.ok(cs.includes('ctx.Request.HttpMethod == "HEAD"'));
  assert.ok(cs.includes('SetFileDropList'));
  assert.ok(cs.includes('SetImage'));
  assert.ok(cs.includes('Clipboard.SetDataObject(dataObj, true)'));
  assert.ok(cs.includes('ApartmentState.STA'));
  assert.ok(cs.includes('Content-Disposition'));
  assert.ok(bat.includes('taskkill /f /im LumiRaw.exe'));
  assert.ok(bat.includes('/win32icon:"%~dp0LumiRaw.ico"'));
  assert.ok(bat.includes('/r:System.Drawing.dll'));
  assert.ok(bat.includes('/r:System.Windows.Forms.dll'));
});
