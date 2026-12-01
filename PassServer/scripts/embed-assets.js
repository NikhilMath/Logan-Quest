// Writes src/assets.js: the pass images and Apple's WWDR certificate as base64, the scanner
// script and jsQR, so they ship
// inside the function bundle (Vercel only bundles files the code imports).
// Run `npm run assets` after changing anything in model/ or certs/; a test checks it's current.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function assetsSource() {
  const read = (dir) => fs.readdirSync(new URL(`../${dir}/`, import.meta.url)).sort()
    .map((name) => [name, fs.readFileSync(new URL(`../${dir}/${name}`, import.meta.url)).toString('base64')]);
  const images = read('model').filter(([name]) => name.endsWith('.png'));
  const wwdr = fs.readFileSync(new URL('../certs/AppleWWDRCAG4.pem', import.meta.url), 'utf8');
  const scanner = fs.readFileSync(new URL('../scanner/scan.js', import.meta.url), 'utf8');
  const jsqr = fs.readFileSync(new URL('../node_modules/jsqr/dist/jsQR.js', import.meta.url), 'utf8');
  return `// Made by scripts/embed-assets.js from model/ and certs/. Don't edit by hand.
export const IMAGES = {
${images.map(([name, b64]) => `  '${name}': '${b64}',`).join('\n')}
};

export const WWDR_G4_PEM = ${JSON.stringify(wwdr)};

// The shop scanner's script (scanner/scan.js).
export const SCANNER_JS = ${JSON.stringify(scanner)};

// jsQR ${JSON.parse(fs.readFileSync(new URL('../node_modules/jsqr/package.json', import.meta.url), 'utf8')).version} (Apache-2.0, github.com/cozmo/jsQR): reads QR codes in the scanner.
export const JS_QR = ${JSON.stringify(jsqr)};
`;
}

// pathToFileURL escapes spaces and "&" the way import.meta.url does, so this works in any folder.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  fs.writeFileSync(new URL('../src/assets.js', import.meta.url), assetsSource());
  console.log('Wrote src/assets.js');
}
