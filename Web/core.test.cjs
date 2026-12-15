const assert=require('node:assert/strict');
const {test}=require('node:test');
const C=require('./core.js');
const now=1796603528000;
test('telemetry age and media age remain independent',()=>{
  const v={linkState:'connected',telemetryAt:now-50};
  assert.equal(C.telemetryStatus(v,now).kind,'live');
  assert.equal(C.mediaStatus({frameSeq:10,capturedAt:now-6000},now).kind,'frozen');
  assert.equal(C.telemetryStatus({...v,telemetryAt:now-6000},now).kind,'lost');
  assert.equal(C.mediaStatus({frameSeq:11,capturedAt:now-100},now).kind,'live');
});
test('first frame absence never reports live',()=>{
  assert.equal(C.mediaStatus(null,now).kind,'missing');
  assert.equal(C.mediaStatus({frameSeq:null,capturedAt:now},now).kind,'missing');
});
test('reconnection waits for a source sequence advance',()=>{
  const last={frameSeq:5,capturedAt:now-100,sessionId:'s1',cameraId:'19',vehicleId:'19'};
  assert.equal(C.acceptFrame(last,{...last},'s1','19'),false);
  assert.equal(C.acceptFrame(last,{...last,frameSeq:6,capturedAt:now},'s1','19'),true);
  assert.equal(C.mediaStatus({...last,waitingForAdvance:true},now).kind,'frozen');
});
test('old sessions, mismatched channels and backward time rejected',()=>{
  const old={frameSeq:5,capturedAt:now,sessionId:'s1',cameraId:'19',vehicleId:'19'};
  assert.equal(C.acceptFrame(old,{...old,sessionId:'s0',frameSeq:10},'s1','19'),false);
  assert.equal(C.acceptFrame(old,{...old,cameraId:'20',frameSeq:10},'s1','19'),false);
  assert.equal(C.acceptFrame(old,{...old,frameSeq:6,capturedAt:now-1},'s1','19'),false);
});
test('primary may restart its sequence when the observed aircraft changes',()=>{
  const previous={frameSeq:50,capturedAt:now,sessionId:'s1',cameraId:'primary',vehicleId:'19'};
  assert.equal(C.acceptFrame(previous,{...previous,vehicleId:'20',frameSeq:1},'s1','primary'),true);
});
test('frame metadata must include valid sequence, timestamp and session',()=>{
  const headers=new Headers({'X-Frame-Sequence':'3','X-Captured-At':String(now),'X-Session-Id':'s1','X-Vehicle-Id':'19','X-Camera-Id':'19'});
  assert.equal(C.readFrameHeaders(headers).frameSeq,3);
  assert.throws(()=>C.readFrameHeaders(new Headers({'X-Frame-Sequence':'1'})));
});
test('warning ranking respects priority then score and stable aircraft id',()=>{
  const sorted=C.sortedAlerts([{id:'a',vehicleId:'19',severity:'P2',disposalPriority:70},{id:'b',vehicleId:'47',severity:'P1',disposalPriority:95},{id:'c',vehicleId:'9',severity:'P2',disposalPriority:70}]);
  assert.deepEqual(sorted.map(x=>x.id),['b','c','a']);
});
test('plan rejects incomplete or out-of-bounds drafts',()=>{
  const valid={vehicleIds:['19'],points:[{mapX:20,mapY:30,aglM:80},{mapX:30,mapY:40,aglM:80}],polygon:[]};
  assert.equal(C.validatePlan(valid),'');
  assert.notEqual(C.validatePlan({...valid,vehicleIds:[]}), '');
  assert.notEqual(C.validatePlan({...valid,points:valid.points.slice(0,1)}),'');
  assert.notEqual(C.validatePlan({...valid,polygon:[{mapX:1,mapY:2},{mapX:3,mapY:4}]}),'');
  assert.notEqual(C.validatePlan({...valid,points:[{mapX:1601,mapY:20,aglM:80},valid.points[1]]}),'');
});
test('observation scope differs from the focused camera aircraft',()=>{
  const vehicles=[{id:'1',groupId:'A',squadId:'A-1'},{id:'2',groupId:'A',squadId:'A-1'},{id:'3',groupId:'A',squadId:'A-2'},{id:'4',groupId:'B',squadId:'B-1'}];
  const data={vehicles,selectedVehicleId:'1',selectedVehicleIds:['1','2']};
  assert.deepEqual(C.observationIds(data),['1','2']);
  assert.equal(C.observationLabel(data),'A-1 分队 · 2 架');
  assert.equal(C.observationLabel({...data,selectedVehicleIds:['1','2','3']}),'A 任务群 · 3 架');
  assert.equal(C.observationLabel({...data,selectedVehicleIds:['1','2','3','4']}),'全部集群 · 4 架');
  assert.equal(C.observationLabel({...data,selectedVehicleIds:['1']}),'单机 · 1 架');
  assert.deepEqual(C.observationIds({...data,selectedVehicleIds:['1','1','missing']}),['1']);
});
test('FPS waits for at least three source frames spanning one second',()=>{
  assert.equal(C.measuredFps([0,220]),null);
  assert.equal(C.measuredFps([0,220,440]),null);
  assert.equal(C.measuredFps([0,500,1000]),2);
  assert.equal(C.measuredFps([0,250,500,750,1000]),4);
});
