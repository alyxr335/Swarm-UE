// Pure model for the local UE station. Coordinates are internal to the demo map.
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory();
  else root.StationFlow=factory();
})(globalThis,()=>{
  'use strict';
  const names={route:'航线',wait:'等待',hover:'悬停',returnHome:'返航',gimbal:'云台'};
  const colors=['#60efd3','#ffbe70','#a7afff','#fb93b7','#77d5ff','#dbe881','#ce9dfd'];
  const color=id=>colors[(Number(id.slice(1))-1)%colors.length]||'#acc8d8';
  const ranges={speedMps:['速度 m/s',1,20],aglM:['相对高度 m',5,500],waitSeconds:['等待秒数',.1,3600],
    yawDeg:['偏航 °',-180,180],pitchDeg:['俯仰 °',-90,20],fovDeg:['视场 °',20,100]};
  const fields={route:['speedMps','aglM'],wait:['waitSeconds'],hover:[],returnHome:[],gimbal:['yawDeg','pitchDeg','fovDeg']};
  const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
  function create(type,n,members,prev){
    const node={id:'N'+n,type,vehicleIds:type==='wait'?[]:[...members],dependsOn:prev?[prev]:[]};
    const defaults={speedMps:10,aglM:80,waitSeconds:3,yawDeg:0,pitchDeg:-35,fovDeg:70};
    for(const k of fields[type])node[k]=defaults[k];
    if(type==='route')node.points=[];
    return node;
  }
  function topology(nodes){
    const before=new Map(),depth=new Map();
    for(const n of nodes){
      if(new Set(n.dependsOn).size!==n.dependsOn.length||n.dependsOn.some(id=>!nodes.some(v=>v.id===id)))throw Error(n.id+' 的前序重复或不存在');
    }
    while(before.size<nodes.length){
      const ready=nodes.filter(n=>!before.has(n.id)&&n.dependsOn.every(id=>before.has(id)));
      if(!ready.length)throw Error('依赖形成闭环，请取消一条连线');
      for(const n of ready){
        before.set(n.id,new Set(n.dependsOn.flatMap(id=>[id,...before.get(id)])));
        depth.set(n.id,Math.max(0,...n.dependsOn.map(id=>depth.get(id)+1)));
      }
    }
    return {before,depth};
  }
  function issue(nodes,ids){
    if(!nodes.length)return '先添加航线或任务节点';
    if(nodes.length>32||new Set(nodes.map(n=>n.id)).size!==nodes.length)return '最多 32 个节点，编号须唯一';
    let before;
    try{before=topology(nodes).before;}catch(e){return e.message;}
    for(const [i,n] of nodes.entries()){
      if(!Object.hasOwn(fields,n.type))return '未知节点类型';
      if((!n.vehicleIds.length&&n.type!=='wait')||new Set(n.vehicleIds).size!==n.vehicleIds.length||
        n.vehicleIds.some(id=>!ids.includes(id)))return n.id+' 请绑定本组成员';
      for(const k of fields[n.type]){
        const [label,a,b]=ranges[k];
        if(!within(n[k],a,b))return n.id+' '+label+' 范围 '+a+'–'+b;
      }
      if(n.type==='route'){
        if(!within(n.points.length,2,500))return n.id+' 需要 2–500 个航点';
        if(n.points.some(p=>!within(p.mapX,0,1600)||!within(p.mapY,0,1067)||p.aglM!==n.aglM))return n.id+' 航点越界或高度无效';
      }
      for(const v of nodes.slice(0,i)){
        const shared=v.vehicleIds.find(id=>n.vehicleIds.includes(id));
        if(shared&&!before.get(n.id).has(v.id)&&!before.get(v.id).has(n.id))
          return v.id+' 和 '+n.id+' 共用 U'+shared+'，请连线指定先后';
      }
    }
    return '';
  }
  function encode(n,plan){
    const {id,type,vehicleIds,dependsOn}=n,out={id,type,vehicleIds,dependsOn};
    for(const k of fields[type])if(k!=='aglM')out[k]=n[k];
    if(type==='route'){
      if(!plan||plan.phase!=='apply'||!Number.isFinite(plan.updatedAt)||plan.vehicleIds.join()!==vehicleIds.join())
        throw Error(id+' 未收到对应航线回执');
      out.planId=plan.planId;out.appliedAt=plan.updatedAt;
    }
    return out;
  }
  function level(scale,prev){
    if(scale<(prev==='group'?.23:.18))return 'group';
    if(scale<(prev==='vehicle'?.45:.56))return 'squad';
    return 'vehicle';
  }
  function point(frame,x,y,aglM){
    const mapX=(.5+x/frame.widthM)*1600,mapY=(.5-y/frame.heightM)*1067;
    return within(mapX,0,1600)&&within(mapY,0,1067)?{mapX,mapY,aglM}:null;
  }
  function alerts(group,list){
    const byId=new Map();
    for(const v of group){
      const items=list.filter(a=>a.vehicleId===v.id&&!a.acknowledged);
      if(!v.online)items.unshift({type:'offline',severity:'P0'});
      if(items.length)byId.set(v.id,items.sort((a,b)=>a.severity.localeCompare(b.severity))[0]);
    }
    return byId;
  }
  // Only split a task by proximity at the middle level. Outliers never change ownership.
  function clusters(items,level){
    const result=[];
    for(const v of items){
      const key=level==='group'?v.parent:v.team;
      let set=level==='vehicle'?null:result.find(s=>s.key===key&&
        (level==='group'||s.items.every(i=>Math.hypot(i.x-v.x,i.y-v.y)<100)));
      if(!set){set={key,items:[]};result.push(set);}
      set.items.push(v);
    }
    return result;
  }
  return {names,ranges,fields,color,create,issue,topology,encode,level,point,alerts,clusters};
});
