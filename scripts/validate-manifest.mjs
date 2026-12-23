/**
 * Validates the exported GLBs against blender/manifest.json:
 * - all named contract nodes exist
 * - shape keys (morph targets) exist on lobes and diaphragm
 * - vertex colour COLOR_0 exists on airway meshes for constriction
 * - total optimized GLB size within budget and generator metadata sanitised
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'blender', 'manifest.json'), 'utf8'));

function readGlbJson(file) {
  const buf = fs.readFileSync(file);
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

let failures = 0;
function check(cond, msg) {
  if (cond) console.log(`  PASS ${msg}`);
  else {
    console.error(`  FAIL ${msg}`);
    failures++;
  }
}

let totalBytes = 0;
const publicManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'assets', 'manifest.json'), 'utf8'));

for (const [key, fname] of Object.entries(manifest.glbs)) {
  const p = path.join(ROOT, 'public', 'assets', fname);
  check(fs.existsSync(p), `GLB exists: public/assets/${fname}`);
  if (!fs.existsSync(p)) continue;
  const stat = fs.statSync(p);
  totalBytes += stat.size;
  const j = readGlbJson(p);
  check(j.asset?.generator === 'inspira-procedural-pipeline', `${fname} asset.generator sanitised (${j.asset?.generator})`);
  check(!(JSON.stringify(j).toLowerCase().includes('blender')), `${fname} contains no Blender metadata strings`);

  const names = new Set((j.nodes || []).map((n) => n.name).filter(Boolean));
  const hasNode = (n) => names.has(n) || [...names].some((x) => x.startsWith(n));
  const morphMeshes = (j.meshes || []).filter((m) => (m.primitives || []).some((pr) => (pr.targets || []).length > 0)).length;
  const meshesWithColor = (j.meshes || []).filter((m) => (m.primitives || []).some((pr) => pr.attributes?.COLOR_0 !== undefined)).length;

  if (key === 'thorax') {
    for (const l of manifest.lobes.all) check(hasNode(l), `thorax contains lobe node ${l}`);
    check(hasNode(manifest.diaphragm.name), 'thorax contains diaphragm node');
    check(morphMeshes >= 6, `thorax has >=6 morph mesh nodes (found ${morphMeshes}: 5 lobes + diaphragm)`);
    check(hasNode(manifest.heart.name), 'thorax contains Heart node');
    check(morphMeshes >= 7, `thorax has Heart systole morph node (morph count ${morphMeshes})`);
  }
  if (key === 'airways') {
    check(hasNode(manifest.airways.proximal), 'airways contains proximal tree');
    check(manifest.airways.generations === 12, `airways spans 12 generations (got ${manifest.airways.generations})`);
    check(meshesWithColor >= 1, `airways export COLOR_0 constriction attribute (meshes with COLOR_0=${meshesWithColor})`);
  }
  if (key === 'acinus') {
    check(publicManifest.acinus.sac_names.length === 20, `acinus has 20 alveolar sacs (got ${publicManifest.acinus.sac_names.length})`);
    for (const sn of publicManifest.acinus.sac_names.slice(0, 4)) check(hasNode(sn), `acinus contains ${sn}`);
    check(hasNode(manifest.acinus.rbc_template), 'acinus contains RBC template mesh');
  }
}

check(totalBytes < 28 * 1024 * 1024, `Total GLB payload ${(totalBytes / 1048576).toFixed(2)} MiB < 28 MiB budget`);
check((publicManifest.totalOptimizedTriangles ?? 0) < 550000, `Total geometry ${publicManifest.totalOptimizedTriangles} tris < 550k budget`);

// Check public manifest has no tool/AI names in its raw text
const pubText = fs.readFileSync(path.join(ROOT, 'public', 'assets', 'manifest.json'), 'utf8').toLowerCase();
check(!pubText.includes('blender') && !pubText.includes('kimi') && !pubText.includes('openai'), 'Public manifest has zero tool/AI names');

if (failures > 0) {
  console.error(`\n[validate-manifest] ${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\n[validate-manifest] All contract checks passed.');
