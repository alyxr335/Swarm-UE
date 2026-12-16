const test=require('node:test');
const assert=require('node:assert/strict');
const {tasks,defaults,trial,Run,summary,csv,config,observeGroup}=require('./study-model.js');
test('every scenario and size has one unambiguous answer, identical between layouts',()=>{
  for(let task=0;task<4;task++)for(let count=5;count<=7;count++)for(let i=0;i<24;i++){
    const settings=config({...defaults,task,count});
    const t=trial(settings,i);
    assert.deepEqual(t,trial({...settings,layout:'A'},i));
    assert.equal(t.aircraft.length,count);
    const group=t.aircraft.filter(a=>a.side===t.zone);
    assert.ok(group.length>=2);
    const values=group.map(a=>a.values[task]);
    assert.equal(new Set(values).size,values.length);
    const expected=(task<2?Math.min:Math.max)(...values);
    assert.equal(group.find(a=>a.id===t.target)?.values[task],expected);
    assert.ok(t.prompt.includes(tasks[task].metric));
  }
});
test('preset validation rejects invalid values, strips unexpected fields and locks parameters',()=>{
  for(const value of [{count:4},{count:8},{seed:0},{task:4},{seconds:NaN},{direction:360},{layout:'C'},{rounds:'2'},{wind:13}]){
    assert.throws(()=>config({...defaults,...value}));
  }
  const c=config({...defaults,extra:true});
  assert.ok(Object.isFrozen(c));assert.equal(c.extra,undefined);
});
test('active time excludes pauses and switching count excludes an initial selection',()=>{
  const r=new Run({...defaults,rounds:2},100,'test');
  const a=r.current.target;
  r.select(a===1?2:1,120,'key');r.select(a,150,'key');r.pause(200,'button');
  r.submit(300);assert.equal(r.answers.length,0);
  r.resume(1200);r.submit(1500);
  r.select(r.current.target,1700);r.submit(2100);
  const record=r.snapshot();
  assert.equal(record.status,'complete');
  assert.equal(record.activeMs,1000);assert.equal(record.events.at(-1).wallMs,2000);
  assert.deepEqual(summary(record),{correct:2,wrong:0,miss:0,median:500,switches:1});
  assert.equal(record.stimuli.length,2);
  assert.equal(csv([record]).split('\r\n').length,3);
});
test('a click on the deadline does not select or answer for the following trial',()=>{
  const r=new Run({...defaults,rounds:2,seconds:5},0,'test');
  r.select(3,5000);assert.equal(r.selected,null);
  assert.equal(r.answers[0].result,'miss');
  assert.equal(r.answers[0].rtMs,null);
  r.submit(5001);assert.equal(r.answers.length,1);
  r.select(r.current.target%6+1,5100);r.submit(5200);
  assert.deepEqual(summary(r),{correct:0,wrong:1,miss:1,median:null,switches:0});
  r.tick(80000);assert.equal(r.answers.length,2);
});
test('aborted runs preserve only presented stimuli, with no fabricated omissions',()=>{
  const r=new Run(defaults,30,'test');
  r.select(7,50);assert.equal(r.selected,null);
  r.pause(230);r.finish(950);
  const record=r.snapshot();
  assert.equal(record.status,'aborted');assert.equal(record.activeMs,200);
  assert.equal(record.stimuli.length,1);assert.equal(record.answers.length,0);
});
test('UE focal vehicle is always in the subset, preferring its squad',()=>{
  const fleet=Array.from({length:96},(_,i)=>({id:String(i+1),squadId:Math.floor(i/6)}));
  assert.deepEqual(observeGroup(fleet,'19',6).map(a=>a.id),['19','20','21','22','23','24']);
  for(const v of fleet)for(const size of [5,6,7]){
    const set=observeGroup(fleet,v.id,size);
    assert.equal(set.length,size);assert.ok(set.includes(v));
    assert.equal(set.filter(a=>a.squadId===v.squadId).length,Math.min(size,6));
  }
  assert.throws(()=>observeGroup(fleet,'97',5));
});
