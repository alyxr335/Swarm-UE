const test=require('node:test'),assert=require('node:assert/strict');
const F=require('./station-flow.js');
const route=(n,id)=>({...F.create('route',n,[id]),points:[{mapX:12,mapY:40,aglM:80},{mapX:88,mapY:45,aglM:80}]});
test('independent branches, join and indirect shared member dependency',()=>{
  const a=route(1,'1'),b=route(2,'2'),join=F.create('wait',3,['2'],'N1');
  join.dependsOn.push('N2');
  const end=F.create('returnHome',4,['1','2'],'N3'),nodes=[end,join,a,b],ids=['1','2'];
  assert.equal(F.issue(nodes,ids),'');
  assert.deepEqual(join.vehicleIds,[]);
  assert.equal(F.topology(nodes).depth.get('N4'),2);
  join.dependsOn.pop();assert.match(F.issue(nodes,ids),/共用/);
  join.dependsOn.push('N2');a.dependsOn.push('N4');assert.match(F.issue(nodes,ids),/闭环/);
  a.dependsOn=['N8'];assert.match(F.issue(nodes,ids),/不存在/);
});
test('UE plan version, parameter limits, no implicit members',()=>{
  const n=route(1,'1'),issue=()=>F.issue([n],['1']);
  assert.throws(()=>F.encode(n,{phase:'apply',updatedAt:1,vehicleIds:['2']}));
  const payload=F.encode(n,{phase:'apply',updatedAt:0,vehicleIds:['1'],planId:'p'});
  assert.deepEqual(payload,{id:'N1',vehicleIds:['1'],dependsOn:[],type:'route',speedMps:10,planId:'p',appliedAt:0});
  n.speedMps=21;assert.match(issue(),/速度/);n.speedMps=5;
  n.points[0].mapX=NaN;assert.match(issue(),/越界/);n.points.pop();assert.match(issue(),/航点/);
  n.vehicleIds=[];assert.match(issue(),/绑定/);
  const g=F.create('gimbal',2,['1']);g.pitchDeg=21;assert.match(F.issue([g],['1']),/俯仰/);
});
test('map bounds, hysteresis and membership independent of zoom',()=>{
  const f={widthM:400,heightM:100};
  assert.deepEqual(F.point(f,200,-50,40),{mapX:1600,mapY:1067,aglM:40});
  assert.equal(F.point(f,-201,0,40),null);
  assert.equal(F.level(.2,'group'),'group');assert.equal(F.level(.2,'squad'),'squad');
  assert.equal(F.level(.5,'squad'),'squad');assert.equal(F.level(.5,'vehicle'),'vehicle');
  const items=['N1','N1','N2','N1'].map((team,i)=>({team,parent:'G',x:[0,20,21,240][i],y:1}));
  assert.deepEqual(['group','squad','vehicle'].map(level=>F.clusters(items,level).length),[1,3,4]);
  assert.equal(items[3].team,'N1');
});
test('alerts count each aircraft once and preserve highest unacknowledged severity',()=>{
  const list=['P3','P1','P2'].map(severity=>({vehicleId:'1',severity}));
  const alerts=F.alerts([{id:'1',online:true},{id:'2',online:false}],list);
  assert.equal(alerts.size,2);assert.equal(alerts.get('1').severity,'P1');assert.equal(alerts.get('2').type,'offline');
});
test('alert urgency, task stage and missing telemetry have distinct cues',()=>{
  assert.deepEqual(['P0','P1','P2','P3'].map(severity=>F.alarm({severity,type:'link'}).tone),['red','red','yellow','green']);
  assert.deepEqual(['pending','running','paused','completed','failed'].map(s=>F.signal(s).tone),['neutral','yellow','yellow','green','red']);
  assert.notEqual(F.signal('paused').text,F.signal('running').text);
  const byId=F.alerts([{id:'1',online:true},{id:'2',online:false,linkState:'connected'}],
    ['link','link','battery'].map(type=>({vehicleId:'1',type,severity:'P2'})));
  assert.equal(byId.get('2').type,'stale');
  assert.equal(F.breakdown([byId.get('1')]),'链路×1 低电量×1');
});
test('mixed labels are explicitly opt-in and never mutate UE types',()=>{
  const vehicles=['1','2','3','4'].map(id=>({id,type:'multirotor'}));
  assert.deepEqual(vehicles.map(v=>F.model(v,true)),['多旋翼','固定翼','复合翼','多旋翼']);
  assert.ok(vehicles.every(v=>F.model(v)==='多旋翼'));
  assert.equal(F.model({id:'9'}),'未知');
});
