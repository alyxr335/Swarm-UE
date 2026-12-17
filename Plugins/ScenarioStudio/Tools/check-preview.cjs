// Node 20+, only against a fresh opt-in -Offscreen -Evidence test instance.
'use strict'
const assert = require('node:assert/strict')
const model = require('../../../Web/scenario-studio/scene-config.js')
const server = process.argv.includes('--alternate') ? 'http://127.0.0.1:8767/studio/' : 'http://127.0.0.1:8766/studio/'
async function call(name,payload,status=200,origin) {
  const res=await fetch(server+name,{
    method:payload?'POST':'GET',body:payload?JSON.stringify(payload):undefined,
    headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},
    redirect:'error',signal:AbortSignal.timeout(15000)
  })
  const data=await res.json()
  assert.equal(res.status,status,JSON.stringify(data))
  return data
}
async function main(){
  const state=await call('state')
  assert.equal(state.product,'ScenarioStudio')
  assert.equal(state.ready,true)
  assert.equal(state.client,'','Start a fresh, unoccupied preview')
  await call('evidence',{})
  const client='check-'+Date.now()
  let revision=0
  function msg(scene){return {client,revision:++revision,scene,view:'default',playing:false,selected:'',compare:false}}
  for(let task=0;task<4;task++)for(let level=1;level<=3;level++){
    const scene=model.create(task,level)
    const data=await call('apply',msg(scene))
    assert.equal(data.task,task)
    assert.equal(data.revision,revision)
    assert.equal(data.displayCount,scene.params.count)
    assert.equal(data.objects,scene.objects.length)
    assert.equal(data.sceneId,scene.sceneId)
  }
  console.log('PASS 12 combinations of task and scene complexity')
  const medium=require('../../../Web/scenario-studio/presets/bridge-medium/scenario.json')
  const original=msg(medium)
  const base=await call('apply',original)
  await call('apply',original,400)
  await call('apply',msg(medium),400,'https://example.org')
  for(const edit of [
    s=>s.params.wind=13,s=>s.params.wind='3',s=>s.params.direction=360,
    s=>s.params.bridgeHeight=-1,s=>s.objects[1].id=s.objects[0].id,s=>s.objects[0].x=900,
    s=>s.objects.pop(),s=>s.seed=0,s=>s.assets=['/unknown'],s=>s.schemaVersion='0.1'
  ]){
    const scene=structuredClone(medium)
    edit(scene)
    await call('apply',msg(scene),400)
  }
  assert.deepEqual(await call('state'),base)
  console.log('PASS 10 malformed scenes, stale revision and foreign origin rejected without state changes')
  const adjusted=structuredClone(medium)
  adjusted.params.wind=12
  adjusted.params.direction=359
  adjusted.params.brightness=20
  adjusted.params.sun=1
  adjusted.params.glassGlint=99
  const env=await call('apply',msg(adjusted))
  for(const k of ['wind','direction','brightness','sun','glassGlint'])assert.equal(env[k],adjusted.params[k])
  assert.equal(env.bankRebuilds,base.bankRebuilds)
  assert.equal(env.bridgeRebuilds,base.bridgeRebuilds)
  adjusted.objects[0].x+=1
  const moved=await call('apply',msg(adjusted))
  assert.equal(moved.bankRebuilds,env.bankRebuilds+1)
  assert.equal(moved.bridgeRebuilds,env.bridgeRebuilds)
  console.log('PASS changing lighting and wind reuses geometry, object motion only rebuilds the banks')
  const ext=structuredClone(medium)
  const fields={waterLevelCm:120,currentCms:-200,wetness:45,rainRate:30,gust:8,sunElevation:3,visibilityM:120}
  for (const [k,v] of Object.entries(fields)) model.setParam(ext,k,v)
  model.setParam(ext,'weather','rain')
  const high=await call('apply',msg(ext))
  for (const [k,v] of Object.entries(fields)) assert.equal(high[k],v)
  assert.ok(Math.abs(base.clearanceM-high.clearanceM-1.2)<1e-5)
  assert.equal(high.rainActive,30)
  assert.ok(Math.abs(high.wetFraction-(1-Math.exp(-5)))<1e-5)
  assert.ok(Math.abs(high.transmission100-Math.pow(.05,100/120))<1e-5)
  for(const [k,v] of Object.entries({waterLevelCm:-61,currentCms:201,wetness:101,rainRate:-1,gust:9,sunElevation:86,visibilityM:49})){
    const invalid=structuredClone(ext)
    invalid.params[k]=v
    await call('apply',msg(invalid),400)
  }
  assert.deepEqual(await call('state'),high)
  console.log('PASS 1.1 water, rain, wetness and visibility effects, rejected 7 out-of-bounds values')
  await call('apply',msg(medium))
}
main().catch(err=>{console.error(err);process.exitCode=1})
