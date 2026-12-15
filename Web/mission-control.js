/* Core dual-screen workflows. UE owns validation, clocks, execution and results. */
(() => {
  'use strict';
  const labels={preview:'待确认',executing:'执行中',running:'执行中',completed:'已完成',partial:'部分完成',failed:'失败',blocked:'依赖失败',pending:'等待依赖',draft:'未执行',paused:'已暂停',stopped:'已停止',cancelled:'已取消',accepted:'已受理'};
  const types={route:'航线飞行',hover:'保持悬停',returnHome:'返回起点',gimbal:'云台定向',wait:'等待'};
  const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const pad=id=>String(id).padStart(2,'0');
  let api,dlg,data,mode='group',members=new Set(),groupId=null,groupSnapshot=null,nodes=[],nodeId=null,missionId='operator-mission',dirty=true,busy=false,session=null,savedRevision=null,lastRenderKey=null;
  const q=s=>dlg.querySelector(s),qa=s=>[...dlg.querySelectorAll(s)];
  const plan=()=>data?.plans?.find(p=>p.planId===q('#mcPlan')?.value&&p.phase==='apply');
  const group=()=>data?.groupCommands?.find(g=>g.groupCommandId===groupId)||groupSnapshot;
  const mission=()=>data?.missions?.find(m=>m.missionId===missionId);
  const selectedNode=()=>nodes.find(n=>n.id===nodeId);
  function status(s){return labels[s]||s||'—'}
  function text(target,value){const next=String(value);if(target.textContent!==next)target.textContent=next}
  function tell(message,error=false){q('#mcMessage').textContent=message;q('#mcMessage').className=error?'mc-message danger-text':'mc-message'}
  function failureMessage(fallback){const receipt=document.querySelector('#receipt');return receipt?.classList.contains('error')?receipt.textContent:fallback}
  async function send(kind,payload,label,before){
    if(busy)return null;
    const requestSession=session,current=()=>session===requestSession&&api.isConnected();
    busy=true;refresh();
    try{
      if(!current()){tell('UE 连接不可用，未发送操作。',true);return null}
      if(before&&!await before(current)){tell(failureMessage(label+'的准备步骤未获确认，未提交指令。'),true);return null}
      if(!current()){tell('UE 会话或连接已变化，未继续提交。',true);return null}
      const r=await api.command(kind,payload,label);
      if(session!==requestSession)return null;
      if(!r){tell(failureMessage(label+'未获得有效回执；请核对 UE 回读，超时不等于执行失败。'),true);return null}
      if(r.sessionId&&r.sessionId!==requestSession){tell('旧会话回执已忽略，请重新核对。',true);return null}
      tell(label+(r.status==='accepted'?' · UE 已受理，实际完成以执行回读为准':' · UE 已确认'));
      return r;
    }catch(error){tell(label+'未获确认：'+(error?.message||'请求异常'),true);return null}
    finally{busy=false;refresh()}
  }
  function scopeOptions(){return '<option value="all">全部集群 · 96 架</option>'+['A','B','C','D'].map(g=>`<option value="${g}">${g} 任务群 · 24 架</option>`).join('')+Array.from({length:16},(_,i)=>{const s=String.fromCharCode(65+Math.floor(i/4))+'-'+(i%4+1);return `<option value="${s}">${s} 分队 · 6 架</option>`}).join('');}
  function idsFor(scope){return (data?.vehicles||[]).filter(v=>scope==='all'||v.groupId===scope||v.squadId===scope).map(v=>v.id)}
  function inferScope(ids){for(const s of ['all','A','B','C','D',...Array.from({length:16},(_,i)=>String.fromCharCode(65+Math.floor(i/4))+'-'+(i%4+1))]){const a=idsFor(s);if(a.length&&a.length===ids.length&&a.every(id=>ids.includes(id)))return s}return 'custom'}
  function availablePlans(){return(data?.plans||[]).filter(p=>p.phase==='apply'&&p.points?.length>=2)}
  function syncPlanOptions(select,value){const opts=availablePlans().map(p=>`<option value="${esc(p.planId)}" data-version="${esc(p.updatedAt)}">${esc(p.planId)} · ${p.points.length} 航点 / ${p.vehicleIds?.length||0} 架</option>`).join('');if(select.dataset.options!==opts){select.dataset.options=opts;select.innerHTML='<option value="">选择已应用航线</option>'+opts;select.value=value||'';}}
  function groupImpact(ids){const selectedIds=new Set(ids),set=new Set(ids.filter(id=>data?.vehicles?.some(v=>v.id===id&&v.linkState==='connected'))),affected=(data?.missions||[]).filter(m=>['running','paused'].includes(m.status)&&m.nodes.some(n=>n.vehicleIds.some(id=>set.has(id))));if(!affected.length)return '';const others=new Set(affected.flatMap(m=>m.nodes.flatMap(n=>n.vehicleIds)).filter(id=>!selectedIds.has(id)));return `当前在线执行成员涉及 ${affected.length} 个运行/暂停任务图；确认会停止这些任务图的未完成节点${others.size?`，可能同时影响其中 ${others.size} 架未选成员`:''}。`}
  function fillMembers(){const host=q('#mcMembers');host.replaceChildren();for(const gid of ['A','B','C','D']){const vs=(data?.vehicles||[]).filter(v=>v.groupId===gid),section=el('section','mc-group'),h=el('div','mc-group-head');h.append(el('strong','',gid+' 任务群'),el('span','',`${vs.filter(v=>members.has(v.id)).length} / ${vs.length} 已选`));section.append(h);const grid=el('div','mc-aircraft');for(const v of vs){const lost=v.linkState!=='connected',warning=(data?.alerts||[]).some(a=>a.vehicleId===v.id);const label=el('label',lost?'lost':warning?'warn':''),input=el('input');input.type='checkbox';input.value=v.id;input.checked=members.has(v.id);input.disabled=!!groupId;input.addEventListener('change',()=>{if(input.checked)members.add(v.id);else members.delete(v.id);refreshSummary();});label.title=`UAV ${pad(v.id)} / ${v.squadId} / ${lost?'链路中断':warning?'存在预警':'链路可用'}`;label.append(input,el('span','',pad(v.id)),el('small','',lost?'×':warning?'△':'✓'));grid.append(label)}section.append(grid);host.append(section)}}
  function refreshSummary(){const vs=(data?.vehicles||[]).filter(v=>members.has(v.id)),live=vs.filter(v=>v.linkState==='connected').length;text(q('#mcSelected'),vs.length);text(q('#mcOnline'),live);text(q('#mcLost'),vs.length-live);qa('#mcMembers .mc-group').forEach((s,i)=>{const g=String.fromCharCode(65+i);text(s.querySelector('.mc-group-head span'),`${vs.filter(v=>v.groupId===g).length} / ${(data?.vehicles||[]).filter(v=>v.groupId===g).length} 已选`)});q('#mcPreview').disabled=busy||!api.isConnected()||!vs.length||!!groupId;}
  function refreshGroup(){const g=group();refreshSummary();syncPlanOptions(q('#mcPlan'),q('#mcPlan').value);q('#mcRouteSettings').hidden=q('#mcOperation').value!=='route';q('#mcOperation').disabled=busy||!!groupId;q('#mcScope').disabled=busy||!!groupId;q('#mcUseScope').disabled=busy||!!groupId;qa('#mcMembers input,#mcRouteSettings input,#mcRouteSettings select').forEach(e=>e.disabled=busy||!!groupId);q('#mcGroupPhase').textContent=g?status(g.status):'选择对象与动作';q('#mcConfirm').hidden=g?.status!=='preview';q('#mcConfirm').disabled=busy||!api.isConnected();q('#mcRetry').hidden=!g?.results?.some(r=>r.status==='failed');q('#mcRetry').disabled=busy||!api.isConnected()||g?.status==='executing';q('#mcNew').hidden=!g;q('#mcNew').disabled=busy;q('#mcGroupResult').hidden=!g;
    for(const input of qa('#mcMembers input')){const v=data.vehicles.find(v=>v.id===input.value);if(!v)continue;const lost=v.linkState!=='connected',warning=(data.alerts||[]).some(a=>a.vehicleId===v.id),label=input.parentElement,cls=lost?'lost':warning?'warn':'',title=`UAV ${pad(v.id)} / ${v.squadId} / ${lost?'链路中断':warning?'存在预警':'链路可用'}`;if(label.className!==cls)label.className=cls;text(label.lastElementChild,lost?'×':warning?'△':'✓');if(label.title!==title)label.title=title}
    if(g){q('#mcResultId').textContent=g.groupCommandId;const rows=g.results||[],done=rows.filter(r=>r.status==='completed').length,failed=rows.filter(r=>r.status==='failed').length;q('#mcResultCount').textContent=`${rows.length} 架 · 完成 ${done} / 失败 ${failed} / 其余 ${rows.length-done-failed}`;q('#mcResults').innerHTML=rows.map(r=>`<tr><td>UAV ${pad(r.vehicleId)}</td><td class="${r.status==='failed'?'danger-text':r.status==='completed'?'normal-text':''}">${esc(r.status==='pending'?'待确认':status(r.status))}</td><td>${Number(r.progressPct||0).toFixed(0)}%</td><td>${esc(r.reason||(r.status==='completed'?'UE 回读已完成':r.status==='pending'?'预览阶段，尚未执行':'等待 UE 最终执行回读'))}</td></tr>`).join('');const impact=groupImpact(g.status==='preview'?(g.vehicleIds||[]):rows.filter(r=>r.status==='failed').map(r=>r.vehicleId));q('#mcGroupContext').textContent=`${types[g.operation]||g.operation} · 范围已锁定 ${g.vehicleIds?.length||0} 架。${g.status==='preview'?'确认前不改变飞行状态。':'动作按所选成员下发；重试仅作用于失败成员。'}${impact}`;q('#mcGroupContext').classList.toggle('warning-text',!!impact);}
  }
  function newGroup(){groupId=null;groupSnapshot=null;q('#mcGroupContext').classList.remove('warning-text');q('#mcGroupContext').textContent='选择作用范围后预览，确认才执行。链路预检查不等于指令成功。';fillMembers();refreshGroup()}
  async function cancelPreview(){if(group()?.status!=='preview')return true;return !!await send('groupCommand',{action:'cancel',groupCommandId:groupId},'取消群控预览')}
  async function preview(){
    if(busy||groupId)return;
    const ids=[...members],operation=q('#mcOperation').value,p=plan(),payload={action:'preview',operation,vehicleIds:ids};
    if(!ids.length){tell('请先选择指令作用对象。',true);return}
    if(operation==='route'){
      if(!p){tell('先在“航线区域”中应用一条航线。',true);return}
      if(!q('#mcGroupSpeed').reportValidity())return;
      if(ids.some(id=>!p.vehicleIds?.includes(id))){tell('所选飞机必须属于这条已应用航线的作用范围。',true);return}
      Object.assign(payload,{planId:p.planId,appliedAt:p.updatedAt,speedMps:Number(q('#mcGroupSpeed').value)});
    }
    const r=await send('groupCommand',payload,'预览群控影响',async current=>{
      await api.disarmManual('进入群控');if(!current())return false;
      if(!await api.selectObservation(ids)||!current())return false;
      return !!await api.command('view',{mode:'overview',vehicleId:ids[0]},'上屏观察群控范围');
    });
    if(r?.groupCommandId){groupId=r.groupCommandId;groupSnapshot={...payload,groupCommandId:groupId,status:'preview',results:ids.map(vehicleId=>({vehicleId,status:'pending',progressPct:0}))};fillMembers();refreshGroup()}
  }
  function nodeTemplate(type='hover'){let i=1;while(nodes.some(n=>n.id==='N'+i))i++;return{id:'N'+i,type,vehicleIds:idsFor('A-1'),dependsOn:[],speedMps:8,yawDeg:30,pitchDeg:-45,fovDeg:60,waitSeconds:5}}
  function copyNode(n){const result={id:n.id,type:n.type,vehicleIds:[...n.vehicleIds],dependsOn:[...n.dependsOn],speedMps:n.speedMps??8,yawDeg:n.yawDeg??30,pitchDeg:n.pitchDeg??-45,fovDeg:n.fovDeg??60,waitSeconds:n.waitSeconds??5};if(n.planId){result.planId=n.planId;result.appliedAt=n.appliedAt}return result}
  function loadSavedMission(){
    const m=mission();if(!m||busy)return false;
    nodes=m.nodes.map(copyNode);savedRevision=m.revision;dirty=false;
    if(!nodes.some(n=>n.id===nodeId))nodeId=nodes[0]?.id;
    buildNodeList();fillNodeEditor();tell(`已载入 UE 保存版本 V${m.revision}；节点与执行状态对应同一版本。`);return true;
  }
  function buildNodeList(){const host=q('#mcNodes');host.replaceChildren();for(const n of nodes){const b=el('button',n.id===nodeId?'active':'');b.dataset.node=n.id;b.append(el('strong','',n.id+' · '+types[n.type]),el('small','',n.vehicleIds.length+' 架 · '+(n.dependsOn.length?'依赖 '+n.dependsOn.join('、'):'起始节点')));b.addEventListener('click',()=>{nodeId=n.id;buildNodeList();fillNodeEditor();graph()});host.append(b)}q('#mcNodeCount').textContent=nodes.length+' 节点';}
  function fillNodeEditor(){const n=selectedNode();q('#mcNodeEditor').hidden=!n;if(!n)return;q('#mcNodeId').textContent=n.id;q('#mcNodeType').value=n.type;const scope=inferScope(n.vehicleIds);q('#mcNodeScope').innerHTML=scopeOptions()+(scope==='custom'?'<option value="custom">自定义 '+n.vehicleIds.length+' 架</option>':'');q('#mcNodeScope').value=scope;syncPlanOptions(q('#mcNodePlan'),n.planId);q('#mcNodePlan').value=n.planId||'';for(const[key,id]of Object.entries({speedMps:'Speed',waitSeconds:'Wait',yawDeg:'Yaw',pitchDeg:'Pitch',fovDeg:'Fov'}))q('#mcNode'+id).value=n[key];q('#mcDependencies').innerHTML=nodes.filter(o=>o.id!==n.id).map(o=>`<label><input type="checkbox" value="${esc(o.id)}" ${n.dependsOn.includes(o.id)?'checked':''}> ${esc(o.id)} · ${esc(types[o.type])}</label>`).join('')||'<span>首个节点无需依赖</span>';toggleNodeFields();refresh();}
  function toggleNodeFields(){const type=q('#mcNodeType').value;q('#mcNodeRoute').hidden=type!=='route';q('#mcNodeWaitBlock').hidden=type!=='wait';q('#mcNodeGimbal').hidden=type!=='gimbal';}
  function saveEditor(event){
    const n=selectedNode();if(!n||busy||['running','paused'].includes(mission()?.status))return;
    const previous=JSON.stringify(copyNode(n));n.type=q('#mcNodeType').value;
    const scope=q('#mcNodeScope').value;if(scope!=='custom')n.vehicleIds=idsFor(scope);
    n.dependsOn=qa('#mcDependencies input:checked').map(i=>i.value);
    for(const[key,id]of Object.entries({speedMps:'Speed',waitSeconds:'Wait',yawDeg:'Yaw',pitchDeg:'Pitch',fovDeg:'Fov'}))n[key]=Number(q('#mcNode'+id).value);
    const p=availablePlans().find(p=>p.planId===q('#mcNodePlan').value);
    if(p){if(n.planId!==p.planId||n.appliedAt===undefined||event?.target===q('#mcNodePlan'))n.appliedAt=p.updatedAt;n.planId=p.planId}
    else{delete n.planId;delete n.appliedAt}
    if(previous!==JSON.stringify(copyNode(n)))dirty=true;
    toggleNodeFields();buildNodeList();refresh();
  }
  // These snapshots belong to this page and session only. Restoring one never publishes it.
  let snapshots=[],previousDraft=null;
  function diffTemplate(){
    const saved=snapshots[Number(q('#mcSnapshots').value)];
    if(!saved){q('#mcDiff').textContent='仅在当前页面和会话中保留';return}
    const delta=nodes.filter(n=>!saved.some(old=>old.id===n.id&&JSON.stringify(copyNode(n))===JSON.stringify(old))).map(n=>n.id);
    const removed=saved.filter(old=>!nodes.some(n=>n.id===old.id)).map(n=>n.id);
    q('#mcDiff').textContent=[delta.length?'新增或修改 '+delta.join('、'):'',removed.length?'移除 '+removed.join('、'):''].filter(Boolean).join(' / ')||'与所选快照一致';
  }
  function restoreDraft(source){
    if(!source||busy||['running','paused'].includes(mission()?.status))return;
    previousDraft=nodes.map(copyNode);nodes=source.map(copyNode);dirty=true;nodeId=nodes[0]?.id;
    lastRenderKey=null;buildNodeList();fillNodeEditor();tell('已载入本页草稿，尚未提交。请重新检查参数和引用的航线版本。');
  }
  function graph(){
    const host=q('#mcGraph'),m=mission(),sameVersion=!dirty&&m?.revision===savedRevision;
    const runs=new Map((sameVersion?m.nodes:[]).map(n=>[n.id,n]));
    const {cols,invalid}=window.SwarmReview.topology(nodes);
    const positions=new Map(),rows=Math.max(1,...cols.map(c=>c.length));
    const w=184,h=70,dx=255,dy=86;
    const layer=el('div','graph-plane');
    layer.style.width=Math.max(w,(cols.length-1)*dx+w)+'px';layer.style.height=(rows*dy-12)+'px';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');layer.append(svg);
    cols.forEach((col,i)=>col.forEach((n,j)=>positions.set(n.id,{x:i*dx,y:((rows-col.length)/2+j)*dy})));
    for(const n of nodes){
      const r=runs.get(n.id),{x,y}=positions.get(n.id),bad=invalid.has(n.id);
      const phase=bad?'依赖异常':dirty?'未保存':!sameVersion?'等待读取':status(r?.status||'pending');
      const state=bad?'failed':r?.status||'draft';
      for(const id of n.dependsOn){
        const from=positions.get(id);if(!from||bad)continue;
        const line=document.createElementNS(svg.namespaceURI,'path');
        const a=from.x+w,b=from.y+h/2,t=y+h/2;
        line.setAttribute('d','M'+a+' '+b+' C'+(a+40)+' '+b+' '+(x-40)+' '+t+' '+(x-3)+' '+t+' m-7 -5 l7 5 -7 5');
        line.setAttribute('class',state);svg.append(line);
      }
      const card=el('button','graph-step '+state);card.type='button';card.dataset.step=n.id;
      card.style.left=x+'px';card.style.top=y+'px';card.disabled=busy;
      card.setAttribute('aria-pressed',String(n.id===nodeId));
      const groups=new Set(data.vehicles.filter(v=>n.vehicleIds.includes(v.id)).map(v=>v.groupId));
      const progress=r&&['running','completed'].includes(state)&&Number.isFinite(r.progressPct)?' '+Math.round(r.progressPct)+'%':'';
      const info=r?.reason||(r?.type==='wait'&&state==='running'?'剩余 '+Number(r.waitRemaining||0).toFixed(1)+' 秒':n.dependsOn.length?'依赖 '+n.dependsOn.join(' + '):'起点');
      card.append(el('strong','',n.id+'　'+types[n.type]),el('span','',[...groups].join('/')+' 群 · '+n.vehicleIds.length+' 架　'+phase+progress),el('small','',info));
      card.title=info;card.onclick=()=>{nodeId=n.id;buildNodeList();fillNodeEditor();graph()};
      layer.append(card);
    }
    const id=host.contains(document.activeElement)?document.activeElement.dataset.step:null;
    host.replaceChildren(layer);
    if(id)[...layer.querySelectorAll('button')].find(b=>b.dataset.step===id)?.focus({preventScroll:true});
  }
  function refreshMission(){
    const m=mission(),active=m&&['running','paused'].includes(m.status),sameVersion=m?.revision===savedRevision,connected=api.isConnected();
    q('#mcSnapshot').disabled=busy||active||!nodes.length||snapshots.length>=30;
    q('#mcRestore').disabled=busy||active||!snapshots.length;
    q('#mcRevert').disabled=busy||active||!previousDraft;
    diffTemplate();
    q('#mcMissionPhase').textContent=m?`${status(m.status)} · UE V${m.revision}${dirty?' · 草稿已修改':!sameVersion?' · 等待保存版本回读':''}`:'尚未保存';
    q('#mcAddNode').disabled=busy||!!active||nodes.length>=32;q('#mcRemoveNode').disabled=busy||!!active||!selectedNode();q('#mcLoadExample').disabled=busy||!!active;q('#mcLoadSaved').disabled=busy||!m;
    qa('#mcNodeEditor input,#mcNodeEditor select').forEach(e=>e.disabled=busy||!!active);qa('#mcNodes button').forEach(e=>e.disabled=busy);
    q('#mcValidate').disabled=busy||!connected||!nodes.length||!!active;q('#mcSave').disabled=q('#mcValidate').disabled;
    q('#mcStart').disabled=busy||dirty||!m||!sameVersion||!!active||!connected;
    q('#mcPause').disabled=busy||!connected||m?.status!=='running';q('#mcResume').disabled=busy||!connected||m?.status!=='paused';q('#mcStop').disabled=busy||!connected||!active;graph();
  }
  // UE polls at 500 ms. Position/clock updates do not change this modal: avoid
  // rewriting 96 labels and the accessibility tree when its visible state is unchanged.
  function renderKey(){
    const common=[mode,session,busy,api.isConnected()];
    if(mode==='group'){
      const g=group();
      return JSON.stringify([...common,groupId,[...members],q('#mcOperation').value,q('#mcPlan').value,
        (data.vehicles||[]).map(v=>[v.id,v.groupId,v.squadId,v.linkState]),
        [...new Set((data.alerts||[]).map(a=>a.vehicleId))].sort(),
        availablePlans().map(p=>[p.planId,p.updatedAt,p.points.length,p.vehicleIds?.length]),
        g&&[g.groupCommandId,g.status,g.operation,g.vehicleIds,(g.results||[]).map(r=>[r.vehicleId,r.status,Math.round(r.progressPct||0),r.reason])],
        (data.missions||[]).filter(m=>['running','paused'].includes(m.status)).map(m=>[m.missionId,m.status,m.nodes.map(n=>n.vehicleIds)])]);
    }
    const m=mission();
    return JSON.stringify([...common,dirty,savedRevision,nodeId,nodes,
      m&&[m.revision,m.status,m.nodes.map(n=>[n.id,n.status,Math.round(n.progressPct||0),Number(n.waitRemaining||0).toFixed(1),n.reason])]]);
  }
  function refresh(){if(!dlg?.open||!data)return;const key=renderKey();if(key===lastRenderKey)return;q('#mcClose').disabled=busy;if(mode==='group')refreshGroup();else refreshMission();lastRenderKey=key}
  async function missionAction(action){
    if(busy)return;
    const m=mission();
    if(action==='save'||action==='validate'){
      if(['running','paused'].includes(m?.status))return;
      saveEditor();
      if(action==='save'&&m&&savedRevision!==null&&m.revision!==savedRevision){tell('UE 版本已变化，请先载入 UE 保存版本再编辑。',true);return}
      const snapshot=nodes.map(copyNode);
      const r=await send('mission',{action,missionId,name:'联合巡检任务',nodes:snapshot},action==='save'?'保存任务版本':'验证依赖与参数');
      if(r&&action==='save'){
        if(!Number.isInteger(r.revision)){tell('保存回执缺少版本号，等待核对；不会启动未核实的版本。',true);return}
        savedRevision=r.revision;dirty=false;refreshMission();
      }
    }else{
      if(!m)return;
      if(action==='start'&&(dirty||m.revision!==savedRevision)){tell('请保存修改并等待对应版本回读后再执行。',true);return}
      await send('mission',{action,missionId,revision:m.revision},{start:'执行任务图',pause:'暂停任务',resume:'继续任务',stop:'停止任务'}[action],async current=>{await api.disarmManual('切换任务执行');return current()});
    }
  }
  async function close(){if(busy)return;if(group()?.status==='preview'){if(!await cancelPreview())return;newGroup()}dlg.close()}
  function open(which){if(busy)return;if(!api.isConnected()){api.toast('请等待 UE 连接后操作');return}lastRenderKey=null;mode=which;api.disarmManual('打开集群工作区');q('#mcGroupPage').hidden=which!=='group';q('#mcMissionPage').hidden=which!=='mission';q('#mcTitle').textContent=which==='group'?'集群指令':'多任务编排';tell(which==='group'?'先核对对象与动作，再确认执行。':'依赖完成后解锁后续节点；执行进度来自 UE。');if(which==='group'){if(!groupId){members=new Set(api.scopeIds());fillMembers()}refreshGroup()}else{if(!nodes.length&&!loadSavedMission()){nodes=[nodeTemplate()];nodeId=nodes[0].id}buildNodeList();fillNodeEditor()}dlg.showModal();refresh()}
  function mount(adapter){api=adapter;dlg=el('dialog','mission-workspace');dlg.innerHTML=`
    <header class="mc-header"><div><span class="section-kicker">SWARM / OPERATION</span><h2 id="mcTitle">集群指令</h2></div><button id="mcClose" aria-label="关闭集群工作区">×</button></header>
    <div id="mcGroupPage" class="mc-page"><div class="mc-metrics"><div><b id="mcSelected">0</b><span>作用对象</span></div><div><b id="mcOnline">0</b><span>链路可用</span></div><div><b id="mcLost" class="danger-text">0</b><span>无响应</span></div><div><b id="mcGroupPhase">选择对象</b><span>当前阶段</span></div></div>
      <div class="mc-group-layout"><section><div class="mc-inline"><h3>指令作用范围</h3><select id="mcScope" aria-label="选择群控范围">${scopeOptions()}</select><button id="mcUseScope">采用范围</button></div><p class="note">每格 1 架；颜色表示当前状态，勾选决定作用对象。</p><div id="mcMembers"></div></section>
      <aside><h3>设置所选对象的动作</h3><label class="field">控制动作<select id="mcOperation"><option value="hover">保持悬停</option><option value="returnHome">返回各自起点</option><option value="route">执行已应用航线</option></select></label><div id="mcRouteSettings" hidden><label class="field">航线版本<select id="mcPlan"></select></label><label class="field">飞行速度（m/s）<input id="mcGroupSpeed" type="number" min="1" max="20" value="8"></label></div><p id="mcGroupContext" class="note">选择作用范围后预览，确认才执行。链路预检查不等于指令成功。</p><button id="mcPreview" class="primary full">预览影响 · 不执行</button><button id="mcConfirm" class="primary full" hidden>确认执行所选动作</button><button id="mcRetry" class="full" hidden>仅重试失败成员</button><button id="mcNew" class="full" hidden>新建群控指令</button><p class="note">预览在 UE 副屏显示选中范围；确认前请核对关联任务图的影响。</p></aside></div>
      <section id="mcGroupResult" hidden><div class="mc-inline"><h3>逐架执行回执</h3><span id="mcResultCount"></span></div><p id="mcResultId" class="note"></p><div class="mc-result-scroll"><table><thead><tr><th>对象</th><th>结果</th><th>进度</th><th>原因 / 依据</th></tr></thead><tbody id="mcResults"></tbody></table></div></section></div>
    <div id="mcMissionPage" class="mc-page" hidden><div class="mc-inline"><h3>联合巡检任务</h3><span id="mcNodeCount"></span><span id="mcMissionPhase" class="normal-text"></span><button id="mcLoadSaved">载入 UE 保存版本</button><button id="mcLoadExample">载入并行巡检示例</button></div><div class="mc-inline snapshots"><button id="mcSnapshot">留存快照</button><select id="mcSnapshots" aria-label="本页任务快照"><option>暂无快照</option></select><button id="mcRestore">载入副本</button><button id="mcRevert">切回草稿</button><span id="mcDiff"></span></div><div id="mcGraph" class="mc-graph" aria-label="任务依赖与执行状态"></div><div class="mc-mission-layout"><section><div class="mc-inline"><h3>任务节点</h3><button id="mcAddNode">＋ 添加</button></div><div id="mcNodes" class="mc-nodes"></div></section><section id="mcNodeEditor"><div class="mc-inline"><h3 id="mcNodeId"></h3><button id="mcRemoveNode">移除节点</button></div><div class="field-grid"><label>节点动作<select id="mcNodeType">${Object.entries(types).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>作用范围<select id="mcNodeScope">${scopeOptions()}</select></label></div><div id="mcNodeRoute"><label class="field">已应用航线<select id="mcNodePlan"></select></label><label class="field">速度（m/s）<input id="mcNodeSpeed" type="number" min="1" max="20" value="8"></label></div><div id="mcNodeWaitBlock"><label class="field">等待时长（秒）<input id="mcNodeWait" type="number" min="0.1" max="3600" step="0.1" value="5"></label></div><div id="mcNodeGimbal" class="field-grid"><label>航向（°）<input id="mcNodeYaw" type="number" min="-180" max="180" value="30"></label><label>俯仰（°）<input id="mcNodePitch" type="number" min="-90" max="20" value="-45"></label><label>FOV（°）<input id="mcNodeFov" type="number" min="20" max="100" value="60"></label></div><h3>前置依赖 · 全部完成才解锁</h3><div id="mcDependencies" class="mc-dependencies"></div></section></div><div class="mc-actions"><button id="mcValidate">验证任务</button><button id="mcSave">保存版本</button><button id="mcStart" class="primary">执行保存版本</button><button id="mcPause">暂停</button><button id="mcResume">继续</button><button id="mcStop">停止</button></div></div><footer id="mcMessage" class="mc-message" role="status"></footer>`;
    document.body.append(dlg);q('#mcClose').onclick=close;dlg.addEventListener('cancel',e=>{e.preventDefault();close()});q('#mcUseScope').onclick=()=>{members=new Set(idsFor(q('#mcScope').value));fillMembers();refreshGroup()};q('#mcOperation').onchange=refreshGroup;q('#mcPreview').onclick=preview;q('#mcConfirm').onclick=()=>send('groupCommand',{action:'confirm',groupCommandId:groupId},'确认群控执行');q('#mcRetry').onclick=()=>send('groupCommand',{action:'retry',groupCommandId:groupId},'重试失败成员');q('#mcNew').onclick=async()=>{if(busy||!await cancelPreview())return;newGroup()};q('#mcLoadSaved').onclick=loadSavedMission;
    q('#mcNodeEditor').addEventListener('change',saveEditor);q('#mcAddNode').onclick=()=>{const n=nodeTemplate();nodes.push(n);nodeId=n.id;dirty=true;buildNodeList();fillNodeEditor()};q('#mcRemoveNode').onclick=()=>{nodes=nodes.filter(n=>n.id!==nodeId);nodes.forEach(n=>n.dependsOn=n.dependsOn.filter(id=>id!==nodeId));nodeId=nodes[0]?.id;dirty=true;buildNodeList();fillNodeEditor();refresh()};
    q('#mcSnapshots').onchange=diffTemplate;
    q('#mcSnapshot').onclick=()=>{
      saveEditor();if(!nodes.length||snapshots.length>=30)return;
      if(!snapshots.length)q('#mcSnapshots').replaceChildren();
      snapshots.push(nodes.map(copyNode));
      const index=snapshots.length-1;
      q('#mcSnapshots').add(new Option('快照 '+(index+1)+' · '+nodes.length+' 节点',String(index)));
      q('#mcSnapshots').value=String(index);refreshMission();
      tell('本页已保留快照，最多 30 份。刷新页面或切换 UE 会话后失效。');
    };
    q('#mcRestore').onclick=()=>restoreDraft(snapshots[Number(q('#mcSnapshots').value)]);
    q('#mcRevert').onclick=()=>restoreDraft(previousDraft);
    q('#mcLoadExample').onclick=()=>{const n1=nodeTemplate('gimbal');n1.id='N1';n1.vehicleIds=idsFor('A-1');const n2={...nodeTemplate('gimbal'),id:'N2',vehicleIds:idsFor('B-1'),yawDeg:-30};const n3={...nodeTemplate('wait'),id:'N3',vehicleIds:[...n1.vehicleIds,...n2.vehicleIds],dependsOn:['N1','N2'],waitSeconds:8};const n4={...nodeTemplate('hover'),id:'N4',vehicleIds:[...n1.vehicleIds,...n2.vehicleIds],dependsOn:['N3']};nodes=[n1,n2,n3,n4];nodeId='N1';dirty=true;buildNodeList();fillNodeEditor();tell('两分队并行调整云台 → 汇合等待 8 秒 → 共同悬停。可编辑节点与依赖。')};
    for(const a of ['Validate','Save','Start','Pause','Resume','Stop'])q('#mc'+a).onclick=()=>missionAction(a.toLowerCase());
    document.querySelector('#openGroupCommand')?.addEventListener('click',()=>open('group'));document.querySelector('#openMissionGraph')?.addEventListener('click',()=>open('mission'));
  }
  window.SwarmMissions={mount,update(next){if(session&&session!==next.sessionId){snapshots=[];previousDraft=null;q('#mcSnapshots').replaceChildren(new Option('暂无快照'));groupId=null;groupSnapshot=null;nodes=[];nodeId=null;members.clear();savedRevision=null;lastRenderKey=null;dirty=true;dlg?.close()}session=next.sessionId;data=next;refresh()}};
})();
