import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovedPhotoPathUpdates,
  buildExportExecutionPlan,
  DEFAULT_EXPORT_ORGANIZE_CONFIG,
  isDestinationInsideProjectSources,
  resolveRenameStem,
} from './exportOrganizeEngine';
import type { Category, PhotoAsset, ProjectSource } from '../types/studio';

const cats: Category[] = [
  { id: 'c_sel', name: 'Selects', color: '#A3E635', createdAt: 1 },
  { id: 'c_vip', name: 'VIP', color: '#38BDF8', createdAt: 2 },
];

const sources: ProjectSource[] = [
  {
    id: 'src_1',
    name: 'Shoot',
    kind: 'folder',
    enabled: true,
    photoCount: 2,
    addedAt: 1,
    diskPath: 'D:\\Shoots\\Wedding',
    rootPath: 'D:\\Shoots\\Wedding',
  },
];

const photos: PhotoAsset[] = [
  {
    id: 'p1',
    basename: 'DSC_0001',
    displayFilename: 'DSC_0001.NEF',
    nefFilename: 'DSC_0001.NEF',
    format: 'RAW',
    filePath: 'D:\\Shoots\\Wedding\\Day1\\DSC_0001.NEF',
    relativePath: 'Day1/DSC_0001.NEF',
    sourceId: 'src_1',
    fileSize: 20_000_000,
    lastModified: Date.UTC(2026, 4, 15, 12, 0, 0),
    thumbnailUrl: '',
    categoryIds: ['c_sel', 'c_vip'],
    rejected: false,
    rating: 5,
    exif: {
      camera: 'Nikon Z8',
      lens: '50mm',
      focalLength: '50mm',
      aperture: 'f/2',
      shutterSpeed: '1/250',
      iso: 100,
      dimensions: '8256x5504',
    },
  },
  {
    id: 'p2',
    basename: 'DSC_0002',
    displayFilename: 'DSC_0002.JPG',
    jpgFilename: 'DSC_0002.JPG',
    format: 'JPG',
    filePath: 'D:\\Shoots\\Wedding\\Day1\\DSC_0002.JPG',
    relativePath: 'Day1/DSC_0002.JPG',
    sourceId: 'src_1',
    fileSize: 5_000_000,
    lastModified: Date.UTC(2026, 4, 16, 12, 0, 0),
    thumbnailUrl: '',
    categoryIds: [],
    rejected: false,
    rating: 0,
    exif: {
      camera: 'Nikon Z8',
      lens: '85mm',
      focalLength: '85mm',
      aperture: 'f/1.8',
      shutterSpeed: '1/400',
      iso: 200,
      dimensions: '6000x4000',
    },
  },
];

test('resolveRenameStem expands all clickable tokens cleanly', () => {
  const stem = resolveRenameStem(
    '{Category}_{Rating}_{Date}_{Camera}_{Original}_{Seq:001}',
    photos[0],
    'Selects',
    7,
    'DSC_0001'
  );
  assert.equal(stem, 'Selects_5star_2026-05-15_Nikon Z8_DSC_0001_007');
});

test('buildExportExecutionPlan supports multi-tag copy mode safely with Move action', () => {
  const plan = buildExportExecutionPlan(photos, cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    outputFormat: 'originals',
    fileAction: 'move',
    orgMode: 'rules',
    ruleLevels: ['tag', 'rating'],
    multiTagMode: 'each',
    untaggedFolderName: 'Needs Review',
    renameMode: 'pattern',
    renamePattern: '{Category}_{Seq:001}',
    sequenceStart: 1,
  });

  // p1 has 2 tags -> 1 move into Selects/5 Stars + 1 safe copy into VIP/5 Stars; p2 -> 1 move into Needs Review/Unrated
  assert.equal(plan.totalFiles, 3);
  const p1Ops = plan.operations.filter((o) => o.photo.id === 'p1');
  assert.equal(p1Ops[0].kind, 'move_original');
  assert.equal(p1Ops[0].relativeOutputPath, 'Selects/5 Stars/Selects_001.NEF');
  assert.equal(p1Ops[1].kind, 'copy_original'); // extra tag copy never moves original twice
  assert.equal(p1Ops[1].relativeOutputPath, 'VIP/5 Stars/VIP_002.NEF');

  const p2Ops = plan.operations.filter((o) => o.photo.id === 'p2');
  assert.equal(p2Ops[0].relativeOutputPath, 'Needs Review/Unrated/Needs Review_003.JPG');
});

