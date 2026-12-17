// Pure model for the local UE station. Coordinates are internal to the demo map.
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory();
  else root.StationFlow=factory();
})(globalThis,()=>{
  'use strict';
  const names={route:'航线',wait:'等待',hover:'悬停',returnHome:'返航',gimbal:'云台'};
  const icons={route:'↗',wait:'◷',hover:'Ⅱ',returnHome:'⌂',gimbal:'◎'};
  const palette={neutral:'#e9eced',green:'#78db99',yellow:'#ffda60',red:'#ff8581'};
  const stages={pending:['○ 待执行','neutral'],draft:['○ 草稿','neutral'],running:['▶ 执行中','yellow'],paused:['Ⅱ 已暂停','yellow'],completed:['✓ 已完成','green'],failed:['! 失败','red'],blocked:['× 阻塞','red'],stopped:['■ 已终止','neutral']};
  function signal(state){
    const [text,tone]=stages[state]||['? 未知','neutral'];
    return {text,tone,color:palette[tone]};
  }
  const alarmTypes={battery:'低电量',offline:'失联·未知',stale:'过期·未知',link:'链路',video:'视频',position:'位置',latency:'延迟'};
  function alarm(a){
    const tone=({P0:'red',P1:'red',P2:'yellow',P3:'green'})[a.severity]||'neutral';
    return {text:'! '+a.severity+' '+(alarmTypes[a.type]||a.type),tone,color:palette[tone]};
  }
  function model(v,demo=false){
    const type=demo?['multirotor','fixedWing','vtol'][(Number(v.id)-1)%3]:v.type;
    return ({multirotor:'多旋翼',fixedWing:'固定翼',fixed_wing:'固定翼',vtol:'复合翼'})[type]||type||'未知';
  }
  function breakdown(warnings){
    const counts=new Map();
    for(const warning of warnings){
      for(const kind of new Set(warning.kinds||[warning.type]))counts.set(kind,(counts.get(kind)||0)+1);
    }
    return [...counts].map(([kind,count])=>(alarmTypes[kind]||kind)+'×'+count).join(' ');
  }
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
      if(!v.online)items.unshift({type:v.linkState==='connected'?'stale':'offline',severity:'P0'});
      if(items.length){
        items.sort((a,b)=>a.severity.localeCompare(b.severity));
        byId.set(v.id,{...items[0],kinds:items.map(a=>a.type)});
      }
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
  // A join inherits the nearest non-empty scope on each incoming path.
  function upstream(nodes,parents){
    const seen=new Set(),ids=new Set();
    function visit(id){
      if(seen.has(id))return;
      seen.add(id);
      const n=nodes.find(v=>v.id===id);
      if(!n)return;
      if(n.vehicleIds.length)n.vehicleIds.forEach(v=>ids.add(v));
      else n.dependsOn.forEach(visit);
    }
    parents.forEach(visit);return [...ids].sort((a,b)=>Number(a)-Number(b));
  }
  function sync(nodes){
    const {depth,before}=topology(nodes);
    for(const n of [...nodes].sort((a,b)=>depth.get(a.id)-depth.get(b.id))){
      if(n.inherit)n.vehicleIds=upstream(nodes,n.serialHome?[...before.get(n.id)]:n.dependsOn);
    }
  }
  function compose(source,kind,seq,ids){
    if(!source.length||source.some(n=>n.type!=='route'||n.dependsOn.length))
      throw Error('模板适用于尚未连线的独立航线，现有编排已保留');
    const nodes=structuredClone(source),routes=nodes.slice(),last=routes.at(-1);
    function append(type,parents){
      const n=create(type,++seq,[]);
      n.dependsOn=parents;n.inherit=type!=='wait';nodes.push(n);return n;
    }
    if(kind==='independent')routes.forEach(n=>append('returnHome',[n.id]));
    else if(kind==='serial'){
      routes.slice(1).forEach((n,i)=>n.dependsOn=[routes[i].id]);
      const home=append('returnHome',[last.id]);
      home.serialHome=true;
    }else if(kind==='join'){
      const wait=append('wait',routes.map(n=>n.id));
      append('returnHome',[wait.id]);
    }else throw Error('未知模板');
    sync(nodes);
    const error=issue(nodes,ids);if(error)throw Error(error);
    return {nodes,seq};
  }
  function differences(nodes){
    return nodes.filter(n=>n.type!=='wait'&&n.type!=='route'&&n.dependsOn.length).flatMap(n=>{
      const parents=n.type==='returnHome'&&n.serialHome?[...topology(nodes).before.get(n.id)]:n.dependsOn;
      const absent=upstream(nodes,parents).filter(id=>!n.vehicleIds.includes(id));
      return absent.length?[n.id+' '+names[n.type]+' 未包含前序 U'+absent.join('、U')]:[];
    });
  }
  function reviewSummary(nodes){
    const routes=nodes.filter(n=>n.type==='route'),home=nodes.at(-1),wait=nodes.at(-2);
    const ids=new Set(routes.flatMap(n=>n.vehicleIds));
    const shared=routes.filter(n=>n.vehicleIds.length>1).length;
    const join=routes.length>0&&routes.length+2===nodes.length&&routes.every(n=>!n.dependsOn.length)&&
      wait.type==='wait'&&wait.dependsOn.length===routes.length&&routes.every(n=>wait.dependsOn.includes(n.id))&&
      home.type==='returnHome'&&home.dependsOn.length===1&&home.dependsOn[0]===wait.id&&
      home.vehicleIds.length===ids.size&&home.vehicleIds.every(id=>ids.has(id));
    const summary=join?routes.length+' 条并行航线 → 全部完成后等待 '+wait.waitSeconds+' 秒 → '+ids.size+' 架共同返航':
      nodes.length+' 个节点 · '+routes.length+' 条航线 · 按绑定执行';
    return summary+(shared?' · '+shared+' 条航线由多机共用航点':'');
  }
  function stage(nodes,m){
    if(!m)return '';
    const doing=m.nodes.filter(n=>n.status==='running');
    const pending=m.nodes.find(n=>n.status==='pending'&&n.type==='wait');
    if(m.status==='completed')return '全部完成 · '+new Set(nodes.flatMap(n=>n.vehicleIds)).size+' 架';
    if(m.status==='failed')return '失败 · '+(m.nodes.find(n=>n.status==='failed')?.id||'请核查');
    if(!doing.length)return '';
    const state=m.status==='paused'?'暂停':'执行';
    const wait=doing.find(n=>n.type==='wait');
    if(wait)return state+' · 等待 '+Math.ceil(wait.waitRemaining??wait.waitSeconds)+' 秒';
    const peers=pending?.dependsOn.map(id=>m.nodes.find(n=>n.id===id))||[];
    const left=peers.filter(n=>n.status!=='completed');
    if(left.length&&left.length<peers.length)return state+' · 等 '+left.slice(0,3).map(n=>'U'+n.vehicleIds.join('/')).join('、')+(left.length>3?' 等 '+left.length+' 组':'');
    const min=Math.min(...doing.map(n=>Math.round(n.progressPct||0)));
    const max=Math.max(...doing.map(n=>Math.round(n.progressPct||0)));
    return state+' · '+[...new Set(doing.map(n=>names[n.type]))].join('/')+' '+(min===max?min:min+'–'+max)+'%';
  }
  // Copy the drawn pattern in local map coordinates, preserving relative AGL.
  function replicate(source,seq,fleet,ids){
    if(source.length!==1||source[0].type!=='route'||source[0].vehicleIds.length!==1||
      source[0].points.length<2||source[0].dependsOn.length)throw Error('先用一架飞机画一条独立样线');
    const sample=source[0],base=fleet.find(v=>v.id===sample.vehicleIds[0]);
    if(!base||!ids.includes(base.id)||ids.length<2)throw Error('样线和目标须包含至少两架');
    const nodes=structuredClone(source);
    for(const id of ids){
      const v=fleet.find(v=>v.id===id);
      if(!v?.online||v.flightState!=='hover'||v.taskStatus==='paused')throw Error('U'+id+' 未在线悬停，请先核对机组');
      if(id===base.id)continue;
      const aglM=Math.round(sample.aglM+v.aglM-base.aglM);
      const points=sample.points.map(p=>({mapX:p.mapX+v.mapX-base.mapX,mapY:p.mapY+v.mapY-base.mapY,aglM}));
      nodes.push({...sample,id:'N'+(++seq),vehicleIds:[id],points,aglM});
    }
    const error=issue(nodes,ids);if(error)throw Error(error);
    return {nodes,seq};
  }
  return {names,ranges,fields,breakdown,signal,alarm,model,icons,palette,create,issue,topology,encode,level,point,alerts,clusters,upstream,sync,compose,differences,stage,replicate,reviewSummary};
});
