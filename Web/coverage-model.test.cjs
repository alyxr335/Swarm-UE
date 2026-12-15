const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('./coverage-model.js');

const NOW=1800000000000;
const FRAME={widthM:1600,heightM:1067};
const near=(actual,expected,tolerance=1e-6)=>assert.ok(
  Math.abs(actual-expected)<=tolerance,
  `${actual} differs from ${expected} by more than ${tolerance}`
);
const vehicle=(id,x,y,extra={})=>({
  id:String(id),groupId:'A',mapX:x,mapY:y,aglM:80,
  telemetryAt:NOW-100,linkState:'connected',...extra
});
function buildGroup(vehicles,radius=200,frame=FRAME){
  const result=M.build(vehicles,frame,NOW,radius);
  assert.equal(result.error,null);
  assert.equal(result.groups.length,1);
  assert.equal(result.groups[0].error,null);
  return result.groups[0];
}

test('separated footprints remain separate; overlap merges with the analytic lens area',()=>{
  const separated=buildGroup([vehicle(1,300,400),vehicle(2,1000,400)]).geometry;
  assert.equal(separated.outerLoopCount,2);
  assert.equal(separated.holeCount,0);
  near(separated.area,2*Math.PI*200**2);

  const merged=buildGroup([vehicle(1,300,400),vehicle(2,600,400)]).geometry;
  const r=200,d=300;
  const intersection=2*r*r*Math.acos(d/(2*r))-.5*d*Math.sqrt(4*r*r-d*d);
  assert.equal(merged.outerLoopCount,1);
  assert.equal(merged.holeCount,0);
  near(merged.area,2*Math.PI*r*r-intersection);
  assert.ok(merged.area<separated.area);
});

test('three overlapping footprints preserve an uncovered central hole',()=>{
  const side=180,triangleHeight=side*Math.sqrt(3)/2;
  const group=buildGroup([
    vehicle(1,500,400),vehicle(2,500+side,400),
    vehicle(3,500+side/2,400+triangleHeight)
  ],100);
  const center={x:500+side/2,y:400+triangleHeight/3};
  assert.ok(group.live.every(c=>Math.hypot(center.x-c.x,center.y-c.y)>c.r));
  assert.equal(group.geometry.outerLoopCount,1);
  assert.equal(group.geometry.holeCount,1);
  assert.equal(group.geometry.fillRule,'evenodd');
  assert.ok(group.geometry.loops.some(loop=>loop.isHole&&loop.signedArea<0));
  assert.ok(group.geometry.area<3*Math.PI*100**2);
});

test('moving a perimeter aircraft updates the boundary instead of reusing a group template',()=>{
  const before=buildGroup([vehicle(1,300,400),vehicle(2,600,400)]).geometry;
  const after=buildGroup([vehicle(1,300,400),vehicle(2,650,440)]).geometry;
  assert.notEqual(after.path,before.path);
  near(after.bounds.maxX-before.bounds.maxX,50);
  near(after.bounds.maxY-before.bounds.maxY,40);
  assert.ok(after.area>before.area);
});

test('moving an aircraft within already-covered interior does not invent extra area',()=>{
  const perimeter=[
    vehicle(1,650,500),vehicle(2,950,500),
    vehicle(3,800,350),vehicle(4,800,650)
  ];
  const original=buildGroup(perimeter).geometry;
  const withCenter=buildGroup([...perimeter,vehicle(5,800,500)]).geometry;
  const centerMoved=buildGroup([...perimeter,vehicle(5,820,510)]).geometry;
  near(withCenter.area,original.area);
  near(centerMoved.area,original.area);
  assert.deepEqual(centerMoved.bounds,original.bounds);
  assert.equal(centerMoved.path,original.path);
});

test('invalid, grounded, stale and lost aircraft never inflate current coverage',()=>{
  const vehicles=[
    vehicle(1,300,400),
    vehicle(2,900,400,{telemetryAt:NOW-3000}),
    vehicle(3,1100,400,{telemetryAt:NOW-6000}),
    vehicle(4,1300,400,{linkState:'lost'}),
    vehicle(5,NaN,400),
    vehicle(6,900,500,{aglM:0}),
    vehicle(7,900,500,{aglM:NaN}),
    vehicle(8,900,500,{aglM:-10}),
    vehicle(9,900,undefined)
  ];
  const result=M.build(vehicles,FRAME,NOW,200);
  const group=result.groups[0];
  assert.equal(result.contributorCount,1);
  assert.equal(result.excludedCount,8);
  assert.equal(group.members.length,9);
  assert.deepEqual(group.live.map(c=>c.id),['1']);
  assert.deepEqual(group.stale.map(c=>c.id),['2','3','4']);
  assert.equal(group.unavailable.length,5);
  assert.equal(group.geometry.circleCount,1);
  near(group.geometry.area,Math.PI*200**2);
  assert.deepEqual(group.geometry.bounds,{minX:100,minY:200,maxX:500,maxY:600,width:400,height:400});
});

