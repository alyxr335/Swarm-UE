/* Local illustrative sensing model. Radius is an explicit demo assumption,
 * independent of the oblique gimbal camera. All unions are computed in metres. */
(function(root,factory){
  'use strict';
  const common=typeof module==='object'&&module.exports;
  const api=factory(common?require('./core.js'):root.SwarmCore,common?require('./coverage-geometry.js'):root.SwarmCoverageGeometry);
  if(common)module.exports=api;if(root)root.SwarmCoverageModel=api;
})(typeof window!=='undefined'?window:globalThis,function(C,G){
  'use strict';
  function build(vehicles,frame,now,radiusM=450,connected=true){
    const result={groups:[],contributorCount:0,excludedCount:0,error:null};
    if(!Array.isArray(vehicles)||!C.finite(frame?.widthM)||frame.widthM<=0||!C.finite(frame?.heightM)||frame.heightM<=0||!C.finite(radiusM)||radiusM<=0){result.error='缺少有效地图尺度或覆盖参数';return result}
    const groups=new Map();
    for(const v of vehicles){
      if(!groups.has(v.groupId))groups.set(v.groupId,{id:v.groupId,members:[],live:[],stale:[],unavailable:[],geometry:null,error:null});
      const group=groups.get(v.groupId);group.members.push(v);
      if(!C.finite(v.mapX)||!C.finite(v.mapY)||!C.finite(v.aglM)||v.aglM<=0){group.unavailable.push(v);result.excludedCount++;continue}
      const status=C.telemetryStatus(v,now),circle={id:v.id,x:v.mapX*frame.widthM/1600,y:v.mapY*frame.heightM/1067,r:radiusM,ageMs:status.ageMs};
      if(connected&&status.kind==='live'){group.live.push(circle);result.contributorCount++}
      else{group.stale.push(circle);result.excludedCount++}
    }
    for(const group of groups.values()){
      // Do not replace failed geometry with a convex hull: it could fill real gaps.
      try{group.geometry=G.union(group.live)}catch(_){group.error='覆盖边界暂不可用'}
      result.groups.push(group);
    }
    return result;
  }
  return {build};
});
