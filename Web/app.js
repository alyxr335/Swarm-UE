(() => {
  'use strict';
  const C=window.SwarmCore,M=window.SwarmMap,$=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
  const upper=new URLSearchParams(location.search).get('screen')==='upper';
  const names={overview:'集群总览',follow:'单机跟随',gimbal:'机载云台',free:'自由观察'};
  const S={data:null,received:0,connected:false,polling:false,failures:0,panel:'control',layout:'single',expanded:null,filter:'all',dirty:false,editingVehicle:null,optionKey:'',channelsDirty:false,planDirty:false,planPreview:false,planPhase:'empty',draw:'none',planId:'web-preview',points:[],polygon:[],history:[],zoom:1,pan:{x:0,y:0},forcedLevel:null,lastAlertKey:'',sessionCounter:0,armedVehicle:null,manualPhase:'idle',executionId:null};
  let desk,dragPoint=null;
  const frameViews=new Map(),clientId=globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(16).slice(2)}`;let requestCounter=0,toastTimer=null,channelBus=null;
  try{S.layout=localStorage.getItem('swarmcc-ue-layout-v1')==='quad'?'quad':'single';channelBus=new BroadcastChannel('swarmcc-ue-view-v1');channelBus.onmessage=e=>{if(e.data?.kind==='layout'){setLayout(e.data.layout,false)}else if(e.data?.kind==='focus'){S.expanded=e.data.id;refreshFrameViews()}}}catch(_){/* Same-origin storage is optional; UE remains authoritative. */}
  const num=(v,d=0)=>C.finite(v)?v.toFixed(d):'—';
  const pad=id=>String(id??'—').padStart(2,'0');
  const selected=()=>S.data?.vehicles?.find(v=>v.id===S.data.selectedVehicleId);
  const scopeIds=()=>C.observationIds(S.data);
  const scopeLabel=()=>C.observationLabel(S.data);
  const primaryContext=()=>`${S.data?.viewMode}:${S.data?.selectedVehicleId}:${S.data?.viewMode==='overview'?scopeIds().join(','):''}`;
  const serverNow=()=>S.data?S.data.serverTime+(performance.now()-S.received):Date.now();
  const time=v=>C.finite(v)&&v>0?new Date(v).toLocaleTimeString('zh-CN',{hour12:false}):'—';
  const seconds=v=>Number.isFinite(v)?(v<1000?Math.round(v)+' ms':(v/1000).toFixed(1)+' s'):'—';
  const text=(sel,value)=>{const el=$(sel);if(el&&el.textContent!==String(value))el.textContent=value};
  const elem=(tag,cls,content)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(content!==undefined)el.textContent=content;return el};
  function toast(message){text('#toast',message);$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3500)}
  function receipt(message,kind=''){text('#receipt',message);$('#receipt').className='receipt '+kind;if(upper)toast(message)}
  function isConnected(){return S.connected&&performance.now()-S.received<3000}
  function setConnection(value,message){if(!value&&S.connected){cancelMapGesture();disarmManual('连接中断');cancelGimbalGesture()}S.connected=value;text('#connection',value?'UE 已连接':'UE 未连接');$('#connection').classList.toggle('offline',!value);text('#serviceStatus',message|| (value?'本机 UE 服务 · 数据与画面分别监测':'服务未连接；保留最后数据，操作暂停'));updateHealthSummary();updateControls()}
  function updateHealthSummary(){
    if(!S.data)return;
    text('#nativeRate',isConnected()&&C.finite(S.data.smoothedFPS)?S.data.smoothedFPS.toFixed(1)+' FPS':'— FPS');
    const vehicles=S.data.vehicles,count=vehicles.length,groups=new Set(vehicles.map(v=>v.groupId)).size;
    if(!isConnected()){text('#fleetCount',`遥测陈旧 · ${count} 架缓存`);text('#mapSummary',`${count} 架缓存 · ${groups} 任务群 · 末次位置，等待重连`);return}
    const online=vehicles.filter(v=>C.telemetryStatus(v,serverNow()).kind==='live').length;
    text('#fleetCount',`${online} / ${count} 架在线`);text('#mapSummary',`${count} 架实际接入 · ${groups} 任务群 · ${online} 架遥测在线`);
  }
  async function command(kind,fields={},label='操作',options={}){
    const session=options.sessionId||S.data?.sessionId;
    if(!session||!options.release&&(!isConnected()||session!==S.data?.sessionId)){if(!options.quiet)receipt('UE 尚未连接，未发送操作。','error');return null}
    const requestId=`web-${clientId}-${++requestCounter}`;
    const body={requestId,sessionId:session,kind,...fields};const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),5000);
    if(!options.quiet)receipt(`${label} · 等待 UE 回读`,'pending');
    try{
      const response=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:abort.signal,cache:'no-store',keepalive:!!options.release});
      const r=await response.json();if(S.data?.sessionId!==session&&!options.release&&!options.allowLateAcquire)throw Error('UE 会话已变化，旧操作结果不再采用');
      if(!response.ok||!['completed','accepted'].includes(r.status)||r.requestId!==requestId)throw Error(r.reason||r.errorCode||'UE 未确认应用');
      if(!options.quiet)receipt(r.status==='accepted'?`${label} · UE 已受理，等待执行进度`:`${label} · UE 已应用 ${time(r.appliedAt)}`,r.status==='accepted'?'pending':'success');if(!options.quiet)pollState();return r;
    }catch(error){if(!options.quiet)receipt(error.name==='AbortError'?`${label} · 回执超时，结果待核实；请查看回读值`:`${label} · ${error.message}`,'error');return null}finally{clearTimeout(timer)}
  }
  async function pollState(){
    if(S.polling)return;S.polling=true;const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),2500);
    try{
      const response=await fetch('/api/state',{cache:'no-store',signal:abort.signal});if(!response.ok)throw Error('服务状态 '+response.status);
      const data=await response.json();if(data.schemaVersion!==1||!data.sessionId||!Array.isArray(data.vehicles)||!C.finite(data.serverTime))throw Error('状态结构与 v1 协议不符');
      if(data.source!=='UE_LOCAL_SIMULATION')throw Error('当前来源不是授权的 UE 本地仿真');
      if(S.data?.sessionId===data.sessionId&&data.sequence<S.data.sequence)return;
      const changedSession=S.data?.sessionId&&S.data.sessionId!==data.sessionId,changedVehicle=S.data?.selectedVehicleId!==data.selectedVehicleId,changedView=S.data&&S.data.viewMode!==data.viewMode,changedScope=S.data&&C.observationIds(S.data).join(',')!==C.observationIds(data).join(',');
      if(changedSession||changedVehicle){disarmManual(changedSession?'UE 会话更新':'观察对象变化');cancelGimbalGesture()}else if(changedView)cancelGimbalGesture();
      if(changedSession){dragPoint=null;S.loadedPlanRevision=null;for(const f of frameViews.values())f.reset();S.dirty=false;S.channelsDirty=false;S.points=[];S.polygon=[];S.history=[];S.planPreview=false;S.planDirty=false;S.planPhase='empty';S.expanded=null;S.executionId=null;S.sessionCounter++;toast('UE 会话已更新，已清除旧帧与未提交输入')}
      const recovering=!isConnected();
      S.data=data;S.received=performance.now();S.failures=0;setConnection(true);
      if(recovering&&!upper)receipt('UE 已同步 · '+data.vehicles.length+' 架本地仿真','success');
      desk?.update();
      if(changedView||changedVehicle||changedScope&&data.viewMode==='overview')for(const f of frameViews.values())if(f.camera==='primary')f.reset();
      if(changedVehicle){S.dirty=false;S.editingVehicle=data.selectedVehicleId;syncGimbal(true);if($('#planScope').value==='selected'&&(S.points.length||S.polygon.length)){S.planDirty=true;S.planPreview=false}}
      updateUI();refreshFrameViews();
    }catch(error){S.failures++;if(!S.data||performance.now()-S.received>3000){setConnection(false,location.protocol==='file:'?'请通过 http://127.0.0.1:8765/ 打开 UE 联调页面':'UE 服务暂不可达 · 正在重连');if(S.data)renderMap()}}
    finally{S.polling=false;clearTimeout(timer)}
  }

  const manual=new window.SwarmInput.PressLease({
    send:(fields,sessionId)=>command('manual',fields,'单机手动操控',{quiet:true,sessionId,release:fields.action==='release',allowLateAcquire:fields.action==='acquire'}),
    onState:(phase,hold,reason)=>{S.manualPhase=phase;if(phase==='failed'){S.armedVehicle=null;receipt('手动输入未被 UE 确认，已释放控制。请查看飞机状态后重新接管。','error')}if(phase==='released'){$$('[data-move]').forEach(b=>b.classList.remove('held'));text('#manualState',(reason||'松手')+' · 已请求悬停')}updateManual()}
  });
  function disarmManual(reason='已退出手动接管'){S.armedVehicle=null;const release=manual.stop(reason);S.manualPhase='idle';$$('[data-move]').forEach(b=>b.classList.remove('held'));text('#manualState',reason+' · 方向按钮已锁定');return release}
  function updateManual(){
    const v=selected(),live=isConnected()&&C.telemetryStatus(v,serverNow()).kind==='live'&&S.data?.running;
    if(S.armedVehicle&&(!live||S.armedVehicle!==v?.id))disarmManual('对象或链路不可用');
    const armed=live&&S.armedVehicle===v?.id,held=manual.snapshot();
    $('#armManual').disabled=!live;$('#armManual').classList.toggle('active',!!armed);text('#armManual',armed?'退出 UAV '+pad(v.id)+' 手动接管':'接管当前单机');
    $$('[data-move]').forEach(b=>b.disabled=!armed);$('#manualSpeed').disabled=!!held;$('#hoverNow').disabled=!live;$('#returnHome').disabled=!live;
    text('#manualTarget',v?'UAV '+pad(v.id):'当前单机');
    const states={hover:'悬停',manual:'手动移动',route:'执行航线',returnHome:'返航'};text('#flightState',states[v?.flightState]||'等待 UE 回读');
    const vel=v?.velocity;text('#velocityReadback',vel?`东 ${num(vel.eastMps,1)} / 北 ${num(vel.northMps,1)} / 升 ${num(vel.upMps,1)} m/s`:'—');
    text('#flightTaskReadback',v?.taskStatus?executionLabel(v.taskStatus)+(v.executionId&&C.finite(v.progressPct)?' · '+num(v.progressPct,0)+'%':''):'—');
    if(armed)text('#manualState',S.manualPhase==='acquiring'?'正在获取 UAV '+pad(v.id)+' 控制权…':held?'按住移动中 · 松开悬停':'UAV '+pad(v.id)+' 已接管 · 按住方向移动');
    else if(S.manualPhase!=='failed')text('#manualState','尚未接管 · 方向按钮已锁定');$('#manualState').classList.toggle('armed',!!armed);
  }
  function startManual(button){
    if(manual.snapshot()||S.armedVehicle!==selected()?.id||!isConnected()||document.hidden)return;
    const speed=Number($('#manualSpeed').value);if(!C.finite(speed)||speed<1||speed>5)return;
    const vectors={east:[1,0,0],west:[-1,0,0],north:[0,1,0],south:[0,-1,0],up:[0,0,1],down:[0,0,-1]},vector=vectors[button.dataset.move];if(!vector)return;
    button.classList.add('held');manual.start({vehicleId:S.armedVehicle,sessionId:S.data.sessionId},{eastMps:vector[0]*speed,northMps:vector[1]*speed,upMps:vector[2]*speed});
  }
  const executionLabel=status=>({idle:'待命',executing:'执行中',paused:'已暂停',completed:'已完成',stopped:'已停止',failed:'失败',accepted:'已受理',partial:'部分完成',cancelled:'已取消'}[status]||status||'—');
  function appliedPlan(){return(S.data?.plans||[]).find(p=>p.planId===S.planId&&p.phase==='apply')||null}
  function currentExecution(){const all=(S.data?.executions||[]).filter(e=>e.kind==='route'&&e.planId===S.planId).sort((a,b)=>b.startedAt-a.startedAt);return all.find(e=>['executing','paused'].includes(e.status))||all.find(e=>e.executionId===S.executionId)||all[0]||null}
  function syncAppliedPlan(){const plan=appliedPlan();if(!plan||S.planDirty||S.planPhase==='draft'||S.loadedPlanRevision===plan.updatedAt)return;S.points=(plan.points||[]).map(p=>({...p}));S.polygon=(plan.polygon||[]).map(p=>({...p}));S.planPreview=true;S.planPhase='applied';S.loadedPlanRevision=plan.updatedAt;S.history=[]}
  function updateExecution(){
    const plan=appliedPlan(),run=currentExecution(),points=plan?.points||[],busy=run&&['executing','paused','accepted'].includes(run.status),connected=isConnected();
    text('#executionState',run?executionLabel(run.status):plan?'已应用':'未应用');
    text('#executionScope',plan?`${plan.vehicleIds?.length||0} 架 · ${points.length} 航点 · ${time(plan.updatedAt)} 应用${S.planDirty?'；当前草稿尚未应用':''}${points.length<2?'；区域不可执行':''}`:'等待 UE 已应用方案回读');
    $('#startExecution').disabled=!connected||!S.data?.running||points.length<2||S.planDirty||S.planPhase!=='applied'||!!busy;$('#pauseExecution').disabled=!connected||run?.status!=='executing';$('#resumeExecution').disabled=!connected||run?.status!=='paused';$('#stopExecution').disabled=!connected||!busy;$('#executionSpeed').disabled=!!busy;
    $('#executionProgress').value=C.finite(run?.progressPct)?run.progressPct:0;$('#executionProgress').setAttribute('aria-valuetext',`${num(run?.progressPct,0)}%`);
    const host=$('#executionMembers'),signature=JSON.stringify(run);if(host.dataset.signature!==signature){host.dataset.signature=signature;host.replaceChildren();if(run){host.append(elem('p','note',`UE 回读 ${num(run.progressPct,0)}% · ${run.members?.length||0} 架`));for(const m of run.members||[]){const row=elem('div','execution-member');row.append(elem('span','','UAV '+pad(m.vehicleId)),elem('span','',`${executionLabel(m.status)} · ${num(m.progressPct,0)}% · 航点 ${m.waypointIndex??'—'}/${points.length}`));host.append(row)}}}
  }
  async function executePlan(action){
    const plan=appliedPlan(),run=currentExecution();let payload;
    if(action==='start'){if(!plan||plan.points?.length<2||S.planDirty||S.planPhase!=='applied'){receipt('请先应用包含至少两个航点的完整方案。区域不能直接执行。','error');return}const speedMps=Number($('#executionSpeed').value);if(!C.finite(speedMps)||speedMps<1||speedMps>20){receipt('航线速度应为 1–20 m/s。','error');return}payload={action,planId:plan.planId,appliedAt:plan.updatedAt,speedMps}}else{if(!run?.executionId)return;payload={action,executionId:run.executionId}}
    await disarmManual('切换航线执行');const result=await command('executePlan',payload,{start:'执行已应用航线',pause:'暂停航线',resume:'继续航线',stop:'停止航线'}[action]);if(result?.executionId)S.executionId=result.executionId;await pollState();updateExecution();
  }

  let gimbalGesture=null,gimbalPending=null,gimbalBusy=false,gimbalTimer=null,gimbalLastSend=0,gimbalGeneration=0,wheelTarget=null;
  function gimbalTarget(frame){if(!upper||!isConnected()||S.data?.viewMode!=='gimbal'||frame.state?.kind!=='live')return null;const id=frame.camera==='primary'?S.data.selectedVehicleId:frame.camera;return C.telemetryStatus(S.data.vehicles.find(v=>v.id===id),serverNow()).kind==='live'&&S.data.gimbals?.[id]?id:null}
  function cancelGimbalGesture(){gimbalGeneration++;gimbalGesture=null;gimbalPending=null;wheelTarget=null;clearTimeout(gimbalTimer);gimbalTimer=null}
  function queueGimbal(target,values){
    const caps=S.data?.capabilities||{};gimbalPending={...target,values:{yawDeg:C.clamp(values.yawDeg,caps.yawMin??-180,caps.yawMax??180),pitchDeg:C.clamp(values.pitchDeg,caps.pitchMin??-90,caps.pitchMax??20),fovDeg:C.clamp(values.fovDeg,caps.fovMin??20,caps.fovMax??100)},generation:gimbalGeneration};flushGimbal();
  }
  async function flushGimbal(){
    if(gimbalBusy||!gimbalPending)return;const wait=125-(performance.now()-gimbalLastSend);if(wait>0){clearTimeout(gimbalTimer);gimbalTimer=setTimeout(flushGimbal,wait);return}
    const p=gimbalPending;gimbalPending=null;if(p.sessionId!==S.data?.sessionId||p.context!==primaryContext()||document.hidden||!isConnected()||p.generation!==gimbalGeneration)return;
    gimbalBusy=true;gimbalLastSend=performance.now();const result=await command('gimbal',{vehicleId:p.vehicleId,...p.values},'画面云台操作',{quiet:true});gimbalBusy=false;
    if(!result&&p.generation===gimbalGeneration){cancelGimbalGesture();toast('云台操作未被确认，请查看链路与姿态回读')}else if(p.generation===gimbalGeneration)flushGimbal();
  }
  function installGimbalGesture(frame){
    frame.el.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('button'))return;const id=gimbalTarget(frame);if(!id)return;e.preventDefault();cancelGimbalGesture();frame.el.setPointerCapture(e.pointerId);gimbalGesture={frame,pointerId:e.pointerId,x:e.clientX,y:e.clientY,start:{...S.data.gimbals[id]},vehicleId:id,sessionId:S.data.sessionId,context:primaryContext(),moved:false}});
    frame.el.addEventListener('pointermove',e=>{const g=gimbalGesture;if(!g||g.frame!==frame||g.pointerId!==e.pointerId)return;const dx=e.clientX-g.x,dy=e.clientY-g.y;if(Math.hypot(dx,dy)<3&&!g.moved)return;g.moved=true;frame.suppressClickUntil=performance.now()+500;const width=Math.max(100,frame.el.clientWidth);queueGimbal(g,{yawDeg:g.start.yawDeg+dx/width*g.start.fovDeg,pitchDeg:g.start.pitchDeg-dy/width*g.start.fovDeg,fovDeg:g.start.fovDeg})});
    const end=e=>{if(gimbalGesture?.frame!==frame||gimbalGesture.pointerId!==e.pointerId)return;if(gimbalGesture.moved)frame.suppressClickUntil=performance.now()+500;cancelGimbalGesture()};frame.el.addEventListener('pointerup',end);frame.el.addEventListener('pointercancel',end);frame.el.addEventListener('lostpointercapture',end);
    frame.el.addEventListener('wheel',e=>{const id=gimbalTarget(frame);if(!id)return;e.preventDefault();if(!wheelTarget||wheelTarget.vehicleId!==id||wheelTarget.context!==primaryContext()||performance.now()-wheelTarget.at>700)wheelTarget={vehicleId:id,sessionId:S.data.sessionId,context:primaryContext(),...S.data.gimbals[id]};wheelTarget.at=performance.now();wheelTarget.fovDeg=C.clamp(wheelTarget.fovDeg+Math.sign(e.deltaY)*3,S.data.capabilities?.fovMin??20,S.data.capabilities?.fovMax??100);queueGimbal(wheelTarget,wheelTarget)},{passive:false});
  }

  class FrameView {
    constructor(key,camera,host,mini=false){
      this.key=key;this.camera=camera;this.active=true;this.mini=mini;this.meta=null;this.url=null;this.fetching=false;this.error='';this.samples=[];this.waitingForAdvance=false;this.sourceWasFrozen=false;
      this.el=elem('article','video-tile');this.el.dataset.camera=camera;
      this.img=elem('img');this.img.alt='UE 相机画面';this.img.hidden=true;
      this.empty=elem('div','tile-empty');this.empty.append(elem('h2','',camera==='primary'?'等待 UE 场景':'等待云台画面'),elem('p','','收到真实相机帧后显示，不使用静态场景替代。'));
      this.top=elem('header','tile-top');const name=elem('div');this.title=elem('b','','—');this.subtitle=elem('small','','');name.append(this.title,this.subtitle);this.status=elem('span','tile-state','等待首帧');this.top.append(name,this.status);
      this.overlay=elem('div','tile-overlay');this.overlay.hidden=true;this.overlayTitle=elem('b');this.overlayTime=elem('small');this.overlay.append(this.overlayTitle,this.overlayTime);
      this.footer=elem('footer','tile-footer');this.frameTime=elem('time','','—');this.rate=elem('span','','— fps');this.telemetry=elem('span','','遥测 —');this.footer.append(this.frameTime,this.rate,this.telemetry);
      this.reticle=elem('i','reticle');this.reticle.hidden=true;
      this.el.append(this.img,this.empty,this.top,this.reticle,this.overlay,this.footer);
      if(!mini){this.focus=elem('button','tile-focus','放大');this.focus.setAttribute('aria-label','放大当前相机画面');this.focus.addEventListener('click',e=>{e.stopPropagation();expandCamera(this.camera)});this.el.append(this.focus);this.el.tabIndex=0;this.el.setAttribute('role','button');this.el.setAttribute('aria-label','选择相机通道');this.el.addEventListener('click',()=>{if(performance.now()>(this.suppressClickUntil||0))this.select()});this.el.addEventListener('dblclick',()=>{if(performance.now()>(this.suppressClickUntil||0))expandCamera(this.camera)});this.el.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();this.select()}if(e.key===' '){e.preventDefault();expandCamera(this.camera)}});installGimbalGesture(this)}
      host.append(this.el);this.loop();
    }
    select(){const id=this.camera==='primary'?S.data?.selectedVehicleId:this.camera;if(id&&(id!==S.data?.selectedVehicleId||this.camera!=='primary'&&scopeIds().length!==1))selectVehicle(id)}
    reset(){this.meta=null;this.samples=[];this.waitingForAdvance=false;this.sourceWasFrozen=false;this.img.hidden=true;this.empty.hidden=false;this.reticle.hidden=true;if(this.url)URL.revokeObjectURL(this.url);this.url=null;this.error='';this.request?.abort()}
    destroy(){this.active=false;if(gimbalGesture?.frame===this)cancelGimbalGesture();this.request?.abort();clearTimeout(this.timer);if(this.url)URL.revokeObjectURL(this.url);this.el.remove()}
    async loop(){
      if(!this.active)return;const start=performance.now();
      if(S.data?.sessionId&&!document.hidden){
        this.request=new AbortController();const timeout=setTimeout(()=>this.request.abort(),3000);const session=S.data.sessionId,context=this.camera==='primary'?primaryContext():this.camera;
        try{
          const response=await fetch('/api/frame?camera='+encodeURIComponent(this.camera),{cache:'no-store',signal:this.request.signal});
          if(!response.ok)throw Error(response.status===503?'相机暂未提供帧':response.status===404?'通道不存在':'视频请求失败 '+response.status);
          const meta=C.readFrameHeaders(response.headers);
          if(meta.sessionId!==S.data?.sessionId||session!==S.data?.sessionId)throw Error('等待新会话画面');
          if(this.camera==='primary'&&meta.vehicleId!==S.data.selectedVehicleId)throw Error('正在切换观察对象');
          if(this.camera!=='primary'&&meta.vehicleId!==this.camera)throw Error('相机对象不匹配');
          if(C.acceptFrame(this.meta,meta,session,this.camera)){
            const blob=await response.blob();if(!blob.size)throw Error('收到空图像');
            const url=URL.createObjectURL(blob),probe=new Image();probe.src=url;
            try{await probe.decode()}catch(_){URL.revokeObjectURL(url);throw Error('相机图像解码失败')}
            const currentContext=this.camera==='primary'?primaryContext():this.camera;
            if(!this.active||session!==S.data?.sessionId||context!==currentContext){URL.revokeObjectURL(url);throw Error('观察上下文已更新，等待匹配帧')}
            const old=this.url;this.url=url;this.img.src=url;this.img.hidden=false;this.empty.hidden=true;if(old)URL.revokeObjectURL(old);
            const objectChanged=this.meta&&this.meta.vehicleId!==meta.vehicleId;if(objectChanged)this.samples=[];
            this.meta=meta;this.waitingForAdvance=false;this.samples.push(performance.now());this.samples=this.samples.filter(t=>performance.now()-t<=5000);
          }else if(!this.meta){throw Error('等待匹配的当前相机帧')}
          this.error='';
        }catch(error){if(error.name!=='AbortError')this.error=error.message;else this.error='视频源响应超时';if(this.meta)this.waitingForAdvance=true}
        finally{clearTimeout(timeout)}
      }
      this.update();if(this.active)this.timer=setTimeout(()=>this.loop(),Math.max(40,(this.mini?450:180)-(performance.now()-start)));
    }
    update(){
      if(!this.active)return;
      const data=S.data,source=data?.cameras?.[this.camera],id=source?.vehicleId||(this.camera==='primary'?data?.selectedVehicleId:this.camera),vehicle=data?.vehicles?.find(v=>v.id===id);
      const frozen=!!source?.frozen;if(frozen)this.waitingForAdvance=true;
      if(this.sourceWasFrozen&&!frozen)this.waitingForAdvance=true;this.sourceWasFrozen=frozen;
      const mismatch=this.meta&&this.meta.vehicleId!==id;
      if(mismatch){this.img.hidden=true;this.empty.hidden=false;this.empty.firstElementChild.textContent='正在切换观察对象'}
      const media=C.mediaStatus(this.meta?{...this.meta,waitingForAdvance:this.waitingForAdvance||mismatch}:null,serverNow(),frozen);
      this.state=media;this.title.textContent=this.camera==='primary'?(names[data?.viewMode]||'三维观察'):'UAV '+pad(id);
      this.subtitle.textContent=vehicle?(this.camera==='primary'&&data?.viewMode==='overview'?`观察范围 ${scopeLabel()} · 镜头锚点 UAV ${pad(id)}`:`${vehicle.groupId} / ${vehicle.squadId} · ${this.camera==='primary'?'镜头对象 UAV '+pad(id):'机载云台'}`):'尚未接入';
      this.status.textContent=media.kind==='missing'?(this.error||'等待首帧'):media.label;this.status.className='tile-state '+(media.kind==='live'?'normal-text':media.kind==='frozen'?'danger-text':'');
      this.el.classList.toggle('selected',id===data?.selectedVehicleId);
      this.overlay.hidden=media.kind!=='frozen'||mismatch;
      this.overlayTitle.textContent=frozen?'视频源已冻结':media.label;this.overlayTime.textContent=`最后帧 ${time(this.meta?.capturedAt)} · ${seconds(media.ageMs)} 前`;
      this.frameTime.textContent=this.meta?`${time(this.meta.capturedAt)} · #${this.meta.frameSeq}`:'未收到源帧';
      this.samples=this.samples.filter(t=>performance.now()-t<=5000);
      const rate=C.measuredFps(this.samples);
      this.rate.textContent=(media.kind==='live'?(rate===null?'—':rate.toFixed(1)):media.kind==='missing'?'—':'0.0')+' fps · '+seconds(media.ageMs);
      const ts=C.telemetryStatus(vehicle,serverNow());this.telemetry.textContent=ts.kind==='live'?`${num(vehicle.aglM,1)} m AGL`:(ts.kind==='lost'?'遥测失联':'遥测陈旧');
      this.reticle.hidden=media.kind==='missing'||mismatch||this.camera==='primary'&&data?.viewMode!=='gimbal';
      this.el.classList.toggle('gimbal-interactive',!!gimbalTarget(this));
      if(this.focus){this.focus.hidden=S.layout!=='quad'||!!S.expanded;this.el.setAttribute('aria-label',`${this.title.textContent}，${this.status.textContent}`)}
    }
  }
  function refreshFrameViews(){
    const desired=[];
    if(upper){
      const channels=S.data?.channels||[];const single=S.layout!=='quad'||!!S.expanded;
      $('#videoGrid').classList.toggle('single',single);$('#returnGrid').hidden=!S.expanded;
      if(single)desired.push([S.expanded||'primary',$('#videoGrid'),false]);
      else for(let i=0;i<4;i++)if(channels[i])desired.push([channels[i],$('#videoGrid'),false]);
      if(!single&&!channels.length){if(!$('#upperEmpty')){const el=elem('div','tile-empty');el.id='upperEmpty';el.append(elem('h2','','等待四路相机'),elem('p','','UE 通道返回后将显示实际渲染画面。'));$('#videoGrid').append(el)}}else $('#upperEmpty')?.remove();
    }else if(S.panel==='camera')desired.push(['primary',$('#miniFrameHost'),true]);
    const keys=new Set(desired.map(([camera])=>(upper?'upper:':'mini:')+camera));
    for(const[key,view]of frameViews)if(!keys.has(key)){view.destroy();frameViews.delete(key)}
    for(const[camera,host,mini]of desired){const key=(upper?'upper:':'mini:')+camera;if(!frameViews.has(key))frameViews.set(key,new FrameView(key,camera,host,mini));else host.append(frameViews.get(key).el)}
  }
  function openPanel(panel){
    if(upper||!['control','camera','channels','alerts','planning','review'].includes(panel))return;
    const target=$('#panel-'+panel);if(!target)return;
    if(S.panel!==panel){
      disarmManual('切换操作页');cancelGimbalGesture();cancelMapGesture();
      // Leaving the planning tab must not leave invisible map drawing armed.
      S.draw='none';$('#drawHint').hidden=true;$$('[data-draw]').forEach(b=>b.classList.toggle('active',b.dataset.draw==='none'));
      S.panel=panel;$('.panel-scroll').scrollTop=0;
    }
    $$('[data-panel]').forEach(b=>{const active=b.dataset.panel===panel;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active))});
    $$('.panel-content').forEach(el=>el.hidden=el!==target);
    refreshFrameViews();updateControls();
  }
  function setLayout(layout,broadcast=true){S.layout=layout==='quad'?'quad':'single';S.expanded=null;try{localStorage.setItem('swarmcc-ue-layout-v1',S.layout);if(broadcast)channelBus?.postMessage({kind:'layout',layout:S.layout})}catch(_){}$$('[data-layout]').forEach(b=>b.classList.toggle('active',b.dataset.layout===S.layout));refreshFrameViews()}
  function expandCamera(id){if(S.layout!=='quad'||id==='primary')return;requestNativeLayout('quad',id)}
  async function requestNativeLayout(layout,focusVehicleId=''){const r=await command('nativeLayout',{layout,focusVehicleId},layout==='quad'?(focusVehicleId?'聚焦原生云台':'开启 UE 原生四路'):'返回单画面');if(r)await pollState()}
  function selectVehicle(id){if(!S.data?.vehicles.some(v=>v.id===id))return;disarmManual('切换观察对象');cancelGimbalGesture();S.dirty=false;command('selection',{vehicleId:id,vehicleIds:[id]},'观察 UAV '+pad(id))}
  function selectObservation(ids,preferred){const valid=[...new Set(ids)].filter(id=>S.data?.vehicles.some(v=>v.id===id));if(!valid.length)return;disarmManual('切换观察范围');cancelGimbalGesture();const focus=valid.includes(preferred)?preferred:valid.includes(S.data.selectedVehicleId)?S.data.selectedVehicleId:valid[0];S.dirty=false;return command('selection',{vehicleId:focus,vehicleIds:valid},`设置 ${valid.length} 架观察范围`)}

  function updateControls(){
    const connected=isConnected();$$('[data-requires-connection]').forEach(el=>el.disabled=!connected);
    const vehicle=selected(),ts=C.telemetryStatus(vehicle,serverNow()),hasGimbal=!!S.data?.gimbals?.[vehicle?.id];
    const enabled=connected&&hasGimbal&&ts.kind==='live';
    $$('#gimbalForm input, #gimbalForm button').forEach(el=>el.disabled=!enabled);
    $$('[data-view]').forEach(b=>b.disabled=!connected||!S.data?.capabilities?.viewModes?.includes(b.dataset.view));
    $('#applyPlan').disabled=!connected||!S.planPreview||S.planDirty;
    $('#loadShortRoute').disabled=!connected||ts.kind!=='live'||!!(S.points.length||S.polygon.length)||(S.data?.plans||[]).some(p=>p.planId===S.planId&&p.phase==='draft');
    $('#simulation').disabled=!connected;
    $$('#channelSelectors select').forEach(el=>el.disabled=!connected);
    updateManual();updateExecution();
  }
  function syncGimbal(force=false){
    const vehicle=selected(),g=S.data?.gimbals?.[vehicle?.id];if(!g)return;
    const fields={yaw:'yawDeg',pitch:'pitchDeg',fov:'fovDeg'},caps=S.data.capabilities||{};
    for(const[id,key]of Object.entries(fields)){
      const min=caps[id+'Min'],max=caps[id+'Max'];if(C.finite(min)){ $('#'+id).min=min;$('#'+id+'Number').min=min}if(C.finite(max)){$('#'+id).max=max;$('#'+id+'Number').max=max}
      if(force||!S.dirty&&!$('#gimbalForm').contains(document.activeElement)){if(C.finite(g[key])){$('#'+id).value=g[key];$('#'+id+'Number').value=g[key];text('#'+id+'Out',num(g[key])+'°')}}
    }
    text('#gimbalReadback',`${num(g.yawDeg)}° / ${num(g.pitchDeg)}° / FOV ${num(g.fovDeg)}°`);
    text('#gimbalState',S.dirty?'有未应用修改':'UE 姿态回读');
  }
  async function applyGimbal(values){
    const id=S.data?.selectedVehicleId;if(!id)return;
    const p=values||{yawDeg:Number($('#yawNumber').value),pitchDeg:Number($('#pitchNumber').value),fovDeg:Number($('#fovNumber').value)},caps=S.data.capabilities||{};
    for(const[k,key]of [['yaw','yawDeg'],['pitch','pitchDeg'],['fov','fovDeg']])if(!C.finite(p[key])||p[key]<caps[k+'Min']||p[key]>caps[k+'Max']){receipt('云台参数超出 UE 支持范围，请检查输入。','error');return}
    const token=JSON.stringify(p),r=await command('gimbal',{vehicleId:id,...p},'应用 UAV '+pad(id)+' 云台');
    if(r&&S.data?.selectedVehicleId===id){const current=JSON.stringify({yawDeg:Number($('#yawNumber').value),pitchDeg:Number($('#pitchNumber').value),fovDeg:Number($('#fovNumber').value)});if(values||current===token){S.dirty=false;await pollState();syncGimbal(true)}}
  }
  function updateOptions(){
    const vehicles=S.data?.vehicles||[],key=vehicles.map(v=>v.id+':'+v.groupId+':'+v.squadId).join('|');
    if(key!==S.optionKey){S.optionKey=key;$('#vehicleSelect').replaceChildren();for(const v of vehicles){const o=elem('option','',`UAV ${pad(v.id)}`);o.value=v.id;$('#vehicleSelect').append(o)}
      const old=[...$('#channelSelectors').querySelectorAll('select')].map(s=>s.value);$('#channelSelectors').replaceChildren();for(let i=0;i<4;i++){const row=elem('label','channel-selector'),label=elem('span','',`CH ${String(i+1).padStart(2,'0')}`),select=elem('select');select.dataset.channelIndex=i;select.setAttribute('aria-label',`通道 ${i+1} 飞机`);for(const v of vehicles){const o=elem('option','',`UAV ${pad(v.id)} · ${v.squadId}`);o.value=v.id;select.append(o)}select.value=old[i]||S.data?.channels?.[i]||'';select.addEventListener('change',()=>S.channelsDirty=true);row.append(label,select);$('#channelSelectors').append(row)}
    }
    if(document.activeElement!==$('#vehicleSelect'))$('#vehicleSelect').value=S.data?.selectedVehicleId||'';
    if(!S.channelsDirty)$$('[data-channel-index]').forEach((el,i)=>{if(document.activeElement!==el)el.value=S.data?.channels?.[i]||''});
  }
  function updateUI(){
    if(!S.data)return;const data=S.data,vehicle=selected(),now=serverNow(),online=data.vehicles.filter(v=>C.telemetryStatus(v,now).kind==='live').length;
    if(data.nativeLayout&&S.layout!==data.nativeLayout)setLayout(data.nativeLayout,false);S.expanded=data.nativeFocusVehicleId||null;window.SwarmMissions?.update(data);
    updateHealthSummary();text('#clock',time(now));text('#simulation',data.running?'暂停仿真':'继续仿真');
    text('#selectedTitle',vehicle?'UAV '+pad(vehicle.id):'未选择');text('#selectedGroup',vehicle?`${vehicle.groupId} 任务群 / ${vehicle.squadId}`:'选择仅改变观察对象');text('#observationScope',`观察范围：${scopeLabel()} · 非群控`);text('#observeAll',`观察全群 · ${data.vehicles.length} 架`);
    const bat=$('#battery');bat.replaceChildren(document.createTextNode(num(vehicle?.batteryPct)),elem('small','','%'));bat.className=vehicle?.batteryPct<25?'warning-text':'';
    $('#altitude').replaceChildren(document.createTextNode(num(vehicle?.aglM,1)),elem('small','','m'));
    const ts=C.telemetryStatus(vehicle,now);text('#telemetryAge',ts.kind==='live'?seconds(ts.ageMs):ts.kind==='missing'?'—':ts.kind==='lost'?'失联':'陈旧');$('#telemetryAge').className=ts.kind==='live'?'normal-text':'danger-text';
    text('#heightReadback',`${num(vehicle?.mslM,1)} / ${num(vehicle?.aglM,1)} m`);text('#positionReadback',vehicle?`${num(vehicle.lat,5)}, ${num(vehicle.lon,5)}`:'—');
    text('#viewReadback',names[data.viewMode]||data.viewMode);$$('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===data.viewMode));
    text('#observerTitle',S.layout==='quad'&&!S.expanded?'多机云台监看':S.expanded?'UAV '+pad(S.expanded)+' · 云台':names[data.viewMode]||'三维观察');text('#observerContext',vehicle?`网页辅助监看 · 观察 ${scopeLabel()} · 当前镜头 UAV ${pad(vehicle.id)}`:'等待对象');text('#upperSelection',vehicle?`镜头 UAV ${pad(vehicle.id)} / 观察 ${scopeIds().length} 架`:'尚未选择');text('#gestureHint',data.viewMode==='gimbal'?'拖动画面转云台 · 滚轮调 FOV · 主副屏优先使用 UE 原生窗口':'网页辅助监看 · 主副屏优先使用 UE 原生实时窗口');
    $('#mapEmpty').hidden=data.vehicles.length>0;updateOptions();syncGimbal();syncAppliedPlan();updateAlerts();updateChannels();renderMap();updateControls();
  }
  function updateChannels(){
    if(!S.data)return;const ids=S.data.channels||[],now=serverNow();let live=0;
    for(const id of ids){const m=S.data.nativeChannels?.find(c=>c.vehicleId===id)||S.data.cameras?.[id];if(m&&C.age(m.capturedAt,now)<=2000&&!m.frozen)live++}
    text('#channelSummary',`${live} 源更新 / ${ids.length} 路`);
    const host=$('#channelStatus');for(const child of [...host.children])if(!ids.includes(child.dataset.id))child.remove();
    for(const id of ids){let row=[...host.children].find(el=>el.dataset.id===id);if(!row){row=elem('button');row.dataset.id=id;const name=elem('span');name.append(elem('b','','UAV '+pad(id)),elem('small','',''));row.append(name,elem('span'));row.addEventListener('click',()=>requestNativeLayout('quad',id));host.append(row)}const m=S.data.nativeChannels?.find(c=>c.vehicleId===id)||S.data.cameras?.[id],ms=C.age(m?.capturedAt,now),live=ms<=2000&&!m?.frozen;row.firstElementChild.lastElementChild.textContent=m?`源帧 #${m.frameSeq} · ${time(m.capturedAt)}`:'相机尚未提供元数据';row.lastElementChild.textContent=live?'源更新中':m?.frozen?'已冻结':'等待帧';row.lastElementChild.className=live?'normal-text':'warning-text';row.classList.toggle('active',id===S.data.selectedVehicleId)}
    text('#toggleFreeze',selected()?.videoFrozen?'恢复所选视频':'冻结所选视频');text('#toggleLink',selected()?.linkState==='connected'?'断开所选链路':'恢复所选链路');
  }
  function updateAlerts(){
    const all=C.sortedAlerts(S.data?.alerts||[]),type=$('#alertType'),ackState=$('#ackState').value;
    const groups=window.SwarmReview.by(all,'type');
    const opts=JSON.stringify([...groups].map(([k,v])=>[k,v.length]));
    if(type.dataset.opts!==opts){
      const last=type.value;type.replaceChildren(new Option('全部类别',''));
      for(const [k,list] of groups)type.add(new Option((desk?.names[k]||k)+' ×'+list.length,k));
      if(groups.has(last))type.value=last;type.dataset.opts=opts;
    }
    const visible=all.filter(a=>(!type.value||a.type===type.value)&&(!ackState||a.acknowledged===(ackState==='done'))).filter(a=>S.filter==='all'||S.filter==='P1'&&['P0','P1'].includes(a.severity)||a.severity===S.filter);text('#alertCount',all.length);text('#alertSummary',`${visible.length} 事件 / ${new Set(visible.map(a=>a.vehicleId)).size} 架`);
    const signature=JSON.stringify([visible,S.data?.selectedVehicleId,isConnected()]);if(signature===S.lastAlertKey)return;S.lastAlertKey=signature;const host=$('#alertList');host.replaceChildren();
    if(!visible.length){host.append(elem('p','empty-list','当前筛选下没有预警事件'));return}
    const ids=[...new Set(visible.map(a=>a.vehicleId))];for(const id of ids){const events=visible.filter(a=>a.vehicleId===id),card=elem('article','alert-card'),head=elem('header','alert-row-head'),locate=elem('button','','UAV '+pad(id)),count=elem('span','quiet-value',events.length+' 条关联事件');locate.disabled=!isConnected();locate.addEventListener('click',()=>{desk?.stack();desk?.focus(S.data.vehicles.find(v=>v.id===id)?.groupId);selectVehicle(id);const v=S.data?.vehicles.find(v=>v.id===id);if(v)centerMap(v.mapX,v.mapY,3.2)});head.append(locate,count);card.append(head);for(const a of events){const high=['P0','P1'].includes(a.severity),event=elem('div','alert-event'+(high?' high':'')),line=elem('div'),severity=elem('span','severity'+(high?' high':''),a.severity);line.append(severity,document.createTextNode(' '),elem('strong','',a.message));event.append(line,elem('p','',`${time(a.occurredAt)} · ${a.acknowledged?'已收悉 · 故障保留':'待收悉'} · ${desk?.names[a.type]||a.type}`));card.append(event)}const ack=elem('button','ack-button',events.every(a=>a.acknowledged)?'已确认收到':'确认收到');ack.disabled=events.every(a=>a.acknowledged)||!isConnected();ack.addEventListener('click',()=>command('ack',{alertIds:events.filter(a=>!a.acknowledged).map(a=>a.id)},'收悉 UAV '+pad(id)+' 事件'));card.append(ack);host.append(card)}
  }

  const svgNS='http://www.w3.org/2000/svg';
  function svgEl(tag,attrs={}){const el=document.createElementNS(svgNS,tag);for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el}
  function mapLevel(){return S.autoLevel=S.forcedLevel||window.SwarmReview.level(S.zoom,S.autoLevel)}
  function centerMap(x,y,zoom){S.zoom=C.clamp(zoom,.65,9);S.pan={x:800-x*S.zoom,y:533.5-y*S.zoom};S.forcedLevel=null;renderMap()}
  function mapScaleFactor(){const m=$('#map').getScreenCTM();return m?1/(Math.hypot(m.a,m.b)*S.zoom):1}
  function renderMap(){
    if(upper)return;updateTerrainReadout();$('#mapWorld').setAttribute('transform',`translate(${S.pan.x} ${S.pan.y}) scale(${S.zoom})`);text('#mapZoom',Math.round(S.zoom*100)+'%');if(!S.data)return;const level=mapLevel(),vehicles=S.data.vehicles.filter(v=>C.finite(v.mapX)&&C.finite(v.mapY)),now=serverNow();
    $('#mapWorld').setAttribute('transform',`translate(${S.pan.x} ${S.pan.y}) scale(${S.zoom})`);$$('[data-level]').forEach(b=>b.classList.toggle('active',b.dataset.level===level));text('#mapZoom',Math.round(S.zoom*100)+'%');
    const buckets=new Map();for(const v of vehicles){const key=level==='group'?v.groupId:level==='squad'?v.squadId:v.id;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(v)}
    const host=$('#markers'),keep=new Set(),scale=mapScaleFactor(),narrow=$('.map-pane').clientWidth<700,observed=scopeIds();
    const labels=[],existing=new Map([...host.children].map(g=>[g.dataset.key,g]));
    const centers=new Map([...buckets].map(([key,members])=>[key,{x:members.reduce((s,v)=>s+v.mapX,0)/members.length,y:members.reduce((s,v)=>s+v.mapY,0)/members.length}]));
    for(const[key,members]of buckets){const center=centers.get(key),crowded=level!=='vehicle'&&[...centers].some(([other,p])=>other!==key&&Math.abs(p.y-center.y)/scale<44&&Math.abs(p.x-center.x)/scale<185),compact=narrow||crowded;keep.add(key);let g=existing.get(key);if(!g){g=svgEl('g',{class:'map-marker',tabindex:'0',role:'button'});g.dataset.key=key;g.append(svgEl('rect',{class:'hit',x:-20,y:-25,width:170,height:66,rx:8}),svgEl('circle',{class:'anchor-ring',r:13,fill:'none','stroke-width':1.2}),svgEl('circle',{class:'dot',r:5,stroke:'#12313e','stroke-width':2}),svgEl('text',{x:21,y:-1}),svgEl('text',{class:'status',x:21,y:19}));g.addEventListener('click',e=>{if(e.detail===0&&!mapGesture.consumed)activateMarker(g)});g.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();activateMarker(g)}});g.addEventListener('pointerenter',e=>showTooltip(g,e));g.addEventListener('pointerleave',()=>$('#mapTooltip').hidden=true);host.append(g)}
      const x=members.reduce((s,v)=>s+v.mapX,0)/members.length,y=members.reduce((s,v)=>s+v.mapY,0)/members.length,lost=members.filter(v=>!isConnected()||C.telemetryStatus(v,now).kind!=='live'),alerts=(S.data.alerts||[]).filter(a=>members.some(v=>v.id===a.vehicleId)),affected=new Set([...lost.map(v=>v.id),...alerts.map(a=>a.vehicleId)]).size,color=lost.length||alerts.some(a=>['P0','P1'].includes(a.severity))?'#f0a2b2':affected?'#f1cf7c':'#9ad0c2';
      const isSelected=members.some(v=>v.id===S.data.selectedVehicleId);g._members=members;g._center={x,y};g.setAttribute('transform',`translate(${x} ${y}) scale(${scale})`);g.querySelector('.anchor-ring').setAttribute('stroke',isSelected?'#e5f5ef':color);g.querySelector('.anchor-ring').setAttribute('r',isSelected?15:level==='vehicle'?7:11);g.querySelector('.dot').setAttribute('fill',lost.length?'#213946':color);g.querySelector('.dot').setAttribute('stroke',color);
      const fullLabel=level==='vehicle'?'UAV '+pad(key):`${key} ${level==='group'?'任务群':'分队'} · ${members.length} 架`,statusLabel=level==='vehicle'?(C.telemetryStatus(members[0],now).kind!=='live'?'最后位置':affected?'关注 '+alerts.length+' 事件':'在线'):lost.length?`${lost.length} 架陈旧 / ${members.length} 架`:affected?`关注 ${affected} / ${members.length} 架`:'全部正常';
      const scopeSelected=observed.length===members.length&&members.every(v=>observed.includes(v.id)),showDetail=level==='vehicle'?isSelected:!narrow||scopeSelected;
      const shortStatus=lost.length?`陈旧 ${lost.length}/${members.length}`:affected?`关注 ${affected}/${members.length}`:'全部正常';
      const texts=g.querySelectorAll('text');texts[0].textContent=level==='vehicle'?(isSelected?'UAV ':'')+pad(key):compact?`${key}${level==='group'?'群':'队'}·${members.length}架`:fullLabel;texts[0].setAttribute('x',compact||level==='vehicle'&&!isSelected?12:21);texts[0].setAttribute('y',compact&&!showDetail?4:-1);texts[0].style.fontSize=compact||level==='vehicle'&&!isSelected?'13px':'16px';texts[1].textContent=showDetail?(compact&&level!=='vehicle'?shortStatus:statusLabel):'';texts[1].setAttribute('x',compact?12:21);texts[1].style.fill=color;g.querySelector('.hit').setAttribute('width',compact?Math.max(82,texts[0].textContent.length*9+30):170);g.querySelector('.hit').setAttribute('height',compact&&!showDetail?45:66);g.setAttribute('aria-label',fullLabel+'，'+statusLabel);
      if(level!=='vehicle'&&narrow){
        const left=center.x<800;
        const align=left?'end':'start';
        for(const t of texts){t.setAttribute('text-anchor',align);t.setAttribute('x',left?-15:15)}
        const hit=g.querySelector('.hit');hit.setAttribute('x',-14);hit.setAttribute('y',-14);hit.setAttribute('width',28);hit.setAttribute('height',28);
        texts[0].setAttribute('y',-1);texts[1].setAttribute('y',14);
      }else{for(const t of texts)t.removeAttribute('text-anchor')}
      if(level==='vehicle'){
        const hit=g.querySelector('.hit');
        for(const [attr,value] of Object.entries({x:-10,y:-10,width:20,height:20}))hit.setAttribute(attr,value);
        labels.push({id:key,x:x/scale,y:y/scale,g,rank:isSelected?3:affected?2:1});
      }else if(affected){
        texts[1].textContent=(lost.length?'未知 '+lost.length+' · ':'')+'异常 '+affected;
        if(!narrow)texts[1].setAttribute('x',compact?12:21);
      }
    }
    if(labels.length){
      const positions=window.SwarmReview.place(labels);
      for(const {id,g,rank}of labels){
        const pos=positions.get(id),[title,hint]=g.querySelectorAll('text');
        const show=pos&&($('#showNumbers').checked||rank>1);
        title.style.display=hint.style.display=show?'':'none';
        let leader=g.querySelector('.label-leader');
        if(rank===3&&show){
          if(!leader){leader=svgEl('line',{class:'label-leader',stroke:'#e7f1f4','stroke-opacity':.9,'pointer-events':'none'});g.prepend(leader)}
          const x=pos.dx<0?pos.dx+77:pos.dx,y=pos.dy+12,len=Math.hypot(x,y)||1;
          leader.setAttribute('x1',x*12/len);leader.setAttribute('y1',y*12/len);leader.setAttribute('x2',x);leader.setAttribute('y2',y);
        }else leader?.remove();
        if(show){for(const t of [title,hint])t.setAttribute('x',pos.dx);
          title.setAttribute('y',pos.dy+(rank===3?14:12));hint.setAttribute('y',pos.dy+32);
        }
      }
    }
    for(const el of [...host.children])if(!keep.has(el.dataset.key))el.remove();renderCoverage(S.data.vehicles,observed);renderDirection();renderPlan();
    const width=S.data.coordinateFrame?.widthM;if(C.finite(width))text('#mapScale',`地图宽约 ${(width/S.zoom/1000).toFixed(1)} km · 北向上`);
  }
  function activateMarker(g){if(!isConnected())return;const m=g._members;desk?.stack();desk?.focus(m[0].groupId);if(m.length===1){selectVehicle(m[0].id);return}selectObservation(m.map(v=>v.id));centerMap(g._center.x,g._center.y,mapLevel()==='group'?2.25:4);}
  let footprintKey='';
  function renderCoverage(vehicles,observed){
    const k=JSON.stringify([S.data.sessionId,isConnected(),$('#showCoverage').checked,$('#coverageRadius').value,$('#showFootprints').checked,observed,S.data.coordinateFrame,vehicles.map(v=>[v.id,v.groupId,v.mapX,v.mapY,v.aglM,v.flightState,C.telemetryStatus(v,serverNow()).kind])]);
    if(k===footprintKey){
      for(const circle of $$('#coverageLayer [data-stale-footprint]')){
        const id=circle.dataset.staleFootprint,v=vehicles.find(item=>item.id===id);
        circle.querySelector('title').textContent='UAV '+pad(id)+' 末次足迹 · '+seconds(C.telemetryStatus(v,serverNow()).ageMs)+' 前 · 未计入覆盖';
      }
      return;
    }
    footprintKey=k;
    const host=$('#coverageLayer'),enabled=$('#showCoverage').checked;host.replaceChildren();$('#coverageReadout').hidden=!enabled;$('#coverageSettings').hidden=!enabled;if(!enabled)return;
    const radius=Number($('#coverageRadius').value),frame=S.data?.coordinateFrame;
    const model=window.SwarmCoverageModel.build(vehicles,frame,serverNow(),radius,isConnected());
    S.coverageData=model;text('#coverageRadiusValue',radius+' m');
    const errors=model.groups.filter(g=>g.error).length;
    text('#coverageParticipation',model.error||`${model.contributorCount} / ${vehicles.length} 架参与${model.excludedCount?' · '+model.excludedCount+' 架未计入':''}${errors?' · '+errors+' 群边界不可用':''}`);
    text('#coverageReadout',model.error||`覆盖示意 · 假定 ${radius} m · ${model.contributorCount}/${vehicles.length} 架${errors?' · 边界不可用':''}`);
    if(model.error)return;
    const defs=svgEl('defs');host.append(defs);
    // The union is in physical metres. Separate axis scales preserve that model
    // even when the map rectangle's pixel and ground aspect ratios differ.
    const metric=svgEl('g',{transform:`scale(${1600/frame.widthM} ${1067/frame.heightM})`});host.append(metric);
    for(const[groupIndex,group]of model.groups.entries()){
      const color=['#a9d5ef','#9adbc9','#b6ceee','#b3dfce'][groupIndex%4],id='coverage-fill-'+groupIndex;
      const gradient=svgEl('radialGradient',{id,cx:'.45',cy:'.4',r:'.65'});
      gradient.append(svgEl('stop',{offset:0,'stop-color':color,'stop-opacity':.06}),svgEl('stop',{offset:.72,'stop-color':color,'stop-opacity':.18}),svgEl('stop',{offset:1,'stop-color':color,'stop-opacity':.32}));defs.append(gradient);
      const focused=observed.length<vehicles.length&&group.members.some(v=>observed.includes(v.id));
      const layer=svgEl('g',{'data-coverage-group':group.id,'data-contributors':group.live.length});metric.append(layer);
      const d=group.geometry?.path;
      if(d){
        const path=svgEl('path',{d,class:'coverage-shape',fill:`url(#${id})`,'fill-rule':'evenodd',stroke:color,'stroke-opacity':focused?1:.8,'stroke-width':focused?1.8:1.2,'vector-effect':'non-scaling-stroke'});
        const title=svgEl('title');title.textContent=`${group.id} 群 · ${group.live.length}/${group.members.length} 架参与 · 假定水平半径 ${radius} m · 非实测覆盖`;path.append(title);layer.append(path);
        if(focused)layer.append(svgEl('path',{d,fill:'none',stroke:'#e2f7f0','stroke-width':3.5,'stroke-opacity':.5,'stroke-dasharray':'7 6','vector-effect':'non-scaling-stroke'}));
      }
      if($('#showFootprints').checked)for(const c of group.live.filter(c=>observed.includes(c.id)))layer.append(svgEl('circle',{cx:c.x,cy:c.y,r:c.r,'data-footprint-id':c.id,fill:'none',stroke:color,'stroke-opacity':.55,'stroke-width':.8,'stroke-dasharray':'3 4','vector-effect':'non-scaling-stroke'}));
      // Cached locations remain visible as dashed outlines, never as live fill.
      for(const c of group.stale){
        const circle=svgEl('circle',{cx:c.x,cy:c.y,r:c.r,'data-stale-footprint':c.id,fill:'none',stroke:'#a8afb4','stroke-opacity':.45,'stroke-width':1,'stroke-dasharray':'4 6','vector-effect':'non-scaling-stroke'});
        const title=svgEl('title');title.textContent=`UAV ${pad(c.id)} 末次足迹 · ${seconds(c.ageMs)} 前 · 未计入覆盖`;circle.append(title);layer.append(circle);
      }
    }
  }
  function showTooltip(g,e){
    const members=g._members||[],now=serverNow(),bad=members.filter(v=>!isConnected()||C.telemetryStatus(v,now).kind!=='live').length,tip=$('#mapTooltip');
    tip.replaceChildren(elem('b','',g.getAttribute('aria-label')),elem('div','',members.length===1?`电量 ${num(members[0].batteryPct)}% · AGL ${num(members[0].aglM,1)} m`:`${members.length-bad} 架遥测在线 · 点击展开`));
    if($('#showCoverage').checked){
      const live=new Set((S.coverageData?.groups||[]).flatMap(group=>group.live.map(c=>c.id))),count=members.filter(v=>live.has(v.id)).length;
      tip.append(elem('div','',`覆盖参与 ${count}/${members.length} · 假定半径 ${$('#coverageRadius').value} m`));
      if(members.length===1&&!count){const age=C.telemetryStatus(members[0],now).ageMs;tip.append(elem('div','',bad?`末次遥测 ${seconds(age)} 前 · 未计入当前覆盖`:'落地或高度不可用 · 未计入覆盖'))}
    }
    const r=$('.map-pane').getBoundingClientRect();tip.style.left=Math.min(r.width-295,Math.max(10,e.clientX-r.left+18))+'px';tip.style.top=Math.min(r.height-140,Math.max(90,e.clientY-r.top-55))+'px';tip.hidden=false;
  }
  function renderDirection(){const host=$('#directionLayer');host.replaceChildren();const v=selected(),g=S.data?.gimbals?.[v?.id];if(!v||!g||!C.finite(v.mapX)||!C.finite(v.mapY))return;const a=(v.yawDeg+g.yawDeg)*Math.PI/180,length=125,half=g.fovDeg*Math.PI/360,point=angle=>[v.mapX+Math.cos(angle)*length,v.mapY-Math.sin(angle)*length],l=point(a-half),r=point(a+half),end=point(a);const stale=C.telemetryStatus(v,serverNow()).kind!=='live';host.append(svgEl('path',{d:`M${v.mapX} ${v.mapY}L${l.join(' ')}L${r.join(' ')}Z`,fill:'url(#fovFill)',stroke:stale?'#b49ba5':'#a7ddcd','stroke-width':1.5,'stroke-dasharray':'5 5','vector-effect':'non-scaling-stroke'}),svgEl('path',{d:`M${v.mapX} ${v.mapY}L${end.join(' ')}`,stroke:'#d1e9df','stroke-width':1,'vector-effect':'non-scaling-stroke'}));const label=svgEl('text',{x:end[0]+5,y:end[1],fill:'#d6ede5','font-size':12/S.zoom,stroke:'#163442','stroke-width':2/S.zoom,'paint-order':'stroke'});label.textContent=stale?'最后云台方向':'云台方向示意';host.append(label)}
  function renderPlan(){const host=$('#planLayer');host.replaceChildren();if(S.polygon.length){host.append(svgEl('polygon',{points:S.polygon.map(p=>`${p.mapX},${p.mapY}`).join(' '),fill:'#f1cf7c','fill-opacity':.09,stroke:'#f1cf7c','stroke-width':2,'stroke-dasharray':S.planPhase==='applied'&&!S.planDirty?'':'7 5','vector-effect':'non-scaling-stroke'}))}if(S.points.length){host.append(svgEl('polyline',{points:S.points.map(p=>`${p.mapX},${p.mapY}`).join(' '),fill:'none',stroke:'#a4d8ef','stroke-width':2.5,'vector-effect':'non-scaling-stroke'}));S.points.forEach((p,i)=>{host.append(svgEl('circle',{cx:p.mapX,cy:p.mapY,r:5/S.zoom,fill:'#193541',stroke:'#a4d8ef','stroke-width':1.5/S.zoom}));const t=svgEl('text',{x:p.mapX+8/S.zoom,y:p.mapY-8/S.zoom,fill:'#edf9ff','font-size':12/S.zoom});t.textContent=i+1;host.append(t)})}text('#routeCount',S.points.length);text('#areaCount',S.polygon.length);text('#planState',S.planDirty?'未应用草稿':S.planPhase==='applied'?'已应用场景':S.planPreview?'已预览':'未编辑');if(S.panel==='planning'&&S.draw!=='none'){
      const list=S.draw==='route'?S.points:S.polygon;
      list.forEach((p,i)=>host.append(svgEl('circle',{class:'edit-point','data-vertex':i,cx:p.mapX,cy:p.mapY,r:8*mapScaleFactor(),fill:S.draw==='route'?'#9ed0ed':'#f1cf7c',stroke:'#112532','stroke-width':2,'vector-effect':'non-scaling-stroke'})));
    }
    const sig=JSON.stringify([S.points,S.polygon]);if($('#planPointList').dataset.sig!==sig){syncPointChoice();$('#planPointList').dataset.sig=sig;$('#planPointList').replaceChildren();S.points.forEach((p,i)=>{const row=elem('div','point-row');row.append(elem('span','',`航点 ${i+1}`),elem('span','',`${p.mapX.toFixed(0)}, ${p.mapY.toFixed(0)} · ${p.aglM} m`));$('#planPointList').append(row)})}}
  const choice=$('#pointChoice');
  function pointSelection(){
    const [kind,index]=choice.value.split('/');
    const list=kind==='route'?S.points:S.polygon,i=Number(index);
    return {list,i,p:list[i]};
  }
  function pointValues(){
    const {p}=pointSelection();
    $('#adjustPoint').disabled=!p;
    $('#pointX').value=p?p.mapX.toFixed(3):'';
    $('#pointY').value=p?p.mapY.toFixed(3):'';
  }
  function syncPointChoice(){
    const prior=choice.value;
    choice.replaceChildren();
    for(const [kind,items]of [['route',S.points],['area',S.polygon]]){
      items.forEach((_,i)=>choice.add(new Option((kind==='route'?'航点 ':'区域顶点 ')+(i+1),kind+'/'+i)));
    }
    if([...choice.options].some(o=>o.value===prior))choice.value=prior;
    pointValues();
  }
  choice.onchange=pointValues;
  $('#adjustPoint').onclick=()=>{
    const {list,i,p}=pointSelection();
    if(!p||!isConnected())return;
    const mapX=$('#pointX').valueAsNumber,mapY=$('#pointY').valueAsNumber;
    if(!C.finite(mapX)||!C.finite(mapY)||mapX<0||mapX>1600||mapY<0||mapY>1067){receipt('请检查 X、Y 范围，保留原顶点。','error');return}
    S.history.push({list,i,original:{...p}});Object.assign(p,{mapX,mapY});S.planDirty=true;S.planPreview=false;
    renderPlan();updateControls();receipt('已更新本地顶点，请重新预览。');
  };
  function loadShortRoute(){
    const v=selected(),frame=S.data?.coordinateFrame;if($('#loadShortRoute').disabled||!v)return;
    if(!frame||!C.finite(frame.widthM)||frame.widthM<=0||!C.finite(frame.heightM)||frame.heightM<=0||!C.finite(v.aglM)){receipt('缺少有效地图尺寸或对地高度，无法生成短航线。','error');return}
    const east=40/frame.widthM*1600,north=40/frame.heightM*1067,aglM=C.clamp(v.aglM,5,500),points=[{mapX:v.mapX,mapY:v.mapY,aglM},{mapX:v.mapX+east,mapY:v.mapY,aglM},{mapX:v.mapX+east,mapY:v.mapY-north,aglM}];
    const error=C.validatePlan({vehicleIds:[v.id],points,polygon:[]});if(error){receipt('短航线未载入：'+error+'，请先选择远离边缘的飞机。','error');return}
    $('#planScope').value='selected';$('#planAltitude').value=aglM;S.points=points;S.polygon=[];S.history=['route','route','route'];S.planDirty=true;S.planPreview=false;S.planPhase='draft';S.draw='none';$('#drawHint').hidden=true;$$('[data-draw]').forEach(b=>b.classList.toggle('active',b.dataset.draw==='none'));centerMap(v.mapX,v.mapY,9);renderPlan();updateControls();receipt(`UAV ${pad(v.id)} 的 80 m 短航线草稿已载入；预览、应用后点击执行。`);
  }
  function planPayload(){const scope=$('#planScope').value,vehicles=S.data?.vehicles||[],ids=scope==='all'?vehicles.map(v=>v.id):scope==='selected'?[S.data?.selectedVehicleId].filter(Boolean):vehicles.filter(v=>v.groupId===scope).map(v=>v.id);return{planId:S.planId,vehicleIds:ids,points:S.points.map(p=>({...p})),polygon:S.polygon.map(p=>({...p}))}}
  async function sendPlan(phase){const p=planPayload(),error=phase==='cancel'?'':C.validatePlan(p);if(error){receipt(error,'error');return}const signature=JSON.stringify(p),r=await command('plan',{phase,...p},phase==='draft'?'发送场景草稿':phase==='apply'?'应用方案':'撤销未应用草稿');if(!r)return;if(phase==='cancel'){const applied=appliedPlan();S.points=(applied?.points||[]).map(p=>({...p}));S.polygon=(applied?.polygon||[]).map(p=>({...p}));S.history=[];S.planDirty=false;S.planPreview=!!applied;S.planPhase=applied?'applied':'empty'}else if(JSON.stringify(planPayload())===signature){S.planDirty=false;S.planPreview=true;S.planPhase=phase==='apply'?'applied':'draft'}renderPlan();updateControls()}

  // View-only input. Pointer-up is the sole pointer tap path; native click
  // synthesis after pinch is deliberately ignored by marker handlers.
  let box=null;
  const mode=$('#boxMode'),rect=$('#selectionBox');
  function exitBox(){
    box=null;rect.hidden=true;mode.setAttribute('aria-pressed','false');$('#map').classList.remove('boxing');
  }
  mode.onclick=()=>{
    if(mode.getAttribute('aria-pressed')==='true'){exitBox();return}
    if(S.draw!=='none')$('[data-draw="none"]').click();
    disarmManual('框选观察');mode.setAttribute('aria-pressed','true');$('#map').classList.add('boxing');
    toast('拖框选择观察对象，按 Esc 退出。不会执行任务。');
  };
  window.addEventListener('keydown',e=>{if(e.key==='Escape')exitBox()});
  function paintBox(e){
    const pane=$('.map-pane').getBoundingClientRect();
    Object.assign(rect.style,{left:Math.min(box.x,e.clientX)-pane.left+'px',top:Math.min(box.y,e.clientY)-pane.top+'px',width:Math.abs(box.x-e.clientX)+'px',height:Math.abs(box.y-e.clientY)+'px'});
  }
  const mapGesture=new M.Gesture();let mapTarget=null,terrainDEM=null;
  const mapView=()=>({zoom:S.zoom,pan:S.pan});
  function viewportPoint(e){const matrix=$('#map').getScreenCTM();if(!matrix)return{x:0,y:0};return new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())}
  function applyMapView(view){S.zoom=view.zoom;S.pan=view.pan;S.forcedLevel=null;renderMap()}
  $('#map').addEventListener('pointerdown',e=>{if(e.button>0||dragPoint||box)return;
    if(!mapGesture.points.size&&S.draw==='none'&&isConnected()&&(e.shiftKey||mode.getAttribute('aria-pressed')==='true')){
      e.preventDefault();box={id:e.pointerId,x:e.clientX,y:e.clientY,start:C.mapPoint(e,$('#map'),S.pan,S.zoom)};
      rect.hidden=false;paintBox(e);$('#map').setPointerCapture(e.pointerId);return;
    }
    if(!mapGesture.points.size&&S.panel==='planning'&&S.draw!=='none'&&isConnected()){
      const at=C.mapPoint(e,$('#map'),S.pan,S.zoom),list=S.draw==='route'?S.points:S.polygon;
      const i=list.findIndex(p=>Math.hypot(at.mapX-p.mapX,at.mapY-p.mapY)<12*mapScaleFactor());
      if(i>=0){e.preventDefault();dragPoint={id:e.pointerId,list,i,original:{...list[i]}};$('#map').setPointerCapture(e.pointerId);return}
    }
    e.preventDefault();$('#mapTooltip').hidden=true;if(!mapGesture.points.size)mapTarget=e.target.closest('.map-marker');$('#map').setPointerCapture(e.pointerId);mapGesture.down(e.pointerId,viewportPoint(e),mapView())});
  $('#map').addEventListener('pointermove',e=>{
    if(box?.id===e.pointerId){paintBox(e);return}
    if(dragPoint?.id===e.pointerId){
      const p=C.mapPoint(e,$('#map'),S.pan,S.zoom);
      if(p.mapX>=0&&p.mapX<=1600&&p.mapY>=0&&p.mapY<=1067){Object.assign(dragPoint.list[dragPoint.i],p);renderPlan()}
      return;
    }
    if(!mapGesture.points.has(e.pointerId))return;e.preventDefault();const matrix=$('#map').getScreenCTM(),scale=Math.hypot(matrix.a,matrix.b),view=mapGesture.move(e.pointerId,viewportPoint(e),mapView(),5/scale);if(view)applyMapView(view)});
  $('#map').addEventListener('pointerup',e=>{
    if(box?.id===e.pointerId){
      const a=box.start,b=C.mapPoint(e,$('#map'),S.pan,S.zoom);exitBox();
      const vs=S.data.vehicles.filter(v=>(v.mapX-a.mapX)*(v.mapX-b.mapX)<=0&&(v.mapY-a.mapY)*(v.mapY-b.mapY)<=0);
      if(!vs.length){toast('框内没有节点，已保留原观察范围。');return}
      desk?.stack();desk?.focus(vs.every(v=>v.groupId===vs[0].groupId)?vs[0].groupId:null);
      selectObservation(vs.map(v=>v.id));return;
    }
    if(dragPoint?.id===e.pointerId){
      const {list,i,original}=dragPoint;dragPoint=null;
      if(original.mapX!==list[i].mapX||original.mapY!==list[i].mapY){
        S.history.push({list,i,original});S.planDirty=true;S.planPreview=false;renderPlan();updateControls();
      }
      return;
    }
    const tap=mapGesture.up(e.pointerId,mapView());if(!tap)return;
    if(S.draw==='none'){if(mapTarget)activateMarker(mapTarget);return}
    if(!isConnected())return;const p=C.mapPoint(e,$('#map'),S.pan,S.zoom);if(p.mapX<0||p.mapX>1600||p.mapY<0||p.mapY>1067)return;
    if(S.draw==='route'){const altitude=Number($('#planAltitude').value);if(!C.finite(altitude)||altitude<5||altitude>500){receipt('航点高度应为 5–500 m','error');return}S.points.push({...p,aglM:altitude})}else S.polygon.push(p);
    S.history.push(S.draw);S.planDirty=true;S.planPreview=false;renderPlan();updateControls();
  });
  const cancelMapGesture=()=>{exitBox();if(dragPoint){dragPoint.list[dragPoint.i]=dragPoint.original;dragPoint=null;renderPlan()}mapGesture.cancel();mapTarget=null;$('#mapTooltip').hidden=true};
  $('#map').addEventListener('pointercancel',cancelMapGesture);
  $('#map').addEventListener('lostpointercapture',e=>{if(box?.id===e.pointerId||dragPoint?.id===e.pointerId||mapGesture.points.has(e.pointerId))cancelMapGesture()});
  $('#map').addEventListener('contextmenu',e=>e.preventDefault());
  $('#map').addEventListener('wheel',e=>{
    e.preventDefault();cancelMapGesture();const matrix=$('#map').getScreenCTM(),scale=Math.hypot(matrix.a,matrix.b);
    const event={deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode,ctrlKey:e.ctrlKey};
    // Browser wheel deltas are CSS pixels; the map view uses SVG units.
    if(!e.ctrlKey&&$('#wheelMode').value==='pan'){event.deltaX/=scale;event.deltaY/=scale}
    applyMapView(M.wheel(mapView(),viewportPoint(e),event,$('#wheelMode').value));
  },{passive:false});
  function updateTerrainReadout(){
    if(!terrainDEM)return;const x=(800-S.pan.x)/S.zoom/1600*(terrainDEM.width-1),y=(533.5-S.pan.y)/S.zoom/1067*(terrainDEM.height-1);
    if(x<0||x>terrainDEM.width-1||y<0||y>terrainDEM.height-1){text('#terrainReadout','地图中心位于高程数据之外');return}
    const a=Math.floor(x),b=Math.floor(y),c=Math.min(a+1,terrainDEM.width-1),d=Math.min(b+1,terrainDEM.height-1),fx=x-a,fy=y-b,at=(xx,yy)=>terrainDEM.heights[yy*terrainDEM.width+xx];
    const h=(at(a,b)*(1-fx)+at(c,b)*fx)*(1-fy)+(at(a,d)*(1-fx)+at(c,d)*fx)*fy;text('#terrainReadout',`中心地面海拔 ≈ ${Math.round(h)} m`);
  }
  function updateMapLayers(){
    const height=$('#baseMap').value==='height';$('#heightLayer').style.display=height?'':'none';$('#contourLayer').style.display=$('#showContours').checked?'':'none';$('#directionLayer').style.display=$('#showDirection').checked?'':'none';$('#terrainLegend').hidden=!height&&!$('#showContours').checked;renderMap();
  }
  for(const id of ['baseMap','showContours','showCoverage','showDirection','showFootprints'])$('#'+id).addEventListener('change',updateMapLayers);
  $('#coverageRadius').addEventListener('input',()=>{text('#coverageRadiusValue',$('#coverageRadius').value+' m');renderMap()});
  if(!upper)fetch('assets/terrain-elevation.json').then(r=>{if(!r.ok)throw Error('DEM unavailable');return r.json()}).then(d=>{if(!Number.isInteger(d.width)||!Number.isInteger(d.height)||!Array.isArray(d.heights)||d.heights.length!==d.width*d.height)throw Error('DEM invalid');terrainDEM=d;updateTerrainReadout()}).catch(()=>text('#terrainReadout','高程读数暂不可用 · 可刷新重试'));

  document.addEventListener('click',e=>{const panel=e.target.closest('[data-panel]');if(panel)openPanel(panel.dataset.panel);const view=e.target.closest('[data-view]');if(view){setLayout('single');command('view',{mode:view.dataset.view,vehicleId:S.data?.selectedVehicleId},'切换'+names[view.dataset.view])}const layout=e.target.closest('[data-layout]');if(layout)requestNativeLayout(layout.dataset.layout);const filter=e.target.closest('[data-alert-filter]');if(filter){S.filter=filter.dataset.alertFilter;$$('[data-alert-filter]').forEach(b=>b.classList.toggle('active',b===filter));S.lastAlertKey='';updateAlerts()}const level=e.target.closest('[data-level]');if(level){desk?.stack();S.forcedLevel=level.dataset.level;const v=selected(),z=level.dataset.level==='group'?1:level.dataset.level==='squad'?2.2:4;S.zoom=z;S.pan=level.dataset.level==='group'?{x:0,y:0}:{x:800-(v?.mapX||800)*z,y:533.5-(v?.mapY||533.5)*z};renderMap()}const draw=e.target.closest('[data-draw]');if(draw){exitBox();S.draw=draw.dataset.draw;if(S.draw!=='none'){$('#showPlan').checked=true;$('#planLayer').style.display=''}renderPlan();$$('[data-draw]').forEach(b=>b.classList.toggle('active',b===draw));$('#drawHint').hidden=S.draw==='none';text('#drawHint',S.draw==='route'?'编辑草稿；应用并启动后驱动本地仿真飞机。点击添加，拖动圆点微调。':'至少添加 3 个区域顶点，拖动圆点微调。')}});
  $('#vehicleSelect').addEventListener('change',e=>{const v=S.data?.vehicles.find(v=>v.id===e.target.value);if(!v)return;desk?.stack();desk?.focus(v.groupId);selectVehicle(v.id);centerMap(v.mapX,v.mapY,4.6)});$('#retryConnection').addEventListener('click',pollState);
  $('#simulation').addEventListener('click',()=>{disarmManual('切换仿真状态');command('simulation',{running:!S.data.running},S.data.running?'暂停 UE 仿真':'继续 UE 仿真')});
  $('#armManual').addEventListener('click',()=>{if(S.armedVehicle){disarmManual('退出手动接管')}else if(selected()&&isConnected()){S.armedVehicle=selected().id;S.manualPhase='armed'}updateManual()});
  for(const button of $$('[data-move]')){
    button.addEventListener('pointerdown',e=>{if(e.button!==0||button.disabled)return;e.preventDefault();button.setPointerCapture(e.pointerId);startManual(button)});
    const stop=()=>{if(button.classList.contains('held')){manual.stop('松手悬停');button.classList.remove('held')}};
    button.addEventListener('pointerup',stop);button.addEventListener('pointercancel',stop);button.addEventListener('lostpointercapture',stop);button.addEventListener('blur',stop);button.addEventListener('contextmenu',e=>e.preventDefault());
    button.addEventListener('keydown',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)startManual(button)}});button.addEventListener('keyup',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();stop()}});
  }
  $('#hoverNow').addEventListener('click',async()=>{const id=selected()?.id;await disarmManual('请求单机悬停');if(id)command('vehicleAction',{action:'hover',vehicleIds:[id]},'UAV '+pad(id)+' 悬停')});
  $('#returnHome').addEventListener('click',async()=>{const id=selected()?.id;await disarmManual('请求单机返航');if(id)command('vehicleAction',{action:'returnHome',vehicleIds:[id]},'UAV '+pad(id)+' 返航')});
  $('#followManual').addEventListener('click',()=>{const v=selected();if(!v)return;centerMap(v.mapX,v.mapY,9);setLayout('single');command('view',{mode:'follow',vehicleId:v.id},'定位并跟随 UAV '+pad(v.id))});
  for(const[id,action]of[['startExecution','start'],['pauseExecution','pause'],['resumeExecution','resume'],['stopExecution','stop']])$('#'+id).addEventListener('click',()=>executePlan(action));
  $('#openUpper').addEventListener('click',()=>{const win=window.open('/?screen=upper','SwarmCC-UE-Upper','popup=yes,width=1280,height=800');if(!win)toast('请允许此页面打开上屏窗口');else win.focus()});
  $('#returnGrid').addEventListener('click',()=>requestNativeLayout('quad',''));
  for(const id of ['yaw','pitch','fov'])for(const el of [$('#'+id),$('#'+id+'Number')])el.addEventListener('input',()=>{S.dirty=true;const other=el.id===id?$('#'+id+'Number'):$('#'+id);other.value=el.value;text('#'+id+'Out',el.value+'°');text('#gimbalState','有未应用修改')});
  $('#gimbalForm').addEventListener('submit',e=>{e.preventDefault();applyGimbal()});
  $('#gimbalReset').addEventListener('click',()=>applyGimbal({yawDeg:0,pitchDeg:0,fovDeg:70}));$('#gimbalDown').addEventListener('click',()=>applyGimbal({yawDeg:0,pitchDeg:-90,fovDeg:Number($('#fovNumber').value)}));
  $('#channelsForm').addEventListener('submit',async e=>{e.preventDefault();const ids=$$('[data-channel-index]').map(el=>el.value);if(ids.length!==4||new Set(ids).size!==4||ids.some(id=>!S.data?.vehicles.some(v=>v.id===id))){receipt('四路通道必须选择 4 架不同的已接入飞机。','error');return}const result=await command('channels',{vehicleIds:ids},'更新四路相机');if(result){S.channelsDirty=false;await requestNativeLayout('quad');pollState()}});
  $('#toggleFreeze').addEventListener('click',()=>command('freeze',{vehicleId:S.data.selectedVehicleId,frozen:!selected()?.videoFrozen},'切换视频冻结测试'));
  $('#toggleLink').addEventListener('click',()=>command('link',{vehicleId:S.data.selectedVehicleId,connected:selected()?.linkState!=='connected'},'切换链路测试'));
  $('#freeForm').addEventListener('submit',async e=>{e.preventDefault();const values=Object.fromEntries([...new FormData(e.target)].map(([k,v])=>[k,Number(v)]));if(Object.values(values).some(v=>!C.finite(v))){receipt('自由相机参数必须为有效数值。','error');return}if(S.data?.viewMode!=='free'){const r=await command('view',{mode:'free',vehicleId:S.data?.selectedVehicleId},'切换自由观察');if(!r)return}setLayout('single');command('freeCamera',values,'移动观察相机')});
  $('#fitMap').addEventListener('click',()=>{desk?.stack();S.zoom=1;S.pan={x:0,y:0};S.forcedLevel='group';renderMap()});
  $('#observeAll').addEventListener('click',()=>{desk?.stack();desk?.focus(null);selectObservation((S.data?.vehicles||[]).map(v=>v.id));S.zoom=1;S.pan={x:0,y:0};S.forcedLevel='group';renderMap()});
  for(const[id,f]of [['zoomIn',1.35],['zoomOut',1/1.35]])$('#'+id).addEventListener('click',()=>{const x=(800-S.pan.x)/S.zoom,y=(533.5-S.pan.y)/S.zoom;centerMap(x,y,S.zoom*f)});
  $('#planScope').addEventListener('change',()=>{S.planDirty=true;S.planPreview=false;updateControls();renderPlan()});$('#planAltitude').addEventListener('change',()=>{const a=Number($('#planAltitude').value);if(C.finite(a)&&a>=5&&a<=500){S.points.forEach(p=>p.aglM=a);S.planDirty=true;S.planPreview=false;renderPlan();updateControls()}});
  $('#undoPlan').addEventListener('click',()=>{const type=S.history.pop();if(!type)return;if(typeof type==='object')type.list[type.i]=type.original;if(type==='route')S.points.pop();if(type==='area')S.polygon.pop();S.planDirty=true;S.planPreview=false;renderPlan();updateControls()});
  $('#clearPlan').addEventListener('click',()=>{S.points=[];S.polygon=[];S.history=[];S.planDirty=true;S.planPreview=false;renderPlan();updateControls();receipt('本地草稿已清空；UE 已应用方案与执行状态保留。')});
  $('#previewPlan').addEventListener('click',()=>sendPlan('draft'));$('#applyPlan').addEventListener('click',()=>sendPlan('apply'));$('#cancelPlan').addEventListener('click',()=>sendPlan('cancel'));
  $('#loadShortRoute').addEventListener('click',loadShortRoute);
  document.body.classList.toggle('upper-page',upper);$('#lowerScreen').hidden=upper;$('#upperScreen').hidden=!upper;$('#openUpper').hidden=upper;text('#screenRole',upper?'网页辅助监看':'巡检工作台');document.title='SwarmCC · '+(upper?'UE 网页辅助监看':'UE 操控主屏');
  $('#mapGrid').append(...[400,800,1200].map(x=>svgEl('path',{d:`M${x} 0V1067`,stroke:'#80a0ae','stroke-opacity':.1,'stroke-width':1})),...[267,534,801].map(y=>svgEl('path',{d:`M0 ${y}H1600`,stroke:'#80a0ae','stroke-opacity':.1,'stroke-width':1})));
  const releaseInputs=()=>{disarmManual('窗口失焦或离开页面');cancelGimbalGesture();cancelMapGesture()};
  window.addEventListener('blur',releaseInputs);window.addEventListener('pagehide',releaseInputs);
  window.addEventListener('resize',renderMap);document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollState();else releaseInputs()});
  window.addEventListener('storage',e=>{if(e.key==='swarmcc-ue-layout-v1')setLayout(e.newValue,false)});
  window.addEventListener('beforeunload',()=>{releaseInputs();for(const f of frameViews.values())f.destroy();channelBus?.close()});
  window.SwarmMissions?.mount({command,isConnected,scopeIds,selectObservation,disarmManual,toast});
  if(!upper)desk=window.SwarmDesk.mount({S,isConnected,serverNow,centerMap,selectObservation,renderMap,openPanel,time,updateAlerts});
  setLayout(S.layout,false);pollState();setInterval(pollState,500);
  setInterval(()=>{if(S.data){if(performance.now()-S.received>=3000)setConnection(false);text('#clock',time(serverNow()));if(!upper){const ts=C.telemetryStatus(selected(),serverNow());text('#telemetryAge',ts.kind==='live'?seconds(ts.ageMs):ts.kind==='lost'?'失联':'陈旧');if(!isConnected()){renderMap();desk?.update();updateAlerts()}}updateControls()}for(const f of frameViews.values())f.update();if(upper){const all=[...frameViews.values()],live=all.filter(f=>f.state?.kind==='live').length,frozen=all.filter(f=>f.state?.kind==='frozen').length;text('#mediaSummary',`${live} 路画面在线 · ${frozen} 路冻结 · ${all.length} 路监看`) }},500);
  // Read-only observability for integration checks; no simulated state injection.
  window.SwarmUELive={getState:()=>({screen:upper?'upper':'lower',connected:isConnected(),sessionId:S.data?.sessionId||null,selectedVehicleId:S.data?.selectedVehicleId||null,selectedVehicleIds:scopeIds(),registeredCount:S.data?.vehicles.length||0,layout:S.layout,frames:[...frameViews.values()].map(f=>({camera:f.camera,frameSeq:f.meta?.frameSeq??null,capturedAt:f.meta?.capturedAt??null,kind:f.state?.kind||'missing',error:f.error})),manual:{armedVehicle:S.armedVehicle,phase:S.manualPhase,hold:manual.snapshot()},execution:currentExecution(),map:{zoom:S.zoom,pan:{...S.pan},level:mapLevel(),base:$('#baseMap').value,contours:$('#showContours').checked,coverage:$('#showCoverage').checked,gesturePointers:mapGesture.points.size},plan:{points:S.points.length,polygon:S.polygon.length,dirty:S.planDirty,preview:S.planPreview}})};
})();