test('global disconnection excludes even recent cached telemetry from the live union',()=>{
  const result=M.build([vehicle(1,300,400),vehicle(2,600,400)],FRAME,NOW,200,false);
  assert.equal(result.contributorCount,0);
  assert.equal(result.excludedCount,2);
  assert.equal(result.groups[0].live.length,0);
  assert.equal(result.groups[0].stale.length,2);
  assert.equal(result.groups[0].geometry.path,'');
  assert.equal(result.groups[0].geometry.area,0);
  assert.equal(result.groups[0].geometry.bounds,null);
});

test('nonuniform map dimensions are converted independently before metric union',()=>{
  const group=buildGroup([vehicle(1,200,100),vehicle(2,400,100)],150,{widthM:3200,heightM:3201});
  assert.deepEqual(group.live.map(({x,y,r})=>({x,y,r})),[
    {x:400,y:300,r:150},{x:800,y:300,r:150}
  ]);
  assert.equal(group.geometry.outerLoopCount,2);
  near(group.geometry.area,2*Math.PI*150**2);
  assert.deepEqual(group.geometry.bounds,{minX:250,minY:150,maxX:950,maxY:450,width:700,height:300});
});

test('default radius is 450 metres and radius changes area quadratically for one aircraft',()=>{
  const vehicles=[vehicle(1,800,500)];
  const defaultResult=M.build(vehicles,FRAME,NOW);
  assert.equal(defaultResult.groups[0].live[0].r,450);
  near(defaultResult.groups[0].geometry.area,Math.PI*450**2);
  const small=buildGroup(vehicles,150).geometry;
  const large=buildGroup(vehicles,900).geometry;
  near(large.area/small.area,36);
  near(large.bounds.width,1800);
  near(large.bounds.height,1800);
});

test('translation preserves topology and area while translating the boundary',()=>{
  const vehicles=[vehicle(1,300,300),vehicle(2,500,300),vehicle(3,400,480)];
  const translated=vehicles.map(v=>({...v,mapX:v.mapX+200,mapY:v.mapY+120}));
  const before=buildGroup(vehicles,150).geometry,after=buildGroup(translated,150).geometry;
  near(after.area,before.area);
  assert.equal(after.outerLoopCount,before.outerLoopCount);
  assert.equal(after.holeCount,before.holeCount);
  near(after.bounds.minX-before.bounds.minX,200);
  near(after.bounds.maxX-before.bounds.maxX,200);
  near(after.bounds.minY-before.bounds.minY,120);
  near(after.bounds.maxY-before.bounds.maxY,120);
});

test('different task groups cannot bridge one another or share one cached shape',()=>{
  const result=M.build([
    vehicle(1,300,400),vehicle(2,600,400),
    vehicle(3,800,400,{groupId:'B'}),vehicle(4,1400,400,{groupId:'B'})
  ],FRAME,NOW,200);
  assert.equal(result.groups.length,2);
  const a=result.groups.find(g=>g.id==='A'),b=result.groups.find(g=>g.id==='B');
  assert.equal(a.geometry.outerLoopCount,1);
  assert.equal(b.geometry.outerLoopCount,2);
  assert.notEqual(a.geometry.path,b.geometry.path);
  assert.deepEqual(a.members.map(v=>v.id),['1','2']);
  assert.deepEqual(b.members.map(v=>v.id),['3','4']);
});

test('invalid metric frames and radius fail explicitly instead of drawing a fallback hull',()=>{
  for(const frame of [undefined,{widthM:0,heightM:1067},{widthM:1600,heightM:NaN}]){
    const result=M.build([vehicle(1,300,400)],frame,NOW);
    assert.ok(result.error);
    assert.equal(result.groups.length,0);
  }
  for(const radius of [0,-1,NaN,Infinity]){
    assert.ok(M.build([vehicle(1,300,400)],FRAME,NOW,radius).error);
  }
});
