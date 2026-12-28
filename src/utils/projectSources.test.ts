import assert from 'node:assert/strict';
import test from 'node:test';
import { PhotoAsset } from '../types/studio';
import {
  createProjectSource,
  ensureProjectSources,
  filterPhotosByEnabledSources,
  mergeIncomingSourcePhotos,
  reconcileResyncedSourcePhotos,
  removeProjectSource,
  renameProjectSource,
  syncSourcePhotoCounts,
  toggleProjectSourceEnabled,
  findParentSourceForFolder,
  orderSourcesHierarchically,
} from './projectSources';

function makePhoto(overrides: Partial<PhotoAsset> & { id: string }): PhotoAsset {
  return {
    id: overrides.id,
    basename: overrides.basename || overrides.id,
    displayFilename: overrides.displayFilename || `${overrides.id}.NEF`,
    format: overrides.format || 'RAW',
    fileSize: overrides.fileSize ?? 24_000_000,
    lastModified: overrides.lastModified ?? 1_700_000_000_000,
    thumbnailUrl: '',
    categoryIds: overrides.categoryIds ?? [],
    rejected: overrides.rejected ?? false,
    rating: overrides.rating ?? 0,
    rotation: overrides.rotation ?? 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm f/1.2',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250s',
      iso: 100,
      dimensions: '8256x5504',
    },
    isSample: overrides.isSample,
    sourceId: overrides.sourceId,
    sourceLabel: overrides.sourceLabel,
  };
}

test('ensureProjectSources backfills a single default source for legacy projects', () => {
  const photos = [
    makePhoto({ id: 'p1', isSample: true }),
    makePhoto({ id: 'p2', isSample: true }),
  ];
  const res = ensureProjectSources('Milan_Editorial', null, photos);
  assert.equal(res.sources.length, 1);
  assert.equal(res.sources[0].name, 'Milan_Editorial');
  assert.equal(res.sources[0].kind, 'sample');
  assert.equal(res.sources[0].photoCount, 2);
  assert.equal(res.photos[0].sourceId, res.sources[0].id);
  assert.equal(res.photos[1].sourceLabel, 'Milan_Editorial');
});

test('mergeIncomingSourcePhotos appends across folders with collision-safe IDs', () => {
  const existing = [
    makePhoto({
      id: 'DSC_0001',
      displayFilename: 'DSC_0001.NEF',
      sourceId: 'src_cam_a',
      sourceLabel: 'Camera A',
    }),
  ];
  const incoming = [
    makePhoto({ id: 'DSC_0001', displayFilename: 'DSC_0001.NEF', fileSize: 25_000_000 }),
    makePhoto({ id: 'DSC_0002', displayFilename: 'DSC_0002.NEF', fileSize: 26_000_000 }),
  ];
  const res = mergeIncomingSourcePhotos(existing, incoming, 'src_cam_b', 'Camera B');
  assert.equal(res.skippedDuplicates, 0);
  assert.equal(res.addedAssets.length, 2);
  assert.equal(res.nextPhotos.length, 3);
  assert.equal(res.addedAssets[0].id, 'src_cam_b::DSC_0001');
  assert.equal(res.addedAssets[0].sourceId, 'src_cam_b');
  assert.equal(res.addedAssets[1].id, 'DSC_0002');
});

test('mergeIncomingSourcePhotos skips exact duplicate inside the same source', () => {
  const existing = [
    makePhoto({
      id: 'DSC_0001',
      displayFilename: 'DSC_0001.NEF',
      fileSize: 24_000_000,
      sourceId: 'src_a',
      sourceLabel: 'Card A',
    }),
  ];
  const incoming = [
    makePhoto({ id: 'DSC_0001', displayFilename: 'DSC_0001.NEF', fileSize: 24_000_000 }),
    makePhoto({ id: 'DSC_0003', displayFilename: 'DSC_0003.NEF', fileSize: 22_000_000 }),
  ];
  const res = mergeIncomingSourcePhotos(existing, incoming, 'src_a', 'Card A');
  assert.equal(res.skippedDuplicates, 1);
  assert.equal(res.addedAssets.length, 1);
  assert.equal(res.nextPhotos.length, 2);
});

