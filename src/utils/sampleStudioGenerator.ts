import { Category, PhotoAsset } from '../types/studio';
import { buildSyntheticNefBuffer } from './nefExtractor';

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'cat_ali', name: 'Ali', color: '#a6e231', createdAt: 1700000001000 },
  { id: 'cat_sara', name: 'Sara', color: '#3B82F6', createdAt: 1700000002000 },
  { id: 'cat_group', name: 'Group', color: '#10B981', createdAt: 1700000003000 },
  { id: 'cat_editorial', name: 'Editorial Selects', color: '#EC4899', createdAt: 1700000004000 },
  { id: 'cat_broll', name: 'Venue & Architecture', color: '#8B5CF6', createdAt: 1700000005000 },
  { id: 'cat_vip', name: 'Family & VIP', color: '#06B6D4', createdAt: 1700000006000 },
];

interface SceneArchetype {
  title: string;
  subjectType: 'portrait_male' | 'portrait_female' | 'group_trio' | 'architecture' | 'closeup';
  bgStart: string;
  bgEnd: string;
  keyLight: string;
  rimLight: string;
  lens: string;
  focalLength: string;
  aperture: string;
  shutterSpeed: string;
  iso: number;
  defaultCats: string[];
}

const SCENE_ARCHETYPES: SceneArchetype[] = [
  {
    title: 'Ali — Studio Key Light Portrait',
    subjectType: 'portrait_male',
    bgStart: '#18181B',
    bgEnd: '#09090B',
    keyLight: '#F59E0B',
    rimLight: '#38BDF8',
    lens: 'NIKKOR Z 85mm f/1.2 S',
    focalLength: '85mm',
    aperture: 'f/1.4',
    shutterSpeed: '1/640s',
    iso: 160,
    defaultCats: ['cat_ali', 'cat_editorial'],
  },
  {
    title: 'Sara — Window Rim Editorial',
    subjectType: 'portrait_female',
    bgStart: '#1E1B2E',
    bgEnd: '#0F101A',
    keyLight: '#F472B6',
    rimLight: '#FBBF24',
    lens: 'NIKKOR Z 50mm f/1.2 S',
    focalLength: '50mm',
    aperture: 'f/1.2',
    shutterSpeed: '1/1000s',
    iso: 100,
    defaultCats: ['cat_sara', 'cat_editorial'],
  },
  {
    title: 'Ali & Sara — Loft Group Frame',
    subjectType: 'group_trio',
    bgStart: '#111E24',
    bgEnd: '#090D12',
    keyLight: '#34D399',
    rimLight: '#F59E0B',
    lens: 'NIKKOR Z 35mm f/1.8 S',
    focalLength: '35mm',
    aperture: 'f/2.8',
    shutterSpeed: '1/400s',
    iso: 400,
    defaultCats: ['cat_ali', 'cat_sara', 'cat_group'],
  },
  {
    title: 'Brutalist Gallery Shadow Study',
    subjectType: 'architecture',
    bgStart: '#1F1B18',
    bgEnd: '#0C0A09',
    keyLight: '#FBBF24',
    rimLight: '#A8A29E',
    lens: 'NIKKOR Z 24-70mm f/2.8 S',
    focalLength: '24mm',
    aperture: 'f/5.6',
    shutterSpeed: '1/250s',
    iso: 200,
    defaultCats: ['cat_broll'],
  },
  {
    title: 'Ali — Candid Profile Sequence',
    subjectType: 'portrait_male',
    bgStart: '#131C2E',
    bgEnd: '#090D16',
    keyLight: '#60A5FA',
    rimLight: '#F59E0B',
    lens: 'NIKKOR Z 70-200mm f/2.8 VR S',
    focalLength: '135mm',
    aperture: 'f/2.8',
    shutterSpeed: '1/800s',
    iso: 320,
    defaultCats: ['cat_ali'],
  },
  {
    title: 'Sara — Golden Hour Close-Up',
    subjectType: 'portrait_female',
    bgStart: '#27191C',
    bgEnd: '#110B0D',
    keyLight: '#FB923C',
    rimLight: '#F43F5E',
    lens: 'NIKKOR Z 85mm f/1.2 S',
    focalLength: '85mm',
    aperture: 'f/1.8',
    shutterSpeed: '1/1250s',
    iso: 125,
    defaultCats: ['cat_sara'],
  },
  {
    title: 'VIP Reception — Ensemble Candid',
    subjectType: 'group_trio',
    bgStart: '#172026',
    bgEnd: '#0A0E12',
    keyLight: '#22D3EE',
    rimLight: '#A78BFA',
    lens: 'NIKKOR Z 24-70mm f/2.8 S',
    focalLength: '35mm',
    aperture: 'f/4.0',
    shutterSpeed: '1/320s',
    iso: 800,
    defaultCats: ['cat_group', 'cat_vip'],
  },
  {
    title: 'Macro Watch & Texture Detail',
    subjectType: 'closeup',
    bgStart: '#18181B',
    bgEnd: '#09090B',
    keyLight: '#EAB308',
    rimLight: '#71717A',
    lens: 'NIKKOR Z MC 105mm f/2.8 VR S',
    focalLength: '105mm',
    aperture: 'f/4.5',
    shutterSpeed: '1/200s',
    iso: 250,
    defaultCats: [],
  },
];

