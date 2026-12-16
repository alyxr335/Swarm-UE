'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const H = require('./hierarchy.js');

function fleet() {
  return Array.from({length:96},(_,i)=>{
    const groupId='ABCD'[Math.floor(i/24)], j=i%24;
    return {id:String(i+1), groupId, squadId:groupId+'-'+(1+Math.floor(j/6)), taskStatus:'idle',
      mapX:800+((i%48>=24?1050:-1050)+Math.cos(j*Math.PI/12)*(420+j%6*25))*1600/13326,
      mapY:533.5-((i<48?750:-750)+Math.sin(j*Math.PI/12)*(280+j%4*20))*1067/8884};
  });
}
test('zoom changes only the displayed partitions, never observation membership',()=>{
  const vehicles=fleet(), original=structuredClone(vehicles);
  const views=[['fleet',.8,1],['group',1,4],['squad',2.2,16],['vehicle',5,96]];
  for (const [level,zoom,count] of views) {
    const markers=H.clusters(vehicles,H.levelFor(zoom),zoom*.75);
    assert.equal(markers.length,count,level);
    assert.deepEqual(markers.flatMap(m=>m.members.map(v=>v.id)).sort(),vehicles.map(v=>v.id).sort());
    const selected=markers.find(m=>m.members.some(v=>v.id==='19'));
    assert.equal(selected.name,({fleet:'全编队',group:'A',squad:'A-4',vehicle:'19'})[level]);
  }
  assert.deepEqual(vehicles,original);
});
test('small zoom oscillations do not split and remerge symbols',()=>{
  let level='group';
  for (const z of [1.59,1.61,1.6,1.58,1.63]) assert.equal(level=H.levelFor(z,level),'group');
  assert.equal(H.levelFor(1.65,level),'squad');
  assert.equal(H.levelFor(1.59,'squad'),'squad');
  assert.equal(H.levelFor(.65,'vehicle'),'fleet');
  assert.equal(H.levelFor(5,'fleet'),'vehicle');
});
test('splitting a distant member does not move it to a nearby unrelated group',()=>{
  const v=fleet();
  v[0]={...v[0],mapX:v[33].mapX,mapY:v[33].mapY};
  const rows=H.clusters(v,'group',.9);
  assert.equal(rows.length,5);
  assert.equal(rows.filter(r=>r.name==='A').length,2);
  assert.equal(rows.find(r=>r.members.includes(v[0])).members.length,1);
  const near=H.clusters([v[0],v[33]],'vehicle',.8);
  assert.equal(near.length,2);
  const same=[v[0],{...v[1],mapX:v[0].mapX+2,mapY:v[0].mapY}];
  assert.equal(H.clusters(same,'vehicle',3).length,1);
  assert.equal(H.clusters(same,'vehicle',8).length,2);
});
test('two severities and three events on one member affect one aircraft',()=>{
  const f=fleet(), telemetry=new Map(f.map(v=>[v.id,'live']));
  telemetry.set('19','lost');
  const result=H.summary(f,telemetry,new Map([['19',[
    {type:'link',severity:'P1'}, {type:'link',severity:'P1'}, {type:'position',severity:'P2'}
  ]]]));
  assert.equal(result.affected,1);
  assert.equal(result.events,3);
  assert.equal(result.live,95);
  assert.equal(result.severity,1);
  assert.deepEqual(result.issues.map(x=>[x.type,x.ids.size]),[['link',1],['position',1]]);
  assert.equal(result.percent,null);
});
test('never show fabricated percentage for pending, mixed or stale telemetry',()=>{
  const telemetry=new Map([['1','live'],['2','live']]);
  const members=fleet().slice(0,2).map((v,i)=>({...v,executionId:'a',taskStatus:'executing',progressPct:20+20*i}));
  const result=()=>H.summary(members,telemetry,new Map());
  assert.equal(result().percent,30);
  members[0].executionId='b';
  assert.equal(result().percent,null);
  members[0].executionId='a';telemetry.set('2','stale');
  assert.equal(result().percent,null);
  telemetry.set('1','lost');
  assert.equal(result().phase,'状态未知');
});
test('labels avoid points, overlay controls and edges; hide instead of covering the anchor',()=>{
  const size={w:560,h:380},point={x:247,y:150};
  const obstacles=[{x:260,y:80,w:158,h:200},{x:0,y:130,w:235,h:90}];
  const placed=H.placeLabel(point,size,obstacles,104,30,18);
  assert.ok(placed && placed.y<130);
  assert.equal(H.placeLabel(point,size,[{x:0,y:0,w:560,h:380}],104,30,18),undefined);
  const tip=H.placeTip({x:542,y:365},size,[{x:380,y:210,w:180,h:155,weight:10000}],220,100);
  assert.ok(tip.x>=0&&tip.y>=0&&tip.x+220<=560&&tip.y+100<=380);
  assert.ok(tip.x+220<=380 || tip.y+100<=210);
});
test('a zoom transition holds the anchor and ends exactly at the requested transform',()=>{
  const a={zoom:1,pan:{x:0,y:0}},b={zoom:3.7,pan:{x:-810,y:-540}};
  for(const t of [0,.2,.5,.8,1]) {
    const f=H.tweenView(a,b,t);
    assert.ok(Math.abs(300*f.zoom+f.pan.x-300)<1e-8);
    assert.ok(Math.abs(200*f.zoom+f.pan.y-200)<1e-8);
  }
  assert.deepEqual(H.tweenView(a,b,1),b);
});
