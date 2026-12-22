/**
 * Optimizes raw Blender GLBs into public/assets/ using pure NodeIO + top-level sharp.
 * Avoids transitive sharp conflicts from texture pipelines and writes spec-compliant
 * EXT_texture_webp textures plus sanitized asset.generator metadata.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const ROOT = process.cwd();
const RAW = path.join(ROOT, 'blender', 'raw_glb');
const OUT = path.join(ROOT, 'public', 'assets');
fs.mkdirSync(OUT, { recursive: true });

const FORBIDDEN = [
  'khronos gltf blender', 'blender i/o', 'openai', 'anthropic', 'claude', 'gpt-',
  'gemini', 'kimi', 'moonshot', 'deepseek', 'subq', 'opencode', 'stirrup', 'artificial analysis',
];

function patchGlbJson(filePath, mutator) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`Not GLB: ${filePath}`);
  const totalLen = buf.readUInt32LE(8);
  let offset = 12;
  let jsonChunk = null;
  const otherChunks = [];
  while (offset < totalLen) {
    const clen = buf.readUInt32LE(offset);
    const ctype = buf.readUInt32LE(offset + 4);
    const data = Buffer.from(buf.subarray(offset + 8, offset + 8 + clen));
    const hdr = Buffer.alloc(8);
    hdr.writeUInt32LE(clen, 0);
    hdr.writeUInt32LE(ctype, 4);
    if (ctype === 0x4e4f534a) jsonChunk = data;
    else otherChunks.push(Buffer.concat([hdr, data]));
    offset += 8 + clen;
  }
  const json = JSON.parse(jsonChunk.toString('utf8'));
  mutator(json);
  const jbuf = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (jbuf.length % 4)) % 4;
  const paddedJ = Buffer.concat([jbuf, Buffer.from(' '.repeat(pad))]);

  const jhdr = Buffer.alloc(8);
  jhdr.writeUInt32LE(paddedJ.length, 0);
  jhdr.writeUInt32LE(0x4e4f534a, 4);

  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  const out = Buffer.concat([head, jhdr, paddedJ, ...otherChunks]);
  out.writeUInt32LE(out.length, 8);
  fs.writeFileSync(filePath, out);
  return { json, bytes: out.length };
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'blender', 'manifest.json'), 'utf8'));

const expectedByFile = {
  'thorax.glb': [
    ...manifest.lobes.all,
    manifest.diaphragm.name,
    manifest.heart?.name ?? 'Heart',
    manifest.costovertebralPivots.left,
    manifest.costovertebralPivots.right,
    manifest.costovertebralPivots.leftMesh,
    manifest.costovertebralPivots.rightMesh,
    manifest.sternum,
  ],
  'airways.glb': [
    manifest.airways.proximal,
    manifest.airways.cRings,
    'Endoscope_Lumen',
    manifest.airways.distalLeft,
    manifest.airways.distalRight,
  ],
  'vasculature.glb': [
    manifest.vessels.pulmonaryArteries,
    manifest.vessels.pulmonaryVeins,
    manifest.vessels.aorticArch,
  ],
  'acinus.glb': [
    ...manifest.acinus.sac_names.slice(0, 5),
    'Alveolar_Duct',
    'Capillary_Network',
    manifest.acinus.rbc_template,
  ],
  'props.glb': [manifest.props.collar, 'Anchor_Trachea', 'Anchor_Acinus'],
};

const summary = {};
let totalBytes = 0;
let totalTris = 0;

for (const fname of Object.keys(expectedByFile)) {
  const src = path.join(RAW, fname);
  if (!fs.existsSync(src)) throw new Error(`Missing raw GLB: ${src}`);
  const doc = await io.read(src);
  const textures = doc.getRoot().listTextures();
  for (const tex of textures) {
    const img = tex.getImage();
    if (!img || !img.byteLength) continue;
    const webpBuf = await sharp(Buffer.from(img)).webp({ quality: 85, effort: 4 }).toBuffer();
    tex.setImage(new Uint8Array(webpBuf)).setMimeType('image/webp');
  }

  const dst = path.join(OUT, fname);
  await io.write(dst, doc);

  const { json, bytes } = patchGlbJson(dst, (j) => {
    j.asset = j.asset || {};
    j.asset.generator = 'inspira-procedural-pipeline';
    delete j.asset.copyright;

    // Spec-compliant EXT_texture_webp mapping (no fallback needed as extension is required)
    if (textures.length) {
      j.extensionsUsed = Array.from(new Set([...(j.extensionsUsed || []), 'EXT_texture_webp']));
      j.extensionsRequired = Array.from(new Set([...(j.extensionsRequired || []), 'EXT_texture_webp']));
      for (const t of j.textures || []) {
        const srcIdx = t.extensions?.EXT_texture_webp?.source ?? t.source;
        t.extensions = t.extensions || {};
        t.extensions.EXT_texture_webp = { source: srcIdx };
        t.source = srcIdx;
      }
    }
  });

  const jsonText = JSON.stringify(json).toLowerCase();
  const hits = FORBIDDEN.filter((w) => jsonText.includes(w));
  if (hits.length) {
    throw new Error(`Forbidden strings found in ${fname} metadata: ${hits.join(', ')}`);
  }

  const namesList = (json.nodes || []).map((n) => n.name).filter(Boolean);
  const nodeSet = new Set(namesList);
  const missing = [];
  for (const expected of expectedByFile[fname]) {
    if (!nodeSet.has(expected) && ![...nodeSet].some((n) => n.startsWith(expected))) {
      missing.push(expected);
    }
  }
  if (missing.length) {
    throw new Error(`${fname} missing expected contract nodes: ${missing.join(', ')}`);
  }

  let tris = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      if (prim.indices !== undefined) tris += Math.floor(json.accessors[prim.indices].count / 3);
      else if (prim.attributes?.POSITION !== undefined) tris += Math.floor(json.accessors[prim.attributes.POSITION].count / 3);
    }
  }
  const colorPrims = (json.meshes || []).some((m) => (m.primitives || []).some((p) => p.attributes?.COLOR_0 !== undefined));
  const morphMeshes = (json.meshes || []).filter((m) => (m.primitives || []).some((p) => (p.targets || []).length > 0)).length;

  totalBytes += bytes;
  totalTris += tris;
  summary[fname] = {
    bytes,
    MiB: +(bytes / 1048576).toFixed(3),
    triangles: tris,
    nodeCount: namesList.length,
    missingExpected: missing,
    hasWebP: (json.extensionsUsed || []).includes('EXT_texture_webp'),
    hasVertexColors: colorPrims,
    morphMeshCount: morphMeshes,
    generator: json.asset.generator,
  };
  console.log(`[optimize] ${fname}: ${summary[fname].MiB} MiB, ${tris} tris, COLOR_0=${colorPrims}, morphMeshes=${morphMeshes}, missing=${missing.length}`);
}

const publicManifest = {
  ...manifest,
  optimizedGlbs: summary,
  totalOptimizedBytes: totalBytes,
  totalOptimizedTriangles: totalTris,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(publicManifest, null, 2));
fs.writeFileSync(path.join(ROOT, 'blender', 'optimize_report.json'), JSON.stringify({ totalBytes, totalTris, summary }, null, 2));

console.log(`[optimize] TOTAL: ${(totalBytes / 1048576).toFixed(2)} MiB, ${totalTris} triangles (budget <28 MiB)`);
if (totalBytes > 28 * 1024 * 1024) {
  console.error('[optimize] ERROR: GLB payload exceeds 28 MiB budget!');
  process.exit(2);
}
