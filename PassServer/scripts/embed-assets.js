// Writes src/assets.js: the pass images and Apple's WWDR certificate as base64, so they ship
// inside the function bundle (Vercel only bundles files the code imports).
// Run `npm run assets` after changing anything in model/ or certs/; a test checks it's current.
import fs from 'node:fs';

export function assetsSource() {
  const read = (dir) => fs.readdirSync(new URL(`../${dir}/`, import.meta.url)).sort()
    .map((name) => [name, fs.readFileSync(new URL(`../${dir}/${name}`, import.meta.url)).toString('base64')]);
  const images = read('model').filter(([name]) => name.endsWith('.png'));
  const wwdr = fs.readFileSync(new URL('../certs/AppleWWDRCAG4.pem', import.meta.url), 'utf8');
  return `// Made by scripts/embed-assets.js from model/ and certs/. Don't edit by hand.
export const IMAGES = {
${images.map(([name, b64]) => `  '${name}': '${b64}',`).join('\n')}
};

export const WWDR_G4_PEM = ${JSON.stringify(wwdr)};
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fs.writeFileSync(new URL('../src/assets.js', import.meta.url), assetsSource());
  console.log('Wrote src/assets.js');
}