test('renameProjectSource updates source name and photo sourceLabel', () => {
  const s1 = createProjectSource({ id: 'src_1', name: 'Old Folder', kind: 'folder', photoCount: 1 });
  const photos = [makePhoto({ id: 'p1', sourceId: 'src_1', sourceLabel: 'Old Folder' })];
  const { nextSources, nextPhotos } = renameProjectSource([s1], photos, 'src_1', 'Ceremony Cam A');
  assert.equal(nextSources[0].name, 'Ceremony Cam A');
  assert.equal(nextPhotos[0].sourceLabel, 'Ceremony Cam A');
});

test('toggleProjectSourceEnabled hides/shows photos without deleting them', () => {
  const s1 = createProjectSource({ id: 'src_1', name: 'Cam A', kind: 'folder', photoCount: 1 });
  const s2 = createProjectSource({ id: 'src_2', name: 'Cam B', kind: 'folder', photoCount: 1 });
  const photos = [
    makePhoto({ id: 'p1', sourceId: 'src_1', categoryIds: ['cat_fav'] }),
    makePhoto({ id: 'p2', sourceId: 'src_2' }),
  ];
  const toggled = toggleProjectSourceEnabled([s1, s2], 'src_1');
  const visible = filterPhotosByEnabledSources(photos, toggled);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].id, 'p2');
  assert.deepEqual(photos[0].categoryIds, ['cat_fav']);
});

test('removeProjectSource removes only that source and its photos', () => {
  const s1 = createProjectSource({ id: 'src_1', name: 'Cam A', kind: 'folder', photoCount: 2 });
  const s2 = createProjectSource({ id: 'src_2', name: 'Cam B', kind: 'folder', photoCount: 1 });
  const photos = [
    makePhoto({ id: 'p1', sourceId: 'src_1' }),
    makePhoto({ id: 'p2', sourceId: 'src_1' }),
    makePhoto({ id: 'p3', sourceId: 'src_2' }),
  ];
  const res = removeProjectSource([s1, s2], photos, 'src_1');
  assert.equal(res.removedCount, 2);
  assert.equal(res.nextSources.length, 1);
  assert.equal(res.nextSources[0].id, 'src_2');
  assert.equal(res.nextPhotos.length, 1);
  assert.equal(res.nextPhotos[0].id, 'p3');
});

test('reconcileResyncedSourcePhotos preserves tags, rotation, rating and adds new files', () => {
  const existing = [
    makePhoto({
      id: 'DSC_0001',
      displayFilename: 'DSC_0001.NEF',
      sourceId: 'src_1',
      sourceLabel: 'Reception',
      categoryIds: ['cat_hero'],
      rating: 5,
      rotation: 90,
      rejected: false,
    }),
  ];
  const fresh = [
    makePhoto({ id: 'DSC_0001', displayFilename: 'DSC_0001.NEF', categoryIds: [], rating: 0, rotation: 0 }),
    makePhoto({ id: 'DSC_0002', displayFilename: 'DSC_0002.NEF' }),
  ];
  const res = reconcileResyncedSourcePhotos(existing, fresh, 'src_1', 'Reception');
  assert.equal(res.preservedCount, 1);
  assert.equal(res.newlyAdded.length, 1);
  assert.equal(res.nextPhotos.length, 2);
  assert.deepEqual(res.nextPhotos[0].categoryIds, ['cat_hero']);
  assert.equal(res.nextPhotos[0].rating, 5);
  assert.equal(res.nextPhotos[0].rotation, 90);
  assert.equal(res.nextPhotos[1].sourceId, 'src_1');
});

test('syncSourcePhotoCounts keeps photo counts in sync after deletions', () => {
  const s1 = createProjectSource({ id: 'src_1', name: 'Cam A', kind: 'folder', photoCount: 5 });
  const photos = [
    makePhoto({ id: 'p1', sourceId: 'src_1' }),
    makePhoto({ id: 'p2', sourceId: 'src_1' }),
  ];
  const synced = syncSourcePhotoCounts([s1], photos);
  assert.equal(synced[0].photoCount, 2);
});

