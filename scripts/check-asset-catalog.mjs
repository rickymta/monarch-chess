// Validate the shipped seed and media together before publishing the catalog.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root));
const rows = JSON.parse(await read('backend-go/db/assetseed/catalog.json'));
const pieces = ['w', 'b'].flatMap(color => [...'pnbrqk'].map(type => color + type)).sort();
const ids = new Set();

for (const row of rows) {
  const {id, kind, manifest, version, format} = row;
  assert(!ids.has(id), 'Duplicate catalog ID: ' + id);
  ids.add(id);
  async function asset(path) {
    assert(path.startsWith(`assets/${kind}/${id}/v${version}/`) && !path.includes('..'), path);
    return read(path);
  }
  if (kind === 'pieces3d') {
    const glb = await asset(manifest.path);
    assert.equal(glb.toString('ascii', 0, 4), 'glTF', id);
    assert.equal(glb.readUInt32LE(4), 2, id);
    assert.equal(glb.readUInt32LE(8), glb.length, id);
    const doc = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
    const names = doc.scenes[doc.scene].nodes.map(n => doc.nodes[n].name);
    assert.deepEqual(Object.keys(manifest.nodes).sort(), pieces, id);
    assert.equal(new Set(Object.values(manifest.nodes)).size, 12, id);
    for (const name of Object.values(manifest.nodes)) assert(names.includes(name), id + '/' + name);
  } else if (kind === 'pieces2d') {
    assert.deepEqual(Object.keys(manifest.images).sort(), pieces, id);
    for (const path of Object.values(manifest.images)) {
      const image = await asset(path);
      if (format === 'png') assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path);
      else {
        assert.equal(format, 'webp', path);
        assert.equal(image.toString('ascii', 8, 12), 'WEBP', path);
      }
    }
  } else {
    assert.equal(kind, 'boards', id);
    const theme = JSON.parse(await asset(manifest.path));
    for (const key of ['light','dark','frame','trim']) assert.match(theme[key], /^#[\da-f]{6}$/i, id);
    assert.notEqual(theme.light.toLowerCase(), theme.dark.toLowerCase(), id);
  }
}
console.log(`Verified ${rows.length} catalog items and their versioned assets.`);
