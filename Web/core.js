(function(root){
  'use strict';
  const finite=v=>typeof v==='number'&&Number.isFinite(v);
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const age=(at,serverNow)=>finite(at)&&at>0&&finite(serverNow)?Math.max(0,serverNow-at):Infinity;
  function telemetryStatus(vehicle,serverNow){
    if(!vehicle)return {kind:'missing',label:'未接入',ageMs:Infinity};
    const ms=age(vehicle.telemetryAt,serverNow);
    if(vehicle.linkState!=='connected'||ms>5000)return {kind:'lost',label:'失联 · 最后位置',ageMs:ms};
    if(ms>2000)return {kind:'stale',label:'遥测陈旧',ageMs:ms};
    return {kind:'live',label:'遥测在线',ageMs:ms};
  }
  function mediaStatus(frame,serverNow,sourceFrozen=false){
    if(!frame||frame.frameSeq===null||!frame.capturedAt)return {kind:'missing',label:'等待首帧',ageMs:Infinity};
    const ms=age(frame.capturedAt,serverNow);
    if(sourceFrozen||frame.waitingForAdvance||ms>2000)return {kind:'frozen',label:ms>5000?'画面不可用 · 保留末帧':'画面冻结',ageMs:ms};
    return {kind:'live',label:'画面在线',ageMs:ms};
  }
  function readFrameHeaders(headers){
    const seqText=headers.get('X-Frame-Sequence'),atText=headers.get('X-Captured-At');
    const frameSeq=Number(seqText),capturedAt=Number(atText),sessionId=headers.get('X-Session-Id');
    if(seqText===null||atText===null||!finite(frameSeq)||frameSeq<0||!finite(capturedAt)||capturedAt<=0||!sessionId)throw Error('相机帧缺少有效序号、时间或会话');
    return {frameSeq,capturedAt,sessionId,vehicleId:headers.get('X-Vehicle-Id'),cameraId:headers.get('X-Camera-Id')};
  }
  function acceptFrame(previous,next,sessionId,cameraId){
    if(next.sessionId!==sessionId||next.cameraId!==cameraId)return false;
    if(!previous||previous.sessionId!==next.sessionId||previous.vehicleId!==next.vehicleId)return true;
    return next.frameSeq>previous.frameSeq&&next.capturedAt>=previous.capturedAt;
  }
  function sortedAlerts(alerts){return [...(alerts||[])].sort((a,b)=>Number(String(a.severity).slice(1))-Number(String(b.severity).slice(1))||(Number(b.disposalPriority)||0)-(Number(a.disposalPriority)||0)||String(a.vehicleId).localeCompare(String(b.vehicleId),undefined,{numeric:true})||String(a.id).localeCompare(String(b.id)));}
  function observationIds(data){const vehicles=data?.vehicles||[],valid=new Set(vehicles.map(v=>v.id));return [...new Set(Array.isArray(data?.selectedVehicleIds)?data.selectedVehicleIds:[data?.selectedVehicleId])].filter(id=>valid.has(id));}
  function observationLabel(data){const ids=observationIds(data),vehicles=(data?.vehicles||[]).filter(v=>ids.includes(v.id));if(!ids.length)return '未选择';if(ids.length===1)return `单机 · 1 架`;if(ids.length===data.vehicles.length)return `全部集群 · ${ids.length} 架`;const groups=new Set(vehicles.map(v=>v.groupId)),squads=new Set(vehicles.map(v=>v.squadId));if(squads.size===1)return `${vehicles[0].squadId} 分队 · ${ids.length} 架`;if(groups.size===1)return `${vehicles[0].groupId} 任务群 · ${ids.length} 架`;return `跨群观察 · ${ids.length} 架`;}
  function measuredFps(samples){if(!Array.isArray(samples)||samples.length<3)return null;const span=(samples.at(-1)-samples[0])/1000;return span>=1?(samples.length-1)/span:null;}
  function mapPoint(event,svg,pan,zoom){const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());return {mapX:(p.x-pan.x)/zoom,mapY:(p.y-pan.y)/zoom};}
  function validatePlan(plan){
    if(!plan.vehicleIds.length)return '请选择已接入的作用对象';
    if(plan.points.length&&plan.points.length<2)return '航线至少需要 2 个航点';
    if(plan.points.length>500)return '航线最多支持 500 个航点';
    if(plan.polygon.length&&plan.polygon.length<3)return '区域至少需要 3 个顶点';
    if(plan.polygon.length>128)return '区域最多支持 128 个顶点';
    if(!plan.points.length&&!plan.polygon.length)return '请先绘制航线或区域';
    if([...plan.points,...plan.polygon].some(p=>!finite(p.mapX)||!finite(p.mapY)||p.mapX<0||p.mapX>1600||p.mapY<0||p.mapY>1067))return '端点超出地图范围';
    if(plan.points.some(p=>!finite(p.aglM)||p.aglM<5||p.aglM>500))return '航点高度需为 5–500 m';
    return '';
  }
  const api={finite,clamp,age,telemetryStatus,mediaStatus,readFrameHeaders,acceptFrame,sortedAlerts,observationIds,observationLabel,measuredFps,mapPoint,validatePlan};
  root.SwarmCore=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
