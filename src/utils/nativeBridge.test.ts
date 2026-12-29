import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLumiNative,
  isElectronEnvironment,
  resolvePhotoDiskPath,
  tryStartElectronNativeDrag,
} from './nativeBridge';
import {
  getCachedFullResTile,
  getFullResCacheSize,
  clearContactSheetFullResCache,
} from './contactSheetRenderer';
import { PhotoAsset } from '../types/studio';

test('nativeBridge returns null and false safely in non-Electron environments', () => {
  assert.equal(getLumiNative(), null);
  assert.equal(isElectronEnvironment(), false);
  assert.equal(tryStartElectronNativeDrag(['/tmp/a.jpg']), false);
});

test('nativeBridge detects window.lumiNative when isElectron === true', () => {
  const prevWindow = (globalThis as any).window;
  const dragged: string[][] = [];
  (globalThis as any).window = {
    lumiNative: {
      isElectron: true,
      platform: 'win32',
      drag: {
        startNativeDrag: (paths: string[]) => dragged.push(paths),
      },
    },
  };

  try {
    assert.equal(isElectronEnvironment(), true);
    assert.equal(tryStartElectronNativeDrag(['C:\\Photos\\a.jpg', '']), true);
    assert.deepEqual(dragged, [['C:\\Photos\\a.jpg']]);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});

test('contactSheetFullResCache starts empty and clears safely', () => {
  clearContactSheetFullResCache();
  assert.equal(getFullResCacheSize(), 0);
  const fakePhoto = {
    id: 'p_cache_test',
    displayFilename: 'DSC_0001.JPG',
    basename: 'DSC_0001',
  } as PhotoAsset;
  assert.equal(getCachedFullResTile(fakePhoto), null);
});

test('resolvePhotoDiskPath falls back to editedPath when primary paths are empty', () => {
  assert.equal(
    resolvePhotoDiskPath({ editedPath: 'C:\\Edits\\photo_edit.jpg' }, 'jpg'),
    'C:\\Edits\\photo_edit.jpg'
  );
  assert.equal(
    resolvePhotoDiskPath({ editedPath: 'C:\\Edits\\photo_edit.jpg' }, 'any'),
    'C:\\Edits\\photo_edit.jpg'
  );
  assert.equal(
    resolvePhotoDiskPath(
      { jpgPath: 'C:\\Photos\\p.jpg', editedPath: 'C:\\Edits\\p_edit.jpg' },
      'jpg'
    ),
    'C:\\Photos\\p.jpg'
  );
});