const cachedPreviewUrls = new Map<number, string>();

/**
 * Renders a detailed photographic frame with studio lighting, bokeh circles, architectural/portrait silhouettes,
 * fine focus calibration grid (for testing 100%-800% Loupe zoom), and frame number.
 */
export function renderStudioFrameDataUrl(
  seedIndex: number,
  frameNumber: number,
  width = 1200,
  height = 800
): string {
  const cacheKey = (seedIndex % 24) * 10000 + width;
  if (cachedPreviewUrls.has(cacheKey)) {
    return cachedPreviewUrls.get(cacheKey)!;
  }

  if (typeof document === 'undefined') {
    return '';
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const archetype = SCENE_ARCHETYPES[seedIndex % SCENE_ARCHETYPES.length];

  // 1. Studio Backdrop Gradient
  const bgGrad = ctx.createRadialGradient(
    width * 0.45,
    height * 0.38,
    width * 0.05,
    width * 0.5,
    height * 0.5,
    width * 0.85
  );
  bgGrad.addColorStop(0, archetype.bgStart);
  bgGrad.addColorStop(1, archetype.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Soft Studio Key & Rim Lighting Glows
  ctx.save();
  const keyGlow = ctx.createRadialGradient(
    width * 0.32,
    height * 0.28,
    10,
    width * 0.32,
    height * 0.28,
    width * 0.55
  );
  keyGlow.addColorStop(0, `${archetype.keyLight}44`);
  keyGlow.addColorStop(1, 'transparent');
  ctx.fillStyle = keyGlow;
  ctx.fillRect(0, 0, width, height);

  const rimGlow = ctx.createRadialGradient(
    width * 0.76,
    height * 0.65,
    10,
    width * 0.76,
    height * 0.65,
    width * 0.48
  );
  rimGlow.addColorStop(0, `${archetype.rimLight}38`);
  rimGlow.addColorStop(1, 'transparent');
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // 3. Optical Bokeh Circles in Background
  ctx.save();
  for (let b = 0; b < 9; b++) {
    const bx = ((seedIndex * 137 + b * 193) % 880) * (width / 1000) + width * 0.06;
    const by = ((seedIndex * 89 + b * 151) % 640) * (height / 800) + height * 0.08;
    const br = (22 + ((b * 19 + seedIndex * 7) % 58)) * (width / 1200);
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fillStyle = b % 2 === 0 ? `${archetype.keyLight}12` : `${archetype.rimLight}10`;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = `${archetype.keyLight}20`;
    ctx.stroke();
  }
  ctx.restore();

  // 4. Window Shadow Slats / Architectural Light Geometry
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.transform(1, 0, -0.28, 1, width * 0.18, 0);
  for (let s = 0; s < 5; s++) {
    ctx.fillRect(s * (width * 0.14), 0, width * 0.055, height);
  }
  ctx.restore();

  // 5. Render Subject Silhouette / Editorial Figure with Fine Optical Detail
  ctx.save();
  const centerX = width * (0.46 + ((seedIndex % 3) - 1) * 0.04);
  const baseY = height * 0.92;

  if (archetype.subjectType === 'portrait_male' || archetype.subjectType === 'portrait_female') {
    const isFemale = archetype.subjectType === 'portrait_female';
    // Shoulders & Tailored Coat
    ctx.beginPath();
    ctx.moveTo(centerX - width * 0.22, baseY);
    ctx.quadraticCurveTo(
      centerX - width * 0.2,
      height * 0.56,
      centerX - width * 0.06,
      height * 0.52
    );
    ctx.lineTo(centerX + width * 0.06, height * 0.52);
    ctx.quadraticCurveTo(
      centerX + width * 0.2,
      height * 0.56,
      centerX + width * 0.22,
      baseY
    );
    ctx.closePath();
    const coatGrad = ctx.createLinearGradient(
      centerX - width * 0.2,
      height * 0.5,
      centerX + width * 0.2,
      baseY
    );
    coatGrad.addColorStop(0, isFemale ? '#E2E8F0' : '#27272A');
    coatGrad.addColorStop(1, isFemale ? '#94A3B8' : '#09090B');
    ctx.fillStyle = coatGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = `${archetype.keyLight}88`;
    ctx.stroke();

    // Lapel lines
    ctx.beginPath();
    ctx.moveTo(centerX - width * 0.055, height * 0.52);
    ctx.lineTo(centerX, height * 0.76);
    ctx.lineTo(centerX + width * 0.055, height * 0.52);
    ctx.strokeStyle = isFemale ? '#475569' : '#52525B';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Neck & Head
    ctx.fillStyle = '#D6A88A';
    ctx.fillRect(centerX - width * 0.028, height * 0.43, width * 0.056, height * 0.11);

    ctx.beginPath();
    ctx.ellipse(
      centerX,
      height * 0.34,
      width * (isFemale ? 0.072 : 0.078),
      height * 0.135,
      0,
      0,
      Math.PI * 2
    );
    const skinGrad = ctx.createLinearGradient(
      centerX - width * 0.08,
      height * 0.24,
      centerX + width * 0.08,
      height * 0.44
    );
    skinGrad.addColorStop(0, '#F3C6A8');
    skinGrad.addColorStop(0.65, '#C88D6C');
    skinGrad.addColorStop(1, '#7C4D36');
    ctx.fillStyle = skinGrad;
    ctx.fill();

    // Rim light on cheek
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = archetype.keyLight;
    ctx.stroke();

    // Eyes with high-resolution catchlights (for 800% zoom focus checking!)
    const eyeY = height * 0.325;
    [-1, 1].forEach((dir) => {
      const eyeX = centerX + dir * width * 0.028;
      ctx.beginPath();
      ctx.ellipse(eyeX, eyeY, width * 0.012, height * 0.009, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(eyeX, eyeY, width * 0.0055, 0, Math.PI * 2);
      ctx.fillStyle = '#1E293B';
      ctx.fill();

      // Catchlight pinpoint
      ctx.beginPath();
      ctx.arc(eyeX - width * 0.002, eyeY - height * 0.002, width * 0.002, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    });

    // Nikon AF-C Eye-Detection Focus Box Overlay (subtle studio detail)
    ctx.strokeStyle = '#10B981AA';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      centerX - width * 0.044,
      eyeY - height * 0.018,
      width * 0.032,
      height * 0.036
    );
  } else if (archetype.subjectType === 'group_trio') {
    // 3 Figures in a group portrait
    const offsets = [-0.2, 0, 0.2];
    const heights = [0.36, 0.32, 0.35];
    const tones = ['#3B82F6', '#F59E0B', '#10B981'];
    offsets.forEach((ox, idx) => {
      const gx = width * (0.5 + ox);
      const gy = height * heights[idx];
      // Torso
      ctx.beginPath();
      ctx.roundRect(gx - width * 0.11, gy + height * 0.13, width * 0.22, height * 0.45, 24);
      ctx.fillStyle = idx === 1 ? '#27272A' : '#1E293B';
      ctx.fill();
      ctx.strokeStyle = `${tones[idx]}99`;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Head
      ctx.beginPath();
      ctx.arc(gx, gy, width * 0.055, 0, Math.PI * 2);
      ctx.fillStyle = idx % 2 === 0 ? '#E2B193' : '#C99374';
      ctx.fill();
      ctx.strokeStyle = tones[idx];
      ctx.stroke();
    });
  } else {
    // Architectural / Macro geometric composition
    ctx.strokeStyle = `${archetype.keyLight}99`;
    ctx.lineWidth = 2;
    for (let ring = 1; ring <= 5; ring++) {
      ctx.beginPath();
      ctx.arc(width * 0.5, height * 0.46, ring * (width * 0.055), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = `${archetype.rimLight}22`;
    ctx.fillRect(width * 0.34, height * 0.26, width * 0.32, height * 0.4);
  }
  ctx.restore();

  // 6. Color Checker Passport Mini Strip (bottom-left optical calibration bar)
  const swatchColors = ['#EF4444', '#F59E0B', '#10B981', '#3B82F6', '#8B5CF6', '#F8FAFC', '#52525B', '#18181B'];
  const swatchW = Math.round(width * 0.018);
  const swatchH = Math.round(height * 0.022);
  const startX = Math.round(width * 0.03);
  const startY = Math.round(height * 0.92);
  swatchColors.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(startX + i * (swatchW + 3), startY, swatchW, swatchH);
  });

  // 7. Subtle Optical Frame Stamp (Top-Right RAW Sensor Info)
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = `600 ${Math.max(11, Math.round(width * 0.012))}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(
    `FX RAW 14-BIT · ${archetype.focalLength} ${archetype.aperture} ${archetype.shutterSpeed} ISO ${archetype.iso}`,
    width * 0.97,
    height * 0.045
  );

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  cachedPreviewUrls.set(cacheKey, dataUrl);
  return dataUrl;
}

/**
 * Generates a realistic studio photoshoot dataset (`count` photos, e.g. 36 default or 540 for 500+ RAW stress test).
 */
export function generateSampleStudioAssets(count = 36): PhotoAsset[] {
  const assets: PhotoAsset[] = [];
  const baseFrame = 4801;
  const cameraProfiles = [
    { camera: 'Canon EOS R5 Mark II', ext: 'CR3', prefix: 'IMG', lens: 'RF 85mm F1.2 L USM' },
    { camera: 'Sony A7R V', ext: 'ARW', prefix: 'DSC', lens: 'FE 50mm F1.2 GM' },
    { camera: 'NIKON Z8', ext: 'NEF', prefix: 'DSC', lens: 'NIKKOR Z 85mm f/1.2 S' },
    { camera: 'FUJIFILM GFX 100 II', ext: 'RAF', prefix: 'DSCF', lens: 'GF 80mmF1.7 R WR' },
    { camera: 'Leica SL3', ext: 'DNG', prefix: 'L', lens: 'APO-Summicron-SL 35 f/2 ASPH.' },
  ];

  for (let i = 0; i < count; i++) {
    const frameNum = baseFrame + i;
    const camProfile = cameraProfiles[i % cameraProfiles.length];
    const basename = `${camProfile.prefix}_${frameNum}`;
    const archetype = SCENE_ARCHETYPES[i % SCENE_ARCHETYPES.length];
    const isPaired = i % 3 !== 2; // 2/3 RAW+JPG, 1/3 standalone RAW or JPG
    const format = isPaired ? 'RAW+JPG' : i % 2 === 0 ? 'RAW' : 'JPG';
    const isVerticalPortrait =
      archetype.subjectType === 'portrait_male' || archetype.subjectType === 'portrait_female';
    const frameW = isVerticalPortrait ? 720 : 960;
    const frameH = isVerticalPortrait ? 960 : 640;
    const previewUrl = renderStudioFrameDataUrl(i, frameNum, frameW, frameH);

    // Pre-assign initial tags to the first 18 photos so the user immediately sees live counters & contact sheets,
    // while leaving the remaining photos untagged for rapid Hold-to-Tag testing!
    const preAssignedCats = i < 18 ? [...archetype.defaultCats] : [];
    const isRejected = i === 7 || i === 15;

    // Provide realistic ACR/XMP sidecar edit data on select sample photos so the
    // Edited Quick View, Show Edited toggle, and Compare slider work immediately in preview.
    const isSampleEdited = !isRejected && (i === 0 || i === 3 || i === 6 || i === 9 || i === 12 || i === 18);
    const sampleCrop =
      i === 0
        ? { top: 0.08, left: 0.08, bottom: 0.92, right: 0.92, angleDeg: -2.0, hasCrop: true, hasCustomCrop: true }
        : i === 6
          ? { top: 0.06, left: 0.1, bottom: 0.94, right: 0.9, angleDeg: 1.5, hasCrop: true, hasCustomCrop: true }
          : { top: 0, left: 0, bottom: 1, right: 1, angleDeg: 0, hasCrop: false, hasCustomCrop: false };
    const sampleCssFilter =
      i === 3
        ? 'brightness(1.08) contrast(1.22) grayscale(1)'
        : i === 9
          ? 'brightness(1.12) contrast(1.15) saturate(1.28) sepia(0.14)'
          : 'brightness(1.14) contrast(1.18) saturate(1.22)';

    assets.push({
      id: `sample_dsc_${frameNum}`,
      basename,
      displayFilename: format === 'JPG' ? `${basename}.JPG` : `${basename}.${camProfile.ext}`,
      nefFilename: format !== 'JPG' ? `${basename}.${camProfile.ext}` : undefined,
      jpgFilename: format !== 'RAW' ? `${basename}.JPG` : undefined,
      rawExtension: format !== 'JPG' ? camProfile.ext : undefined,
      format,
      fileSize: format === 'RAW+JPG' ? 36_400_000 : format === 'RAW' ? 27_800_000 : 8_600_000,
      lastModified: Date.now() - (count - i) * 15000,
      thumbnailUrl: previewUrl,
      fullResUrl: previewUrl,
      categoryIds: isRejected ? [] : preAssignedCats,
      rejected: isRejected,
      rating: i % 5 === 0 ? 5 : i % 3 === 0 ? 4 : 0,
      rotation: 0,
      extractedJpegSize: 4_820_112,
      isSample: true,
      sampleSeed: i,
      ...(isSampleEdited
        ? {
            hasXmpSidecar: true,
            xmpFileName: `${basename}.xmp`,
            xmpModifiedAt: Date.now() - (i + 1) * 60000,
            xmpCrop: sampleCrop,
            xmpCssFilter: sampleCssFilter,
            isEdited: true,
          }
        : {}),
      exif: {
        camera: camProfile.camera,
        lens: camProfile.lens,
        focalLength: archetype.focalLength,
        aperture: archetype.aperture,
        shutterSpeed: archetype.shutterSpeed,
        iso: archetype.iso,
        dimensions: isVerticalPortrait ? '5504 × 8256' : '8256 × 5504',
      },
    });
  }

  return assets;
}

/**
 * Generates real binary .NEF File objects in memory (wrapping rendered canvas JPEGs inside a Nikon TIFF/NEF header)
 * so the user can test the actual Web Worker binary .NEF extractor pipeline with one click!
 */
export async function createSyntheticNefFilesBatch(count = 12): Promise<File[]> {
  const files: File[] = [];
  const cameras = ['NIKON Z9', 'NIKON Z8', 'NIKON Z6 III', 'NIKON D850', 'NIKON Zf'];
  const focals = [24, 35, 50, 85, 105, 135];
  const apertures = [1.2, 1.4, 1.8, 2.8, 4.0, 5.6];
  const shutters = [200, 320, 500, 800, 1000, 1600];
  const isos = [100, 160, 200, 400, 640, 800];

  for (let i = 0; i < count; i++) {
    const frameNum = 6101 + i;
    const dataUrl = renderStudioFrameDataUrl(i + 3, frameNum, 960, 640);
    const res = await fetch(dataUrl);
    const jpegBuf = new Uint8Array(await res.arrayBuffer());
    const nefArrayBuffer = buildSyntheticNefBuffer(jpegBuf, undefined, 1, {
      camera: cameras[i % cameras.length],
      focalMm: focals[i % focals.length],
      fNumber: apertures[i % apertures.length],
      shutterDenom: shutters[i % shutters.length],
      iso: isos[i % isos.length],
    });
    const nefFile = new File([nefArrayBuffer], `DSC_${frameNum}.NEF`, {
      type: 'image/x-nikon-nef',
      lastModified: Date.now() - i * 1000,
    });
    files.push(nefFile);
    if (i % 2 === 0) {
      const jpgFile = new File([jpegBuf], `DSC_${frameNum}.JPG`, {
        type: 'image/jpeg',
        lastModified: Date.now() - i * 1000,
      });
      files.push(jpgFile);
    }
  }
  return files;
}
