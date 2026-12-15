const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('./review-model.js');
const vs=[{id:'19'},{id:'47'}];
const alerts=[{vehicleId:'47',severity:'P1'},{vehicleId:'47',severity:'P2'},{vehicleId:'65',severity:'P2'}];
test('two events and stale telemetry count one affected member',()=>{
  const s=R.summary(vs,alerts,v=>v.id==='47');
  assert.equal(s.events.length,2);assert.equal(s.affected.size,1);assert.equal(s.high.size,1);
});
test('loss of telemetry is visible even without alerts',()=>{
  assert.equal(R.summary(vs,[],()=>true).high.size,2);
});
test('no implicit zero or mixed-task group progress',()=>{
  assert.equal(R.summary(vs,[],()=>false).progress,null);
  const running=vs.map((v,i)=>({...v,taskStatus:'executing',executionId:'run',progressPct:i*50}));
  assert.equal(R.summary(running,[],()=>false).progress,25);
  running[1].executionId='second';assert.equal(R.summary(running,[],()=>false).progress,null);
});
test('zoom hysteresis preserves level on both boundaries',()=>{
  assert.equal(R.level(1.55,'group'),'group');assert.equal(R.level(1.55,'squad'),'squad');
  assert.equal(R.level(3,'vehicle'),'vehicle');assert.equal(R.level(3,'squad'),'squad');
  assert.equal(R.level(4,'group'),'vehicle');assert.equal(R.level(1,'vehicle'),'group');
});
test('a join follows both branches regardless of input order',()=>{
  const t=R.topology([{id:'c',dependsOn:['a','b']},{id:'b',dependsOn:[]},{id:'a',dependsOn:[]}]);
  assert.equal(t.cols.length,2);assert.equal(t.cols[1][0].id,'c');assert.equal(t.invalid.size,0);
});
test('cycles and missing parents remain visible as invalid',()=>{
  const t=R.topology([{id:'c',dependsOn:['z']},{id:'a',dependsOn:['b']},{id:'b',dependsOn:['a']}]);
  assert.equal(t.invalid.size,3);assert.equal(t.cols[0].length,3);
});
test('selected label leaves space for its neighbour',()=>{
  const p=R.place([{id:'19',x:0,y:0,rank:3},{id:'20',x:30,y:0,rank:1}]);
  assert.equal(p.size,2);const a=p.get('19'),b=p.get('20');
  assert.ok(a.dy+38<=b.dy||b.dy+16<=a.dy||a.dx+92<=30+b.dx||51+b.dx<=a.dx);
});
