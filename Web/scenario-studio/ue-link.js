/* Optional loopback bridge for the standalone ScenarioStudio UE plugin.
 * The studio's JSON files stay unchanged. Transport metadata lives in the envelope. */
(() => {
  'use strict';
  const endpoint=['http://127.0.0.1:8767','http://127.0.0.1:8768'].includes(location.origin)?location.origin:'http://127.0.0.1:8766';
  const cadence=115, heartbeat=2000;
  const labels={
    idle:'未连接',checking:'连接中',sending:'同步中',active:'已应用',
    retry:'重连中',occupied:'待接管',error:'未应用'
  };
  const offlineHelp='请先运行独立场景插件，再连接本机 UE 预览。连接后会将此页的完整场景发送到本机，并持续同步修改。';
  const disconnected='已停止发送修改。UE 保留最后一次确认的场景，网页可继续独立编辑。';

  class InvalidReply extends Error {}
  function checkReply(value){
    if(!value||typeof value.client!=='string'||!Number.isSafeInteger(value.revision)||value.revision<0)
      throw new InvalidReply('预览服务返回的格式不匹配。请确认已启动对应版本的场景插件。');
    if(value.ready!==true)throw new Error('UE 场景仍在初始化');
    return value;
  }

  window.createStudioLink=function({button,openDialog,close,readScene}){
    const hosted=location.origin===endpoint;
    const allowed=hosted||location.protocol==='file:';
    const client=SceneModel.uid();
    let enabled=false,run=0,busy=null,timer=0,missionVersion=0;
    let lastPost=-Infinity,checkBy=0,failures=0,takeover='';
    let phase='idle',info=offlineHelp,remoteOwner='';
    let requested=0,applied=0,confirmed='',changed=true;
    let pendingView='default',cameraMode='default';

    function show(state,message){
      phase=state;info=message;
      const label=labels[state]+(state==='active'?' · '+applied:'');
      button.dataset.state=state;
      button.querySelector('#ueLabel').textContent=label;
      button.title='UE '+label+'　'+info;
      button.setAttribute('aria-label','UE 预览 '+label+'，查看连接详情');
      const box=document.getElementById('ueDetails');
      if(box){
        box.dataset.state=state;
        box.querySelector('strong').textContent='UE '+label;
        box.querySelector('p').textContent=info;
        document.getElementById('ueConnect').textContent=state==='occupied'?'接管预览':state==='idle'?'连接本机 UE':'重新同步';
        document.getElementById('ueDisconnect').hidden=!enabled;
      }
    }
    button.onclick=()=>{
      openDialog('UE 实时预览',
        '<div id="ueDetails"><strong></strong><p></p><code>'+endpoint+'</code></div>'+
        '<p>从插件启动器打开工作台即可自动联动。拖动滑块后，顶部显示 UE 实际确认的版本号。切换透视、俯视、桥下、桥墩或聚焦会同步机位，鼠标自由环绕仅改变本窗口。</p>'+
        '<p>按住 G 查看上一次编辑前的场景，松开恢复。断开不会关闭 UE 或删除本地方案。</p>'+
        '<div class="actions"><button id="ueDisconnect">断开</button><button id="ueConnect" class="primary">连接本机 UE</button></div>');
      const connect=document.getElementById('ueConnect');
      connect.disabled=!allowed;
      connect.onclick=()=>{close();begin(phase==='occupied'?remoteOwner:'')};
      document.getElementById('ueDisconnect').onclick=()=>{close();stop('idle',disconnected)};
      show(phase,info);
    };
    function stop(state,message){
      enabled=false;run++;
      clearTimeout(timer);
      busy?.abort();busy=null;
      show(state,message);
    }
    function schedule(delay=0){
      if(!enabled||busy)return;
      clearTimeout(timer);
      timer=setTimeout(loop,Math.max(0,delay));
    }
    async function request(route,signal,body){
      const options={signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'};
      if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const res=await fetch(endpoint+'/studio/'+route,options);
      const data=await res.json().catch(()=>null);
      if(!res.ok){
        const msg=typeof data?.error==='string'?data.error.slice(0,220):'HTTP '+res.status;
        if(res.status>=400&&res.status<500)throw new InvalidReply('UE 拒绝了本次同步。'+msg+'。请核对参数后重新同步。');
        throw new Error(msg);
      }
      return checkReply(data);
    }
    function occupied(peer){
      remoteOwner=peer;
      stop('occupied','另一工作台已向 UE 应用场景。接管将用本页方案替换 UE 中显示的场景。');
    }
    function begin(owner=''){
      run++;busy?.abort();busy=null;
      enabled=true;takeover=owner;failures=0;changed=true;confirmed='';
      checkBy=0;pendingView=cameraMode;
      show('checking','正在检查本机 UE 场景插件。');
      schedule();
    }
    function active(){
      show('active','已确认第 '+applied+' 版场景。下次编辑会自动同步。');
    }

    // One outstanding request. Combine input while UE is busy, keeping only the
    // final scene and the last explicit camera action. GET probes never push.
    async function loop(){
      if(!enabled||busy)return;
      const token=run, controller=new AbortController();
      busy=controller;
      const timeout=setTimeout(()=>controller.abort(),6500);
      let retry=0;
      try{
        // Probe ownership before every write as well as when idle. A tab that
        // was in the background must not replace a more recent editor's work.
        const due=performance.now()-lastPost>=cadence;
        if(performance.now()>=checkBy||(changed&&due)){
          const state=await request('state',controller.signal);
          if(token!==run)return;
          if(state.client&&state.client!==client&&state.client!==takeover)return occupied(state.client);
          missionVersion=state.missionVersion;
          if(!changed&&state.client===client&&state.missionCount){
            const local=readScene().mission;
            if(!local||local.running!==state.missionRunning||Math.abs(local.time-state.missionTime)>.45)
              changed=true;
          }
          if(state.client!==client||state.revision!==applied){
            // An empty server or lost acknowledgement needs the latest full snapshot.
            confirmed='';changed=true;pendingView??=cameraMode;
          }
          if(state.client===client)requested=Math.max(requested,state.revision);
          checkBy=performance.now()+heartbeat;
        }
        if(changed&&due){
          const payload=readScene(), key=JSON.stringify(payload);
          if(payload.mission&&missionVersion!==1)
            throw new InvalidReply('当前 UE 插件版本不支持任务演练。请启动新版独立预览后再连接。');
          changed=false;
          if(key!==confirmed||pendingView){
            const view=pendingView==='focus'&&!payload.selected?'default':pendingView||'keep';
            pendingView=null;
            const revision=++requested;
            show('sending','正在同步第 '+revision+' 版场景。');
            lastPost=performance.now();
            const reply=await request('apply',controller.signal,{client,revision,view,...payload});
            if(token!==run)return;
            if(reply.client!==client)return occupied(reply.client);
            if(reply.revision!==revision)throw new InvalidReply('UE 的确认版本与当前请求不一致，请重新同步。');
            if(payload.mission&&(reply.missionFocus!==payload.mission.focus||reply.missionCamera!==payload.mission.camera||reply.missionCount!==payload.mission.tracks.length))
              throw new InvalidReply('UE 未确认演练机位，请检查预览版本。');
            applied=reply.revision;confirmed=key;takeover='';
            checkBy=performance.now()+heartbeat;
          }
        }
        failures=0;
        if(!changed&&phase!=='active')active();
      }catch(error){
        if(token!==run)return;
        if(error instanceof InvalidReply)return stop('error',error.message);
        failures++;checkBy=0;changed=true;confirmed='';
        retry=Math.min(12000,1000*2**Math.min(failures-1,4));
        show('retry','插件暂不可用，'+retry/1000+' 秒后重试。网页修改会保留，恢复后同步最新场景。');
      }finally{
        clearTimeout(timeout);
        if(token===run){
          busy=null;
          const now=performance.now();
          schedule(retry||(changed?lastPost+cadence-now:checkBy-now));
        }
      }
    }
    function update(nextView){
      if(nextView)pendingView=cameraMode=nextView;
      changed=true;
      if(enabled&&!failures)schedule(lastPost+cadence-performance.now());
    }
    if(hosted)begin();
    else show('idle',allowed?offlineHelp:'请从本机插件入口或本地文件打开工作台。');
    return {update};
  };
})();
