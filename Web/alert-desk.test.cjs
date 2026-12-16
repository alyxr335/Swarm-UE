'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('./alert-desk.js'),C=require('./core.js');
const vehicles=[{id:'19',groupId:'A',squadId:'A-4',taskStatus:'idle'},{id:'47',groupId:'B',squadId:'B-4',taskStatus:'paused'}];
const alerts=[
  {id:'a',vehicleId:'19',type:'battery',severity:'P2',message:'低电量',acknowledged:true,occurredAt:11},
  {id:'b',vehicleId:'47',type:'position',severity:'P2',message:'定位',acknowledged:false,occurredAt:12},
  {id:'c',vehicleId:'47',type:'link',severity:'P1',message:'中断',acknowledged:false,occurredAt:13},
  {id:'d',vehicleId:'19',type:'link',severity:'P0',message:'通信',acknowledged:true,occurredAt:14}
];
test('Grouping retains original events and counts each affected aircraft only once',()=>{
  const sorted=C.sortedAlerts(alerts),byNode=A.groupBy(sorted,a=>a.vehicleId),byType=A.groupBy(sorted,a=>a.type);
  assert.equal(sorted.length,4);assert.equal(A.unique(sorted),2);
  assert.deepEqual(byNode.get('47').map(a=>a.id),['c','b']);
  assert.equal(A.unique(byType.get('link')),2);
  assert.equal(alerts[0].id,'a');
});
test('Severity, notification state, task group, task status, squad, type and text intersect',()=>{
  const filter=f=>A.selectEvents(alerts,vehicles,f).map(a=>a.id);
  assert.deepEqual(filter({severity:'P1'}),['c','d']);
  assert.deepEqual(filter({status:'ack',group:'B'}),[]);
  assert.deepEqual(filter({status:'pending',group:'B',task:'paused',type:'position',query:'b-4'}),['b']);
  assert.deepEqual(filter({status:'ack',query:'低电'}),['a']);
  assert.deepEqual(filter({query:'UAV 47'}),['b','c']);
});
test('A new occurrence of the same UE alert must not inherit past review marks',()=>{
  assert.notEqual(A.eventKey(alerts[0]),A.eventKey({...alerts[0],occurredAt:55}));
  assert.equal(A.eventKey(alerts[0]),A.eventKey({...alerts[0],acknowledged:false}));
});
test('Repeat windows keep all raw IDs without merging separate nodes, categories or later occurrences',()=>{
  const a={id:'x',vehicleId:'1',type:'battery',occurredAt:1000};
  const items=[{...a,id:'y',occurredAt:61000},a,{...a,id:'z',occurredAt:61001},{...a,vehicleId:'2'},{...a,type:'position'}];
  const groups=A.bursts(items);
  assert.equal(groups.length,4);
  assert.deepEqual(groups[0].map(v=>v.id),['y','x']);
  assert.deepEqual(groups.flat(),items);
});
