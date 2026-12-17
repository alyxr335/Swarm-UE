// Standalone classic script. The renderer consumes explicit, editable objects in ENU metres.
(function (root) {
  'use strict';

  const names = ['桥梁与设施巡检', '区域环境测绘', '滨水及城市多机航拍', '限时抵达与多机进度监控'];
  const coordinateFrame = { axes: 'ENU', origin: 'river-center', verticalDatum: 'water', heading: 'north-clockwise' };
  const units = { length: 'm', angle: 'deg', wind: 'm/s' };
  const bounds = { minX: -300, maxX: 300, minY: -330, maxY: 330, minZ: 0, maxZ: 200 };
  const asset = './scene-renderer.js';
  const spec = {
    buildingCount: [0, 80], density: [1, 3], buildingHeight: [8, 100], spacing: [0, 16],
    bridgeHeight: [8, 36], bridgeWidth: [12, 32], treeCount: [0, 200],
    treeLayout: ['bank', 'park', 'mixed'], roadWidth: [6, 24], waterWidth: [44, 140],
    obstacleCount: [0, 18], light: [0, 2], night: [false, true], brightness: [20, 160],
    sun: [0, 359], waterGlint: [0, 100], glassGlint: [0, 100], fog: [0, 100],
    weather: ['clear', 'overcast', 'rain'], wind: [0, 12], direction: [0, 359],
    count: [5, 7], formation: ['line', 'arc', 'grid'], groupX: [-80, 80], groupY: [-80, 80],
    altitude: [8, 90], labels: [false, true], layout: ['A', 'B'], seconds: [5, 60], rounds: [1, 24]
  };
  Object.values(spec).forEach(Object.freeze);
  Object.freeze(spec);
  const environmentSpec = {
    waterLevelCm: [-60,150], rainRate: [0,60], wetness: [0,100], visibilityM: [50,10000],
    gust: [0,8], currentCms: [-200,200], sunElevation: [3,85]
  };
  Object.values(environmentSpec).forEach(Object.freeze);
  Object.freeze(environmentSpec);
  const fullSpec = {...spec,...environmentSpec};
  const visibility = fog => Math.max(50,Math.min(10000,Math.round(10000*Math.exp(-.05298*fog))));
  const elevation = light => [42,9,27][light];
  // Derive defaults for display only. Opening or exporting a v1.0 file never migrates it.
  function environment(p) {
    return {
      waterLevelCm:p.waterLevelCm??0, rainRate:p.rainRate??8, wetness:p.wetness??0,
      visibilityM:p.visibilityM??visibility(p.fog), gust:p.gust??0,
      currentCms:p.currentCms??35, sunElevation:p.sunElevation??elevation(p.light)
    };
  }
  function setParam(scene,key,value) {
    check(own(fullSpec,key),'参数名无效');
    field(key,value,fullSpec[key]);
    const p=scene.params;
    if(own(environmentSpec,key)&&scene.schemaVersion==='1.0'){
      Object.assign(p,environment(p));
      scene.schemaVersion='1.1';
    }
    p[key]=value;
    if(scene.schemaVersion==='1.1'){
      if(key==='fog') p.visibilityM=visibility(value);
      if(key==='visibilityM') p.fog=Math.max(0,Math.min(100,Math.round(Math.log(10000/value)/.05298)));
      if(key==='light') p.sunElevation=elevation(value);
    }
  }
  function windAt(p,seconds=0) {
    return p.wind+(p.gust??0)*(.5-.5*Math.cos(Math.PI*seconds/4));
  }
  function effects(p,seconds=0) {
    const e=environment(p), rain=p.weather==='rain'?e.rainRate:0;
    return {
      ...e, rain, wind:windAt(p,seconds),
      surfaceWetness:Math.max(e.wetness,100*(1-Math.exp(-rain/6))),
      contrast:Math.exp(-2.995732*100/e.visibilityM),
      clearance:p.bridgeHeight-Math.min(2.52,(p.bridgeHeight-3)*.25)-e.waterLevelCm/100,
      shadowBearing:p.night?null:(p.sun+180)%360,
      shadowLength:p.night?null:10/Math.tan(e.sunElevation*Math.PI/180)
    };
  }
  const studySpec = { task: [0, 3], count: spec.count, density: spec.density, light: spec.light,
    wind: spec.wind, direction: spec.direction, layout: spec.layout, seconds: spec.seconds,
    rounds: spec.rounds, seed: [1, 9999] };
  const sceneKeys = ['schemaVersion', 'generatorVersion', 'sceneId', 'name', 'task', 'level', 'seed',
    'coordinateFrame', 'units', 'bounds', 'assets', 'params', 'objects'];
  const objectKeys = ['id', 'kind', 'x', 'y', 'z', 'w', 'd', 'h', 'yaw', 'variant'];
  const kinds = {
    building: ['B', 'buildingCount', 2], tree: ['T', 'treeCount', 3],
    obstacle: ['O', 'obstacleCount', 2], drone: ['U', 'count', 2]
  };
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  function uid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'scene-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  function check(value, message) {
    if (!value) throw new Error(message);
  }
  function shape(value, keys, where) {
    check(value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === keys.length && keys.every(key => own(value, key)),
    where + '字段缺失或含有未定义字段');
  }
  function field(key, value, range) {
    if (typeof range[0] === 'number') {
      check(Number.isInteger(value) && value >= range[0] && value <= range[1],
        key + ' 必须是 ' + range[0] + ' 至 ' + range[1] + ' 的整数');
    } else {
      check(range.includes(value), key + ' 必须是 ' + range.join(' / ') + ' 之一');
    }
  }
  function record(data, rules, where) {
    shape(data, Object.keys(rules), where);
    for (const [key, range] of Object.entries(rules)) field(key, data[key], range);
  }
  function fixed(data, expected, where) {
    shape(data, Object.keys(expected), where);
    check(Object.keys(expected).every(key => data[key] === expected[key]), where + '与当前生成器不一致');
  }
  function idFor(kind, i) {
    const [prefix, , digits] = kinds[kind];
    return prefix + String(i + 1).padStart(digits, '0');
  }
  function validateStudy(data) {
    record(data, studySpec, '实验参数');
    return data;
  }
  function inputs(scene) {
    field('task', scene.task, studySpec.task);
    field('level', scene.level, [1, 3]);
    field('seed', scene.seed, studySpec.seed);
    record(scene.params, scene.schemaVersion==='1.1'?fullSpec:spec, '场景参数');
  }
  function validate(scene) {
    shape(scene, sceneKeys, '场景');
    check(['1.0','1.1'].includes(scene.schemaVersion) && scene.generatorVersion === '1.0', '不支持的场景格式或生成器版本');
    check(typeof scene.sceneId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(scene.sceneId), '场景标识无效');
    check(typeof scene.name === 'string' && scene.name.trim() && scene.name.length <= 128, '场景名称须为 1 至 128 个字符');
    inputs(scene);
    fixed(scene.coordinateFrame, coordinateFrame, '坐标系');
    fixed(scene.units, units, '计量单位');
    fixed(scene.bounds, bounds, '场景范围');
    check(Array.isArray(scene.assets) && scene.assets.length === 1 && scene.assets[0] === asset, '场景资源引用无效');
    const expected = new Map();
    for (const [kind, [, key]] of Object.entries(kinds)) {
      for (let i = 0; i < scene.params[key]; i++) expected.set(idFor(kind, i), kind);
    }
    check(Array.isArray(scene.objects) && scene.objects.length === expected.size, '场景对象数量与参数不符');
    for (const obj of scene.objects) {
      shape(obj, objectKeys, '场景对象');
      check(expected.has(obj.id) && expected.get(obj.id) === obj.kind, '对象编号、类型或数量不符，或有重复编号');
      expected.delete(obj.id);
      check(['x', 'y', 'z', 'w', 'd', 'h', 'yaw'].every(k => Number.isFinite(obj[k])), obj.id + ' 坐标或尺寸无效');
      check(Math.abs(obj.x) <= bounds.maxX && Math.abs(obj.y) <= bounds.maxY && obj.z >= 0
        && obj.z <= bounds.maxZ && (obj.kind === 'drone' || obj.z === 3), obj.id + ' 超出场景或离开地面');
      check([obj.w, obj.d, obj.h].every(n => n > 0 && n <= 200), obj.id + ' 尺寸须大于 0 且不超过 200 米');
      check(obj.yaw >= 0 && obj.yaw < 360, obj.id + ' 朝向须在 0 至 360 度之间，不含 360');
      field(obj.id + ' 外观', obj.variant, [0, 4]);
    }
    return scene;
  }
  function study(scene) {
    validate(scene);
    const { task, seed, params: p } = scene;
    check(!p.night, '实验参数无法表示夜间。请先关闭夜间模式，或导出完整场景。');
    return validateStudy({ task, count: p.count, density: p.density, light: p.light,
      wind: p.wind, direction: p.direction, layout: p.layout, seconds: p.seconds, rounds: p.rounds, seed });
  }

  // Each random stream has an independent key. Changing tree count will not reshuffle buildings.
  function stream(seed, key) {
    let state = (seed ^ Math.imul(key, 0x9e3779b9)) >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const round = n => Math.round(n * 100) / 100 || 0;
  function object(kind, i, x, y, z, w, d, h, variant) {
    return { id: idFor(kind, i), kind, x: round(x), y: round(y), z, w, d, h, yaw: 0, variant };
  }
  function buildings(scene, output, roadOuter) {
    const p = scene.params;
    const rank = stream(scene.seed, 1), style = stream(scene.seed, 2);
    const pitch = 25 + p.spacing;
    const slots = [];
    // Reserve a park outside each road. The nearest facade stays outside the bridge corridor.
    for (const east of [-1, 1]) for (const north of [-1, 1]) {
      for (let x = roadOuter + 54; x <= 287.5; x += pitch) {
        for (let y = 36; y <= 317.5; y += pitch) {
          const focus = (x - roadOuter - 54) / 180 + (y - 36) / 260;
          const bias = scene.task === 3 && east < 0 ? 0.62 : 0;
          slots.push({ x: east * x, y: north * y, rank: rank() + focus * [0, 0.55, 1.45][p.density - 1] + bias });
        }
      }
    }
    slots.sort((a, b) => a.rank - b.rank);
    let delta = 0;
    for (let i = 0; i < p.buildingCount; i++) {
      if (i % 2 === 0) delta = Math.round((style() * 0.36 + 0.09) * p.buildingHeight);
      const h = p.buildingHeight + (i % 2 === 0 ? delta : -delta);
      const size = () => 12 + Math.floor(style() * 14);
      output.push(object('building', i, slots[i].x, slots[i].y, 3, size(), size(), h, Math.floor(style() * 5)));
    }
  }
  function trees(scene, output, bank, roadOuter) {
    const p = scene.params;
    const rank = stream(scene.seed, 3), style = stream(scene.seed, 4);
    const shore = [], park = [];
    for (const east of [-1, 1]) for (const north of [-1, 1]) {
      for (let y = 25; y <= 327; y += 5.65) {
        shore.push({ x: east * (4.6 + rank() * 1.5), y: north * (y + rank() * 0.7), rank: rank() });
      }
      for (let col = 0; col < 4; col++) for (let y = 25; y <= 324; y += 8) {
        park.push({ x: east * (6 + col * 9 + rank() * 2), y: north * (y + rank() * 2), rank: rank() });
      }
    }
    for (const slots of [shore, park]) slots.sort((a, b) => a.rank - b.rank);
    let a = 0, b = 0;
    for (let i = 0; i < p.treeCount; i++) {
      const onBank = p.treeLayout === 'bank' || (p.treeLayout === 'mixed' && i % 2 === 0);
      const slot = onBank ? shore[a++] : park[b++];
      const x = Math.sign(slot.x) * (onBank ? bank : roadOuter) + slot.x;
      const size = round(2.8 + style() * 1.9);
      output.push(object('tree', i, x, slot.y, 3, size, size, round(5 + style() * 6), Math.floor(style() * 5)));
    }
  }
  function lamps(scene, output, bank) {
    const style = stream(scene.seed, 5);
    for (let i = 0; i < scene.params.obstacleCount; i++) {
      const east = i % 2 ? -1 : 1, north = i % 4 < 2 ? -1 : 1;
      const y = north * (28 + 60 * Math.floor(i / 4) + style() * 12);
      output.push(object('obstacle', i, east * (bank + 10.5), y, 3, 0.5, 0.5, round(7 + style() * 3), Math.floor(style() * 5)));
    }
  }
  function drones(p, output) {
    for (let i = 0; i < p.count; i++) {
      const offset = i - (p.count - 1) / 2;
      let x = 21 * offset, y = i % 2 ? 3 : -3;
      if (p.formation === 'arc') y = 2.2 * offset * offset - 9;
      if (p.formation === 'grid') {
        const cols = Math.ceil(p.count / 2);
        const rowSize = i < cols ? cols : p.count - cols;
        x = (i % cols - (rowSize - 1) / 2) * 26;
        y = i < cols ? -12 : 12;
      }
      output.push(object('drone', i, x + p.groupX, y + p.groupY, p.altitude, 1.8, 1.8, 0.65, i % 5));
    }
  }
  function rebuild(scene) {
    inputs(scene);
    const p = scene.params, bank = p.waterWidth / 2, roadOuter = bank + 12 + p.roadWidth;
    const output = [];
    buildings(scene, output, roadOuter);
    trees(scene, output, bank, roadOuter);
    lamps(scene, output, bank);
    drones(p, output);
    scene.objects = output;
    return scene;
  }
  function preset(scene, level) {
    field('level', level, [1, 3]);
    field('task', scene.task, studySpec.task);
    const previous = scene.params || {};
    const i = level - 1, t = scene.task;
    scene.level = level;
    scene.params = {
      buildingCount: [[15, 36, 66], [3, 9, 16], [22, 49, 78], [10, 29, 52]][t][i],
      density: level, buildingHeight: [28, 18, 44, 33][t] + 9 * (level - 2), spacing: [15, 9, 4][i],
      bridgeHeight: 18, bridgeWidth: 20, treeCount: [[54, 116, 166], [119, 161, 198], [38, 84, 132], [36, 88, 146]][t][i],
      treeLayout: ['mixed', 'park', 'bank', 'mixed'][t], roadWidth: [12, 8, 16, 10][t],
      waterWidth: [100, 54, 132, 80][t], obstacleCount: [2, 6, 15][i],
      light: [0, 0, 2][i], night: false, brightness: [94, 100, 115][i], sun: [128, 142, 114][i],
      waterGlint: [12, 42, 84][i], glassGlint: [10, 30, 76][i], fog: [0, 8, 30][i], weather: 'clear',
      wind: [1, 3, 8][i], direction: 90, count: [5, 6, 7][i], formation: ['line', 'grid', 'arc', 'line'][t],
      groupX: [0, 54, 0, -12][t], groupY: [-25, -68, -54, -75][t], altitude: [32, 68, 44, 46][t],
      labels: true, layout: previous.layout ?? 'B', seconds: previous.seconds ?? 15, rounds: previous.rounds ?? 6
    };
    if(scene.schemaVersion==='1.1')Object.assign(scene.params,environment(scene.params));
    return rebuild(scene);
  }
  function create(task = 0, level = 2) {
    return preset({ schemaVersion: '1.0', generatorVersion: '1.0', sceneId: uid(), name: names[task],
      task, level, seed: 17, coordinateFrame: { ...coordinateFrame }, units: { ...units },
      bounds: { ...bounds }, assets: [asset], params: {}, objects: [] }, level);
  }
  const api = Object.freeze({ create, preset, rebuild, validate, study, validateStudy, uid, spec,
    environmentSpec, environment, effects, windAt, setParam });
  root.SceneModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
