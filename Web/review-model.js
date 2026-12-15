(function(root){
  'use strict';
  const by=(items,key)=>{
    const groups=new Map();
    for(const item of items){
      const id=item[key];
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(item);
    }
    return groups;
  };
  function level(z,prev){
    if(z<(prev==='group'?1.65:1.45))return 'group';
    if(z<(prev==='vehicle'?2.85:3.15))return 'squad';
    return 'vehicle';
  }
  function summary(members,alerts,offline){
    const ids=new Set(members.map(v=>v.id));
    const events=alerts.filter(a=>ids.has(a.vehicleId));
    const lost=members.filter(offline).map(v=>v.id);
    const affected=new Set([...lost,...events.map(a=>a.vehicleId)]);
    const high=new Set([...lost,...events.filter(a=>['P0','P1'].includes(a.severity)).map(a=>a.vehicleId)]);
    const active=members.filter(v=>v.taskStatus && v.taskStatus!=='idle');
    const progress=active.length===members.length && active.length &&
      active.every(v=>v.executionId && v.executionId===active[0].executionId && Number.isFinite(v.progressPct)) ?
      Math.round(active.reduce((s,v)=>s+v.progressPct,0)/active.length):null;
    return {affected,high,events,active:active.length,progress};
  }
  function topology(nodes){
    const depths=new Map(),todo=new Set(nodes);
    for(let i=0;i<nodes.length && todo.size;i++){
      for(const n of todo)if(n.dependsOn.every(k=>depths.has(k))){
        depths.set(n.id,Math.max(0,...n.dependsOn.map(k=>depths.get(k)+1)));
        todo.delete(n);
      }
    }
    const end=Math.max(-1,...depths.values())+1;
    for(const n of todo)depths.set(n.id,end);
    const cols=[];
    for(const n of nodes)(cols[depths.get(n.id)]??=[]).push(n);
    return {cols,invalid:new Set([...todo].map(n=>n.id))};
  }
  function place(points){
    const used=[],result=new Map();
    const overlap=(a,b)=>a.x<b.x+b.w+2&&a.x+a.w+2>b.x&&a.y<b.y+b.h+2&&a.y+a.h+2>b.y;
    for(const p of [...points].sort((a,b)=>b.rank-a.rank)){
      const w=p.rank===3?92:21,h=p.rank===3?38:16;
      const slots=p.rank===3?[[19,-48],[-w-19,-48],[19,22],[-w-19,22],[20,-16]]:
        [[10,-14],[-w-10,-14],[10,0],[-w-10,0],[-10,-26],[-10,10]];
      for(const [dx,dy] of slots){
        const box={x:p.x+dx,y:p.y+dy,w,h};
        if(used.some(b=>overlap(b,box))||points.some(o=>o!==p&&overlap({x:o.x-7,y:o.y-7,w:14,h:14},box)))continue;
        used.push(box);result.set(p.id,{dx,dy});break;
      }
    }
    return result;
  }
  const model={by,level,summary,topology,place};
  if(typeof module==='object')module.exports=model;else root.SwarmReview=model;
})(globalThis);
