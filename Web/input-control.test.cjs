const test=require('node:test'),assert=require('node:assert/strict');
const{PressLease}=require('./input-control.js');
const tick=()=>new Promise(r=>setImmediate(r));
test('release before acquire response never sends movement',async()=>{
 let resolveAcquire;const calls=[];const lease=new PressLease({send:p=>{calls.push(p);return p.action==='acquire'?new Promise(r=>resolveAcquire=r):Promise.resolve({status:'completed'})}});
 const started=lease.start({vehicleId:'19',sessionId:'s'},{eastMps:3,northMps:0,upMps:0});await tick();lease.stop();resolveAcquire({status:'completed',controlId:'c'});await started;
 assert.deepEqual(calls.map(p=>p.action),['acquire','release']);assert.equal(calls[1].vehicleId,'19');
});
test('inputs are serial; release invalidates old target while input is pending',async()=>{
 const calls=[];let finishInput;const lease=new PressLease({send:p=>{calls.push(p);if(p.action==='acquire')return Promise.resolve({status:'completed',controlId:'c'});if(p.action==='input')return new Promise(r=>finishInput=r);return Promise.resolve({status:'completed'})}});
 const started=lease.start({vehicleId:'47',sessionId:'s'},{eastMps:0,northMps:2,upMps:0});await tick();await tick();assert.equal(calls.filter(p=>p.action==='input').length,1);lease.stop('切机');finishInput({status:'completed'});await started;await tick();
 assert.deepEqual(calls.map(p=>p.action),['acquire','input','release']);assert.equal(calls[2].vehicleId,'47');assert.equal(lease.snapshot(),null);
});
test('renewal increments input sequence and failure stops lease',async()=>{
 const calls=[],timers=[];const lease=new PressLease({setTimer:f=>{timers.push(f);return timers.length},clearTimer:()=>{},send:async p=>{calls.push(p);return p.action==='acquire'?{status:'completed',controlId:'c'}:p.action==='input'&&p.inputSeq===2?{status:'failed'}:{status:'completed'}}});
 await lease.start({vehicleId:'19',sessionId:'s'},{eastMps:1,northMps:0,upMps:0});await timers.shift()();await tick();assert.deepEqual(calls.filter(p=>p.action==='input').map(p=>p.inputSeq),[1,2]);assert.equal(calls.at(-1).action,'release');assert.equal(lease.snapshot(),null);
});
test('new press waits for cancelled late acquire to be released',async()=>{
 let resolveAcquire;const calls=[];const lease=new PressLease({send:p=>{calls.push(p);if(p.action==='acquire'&&p.vehicleId==='19')return new Promise(r=>resolveAcquire=r);return Promise.resolve(p.action==='acquire'?{status:'completed',controlId:'new'}:{status:'completed'})},setTimer:()=>1,clearTimer:()=>{}});
 const first=lease.start({vehicleId:'19',sessionId:'s'},{eastMps:1,northMps:0,upMps:0});await tick();lease.stop();const next=lease.start({vehicleId:'20',sessionId:'s'},{eastMps:1,northMps:0,upMps:0});await tick();assert.equal(calls.length,1);resolveAcquire({status:'completed',controlId:'old'});await first;await next;
 assert.deepEqual(calls.map(p=>p.action+':'+p.vehicleId),['acquire:19','release:19','acquire:20','input:20']);await lease.stop();
});
test('browser timer receiver stays global; release clears UI-owned lease',async()=>{
 const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout,calls=[];
 globalThis.setTimeout=function(callback,delay){assert.equal(this,globalThis,'Window timer requires its global receiver');calls.push(['set',delay]);return 91};
 globalThis.clearTimeout=function(id){assert.equal(this,globalThis,'Window clearTimer requires its global receiver');calls.push(['clear',id])};
 try{
  const lease=new PressLease({send:async p=>p.action==='acquire'?{status:'completed',controlId:'browser-token'}:{status:'completed'}});
  await lease.start({vehicleId:'19',sessionId:'s'},{eastMps:3,northMps:0,upMps:0});assert.equal(lease.snapshot().inputSeq,1);await lease.stop('pointerup');assert.equal(lease.snapshot(),null);assert.deepEqual(calls,[['set',125],['clear',91]]);
 }finally{globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear}
});
