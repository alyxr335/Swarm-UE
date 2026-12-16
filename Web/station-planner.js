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
  const active=()=>nodes.find(n=>n.id===current);
  const running=m=>['running','paused'].includes(m?.status);
  const live=()=>running(mission);
  const overlaps=ids=>api.state?.missions?.some(m=>running(m)&&m.nodes.some(n=>n.vehicleIds.some(id=>ids.includes(id))));
  const allowed=()=>!api.blocked&&!locked;
  const key=()=>'station.flow.v1.'+api.ids.join('.');
  function persist(){
    try{
      localStorage.setItem(key(),JSON.stringify({nodes,positions,current,seq,saved,favorites,session:api.state.sessionId}));
      storeError='';
    }catch{storeError='草稿仅保存在内存';}
  }
  function reset(){
    const token=api.state.sessionId+key();
    if(cache===token)return;
    cache=token;expanded=[];link='';notice='';lastStatus='';previousGroups='';edits=[];redos=[];mission=null;
    dirty=true;tool=page==='live'?'pan':'pick';drag=null;scale=1;
    try{
      const d=JSON.parse(localStorage.getItem(key()));
      if(!d||!Array.isArray(d.nodes)||d.nodes.length>32||!Number.isSafeInteger(d.seq)||
        d.nodes.some(n=>!/^N[1-9]\d*$/.test(n.id)||!Object.hasOwn(F.fields,n.type)||!Array.isArray(n.vehicleIds)||
          !Array.isArray(n.dependsOn)||n.vehicleIds.some(id=>!api.ids.includes(id))||
          (n.type==='route'&&(!Array.isArray(n.points)||n.points.some(p=>!Number.isFinite(p?.mapX)||!Number.isFinite(p.mapY))))))throw Error();
      F.topology(d.nodes);
      nodes=d.nodes;seq=d.seq;positions=d.positions||{};current=d.current;favorites=d.favorites||[];
      saved=d.session===api.state.sessionId?d.saved:null;
    }catch{nodes=[];positions={};seq=0;current='';saved=null;favorites=[];}
  }
  function change(action,fields={}){
    saved=null;mission=null;lastStatus='';notice='';dirty=true;
    log('edit',{action,node:current,...fields});persist();render();
  }
  function select(id){
    current=id;link='';notice='';edits=[];redos=[];dirty=true;
    if(page==='plan')tool=active()?.type==='route'&&!locked?'draw':'pick';
    log('selectNode',{node:id});persist();render();
  }
  function setPage(next){
    page=next;link='';tool=page==='live'?'pan':'pick';dirty=true;expanded=[];
    if(page==='plan'&&active()?.type==='route'&&!locked)tool='draw';
    log('page',{action:page});render();
  }
  for(const b of all('[data-page]'))b.onclick=()=>{if(api.state)setPage(b.dataset.page);};
  for(const b of all('[data-tool]'))b.onclick=()=>{tool=b.dataset.tool;log('mapTool',{action:tool});render();};
  $('density').onchange=()=>{expanded=[];log('density',{action:$('density').value});render();};
  $('switchPage').onclick=()=>setPage(page==='graph'?'plan':'graph');
  $('missionStatus').onclick=()=>setPage('graph');
  $('nodeList').onchange=e=>select(e.target.value);
  $('clearPicks').onclick=()=>pick([],'replace');
  $('justFocus').onclick=()=>pick([api.state.selectedVehicleId],'replace');
  function pick(ids,how){
    const list=api.ids.filter(id=>ids.includes(id)?how!=='toggle'||!api.members.includes(id):how!=='replace'&&api.members.includes(id));
    expanded=list;setMembers(list);
  }
  function wheel(menu='root'){
    const group=api.ids.map(id=>api.state.vehicles.find(v=>v.id===id));
    const alerts=F.alerts(group.map(v=>({...v,online:Station.online(api.state,v)})),api.state.alerts||[]);
    const entries=menu==='root'?[['按机号','vehicle'],['按状态','state'],['按任务','tasks'],['收藏组','saved'],['全选',api.ids],['反选',api.ids.filter(id=>!api.members.includes(id))]]:
      menu==='vehicle'?api.ids.map(id=>[fmt(id),[id]]):
      menu==='state'?[['在线',group.filter(v=>Station.online(api.state,v)).map(v=>v.id)],['告警',[...alerts.keys()]],
        ['悬停',group.filter(v=>v.flightState==='hover').map(v=>v.id)],['执行中',group.filter(v=>v.taskStatus==='executing').map(v=>v.id)],
        ['暂停',group.filter(v=>v.taskStatus==='paused').map(v=>v.id)]]:
      menu==='saved'?favorites.map((ids,i)=>['组 '+(i+1),ids]):
      nodes.filter(n=>n.vehicleIds.length).map(n=>[title(n),n.vehicleIds]);
    const ring=$('wheel');ring.replaceChildren();ring.classList.toggle('long',entries.length>8);
    const centre=button(menu==='root'?'清空':'返回',()=>{if(menu==='root')pick([],'replace');wheel();});
    centre.className='centre';ring.append(centre);
    entries.forEach(([label,value],i)=>{
      const list=Array.isArray(value),angle=i*2*Math.PI/entries.length;
      const b=button(label,()=>{
        if(!list){wheel(value);return;}
        pick(value,menu==='vehicle'?'toggle':'replace');wheel(menu);
      });
      if(list){
        b.title=idsText(value)||'无匹配成员';
        pressed(b,!!value.length&&value.every(id=>api.members.includes(id)));
        if(menu!=='vehicle')b.textContent+=' · '+value.length;
      }
      b.style.left=50+Math.sin(angle)*37+'%';b.style.top=50-Math.cos(angle)*39+'%';ring.append(b);
    });
    $('pickHint').textContent=(!entries.length?'暂无分组。':'')+'已选 '+(idsText(api.members)||'无');
    $('saveSet').disabled=!api.members.length;
  }
  $('saveSet').onclick=()=>{
    favorites=[[...api.members],...favorites.filter(ids=>ids.join()!==api.members.join())].slice(0,7);
    persist();wheel('saved');
  };
  $('picker').onclick=$('chooseGroup').onclick=()=>{wheel();$('pickDialog').showModal();};
  function add(type){
    if(!allowed()||!type||nodes.length>=32)return;
    if(!api.members.length&&type!=='wait'){notice='请先点选或勾选飞机';render();return;}
    const n=F.create(type,++seq,api.members,type==='route'?'':current);
    if(type==='route'){
      const v=api.state.vehicles.find(v=>v.id===api.members[0]);
      if(v.aglM>=5&&v.aglM<=500)n.aglM=Math.round(v.aglM);
      page='plan';tool='draw';
    }
    nodes.push(n);current=n.id;edits=[];redos=[];link='';
    place();change('add',{type,ids:n.vehicleIds});
  }
  $('addRoute').onclick=()=>add('route');
  $('addType').onchange=e=>{const type=e.target.value;e.target.value='';add(type);};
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
      box.append(span('① 在地图点选飞机，或用底栏勾选。'),span('② 点「＋ 航线」，在地图点至少两处。'),span('③ 换一架再建航线，进任务图连线。'));return;
    }
    const row=document.createElement('div');row.className='bar';
    const bound=span(n.type==='wait'?'等待所有前序完成':'已绑定 '+idsText(n.vehicleIds));
    bound.style.color=F.color(n.id);row.append(bound);
    if(!locked){
      if(n.type!=='wait'){
        const bind=button('绑定勾选',()=>{if(api.members.length&&allowed()){n.vehicleIds=[...api.members];change('bind',{ids:n.vehicleIds});}});
        bind.id='bind';row.append(bind);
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
  function edges(){
    const svg=$('edges'),size=Object.values(positions);
    const w=Math.max(400,...size.map(p=>p.x+237)),h=Math.max(200,...size.map(p=>p.y+120));
    $('stage').style.cssText='width:'+w+'px;height:'+h+'px;transform:scale('+scale+')';
    $('bounds').style.cssText='width:'+w*scale+'px;height:'+h*scale+'px';
    svg.replaceChildren();
    for(const n of nodes){
      const pos=positions[n.id],el=$('flow'+n.id);
      el.style.left=pos.x+'px';el.style.top=pos.y+'px';
      for(const id of n.dependsOn){
        const from=positions[id],x=from.x+190,y=from.y+46,u=pos.x,v=pos.y+46;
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
      el.style.setProperty('--route',F.color(n.id));
      const main=button('',()=>{if(!drag?.moved)select(n.id);});
      const heading=document.createElement('strong');heading.textContent=title(n);
      const info=span(n.type==='wait'?n.waitSeconds+' 秒':idsText(n.vehicleIds));
      info.title=info.textContent;
      const stat=span('');stat.className='progress';main.append(heading,info,stat);
      main.onpointerdown=e=>{
        if(e.button!==0)return;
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
      const text=(state==='running'&&mission.status==='paused'?'已暂停':labels[state])+
        (state==='running'?' · '+Math.round(r.progressPct||0)+'%':'')+(r?.reason?' · '+r.reason:'');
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
    const snapshot=structuredClone(nodes);
    request(async session=>{
      const missionId='station-'+crypto.randomUUID(),plans=new Map();
      for(const n of snapshot.filter(n=>n.type==='route')){
        const planId='lab-'+crypto.randomUUID();plans.set(n.id,planId);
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
    });
  };
  function verify(action){
    if(!mission)return;
    review={action,session:api.state.sessionId,...saved};
    const ids=targets();
    $('upperChoice').hidden=action!=='start'||!ids.length;
    $('upper').replaceChildren(...ids.map(id=>new Option('跟随 '+fmt(id),id)),new Option('四路同看 · 任务机优先','quad'),new Option('保持当前镜头','keep'));
    if(ids.includes(api.state.selectedVehicleId))$('upper').value=api.state.selectedVehicleId;
    $('reviewTitle').textContent=action==='start'?'派发至本机 UE · '+targets().length+' 架':'终止本次任务？';
    $('reviewList').replaceChildren(...nodes.map(n=>{
      const p=document.createElement('p');
      p.textContent=title(n)+'　'+(idsText(n.vehicleIds)||n.waitSeconds+' 秒')+
        (n.type==='route'?'　'+n.points.length+' 点 · '+n.speedMps+' m/s · '+n.aglM+' m':'')+
        (n.dependsOn.length?'　前序 '+n.dependsOn.join('、'):'　起始节点');return p;
    }));
    $('reviewText').textContent=action==='start'?'按发布时的成员执行。并行分支同时开始，同一航线内多机会共用航点。可在上屏切换机位。':'后续节点将被阻塞，本次进度无法恢复。';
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
        if(ids.length&&upper!=='keep'){
          if(upper==='quad')await api.setView('quad',ids[0],[...new Set([...ids,...api.ids])]);
          else await api.setView('follow',upper);
        }
      }
      await send('mission',{action,missionId,revision});
      log('confirm',{action,ids,missionId,revision});
    });
  }
  $('dispatch').onclick=()=>verify('start');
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
    $('chosen').textContent='已选 '+api.members.length;
    $('justFocus').disabled=!api.ids.includes(api.state.selectedVehicleId)||api.blocked;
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
    const summary=mission?labels[mission.status]+' · '+done+'/'+nodes.length+' 完成':nodes.length+' 个节点 · 草稿';
    const fail=mission?.nodes.find(n=>n.status==='failed');
    $('missionStatus').hidden=!nodes.length;
    $('missionStatus').textContent='任务图　'+summary+' ↗';
    $('note').textContent=api.offline?'UE 未连接 · 上次回传':notice||storeError||issue||
      (fail?fail.id+' '+(fail.reason||'执行失败'):summary+(mission?'':' · 发布后可派发'));
    $('note').className=notice||issue||fail?'amber':'good';
    $('publish').hidden=$('dispatch').hidden=locked;
    $('publish').disabled=!allowed()||!!issue||!!mission;
    $('dispatch').disabled=api.blocked||!mission||!!issue||!api.state.running;
    $('dispatch').textContent=mission&&mission.status!=='draft'?'再次派发':'派发';
    $('toggleRun').hidden=$('stopFlow').hidden=!locked;
    $('toggleRun').disabled=$('stopFlow').disabled=api.blocked;
    $('toggleRun').textContent=mission?.status==='paused'?'继续':'暂停';
    const taskNodes=nodes.map(n=>({...n,status:mission?.nodes.find(v=>v.id===n.id)?.status}));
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
        b.title=title(n)+' '+idsText(n.vehicleIds);b.style.color=F.color(n.id);b.dataset.team=n.id;
        return b;
      });
      $('groups').replaceChildren(...chips);previousGroups=sig;
    }
    const alerts=F.alerts(group,api.state.alerts||[]);
    for(const b of $('groups').children){
      const n=taskNodes.find(n=>n.id===b.dataset.team),r=mission?.nodes.find(v=>v.id===n.id);
      const warnings=n.vehicleIds.filter(id=>alerts.has(id)).length;
      const suffix=r?.status==='running'?Math.round(r.progressPct||0)+'%':r?.status==='completed'?'✓':'';
      const text=n.id+' · '+n.vehicleIds.length+(suffix?'  '+suffix:'')+(warnings?'  !'+warnings:'');
      if(b.textContent!==text)b.textContent=text;
      pressed(b,b.dataset.team===current);
    }
    $('mapHint').textContent=({draw:current+' · 点击加点 / 拖点调整 / 右键删点',pan:'白圈 上屏 · ✓ 勾选 · 滚轮缩放',box:'拖框选机 · Shift 追加',pick:'点击选机 · Shift 多选 · 双击选附近'})[tool];
    return {routes,teams,alerts,tool,active:current,expanded,
      density:$('density').value,pick,edit,expand(ids){expanded=expanded.join()===ids.join()?[]:ids;render();},
      onLevel(next){
        if(level!==next){level=next;$('level').textContent=levels[level];log('level',{action:level});}
      }};
  }
  return {update,overlaps};
}
