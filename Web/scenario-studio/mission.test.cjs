'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('./scene-config.js');
const F=require('./mission.js');

test('四种任务三档预设可复现，排演不改原始机位、场景或十字段协议',()=>{
  const names=new Set();
  for(let task=0;task<4;task++)for(let level=1;level<=3;level++){
    const s=M.create(task,level), before=JSON.stringify(s), study=M.study(s);
    const m=F.plan(s);
    assert.deepEqual(m,F.plan(M.validate(JSON.parse(before))));
    assert.equal(m.tracks.length,level+4);
    assert.equal(m.duration,45);
    names.add(m.tracks[0].name);
    for(const [i,t] of m.tracks.entries()){
      assert.equal(t.id,'U0'+(i+1));
      assert(t.points.length>=3&&t.points.length<=8);
      for(const [x,y,z] of [...t.points,t.target]){
        assert(Math.abs(x)<=300&&Math.abs(y)<=330&&z>=0&&z<=200);
      }
    }
    for(let time=0;time<=45;time++){
      const tracks=F.sample(m,time);
      for(const t of tracks){
        const result=F.inspect(s,t,time);
        assert(result.clearance>1,JSON.stringify({task,level,time,id:t.id,result}));
        for(const value of [result.sunAngle,result.transmission,result.wind,t.speed,t.distance])
          assert(Number.isFinite(value));
        for(const other of tracks) if(t.id!==other.id)
          assert(Math.hypot(...t.pos.map((x,i)=>x-other.pos[i]))>5);
      }
    }
    assert.equal(JSON.stringify(s),before);
    assert.deepEqual(M.study(s),study);
  }
  assert.equal(names.size,4);
});

test('时钟按段平分，钳制起止时间，限时任务分批驻留',()=>{
  const m=F.plan(M.create()), a=m.tracks[0].points;
  assert.deepEqual(F.sample(m,-1)[0].pos,a[0]);
  assert.deepEqual(F.sample(m,99)[0].pos,a.at(-1));
  const mid=F.sample(m,45/8)[0];
  assert.deepEqual(mid.pos,a[0].map((n,i)=>(n+a[1][i])*.5));
  assert.equal(mid.distance,Math.hypot(...mid.pos.map((x,i)=>mid.target[i]-x)));
  assert.equal(mid.speed,Math.hypot(...a[1].map((x,i)=>x-a[0][i]))*4/45);
  const timed=F.plan(M.create(3,3));
  assert.deepEqual([0,27,33,40,45].map(t=>F.sample(timed,t).filter(o=>o.speed===0).length),[0,2,4,6,7]);
});

test('桥高、桥宽与河宽边界组合下，目标随结构改变，水尺固定，涨水减少机位净距',()=>{
  for(const h of [8,36])for(const w of [12,32])for(const river of [44,140]){
    const s=M.create(0,3);
    Object.assign(s.params,{bridgeHeight:h,bridgeWidth:w,waterWidth:river});
    M.rebuild(s);
    const m=F.plan(s), gauge=F.sample(m,22.5)[0];
    assert.deepEqual(gauge.target,[-river*.38-.96,-(w/2+1+1.9),1.8]);
    const dry=F.inspect(s,gauge,22.5);
    M.setParam(s,'waterLevelCm',150);
    const high=F.inspect(s,gauge,22.5);
    assert.deepEqual(F.plan(s),m);
    assert(Math.abs(dry.clearance-high.clearance-1.5)<1e-6);
    assert(high.issues.includes('净距偏小'));
    for(let t=0;t<=45;t+=1.5) for(const track of F.sample(m,t)){
      const r=F.inspect(s,track,t);
      assert(r.clearance>1);
      assert.equal(r.occluder,'',JSON.stringify({h,w,river,t,id:track.id}));
    }
  }
});

test('雾按斜距衰减，雨量、阵风、横风及逆光使用当前视线与时刻',()=>{
  const s=M.create(), ray={pos:[0,-210,10],target:[0,-130,70]};
  Object.assign(s.params,{sun:0,wind:4,direction:90,weather:'rain'});
  for(const [k,v] of Object.entries({rainRate:26,visibilityM:100,gust:6,sunElevation:37}))
    M.setParam(s,k,v);
  const r=F.inspect(s,ray,4);
  assert.equal(r.rain,26);
  assert.equal(r.crosswind,10);
  assert(r.sunAngle<1);
  assert(Math.abs(r.transmission-.05)<1e-6);
  assert(r.issues.includes('雨幕干扰'));
  s.params.weather='clear';
  const clear=F.inspect(s,ray,0);
  assert.equal(clear.rain,0);
  assert.equal(clear.wind,4);
  assert(clear.issues.includes('逆光'));
  s.params.night=true;
  const night=F.inspect(s,ray,0);
  assert(!night.issues.includes('逆光')&&night.issues.includes('弱光'));
});

test('移动和旋转建筑后视线遮挡重算，反光取决于太阳相对角度',()=>{
  const s=M.create(), ray={pos:[0,-120,15],target:[0,-80,25]};
  const b=s.objects.find(o=>o.kind==='building');
  Object.assign(b,{x:0,y:-70,w:12,d:8,h:48});
  Object.assign(s.params,{sun:180,glassGlint:80,waterGlint:80});
  M.setParam(s,'sunElevation',14);
  assert(F.inspect(s,ray).issues.includes('玻璃反光'));
  b.y=-100;b.x=5;
  assert.equal(F.inspect(s,ray).occluder,'建筑 B01');
  b.yaw=90;
  assert.equal(F.inspect(s,ray).occluder,'');
  b.x=-140;
  const river={pos:[0,-120,5],target:[0,-100,0]};
  assert(!F.inspect(s,river).issues.includes('水面反光'));
  s.params.sun=0;
  assert(F.inspect(s,river).issues.includes('水面反光'));
});