test('buildExportExecutionPlan places JPEGs in /JPEG subfolder for RAW + JPEG mode', () => {
  const plan = buildExportExecutionPlan([photos[0]], cats, sources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    outputFormat: 'raw_plus_jpeg',
    jpegPlacement: 'subfolder',
    orgMode: 'rules',
    ruleLevels: ['tag'],
    renameMode: 'keep',
  });

  assert.equal(plan.originalOpsCount, 1);
  assert.equal(plan.convertOpsCount, 1);
  assert.equal(plan.operations[0].relativeOutputPath, 'Selects/DSC_0001.NEF');
  assert.equal(plan.operations[1].relativeOutputPath, 'Selects/JPEG/DSC_0001.jpg');
});

test('isDestinationInsideProjectSources and applyMovedPhotoPathUpdates work accurately', () => {
  const match = isDestinationInsideProjectSources('D:\\Shoots\\Wedding\\Exported', sources);
  assert.equal(match?.id, 'src_1');
  assert.equal(isDestinationInsideProjectSources('E:\\External\\Backup', sources), null);

  const updated = applyMovedPhotoPathUpdates(photos, [
    {
      photoId: 'p1',
      newFilePath: 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF',
      newNefPath: 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF',
      newRelativePath: 'Selects/DSC_0001.NEF',
    },
  ]);
  assert.equal(updated[0].filePath, 'D:\\Shoots\\Wedding\\Selects\\DSC_0001.NEF');
  assert.equal(updated[0].relativePath, 'Selects/DSC_0001.NEF');
  assert.equal(updated[1].filePath, 'D:\\Shoots\\Wedding\\Day1\\DSC_0002.JPG');
});

test('DEFAULT_EXPORT_ORGANIZE_CONFIG defaults sourceScope to all', () => {
  assert.equal(DEFAULT_EXPORT_ORGANIZE_CONFIG.sourceScope, 'all');
});

test('Mirror Project Folders mirrors nested virtual folder paths and falls back to real subfolder', async () => {
  const { resolveScopedPhotos } = await import('./exportOrganizeEngine');
  const vParent: ProjectSource = {
    id: 'v_parent',
    name: 'Client Selects',
    kind: 'virtual',
    enabled: true,
    photoCount: 0,
    addedAt: 2,
    relativePath: 'Client Selects',
  };
  const vChild: ProjectSource = {
    id: 'v_child',
    name: 'Hero Shots',
    kind: 'virtual',
    enabled: true,
    photoCount: 0,
    addedAt: 3,
    parentSourceId: 'v_parent',
    relativePath: 'Client Selects/Hero Shots',
  };
  const allSources = [...sources, vParent, vChild];
  const mixedPhotos: PhotoAsset[] = [
    { ...photos[0], virtualFolderIds: ['v_child'] },
    photos[1], // not in any virtual folder -> falls back to Day1
  ];

  // Scoping to parent virtual folder includes descendant virtual folder photos
  const scoped = resolveScopedPhotos('folder', mixedPhotos, new Set(), mixedPhotos, '', 'v_parent', allSources);
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].id, 'p1');

  // Mirror across All Project Photos mirrors nested virtual path for p1 and real Day1 for p2
  const plan = buildExportExecutionPlan(mixedPhotos, cats, allSources, {
    ...DEFAULT_EXPORT_ORGANIZE_CONFIG,
    sourceScope: 'all',
    orgMode: 'mirror',
    renameMode: 'keep',
  });
  const op1 = plan.operations.find((o) => o.photo.id === 'p1');
  const op2 = plan.operations.find((o) => o.photo.id === 'p2');
  assert.equal(op1?.relativeOutputPath, 'Client Selects/Hero Shots/DSC_0001.NEF');
  assert.equal(op2?.relativeOutputPath, 'Day1/DSC_0002.JPG');
});

