const test=require('node:test');
const assert=require('node:assert/strict');
const {decode,encode}=require('./study-import.js');
const {Run,detail,comparable,csv}=require('./study-model.js');
const preset=require('../docs/study-preset.json');
const scene=require('../docs/scenario.json');

test('the two handoff fixtures import in either order, preserving the scene seed separately',()=>{
  const a=decode([scene,preset]);
  assert.deepEqual(a,decode([preset,scene]));
  assert.deepEqual(a.scene,scene);
  assert.notEqual(scene.seed,a.preset.seed);
  assert.equal(a.scene.labPreview.objects.filter(o=>o.kind==='bridge').length,2);
  assert.deepEqual(decode([encode(a.preset,a.scene)]),a);
  assert.equal(decode([preset]).scene,null);
});
test('standalone, metadata-only and packaged scenarios retain the producer data',()=>{
  const doc={schemaVersion:1,sceneId:'s1',seed:200,studyPreset:preset,assets:['example.obj']};
  const {scene:s}=decode([doc]);
  const next={...preset,layout:'A',density:1};
  const out=decode([encode(next,s)]);
  assert.deepEqual(out.scene.assets,doc.assets);
  assert.equal(out.preset.layout,'A');assert.equal(out.scene.studyPreset.layout,'B');
  assert.equal(out.scene.labPreview,undefined);
});
test('invalid inputs cannot silently discard scene fields or reinterpret records',()=>{
  for(const data of [[],[[]],[{}],[null],[scene],[scene,scene],[preset,preset],[preset,scene,preset],
    [{...preset,objects:[]}],[{...preset,count:96}],[{...scene,sceneId:'=A1'},preset],
    [{...scene,task:1},preset],[{...scene,schemaVersion:'2'},preset],
    [{...scene,studyPreset:{...preset,layout:'A'}},preset]]){
    assert.throws(()=>decode(data));
  }
});
test('object validation rejects unsupported units of geometry, outliers and oversized layers',()=>{
  const view=scene.labPreview;
  for(const o of [{kind:'other'},{xM:241},{yM:-121},{depthM:0},{widthM:'1'},{yawDeg:Infinity}]){
    const labPreview={...view,objects:[{...view.objects[0],...o}]};
    assert.throws(()=>decode([{...scene,labPreview},preset]),/objects/);
  }
  for(const objects of [null,[],Array(1001).fill(view.objects[0])]){
    assert.throws(()=>decode([{...scene,labPreview:{...view,objects}},preset]));
  }
});
function experiment(layout){
  const run=new Run({...preset,layout,rounds:3},100,'test');
  const pick=otherZone=>run.current.aircraft.find(v=>
    v.id!==run.current.target&&(v.side!==run.current.zone)===otherZone).id;
  run.pause(120,'button');run.resume(1120);
  run.select(pick(true),1150,'key');run.submit(1200);
  run.select(pick(false),1300,'pointer');run.submit(1400);
  run.tick(16400);
  run.events[0].display={lower:[1366,820],upper:[1344,461],mode:'stacked',pixelRatio:1};
  return {...run.snapshot(),participant:'P01',scenario:scene};
}
test('cross-zone choices, same-zone errors, first selection and missed responses survive CSV',()=>{
  const r=experiment('A');
  assert.deepEqual(r.answers.map(a=>detail(r,a).choice),['otherZone','withinZone','miss']);
  assert.deepEqual(r.answers.map(a=>detail(r,a).firstSelectMs),[50,100,null]);
  const rows=csv([r]).split('\r\n');
  assert.match(rows[1],/P01,bridge-demo-01,1201,labPreview,otherZone,50,stacked$/);
  assert.match(rows[3],/miss,,stacked$/);
  const old={...r,participant:undefined,scenario:undefined};
  assert.match(csv([old]),/builtin/);
});
test('comparison requires matching ID, completed opposite layouts, displays, scene and stimuli',()=>{
  const a=experiment('A'),b=experiment('B');
  assert.ok(comparable(a,b));
  assert.ok(!comparable(a,a));
  for(const overrides of [{participant:''},{participant:'P02'},{status:'aborted'},{stimuli:[]},
    {config:{...b.config,wind:10}},{scenario:{...scene,seed:500}},{events:[{}]}]){
    assert.ok(!comparable(a,{...b,...overrides}));
  }
});
