// SwarmCC Lab — route drafts, dependency graph and UE mission receipts.
function stationPlanner(api){
  'use strict';
  const {$,render,log,setMembers,operate,send,refresh}=api,F=StationFlow;
  const all=q=>[...document.querySelectorAll(q)];
  const fmt=id=>'U'+id.padStart(2,'0'),idsText=ids=>ids.map(fmt).join(' · ');
  const labels={draft:'已发布',pending:'待执行',running:'执行中',paused:'已暂停',completed:'已完成',stopped:'已终止',failed:'失败',blocked:'阻塞'};
  const levels={group:'任务群',squad:'分队',vehicle:'单机'};
  const title=n=>n.id+' '+F.names[n.type];
  const button=(label,fn)=>{
    const el=document.createElement('button');el.textContent=label;el.onclick=fn;return el;
  };
  const pressed=(el,yes)=>el.setAttribute('aria-pressed',String(yes));
  const span=text=>{const el=document.createElement('span');el.textContent=text;return el;};
  let page='live',tool='pan',nodes=[],current='',seq=0,positions={},scale=1,link='',expanded=[];
  let cache='',saved=null,mission=null,lastStatus='',notice='',level='',favorites=[],storeError='';
  let edits=[],redos=[],drag,review,previousGroups='',dirty=true,locked=false;
  let beforeTemplate=null,entered=false,activeBank=0,quick=false,adapt=false;
  const active=()=>nodes.find(n=>n.id===current);
  const running=m=>['running','paused'].includes(m?.status);
  const live=()=>running(mission);
  const overlaps=ids=>api.state?.missions?.some(m=>running(m)&&m.nodes.some(n=>n.vehicleIds.some(id=>ids.includes(id))));
  const allowed=()=>!api.blocked&&!locked;
  const key=()=>'station.flow.b1.'+api.ids.join('.');
  function persist(){
    try{
      localStorage.setItem(key(),JSON.stringify({nodes,positions,current,seq,saved,favorites,activeBank,adapt,session:api.state.sessionId}));
      storeError='';
    }catch{storeError='草稿仅保存在内存';}
  }
  function reset(){
    const token=api.state.sessionId+key();
    if(cache===token)return;
    beforeTemplate=null;entered=false;activeBank=0;cache=token;expanded=[];link='';notice='';lastStatus='';previousGroups='';edits=[];redos=[];mission=null;
    dirty=true;tool=page==='live'?'pan':'pick';drag=null;scale=1;adapt=false;
    try{
      const d=JSON.parse(localStorage.getItem(key()));
      if(!d||!Array.isArray(d.nodes)||d.nodes.length>32||!Number.isSafeInteger(d.seq)||
        d.nodes.some(n=>!/^N[1-9]\d*$/.test(n.id)||!Object.hasOwn(F.fields,n.type)||!Array.isArray(n.vehicleIds)||
          !Array.isArray(n.dependsOn)||n.vehicleIds.some(id=>!api.ids.includes(id))||
          (n.type==='route'&&(!Array.isArray(n.points)||n.points.some(p=>!Number.isFinite(p?.mapX)||!Number.isFinite(p.mapY))))))throw Error();
      F.topology(d.nodes);
      nodes=d.nodes;seq=d.seq;positions=d.positions||{};current=d.current;favorites=d.favorites||[];
      saved=d.session===api.state.sessionId?d.saved:null;
      if(saved&&d.adapt&&Number.isInteger(d.activeBank)&&d.activeBank>=0&&d.activeBank*4<targets().length){
        activeBank=d.activeBank;adapt=true;
      }
    }catch{nodes=[];positions={};seq=0;current='';saved=null;favorites=[];}
  }
  function change(action,fields={}){
    if(action!=='template')beforeTemplate=null;
    F.sync(nodes);
    saved=null;mission=null;lastStatus='';notice='';dirty=true;
    log('edit',{action,node:current,...fields});persist();render();
  }
  // One active graph per cohort. Keep a recoverable snapshot before switching.
  function switchDraft(target){
    if(!allowed())return;
    try{
      persist();
      if(storeError)throw Error();
      const previous=localStorage.getItem(key());
      const backups=JSON.parse(localStorage.getItem(key()+'.graphs')||'[]');
      if(nodes.length&&!backups.some(item=>item.content===previous)){
        backups.unshift({time:Date.now(),content:previous});
        localStorage.setItem(key()+'.graphs',JSON.stringify(backups));
      }
      const next=target?JSON.parse(target):{nodes:[],positions:{},current:'',seq:0};
      localStorage.setItem(key(),JSON.stringify({...next,favorites}));
      cache='';reset();
      $('draftDialog').close();setPage('plan');log('draftSwitch',{count:nodes.length});
    }catch{$('draftError').textContent='无法保存当前图，未切换。请检查浏览器存储。';}
  }
  $('newDraft').onclick=()=>switchDraft();
  $('drafts').onclick=()=>{
    $('draftError').textContent='';
    $('savedDrafts').replaceChildren();
    try{
      const backups=JSON.parse(localStorage.getItem(key()+'.graphs')||'[]');
      for(const item of backups){
        const savedNodes=JSON.parse(item.content).nodes;
        const label=new Date(item.time).toLocaleString()+' · '+savedNodes.length+' 节点 · '+savedNodes.filter(n=>n.type==='route').length+' 条航线';
        $('savedDrafts').append(button(label,()=>switchDraft(item.content)));
      }
    }catch{$('draftError').textContent='无法读取本组草稿。';}
    $('draftDialog').showModal();
  };
  function select(id){
    current=id;link='';notice='';edits=[];redos=[];dirty=true;
    if(page==='plan')tool=active()?.type==='route'&&!locked?'draw':'pick';
    log('selectNode',{node:id});persist();render();
  }
  function setPage(next){
    api.exitLocator();
    page=next;link='';tool=page==='live'?'pan':'pick';dirty=true;expanded=[];
    if(page==='plan'&&!entered&&!nodes.length&&api.members.length===api.ids.length)setMembers([]);
    if(page==='plan')entered=true;
    log('page',{action:page});render();
  }
  for(const b of all('[data-page]'))b.onclick=()=>{if(api.state)setPage(b.dataset.page);};
  for(const b of all('[data-tool]'))b.onclick=()=>{tool=b.dataset.tool;log('mapTool',{action:tool});render();};
  $('density').onchange=()=>{expanded=[];log('density',{action:$('density').value});render();};
  $('switchPage').onclick=()=>setPage(page==='graph'?'plan':'graph');
  $('missionStatus').onclick=$('stageLabel').onclick=()=>setPage(nodes.length?'graph':'plan');
  $('nodeList').onchange=e=>select(e.target.value);
  $('clearPicks').onclick=()=>pick([],'replace');
  $('justFocus').onclick=()=>pick([api.state.selectedVehicleId],'replace');
  function pick(ids,how){
    if(locked)return false;
    const list=api.ids.filter(id=>ids.includes(id)?how!=='toggle'||!api.members.includes(id):how!=='replace'&&api.members.includes(id));
    expanded=list;return setMembers(list);
  }
  const wheel=stationWheel(api,{
    nodes:()=>nodes,saved:()=>favorites,locked:()=>locked,add,
    save(ids){
      favorites=[ids,...favorites.filter(set=>ids.join()!==set.join())].slice(0,7);
      persist();
    },
    canAdd(type){return type==='wait'||api.members.length>0||(type!=='route'&&F.upstream(nodes,[current]).length>0);},
    target(type){
      if(type==='wait')return current?'接在 '+current+' 之后':'起始节点';
      const inherited=type==='route'?[]:F.upstream(nodes,[current]);
      return idsText(inherited.length?inherited:api.members)||'请先选择飞机';
    },
    confirm(ids){pick(ids,'replace');log('wheelConfirm',{ids});}
  });
  addEventListener('keydown',e=>{
    if(e.code==='KeyQ'&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.target.matches('input,select,textarea')&&!document.querySelector('dialog[open]'))wheel.open();
  });
  function add(type){
    if(!allowed()||!type||nodes.length>=32)return;
    const inherited=type!=='route'&&type!=='wait'&&current?F.upstream(nodes,[current]):[];
    if(!api.members.length&&!inherited.length&&type!=='wait'){notice='请先点选或勾选飞机';render();return;}
    const n=F.create(type,++seq,api.members,type==='route'?'':current);
    if(type==='route'){
      const v=api.state.vehicles.find(v=>v.id===api.members[0]);
      if(v.aglM>=5&&v.aglM<=500)n.aglM=Math.round(v.aglM);
      page='plan';tool='draw';
    }
    nodes.push(n);current=n.id;edits=[];redos=[];link='';
    if(inherited.length)n.inherit=true;
    place();F.sync(nodes);change('add',{type,ids:n.vehicleIds});
    if(page==='graph')$('flow'+n.id).scrollIntoView({block:'nearest',inline:'nearest'});
  }
  $('addRoute').onclick=()=>add('route');
  $('addType').onchange=e=>{const type=e.target.value;e.target.value='';add(type);};
  function switchRoute(ids){
    if(!allowed())return;
    if(ids.length!==1){notice='请先放大到单机再切换航线';render();return;}
    const prev=active();
    if(prev?.vehicleIds.includes(ids[0])){notice='正在编辑 '+title(prev)+'，机号不会添加为航点';render();return;}
    if(prev?.points?.length<2){notice='请先补足当前航线的两个航点';render();return;}
    const existing=nodes.find(n=>n.type==='route'&&n.vehicleIds.includes(ids[0]));
    pick(ids,'replace');
    if(existing)select(existing.id);
    else if(nodes.length<32)add('route');
    else{notice='最多 32 个节点';render();}
  }
  $('finishLine').onclick=()=>{tool='pick';notice='';render();};
  const cloneOption=new Option('按各机位置复制样线到全组','clone');
  $('template').add(cloneOption,1);
  $('template').onchange=e=>{const kind=e.target.value;e.target.value='';applyTemplate(kind);};
  $('joinReturn').onclick=()=>applyTemplate('join');
  function applyTemplate(kind){
    if(!allowed()||!kind)return;
    if(kind==='undo'&&beforeTemplate){
      ({nodes,seq,current,positions}=beforeTemplate);beforeTemplate=null;
    }else{
      try{
        const result=kind==='clone'?F.replicate(nodes,seq,api.state.vehicles.map(v=>({...v,online:Station.online(api.state,v)})),api.ids):
          F.compose(nodes,kind,seq,api.ids);
        beforeTemplate=structuredClone({nodes,seq,current,positions});
        ({nodes,seq}=result);current=nodes.at(-1).id;
      }catch(err){notice=err.message;render();return;}
    }
    edits=[];redos=[];link='';place(true);change('template',{template:kind});
  };
  function edit(mode,i,x,y){
    const n=active();
    if(!allowed()||tool!=='draw'||n?.type!=='route')return;
    const list=n.points.slice();
    if(mode==='remove')list.splice(i,1);
    else{
      const p=F.point(api.state.coordinateFrame,x,y,n.aglM);
      if(!p||list.length>=500&&mode==='draw'){notice=p?'已达 500 个航点':'超出 UE 地图边界';render();return;}
      if(mode==='move')list[i]=p;else list.push(p);
    }
    edits.push(n.points);if(edits.length>60)edits.shift();redos=[];n.points=list;
    change(mode,{index:i,points:list.length});
  }
  function history(from,to){
    const n=active();if(!allowed()||!from.length)return;
    to.push(n.points);n.points=from.pop();change('points',{points:n.points.length});
  }
  function depend(id){
    if(!allowed()||!active())return;
    const n=active(),old=n.dependsOn;
    n.dependsOn=old.includes(id)?old.filter(i=>i!==id):[...old,id];
    try{F.topology(nodes);}catch(e){n.dependsOn=old;notice=e.message;dirty=true;render();return;}
    change('dependency',{dependsOn:n.dependsOn});
  }
  function properties(){
    const n=active(),box=$('properties');
    $('nodeList').replaceChildren(...(nodes.length?nodes.map(n=>new Option(title(n),n.id)):[new Option('未建任务','')]));
    $('nodeList').value=current;
    box.replaceChildren();
    if(!n){
      box.append(span('① 在地图点选飞机，或用底栏勾选。'),span('② 点「＋ 航线」，在地图点至少两处。'),span('③ 直接点另一架换线，进任务图批量编排。'));return;
    }
    const row=document.createElement('div');row.className='bar';
    const inherited=F.upstream(nodes,n.dependsOn);
    const bound=span(n.type==='wait'?(inherited.length?'等 '+idsText(inherited)+' 完成':'定时等待'):(n.inherit?'继承 ':'绑定 ')+idsText(n.vehicleIds));
    bound.style.color=F.palette.neutral;row.append(bound);
    if(!locked){
      if(n.type!=='wait'){
        const bind=button('改用勾选',()=>{if(api.members.length&&allowed()){n.inherit=false;n.vehicleIds=[...api.members];change('bind',{ids:n.vehicleIds});}});
        bind.id='bind';row.append(bind);
        if(n.type!=='route'&&inherited.length&&!n.inherit)row.append(button('继承',()=>{n.inherit=true;change('inherit');}));
      }
      row.append(button('移除',()=>{
        if(!allowed())return;
        nodes=nodes.filter(v=>v!==n);
        for(const v of nodes)v.dependsOn=v.dependsOn.filter(id=>id!==n.id);
        delete positions[n.id];current=nodes.at(-1)?.id||'';tool='pick';link='';edits=[];redos=[];change('remove',{removed:n.id});
      }));
    }
    box.append(row);
    if(F.fields[n.type].length){
      const fields=document.createElement('div');fields.className='bar';
      for(const k of F.fields[n.type]){
        const [label,min,max]=F.ranges[k],el=document.createElement('input'),wrap=document.createElement('label');
        el.type='number';el.min=min;el.max=max;el.step='any';el.value=n[k];el.id=k;el.disabled=locked;
        el.onchange=()=>{
          if(!allowed()||!el.value||!el.validity.valid){
            notice=label+' 范围 '+min+'–'+max;el.value=n[k];render();return;
          }
          n[k]=Number(el.value);
          if(k==='aglM'){n.points=n.points.map(p=>({...p,aglM:n[k]}));edits=[];redos=[];}
          change('parameter',{field:k,value:n[k]});
        };
        wrap.append(label,el);fields.append(wrap);
      }
      box.append(fields);
    }
    if(n.type==='route'){
      const tools=document.createElement('div');tools.className='bar';
      tools.append(span(n.points.length+' 个航点'));
      if(page==='graph')tools.append(button(locked?'地图查看':'地图编辑',()=>setPage('plan')));
      else if(!locked){
        const undo=button('撤销',()=>history(edits,redos)),redo=button('重做',()=>history(redos,edits));
        undo.disabled=!edits.length;redo.disabled=!redos.length;tools.append(undo,redo);
      }
      box.append(tools);
    }
    if(page==='graph'&&nodes.length>1){
      const deps=document.createElement('div');deps.className='deps';deps.append('前序 ');
      for(const v of nodes.filter(v=>v!==n)){
        const b=button(v.id,()=>depend(v.id));pressed(b,n.dependsOn.includes(v.id));b.disabled=locked;b.dataset.before=v.id;deps.append(b);
      }
      box.append(deps);
    }
  }
  // Graph coordinates stay independent of map zoom and scroll.
  function place(reset=false){
    if(reset)positions={};
    const {depth}=F.topology(nodes);
    for(const n of nodes){
      if(positions[n.id])continue;
      const p={x:30+depth.get(n.id)*254,y:20};
      while(Object.values(positions).some(v=>Math.abs(v.x-p.x)<208&&Math.abs(v.y-p.y)<108))p.y+=114;
      positions[n.id]=p;
    }
  }
  // Keep the saved editor layout intact while all 5–7 concurrent rows are monitored.
  function monitorPositions(){
    if(!mission||!locked||targets().length>7)return;
    const {depth}=F.topology(nodes),cols=[[],[],[]];
    for(const n of nodes){
      if(!cols[depth.get(n.id)])return;
      cols[depth.get(n.id)].push(n.id);
    }
    const rows=Math.max(...cols.map(c=>c.length));
    if(rows<5||rows>7)return;
    const result={};
    cols.forEach((col,i)=>col.forEach((id,j)=>{
      result[id]={x:16+i*318,y:9+((rows-col.length)/2+j)*41};
    }));
    return result;
  }
  let compactGraph=false;
  function edges(){
    const compact=monitorPositions(),layout=compact||positions;
    const svg=$('edges'),size=Object.values(layout);
    if(!!compact!==compactGraph){scale=1;$('scroll').scrollTo(0,0);}
    compactGraph=!!compact;
    $('nodes').classList.toggle('compactGraph',compactGraph);
    if(compact)for(const n of nodes){
      const info=$('flow'+n.id).querySelector('span');
      if(n.vehicleIds.length>1)info.textContent=n.vehicleIds.length+' 架';
      if(n.type==='wait')info.textContent='等 '+F.upstream(nodes,n.dependsOn).length+' 架';
    }
    $('layout').hidden=compactGraph;
    const width=compact?260:190,height=compact?36:92;
    const w=Math.max(400,...size.map(p=>p.x+width+(compact?16:47))),h=Math.max(200,...size.map(p=>p.y+height+(compact?9:28)));
    $('stage').style.cssText='width:'+w+'px;height:'+h+'px;transform:scale('+scale+')';
    $('bounds').style.cssText='width:'+w*scale+'px;height:'+h*scale+'px';
    svg.replaceChildren();
    for(const n of nodes){
      const pos=layout[n.id],el=$('flow'+n.id);
      el.style.left=pos.x+'px';el.style.top=pos.y+'px';
      for(const id of n.dependsOn){
        const from=layout[id],x=from.x+width,y=from.y+height/2,u=pos.x,v=pos.y+height/2;
        const bend=Math.max(42,(u-x)*.46);
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d','M'+x+' '+y+' C'+(x+bend)+' '+y+' '+(u-bend)+' '+v+' '+u+' '+v);
        path.dataset.to=n.id;svg.append(path);
      }
    }
  }
  function build(){
    place();const root=$('nodes');root.replaceChildren();
    if(!nodes.length)root.append(span('点右侧「＋ 航线」开始绘制，或添加动作节点'));
    for(const n of nodes){
      const el=document.createElement('article');el.id='flow'+n.id;el.className='node';
      el.style.setProperty('--route',F.palette.neutral);
      const main=button('',()=>{if(!drag?.moved)select(n.id);});
      const heading=document.createElement('strong');heading.textContent=F.icons[n.type]+' '+title(n);
      const info=span(n.type==='wait'?n.waitSeconds+' 秒 · 等 '+F.upstream(nodes,n.dependsOn).length+' 架':(n.inherit?'继承 ':'')+idsText(n.vehicleIds));
      info.title=info.textContent;
      const stat=span('');stat.className='progress';main.append(heading,info,stat);
      main.onpointerdown=e=>{
        if(e.button!==0||compactGraph)return;
        main.setPointerCapture(e.pointerId);
        drag={x:e.clientX,y:e.clientY,origin:{...positions[n.id]},moved:false};
      };
      main.onpointermove=e=>{
        if(!drag||!main.hasPointerCapture(e.pointerId))return;
        const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
        if(Math.hypot(dx,dy)<5&&!drag.moved)return;
        drag.moved=true;
        positions[n.id]={x:Math.max(15,drag.origin.x+dx/scale),y:Math.max(10,drag.origin.y+dy/scale)};edges();
      };
      main.onpointerup=main.onpointercancel=()=>{if(drag?.moved)persist();setTimeout(()=>{drag=null;},0);};
      const input=button('›',()=>{
        if(!link){select(n.id);return;}
        const from=link;link='';current=n.id;edits=[];redos=[];depend(from);
      });
      const output=button('＋',()=>{link=link===n.id?'':n.id;render();});
      input.className='port in';output.className='port out';
      input.title='接入前序，已有连线则断开';output.title='连到后续节点';
      el.append(main,input,output);root.append(el);
    }
    edges();
  }
  $('layout').onclick=()=>{place(true);persist();edges();$('scroll').scrollTo(0,0);};
  $('smaller').onclick=()=>{scale=Math.max(.45,scale-.1);edges();};
  $('larger').onclick=()=>{scale=Math.min(1.6,scale+.1);edges();};
  function graphStatus(){
    $('linkHint').textContent=locked?'UE 回传 · 点节点查看详情':link?link+' → 点目标左端口，重复连线可断开':'拖动排布 · 点右侧 ＋ 再点目标左端口';
    for(const n of nodes){
      const el=$('flow'+n.id),r=mission?.nodes.find(v=>v.id===n.id);
      const state=r?.status||'pending';
      const badge=F.signal(state==='running'&&mission.status==='paused'?'paused':state);
      el.dataset.tone=badge.tone;
      const text=badge.text+
        (state==='running'?' · '+(n.type==='wait'?Math.ceil(r.waitRemaining??n.waitSeconds)+' 秒':Math.round(r.progressPct||0)+'%'):'')+(r?.reason?' · '+r.reason:'');
      el.querySelector('.progress').textContent=text;
      el.dataset.state=state;el.classList.toggle('selected',n===active());
      const out=el.querySelector('.out');pressed(out,link===n.id);
      out.disabled=el.querySelector('.in').disabled=locked||api.blocked;
    }
    for(const path of $('edges').children)path.classList.toggle('moving',mission?.status==='running'&&$('flow'+path.dataset.to).dataset.state==='running');
  }
  const targets=()=>[...new Set(nodes.flatMap(n=>n.vehicleIds))];
  async function check(session){
    await refresh();
    if(session!==api.state.sessionId)throw Error('会话已变更，请重新核对');
  }
  function request(fn){
    const session=api.state.sessionId;
    notice='正在核对 UE 回执…';
    operate(async()=>{
      try{await check(session);await fn(session);notice='';}
      catch(e){notice=e.name==='TimeoutError'?'回执超时，请核对 UE 状态':e.message;throw e;}
    });
  }
  $('publish').onclick=()=>{
    if(!allowed()||F.issue(nodes,api.ids))return;
    const reviewAfter=quick;
    const snapshot=structuredClone(nodes);
    request(async session=>{
      const missionId='capacity-'+crypto.randomUUID(),plans=new Map();
      for(const n of snapshot.filter(n=>n.type==='route')){
        const planId='capacity-'+crypto.randomUUID();plans.set(n.id,planId);
        await send('plan',{phase:'apply',planId,vehicleIds:n.vehicleIds,points:n.points,polygon:[]});
        if(plans.size%5===0)await check(session);
      }
      await check(session);
      const payload={missionId,name:'双屏巡检',nodes:snapshot.map(n=>F.encode(n,api.state.plans.find(p=>p.planId===plans.get(n.id))))};
      await send('mission',{action:'validate',...payload});
      const res=await send('mission',{action:'save',...payload});
      saved={missionId,revision:res.revision};persist();
      log('publish',{...saved,nodes:snapshot,ids:targets()});
      await check(session);
      if(!mission)throw Error('未读到已发布版本，请核实 UE');
      if(reviewAfter)verify('start');
    });
  };
  function previewRoutes(){
    const c=$('routePreview'),g=c.getContext('2d');
    g.clearRect(0,0,c.width,c.height);
    const paths=nodes.filter(n=>n.type==='route'),pts=paths.flatMap(n=>n.points);
    c.hidden=!pts.length;if(!pts.length)return;
    const xs=pts.map(p=>p.mapX),ys=pts.map(p=>p.mapY);
    const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
    const k=Math.min(242/(w||.001),170/(h||.001));
    for(const n of paths){
      const color=F.palette.neutral;g.strokeStyle=g.fillStyle=color;g.lineWidth=2.5;g.beginPath();
      g.setLineDash([[],[9,4],[4,3],[12,3,3,3]][paths.indexOf(n)%4]);
      const route=n.points.map(p=>[173+(p.mapX-x-w/2)*k,119+(p.mapY-y-h/2)*k]);
      for(const p of route)g.lineTo(...p);
      g.stroke();g.setLineDash([]);
      route.forEach(([u,v],i)=>{
        g.beginPath();g.arc(u,v,i?3:5,0,Math.PI*2);g.fill();
        if(!i&&paths.length<=7){g.font='bold 15px Consolas';g.fillText(n.id+' '+fmt(n.vehicleIds[0]),u-16,v-11);}
      });
    }
  }
  function verify(action){
    if(!mission)return;
    review={action,session:api.state.sessionId,...saved};
    const ids=targets();
    $('upperChoice').hidden=action!=='start'||!ids.length;
    previewRoutes();
    $('upper').replaceChildren(new Option(ids.length<2?'机载 · 任务机':ids.length<4?'任务监看 · '+ids.length+' 架':'任务监看 · 每组 4 路','auto'),...ids.map(id=>new Option('跟随 '+fmt(id),id)),new Option('四路同看 · 任务机优先','quad'),new Option('保持当前镜头','keep'));
    $('upper').value='auto';
    $('reviewTitle').textContent=action==='start'?'派发至本机 UE · '+targets().length+' 架':'终止本次任务？';
    $('reviewList').replaceChildren(...nodes.map(n=>{
      const p=document.createElement('p');
      p.style.borderLeft='3px solid '+F.palette.neutral;p.textContent=title(n)+'　'+(idsText(n.vehicleIds)||n.waitSeconds+' 秒')+
        (n.type==='route'?'　'+n.points.length+' 点 · '+n.speedMps+' m/s · '+n.aglM+' m':'')+
        (n.dependsOn.length?'　前序 '+n.dependsOn.join('、'):'　起始节点');return p;
    }));
    const fleet=api.state.vehicles.filter(v=>ids.includes(v.id)).map(v=>({...v,online:Station.online(api.state,v)}));
    const alerts=F.alerts(fleet,api.state.alerts||[]);
    const summary=[F.reviewSummary(nodes),...F.differences(nodes)];
    if(alerts.size)summary.push('有告警 '+idsText([...alerts.keys()]));
    $('reviewText').textContent=action==='start'?summary.join(' · '):'后续节点将被阻塞，本次进度无法恢复。';
    $('acceptFlow').textContent=action==='start'?'确认派发':'确认终止';
    log('preview',{action,ids:targets(),...saved});$('reviewFlow').showModal();
  }
  function control({action,session,missionId,revision,upper}){
    if(api.blocked||session!==api.state.sessionId)return;
    request(async()=>{
      if(mission?.missionId!==missionId||mission.revision!==revision)throw Error('任务版本已变化，请重新发布');
      const ids=targets();
      if(action==='start'){
        if(!api.state.running||overlaps(ids))throw Error('UE 已暂停或成员被其他任务占用');
        for(const id of ids){
          const v=api.state.vehicles.find(v=>v.id===id);
          if(!Station.online(api.state,v)||['executing','paused'].includes(v.taskStatus)||v.flightState==='manual')
            throw Error(fmt(id)+' 离线或忙碌，请先核对态势');
        }
        activeBank=0;adapt=upper==='auto';persist();
        if(ids.length&&upper!=='keep'){
          if(upper==='auto')await monitorBank(0);
          else if(upper==='quad')await api.setView('quad',ids[0],[...new Set([...ids,...api.ids])]);
          else await api.setView('follow',upper);
        }
      }
      await send('mission',{action,missionId,revision});
      log('confirm',{action,ids,missionId,revision});
    });
  }
  async function monitorBank(bank){
    const ids=targets();
    if(!ids.length)return;
    const start=bank*4;
    const subset=ids.slice(start,start+4);
    const order=[...new Set([...subset,...ids,...api.ids])];
    await api.setView(subset.length===1?'gimbal':'quad',subset[0],order);
    activeBank=bank;adapt=true;persist();
    log('watch',{ids:subset,bank});
  }
  $('watch').onclick=()=>operate(()=>monitorBank((activeBank+1)%Math.ceil(targets().length/4)));
  $('dispatch').onclick=()=>{
    if(mission){verify('start');return;}
    quick=true;$('publish').click();quick=false;
  };
  $('stopFlow').onclick=()=>verify('stop');
  $('toggleRun').onclick=()=>control({action:mission.status==='paused'?'resume':'pause',session:api.state.sessionId,...saved});
  $('acceptFlow').onclick=()=>{const r=review;review=null;$('reviewFlow').close();if(r)control({...r,upper:$('upper').value});};
  $('reviewFlow').onclose=()=>{if(review)log('cancel',{action:review.action});review=null;};
  function update(group){
    reset();
    mission=saved?api.state.missions?.find(m=>m.missionId===saved.missionId&&m.revision===saved.revision):null;
    const status=mission?[mission.status,...mission.nodes.map(n=>n.status)].join():'';
    if(status!==lastStatus&&mission){
      log('mission',{...saved,status:mission.status,nodes:mission.nodes,ids:targets()});
      lastStatus=status;
    }
    if(locked!==live()){
      locked=live();dirty=true;link='';
      if(locked)tool='pan';
    }
    const graph=page==='graph',livePage=page==='live';
    $('board').hidden=!graph;$('editor').hidden=livePage;$('liveTools').hidden=!livePage;
    for(const b of all('[data-page]'))pressed(b,page===b.dataset.page);
    for(const b of all('[data-tool]')){
      b.hidden=b.dataset.tool==='draw'&&(livePage||active()?.type!=='route'||locked);
      pressed(b,tool===b.dataset.tool);
    }
    const alerts=F.alerts(group,api.state.alerts||[]);
    const preview=wheel.update(group,alerts);
    const targetIds=targets(),n=active(),candidate=preview||api.members;
    const bulk=locked&&targetIds.length>7;
    $('groups').hidden=bulk;
    $('finishLine').hidden=tool!=='draw';
    $('picker').hidden=locked;
    for(const b of all('[data-tool=box],[data-tool=pick]'))b.hidden=locked;
    if(locked&&tool!=='pan')tool='pan';
    $('taskWheel').hidden=$('template').hidden=$('joinReturn').hidden=locked;
    $('drafts').hidden=locked;
    $('drafts').disabled=api.blocked;
    const readyForJoin=nodes.length>0&&nodes.every(v=>v.type==='route'&&v.points.length>=2&&!v.dependsOn.length)&&nodes.length<=30;
    $('joinReturn').disabled=!allowed()||!readyForJoin;
    $('joinReturn').title=readyForJoin?'等待所有航线完成，再等 3 秒，所有成员共同返航':'需要 1–30 条各有两个以上航点的独立航线';
    $('taskWheel').disabled=!allowed()||nodes.length>=32;
    $('template').disabled=api.blocked||!nodes.length;
    cloneOption.disabled=nodes.length!==1||active()?.type!=='route';
    if(beforeTemplate&&$('template').options.length===5)$('template').add(new Option('撤回模板','undo'));
    if(!beforeTemplate&&$('template').options.length>5)$('template').remove(5);
    $('chosen').textContent=candidate.length<=2?(idsText(candidate)||'未选'):'已选 '+candidate.length+' 架';
    $('chosen').title=idsText(candidate);
    const diff=n&&n.type!=='wait'&&candidate.length&&[...candidate].sort().join()!==[...n.vehicleIds].sort().join();
    $('bindingNote').hidden=locked||!diff;
    $('bindingNote').textContent=diff?'勾选未应用 · '+n.id+' 仍使用 '+idsText(n.vehicleIds):'';
    $('context').textContent='上屏 '+fmt(api.state.selectedVehicleId)+'　'+(locked?'任务 '+targetIds.length+' 架':('勾选 '+candidate.length+' 架'+(n?'　'+title(n):'')));
    $('checked').hidden=locked;
    $('watch').hidden=!locked||!targetIds.length;
    $('watch').disabled=api.blocked;
    $('watch').textContent=targetIds.length>4?'换组 '+(activeBank+1)+'/'+Math.ceil(targetIds.length/4):'任务监看';
    if($('liveTools').querySelector('.ops'))$('liveTools').querySelector('.ops').hidden=locked;
    $('report').hidden=locked;
    $('members').parentElement.hidden=locked;
    $('selection').hidden=locked;
    $('addRoute').hidden=$('addType').hidden=locked;
    $('justFocus').disabled=!api.ids.includes(api.state.selectedVehicleId)||api.blocked;
    $('justFocus').textContent='只选 '+fmt(api.state.selectedVehicleId);
    $('switchPage').textContent=graph?'回地图':'任务图 →';
    if(dirty){
      properties();build();dirty=false;
    }
    for(const b of all('#properties button,#properties input')){
      if(!api.blocked&&b.dataset.frozen){b.disabled=false;delete b.dataset.frozen;}
      if(api.blocked&&!b.disabled){b.disabled=true;b.dataset.frozen='1';}
    }
    if($('bind'))$('bind').disabled=!allowed()||!api.members.length;
    for(const id of ['addType','addRoute'])$(id).disabled=!allowed()||nodes.length>=32;
    for(const id of ['clearPicks','chooseGroup','picker','acceptFlow','nodeList'])$(id).disabled=api.blocked;
    if(graph)graphStatus();
    const issue=F.issue(nodes,api.ids);
    const done=mission?.nodes.filter(n=>n.status==='completed').length||0;
    $('missionStatus').dataset.tone=mission?F.signal(mission.status).tone:'';
    const summary=mission?(F.stage(nodes,mission)||labels[mission.status])+' · '+done+'/'+nodes.length+' 节点':nodes.length+' 个节点 · 草稿';
    const fail=mission?.nodes.find(n=>n.status==='failed');
    const phase=!nodes.length?'未建任务':!mission?'草稿':mission.status==='draft'?'已发布 · 未执行':labels[mission.status]||'未知';
    const routeCount=nodes.filter(item=>item.type==='route').length;
    const phaseText='任务图 · '+phase+(nodes.length?' '+(locked?done+'/':'')+nodes.length+' 节点':'');
    $('editor').classList.toggle('empty',!nodes.length);
    $('stageLabel').textContent=phaseText;
    $('stageLabel').dataset.tone=mission?F.signal(mission.status).tone:'';
    $('planTitle').textContent=phase;
    $('planCount').textContent=routeCount+' 条航线 · '+nodes.length+' 节点'+(!mission&&targetIds.length?' · '+targetIds.length+' 架':'');
    $('missionStatus').textContent=!nodes.length?'新建任务 →':mission?'任务图　'+summary+' ↗':'打开草稿 · '+routeCount+' 条航线 ↗';
    const missing=F.differences(nodes);
    const join=nodes.at(-1)?.type==='returnHome'&&nodes.at(-2)?.type==='wait'&&nodes.at(-1).dependsOn.includes(nodes.at(-2).id);
    const guidance=graph&&join?F.reviewSummary(nodes):graph&&readyForJoin?'可直接汇合返航，或用任务轮盘加节点':summary+' · 核对后再确认执行';
    $('note').textContent=api.offline?'UE 未连接 · 上次回传':notice||storeError||(nodes.length?issue:'选中飞机后点「＋ 航线」')||(!locked&&missing[0])||
      (fail?fail.id+' '+(fail.reason||'执行失败'):mission?summary:guidance);
    $('note').className=notice||(issue&&nodes.length)||fail||(!locked&&missing.length)?'amber':'good';
    $('publish').hidden=$('dispatch').hidden=locked;
    $('publish').disabled=!allowed()||!!issue||!!mission;
    $('dispatch').disabled=api.blocked||!!issue||!api.state.running;
    $('dispatch').textContent=mission&&mission.status!=='draft'?'再次派发':mission?'派发':'核对派发';
    $('toggleRun').hidden=$('stopFlow').hidden=!locked;
    $('runHint').hidden=locked||!nodes.length||!!(mission&&mission.status!=='draft');
    $('runHint').textContent=mission?'确认派发后可在这里暂停整图':'尚未派发 · 执行时可在这里暂停整图';
    $('toggleRun').disabled=$('stopFlow').disabled=api.blocked;
    $('toggleRun').textContent=mission?.status==='paused'?'继续整图':'暂停整图';
    $('toggleRun').dataset.resume=String(mission?.status==='paused');
    const taskNodes=nodes.map(n=>{
      const status=mission?.nodes.find(v=>v.id===n.id)?.status;
      return {...n,status:status==='running'&&mission.status==='paused'?'paused':status};
    });
    const routes=taskNodes.filter(n=>n.type==='route');
    $('fitRoutes').hidden=!routes.length;
    const teams={};
    for(const n of [...routes,...taskNodes.filter(n=>n.type!=='route')]){
      for(const id of n.vehicleIds)if(!teams[id]||n.status==='running')teams[id]=n.id;
    }
    const sig=JSON.stringify(nodes.map(n=>[n.id,n.vehicleIds]));
    if(previousGroups!==sig){
      const chips=nodes.filter(n=>n.vehicleIds.length).map(n=>{
        const b=button(n.id+' · '+n.vehicleIds.length,()=>{
          select(n.id);pick(n.vehicleIds,'replace');
        });
        b.title=title(n)+' '+idsText(n.vehicleIds);b.style.color=F.palette.neutral;b.dataset.team=n.id;
        return b;
      });
      $('groups').replaceChildren(...chips);previousGroups=sig;
    }
    const watch=$('fleetProgress');
    watch.hidden=!locked;
    if(locked){
      const urgent=[...alerts.keys()].sort((a,b)=>alerts.get(a).severity.localeCompare(alerts.get(b).severity));
      const visible=[...new Set([...urgent,...targetIds])];
      if(watch.dataset.members!==visible.join()){
        watch.dataset.members=visible.join();
        watch.replaceChildren(...visible.map(id=>button('',()=>api.look(id))));
      }
      for(const [i,el] of [...watch.children].entries()){
        const id=visible[i],v=group.find(v=>v.id===id);
        const task=mission.nodes.find(t=>t.status==='running'&&t.vehicleIds.includes(id));
        const a=alerts.get(id);
        el.dataset.tone=a?F.alarm(a).tone:task?'yellow':'';pressed(el,id===api.state.selectedVehicleId);
        el.textContent=fmt(id)+'　'+(a?F.alarm(a).text:task?F.names[task.type]+' '+Math.round(v.progressPct)+'%':targetIds.includes(id)?'悬停':'');
        el.disabled=api.blocked;
      }
    }
    const subset=targetIds.slice(activeBank*4,activeBank*4+4);
    const split=locked&&adapt&&!api.offline&&api.state.nativeLayout==='quad'&&!api.state.nativeFocusVehicleId&&
      [2,3].includes(subset.length)&&subset.every((id,i)=>id===api.state.channels[i]&&group.find(v=>v.id===id)?.online&&!group.find(v=>v.id===id)?.videoFrozen)?subset:[];
    if(split.length&&new URLSearchParams(location.search).has('desk'))$('mode').textContent=split.length+' 路任务';
    else if(api.state.nativeFocusVehicleId&&api.state.nativeLayout==='quad')$('mode').textContent='四路聚焦';
    for(const b of $('groups').children){
      const n=taskNodes.find(n=>n.id===b.dataset.team),r=mission?.nodes.find(v=>v.id===n.id);
      const issues=n.vehicleIds.map(id=>alerts.get(id)).filter(Boolean).sort((a,b)=>a.severity.localeCompare(b.severity));
      const warnings=issues.length;
      b.dataset.tone=warnings?F.alarm(issues[0]).tone:F.signal(n.status).tone;
      const suffix=r?.status==='running'?Math.round(r.progressPct||0)+'%':r?.status==='completed'?'✓':'';
      const text=n.id+' · '+n.vehicleIds.length+(suffix?'  '+suffix:'')+(warnings?'  !'+warnings:'');
      if(b.textContent!==text)b.textContent=text;
      pressed(b,b.dataset.team===current);
    }
    $('mapHint').textContent=bulk?'分组监看 · 组内平均进度 · 点击展开':({draw:current+' · 空白加点，点机换线',pan:locked?'点机号看上屏 · 滚轮缩放':'单击看上屏 · 双击选附近 · 滚轮缩放',box:'拖框选机 · Shift 追加',pick:'点击选机 · Shift 多选 · 双击选附近'})[tool];
    return {routes,teams,alerts,preview,tool,page,locked,bulk,split,videoState:mission?.status==='paused'?'PAUSED':'LIVE',active:locked?'':current,expanded,
      quiet:locked||page==='plan'||api.ids.length>7,switchRoute,far:()=>level==='group',
      moving:mission?.nodes.filter(v=>v.status==='running').flatMap(n=>n.vehicleIds)||[],
      density:$('density').value,pick,edit,expand(ids){expanded=expanded.join()===ids.join()?[]:ids;render();},
      onLevel(next){
        if(level!==next){level=next;$('level').textContent=levels[level];log('level',{action:level});}
      }};
  }
  return {update,overlaps,live,targets,setPage,get page(){return page;}};
}
