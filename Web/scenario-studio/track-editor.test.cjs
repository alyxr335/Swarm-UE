'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('./scene-config.js');
const F=require('./mission.js');
const {validate}=require('./track-editor.js');

test('所有任务的原始航段都能再次打开，不改变场景和排演',()=>{
  for(let t=0;t<4;t++)for(let l=1;l<=3;l++){
    const s=M.create(t,l),m=F.plan(s), before=JSON.stringify({s,m});
    for(const track of m.tracks){
      const r=validate(s,m,track);
      assert.equal(r.ok,true,r.errors.join());
      assert(r.minGap>0&&r.samples>0&&r.length>0);
    }
    assert.equal(JSON.stringify({s,m}),before);
  }
});
test('导入拒绝伪造目标、缺项、非数值、越界和不合法点数',()=>{
  const s=M.create(),m=F.plan(s),t=m.tracks[0];
  for(const patch of [{id:'U99'},{name:'<button>'},{target:[1,1,1]},
    {target:null},{points:null},{points:t.points.slice(0,2)},{points:t.points.concat(t.points)},
    ...[[NaN,0,1],[0,Infinity,1],[0,0,'1'],null,[],[0,-331,1],[0,0,-1],[0,0,201],[301,0,2],t.target]
      .map(p=>({points:[p,...t.points.slice(1)]}))]){
    assert.equal(validate(s,m,{...t,...patch}).ok,false);
  }
  assert.equal(validate(s,m,null).ok,false);
});
test('作业区为空时不约束，有效矩形可逆向绘制，越界、退化和交叉都拒绝',()=>{
  const s=M.create(),m=F.plan(s),t=m.tracks[0];
  const box=[[-60,-40],[-20,-40],[-20,-10],[-60,-10]];
  for(const area of [[],box,box.slice().reverse()])assert(validate(s,m,{...t,area}).ok);
  for(const area of [null,false,[null,null,null,null],box.slice(1),[box[0],box[2],box[1],box[3]],
    [[-60,-40],[-20,-40],[-20,-40],[-60,-40]],[[0,0],[0,1],[1,1],[1,0]],
    [[-600,-40],[-20,-40],[-20,-10],[-600,-10]]]){
    assert.equal(validate(s,m,{...t,area}).ok,false);
  }
});
test('检查节点之间的模型重叠与同一时刻机位交会，保留可研究的弱光干扰',()=>{
  const s=M.create(),m=F.plan(s),t=m.tracks[0];
  const segment=[[-38,-20,4],[-38,0,4],[-38,23,4]];
  assert.match(validate(s,m,{...t,points:segment}).errors[0],/模型重叠/);
  assert.match(validate(s,m,{...t,points:m.tracks[1].points}).errors[0],/其他机位/);
  s.params.night=true;
  const result=validate(s,m,t);
  assert(result.ok&&result.warnings.includes('弱光'));
});
