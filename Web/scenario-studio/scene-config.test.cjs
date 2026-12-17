'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const m = require('./scene-config.js');
const copy = value => JSON.parse(JSON.stringify(value));
const studyExample = { task: 0, count: 6, density: 2, light: 0, wind: 3, direction: 90,
  layout: 'B', seconds: 15, rounds: 6, seed: 17 };

test('普通脚本脱离 UE、DOM 和实验平台独立运行', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('./scene-config.js'), 'utf8'), context);
  const model = context.SceneModel;
  const s = model.create();
  assert.deepEqual(copy(model.study(s)), studyExample);
  assert.notEqual(model.create().sceneId, s.sceneId);
  assert.equal(m, globalThis.SceneModel);
});

test('四个任务各三档均可校验、往返及精确重建', () => {
  const names = new Set();
  for (let task = 0; task <= 3; task++) for (let level = 1; level <= 3; level++) {
    const a = m.create(task, level);
    names.add(a.name);
    const b = copy(a);
    assert.deepEqual(m.validate(b), a);
    assert.deepEqual(m.rebuild(b), a);
    assert.deepEqual(m.create(task, level).objects, a.objects);
    assert.equal(m.study(a).task, task);
    assert.equal(a.params.density, level);
    assert.equal(m.validateStudy(m.study(a)).count, level + 4);
    assert.equal(a.objects.filter(o => o.kind === 'drone').length, level + 4);
    assert.ok(a.assets.every(x => x.startsWith('./') && !x.includes('..')));
  }
  assert.equal(names.size, 4);
});

test('中等桥巡预设完全匹配约定的十个字段；夜间只允许完整场景导出', () => {
  const scene = m.create();
  assert.deepEqual(m.study(scene), studyExample);
  scene.params.night = true;
  assert.throws(() => m.study(scene), /夜间/);
  assert.deepEqual(m.validate(copy(scene)), scene);
});

test('切换复杂度保留方案身份、种子和实验流程字段', () => {
  const scene = m.create(2);
  const id = scene.sceneId;
  scene.name = '城市航拍 · 对照组';
  scene.seed = 9999;
  Object.assign(scene.params, { layout: 'A', seconds: 60, rounds: 24 });
  assert.equal(m.preset(scene, 1), scene);
  assert.equal(scene.sceneId, id);
  assert.equal(scene.name, '城市航拍 · 对照组');
  assert.deepEqual(m.study(scene), { ...studyExample, task: 2, count: 5, density: 1, wind: 1,
    layout: 'A', seconds: 60, rounds: 24, seed: 9999 });
});

test('十字段协议严格执行上下限和数据类型，无静默转换', () => {
  const ranges = { task: [0, 3], count: [5, 7], density: [1, 3], light: [0, 2],
    wind: [0, 12], direction: [0, 359], seconds: [5, 60], rounds: [1, 24], seed: [1, 9999] };
  for (const [key, [min, max]] of Object.entries(ranges)) {
    for (const n of [min, max]) m.validateStudy({ ...studyExample, [key]: n });
    for (const bad of [min - 1, max + 1, min + 0.5, String(min), NaN, null, false]) {
      assert.throws(() => m.validateStudy({ ...studyExample, [key]: bad }), Error, key);
    }
  }
  for (const v of ['a', 'C', 1, null]) assert.throws(() => m.validateStudy({ ...studyExample, layout: v }));
  assert.throws(() => m.validateStudy({ ...studyExample, another: 1 }));
  const data = copy(studyExample);
  delete data.layout;
  assert.throws(() => m.validateStudy(data));
});

test('每个场景参数的取值和边界均受约束，拒绝非法值', () => {
  const scene = m.create();
  for (const [key, allowed] of Object.entries(m.spec)) {
    const original = scene.params[key];
    const bad = typeof allowed[0] === 'number' ? [allowed[0] - 1, allowed[1] + 1, allowed[0] + 0.2, NaN] : ['unknown'];
    for (const value of allowed) {
      scene.params[key] = value;
      m.validate(m.rebuild(scene));
    }
    for (const value of [...bad, null, undefined]) {
      scene.params[key] = value;
      assert.throws(() => m.rebuild(scene), Error, key);
    }
    scene.params[key] = original;
  }
  for (const [task, level] of [[4, 2], [-1, 2], [0, 0], [0, 4]]) assert.throws(() => m.create(task, level));
});

