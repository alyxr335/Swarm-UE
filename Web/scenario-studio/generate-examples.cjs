'use strict';

// Run with Node.js from any directory. Only the six shipped template pairs are generated.
const fs = require('node:fs');
const path = require('node:path');
const model = require('./scene-config.js');
const templates = [
  ['bridge-simple', 0, 1],
  ['bridge-medium', 0, 2],
  ['bridge-complex', 0, 3],
  ['mapping', 1, 2],
  ['waterfront', 2, 2],
  ['arrival', 3, 2]
];

function generate() {
  for (const [sceneId, task, level] of templates) {
    const scene = model.create(task, level);
    scene.sceneId = sceneId;
    model.validate(scene);
    const study = model.study(scene);
    const dir = path.join(__dirname, 'presets', sceneId);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, data] of [['scenario.json', scene], ['study-preset.json', study]]) {
      fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2) + '\n', 'utf8');
    }
    console.log(sceneId + ' · ' + scene.objects.length + ' 个对象');
  }
}

if (require.main === module) generate();
