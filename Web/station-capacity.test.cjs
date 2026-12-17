const assert=require('node:assert/strict'),test=require('node:test');
const F=require('./station-flow'),C=require('./station-core');
const fleet=Array.from({length:20},(_,i)=>({id:String(i+1),mapX:320+i,mapY:300+i,aglM:80+i,flightState:'hover',online:true}));
const ids=fleet.map(v=>v.id);
function seed(){
  const node=F.create('route',1,['1']);
  node.points=[{mapX:325,mapY:305,aglM:80},{mapX:329,mapY:312,aglM:80}];return node;
}
test('20 independent copies preserve per-member offsets and do not mutate original',()=>{
  const node=seed(),result=F.replicate([node],1,fleet,ids);
  assert.equal(result.nodes.length,20);
  assert.deepEqual(result.nodes[19].points[1],{mapX:348,mapY:331,aglM:99});
  assert.equal(node.points[1].aglM,80);
  const joined=F.compose(result.nodes,'join',20,ids);
  assert.deepEqual(joined.nodes.at(-1).vehicleIds,ids);
  assert.equal(joined.nodes.at(-2).dependsOn.length,20);
  assert.match(F.reviewSummary(joined.nodes),/20 条并行航线.*3 秒.*20 架共同返航/);
  assert.throws(()=>F.compose(result.nodes,'independent',20,ids),/32/);
  assert.throws(()=>F.compose(joined.nodes,'join',22,ids),/保留/);
});
test('offline or out of bounds plan fails the complete batch',()=>{
  const broken=structuredClone(fleet);
  broken[9].online=false;assert.throws(()=>F.replicate([seed()],1,broken,ids),/U10/);
  broken[9].online=true;broken[9].mapX=1598;
  assert.throws(()=>F.replicate([seed()],1,broken,ids),/越界/);
});
test('explicit subset survives rebind, missing prior members reported',()=>{
  const nodes=F.compose(F.replicate([seed()],1,fleet,ids.slice(0,2)).nodes,'join',2,ids).nodes;
  nodes[0].vehicleIds=['4'];F.sync(nodes);
  assert.deepEqual(nodes.at(-1).vehicleIds,['2','4']);
  const home=nodes.at(-1);home.inherit=false;home.vehicleIds=['4'];F.sync(nodes);
  assert.match(F.differences(nodes)[0],/U2/);
  assert.doesNotMatch(F.reviewSummary(nodes),/共同返航/);
  assert.deepEqual(home.vehicleIds,['4']);
});
test('serial and independent templates honor correct dependencies',()=>{
  const routes=F.replicate([seed()],1,fleet,ids.slice(0,3)).nodes;
  const serial=F.compose(routes,'serial',3,ids).nodes,each=F.compose(routes,'independent',3,ids).nodes;
  assert.deepEqual(serial.at(-1).vehicleIds,ids.slice(0,3));
  assert.equal(F.topology(serial).depth.get('N4'),3);
  serial[0].vehicleIds=['5'];F.sync(serial);
  assert.deepEqual(serial.at(-1).vehicleIds,['2','3','5']);
  assert.deepEqual(F.differences(serial),[]);
  serial.at(-1).inherit=false;serial.at(-1).vehicleIds=['2','3'];F.sync(serial);
  assert.match(F.differences(serial)[0],/U5/);
  assert.deepEqual(each.at(-1).dependsOn,['N3']);
  assert.equal(each.length,6);
});
test('frozen A assets match the normalized control snapshot from 71d95e0 with remapped page links',()=>{
  const fs=require('node:fs'),crypto=require('node:crypto');
  const files=fs.readdirSync(__dirname).filter(n=>/^station-a[.-]/.test(n)).sort();
  assert.equal(files.length,9);
  const hash=crypto.createHash('sha256');
  for(const file of files)hash.update(fs.readFileSync(__dirname+'/'+file,'utf8').replaceAll('\r',''));
  assert.equal(hash.digest('hex'),'6bead513d6a8e7dca0a442ae0124fa3c1ffa1b71957e671a0d82bd366e9220ca');
});