test('toggling a parent source cascades to child subfolders, while toggling a child is independent', () => {
  const parent = createProjectSource({ id: 'p', name: 'Wedding', kind: 'folder', photoCount: 1 });
  const childA = createProjectSource({ id: 'ca', name: 'Ceremony', kind: 'folder', parentSourceId: 'p', relativePath: 'Ceremony', photoCount: 1 });
  const childB = createProjectSource({ id: 'cb', name: 'Reception', kind: 'folder', parentSourceId: 'p', relativePath: 'Reception', photoCount: 1 });

  // Toggle child independently -> parent and sibling stay enabled
  const afterChildToggle = toggleProjectSourceEnabled([parent, childA, childB], 'ca');
  assert.equal(afterChildToggle.find((s) => s.id === 'p')?.enabled, true);
  assert.equal(afterChildToggle.find((s) => s.id === 'ca')?.enabled, false);
  assert.equal(afterChildToggle.find((s) => s.id === 'cb')?.enabled, true);

  // Toggle parent -> cascades false to all children
  const afterParentHide = toggleProjectSourceEnabled(afterChildToggle, 'p');
  assert.equal(afterParentHide.find((s) => s.id === 'p')?.enabled, false);
  assert.equal(afterParentHide.find((s) => s.id === 'ca')?.enabled, false);
  assert.equal(afterParentHide.find((s) => s.id === 'cb')?.enabled, false);

  // Toggle parent again -> cascades true to all children
  const afterParentShow = toggleProjectSourceEnabled(afterParentHide, 'p');
  assert.equal(afterParentShow.find((s) => s.id === 'p')?.enabled, true);
  assert.equal(afterParentShow.find((s) => s.id === 'ca')?.enabled, true);
  assert.equal(afterParentShow.find((s) => s.id === 'cb')?.enabled, true);
});

test('removing a parent source cascades to children, while removing a child removes only that child', () => {
  const parent = createProjectSource({ id: 'p', name: 'Shoot', kind: 'folder' });
  const childA = createProjectSource({ id: 'ca', name: 'Day 1', kind: 'folder', parentSourceId: 'p' });
  const childB = createProjectSource({ id: 'cb', name: 'Day 2', kind: 'folder', parentSourceId: 'p' });
  const photos = [
    makePhoto({ id: '1', sourceId: 'p' }),
    makePhoto({ id: '2', sourceId: 'ca' }),
    makePhoto({ id: '3', sourceId: 'cb' }),
  ];

  // Remove childA only
  const rChild = removeProjectSource([parent, childA, childB], photos, 'ca');
  assert.equal(rChild.nextSources.length, 2);
  assert.equal(rChild.nextPhotos.length, 2);

  // Remove parent cascades to remaining childB
  const rParent = removeProjectSource(rChild.nextSources, rChild.nextPhotos, 'p');
  assert.equal(rParent.nextSources.length, 0);
  assert.equal(rParent.nextPhotos.length, 0);
});

test('orderSourcesHierarchically groups children beneath their parent with depth', () => {
  const child = createProjectSource({ id: 'c', name: 'Sub', kind: 'folder', parentSourceId: 'p' });
  const root2 = createProjectSource({ id: 'r2', name: 'Other', kind: 'folder' });
  const parent = createProjectSource({ id: 'p', name: 'Root', kind: 'folder' });
  const ordered = orderSourcesHierarchically([child, root2, parent]);
  assert.deepEqual(
    ordered.map((x) => [x.source.id, x.depth]),
    [
      ['r2', 0],
      ['p', 0],
      ['c', 1],
    ]
  );
});

test('findParentSourceForFolder auto-attaches manually added subfolder by relative path', async () => {
  const parent = createProjectSource({ id: 'p', name: 'Milan_Shoot', kind: 'folder' });
  const match = await findParentSourceForFolder(
    [parent],
    'Portraits',
    null,
    'Milan_Shoot/Day1/Portraits'
  );
  assert.deepEqual(match, { parentSourceId: 'p', relativePath: 'Day1/Portraits' });
});

