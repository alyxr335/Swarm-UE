// SwarmCC Lab / UE station. Keep upper focus, operation membership and issued jobs separate.
(()=>{
  'use strict';
  const C=Station,$=id=>document.getElementById(id),all=q=>[...document.querySelectorAll(q)];
  const fmt=id=>String(id).padStart(2,'0'),idsText=ids=>ids.map(fmt).join('、');
  const opNames={inspect:'巡检',hover:'悬停',pause:'暂停巡检',resume:'继续巡检',returnHome:'返航'};
  const modes={overview:'总览',follow:'跟随',gimbal:'机载',free:'自由',quad:'四路'};
  const labels={executing:'执行中',paused:'暂停',completed:'完成',pending:'等待',failed:'失败',stopped:'已停止',unknown:'待核实',cancelled:'取消'};
  const titleKey=new URLSearchParams(location.search).get('desk');
  if(titleKey&&/^[a-f0-9]{8}$/.test(titleKey))document.title+=' '+titleKey;
  const baseTitle=document.title;
  let state,ids=[],members=[],jobs=[],pending=null,connected=false,busy=false,loading=false;
  let tracks={},marks={},lastView='',lastSample=0,lastRead=0,record=null,started=0,archive=[],warn='',resetMap=false;
  let auxiliary=null,subject='',monitored=[],autoFrame=!!titleKey;
  for(const [key,value] of Object.entries(StationFlow.palette))document.documentElement.style.setProperty('--'+key,value);
  const archiveKey='swarm.station.history.b1';
  try{archive=JSON.parse(localStorage.getItem(archiveKey)||'[]');if(!Array.isArray(archive))archive=[];}catch{archive=[];}
  const map=stationMap($('terrain'),id=>look(id),kind=>log(kind));
  let locatorPage='';
  function exitLocator(){
    if(!locatorPage)return;
    map.returnFromAlert();locatorPage='';
    $('exitLocator').hidden=true;
    $('terrain').classList.remove('locating');
  }
  $('exitLocator').onclick=()=>{
    const back=locatorPage;exitLocator();
    if(back&&back!==planner.page)planner.setPage(back);
  };
  const renderAlerts=stationAlerts($,id=>{
    const v=vehicle(id);
    if(!v||frozen())return;
    const back=locatorPage||planner.page;
    planner.setPage('live');locatorPage=back;
    $('exitLocator').textContent=(ids.includes(id)?'本组 ':'组外 ')+'U'+fmt(id)+(C.online(state,v)?' · 告警位置':' · 最后位置')+'　返回原视图 ×';
    $('exitLocator').hidden=false;$('terrain').classList.add('locating');
    map.locate(v);log('alertLocate',{vehicle:id});
  });
  const focus=()=>state?.selectedVehicleId;
  const view=()=>state?.nativeLayout==='quad'?'quad':state?.viewMode;
  const vehicle=id=>state?.vehicles.find(v=>v.id===id);
  const local=()=>[C.origin,'http://localhost:8765'].includes(location.origin);
  const frozen=()=>!connected||performance.now()-lastRead>2500;
  const timing=()=>Math.round(performance.now()-started);
  function log(kind,fields={}){
    if(record)record.events.push({kind,ms:timing(),focus:focus(),view:view(),ids:[...members],...fields});
  }
  let showMessage=false;
  function message(text,bad=false){
    showMessage=bad||!!jobs.length;
    $('report').textContent=text;$('report').classList.toggle('bad',bad);
  }
  function showBanner(text){
    $('banner').hidden=!text;$('banner').textContent=text;
  }
  let bank=0,bankSize=6,demo=false;
  try{demo=sessionStorage.getItem('station.models')==='demo';}catch{}
  function resetGroup(first,count){
    exitLocator();
    const next=C.cohort(state,first,count);
    ids=next;members=$('editor').hidden?[...ids]:[];marks={};tracks={};jobs=[];monitored=[];resetMap=true;
    try{sessionStorage.setItem('station.cohort',JSON.stringify({session:state.sessionId,first,count}));}catch{}
    auxiliary?.close();
    bank=0;bankSize=count<=7?count:5;
    $('fleet').style.setProperty('--n',bankSize);
    $('pages').hidden=count<=7;
    $('pages').replaceChildren(...Array.from({length:Math.ceil(count/bankSize)},(_,i)=>{
      const b=document.createElement('button');
      b.onclick=()=>{bank=i;log('bank',{bank});render();};return b;
    }));
    $('fleet').replaceChildren(...ids.map(id=>{
      const div=document.createElement('div');div.className='card';div.id='v'+id;
      div.innerHTML='<button class="look"><span class="cardtop"><b></b><span></span></span><span class="metrics"></span><span class="kind"></span><span class="flag"></span></button><button class="pick"></button>';
      div.querySelector('b').textContent='U'+fmt(id);
      const pick=div.querySelector('.pick');
      pick.setAttribute('aria-label','勾选 '+id+' 号为任务对象');
      pick.onclick=()=>setMembers(ids.filter(i=>i===id?!members.includes(i):members.includes(i)));
      div.querySelector('.look').onclick=()=>look(id);
      return div;
    }));
  }
  let switchingView=false;
  function setMembers(next){
    // A second tap may arrive before the first one's camera request returns.
    if((busy&&!switchingView)||pending||frozen())return false;
    members=next;log('members');render();return true;
  }
  function sample(){
    const fleet=ids.map(id=>{
      const v=vehicle(id),path=tracks[id]??=[];
      if(C.online(state,v)){
        const last=path.at(-1);
        if(!last||Math.hypot(last[0]-v.xM,last[1]-v.yM)>.8)path.push([v.xM,v.yM]);
        if(path.length>160)path.shift();
      }
      return {id,xM:v.xM,yM:v.yM,aglM:v.aglM,state:v.flightState,task:v.taskStatus,online:C.online(state,v)};
    });
    if(record&&timing()-lastSample>=1000){
      lastSample=timing();record.samples.push({ms:lastSample,fleet});
    }
  }
  function monitor(){
    const key=[focus(),view(),state.nativeFocusVehicleId,...state.channels].join('/');
    if(key!==lastView){
      log('upper',{channels:state.channels,nativeFocus:state.nativeFocusVehicleId});lastView=key;
    }
    let changed=false;
    for(const job of monitored){
      const r=C.receipt(state,job);
      if(job.seen!==r.status){
        if(jobs.includes(job))changed=true;
        job.seen=r.status;log('receipt',{vehicle:job.id,status:r.status,action:job.action,reason:r.reason||'',executionId:r.executionId||job.executionId});
      }
    }
    if(changed&&jobs.length){
      const counts={};
      for(const job of jobs){
        const s=job.seen||'unknown';counts[s]=(counts[s]||0)+1;
      }
      const text=Object.entries(counts).map(([s,n])=>(labels[s]||s)+' '+n).join(' · ');
      message('最近操作 · '+text,!!(counts.failed||counts.unknown));
    }
    monitored=monitored.filter(j=>['executing','paused','pending','unknown'].includes(j.seen));
  }
  function disconnect(){
    if(connected)log('disconnect');
    connected=false;
    if(pending){pending=null;$('confirm').close();message('连接中断，预览已失效，请核对 UE 状态。',true);}
    showBanner('等待本机 UE · 已停用操作');render();
  }
  async function refresh(){
    if(!local())throw Error('请用 Start-Station.cmd 启动本机 UE');
    const res=await fetch('/api/state',{cache:'no-store',signal:AbortSignal.timeout(2100)});
    if(!res.ok)throw Error('UE 状态不可用');
    const s=C.validate(await res.json());
    const fresh=!state||s.sessionId!==state.sessionId;
    if(!fresh&&s.sequence<state.sequence)return;
    if(fresh&&state){
      if(record)finish('session_changed');
      pending=null;for(const el of all('dialog[open]'))el.close();
      lastView='';message('UE 会话已更换。已重置机组，请重新核对。',true);
    }
    state=s;lastRead=performance.now();
    if(fresh){
      let cohort;
      try{cohort=JSON.parse(sessionStorage.getItem('station.cohort'));}catch{}
      if(cohort?.session===s.sessionId){
        try{resetGroup(cohort.first,cohort.count);}catch{resetGroup(1,6);}
      }else resetGroup(1,6);
      $('first').value=ids[0];$('size').value=ids.length;
      if(!warn)message('勾选成员，开始巡检。点机号可切换上屏。');
    }
    if(!connected){log('reconnect');showBanner('');}
    connected=true;monitor();sample();render();
  }
  async function poll(){
    if(!busy&&!loading){
      loading=true;try{await refresh();}catch(e){disconnect();}finally{loading=false;}
      if(autoFrame&&connected){
        autoFrame=false;
        if(!state.manualControl&&state.selectedVehicleIds.length===state.vehicles.length&&state.nativeLayout==='single'&&
          state.viewMode==='overview'&&!state.vehicles.some(v=>v.taskStatus==='executing')){
          await operate(()=>setView('follow',ids[0]));
        }
      }
    }
    setTimeout(poll,280);
  }
  async function send(kind,params){
    if(!local()||frozen())throw Error('UE 未连接，未下发');
    const requestId=crypto.randomUUID(),sessionId=state.sessionId;
    const res=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kind,...params,sessionId,requestId}),signal:AbortSignal.timeout(3500)});
    const reply=await res.json();
    if(reply.requestId!==requestId||state.sessionId!==sessionId)throw Error('UE 会话或回执不匹配');
    log('command',{command:kind,requestId,action:params.action||params.mode,status:reply.status,
      vehicle:params.vehicleId,executionId:reply.executionId,groupCommandId:reply.groupCommandId,reason:reply.reason});
    if(!res.ok||!['accepted','completed'].includes(reply.status))throw Error(reply.reason||'UE 拒绝该操作');
    return reply;
  }
  async function operate(fn){
    if(busy||frozen())return;
    busy=true;render();
    try{
      while(loading)await new Promise(r=>setTimeout(r,12));
      if(frozen())throw Error('连接中断');
      await fn();
    }catch(err){
      message(err.name==='TimeoutError'?'回执超时，请核实 UE 状态后再操作。':err.message,true);
      log('error',{reason:err.message});
    }finally{
      try{await refresh();}catch{disconnect();}
      busy=false;render();
    }
  }
  async function setView(mode,id,order=ids){
    log('viewRequest',{vehicle:id,action:mode});
    const quad=mode==='quad', vehicleIds=mode==='overview'||quad?ids:[id];
    await send('selection',{vehicleId:id,vehicleIds});
    if(quad){
      await send('channels',{vehicleIds:C.channels(order,id)});
      await send('nativeLayout',{layout:'quad'});
    }else await send('view',{mode,vehicleId:id});
  }
  function look(id){
    if(busy||pending||frozen()||!ids.includes(id))return;
    switchingView=true;
    bank=Math.floor(ids.indexOf(id)/bankSize);
    operate(async()=>{
      if(view()==='quad'&&state.channels.includes(id)){
        await send('nativeLayout',{layout:'quad',focusVehicleId:id});return;
      }
      if(auxiliary&&!state.channels.includes(id))await send('channels',{vehicleIds:C.channels(ids,id)});
      await setView(['follow','overview'].includes(view())?'follow':'gimbal',id);
    }).finally(()=>{switchingView=false;});
  }
  all('[data-view]').forEach(el=>el.onclick=()=>operate(()=>setView(el.dataset.view,ids.includes(focus())?focus():ids[0])));
  $('aux').onclick=()=>{
    if(auxiliary&&!auxiliary.closed){auxiliary.close();return;}
    const id=ids.includes(focus())?focus():ids[0];
    auxiliary=openStationMonitor(()=>frozen()||busy||!ids.includes(focus())||!state.channels.every(i=>ids.includes(i))?null:state,look,()=>{
      auxiliary=null;$('aux').setAttribute('aria-pressed','false');log('closeMonitor');
    });
    if(!auxiliary){message('请允许浏览器打开主次监看窗口',true);return;}
    $('aux').setAttribute('aria-pressed','true');log('openMonitor');
    operate(async()=>{
      await send('channels',{vehicleIds:C.channels(ids,id)});
      await setView('gimbal',id);
    });
  };
  addEventListener('pagehide',()=>auxiliary?.close());
  $('all').onclick=()=>setMembers(members.length===ids.length?[]:[...ids]);
  $('only').onclick=()=>{if(ids.includes(focus()))setMembers([focus()]);};
  $('fit').onclick=()=>{exitLocator();map.fit();log('fit');};
  $('fitRoutes').onclick=()=>{exitLocator();map.fit(true);log('fitRoutes');};
  for(const [id,factor] of [['plus',1.3],['minus',1/1.3]])$(id).onclick=()=>{map.zoom(factor);log('zoom',{factor});};
  $('typeSource').onchange=()=>{
    const models=new Set(state.vehicles.map(v=>StationFlow.model(v)));
    $('typeHint').textContent=$('typeSource').value==='demo'?'演练标签为多旋翼、固定翼、复合翼，不改变 UE 飞行模型。':
      'UE 回传 '+models.size+' 种机型 · '+[...models].join('、')+(models.size===1?'。单一机型直接展开机号。':'');
  };
  $('setup').onclick=()=>{
    $('typeSource').value=demo?'demo':'ue';
    $('typeSource').onchange();
    $('subject').value=subject;$('first').max=state.vehicles.length;$('first').value=ids[0];$('size').value=ids.length;
    for(const field of all('#config input,#config select'))field.disabled=!!record;
    $('setupNote').textContent=record?'正在记录，本轮设置只读。先点击顶部「结束记录」再更换机型或分组。':'切组会清空核查标记，保留原组草稿。';
    $('settings').showModal();
  };
  $('config').onsubmit=e=>{
    e.preventDefault();
    if(record||busy||frozen())return;
    const first=Number($('first').value),size=Number($('size').value);
    try{
      const group=C.cohort(state,first,size);
      if(ids.join()!==group.join()){
        if(planner.overlaps(ids)||ids.some(id=>['executing','paused'].includes(vehicle(id).taskStatus)))throw Error('本组仍有任务，请先结束任务再切组。');
        resetGroup(first,size);
      }
      demo=$('typeSource').value==='demo';
      try{sessionStorage.setItem('station.models',demo?'demo':'ue');}catch{}
      subject=$('subject').value;
      $('settings').close();operate(()=>setView('overview',ids[0]));
    }catch(err){$('setupNote').textContent=err.message;}
  };
  function render(){
    const offline=frozen(),blocked=offline||busy;
    $('health').className=offline?'bad':'good';
    $('health').textContent=offline?'UE 未连接':'● UE 本地仿真';
    $('fps').textContent=offline?'':Math.round(state.smoothedFPS||0)+' FPS';
    for(const b of all('#liveTools button, .card button, #setup, #record, #execute, #apply'))b.disabled=blocked;
    $('record').disabled=!record&&blocked;
    $('record').classList.toggle('on',!!record);
    if(record)$('record').textContent='结束记录 · '+Math.floor(timing()/1000)+'s';
    else $('record').textContent='开始记录';
    $('setup').disabled=blocked;
    $('apply').disabled=blocked||!!record;
    $('alarms').disabled=$('stageLabel').disabled=!state;
    if(state)renderAlerts(state,ids,offline);
    if(!state)return;
    const id=focus(),v=vehicle(id),mode=view(),inside=ids.includes(id);
    const visible=ids.map(i=>({...vehicle(i),modelName:StationFlow.model(vehicle(i),demo),online:!offline&&C.online(state,vehicle(i))}));
    $('count').textContent=visible.filter(v=>v.online).length+'/'+ids.length+' 在线 · UE 共 '+state.vehicles.length+' 架';
    $('focus').textContent=offline?'—':(mode==='quad'&&!state.nativeFocusVehicleId?'四路':(inside?'':'组外 ')+'U'+fmt(id));
    $('mode').textContent=offline?'等待同步':(state.running?'':'仿真暂停 · ')+(modes[mode]||mode);
    all('[data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===mode));
    const ch=$('channels');
    if(mode==='quad'&&!offline){
      const sig=state.channels.join(',');
      if(ch.dataset.ids!==sig){
        ch.dataset.ids=sig;
        ch.replaceChildren(...state.channels.map(i=>{
          const btn=document.createElement('button');btn.textContent='U'+fmt(i);btn.dataset.channel=i;btn.onclick=()=>look(i);return btn;
        }));
      }
      for(const b of ch.children){
        b.disabled=blocked||!ids.includes(b.dataset.channel);
        b.setAttribute('aria-pressed',b.dataset.channel===state.nativeFocusVehicleId);
      }
    }else{
      ch.dataset.ids='';
      ch.textContent=offline?'上次机位，仅供参考':inside&&v?
        '相对高度 '+Math.round(v.aglM)+' m　电量 '+Math.round(v.batteryPct)+'%':'点击下方机号进入本组';
    }
    for(const b of all('[data-mark]')){
      b.disabled=blocked||!inside||!C.online(state,v)||v.videoFrozen||!(mode==='gimbal'||mode==='follow'||(mode==='quad'&&state.nativeFocusVehicleId===id));
      b.setAttribute('aria-pressed',marks[id]===b.dataset.mark);
    }
    $('checked').textContent='已核查 '+Object.keys(marks).length+'/'+ids.length+' · 复查 '+Object.values(marks).filter(m=>m==='review').length;
    $('checkHint').textContent=offline?'等待连接':!inside?'请选本组飞机':!C.online(state,v)||v.videoFrozen?'画面不可用':
      mode==='overview'||(mode==='quad'&&!state.nativeFocusVehicleId)?'先聚焦单路':
      !['follow','gimbal','quad'].includes(mode)?'先切机载':'标记 U'+fmt(id)+' · 不控飞';
    $('members').textContent='指令对象 '+members.length+'/'+ids.length;
    $('only').textContent=inside?'只选 U'+fmt(id):'焦点在组外';
    $('only').disabled=blocked||!inside;
    $('all').textContent=members.length===ids.length?'清空':'全选';
    for(const b of all('[data-op]')){
      const action=b.dataset.op;
      b.disabled=blocked||planner.overlaps(members)||!members.length||(!state.running&&action!=='hover')||
        (['pause','resume'].includes(action)&&!C.targets(state,members,action).length);
    }
    $('receipts').disabled=!jobs.length;
    const ui=planner.update(visible);
    const executing=C.targets(state,members,'pause').length,paused=C.targets(state,members,'resume').length;
    const ops=$('liveTools').querySelector('.ops');
    ops.classList.toggle('both',!!(executing&&paused));
    ops.querySelector('[data-op=pause]').hidden=!!paused&&!executing;
    ops.querySelector('[data-op=resume]').hidden=!paused;
    const unavailable=members.filter(id=>!C.online(state,vehicle(id)));
    const occupied=members.some(id=>vehicle(id).flightState!=='hover'||['executing','paused'].includes(vehicle(id).taskStatus));
    const inspect=ops.querySelector('[data-op=inspect]');
    inspect.disabled=inspect.disabled||!!unavailable.length||occupied;
    const reason=offline?'UE 未连接，操作已锁定':!members.length?'先勾选指令对象':
      planner.overlaps(members)?'所选飞机正在执行任务图':!state.running?'UE 仿真已暂停':
      unavailable.length?'U'+idsText(unavailable)+' 遥测不可用，请取消勾选':
      executing||paused?[executing?'可暂停 '+executing+' 项':'',paused?'可继续 '+paused+' 项':''].filter(Boolean).join(' · '):
      occupied?'巡检需所选飞机全部悬停':'暂无巡检可暂停或继续';
    $('actionHint').hidden=planner.live();
    $('actionHint').textContent=reason+(!jobs.length?' · 下发后可查回执':'');
    $('receipts').title=jobs.length?'查看最近一次指令的逐机结果':'先下发巡检、悬停或返航指令';
    $('receipts').textContent=jobs.length?'逐机回执 '+jobs.length:'逐机回执';
    $('liveTools').classList.toggle('monitoring',planner.live());
    $('report').hidden=planner.live()||!showMessage;
    const warnings=ui.alerts;
    const assigned=planner.live()?planner.targets():ui.preview||members;
    $('scopeIds').hidden=planner.live();
    $('scopeIds').textContent=assigned.length&&assigned.length<=7?assigned.map(id=>'U'+fmt(id)).join('  ·  '):'';
    $('members').title=assigned.map(id=>'U'+fmt(id)).join('、');
    if(ui.preview)$('members').textContent='预选成员 '+assigned.length+'/'+ids.length;
    const composite=titleKey&&ui.split.length?' [views '+ui.split.length+' '+ui.split.map(i=>'U'+fmt(i)).join(',')+' '+ui.videoState+']':'';
    if(document.title!==baseTitle+composite)document.title=baseTitle+composite;
    for(const [i,b] of [...$('pages').children].entries()){
      const part=visible.slice(i*bankSize,(i+1)*bankSize),alarm=part.filter(v=>warnings.has(v.id));
      const busyCount=part.filter(v=>['executing','paused'].includes(v.taskStatus)).length;
      b.textContent=fmt(part[0].id)+'–'+fmt(part.at(-1).id)+'  ✓'+part.filter(v=>assigned.includes(v.id)).length+
        ' · 任务 '+busyCount+(alarm.length?' · 异常 '+alarm.length:'');
      b.classList.toggle('amber',!!alarm.length);b.setAttribute('aria-pressed',i===bank);
    }
    for(const item of visible){
      const card=$('v'+item.id),picked=assigned.includes(item.id),mark=marks[item.id];
      card.querySelector('.pick').disabled=blocked||planner.live();
      card.hidden=Math.floor(ids.indexOf(item.id)/bankSize)!==bank;
      card.classList.toggle('focus',id===item.id&&!offline);card.classList.toggle('member',picked);
      card.querySelector('.pick').setAttribute('aria-pressed',picked);
      const status=card.querySelector('.cardtop span');
      status.textContent=!item.online?'未知':item.taskStatus==='paused'?'暂停':
        item.flightState==='route'?(planner.overlaps([item.id])?'航线':'巡检'):
        ({returnHome:'返航',hover:'悬停',manual:'手动'})[item.flightState]||item.flightState;
      status.dataset.tone=!item.online?'red':['paused','executing'].includes(item.taskStatus)?'yellow':'';
      const kind=card.querySelector('.kind');
      kind.textContent=(demo?'演练·':'')+item.modelName;
      card.querySelector('.metrics').textContent=item.online?'电量 '+Math.round(item.batteryPct)+'% · '+Math.round(item.aglM)+' m':'遥测不可用';
      const flag=card.querySelector('.flag');
      flag.className='flag '+(mark==='ok'?'done':mark||'');
      const progress=['executing','paused'].includes(item.taskStatus)?Math.round(item.progressPct)+'% · ':'';
      const alert=warnings.has(item.id)?StationFlow.alarm(warnings.get(item.id)):null;
      flag.dataset.tone=alert?.tone||'';
      flag.textContent=alert?alert.text:progress+(mark==='ok'?'已通过':mark==='review'?'需复查':'未核查');
    }
    const paths=(pending?.action==='inspect'?pending.jobs:monitored).filter(j=>j.points).map(j=>j.points);
    map.update({frame:state.coordinateFrame,group:visible,focus:id,scope:assigned,paths,tracks,ui,reset:resetMap});resetMap=false;
    if($('details').open&&$('details').dataset.mode==='receipt')showReceipts();
  }
  function preview(action){
    if(!members.length||pending||busy||frozen())return;
    const chosen=[...members],batch=[];
    try{
      if(action==='inspect'){
        for(const id of chosen)batch.push({id,action,points:C.inspection(state,vehicle(id))});
      }else if(['pause','resume'].includes(action)){
        for(const ex of C.targets(state,chosen,action)){
          for(const m of ex.members)batch.push({id:m.vehicleId,action,executionId:ex.executionId});
        }
        if(!batch.length)throw Error('没有可操作的巡检执行项');
      }else{
        for(const id of chosen)batch.push({id,action});
      }
    }catch(err){message(err.message,true);return;}
    pending={action,jobs:batch,session:state.sessionId};
    log('preview',{action,ids:batch.map(j=>j.id)});
    $('question').textContent=opNames[action]+' · '+batch.length+' 架';
    $('scope').textContent='本次对象　'+idsText(batch.map(j=>j.id));
    $('explain').textContent=({
      inspect:'各机从当前位置沿虚线完成一圈模拟巡检，约 20 秒。下发后可分机暂停或悬停。',
      pause:'只暂停上述正在执行的巡检。其余任务保持原状。',
      resume:'继续以上已暂停的巡检，其他成员保持原状。',
      hover:'悬停会终止所选飞机正在执行的任务，之后无法继续原任务。',
      returnHome:'终止上述成员当前任务，返回 UE 初始悬停点，不降落。'
    })[action]+(batch.length<chosen.length?' 已排除无对应执行项的成员。':'');
    render();$('confirm').showModal();
  }
  all('[data-op]').forEach(b=>b.onclick=()=>preview(b.dataset.op));
  function cancel(){
    if(pending)log('cancel',{action:pending.action});
    pending=null;$('confirm').close();render();
  }
  $('confirm').oncancel=e=>{e.preventDefault();cancel();};
  $('cancel').onclick=cancel;
  async function dispatch(p){
    await refresh();
    if(state.sessionId!==p.session)throw Error('UE 会话已变更，请重新预览。');
    if(planner.overlaps(p.jobs.map(j=>j.id)))throw Error('成员正在执行任务图，请先核对进度。');
    const {action}=p;
    jobs=p.jobs;
    log('confirm',{action,ids:jobs.map(j=>j.id)});
    message('正在核对 UE 回执…');
    try{
      if(action==='inspect'){
        // One plan per vehicle avoids stacking the group at a single waypoint.
        const plans=jobs.map(j=>({...j,planId:'capacity-'+crypto.randomUUID()}));
        for(const j of plans){
          const pts=C.inspection(state,vehicle(j.id));
          if(JSON.stringify(pts)!==JSON.stringify(j.points))throw Error('机位已变化，请重新预览。');
        }
        for(const j of plans){
          await send('plan',{phase:'apply',planId:j.planId,vehicleIds:[j.id],points:j.points,polygon:[]});
        }
        await refresh();
        if(state.sessionId!==p.session)throw Error('会话已变更');
        for(const j of plans){
          const plan=state.plans.find(v=>v.planId===j.planId&&v.phase==='apply');
          if(!plan||plan.vehicleIds.join()!==j.id)throw Error('UE 未确认预期的巡检方案');
          j.appliedAt=plan.updatedAt;
        }
        for(const [index,j] of plans.entries()){
          const reply=await send('executePlan',{action:'start',planId:j.planId,appliedAt:j.appliedAt,speedMps:10});
          jobs[index].executionId=reply.executionId;
        }
      }else if(['pause','resume'].includes(action)){
        const current=C.targets(state,jobs.map(j=>j.id),action);
        for(const executionId of new Set(jobs.map(j=>j.executionId))){
          if(!current.some(ex=>ex.executionId===executionId))throw Error('任务状态已变化，请刷新后再试');
          await send('executePlan',{action,executionId});
          jobs.filter(j=>j.executionId===executionId).forEach(j=>j.issued=true);
        }
      }else{
        const request=await send('groupCommand',{action:'preview',operation:action,vehicleIds:jobs.map(j=>j.id)});
        const groupCommandId=request.groupCommandId;
        await send('groupCommand',{action:'confirm',groupCommandId});
        for(const j of jobs)j.groupCommandId=groupCommandId;
      }
    }catch(err){
      for(const j of jobs){
        if(['pause','resume'].includes(action)?!j.issued:!j.executionId&&!j.groupCommandId){
          j.error='未确认 · '+err.message;
        }
      }
      throw err;
    }finally{
      monitored.push(...jobs);
    }
    message('已发出'+opNames[action]+' · 请查看逐机回执');
  }
  $('execute').onclick=()=>{
    if(!pending||busy||frozen())return;
    const p=pending;pending=null;$('confirm').close();
    operate(()=>dispatch(p));
  };
  all('[data-mark]').forEach(b=>b.onclick=()=>{
    if(frozen()||!ids.includes(focus()))return;
    const id=focus(),mark=b.dataset.mark;
    marks[id]=mark;log('mark',{vehicle:id,mark});
    message('U'+fmt(id)+' · '+(mark==='ok'?'已通过':'需复查'));render();
  });
  function dialog(mode,title){
    $('details').dataset.mode=mode;$('title').textContent=title;
    $('content').replaceChildren();
    if(!$('details').open)$('details').showModal();
  }
  function entry(title,description){
    const box=document.createElement('div');box.className='entry';
    const h=document.createElement('b');h.textContent=title;
    const text=document.createElement('p');text.textContent=description;
    box.append(h,text);$('content').append(box);return box;
  }
  function showReceipts(){
    dialog('receipt','最近操作 · 逐机结果');
    for(const j of jobs){
      const r=C.receipt(state,j);
      entry('U'+fmt(j.id)+'　'+opNames[j.action]+'　'+(labels[r.status]||r.status),
        r.reason||('进度 '+Math.round(r.progressPct??0)+'%'+(frozen()?' · 上次回传':'')));
    }
  }
  $('receipts').onclick=()=>{log('openReceipts');showReceipts();};
  function download(r,ext){
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([ext==='csv'?C.csv(r):JSON.stringify(r,null,2)],{type:ext==='csv'?'text/csv;charset=utf-8':'application/json'}));
    link.download='SwarmCC-UE-'+r.id.replace(/[:.]/g,'-')+'.'+ext;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  }
  function history(){
    dialog('history','操作实验记录');
    if(warn)entry('请及时导出',warn);
    if(!archive.length)entry('本浏览器暂无已结束记录','点击开始记录后进行巡检。结束时保存到此浏览器。');
    for(const r of [...archive].reverse()){
      const s=r.stats;
      const box=entry((r.subject||'匿名')+' · '+new Date(r.id).toLocaleString('zh-CN'),
        r.ids.length+' 架 · '+(r.durationMs/1000).toFixed(1)+' 秒 · 核查 '+Object.keys(r.marks).length+' 架 · 切换焦点 '+s.focusChanges+' 次 · 确认操作 '+s.operations+' 次'+(r.result==='session_changed'?' · 会话中断':''));
      const line=document.createElement('div');line.className='line';
      for(const ext of ['json','csv']){
        const b=document.createElement('button');b.textContent='导出 '+ext.toUpperCase();b.onclick=()=>download(r,ext);line.append(b);
      }
      box.append(line);
    }
  }
  function finish(result){
    if(!record)return;
    log('finish',{status:result});
    Object.assign(record,{result,durationMs:timing(),marks:{...marks},stats:C.stats(record.events),
      latest:jobs.map(j=>({...j,receipt:C.receipt(state,j)}))});
    archive.push(record);record=null;
    try{localStorage.setItem(archiveKey,JSON.stringify(archive));}
    catch{warn='本轮只在内存中，关闭网页前请导出 JSON。';}
    if(result==='submitted'){render();history();}
  }
  $('record').onclick=()=>{
    if(record){finish('submitted');return;}
    if(frozen())return;
    marks={};started=performance.now();lastSample=-1000;lastView='';
    record={version:2,variant:'B',modelSource:demo?'demo':'ue',source:state.source,sessionId:state.sessionId,id:new Date().toISOString(),subject,
      ids:[...ids],screen:[innerWidth,innerHeight],events:[],samples:[]};
    log('start');monitor();sample();render();
    message('记录中 · 核查标记已清空，结束记录不停止飞行。');
  };
  $('history').onclick=history;$('help').onclick=()=>$('guide').showModal();
  all('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  window.addEventListener('beforeunload',e=>{if(record){e.preventDefault();e.returnValue=true;}});
  addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.target.matches('input,select')||document.querySelector('dialog[open]'))return;
    if(/^[1-7]$/.test(e.key)&&Number(e.key)<=bankSize)look(ids[bank*bankSize+Number(e.key)-1]);
  });
  document.addEventListener('click',e=>{
    const el=e.target.closest('button,canvas,select');
    if(el)log('interaction',{action:el.id||el.dataset.page||el.dataset.tool||el.className||el.tagName});
  },true);
  const planner=stationPlanner({$,setMembers,render,log,operate,send,refresh,setView,look,exitLocator,
    get demo(){return demo;},get state(){return state;},get ids(){return ids;},get members(){return members;},
    get blocked(){return frozen()||busy||!!pending;},get offline(){return frozen();}});
  render();
  if(local())poll();else showBanner('请双击项目根目录 Start-Station.cmd，连接 UE 原生窗口');
})();
