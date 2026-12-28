import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import * as esbuild from 'esbuild';

const rootDir = process.cwd();
const generatedFile = path.join(rootDir, 'src', 'generated', 'portableStudioBundle.ts');
const publicDir = path.join(rootDir, 'public');
const publicHtmlFile = path.join(publicDir, 'LumiRaw_Studio_Portable.html');
const faviconSvgPath = path.join(publicDir, 'LumiRaw-favicon.svg');

// Step 1: Write empty placeholder so bundle doesn't recursively include itself
fs.mkdirSync(path.dirname(generatedFile), { recursive: true });
fs.writeFileSync(
  generatedFile,
  `export const PORTABLE_STUDIO_HTML = '';\n`,
  'utf-8'
);

console.log('[1/4] Building Tailwind CSS via Vite...');
execSync('npx vite build', { stdio: 'inherit', cwd: rootDir });

// Locate compiled CSS file in dist/assets/
const assetsDir = path.join(rootDir, 'dist', 'assets');
const assetFiles = fs.readdirSync(assetsDir);
const cssFilename = assetFiles.find((f) => f.endsWith('.css'));
if (!cssFilename) {
  throw new Error('Could not find compiled CSS in dist/assets');
}
const compiledCss = fs.readFileSync(path.join(assetsDir, cssFilename), 'utf-8');

let faviconLinkTag = '';
const png256Path = path.join(publicDir, 'LumiRaw-256.png');
if (fs.existsSync(png256Path)) {
  const pngB64 = fs.readFileSync(png256Path).toString('base64');
  faviconLinkTag += `<link rel="icon" type="image/png" sizes="256x256" href="data:image/png;base64,${pngB64}" />\n  `;
}
if (fs.existsSync(faviconSvgPath)) {
  const faviconSvg = fs.readFileSync(faviconSvgPath, 'utf-8');
  faviconLinkTag += `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(faviconSvg)}" />`;
}

console.log('[2/4] Bundling full React 19 + TypeScript Studio into single IIFE via esbuild...');
const jsBuild = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'main.tsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  write: false,
  loader: {
    '.css': 'empty',
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const rawJs = jsBuild.outputFiles[0].text;
// Escape any literal </script inside the JS bundle so inline <script> tag never closes early
const safeInlineJs = rawJs.replace(/<\/script/gi, '<\\/script');

console.log('[3/4] Assembling 100% self-contained single-file HTML...');
const fullPortableHtml = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LumiRaw — High-Volume RAW & .JPEG Culling Studio (Standalone Desktop Edition)</title>
  ${faviconLinkTag}
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <script>window.__LUMIRAW_DESKTOP__ = true;</script>
  <style>${compiledCss}</style>
</head>
<body class="bg-[#121212] text-[#F4F4F6] antialiased selection:bg-amber-500/30 selection:text-amber-200 overflow-hidden">
  <div id="root"></div>
  <script>${safeInlineJs}</script>
</body>
</html>`;

// Step 4: Write to src/generated/portableStudioBundle.ts and public/LumiRaw_Studio_Portable.html
fs.writeFileSync(
  generatedFile,
  `// Auto-generated 100% complete React + Tailwind single-file production bundle\nexport const PORTABLE_STUDIO_HTML = ${JSON.stringify(
    fullPortableHtml
  )};\n`,
  'utf-8'
);

fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(publicHtmlFile, fullPortableHtml, 'utf-8');

console.log(
  `[4/4] Done! Portable HTML size: ${(fullPortableHtml.length / 1024).toFixed(1)} KB`
);
