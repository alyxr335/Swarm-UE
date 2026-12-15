(() => {
  'use strict';
  const R=window.SwarmReview,C=window.SwarmCore,$=s=>document.querySelector(s);
  const put=(el,t)=>{if(el.textContent!==t)el.textContent=t};
  const names={link:'通信中断',battery:'电量偏低',position:'定位陈旧',latency:'链路延迟'};
  const task={idle:'待命',paused:'暂停',running:'执行中',executing:'执行中',completed:'完成',failed:'失败',stopped:'停止',pending:'等待'};
  const pad=id=>String(id).padStart(2,'0');
  const make=(tag,cls,t)=>{const e=document.createElement(tag);e.className=cls;if(t)e.textContent=t;return e};
  const svg=(tag,attrs)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);return e};
  function mount({S,isConnected,serverNow,centerMap,selectObservation,renderMap,openPanel,time,updateAlerts}){
    let session,focusGroup=null,back=[],samples=[],stamp=null,lastId,stripKey='',nodeKey='';
    const offline=v=>!isConnected()||C.telemetryStatus(v,serverNow()).kind!=='live';
    const summarize=vs=>R.summary(vs,S.data.alerts||[],offline);
    const stack=()=>{
      if(!S.data)return;
      back.push({zoom:S.zoom,pan:{...S.pan},level:S.forcedLevel,ids:C.observationIds(S.data),focus:S.data.selectedVehicleId,group:focusGroup});
      if(back.length>20)back.shift();
      $('#backView').disabled=false;
    };
    $('#backView').onclick=()=>{
      if(!isConnected()||!back.length)return;
      const p=back.pop();focusGroup=p.group;S.pan=p.pan;S.zoom=p.zoom;S.forcedLevel=p.level;
      selectObservation(p.ids,p.focus);renderMap();update();
    };
    $('#fleetHome').onclick=()=>$('#observeAll').click();
    $('#matrixOpen').onclick=()=>{openPanel('review');matrix()};
    function strip(vs){
      const units=focusGroup?vs.filter(v=>v.groupId===focusGroup):vs;
      const entries=[...R.by(units,focusGroup?'squadId':'groupId')];
      const signature=JSON.stringify([focusGroup,isConnected(),S.data.selectedVehicleId,vs.map(v=>[v.id,v.groupId,v.squadId,offline(v),v.taskStatus,v.progressPct,v.executionId]),S.data.alerts]);
      if(stripKey===signature)return;
      stripKey=signature;
      const host=$('#fleetStrip'),frag=document.createDocumentFragment();
      for(const [label,members]of entries){
        const {affected,high,active,progress}=summarize(members);
        const button=make('button','fleet-unit');
        button.disabled=!isConnected();
        button.classList.toggle('current',members.some(v=>v.id===S.data.selectedVehicleId));
        const head=make('span','unit-head');
        head.append(make('strong','',label+(focusGroup?'':' 群')),make('span','',members.length+' 架'),
          make('b',high.size?'danger-text':affected.size?'warning-text':'normal-text',affected.size?'! '+affected.size:'正常'));
        const ticks=make('span','ticks');
        for(const v of members)ticks.append(make('i',high.has(v.id)?'lost':affected.has(v.id)?'attention':''));
        const events=[...R.by(summarize(members).events,'type')].map(([type,list])=>(names[type]||type)+' ×'+new Set(list.map(a=>a.vehicleId)).size).join('、');
        const phases=new Set(members.map(v=>task[v.taskStatus]||v.taskStatus||'未知'));
        const phase=phases.size===1?[...phases][0]:active+' 架有任务记录';
        const line=!isConnected()?'缓存 · 等待重连':phase+(progress!==null?' '+progress+'%':'')+(events?'　'+events:'');
        button.append(head,ticks,make('small','',line));
        button.title=label+' · '+affected.size+' 架异常 · '+line;
        button.onclick=()=>{
          stack();focusGroup=members[0].groupId;
          selectObservation(members.map(v=>v.id));
          const avg=k=>members.reduce((s,v)=>s+v[k],0)/members.length;
          centerMap(avg('mapX'),avg('mapY'),label===focusGroup?2.35:4.6);update();
        };
        frag.append(button);
      }
      const prior=document.activeElement?.closest('.fleet-unit'),idx=[...host.children].indexOf(prior);
      host.replaceChildren(frag);if(idx>=0)host.children[idx]?.focus({preventScroll:true});
    }
    function matrix(){
      if(!S.data||S.panel!=='review')return;
      const vs=S.data.vehicles,{affected,high}=summarize(vs);
      const find=$('#nodeQuery').value.trim().toLowerCase(),filter=$('#nodeFilter').value;
      const visible=vs.filter(v=>(('uav '+pad(v.id)).includes(find)||v.squadId.toLowerCase().includes(find))&&
        (filter==='all'||filter==='warn'&&affected.has(v.id)||filter==='lost'&&offline(v)||filter==='busy'&&v.taskStatus&&v.taskStatus!=='idle'));
      put($('#matrixCount'),visible.length+' / '+vs.length+' 架');
      const key=JSON.stringify([visible.map(v=>[v.id,v.squadId]),[...affected],[...high],S.data.selectedVehicleId,isConnected()]);
      if(key===nodeKey)return;
      nodeKey=key;
      const grid=$('#nodeGrid'),frag=document.createDocumentFragment();
      if(!visible.length)frag.append(make('p','note','无匹配节点，请调整筛选。'));
      for(const [group,rows] of R.by(visible,'groupId')){
        frag.append(make('h4','',group+' 任务群　'+rows.length+' 架'));
        for(const v of rows){
          const btn=make('button',high.has(v.id)?'lost':affected.has(v.id)?'attention':'',pad(v.id));
          btn.title=v.squadId+' · '+(high.has(v.id)?'优先复核':affected.has(v.id)?'关注':'正常');
          btn.setAttribute('aria-label','UAV '+pad(v.id)+' '+btn.title);
          btn.setAttribute('aria-pressed',v.id===S.data.selectedVehicleId);
          btn.disabled=!isConnected();btn.onclick=()=>{
            stack();focusGroup=v.groupId;selectObservation([v.id]);centerMap(v.mapX,v.mapY,4.6);
            $('.panel-scroll').scrollTop=0;
          };
          frag.append(btn);
        }
      }
      grid.replaceChildren(frag);
    }
    function history(){
      const v=S.data?.vehicles.find(v=>v.id===S.data.selectedVehicleId),layer=$('#trailLayer');
      layer.replaceChildren();
      if(!v)return;
      if(lastId!==v.id){lastId=v.id;stamp=null}
      const records=samples.map(s=>s.rows.get(v.id)).filter(Boolean);
      if(!records.length)return;
      const slider=$('#pastTime');slider.max=records.length-1;
      const idx=stamp===null?records.length-1:Math.max(0,records.findIndex(p=>p.t>=stamp));
      slider.value=idx;
      const p=records[idx];
      put($('#pastTitle'),(stamp===null?'最新采样 ':'历史采样 ')+time(p.t)+'　#'+pad(v.id));
      put($('#pastData'),(p.valid?'':'末次有效值 · ')+(p.battery??'—')+'%　'+(Number.isFinite(p.height)?p.height.toFixed(1):'—')+' m　'+(task[p.phase]||p.phase||'未知')+'　遥测 '+time(p.at));
      $('#goLive').disabled=stamp===null;
      if($('#showTrail').checked){
        let line='',prev=null;
        for(const o of records){
          if(!o.valid){prev=null;continue}
          if(prev&&prev.x===o.x&&prev.y===o.y&&o.t-prev.t<2400){prev=o;continue}
          line+=(prev&&o.t-prev.t<2400?'L':'M')+o.x+' '+o.y;prev=o;
        }
        if(line.includes('L'))layer.append(svg('path',{d:line,fill:'none',stroke:'#baffdf','stroke-width':2,'stroke-dasharray':'3 4','vector-effect':'non-scaling-stroke'}));
      }
      if(stamp!==null&&S.panel==='review'&&p.valid)layer.append(svg('circle',{cx:p.x,cy:p.y,r:20/S.zoom,stroke:'white',fill:'none','stroke-width':3,'vector-effect':'non-scaling-stroke'}));
    }
    function update(){
      if(!S.data)return;
      const d=S.data;
      if(d.sessionId!==session){
        session=d.sessionId;back=[];samples=[];stamp=null;focusGroup=null;stripKey='';nodeKey='';
        $('#alertType').value='';$('#ackState').value='';
      }
      if(isConnected()&&(!samples.length||d.serverTime-samples.at(-1).t>=900)){
        samples.push({t:d.serverTime,rows:new Map(d.vehicles.map(v=>[v.id,{t:d.serverTime,at:v.telemetryAt,x:v.mapX,y:v.mapY,height:v.aglM,battery:v.batteryPct,valid:!offline(v)&&Number.isFinite(v.mapX)&&Number.isFinite(v.mapY),phase:v.taskStatus}]))});
        samples=samples.filter(s=>d.serverTime-s.t<120000).slice(-125);
      }
      const vs=d.vehicles;
      $('#backView').disabled=!back.length||!isConnected();
      $('#fleetHome').disabled=!isConnected();
      const total=summarize(vs);
      put($('#fleetInfo'),isConnected()?(focusGroup?focusGroup+' 群分队　':'')+'全局 '+total.events.length+' 事件 / '+total.affected.size+' 架异常':'已断开 · 仅保留末次数据');
      strip(vs);matrix();history();
    }
    $('#pastTime').oninput=e=>{stamp=samples[+e.target.value]?.t??null;history()};
    $('#goLive').onclick=()=>{stamp=null;history()};
    $('#nodeQuery').oninput=$('#nodeFilter').onchange=matrix;
    $('#showTrail').onchange=history;
    $('#showNumbers').onchange=renderMap;
    $('#showPlan').onchange=()=>{$('#planLayer').style.display=$('#showPlan').checked?'':'none'};
    $('#alertType').onchange=$('#ackState').onchange=updateAlerts;
    document.addEventListener('click',e=>{if(e.target.closest('[data-panel]')){matrix();history()}});
    const grip=$('.resize-grip'),pane=$('#lowerScreen'),key='swarmcc-inspector-width';
    let moving=false,width;
    function resize(val,save){
      width=C.clamp(val,342,Math.max(342,Math.min(620,innerWidth-510)));
      pane.style.setProperty('--inspector',width+'px');grip.setAttribute('aria-valuenow',width);
      if(save)try{localStorage.setItem(key,String(width))}catch{}
      requestAnimationFrame(renderMap);
    }
    try{width=+localStorage.getItem(key)}catch{}
    resize(width||398);
    grip.onpointerdown=e=>{if(e.button===0){moving=true;grip.setPointerCapture(e.pointerId)}};
    grip.onpointermove=e=>{if(moving)resize(innerWidth-e.clientX)};
    grip.onlostpointercapture=()=>{moving=false;resize(width,true)};
    grip.ondblclick=()=>resize(398,true);
    grip.onkeydown=e=>{if(['Home','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();resize(e.key==='Home'?398:width+(e.key==='ArrowLeft'?16:-16),true)}};
    window.addEventListener('resize',()=>resize(width));
    return {stack,update,history,focus:g=>{focusGroup=g;update()},names};
  }
  window.SwarmDesk={mount};
})();
