// SwarmCC Lab / UE station — pure helpers for the local simulation.
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory();
  else root.Station=factory();
})(globalThis,()=>{
  'use strict';
  const origin='http://127.0.0.1:8765';
  function validate(s){
    if(s?.source!=='UE_LOCAL_SIMULATION'||s.schemaVersion!==1||!s.sessionId||
      !Array.isArray(s.vehicles)||!Array.isArray(s.executions)||!Array.isArray(s.groupCommands)||
      !s.coordinateFrame?.widthM||!s.coordinateFrame?.heightM)throw Error('需要本机 SwarmCC UE 仿真会话');
    return s;
  }
  function cohort(s,first,count){
    validate(s);
    if(!Number.isInteger(first)||first<1||![5,6,7,10,15,20].includes(count))throw Error('请选择可用的参与规模');
    const ids=Array.from({length:count},(_,i)=>String(first+i));
    if(!ids.every(id=>s.vehicles.some(v=>v.id===id)))throw Error('编号超出 UE 当前范围');
    return ids;
  }
  function online(s,v){
    return v?.linkState==='connected'&&Number.isFinite(v.telemetryAt)&&Math.abs(s.serverTime-v.telemetryAt)<=2500;
  }
  function inspection(s,v){
    if(!online(s,v))throw Error('遥测不可用');
    if(v.flightState!=='hover'||['executing','paused'].includes(v.taskStatus))throw Error('请先让本机悬停');
    // A fixed exhibit path relative to each simulated starting point. No shared destination.
    const points=[[0,0],[60,0],[60,40],[0,40],[0,0]].map(([east,north])=>({
      mapX:v.mapX+east*1600/s.coordinateFrame.widthM,mapY:v.mapY-north*1067/s.coordinateFrame.heightM,
      aglM:v.aglM
    }));
    if(points.some(p=>!(p.mapX>=0&&p.mapX<=1600&&p.mapY>=0&&p.mapY<=1067&&p.aglM>=5&&p.aglM<=500)))throw Error('超出仿真地图范围');
    return points;
  }
  function channels(ids,focus){
    return [focus,...ids.filter(id=>id!==focus)].slice(0,4);
  }
  function receipt(s,job){
    if(job.error)return {status:'failed',reason:job.error};
    if(job.groupCommandId){
      return s.groupCommands.find(g=>g.groupCommandId===job.groupCommandId)?.results?.find(m=>m.vehicleId===job.id)??{status:'unknown'};
    }
    const ex=s.executions.find(e=>e.executionId===job.executionId);
    return ex?.members?.find(m=>m.vehicleId===job.id)??{status:'unknown'};
  }
  function targets(s,ids,action){
    const status=action==='pause'?'executing':'paused';
    return s.executions.filter(e=>e.kind==='route'&&e.status===status&&e.members.length&&
      e.members.every(m=>ids.includes(m.vehicleId)));
  }
  function stats(events){
    const count=kind=>events.filter(e=>e.kind===kind).length;
    const focus=events.filter(e=>e.kind==='upper').map(e=>e.focus);
    return {focusChanges:focus.filter((id,i)=>i>0&&id!==focus[i-1]).length,
      scopeChanges:count('members'),previews:count('preview'),cancels:count('cancel'),operations:count('confirm'),
      marks:count('mark'),disconnects:count('disconnect')};
  }
  function csv(record){
    const lines=['ms,kind,focus,view,targets,action,vehicle,status,mark'];
    for(const e of record.events){
      const values=[e.ms,e.kind,e.focus,e.view,e.ids?.join(' '),e.action,e.vehicle,e.status,e.mark];
      lines.push(values.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(','));
    }
    return '\ufeff'+lines.join('\r\n');
  }
  return {origin,validate,cohort,online,inspection,channels,receipt,targets,stats,csv};
});
