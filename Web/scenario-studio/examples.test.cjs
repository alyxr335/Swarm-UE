'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const model = require('./scene-config.js');
const manifest = require('./assets.json');
const examples = {
  'bridge-simple': [0, 1], 'bridge-medium': [0, 2], 'bridge-complex': [0, 3],
  mapping: [1, 2], waterfront: [2, 2], arrival: [3, 2]
};
const expectedMedium = {task: 0, count: 6, density: 2, light: 0, wind: 3, direction: 90,
  layout: 'B', seconds: 15, rounds: 6, seed: 17};

function localFile(ref) {
  assert.match(ref, /^\.\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+$/i);
  const filename = fs.realpathSync(path.resolve(__dirname, ref));
  const relative = path.relative(fs.realpathSync(__dirname), filename);
  assert.ok(!path.isAbsolute(relative) && !relative.startsWith('..'));
  const stat = fs.statSync(filename);
  assert.ok(stat.isFile() && stat.size > 0, ref);
  return fs.readFileSync(filename);
}

for (const [id, [task, level]] of Object.entries(examples)) {
  test(id + ' 场景及实验参数与生成器逐项一致', () => {
    const load = name => JSON.parse(localFile('./presets/' + id + '/' + name).toString('utf8'));
    const scene = model.validate(load('scenario.json'));
    const study = model.validateStudy(load('study-preset.json'));
    const expected = model.create(task, level);
    expected.sceneId = id;
    assert.deepEqual(scene, expected);
    assert.deepEqual(study, model.study(scene));
    assert.deepEqual(Object.keys(study).sort(), Object.keys(expectedMedium).sort());
    if (id === 'bridge-medium') assert.deepEqual(study, expectedMedium);
    assert.equal(scene.generatorVersion, manifest.generatorVersion);
    assert.equal(scene.schemaVersion, manifest.schemaVersion);
    for (const ref of scene.assets) {
      assert.ok(manifest.assets.some(asset => asset.kind === 'procedural' && asset.path === ref));
      localFile(ref);
    }
  });
}

test('清单覆盖本地脚本、样式、几何生成器和四张 JPEG 场景缩略图', () => {
  assert.equal(manifest.pathBase, './');
  const ids = new Set(), paths = new Set();
  for (const asset of manifest.assets) {
    assert.ok(asset.id && asset.source && asset.license && asset.load);
    assert.ok(!ids.has(asset.id) && !paths.has(asset.path));
    ids.add(asset.id);
    paths.add(asset.path);
    const file = localFile(asset.path);
    if (asset.kind === 'thumbnail') {
      assert.equal(file.readUInt16BE(0), 0xffd8);
      assert.equal(file.readUInt16BE(file.length - 2), 0xffd9);
    }
    if (!asset.licenseFile) assert.equal(asset.license, 'project');
  }
  for (let task = 0; task <= 3; task++) assert.ok(paths.has('./presets/task-' + task + '.jpg'));
  const html = localFile('./index.html').toString('utf8');
  for (const [, ref] of html.matchAll(/(?:script src|link rel="stylesheet" href)="([^"]+)"/g)) {
    assert.ok(paths.has('./' + ref.replace(/^\.\//, '')), ref);
  }
});

test('随附依赖版本及原始许可文件可核实，换行格式不影响校验', () => {
  const checks = [
    ['three-controls', '0.170.0', 'MIT', '4c40a1ef62450b857c3b2aaf294936304cd552d965fbcd9d32d4c5bcf4ba4454'],
    ['lucide-static', '0.468.0', 'ISC', '1e7290b35280a048667bbf0ebabac1c7fd52a75300e8b2946ac165715997f2bc']
  ];
  for (const [id, version, license, digest] of checks) {
    const asset = manifest.assets.find(row => row.id === id);
    assert.equal(asset.version, version);
    assert.equal(asset.license, license);
    const text = localFile(asset.licenseFile).toString('utf8').replace(/\r\n/g, '\n');
    assert.equal(createHash('sha256').update(text).digest('hex'), digest);
  }
});
