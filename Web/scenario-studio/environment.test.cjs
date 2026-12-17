'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('./scene-config.js');

test('1.0 读取、显示及修改旧参数不会自动升级',()=>{
  const s=M.create(), before=JSON.stringify(s);
  assert.deepEqual(M.environment(s.params),{
    waterLevelCm:0, rainRate:8, wetness:0, visibilityM:Math.round(10000*Math.exp(-.05298*8)),
    gust:0, currentCms:35, sunElevation:42
  });
  M.effects(s.params,3);
  assert.equal(JSON.stringify(s),before);
  M.setParam(s,'fog',100);
  M.setParam(s,'light',1);
  assert.equal(M.environment(s.params).visibilityM,50);
  assert.equal(M.environment(s.params).sunElevation,9);
  assert.equal(s.schemaVersion,'1.0');
  M.validate(s);
});

test('首次编辑升级 1.1，保留布局、生成器、顶层字段、十字段协议',()=>{
  const s=M.create(), old=structuredClone(s), study=M.study(s);
  M.setParam(s,'waterLevelCm',120);
  assert.equal(s.schemaVersion,'1.1');
  assert.equal(s.generatorVersion,'1.0');
  assert.deepEqual(Object.keys(s),Object.keys(old));
  assert.equal(Object.keys(s.params).length,Object.keys(old.params).length+7);
  assert.deepEqual(M.study(s),study);
  assert.deepEqual(M.validate(JSON.parse(JSON.stringify(s))),s);
  assert.deepEqual(M.rebuild(s).objects,old.objects);
  for(const level of [1,2,3])M.validate(M.preset(s,level));
});

test('七个新增字段严格限界、拒绝缺项与未知版本',()=>{
  const s=M.create();
  M.setParam(s,'gust',4);
  for(const [k,[min,max]] of Object.entries(M.environmentSpec)){
    for(const v of [min,max]){M.setParam(s,k,v);M.validate(s)}
    for(const v of [min-1,max+1,max-.1,'0',null,true]){
      assert.throws(()=>M.setParam(s,k,v));
      assert.throws(()=>M.validate({...s,params:{...s.params,[k]:v}}));
    }
    const p={...s.params};delete p[k];
    assert.throws(()=>M.validate({...s,params:p}));
  }
  for(const schemaVersion of ['1.0','1.2',1.1])assert.throws(()=>M.validate({...s,schemaVersion}));
});

test('雾强度和能见度双向换算，100 m 对比保留约为 5%',()=>{
  const s=M.create();
  M.setParam(s,'visibilityM',100);
  assert.equal(s.params.fog,87);
  assert(Math.abs(M.effects(s.params).contrast-.05)<1e-6);
  for(const fog of [0,12,51,100]){
    M.setParam(s,'fog',fog);
    assert.equal(s.params.visibilityM,Math.round(10000*Math.exp(-.05298*fog)));
  }
});

test('风、降雨、残余湿润、水位与跨中净空分别计算',()=>{
  const s=M.create(), p=s.params;
  for(const [k,v] of Object.entries({rainRate:6,wetness:18,gust:6,waterLevelCm:120}))M.setParam(s,k,v);
  assert.equal(M.effects(p).surfaceWetness,18);
  assert.equal(M.effects(p).rain,0);
  M.setParam(s,'weather','rain');
  const e=M.effects(p,4);
  assert.equal(e.surfaceWetness,100*(1-Math.exp(-1)));
  assert.equal(e.clearance,18-2.52-1.2);
  assert.equal(e.wind,9);
  assert.equal(M.windAt(p,8),3);
  assert.equal(M.effects(p).wind,p.wind);
  M.setParam(s,'bridgeHeight',8);
  assert.equal(M.effects(p).clearance,8-1.25-1.2);
});

test('日影估计与光照联动，夜间不输出太阳投影',()=>{
  const s=M.create(), p=s.params;
  M.setParam(s,'sunElevation',45);
  assert(Math.abs(M.effects(p).shadowLength-10)<1e-8);
  assert.equal(M.effects(p).shadowBearing,322);
  for(const light of [0,1,2]){
    M.setParam(s,'light',light);
    assert.equal(p.sunElevation,[42,9,27][light]);
  }
  M.setParam(s,'night',true);
  assert.equal(M.effects(p).shadowLength,null);
  assert.throws(()=>M.study(s));
});
