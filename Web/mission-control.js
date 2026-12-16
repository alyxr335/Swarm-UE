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
  const membership = () => data?.vehicles || [];
  function pickedIds() {
    const picked = Array.from(api?.pickedIds?.() || [], String);
    const ids = new Set(membership().map(v => v.id));
    return [...new Set(picked.filter(id => ids.has(id)))];
  }
  function selectionIds() {
    const picked = pickedIds();
    return picked.length ? picked : [...api.scopeIds()];
  }
  function scopeKeys() {
    return ['all', ...new Set(membership().flatMap(v => [v.groupId, v.squadId]).filter(Boolean))];
  }
  function idsFor(scope) {
    return scope === 'picked' ? pickedIds() : membership().filter(v => scope === 'all' || v.groupId === scope || v.squadId === scope).map(v => v.id);
  }
  function scopeOptions() {
    const options = scopeKeys().map(key => {
      const name = key === 'all' ? '全部集群' : key + (membership().some(v => v.groupId === key) ? ' 任务群' : ' 分队');
      return '<option value="' + esc(key) + '">' + esc(name) + ' · ' + idsFor(key).length + ' 架</option>';
    });
    if (pickedIds().length) options.unshift('<option value="picked">地图已选 · ' + pickedIds().length + ' 架</option>');
    return options.join('');
  }
  const sameIds = (a,b) => a.length === b.length && a.every(id=>b.includes(id));
  function inferScope(ids) {
    return scopeKeys().find(key=>ids.length && sameIds(idsFor(key),ids)) || 'custom';
  }
  function describeScope(ids) {
    const key=inferScope(ids);
    const name=key==='all'?'全群':key==='custom'?'自选':key;
    return name+' · '+ids.length+' 架';
  }
  function resetScope() {
    const picked=pickedIds(), ids=selectionIds();
    members=new Set(ids);
    q('#mcScope').innerHTML=scopeOptions();
    q('#mcScope').value=picked.length?'picked':inferScope(ids);
    if(q('#mcScope').selectedIndex<0) q('#mcScope').selectedIndex=0;
    q('#mcSource').textContent=(picked.length?'地图已选':'当前观察范围')+' · '+ids.length+' 架';
    fillMembers();
  }
  function availablePlans(){return(data?.plans||[]).filter(p=>p.phase==='apply'&&p.points?.length>=2)}
  function syncPlanOptions(select,value){const opts=availablePlans().map(p=>`<option value="${esc(p.planId)}" data-version="${esc(p.updatedAt)}">${esc(p.planId)} · ${p.points.length} 航点 / ${p.vehicleIds?.length||0} 架</option>`).join('');if(select.dataset.options!==opts){select.dataset.options=opts;select.innerHTML='<option value="">选择已应用航线</option>'+opts;select.value=value||'';}}
  function groupImpact(ids){const selectedIds=new Set(ids),set=new Set(ids.filter(id=>data?.vehicles?.some(v=>v.id===id&&v.linkState==='connected'))),affected=(data?.missions||[]).filter(m=>['running','paused'].includes(m.status)&&m.nodes.some(n=>n.vehicleIds.some(id=>set.has(id))));if(!affected.length)return '';const others=new Set(affected.flatMap(m=>m.nodes.flatMap(n=>n.vehicleIds)).filter(id=>!selectedIds.has(id)));return `当前在线执行成员涉及 ${affected.length} 个运行/暂停任务图；确认会停止这些任务图的未完成节点${others.size?`，可能同时影响其中 ${others.size} 架未选成员`:''}。`}
  function fillMembers(){const host=q('#mcMembers');host.replaceChildren();for(const gid of new Set(membership().map(v=>v.groupId))){const vs=(data?.vehicles||[]).filter(v=>v.groupId===gid),section=el('section','mc-group'),h=el('div','mc-group-head');section.dataset.group=gid;h.append(el('strong','',gid+' 任务群'),el('span','',`${vs.filter(v=>members.has(v.id)).length} / ${vs.length} 已选`));section.append(h);const grid=el('div','mc-aircraft');for(const v of vs){const lost=v.linkState!=='connected',warning=(data?.alerts||[]).some(a=>a.vehicleId===v.id);const label=el('label',lost?'lost':warning?'warn':''),input=el('input');input.type='checkbox';input.value=v.id;input.checked=members.has(v.id);input.disabled=!!groupId;input.addEventListener('change',()=>{if(input.checked)members.add(v.id);else members.delete(v.id);q('#mcSource').textContent='自选 · '+members.size+' 架';refreshSummary();});label.title=`UAV ${pad(v.id)} / ${v.squadId} / ${lost?'链路中断':warning?'存在预警':'链路可用'}`;label.append(input,el('span','',pad(v.id)),el('small','',lost?'×':warning?'△':'✓'));grid.append(label)}section.append(grid);host.append(section)}}
  function refreshSummary(){const vs=(data?.vehicles||[]).filter(v=>members.has(v.id)),live=vs.filter(v=>v.linkState==='connected').length;text(q('#mcSelected'),vs.length);text(q('#mcOnline'),live);text(q('#mcLost'),vs.length-live);qa('#mcMembers .mc-group').forEach((s,i)=>{const g=s.dataset.group;text(s.querySelector('.mc-group-head span'),`${vs.filter(v=>v.groupId===g).length} / ${(data?.vehicles||[]).filter(v=>v.groupId===g).length} 已选`)});q('#mcPreview').disabled=busy||!api.isConnected()||!vs.length||!!groupId;}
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
  function nodeTemplate(type='hover'){let i=1;while(nodes.some(n=>n.id==='N'+i))i++;return{id:'N'+i,type,vehicleIds:selectionIds(),dependsOn:[],speedMps:8,yawDeg:30,pitchDeg:-45,fovDeg:60,waitSeconds:5}}
  function copyNode(n){const result={id:n.id,type:n.type,vehicleIds:[...n.vehicleIds],dependsOn:[...n.dependsOn],speedMps:n.speedMps??8,yawDeg:n.yawDeg??30,pitchDeg:n.pitchDeg??-45,fovDeg:n.fovDeg??60,waitSeconds:n.waitSeconds??5};if(n.planId){result.planId=n.planId;result.appliedAt=n.appliedAt}return result}
  function loadSavedMission(){
    const m=mission();if(!m||busy)return false;
    linkFrom=null;nodes=m.nodes.map(copyNode);savedRevision=m.revision;dirty=false;
    if(!nodes.some(n=>n.id===nodeId))nodeId=nodes[0]?.id;
    buildNodeList();fillNodeEditor();tell(`已载入 UE 保存版本 V${m.revision}；节点与执行状态对应同一版本。`);return true;
  }
  function buildNodeList(){const host=q('#mcNodes');host.replaceChildren();for(const n of nodes){const b=el('button',n.id===nodeId?'active':'');b.dataset.node=n.id;b.append(el('strong','',n.id+' · '+types[n.type]),el('small','',n.vehicleIds.length+' 架 · '+(n.dependsOn.length?'依赖 '+n.dependsOn.join('、'):'起始节点')));b.addEventListener('click',()=>chooseNode(n.id));host.append(b)}q('#mcNodeCount').textContent=nodes.length+' 节点';}
  function fillNodeEditor(){const n=selectedNode();q('#mcNodeEditor').hidden=!n;if(!n){refresh();return;}q('#mcNodeId').textContent=n.id;q('#mcNodeType').value=n.type;const scope=pickedIds().length&&sameIds(pickedIds(),n.vehicleIds)?'picked':inferScope(n.vehicleIds);q('#mcNodeScope').innerHTML=scopeOptions()+(scope==='custom'?'<option value="custom">自定义 '+n.vehicleIds.length+' 架</option>':'');q('#mcNodeScope').value=scope;text(q('#mcNodeMembers'),n.vehicleIds.map(id=>pad(id)).join(' · ') || '未指定成员');syncPlanOptions(q('#mcNodePlan'),n.planId);q('#mcNodePlan').value=availablePlans().some(p=>p.planId===n.planId&&p.updatedAt===n.appliedAt)?n.planId:'';for(const[key,id]of Object.entries({speedMps:'Speed',waitSeconds:'Wait',yawDeg:'Yaw',pitchDeg:'Pitch',fovDeg:'Fov'}))q('#mcNode'+id).value=n[key];q('#mcDependencies').innerHTML=nodes.filter(o=>o.id!==n.id).map(o=>`<label><input type="checkbox" value="${esc(o.id)}" ${n.dependsOn.includes(o.id)?'checked':''}> ${esc(o.id)} · ${esc(types[o.type])}</label>`).join('')||'<span>首个节点无需依赖</span>';toggleNodeFields();refresh();}
  function toggleNodeFields(){const type=q('#mcNodeType').value;q('#mcNodeRoute').hidden=type!=='route';q('#mcNodeWaitBlock').hidden=type!=='wait';q('#mcNodeGimbal').hidden=type!=='gimbal';}
  function saveEditor(event){
    const n=selectedNode();if(!n||busy||['running','paused'].includes(mission()?.status))return;
    const previous=JSON.stringify(copyNode(n));n.type=q('#mcNodeType').value;
    const scope=q('#mcNodeScope').value;if(scope!=='custom')n.vehicleIds=idsFor(scope);
    n.dependsOn=qa('#mcDependencies input:checked').map(i=>i.value);
    for(const[key,id]of Object.entries({speedMps:'Speed',waitSeconds:'Wait',yawDeg:'Yaw',pitchDeg:'Pitch',fovDeg:'Fov'}))n[key]=Number(q('#mcNode'+id).value);
    const p=availablePlans().find(p=>p.planId===q('#mcNodePlan').value);
    if(p){if(n.planId!==p.planId||n.appliedAt===undefined||event?.target===q('#mcNodePlan'))n.appliedAt=p.updatedAt;n.planId=p.planId}
    else if(event?.target===q('#mcNodePlan')||n.type!=='route'){delete n.planId;delete n.appliedAt}
    if(previous!==JSON.stringify(copyNode(n)))dirty=true;
    text(q('#mcNodeMembers'),n.vehicleIds.map(id=>pad(id)).join(' · ') || '未指定成员');toggleNodeFields();buildNodeList();refresh();
  }
  let graphZoom=1, linkFrom=null;
  const isActive=()=>['running','paused'].includes(mission()?.status);
  const editable=()=>!busy&&!isActive();
  const statusMark={running:'◷',executing:'◷',completed:'✓',failed:'△',blocked:'△',paused:'Ⅱ',stopped:'■'};
  function graphLayout(list) {
    const rank=new Map(), unresolved=new Set(list.map(n=>n.id)), columns=[];
    while(unresolved.size){
      const ready=list.filter(n=>unresolved.has(n.id)&&n.dependsOn.every(id=>rank.has(id)));
      if(!ready.length) break;
      for(const n of ready){
        const col=n.dependsOn.length?Math.max(...n.dependsOn.map(id=>rank.get(id)))+1:0;
        rank.set(n.id,col);unresolved.delete(n.id);(columns[col] ||= []).push(n);
      }
    }
    if(unresolved.size) columns.push(list.filter(n=>unresolved.has(n.id)));
    const rows=Math.max(1,...columns.map(c=>c.length)), pos=new Map(), pitch=106;
    columns.forEach((column,i)=>column.forEach((n,j)=>pos.set(n.id,{
      x:20+i*244, y:20+pitch*((rows-column.length)/2+j)
    })));
    return {pos,unresolved,width:Math.max(230,columns.length*244-18),height:rows*pitch+20};
  }
  function nodeIssues(list){
    const problems=[], {unresolved}=graphLayout(list);
    if(unresolved.size) problems.push('依赖环或缺少前置节点 · '+[...unresolved].join('、'));
    const ids=new Set(membership().map(v=>v.id));
    for(const n of list) {
      if((!n.vehicleIds.length&&n.type!=='wait')||n.vehicleIds.some(id=>!ids.has(id))) problems.push(n.id+' 的成员需重新选择');
      if(n.type==='route'){
        const route=availablePlans().find(p=>p.planId===n.planId&&p.updatedAt===n.appliedAt);
        if(!route) problems.push(n.id+' 需选择当前生效的航线版本');
        else if(n.vehicleIds.some(id=>!route.vehicleIds.includes(id))) problems.push(n.id+' 存在航线范围之外的成员');
      }
    }
    return problems;
  }
  function chooseNode(id){
    if(busy)return;
    const target=nodes.find(n=>n.id===id);if(!target)return;
    if(linkFrom&&editable()){
      const from=linkFrom;linkFrom=null;
      if(id!==from){
        const prev=target.dependsOn, removing=prev.includes(from);
        target.dependsOn=removing?prev.filter(p=>p!==from):[...prev,from];
        if(!removing&&graphLayout(nodes).unresolved.size){
          target.dependsOn=prev;tell('连接会形成循环依赖，已保留原关系。',true);
        }else{dirty=true;tell((removing?'已移除 ':'已连接 ')+from+' → '+id+' · 待验证');}
      }else tell('已退出连线。');
    }
    nodeId=id;lastRenderKey=null;buildNodeList();fillNodeEditor();
    const targetButton=[...q('#mcGraph').querySelectorAll('.mc-graph-node')].find(button=>button.dataset.id===id);
    if(targetButton){
      const parent=q('#mcGraph'), a=targetButton.getBoundingClientRect(), b=parent.getBoundingClientRect();
      if(a.left<b.left||a.right>b.right||a.top<b.top||a.bottom>b.bottom)
        parent.scrollBy({left:a.left-b.left+(a.width-b.width)/2,top:a.top-b.top+(a.height-b.height)/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }
  }
  function graph(){
    const host=q('#mcGraph'),m=mission(),current=!dirty&&m?.revision===savedRevision;
    const runs=new Map((current?m.nodes:[]).map(n=>[n.id,n])),layout=graphLayout(nodes);
    const membersTotal=new Set(nodes.flatMap(n=>n.vehicleIds)).size;
    const complete=[...runs.values()].filter(r=>r.status==='completed').length;
    text(q('#mcGraphTotal'), membersTotal+' 架 · '+(current?'已完成 '+complete+' / '+nodes.length:nodes.length+' 个节点'));
    const problems=nodeIssues(nodes);
    if(!editable())linkFrom=null;
    const notice=q('#mcGraphNotice');
    notice.hidden=!linkFrom&&!problems.length;
    text(notice,linkFrom?'从 '+linkFrom+' 连出 · 选目标节点新增或移除依赖，Esc 退出':problems.join('。'));
    q('#mcConnect').disabled=!editable()||!selectedNode()||nodes.length<2;
    q('#mcConnect').setAttribute('aria-pressed',String(!!linkFrom));
    text(q('#mcConnect'),linkFrom?'取消连线':'从选中节点连线');
    q('#mcDuplicate').disabled=!editable()||!selectedNode()||nodes.length>=32;
    q('#mcZoomIn').disabled=graphZoom>=1.4;q('#mcZoomOut').disabled=graphZoom<=.6;
    text(q('#mcZoomReset'),Math.round(graphZoom*100)+'%');
    const structure=JSON.stringify(nodes.map(n=>[n.id,n.dependsOn]));
    if(host.dataset.structure!==structure){
      host.dataset.structure=structure;
      host.replaceChildren();
      if(!nodes.length){host.append(el('p','note','添加任务节点或载入模板，建立第一条任务序列。'));refreshLibraryState();return;}
      const frame=el('div','mc-chart-frame'),stage=el('div','mc-chart-stage');
      frame.append(stage);host.append(frame);
      const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
      svg.setAttribute('height',layout.height);svg.setAttribute('width',layout.width);svg.setAttribute('aria-hidden','true');stage.append(svg);
      for(const n of nodes){
        const end=layout.pos.get(n.id);
        for(const from of n.dependsOn){
          const start=layout.pos.get(from);if(!start)continue;
          const x=start.x+186,y=start.y+43,toX=end.x,toY=end.y+43;
          let d='M'+x+' '+y+' C'+(x+30)+' '+y+', '+(toX-30)+' '+toY+', '+toX+' '+toY;
          if(toX-x>100 || toX<=x){
            const lane=10+Math.max(0,start.y-20);
            d='M'+x+' '+y+' H'+(x+14)+' V'+lane+' H'+(toX-14)+' V'+toY+' H'+toX;
          }
          const g=document.createElementNS(ns,'g'),path=document.createElementNS(ns,'path'),arrow=document.createElementNS(ns,'path');
          g.dataset.to=n.id;g.dataset.from=from;path.setAttribute('d',d);
          arrow.setAttribute('d','M'+(toX-7)+' '+(toY-4)+' l7 4 -7 4');
          g.append(path,arrow);svg.append(g);
        }
        const b=el('button','mc-graph-node');
        b.dataset.id=n.id;b.style.left=end.x+'px';b.style.top=end.y+'px';
        b.append(el('strong'),el('span'),el('b'));b.onclick=()=>chooseNode(n.id);stage.append(b);
      }
    }
    const stage=host.querySelector('.mc-chart-stage');if(!stage){refreshLibraryState();return;}
    const frame=stage.parentElement;
    stage.style.cssText='width:'+layout.width+'px;height:'+layout.height+'px;transform:scale('+graphZoom+')';
    frame.style.cssText='width:'+layout.width*graphZoom+'px;height:'+layout.height*graphZoom+'px';
    const map=new Map(nodes.map(n=>[n.id,n]));
    for(const b of stage.querySelectorAll('button')){
      const n=map.get(b.dataset.id),run=runs.get(n.id),state=run?.status||'draft';
      const progress=run&&Number.isFinite(run.progressPct)&&['running','completed','executing'].includes(state)?' · '+Math.round(run.progressPct)+'%':'';
      const remaining=state==='running'&&n.type==='wait'&&Number.isFinite(run?.waitRemaining)?' · '+run.waitRemaining.toFixed(1)+' s':'';
      b.disabled=busy;b.dataset.state=state;b.setAttribute('aria-pressed',String(nodeId===n.id));
      text(b.children[0],n.id+'  '+types[n.type]);text(b.children[1],describeScope(n.vehicleIds));
      text(b.children[2],(statusMark[state]||'○')+' '+(dirty?'草稿':!current?'待回读':status(state))+(remaining||progress));
      const title=[n.dependsOn.length?'前置 '+n.dependsOn.join('、'):'起始节点',run?.reason].filter(Boolean).join(' · ');
      if(b.title!==title)b.title=title;
    }
    for(const g of stage.querySelectorAll('g')){
      g.dataset.state=runs.get(g.dataset.to)?.status||'draft';
      g.classList.toggle('near',g.dataset.to===nodeId||g.dataset.from===nodeId);
    }
    const detail=runs.get(nodeId);
    text(q('#mcNodeFeedback'),detail?.reason||'');
    q('#mcNodeFeedback').hidden=!detail?.reason;
    refreshLibraryState();
  }
  const libraryKey='swarmcc.mission.templates.v1';
  let library=[],libraryBlocked=false;
  function readLibrary(){
    try{
      const raw=JSON.parse(localStorage.getItem(libraryKey)||'[]');
      if(!Array.isArray(raw)||raw.some(t=>!t||typeof t.name!=='string'||!Array.isArray(t.history)||!t.history.length||t.history.some(v=>!Array.isArray(v.nodes)||!v.nodes.length||v.nodes.length>32||v.nodes.some(n=>!Object.hasOwn(types,n.type)||typeof n.id!=='string'||!Array.isArray(n.vehicleIds)||!Array.isArray(n.dependsOn)))))throw new Error('Invalid template');
      library=raw;libraryBlocked=false;
    }catch{library=[];libraryBlocked=true;}
  }
  function writeLibrary(next){
    if(libraryBlocked)return false;
    try{
      if(JSON.stringify(library)!==(localStorage.getItem(libraryKey)||'[]')){
        readLibrary();listTemplates();tell('其他窗口已修改模板，请核对后重试。',true);return false;
      }
      localStorage.setItem(libraryKey,JSON.stringify(next));library=next;return true;
    }catch{tell('浏览器未能保存，请检查存储权限与剩余空间。',true);return false;}
  }
  const pickedTemplate=()=>library[Number(q('#mcTemplateList').value)];
  const pickedVersion=()=>pickedTemplate()?.history[Number(q('#mcTemplateVersion').value)];
  function listTemplates(index=0){
    const selector=q('#mcTemplateList');
    selector.replaceChildren();
    library.forEach((t,i)=>selector.add(new Option(t.name+(t.enabled?'':' · 停用'),String(i))));
    if(library.length)selector.value=String(index);
    else selector.add(new Option('暂无模板',''));
    text(q('#mcLibraryCount'),library.length+' 份');
    selectTemplate();
  }
  function selectTemplate(){
    const t=pickedTemplate(),versions=q('#mcTemplateVersion');
    versions.replaceChildren();
    t?.history.forEach((v,i)=>versions.add(new Option('V'+(i+1)+' · '+v.nodes.length+' 节点',String(i))));
    if(t) versions.value=String(t.history.length-1);
    else versions.add(new Option('暂无版本',''));
    q('#mcTemplateName').value=t?.name||'';
    q('#mcTemplateNote').value='';
    refreshLibraryState();
  }
  function refreshLibraryState(){
    const t=pickedTemplate(),v=pickedVersion(),locked=libraryBlocked||busy;
    q('#mcTemplateCreate').disabled=locked||!nodes.length;
    q('#mcTemplateSave').disabled=locked||!t||!nodes.length;
    q('#mcTemplateUse').disabled=locked||!t?.enabled||!v||isActive();
    q('#mcTemplateDelete').disabled=q('#mcTemplateToggle').disabled=locked||!t;
    text(q('#mcTemplateToggle'),t?.enabled?'停用':'启用');
    const details=q('#mcTemplateDiff');
    if(libraryBlocked){text(details,'本地存储不可用或模板格式不兼容，已保留原数据。');return;}
    if(!v){text(details,'以当前任务图创建模板，后续可将任一历史版本载入为新草稿。');return;}
    const map=new Map(v.nodes.map(n=>[n.id,n])),added=nodes.filter(n=>!map.has(n.id)),removed=v.nodes.filter(n=>!nodes.some(o=>o.id===n.id));
    const changes=nodes.filter(n=>map.has(n.id)&&JSON.stringify(copyNode(map.get(n.id)))!==JSON.stringify(copyNode(n)));
    const info=[new Date(v.created).toLocaleString('zh-CN'),v.note,'当前草稿相较此版本新增 '+added.length+'、移除 '+removed.length+'、修改 '+changes.length+' 个节点',changes.map(n=>n.id).join('、'),...nodeIssues(v.nodes)].filter(Boolean);
    text(details,info.join(' · '));
  }
  function saveTemplate(asNew){
    if(libraryBlocked||busy||!nodes.length)return;
    const name=q('#mcTemplateName').value.trim(),note=q('#mcTemplateNote').value.trim();
    if(!name){tell('请填写模板名称。',true);q('#mcTemplateName').focus();return;}
    const t=pickedTemplate(),index=asNew?library.length:library.indexOf(t);
    if(library.some((o,i)=>i!==index&&o.name===name)){tell('已有同名模板，请保存为新版或更改名称。',true);return;}
    if(!asNew&&t?.name!==name){tell('要保留不同名称的副本，请使用「新建模板」。',true);return;}
    const next=library.slice(),v={created:Date.now(),note,nodes:nodes.map(copyNode)};
    next[index]={name,enabled:asNew||t.enabled,history:[...(asNew?[]:t.history),v]};
    if(writeLibrary(next)){
      listTemplates(index);tell('已保存至本浏览器 · '+name+' V'+next[index].history.length+'，执行前仍需验证并保存至 UE。');
    }
  }
  function useTemplate(){
    const t=pickedTemplate(),v=pickedVersion();
    if(!editable()||!v||!t?.enabled)return;
    if(dirty&&nodes.length&&!window.confirm('载入此版本将替换未保存的编辑内容，继续吗？'))return;
    nodes=v.nodes.map(copyNode);nodeId=nodes[0].id;linkFrom=null;dirty=true;
    buildNodeList();fillNodeEditor();refreshLibraryState();
    const errors=nodeIssues(nodes);tell('已载入 '+t.name+' 的草稿，未提交 UE。'+(errors.length?errors.join('。'):'请先验证任务。'),!!errors.length);
  }
  function setupLibrary(){
    q('#mcTemplateCreate').onclick=()=>saveTemplate(true);
    q('#mcTemplateSave').onclick=()=>saveTemplate(false);
    q('#mcTemplateList').onchange=selectTemplate;
    q('#mcTemplateVersion').onchange=refreshLibraryState;
    q('#mcTemplateUse').onclick=useTemplate;
    q('#mcTemplateToggle').onclick=()=>{
      const t=pickedTemplate(),i=library.indexOf(t);if(!t||busy)return;
      const next=library.slice();next[i]={...t,enabled:!t.enabled};
      if(writeLibrary(next)){listTemplates(i);tell(next[i].enabled?'已启用本地模板。':'已停用本地模板。');}
    };
    q('#mcTemplateDelete').onclick=()=>{
      const t=pickedTemplate();if(!t||busy||!window.confirm('删除本浏览器中的「'+t.name+'」及其全部历史版本？'))return;
      if(writeLibrary(library.filter(o=>o!==t))){listTemplates();tell('已删除本地模板，现有任务草稿和 UE 版本已保留。');}
    };
  }
  function setupGraph(){
    q('#mcConnect').onclick=()=>{linkFrom=linkFrom?null:nodeId;graph();};
    q('#mcDuplicate').onclick=()=>{
      const source=selectedNode();if(!source||!editable()||nodes.length>=32)return;
      const n=copyNode(source);n.id=nodeTemplate().id;n.dependsOn=[source.id];
      nodes.push(n);dirty=true;linkFrom=null;chooseNode(n.id);
      tell('已复制 '+source.id+' 的参数和成员，新节点排在其后。');
    };
    q('#mcZoomReset').onclick=()=>{graphZoom=1;graph();};
    for(const [key,delta] of [['In',.1],['Out',-.1]])q('#mcZoom'+key).onclick=()=>{
      graphZoom=Math.max(.6,Math.min(1.4,Math.round((graphZoom+delta)*10)/10));graph();
    };
    q('#mcExpand').onclick=()=>{
      const expanded=q('#mcMissionPage').classList.toggle('graph-expanded');
      q('#mcExpand').setAttribute('aria-pressed',String(expanded));text(q('#mcExpand'),expanded?'返回参数':'展开执行图');
    };
    dlg.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&linkFrom){e.preventDefault();linkFrom=null;graph();return;}
      if(e.key==='Escape'&&mode==='mission'&&q('#mcMissionPage').classList.contains('graph-expanded')){e.preventDefault();q('#mcExpand').click();}
    });
  }
  function refreshMission(){
    const m=mission(),active=m&&['running','paused'].includes(m.status),sameVersion=m?.revision===savedRevision,connected=api.isConnected();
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
      availablePlans().map(p=>[p.planId,p.updatedAt]),m&&[m.revision,m.status,m.nodes.map(n=>[n.id,n.status,Math.round(n.progressPct||0),Number(n.waitRemaining||0).toFixed(1),n.reason])]]);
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
  function open(which){if(busy)return;if(!api.isConnected()){api.toast('请等待 UE 连接后操作');return}lastRenderKey=null;mode=which;api.disarmManual('打开集群工作区');q('#mcGroupPage').hidden=which!=='group';q('#mcMissionPage').hidden=which!=='mission';q('#mcTitle').textContent=which==='group'?'集群指令':'多任务编排';tell(which==='group'?'先核对对象与动作，再确认执行。':'依赖完成后解锁后续节点；执行进度来自 UE。');if(which==='group'){if(!groupId)resetScope();refreshGroup()}else{linkFrom=null;readLibrary();listTemplates();if(!nodes.length&&!loadSavedMission()){nodes=[nodeTemplate()];nodeId=nodes[0].id}buildNodeList();fillNodeEditor()}dlg.showModal();refresh()}
  function mount(adapter){api=adapter;dlg=el('dialog','mission-workspace');dlg.innerHTML=`
    <header class="mc-header"><div><span class="section-kicker">SWARM / OPERATION</span><h2 id="mcTitle">集群指令</h2></div><button id="mcClose" aria-label="关闭集群工作区">×</button></header>
    <div id="mcGroupPage" class="mc-page"><div class="mc-metrics"><div><b id="mcSelected">0</b><span>作用对象</span></div><div><b id="mcOnline">0</b><span>链路可用</span></div><div><b id="mcLost" class="danger-text">0</b><span>无响应</span></div><div><b id="mcGroupPhase">选择对象</b><span>当前阶段</span></div></div>
      <div class="mc-group-layout"><section><div class="mc-inline"><h3>指令作用范围</h3><span id="mcSource"></span><select id="mcScope" aria-label="选择群控范围">${scopeOptions()}</select><button id="mcUseScope">采用范围</button></div><p class="note">每格 1 架；颜色表示当前状态，勾选决定作用对象。</p><div id="mcMembers"></div></section>
      <aside><h3>设置所选对象的动作</h3><label class="field">控制动作<select id="mcOperation"><option value="hover">保持悬停</option><option value="returnHome">返回各自起点</option><option value="route">执行已应用航线</option></select></label><div id="mcRouteSettings" hidden><label class="field">航线版本<select id="mcPlan"></select></label><label class="field">飞行速度（m/s）<input id="mcGroupSpeed" type="number" min="1" max="20" value="8"></label></div><p id="mcGroupContext" class="note">选择作用范围后预览，确认才执行。链路预检查不等于指令成功。</p><button id="mcPreview" class="primary full">预览影响 · 不执行</button><button id="mcConfirm" class="primary full" hidden>确认执行所选动作</button><button id="mcRetry" class="full" hidden>仅重试失败成员</button><button id="mcNew" class="full" hidden>新建群控指令</button><p class="note">预览在 UE 副屏显示选中范围；确认前请核对关联任务图的影响。</p></aside></div>
      <section id="mcGroupResult" hidden><div class="mc-inline"><h3>逐架执行回执</h3><span id="mcResultCount"></span></div><p id="mcResultId" class="note"></p><div class="mc-result-scroll"><table><thead><tr><th>对象</th><th>结果</th><th>进度</th><th>原因 / 依据</th></tr></thead><tbody id="mcResults"></tbody></table></div></section></div>
    <div id="mcMissionPage" class="mc-page" hidden><div class="mc-inline"><h3>联合巡检任务</h3><span id="mcNodeCount"></span><span id="mcMissionPhase" class="normal-text"></span><button id="mcLoadSaved">载入 UE 保存版本</button><button id="mcLoadExample">载入并行巡检示例</button></div><p class="note">先建立航线并应用，再在节点中引用该版本。相同飞机的并行动作、环形依赖与无效参数会被拒绝。</p><details id="mcLibrary" class="mc-library">
        <summary>任务模板库 <span id="mcLibraryCount"></span><small>保存在当前浏览器</small></summary>
        <div class="mc-library-body">
          <div class="mc-library-fields">
            <label>模板名称<input id="mcTemplateName" placeholder="例如 早班巡检" maxlength="40"></label>
            <label>版本说明<input id="mcTemplateNote" placeholder="选填 · 记录调整内容" maxlength="80"></label>
            <button id="mcTemplateCreate">新建模板</button><button id="mcTemplateSave">保存为新版</button>
          </div>
          <div class="mc-library-fields">
            <label>已有模板<select id="mcTemplateList"></select></label>
            <label>历史版本<select id="mcTemplateVersion"></select></label>
            <button id="mcTemplateUse" class="primary">载入为草稿</button><button id="mcTemplateToggle">停用</button><button id="mcTemplateDelete">删除</button>
          </div>
          <p class="note" id="mcTemplateDiff" role="status"></p>
        </div>
      </details>
      <div class="mc-graph-toolbar mc-inline">
        <h3>任务依赖</h3><span id="mcGraphTotal"></span>
        <button id="mcConnect" aria-pressed="false">从选中节点连线</button>
        <button id="mcZoomOut" aria-label="缩小执行图">−</button><button id="mcZoomReset" title="恢复执行图缩放">100%</button><button id="mcZoomIn" aria-label="放大执行图">＋</button>
        <button id="mcExpand" aria-pressed="false">展开执行图</button>
      </div>
      <p id="mcGraphNotice" class="mc-warning" role="status" hidden></p>
      <div id="mcGraph" class="mc-graph" aria-label="任务依赖与执行状态" tabindex="0"></div>
      <div class="mc-graph-legend"><span>○ 未执行</span><span>◷ 运行中</span><span>✓ 已完成</span><span>△ 异常</span><span>选中节点查看参数，连线表示前置关系</span></div><div class="mc-mission-layout"><section><div class="mc-inline"><h3>任务节点</h3><button id="mcAddNode">＋ 添加</button></div><div id="mcNodes" class="mc-nodes"></div></section><section id="mcNodeEditor"><div class="mc-inline"><h3 id="mcNodeId"></h3><button id="mcDuplicate">复制并接续</button><button id="mcRemoveNode">移除节点</button></div><div class="field-grid"><label>节点动作<select id="mcNodeType">${Object.entries(types).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>作用范围<select id="mcNodeScope">${scopeOptions()}</select></label></div><p class="note mc-node-members" id="mcNodeMembers"></p><p class="mc-warning" id="mcNodeFeedback" hidden></p><div id="mcNodeRoute"><label class="field">已应用航线<select id="mcNodePlan"></select></label><label class="field">速度（m/s）<input id="mcNodeSpeed" type="number" min="1" max="20" value="8"></label></div><div id="mcNodeWaitBlock"><label class="field">等待时长（秒）<input id="mcNodeWait" type="number" min="0.1" max="3600" step="0.1" value="5"></label></div><div id="mcNodeGimbal" class="field-grid"><label>航向（°）<input id="mcNodeYaw" type="number" min="-180" max="180" value="30"></label><label>俯仰（°）<input id="mcNodePitch" type="number" min="-90" max="20" value="-45"></label><label>FOV（°）<input id="mcNodeFov" type="number" min="20" max="100" value="60"></label></div><h3>前置依赖 · 全部完成才解锁</h3><div id="mcDependencies" class="mc-dependencies"></div></section></div><div class="mc-actions"><button id="mcValidate">验证任务</button><button id="mcSave">保存版本</button><button id="mcStart" class="primary">执行保存版本</button><button id="mcPause">暂停</button><button id="mcResume">继续</button><button id="mcStop">停止</button></div></div><footer id="mcMessage" class="mc-message" role="status"></footer>`;
    document.body.append(dlg);setupGraph();setupLibrary();q('#mcClose').onclick=close;dlg.addEventListener('cancel',e=>{e.preventDefault();close()});q('#mcUseScope').onclick=()=>{members=new Set(idsFor(q('#mcScope').value));q('#mcSource').textContent=q('#mcScope').selectedOptions[0]?.textContent||'';fillMembers();refreshGroup()};q('#mcOperation').onchange=refreshGroup;q('#mcPreview').onclick=preview;q('#mcConfirm').onclick=()=>send('groupCommand',{action:'confirm',groupCommandId:groupId},'确认群控执行');q('#mcRetry').onclick=()=>send('groupCommand',{action:'retry',groupCommandId:groupId},'重试失败成员');q('#mcNew').onclick=async()=>{if(busy||!await cancelPreview())return;newGroup();resetScope();refreshGroup()};q('#mcLoadSaved').onclick=loadSavedMission;
    q('#mcNodeEditor').addEventListener('change',saveEditor);q('#mcAddNode').onclick=()=>{linkFrom=null;const n=nodeTemplate();if(selectedNode())n.dependsOn=[nodeId];nodes.push(n);nodeId=n.id;dirty=true;buildNodeList();fillNodeEditor()};q('#mcRemoveNode').onclick=()=>{linkFrom=null;nodes=nodes.filter(n=>n.id!==nodeId);nodes.forEach(n=>n.dependsOn=n.dependsOn.filter(id=>id!==nodeId));nodeId=nodes[0]?.id;dirty=true;buildNodeList();fillNodeEditor();refresh()};
    q('#mcLoadExample').onclick=()=>{linkFrom=null;const n1=nodeTemplate('gimbal');n1.id='N1';n1.vehicleIds=idsFor('A-1');const n2={...nodeTemplate('gimbal'),id:'N2',vehicleIds:idsFor('B-1'),yawDeg:-30};const n3={...nodeTemplate('wait'),id:'N3',vehicleIds:[...n1.vehicleIds,...n2.vehicleIds],dependsOn:['N1','N2'],waitSeconds:8};const n4={...nodeTemplate('hover'),id:'N4',vehicleIds:[...n1.vehicleIds,...n2.vehicleIds],dependsOn:['N3']};nodes=[n1,n2,n3,n4];nodeId='N1';dirty=true;buildNodeList();fillNodeEditor();tell('两分队并行调整云台 → 汇合等待 8 秒 → 共同悬停。可编辑节点与依赖。')};
    for(const a of ['Validate','Save','Start','Pause','Resume','Stop'])q('#mc'+a).onclick=()=>missionAction(a.toLowerCase());
    document.querySelector('#openGroupCommand')?.addEventListener('click',()=>open('group'));document.querySelector('#openMissionGraph')?.addEventListener('click',()=>open('mission'));
  }
  window.SwarmMissions={mount,update(next){if(session&&session!==next.sessionId){groupId=null;groupSnapshot=null;nodes=[];nodeId=null;members.clear();savedRevision=null;lastRenderKey=null;dirty=true;dlg?.close()}session=next.sessionId;data=next;refresh()}};
})();