test('最大布局和各档布局的地物不重叠，留出水面、沿岸道路及横桥通道', () => {
  function verify(scene) {
    const { waterWidth, roadWidth } = scene.params;
    const bank = waterWidth / 2;
    const items = m.validate(scene).objects.filter(o => o.kind !== 'drone');
    items.forEach((o, i) => {
      const x = Math.abs(o.x), y = Math.abs(o.y);
      assert.equal(o.z, 3);
      assert.ok(x + o.w / 2 <= 300 && y + o.d / 2 <= 330);
      assert.ok(y - o.d / 2 >= 22);
      assert.ok(x - o.w / 2 >= bank);
      assert.ok(x + o.w / 2 <= bank + 12 || x - o.w / 2 >= bank + 12 + roadWidth);
      if (o.kind === 'building') assert.ok(o.w >= 12 && o.w <= 25 && o.d >= 12 && o.d <= 25);
      for (let j = 0; j < i; j++) {
        const other = items[j];
        if (Math.abs(o.x - other.x) < (o.w + other.w) / 2 && Math.abs(o.y - other.y) < (o.d + other.d) / 2) {
          assert.fail(o.id + ' 与 ' + other.id + ' 占地重叠');
        }
      }
    });
  }
  for (let task = 0; task < 4; task++) for (let level = 1; level <= 3; level++) verify(m.create(task, level));
  for (const treeLayout of m.spec.treeLayout) for (const seed of [1, 17, 9999]) {
    const scene = m.create();
    scene.seed = seed;
    Object.assign(scene.params, { waterWidth: 140, roadWidth: 24, spacing: 16, buildingCount: 80,
      obstacleCount: 18, count: 7, treeCount: 200, treeLayout });
    assert.equal(m.rebuild(scene).objects.length, 305);
    verify(scene);
  }
});

test('环境视觉参数不重排物体，树木数量不影响其他对象，种子控制位置', () => {
  const s = m.create(), original = copy(s.objects);
  Object.assign(s.params, { direction: 229, wind: 11, light: 2, weather: 'rain', fog: 100, brightness: 140 });
  assert.deepEqual(m.rebuild(s).objects, original);
  s.params.treeCount = 5;
  assert.deepEqual(m.rebuild(s).objects, original.filter(o => o.kind !== 'tree' || Number(o.id.slice(1)) <= 5));
  s.seed = 19;
  m.rebuild(s);
  assert.notDeepEqual(s.objects[0], original[0]);
  assert.deepEqual(s.objects.filter(o => o.kind === 'drone'), original.filter(o => o.kind === 'drone'));
});

test('手调对象保存后按清单原样恢复，不被导入校验覆盖', () => {
  const scene = m.create();
  Object.assign(scene.objects[0], { yaw: 245, h: 27, x: 137.5, w: 17, d: 19 });
  const data = copy(scene);
  assert.deepEqual(m.validate(data), scene);
  assert.deepEqual(m.study(data), studyExample);
  assert.deepEqual(data, scene);
});

test('拒绝损坏、超界、嵌套额外字段和外部资源，校验不改动输入', () => {
  const badInputs = [
    s => { s.sceneId = '../invalid'; }, s => { s.name = ' '; }, s => { s.extra = 1; },
    s => { s.assets[0] = 'https://invalid.test/asset.js'; }, s => { s.schemaVersion = 1; },
    s => { s.generatorVersion = '2.0'; }, s => { s.units.angle = 'rad'; }, s => { s.bounds.minZ = -50; },
    s => { s.coordinateFrame.extra = true; }, s => { s.params.extra = true; }, s => { delete s.params.count; },
    s => { s.objects.pop(); }, s => { s.objects[0].id = 'B02'; }, s => { s.objects[0].kind = 'tree'; },
    s => { s.objects[0].variant = 6; }, s => { s.objects[0].yaw = 360; }, s => { s.objects[0].w = 0; },
    s => { s.objects[0].x = 900; }, s => { s.objects[0].z = 2; }, s => { s.objects[0].extra = 1; },
    s => { s.objects[0].y = Infinity; }, s => { s.objects[0].h = '18'; }, s => { s.objects[0] = null; },
    s => { s.params = JSON.parse('{"__proto__":{"x":1}}'); }
  ];
  for (const mutate of badInputs) {
    const bad = m.create();
    mutate(bad);
    const snapshot = structuredClone(bad);
    assert.throws(() => m.validate(bad));
    assert.deepEqual(bad, snapshot);
  }
  for (const invalid of [null, undefined, 'a', {}, [], 123]) assert.throws(() => m.validate(invalid));
});
