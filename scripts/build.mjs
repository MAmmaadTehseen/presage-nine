// Bundles the screen and the preload script. Electron itself runs main.cjs as is.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const out = `${root}src/renderer/out`;
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [`${root}src/renderer/app.js`],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: `${out}/app.js`,
  logLevel: 'warning',
});
await build({
  entryPoints: [`${root}src/main/preload.cjs`],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  external: ['electron'],
  outfile: `${root}src/main/preload.bundle.cjs`,
  logLevel: 'warning',
});

const fonts = {
  'alegreya-sans-latin-400-normal': 'alegreya-sans',
  'alegreya-sans-latin-500-normal': 'alegreya-sans',
  'alegreya-sans-latin-700-normal': 'alegreya-sans',
  'alegreya-latin-500-normal': 'alegreya',
};
for (const [file, pkg] of Object.entries(fonts)) {
  copyFileSync(`${root}node_modules/@fontsource/${pkg}/files/${file}.woff2`, `${out}/${file}.woff2`);
}
