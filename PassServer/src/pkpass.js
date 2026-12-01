import crypto from 'node:crypto';
import JSZip from 'jszip';

/**
 * Packs a .pkpass: pass.json and the images, a manifest.json listing every file's SHA-1, and
 * `signature`, the signed manifest. `files` maps names like "icon@2x.png" to Buffers.
 */
export async function buildPkpass(passJson, files, sign) {
  const all = { 'pass.json': Buffer.from(JSON.stringify(passJson)), ...files };
  const manifest = {};
  for (const [name, data] of Object.entries(all)) {
    manifest[name] = crypto.createHash('sha1').update(data).digest('hex');
  }
  const manifestData = Buffer.from(JSON.stringify(manifest));

  const zip = new JSZip();
  for (const [name, data] of Object.entries(all)) zip.file(name, data);
  zip.file('manifest.json', manifestData);
  zip.file('signature', sign(manifestData));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
