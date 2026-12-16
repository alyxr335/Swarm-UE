const test=require('node:test'),assert=require('node:assert/strict'),C=require('./station-core.js');
function sample(){
  return {source:'UE_LOCAL_SIMULATION',schemaVersion:1,sessionId:'test',serverTime:12500,
    vehicles:Array.from({length:96},(_,i)=>({id:String(i+1),linkState:'connected',flightState:'hover',
      taskStatus:'idle',mapX:600+i*2,mapY:500-i,telemetryAt:12500,aglM:115})),
    coordinateFrame:{widthM:16000,heightM:10670},executions:[],groupCommands:[]};
}
test('UE cohort limits and source are checked',()=>{
  const s=sample();
  assert.deepEqual(C.cohort(s,92,5),['92','93','94','95','96']);
  for(const args of [[1,4],[1,8],[91,7],[0,6]])assert.throws(()=>C.cohort(s,...args));
  assert.throws(()=>C.validate({...s,source:'OTHER'}));
  assert.deepEqual(C.channels(C.cohort(s,1,7),'6'),['6','1','2','3']);
});
test('independent closed inspection paths preserve starting offsets and stay in map bounds',()=>{
  const s=sample(),paths=s.vehicles.slice(0,7).map(v=>C.inspection(s,v));
  for(let i=0;i<paths.length;i++){
    const p=paths[i];assert.deepEqual(p[0],p.at(-1));
    for(let j=0;j<p.length;j++){
      assert.equal(p[j].mapX-paths[0][j].mapX,2*i);assert.equal(p[j].mapY-paths[0][j].mapY,i? -i:0);
    }
  }
  for(const bad of [{mapX:1599},{telemetryAt:10},{linkState:'lost'},{taskStatus:'paused'},{flightState:'route'}]){
    assert.throws(()=>C.inspection(s,{...s.vehicles[0],...bad}));
  }
});
test('pause cannot include an execution shared with an unselected member',()=>{
  const s=sample();
  const make=(status,kind,...ids)=>({kind,status,members:ids.map(vehicleId=>({vehicleId}))});
  s.executions=[make('executing','route','1'),make('executing','route','1','2'),make('paused','route','3'),make('executing','returnHome','1')];
  assert.deepEqual(C.targets(s,['1'],'pause'),[s.executions[0]]);
  assert.deepEqual(C.targets(s,['1','3'],'resume'),[s.executions[2]]);
});
test('UE receipts keep partial failures separate from request acceptance',()=>{
  const s=sample();
  s.groupCommands=[{groupCommandId:'g',status:'partial',results:[{vehicleId:'1',status:'completed'},{vehicleId:'2',status:'failed'}]}];
  assert.equal(C.receipt(s,{groupCommandId:'g',id:'2'}).status,'failed');
  assert.equal(C.receipt(s,{groupCommandId:'missing',id:'1'}).status,'unknown');
});
test('view changes count actual focal transitions and CSV retains action labels',()=>{
  const events=[{kind:'upper',focus:'1'},{kind:'upper',focus:'1'},{kind:'upper',focus:'2'},{kind:'confirm',action:'inspect'},{kind:'mark',mark:'ok'}];
  const stats=C.stats(events);
  assert.equal(stats.focusChanges,1);assert.equal(stats.operations,1);assert.equal(stats.marks,1);
  assert.match(C.csv({events}),/inspect/);
});
