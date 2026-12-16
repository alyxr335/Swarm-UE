const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'plan-sync.js'),'utf8');
function setup(send=async()=>({appliedAt:150,status:'completed'})){
 const nodes={},actions={};function field(id){
   return nodes[id]??={id,classList:{toggle(){}},querySelector:()=>field('fixed'),
      addEventListener:(event,cb)=>actions[id]=cb}
 }
 field('planScope').value='selected';
 const context={window:{},document:{getElementById:field},clearTimeout,setTimeout};
 vm.runInNewContext(src,context);
 const state={points:[{mapX:111,mapY:222,aglM:75},{mapX:221,mapY:332,aglM:60}],polygon:[],planId:'test',data:{plans:[],sessionId:'s1',serverTime:100,selectedVehicleId:'7'}};
 const commandCalls=[];
 const controller=context.window.SwarmPlanSync.create({state,connected:()=>true,applied:()=>state.data.plans.find(p=>p.phase==='apply'),
    editor:{reset(){},mode(){}},collect:()=>({points:structuredClone(state.points),polygon:structuredClone(state.polygon),vehicleIds:[state.data.selectedVehicleId],planId:'test'}),
    validate:()=>'',refresh(){},log(){},receipt(){},command:async(t,p)=>{commandCalls.push(p.phase);return send(t,p)}});
 return {state,controller,field,actions,commandCalls}
}
const flush=()=>new Promise(r=>setImmediate(r));
test('an older poll does not invalidate a confirmed draft, a later divergent state does',async()=>{
 const {state,controller:c,actions,field}=setup();
 c.changed();actions.previewPlan();await flush();
 c.readback();c.update();assert(!field('applyPlan').disabled);
 state.data.serverTime=151;c.readback();c.update();
 assert(state.planDirty);assert(field('applyPlan').disabled);
});
test('new edits disable apply while an earlier preview is in flight',async()=>{
 let done;const {state,controller:c,actions,field}=setup(()=>new Promise(resolve=>done=resolve));
 c.changed();actions.previewPlan();await flush();state.points[0].mapX++;c.changed();
 done({appliedAt:150});await flush();assert(state.planDirty);assert(field('applyPlan').disabled);
});
test('a draft cancellation waits for a pending update and preserves the existing version',async()=>{
 let done;const {state,controller:c,actions,commandCalls}=setup((t,p)=>p.phase==='draft'?new Promise(resolve=>done=resolve):{appliedAt:152});
 state.data.plans=[{...c.payload(),phase:'apply',updatedAt:77}];c.readback();
 state.points[0].mapX++;c.changed();actions.previewPlan();await flush();actions.cancelPlan();done({appliedAt:150});await flush();
 assert.deepEqual(commandCalls,['draft','cancel']);assert.equal(state.planPhase,'applied');assert.equal(state.points[0].mapX,111);
});
test('applying a plan requires a matching state readback and freezes its selected members',async()=>{
 const {state,controller:c,actions}=setup();
 c.changed();actions.previewPlan();await flush();actions.applyPlan();await flush();
 assert.equal(c.appliedMatches(),false);
 state.data.selectedVehicleId='5';assert.deepEqual(Array.from(c.payload().vehicleIds),['7']);
 state.data.serverTime=167;state.data.plans=[{...c.payload(),phase:'apply',updatedAt:155}];c.readback();assert(c.appliedMatches());
 state.data.plans[0].updatedAt=156;assert.equal(c.appliedMatches(),false);
});
test('responses from a retired UE session do not alter the next one',async()=>{
 let done;const {state,controller:c,actions}=setup(()=>new Promise(r=>done=r));
 c.changed();actions.previewPlan();await flush();state.data.sessionId='s2';state.planPhase='empty';c.reset();done({appliedAt:154});await flush();assert.equal(state.planPhase,'empty');
});