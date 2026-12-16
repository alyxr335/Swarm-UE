/* UE supplies the current alarms. An annotation is a local review record only. */
(function(root){
  'use strict';
  const names={link:'通信中断',position:'定位陈旧',battery:'电量偏低',latency:'链路延迟'};
  const typeName=type=>names[type]||type||'其他事件';
  const unique=items=>new Set(items.map(a=>a.vehicleId)).size;
  const eventKey=a=>JSON.stringify([a.vehicleId,a.id,a.occurredAt]);
  const groupBy=(items,key)=>{
    const groups=new Map();
    for(const a of items){const k=key(a);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(a)}
    return groups;
  };
  // One heading per source, category and 60-second incident window. Preserve
  // individual IDs and the operator's severity ordering inside each heading.
  function bursts(items){
    const slots=new Map(),buckets=new Map();
    for(const a of [...items].sort((a,b)=>a.occurredAt-b.occurredAt)){
      const key=JSON.stringify([a.vehicleId,a.type]),prev=slots.get(key);
      if(!prev||!Number.isFinite(a.occurredAt-prev.occurredAt)||a.occurredAt-prev.occurredAt>60000)slots.set(key,a);
      buckets.set(a,slots.get(key));
    }
    return [...groupBy(items,a=>buckets.get(a)).values()];
  }
  function selectEvents(alerts,vehicles,filters={}){
    const members=new Map(vehicles.map(v=>[v.id,v]));
    const q=(filters.query||'').trim().toLowerCase();
    return alerts.filter(a=>{
      const v=members.get(a.vehicleId),severity=filters.severity;
      if(severity&&severity!=='all'&&a.severity!==severity&&!(severity==='P1'&&a.severity==='P0'))return false;
      if(filters.group&&v?.groupId!==filters.group)return false;
      if(filters.type&&a.type!==filters.type)return false;
      if(filters.status==='ack'&&!a.acknowledged||filters.status==='pending'&&a.acknowledged)return false;
      if(filters.task&&v?.taskStatus!==filters.task)return false;
      return !q||['UAV '+a.vehicleId,a.message,typeName(a.type),v?.squadId].join(' ').toLowerCase().includes(q);
    });
  }
  function create({state:S,core:C,isConnected,command,locate,serverNow,time,elem,pad,receipt}){
    const $=s=>document.querySelector(s),host=$('#alertList'),tools=$('#alertTools');
    const pending=new Set(),opened=new Map();
    const actions=['备注','分派','标记误报','暂时忽略','确认影响','关闭处置记录','重新跟进'];
    let session='',records=[],selected=[],revision=0,selectionSession='',hasStorage=true;
    tools.innerHTML=[
      '<div class="ad-row"><select id="adOrder" aria-label="预警聚合方式"><option value="node">按飞机聚合</option><option value="type">按异常分类</option><option value="group">按任务群聚合</option></select>',
      '<select id="adStatus" aria-label="按通知状态筛选"><option value="">全部通知</option><option value="pending">未收悉</option><option value="ack">已收悉</option></select></div>',
      '<div class="ad-row"><select id="adGroup" aria-label="按预警所属任务群筛选"></select><select id="adType" aria-label="按异常类型筛选"></select></div>',
      '<div class="ad-row"><input id="adQuery" aria-label="查找预警对象或消息" type="search" placeholder="编号、分队或消息"><select id="adTask" aria-label="按任务状态筛选"></select></div>',
      '<div class="ad-actions"><button type="button" id="adBatch">收悉筛选结果</button><button type="button" id="adHistory">本机记录</button><button type="button" id="adReset">重置筛选</button></div>',
      '<p id="adTotals"></p>'
    ].join('');
    const dialog=elem('dialog','ad-dialog');
    dialog.setAttribute('aria-label','预警处置记录');
    dialog.innerHTML=[
      '<div class="ad-header"><h3 id="adTitle"></h3><button id="adClose" type="button" aria-label="关闭记录">×</button></div>',
      '<p class="ad-explain" id="adSource"></p>',
      '<form id="adForm"><div class="ad-row"><label>处理方式<select id="adAction"></select></label><label>记录人<input id="adAuthor" required maxlength="24" value="本机操作员"></label></div>',
      '<label id="adAssign" hidden>跟进人<input id="adOwner" maxlength="32"></label>',
      '<label>原因、依据或处理结果<textarea id="adReason" rows="3" required maxlength="360" placeholder="说明本次操作及其依据"></textarea></label>',
      '<button class="primary" type="submit">保存本机记录</button></form>',
      '<p class="ad-explain" id="adScope"></p><ol id="adLog"></ol>'
    ].join('');
    document.body.append(dialog);
    const option=(s,v,t)=>s.add(new Option(t,v));actions.forEach(a=>option($('#adAction'),a,a));
    const button=(label,fn,cls='')=>{const b=elem('button',cls,label);b.type='button';b.addEventListener('click',fn);return b};
    const storageKey=()=> 'swarm:alerts:v1:'+session;
    function getRecords(){
      records=[];hasStorage=true;
      try{const a=JSON.parse(localStorage.getItem(storageKey())||'[]');if(Array.isArray(a))records=a.filter(r=>Array.isArray(r?.events)&&r.events.every(e=>e&&typeof e==='object')).slice(0,300)}
      catch{hasStorage=false}
    }
    function log(items,action,reason,author='本机操作员',owner=''){
      records.unshift({action,author,owner,reason,at:Date.now(),events:items.map(e=>({vehicleId:e.vehicleId,id:e.id,occurredAt:e.occurredAt,type:e.type,message:e.message,severity:e.severity}))});
      records=records.slice(0,300);revision++;
      try{localStorage.setItem(storageKey(),JSON.stringify(records));hasStorage=true}catch{hasStorage=false}
    }
    function matching(items){
      if(!items.length)return records;
      const keys=new Set(items.map(eventKey));return records.filter(r=>r.events.some(a=>keys.has(eventKey(a))));
    }
    function showLog(){
      const entries=matching(selected),list=$('#adLog');
      list.replaceChildren();
      $('#adScope').textContent=(hasStorage?'本机保存本次会话最近 300 条记录。':'本机存储不可用，记录仅在本页保留。')+'标注和分派不改变 UE 故障状态，也不向其他人发送消息。';
      if(!entries.length)list.append(elem('li','ad-explain','尚无处理记录。'));
      for(const record of entries){
        const li=elem('li'),who=record.author+(record.owner?' → '+record.owner:'');
        const names=[...new Set(record.events.map(e=>'UAV '+pad(e.vehicleId)))].join('、');
        li.append(elem('b','',record.action+' · '+who),elem('small','',new Date(record.at).toLocaleString('zh-CN',{hour12:false})+' · '+names),elem('p','',record.reason));
        const d=elem('details');d.append(elem('summary','','原始事件 · '+record.events.length));
        for(const a of record.events)d.append(elem('p','',pad(a.vehicleId)+' · '+a.severity+' · '+time(a.occurredAt)+' · '+a.message));
        li.append(d);list.append(li);
      }
    }
    function review(items){
      selected=items;selectionSession=session;
      const single=items.length===1;
      $('#adTitle').textContent=single?'UAV '+pad(items[0].vehicleId)+' · '+typeName(items[0].type):'本机处置记录';
      $('#adSource').textContent=single?'UE · '+time(items[0].occurredAt)+' · '+items[0].message:'当前仿真会话 · '+records.length+' 条';
      $('#adForm').hidden=!single;$('#adReason').value='';$('#adOwner').value='';
      for(const id of ['adReason','adOwner','adAuthor'])$('#'+id).setCustomValidity('');
      $('#adAction').value='备注';$('#adAssign').hidden=true;$('#adOwner').required=false;
      showLog();dialog.showModal();
    }
    $('#adAction').addEventListener('change',()=>{
      const assign=$('#adAction').value==='分派';
      $('#adAssign').hidden=!assign;$('#adOwner').required=assign;$('#adOwner').setCustomValidity('');
    });
    $('#adClose').addEventListener('click',()=>dialog.close());
    $('#adForm').addEventListener('submit',e=>{
      e.preventDefault();
      if(!selected.length||selectionSession!==session)return;
      const action=$('#adAction').value,reason=$('#adReason').value.trim(),author=$('#adAuthor').value.trim(),owner=action==='分派'?$('#adOwner').value.trim():'';
      for(const [id,v]of [['adAuthor',author],['adReason',reason],['adOwner',action==='分派'?owner:'ok']]){
        if(v)continue;
        const input=$('#'+id);input.setCustomValidity('请填写有效内容');input.reportValidity();input.addEventListener('input',()=>input.setCustomValidity(''),{once:true});return;
      }
      log(selected,action,reason,author,owner);$('#adReason').value='';showLog();render();
      receipt(hasStorage?'记录已保存至本机，UE 状态保持原样。':'只能在本页保留记录，浏览器存储不可用。',hasStorage?'success':'error');
    });
    async function ack(items){
      if(!isConnected()){receipt('UE 未连接，恢复后再收悉。','error');return}
      const start=session,current=new Map((S.data?.alerts||[]).map(a=>[eventKey(a),a]));
      const batch=items.map(a=>current.get(eventKey(a))).filter(a=>a&&!a.acknowledged&&!pending.has(eventKey(a)));
      if(!batch.length)return;
      for(const a of batch)pending.add(eventKey(a));
      render();
      try{
        for(let i=0;i<batch.length;i+=256){
          const portion=batch.slice(i,i+256);if(start!==session)break;
          const result=await command('ack',{alertIds:portion.map(a=>a.id)},'收悉 '+portion.length+' 条预警');
          if(start!==session||!result)break;
          if(result.status==='completed')log(portion,'UE 已收悉','收到 UE 回执 '+(result.requestId||'')+'，故障状态仍以 UE 为准。');
        }
      }finally{if(start===session){batch.forEach(a=>pending.delete(eventKey(a)));render()}}
    }
    function fill(id,values,empty,name=v=>v){
      const el=$('#'+id),signature=JSON.stringify(values);
      if(el.dataset.keys===signature)return;
      const value=el.value;el.replaceChildren();option(el,'',empty);
      for(const k of values)option(el,k,name(k));
      if(values.includes(value))el.value=value;
      el.dataset.keys=signature;
    }
    const distinct=arr=>[...new Set(arr.filter(Boolean))].sort();
    const taskNames={executing:'执行中',paused:'已暂停',completed:'已完成',stopped:'已停止',failed:'失败',idle:'待机',none:'暂无任务'};
    const active=()=>selectEvents(C.sortedAlerts(S.data?.alerts),S.data?.vehicles||[],{
      severity:S.filter,group:$('#adGroup').value,type:$('#adType').value,status:$('#adStatus').value,task:$('#adTask').value,query:$('#adQuery').value
    });
    const canAck=items=>items.some(a=>!a.acknowledged&&!pending.has(eventKey(a)))&&isConnected();
    // An alarm can remain unchanged while its aircraft moves. Never locate
    // the vehicle snapshot captured when this accordion was first rendered.
    function locateCurrent(id){
      const current=S.data?.vehicles?.find(v=>v.id===id);
      if(!current||!isConnected()){receipt('位置数据暂不可用，请等待 UE 重新连接。','error');return}
      locate(current);
    }
    function markButton(items,caption){
      const b=button(caption,()=>ack(items),'ack-button');b.disabled=!canAck(items);return b;
    }
    function entry(a,v,grouping){
      const row=elem('div','alert-event ad-event '+(['P0','P1'].includes(a.severity)?'ad-high':''));
      const head=elem('div','ad-header');head.append(elem('strong','',a.severity+' · '+a.message));
      row.append(head);
      const meta=elem('p','','UE · '+time(a.occurredAt)+' · '+(a.acknowledged?'已收悉':pending.has(eventKey(a))?'等待回执':'未收悉')+' · 优先值 '+(a.disposalPriority??'—'));
      row.append(meta);
      const recent=matching([a])[0];
      if(recent)row.append(elem('small','ad-recent','本机记录 · '+recent.action+(recent.owner?' · '+recent.owner:'')));
      const controls=elem('div','ad-actions');
      if(grouping!=='node') {
        const go=button('定位 '+pad(a.vehicleId),()=>locateCurrent(a.vehicleId));go.disabled=!v||!isConnected();controls.append(go);
      }
      if(!a.acknowledged)controls.append(markButton([a],'收悉'));
      controls.append(button('处置记录',()=>review([a])));row.append(controls);
      return row;
    }
    function render(){
      const data=S.data;if(!data)return;
      if(session!==data.sessionId){
        session=data.sessionId;opened.clear();pending.clear();if(dialog.open)dialog.close();getRecords();revision++;
      }
      const vehicles=data.vehicles||[],all=data.alerts||[],byId=new Map(vehicles.map(v=>[v.id,v]));
      fill('adGroup',distinct(vehicles.map(v=>v.groupId)),'全部任务群',k=>k+' 任务群');
      fill('adType',distinct(all.map(a=>a.type)),'全部类型',typeName);
      fill('adTask',distinct(vehicles.map(v=>v.taskStatus)),'全部任务状态',v=>taskNames[v]||v);
      const shown=active(),grouping=$('#adOrder').value;
      const key=JSON.stringify([revision,isConnected(),grouping,S.filter,all,shown.map(a=>a.id),[...pending],all.map(a=>{
        const v=byId.get(a.vehicleId);return [v?.groupId,v?.squadId,C.telemetryStatus(v,serverNow()).kind,v?.taskStatus];
      })]);
      if(S.lastAlertKey===key)return;S.lastAlertKey=key;
      $('#alertCount').textContent=String(all.length);$('#alertCount').title=all.length+' 起事件，影响 '+unique(all)+' 架';
      $('#adTotals').textContent=(isConnected()?'全局':'末次数据')+' · '+all.length+' 起事件 / '+unique(all)+' 架受影响 · '+all.filter(a=>!a.acknowledged).length+' 未收悉';
      $('#alertSummary').textContent=shown.length+' 事件 / '+unique(shown)+' 架';
      $('#adBatch').disabled=!canAck(shown);$('#adBatch').textContent='收悉筛选内 '+shown.filter(a=>!a.acknowledged).length+' 条';
      $('#adHistory').textContent='本机记录 '+records.length;
      const groups=groupBy(shown,a=>grouping==='type'?a.type:grouping==='group'?byId.get(a.vehicleId)?.groupId||'未知':a.vehicleId);
      const fragment=document.createDocumentFragment();
      if(!shown.length)fragment.append(elem('p','empty-list',all.length?'没有符合条件的事件，可重置筛选。':isConnected()?'当前没有预警。':'尚未收到预警数据。'));
      for(const [id,items]of groups){
        const key=grouping+':'+id,top=items[0],v=byId.get(top.vehicleId);
        const label=grouping==='type'?typeName(id):grouping==='group'?id+' 任务群':'UAV '+pad(id)+(v?.squadId?' · '+v.squadId:'');
        const card=elem('details','ad-card alert-card'),summary=elem('summary'),badge=elem('span','severity'+(['P0','P1'].includes(top.severity)?' high':''),top.severity);
        card.open=opened.has(key)?opened.get(key):groups.size<=6||['P0','P1'].includes(top.severity);
        card.addEventListener('toggle',()=>{if(card.isConnected)opened.set(key,card.open)});
        summary.append(badge,elem('b','',label),elem('small','',items.length+' 条'+(grouping==='node'?'':' / '+unique(items)+' 架')));
        card.append(summary);
        const actions=elem('div','ad-actions');
        if(grouping==='node'){
          const stale=!isConnected()||C.telemetryStatus(v,serverNow()).kind!=='live';
          const go=button(stale?'定位末次位置':'定位飞机',()=>locateCurrent(id),'ad-locate');
          go.disabled=!v||!isConnected();actions.append(go);
        }
        if(items.length>1)actions.append(markButton(items,'收悉此组'));
        if(actions.childElementCount)card.append(actions);
        for(const batch of bursts(items)){
          let container=card;
          if(batch.length>1){
            const lead=batch[0],batchKey='burst:'+eventKey(lead);
            container=elem('details','ad-burst');
            container.open=!!opened.get(batchKey);
            container.addEventListener('toggle',()=>{if(container.isConnected)opened.set(batchKey,container.open)});
            container.append(elem('summary','','UAV '+pad(lead.vehicleId)+' · '+typeName(lead.type)+' · 60 秒内 '+batch.length+' 条'));
            card.append(container);
          }
          for(const a of batch)container.append(entry(a,byId.get(a.vehicleId),grouping));
        }
        fragment.append(card);
      }
      host.replaceChildren(fragment);
    }
    $('#adQuery').addEventListener('input',render);
    for(const id of ['adGroup','adType','adStatus','adOrder','adTask'])$('#'+id).addEventListener('change',render);
    $('#adBatch').addEventListener('click',()=>ack(active()));
    $('#adHistory').addEventListener('click',()=>review([]));
    $('#adReset').addEventListener('click',()=>{
      for(const id of ['adQuery','adGroup','adType','adStatus','adTask'])$('#'+id).value='';
      $('[data-alert-filter="all"]').click();render();
    });
    return {render};
  }
  const api={create,selectEvents,unique,groupBy,eventKey,bursts};root.SwarmAlertDesk=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window==='undefined'?globalThis:window);
