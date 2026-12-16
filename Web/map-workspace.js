/* Map workspace for the local inspection simulator. The local selection,
   the UE observation scope and the members in an applied plan are independent. */
(function(root){
'use strict';
const $=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s));
const labels={idle:'待命',executing:'执行中',running:'执行中',completed:'已完成',paused:'暂停',stopped:'停止',failed:'失败',hover:'悬停',returnHome:'返回中',route:'航线飞行',manual:'接管中',pending:'待执行',waiting:'等待'};
const status=v=>labels[v.taskStatus]||labels[v.flightState]||v.taskStatus||'未知';
const kinds={multirotor:'多旋翼',fixedwing:'固定翼',rover:'巡检车',station:'气象站',relay:'中继站',camera:'固定相机',buoy:'传感器'};
const str=(n,d=0)=>Number.isFinite(n)?n.toFixed(d):'—';
const constrain=(v,l,h)=>Math.max(l,Math.min(h,v));
function load(k,fallback){try{return JSON.parse(localStorage.getItem('swarmcc-map-'+k))??fallback}catch{return fallback}}
function save(k,v){try{localStorage.setItem('swarmcc-map-'+k,JSON.stringify(v));return true}catch{return false}}
function create(api){
 const {state:S,core:C,editor,hierarchy,planner,renderMap,selectObservation,selectVehicle,selected,scopeIds,serverNow,isConnected,receipt,toast,command,openPanel,centerMap,updateAlerts,appliedPlan,svgEl,elem,pad,time}=api;
 const map=$('#map'),main=$('#lowerScreen'),pane=$('.map-pane'),inspector=$('#inspector'),dlg=$('#mapDialog'),body=$('#mapDialogBody');
 const num=v=>String(v).padStart(2,'0'),rows=()=>S.data?.vehicles||[],byId=id=>rows().find(v=>v.id===id),current=()=>[...S.picked];
 let events=new Map(),listMode='matrix',pickMode='single',listStamp='',detailId=null,alertStamp='',dialogMode='',rosterStamp='',lastTrail='',locked=false,navKey='',dragStart=null;
 const history=new Map(),logs=[],places=load('places',[]),teams=load('teams',[]),notes=load('alertNotes',{}),hideMenu=()=>$('#contextMenu').hidden=true;
 const btn=(label,fn,cls='')=>{const b=elem('button',cls,label);b.type='button';b.addEventListener('click',fn);return b};
 const text=(id,s)=>{const n=$(id);if(n&&n.textContent!==s)n.textContent=s};
 const kind=v=>!isConnected()?'lost':C.telemetryStatus(v,serverNow()).kind;
 const tag=v=>kind(v)!=='live'?kind(v):events.has(v.id)?'affected':'normal';
 const severity=v=>['lost','stale'].includes(tag(v))?'danger':tag(v)==='affected'?(events.get(v.id)||[]).some(a=>['P0','P1'].includes(a.severity))?'danger':'warning':'normal';
 const name=v=>v.name||'UAV '+pad(v.id),hint=v=>kind(v)==='live'?events.has(v.id)?'预警 '+events.get(v.id).length+' 条':'在线':kind(v)==='stale'?'陈旧 · 最后位置':'失联 · 最后位置';
 function setOptions(node,values,base){
   const sig=JSON.stringify(values);if(node.dataset.list===sig)return;
   const last=node.value;node.dataset.list=sig;node.replaceChildren(new Option(base,''));
   for(const [v,t]of values)node.add(new Option(t,v));
   if(values.some(([v])=>v===last))node.value=last;
 }
 function ingest(d){
   events=new Map();
   for(const a of C.sortedAlerts(d.alerts||[])){if(!events.has(a.vehicleId))events.set(a.vehicleId,[]);events.get(a.vehicleId).push(a)}
   for(const v of d.vehicles){
     if(!Number.isFinite(v.mapX)||!Number.isFinite(v.mapY)||kind(v)!=='live')continue;
     if(!history.has(v.id))history.set(v.id,[]);
     const h=history.get(v.id),last=h.at(-1);
     if(!last||v.telemetryAt-last.at>3500||v.taskStatus!==last.task||Math.hypot(v.mapX-last.x,v.mapY-last.y)>.08){
       h.origin??={x:v.mapX,y:v.mapY};h.push({at:v.telemetryAt,x:v.mapX,y:v.mapY,alt:v.aglM,bat:v.batteryPct,task:v.taskStatus});if(h.length>240)h.shift()
     }
   }
   setOptions($('#groupFilter'),[...new Set(d.vehicles.map(v=>v.groupId))].map(g=>[g,g+' 任务群']),'全部任务群');
   setOptions($('#phaseFilter'),[...new Set(d.vehicles.map(status))].map(g=>[g,g]),'全部阶段');
   for(const id of S.picked)if(!byId(id))S.picked.delete(id);
   if(!locked&&d.selectedVehicleId!==navKey){detailId=navKey=d.selectedVehicleId;listStamp=''}
   if(!S.picked.size&&$('#onlyPicked').checked)$('#onlyPicked').checked=false;
 }
 function visible(skipPick=false){
   const term=$('#searchNode').value.toLowerCase().trim(),group=$('#groupFilter').value,filter=$('#statusFilter').value,phase=$('#phaseFilter').value;
   return rows().filter(v=>Number.isFinite(v.mapX)&&Number.isFinite(v.mapY)
     &&(skipPick||!$('#onlyPicked').checked||S.picked.has(v.id))
     &&(!group||group===v.groupId)&&(!phase||phase===status(v))
     &&(!term||(name(v)+' '+pad(v.id)+' '+v.squadId).toLowerCase().includes(term))
     &&(!filter||(filter==='live'?kind(v)==='live':filter==='affected'?events.has(v.id):tag(v)===filter)))
 }
 function choose(ids,op='replace'){
   const valid=ids.filter(id=>byId(id));
   const next=op==='replace'?new Set():new Set(S.picked),remove=op==='toggle'&&valid.every(id=>next.has(id));
   for(const id of valid)remove?next.delete(id):next.add(id);
   S.picked=next;if(!next.size)$('#onlyPicked').checked=false;
   if(!locked&&valid.length&&!remove)detailId=valid[0];
   planner.scopeChanged('picked');listStamp='';refresh();renderMap()
 }
 function record(label,id='',payload={}){
   const members=payload.vehicleIds||[payload.vehicleId].filter(Boolean);
   logs.unshift({time:time(serverNow()),label,id,detail:members.length?'成员 '+members.join('、'):payload.action||payload.mode||''});
   if(logs.length>150)logs.pop();if(listMode==='log')listStamp=''
 }
 function clearFilters(){for(const id of ['searchNode','groupFilter','statusFilter','phaseFilter'])$('#'+id).value='';$('#onlyPicked').checked=false;listStamp=''}
 function locate(v,select=true){
   if(!v)return;
   if(!visible().includes(v))clearFilters();
   locked=false;detailId=v.id;
   if(select){choose([v.id]);selectVehicle(v.id)}
   centerMap(v.mapX,v.mapY,Math.max(4,S.zoom));receipt(name(v)+' · '+hint(v)+' · '+v.squadId)
 }
 function pickNode(v,e){
   if(e.ctrlKey||e.metaKey||e.shiftKey||pickMode==='multi')choose([v.id],'toggle');
   else if(S.picked.size===1&&S.picked.has(v.id)){choose([]);return}
   else locate(v);
   if(dialogMode==='matrix')renderLarge()
 }
 function cell(v){
   const b=btn(pad(v.id),e=>pickNode(v,e),'node-cell '+severity(v));b.dataset.member=v.id;
   b.setAttribute('aria-pressed',String(S.picked.has(v.id)));b.title=[name(v),v.squadId,hint(v),status(v)].join(' · ');
   b.setAttribute('aria-label',b.title);return b;
 }
 function groupBy(list,get){
   const out=new Map();for(const v of list){const k=get(v);if(!out.has(k))out.set(k,[]);out.get(k).push(v)}return out
 }
 function groupRow(g,members,large=false){
   const section=elem('section','node-block'),head=elem('div','node-head'),ids=members.map(v=>v.id);
   const affected=members.filter(v=>tag(v)!=='normal').length;
   const select=btn(g+' 组 · '+members.length+' 架',()=>{choose(ids,'toggle');if(large)renderLarge()},'link-button');
   const active=members.filter(v=>v.taskStatus==='executing').length;
   head.append(select,elem('span',affected?'warning-text':'quiet-value',(active?active+' 执行 · ':'')+(affected?affected+' 异常':'全部正常')));section.append(head);
   const grid=elem('div','node-grid');grid.append(...members.map(cell));section.append(grid);return section
 }
 function facts(host,v,compact=false){
   if(!v){host.replaceChildren();return}
   const head=elem('div','node-head');head.append(elem('strong','',name(v)+' · '+v.squadId),elem('span',severity(v)+'-text',hint(v)));
   const list=elem('dl','readings'),live=kind(v)==='live';
   for(const [k,t]of [['类型',kinds[v.type]||v.type||'未知'],['阶段',status(v)],['电量',live?str(v.batteryPct)+'%':'—'],['对地高度',live?str(v.aglM,1)+' m':'—'],['纬度',str(v.lat,5)],['经度',str(v.lon,5)],['来源','UE 仿真'],['最后更新',time(v.telemetryAt)]]){
     const wrap=elem('div');wrap.append(elem('dt','',k),elem('dd','',t));list.append(wrap)
   }
   const actions=elem('div','button-row');
   actions.append(btn('定位',()=>{if(dlg.open)dlg.close();locate(v)}),btn('查看历史',()=>showHistory(v)));
   if(!compact)actions.append(btn(locked?'解锁详情':'锁定详情',()=>{locked=!locked;if(!locked)detailId=selected()?.id;listStamp='';refresh()}));
   host.replaceChildren(head,list,actions)
 }
 function showHistory(v){
   const host=modal(name(v)+' · 本次会话采样','history'),table=elem('table','history-table'),thead=elem('tr');
   for(const title of ['采样时间','对地高度','电量','阶段'])thead.append(elem('th','',title));table.append(thead);
   for(const item of [...(history.get(v.id)||[])].reverse()){
     const row=elem('tr');for(const t of [time(item.at),str(item.alt,1)+' m',str(item.bat)+'%',labels[item.task]||item.task])row.append(elem('td','',t));table.append(row)
   }
   host.append(elem('p','note','本页最近 240 个有效样本。失联时保留最后记录。'),table)
 }
 function levelFacts(list){
   const focus=byId(detailId)||selected(),unit=S.mapLevel||'group';
   const v=list.find(m=>m.id===focus?.id)||list[0];const bar=$('#levelFacts');
   bar.hidden=!v;if(!v)return;
   const scope=list.filter(m=>unit==='fleet'||(unit==='group'?v.groupId===m.groupId:unit==='squad'?v.squadId===m.squadId:m.id===v.id));
   const live=scope.filter(m=>kind(m)==='live'),normal=scope.filter(m=>tag(m)==='normal').length;
   const counts=[normal,live.length-normal,scope.length-live.length];
   const subject=unit==='fleet'?(list.length===rows().length?'全编队':'筛选范围'):unit==='group'?v.groupId+' 任务群':unit==='squad'?v.squadId+' 分队':name(v);
   const batteries=live.map(m=>m.batteryPct).filter(Number.isFinite);
   const charge=batteries.length?(unit==='vehicle'?'电量 ':'最低电量 ')+Math.round(Math.min(...batteries))+'%':'电量 —';
   const phase=new Set(live.map(status));
   const issue=scope.length-normal;
   const desc=unit==='vehicle'?[v.squadId,status(v),charge,live.length?'对地 '+str(v.aglM,1)+' m':'末次 '+time(v.telemetryAt)]:[
     phase.size>1?'多个阶段':live.length?status(live[0]):'状态未知',charge,issue?'异常 '+issue+' 架':'全部正常'
   ];
   text('#levelSubject',subject+(list.length!==rows().length&&unit!=='fleet'?' · 筛选内':''));
   text('#levelHealth',unit==='vehicle'?hint(v):live.length+' / '+scope.length+' 架在线');
   text('#levelDetail',desc.join('　'));
   bar.querySelectorAll('i').forEach((el,i)=>el.style.width=100*counts[i]/scope.length+'%');
 }
 function refresh(){
   const list=visible(),ids=current(),abnormal=ids.filter(id=>byId(id)&&tag(byId(id))!=='normal').length;
   text('#pickSummary',ids.length?'已选 '+ids.length+' 架':'选择对象');
   text('#pickInfo','已选 '+ids.length+' 架 · 异常 '+abnormal+' 架　显示 '+list.length+' / '+rows().length);
   text('#surfaceHeight',$('#terrainReadout').textContent.replace('中心地面海拔','海拔'));
   for(const id of ['syncPicked','routePicked','clearPicked'])$('#'+id).disabled=!ids.length||(id==='syncPicked'&&!isConnected());
   $('#pickFiltered').disabled=!list.length;
   $('#planScope option[value=picked]').textContent='地图所选 · '+ids.length+' 架';
   const stamp=JSON.stringify([ids,detailId,listMode,list.map(v=>[v.id,tag(v),v.taskStatus,events.get(v.id)?.length]),logs[0]?.id,logs.length]);
   if(dialogMode==='matrix'&&dlg.open&&rosterStamp!==stamp){rosterStamp=stamp;renderLarge()}
   if(S.panel!=='fleet')return;
   levelFacts(list);
   if(stamp!==listStamp){
     listStamp=stamp;const host=$('#roster'),expanded=new Set(all('#roster details[open]').map(n=>n.dataset.group));host.replaceChildren();
     if(listMode==='log'){
       if(!logs.length)host.append(elem('p','note','暂无本页操作记录'));
       for(const l of logs){const row=elem('details','event-record');row.append(elem('summary','',l.time+' · '+l.label),elem('p','note',l.id+' '+l.detail));host.append(row)}
     }else{
       if(!list.length)host.append(btn('无匹配成员 · 清除筛选',()=>{clearFilters();renderMap();refresh()}));
       for(const [g,vs]of groupBy(list,v=>v.groupId)){
         if(listMode==='matrix'){host.append(groupRow(g,vs));continue}
         const group=elem('details','node-tree');group.dataset.group=g;group.open=expanded.has(g)||vs.some(v=>v.id===detailId);
         group.append(elem('summary','',g+' 任务群 · '+vs.length+' 架 · '+vs.filter(v=>tag(v)!=='normal').length+' 异常'));
         for(const [sq,ms]of groupBy(vs,v=>v.squadId)){
           const button=btn(sq+' 分队 · '+ms.length+' 架　'+(ms.every(v=>status(v)===status(ms[0]))?status(ms[0]):'多种阶段'),()=>{choose(ms.map(v=>v.id));selectObservation(ms.map(v=>v.id));hierarchy.drill({_members:ms,_level:'squad',_center:centroid(ms)})},'link-button');
           const grid=elem('div','node-grid');grid.append(...ms.map(cell));group.append(button,grid)
         }
         host.append(group)
       }
     }
     renderTeams()
   }
   const v=byId(detailId)||selected(),focus=$('#focusFacts');
   if(v){const sig=JSON.stringify([v.id,v.telemetryAt,locked,hint(v)]);if(focus.dataset.sig!==sig&&!focus.contains(document.activeElement)){facts(focus,v);focus.dataset.sig=sig}}
 }
 const centroid=vs=>({x:vs.reduce((s,v)=>s+v.mapX,0)/vs.length,y:vs.reduce((s,v)=>s+v.mapY,0)/vs.length});
 function renderTeams(){
   const host=$('#teamEditor'),section=elem('section','local-teams');
   section.append(elem('strong','','本机收藏编组'),btn('保存当前选择',()=>editTeam(null),'link-button'));
   for(const group of teams){const el=elem('div','node-head');el.append(btn(group.name+' · '+group.ids.length+' 架',()=>choose(group.ids)),btn('编辑',()=>editTeam(group),'link-button'));section.append(el)}
   host.replaceChildren(section)
 }
 function editTeam(team){
   const wrap=modal('收藏编组 · 本机','team'),input=elem('input');input.value=team?.name||'';input.maxLength=28;input.placeholder='编组名称';input.setAttribute('aria-label','编组名称');
   const before=team?.ids||[],after=new Set(team?.ids||current()),preview=elem('p','note');
   function show(){preview.textContent='原 '+before.length+' 架 → '+after.size+' 架　新增 '+[...after].filter(id=>!before.includes(id)).length+' · 移除 '+before.filter(id=>!after.has(id)).length}
   const grid=elem('div','node-grid');for(const v of rows()){const b=btn(pad(v.id),()=>{after.has(v.id)?after.delete(v.id):after.add(v.id);b.setAttribute('aria-pressed',String(after.has(v.id)));show()},'node-cell');b.setAttribute('aria-pressed',String(after.has(v.id)));grid.append(b)}
   show();wrap.append(input,elem('p','note','仅保存本机常用选择，不调整 UE 任务归属。'),preview,grid);
   const saveTeam=()=>{save('teams',teams);record('本机编组变更 · '+input.value+' · '+preview.textContent);dlg.close();renderTeams()};
   wrap.append(btn('保存编组',()=>{const n=input.value.trim();if(!n||!after.size||teams.some(t=>t!==team&&t.name===n)){preview.textContent='请用不重复的名称并至少选择一架';return}const v={name:n,ids:[...after]};if(team)Object.assign(team,v);else teams.push(v);saveTeam()},'primary'));
   if(team)wrap.append(btn('移除这项收藏',()=>{teams.splice(teams.indexOf(team),1);saveTeam()}))
 }
 function modal(title,mode){
   if(dialogMode!==mode)centerDialog();if(!dlg.open)dlg.showModal();dialogMode=mode;dlg.dataset.mode=mode;text('#mapDialogTitle',title);body.replaceChildren();return body
 }
 $('#closeMapDialog').onclick=()=>dlg.close();
 dlg.addEventListener('close',()=>{dialogMode='';rosterStamp='';body.replaceChildren()});
 function renderLarge(){
   const vs=visible(),host=modal('节点矩阵 · '+vs.length+' / '+rows().length,'matrix'),info=elem('div','matrix-pop');
   const grid=elem('div','large-grid');for(const [g,ms]of groupBy(vs,v=>v.groupId))grid.append(groupRow(g,ms,true));
   host.append(elem('p','note','选择一个编号查看详情。按住 Ctrl 或 Shift 可连续多选。'),grid,info);
   const v=byId(detailId)||selected();facts(info,v,true);
   const active=[...grid.querySelectorAll('[data-member]')].find(el=>el.dataset.member===String(v?.id));
   if(active){active.classList.add('detail-target');const pos=active.getBoundingClientRect(),bounds=grid.getBoundingClientRect();info.style.setProperty('--arrow',constrain(pos.left-bounds.left+pos.width/2,16,bounds.width-16)+'px');active.closest('.node-block').after(info)}
 }
 $('#wideMatrix').onclick=()=>renderLarge();
 function renderDial(path=[]){
   const vs=visible().filter(v=>(!path[0]||v.groupId===path[0])&&(!path[1]||v.squadId===path[1])),entries=[...groupBy(vs,v=>path.length===0?v.groupId:path.length===1?v.squadId:v.id)];
   const host=modal('分级选取 · '+['任务群','分队','单机'][path.length],'dial');
   const ring=elem('div','dial-ring'),link=elem('div','dial-middle');link.append(elem('b','',path.at(-1)||'全部'),elem('small','','已选 '+S.picked.size+' 架'));
   link.append(btn(path.length?'返回上一级':'完成',()=>path.length?renderDial(path.slice(0,-1)):dlg.close()));ring.append(link);
   const n=entries.length;
   entries.forEach(([k,ms],i)=>{
     const ang=i*2*Math.PI/n-Math.PI/2,part=elem('div','dial-part');
     part.style.left=(50+36*Math.cos(ang))+'%';part.style.top=(50+36*Math.sin(ang))+'%';
     const b=btn(path.length===2?pad(k):k+' ›',()=>{if(path.length<2)renderDial([...path,k]);else{choose([k],'toggle');renderDial(path)}});
     b.classList.toggle('chosen',ms.every(v=>S.picked.has(v.id)));part.append(b);
     if(path.length<2)part.append(btn(ms.length+' 架',()=>{choose(ms.map(v=>v.id),'toggle');renderDial(path)},'dial-count'));
     ring.append(part)
   });
   host.append(ring,elem('p','note',path.length===2?'点编号选取或取消。':'点名称进入下一级，点数量切换整组。'),btn('完成选择 · '+S.picked.size+' 架',()=>dlg.close(),'primary full'))
 }
 $('#pickerDial').onclick=()=>renderDial();
 function mode(kind){
   const id=kind==='route'||kind==='area'?kind:S.panel==='layers'?'levels':S.panel==='camera'?'camera':'select';
   for(const b of all('[data-tool]'))b.setAttribute('aria-pressed',String(b.dataset.tool===id));
 }
 function setFold(fold){
   if(fold&&S.draw!=='none')editor.mode('none');
   if(fold)api.disarmManual?.('收起侧栏');
   main.classList.toggle('is-folded',fold);inspector.inert=fold;
   $('#foldInspector').setAttribute('aria-expanded',String(!fold));$('#foldInspector').textContent=fold?'‹':'›';
   requestAnimationFrame(renderMap)
 }
 function panelOpened(panel){
   setFold(false);main.dataset.activePanel=panel;mode(S.draw);listStamp='';refresh();
   if(panel==='planning'){editor.render();planner.update()}
   if(panel==='alerts')alerts()
 }
 function tool(t){
   hideMenu();
   if(t==='levels')openPanel('layers');
   if(t==='select'){openPanel('fleet');setPickMode('single')}
   if(t==='locate'){
     if(S.draw!=='none')editor.mode('none');
     const picked=rows().filter(v=>S.picked.has(v.id));
     if(picked.length>1){
       const mx=picked.map(v=>v.mapX),my=picked.map(v=>v.mapY),w=Math.max(...mx)-Math.min(...mx),h=Math.max(...my)-Math.min(...my);
       centerMap((Math.max(...mx)+Math.min(...mx))/2,(Math.max(...my)+Math.min(...my))/2,constrain(Math.min(1180/(w||1),720/(h||1)),.75,7))
     }else locate(picked[0]||selected(),false);
   }
   if(t==='camera'){openPanel('camera');if(isConnected()&&selected())$('#viewModes [data-view=gimbal]').click()}
   if(['area','route'].includes(t)){
     openPanel('planning');
     if(!S.points.length&&!S.polygon.length&&S.picked.size)$('#planScope').value='picked';
     editor.mode(t);$('#panel-planning').parentNode.scrollTop=0;
     map.focus({preventScroll:true});
   }
 }
 all('[data-tool]').forEach(b=>b.onclick=()=>tool(b.dataset.tool));
 $('#backMap').onclick=()=>{if(!hierarchy.back())hierarchy.go('fleet')};
 $('#pickSummary').onclick=()=>openPanel('fleet');$('#openRoster').onclick=()=>openPanel('fleet');
 $('#layerOptions').onclick=()=>tool('levels');$('#foldInspector').onclick=()=>setFold(!main.classList.contains('is-folded'));
 $('#pickFiltered').onclick=()=>choose(visible(true).map(v=>v.id));$('#clearPicked').onclick=()=>choose([]);
 $('#syncPicked').onclick=()=>selectObservation(current());
 $('#routePicked').onclick=()=>{$('#planScope').value='picked';planner.scopeChanged('picked');tool('route')};
 function setPickMode(type){pickMode=type;all('[data-pick]').forEach(n=>n.classList.toggle('active',n.dataset.pick===type));map.classList.toggle('box-mode',type==='box')}
 all('[data-pick]').forEach(b=>b.onclick=()=>setPickMode(b.dataset.pick));
 all('[data-list]').forEach(b=>b.onclick=()=>{listMode=b.dataset.list;all('[data-list]').forEach(el=>el.classList.toggle('active',b===el));refresh()});
 for(const id of ['searchNode','groupFilter','statusFilter','phaseFilter','onlyPicked','showPaths','showAreas','showTrails','showStart','showPlaces']){
   $('#'+id).addEventListener(id==='searchNode'?'input':'change',()=>{listStamp='';lastTrail='';renderMap();refresh()})
 }
 const divider=$('#divider');
 function width(value,persist=false){
   const v=constrain(value,336,Math.min(650,window.innerWidth*.53));
   main.style.setProperty('--side',v+'px');divider.setAttribute('aria-valuenow',Math.round(v));
   if(persist)save('width',v)
 }
 if(load('width',0))width(load('width',400));
 divider.addEventListener('pointerdown',e=>{if(e.button!==0)return;divider.setPointerCapture(e.pointerId);dragStart={x:e.clientX,w:inspector.clientWidth}});
 divider.addEventListener('pointermove',e=>{if(dragStart)width(dragStart.w+dragStart.x-e.clientX)});
 divider.addEventListener('lostpointercapture',()=>{if(dragStart)width(inspector.clientWidth,true);dragStart=null;renderMap()});
 divider.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();width(inspector.clientWidth+(e.key==='ArrowLeft'?16:-16),true)}});
 function restoreWidth(){main.style.removeProperty('--side');save('width',0);setFold(false)}
 divider.ondblclick=restoreWidth;
 $('#resetWorkspace').onclick=()=>{restoreWidth();clearFilters();hierarchy.go('group');$('#wheelMode').value='auto';save('wheel','auto');renderMap();refresh()};
 $('#wheelMode').value=load('wheel','auto');$('#wheelMode').onchange=e=>save('wheel',e.target.value);
 let sizeFrame=0;new ResizeObserver(()=>{cancelAnimationFrame(sizeFrame);sizeFrame=requestAnimationFrame(renderMap)}).observe(map);
 const selectionBox=$('#selectionBox');
 let start=null,rectangle=false,holdTimer=null,pair=null,lastTap=null,nearbyRadius=load('radius',52),longMs=load('hold',430);
 const mapCoords=e=>C.mapPoint(e,map,S.pan,S.zoom);
 const inside=p=>p.mapX>=0&&p.mapX<=1600&&p.mapY>=0&&p.mapY<=1067;
 function boxAt(x,y){
   if(!start)return;
   const r=pane.getBoundingClientRect();rectangle=true;selectionBox.hidden=false;
   Object.assign(selectionBox.style,{left:Math.min(x,start.x)-r.left+'px',top:Math.min(y,start.y)-r.top+'px',width:Math.abs(x-start.x)+'px',height:Math.abs(y-start.y)+'px'})
 }
 function cancel(){clearTimeout(holdTimer);start=null;pair=null;rectangle=false;selectionBox.hidden=true}
 function down(e,count){
   hideMenu();clearTimeout(holdTimer);
   if(count>1){
     if(start&&count===2&&e.pointerType==='touch'){
       pair={x:(e.clientX+start.x)/2,y:(e.clientY+start.y)/2,t:performance.now(),moved:false,points:new Map([[start.id,[start.x,start.y]],[e.pointerId,[e.clientX,e.clientY]]])}
     }else pair=null;
     start=null;rectangle=false;selectionBox.hidden=true;return
   }
   if(S.draw!=='none'){start={id:e.pointerId,x:e.clientX,y:e.clientY,drawing:true};return}
   start={id:e.pointerId,x:e.clientX,y:e.clientY,p:mapCoords(e),add:e.shiftKey||e.ctrlKey||e.metaKey};
   if(pickMode==='box'||e.shiftKey||e.ctrlKey||e.metaKey)boxAt(e.clientX,e.clientY);
   else holdTimer=setTimeout(()=>{if(start&&!start.moved)boxAt(start.x,start.y)},longMs)
 }
 function move(e){
   if(pair){const a=pair.points.get(e.pointerId);if(a&&Math.hypot(e.clientX-a[0],e.clientY-a[1])>7)pair.moved=true;return false}
   if(!start)return false;
   if(Math.hypot(start.x-e.clientX,start.y-e.clientY)>5){start.moved=true;clearTimeout(holdTimer)}
   if(rectangle){boxAt(e.clientX,e.clientY);return true}
   return false
 }
 function near(e){
   const p=e.origin||mapCoords(e),m=map.getScreenCTM(),factor=Math.hypot(m.a,m.b)*(e.scale||S.zoom);
   const ids=visible().filter(v=>Math.hypot(v.mapX-p.mapX,v.mapY-p.mapY)*factor<=nearbyRadius).map(v=>v.id);
   if(ids.length){choose(ids);openPanel('fleet');setPickMode('multi')}
   else receipt('附近没有匹配的节点');
 }
 function up(e,tap,count){
   clearTimeout(holdTimer);
   if(pair){
     if(!count){if(!pair.moved&&performance.now()-pair.t<320)menu({clientX:pair.x,clientY:pair.y});pair=null}
     return true
   }
   const a=start;start=null;selectionBox.hidden=true;
   if(!a||a.drawing)return false;
   if(rectangle){
     rectangle=false;
     if(a.moved){
       const p=mapCoords(e),ids=visible().filter(v=>(v.mapX-a.p.mapX)*(v.mapX-p.mapX)<=0&&(v.mapY-a.p.mapY)*(v.mapY-p.mapY)<=0).map(v=>v.id);
       choose(ids,a.add?'add':'replace');openPanel('fleet');receipt('框选 '+ids.length+' 架 · 当前共选 '+S.picked.size+' 架');return true;
     }
   }
   if(!tap)return false;
   const now=performance.now();
   if(lastTap&&now-lastTap.at<340&&Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<10&&!a.add){
     const prev=lastTap;lastTap=null;hierarchy.stop();near({origin:prev.origin,scale:prev.scale});return true
   }
   lastTap={at:now,x:e.clientX,y:e.clientY,origin:a.p,scale:S.zoom};return false
 }
 function menu(e){
   const p=mapCoords(e);if(!inside(p))return;
   const m=$('#contextMenu'),r=pane.getBoundingClientRect();
   m.replaceChildren();
   function item(t,fn){m.append(btn(t,()=>{hideMenu();fn()}))}
   item('选择附近成员',()=>near(e));item('以此为中心',()=>centerMap(p.mapX,p.mapY,S.zoom));
   item('标记地点',()=>{const h=modal('标记地图地点','place'),inp=elem('input');inp.maxLength=24;inp.value='巡检点 '+(places.length+1);inp.setAttribute('aria-label','地点名称');
     h.append(inp,btn('添加地点',()=>{if(!inp.value.trim())return;places.push({...p,name:inp.value.trim()});save('places',places);$('#showPlaces').checked=true;dlg.close();lastTrail='';renderMap();managePlaces()},'primary'));inp.select()});
   if(S.draw!=='none'){item('完成绘制',()=>editor.finish());item('撤销上一步',()=>editor.undo())}
   else {item('画航线',()=>tool('route'));item('画区域',()=>tool('area'))}
   m.hidden=false;m.style.left=constrain(e.clientX-r.left+8,4,r.width-m.offsetWidth-4)+'px';m.style.top=constrain(e.clientY-r.top+8,4,r.height-m.offsetHeight-4)+'px'
 }
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('#contextMenu'))hideMenu()},true);
 function managePlaces(){
   const host=$('#placeList');host.replaceChildren();
   if(!places.length)host.append(elem('p','note','在地图上右键或双指轻点，选择“标记地点”。'));
   for(const p of places){const row=elem('div','node-head');row.append(btn(p.name,()=>centerMap(p.mapX,p.mapY,3)),btn('删除',()=>{places.splice(places.indexOf(p),1);save('places',places);lastTrail='';managePlaces();renderMap()}));host.append(row)}
 }
 $('#managePlaces').onclick=()=>{managePlaces();$('#placeList').hidden=!$('#placeList').hidden};
 function layers(level,vs){
   const ids=new Set(vs.map(v=>v.id)),p=appliedPlan();
   const members=S.planPhase==='draft'||S.planDirty?planner.payload().vehicleIds:p?.vehicleIds;
   S.planVisible=!members?.length||members.some(id=>ids.has(id));
   const stamp=[S.data?.sequence,level,[...ids].join(),current().join(),S.zoom.toFixed(2)].join('|');if(stamp===lastTrail)return;lastTrail=stamp;
   const host=$('#trailsLayer');host.replaceChildren();const k=1/(Math.hypot(map.getScreenCTM()?.a||1,0)*S.zoom);
   if($('#showTrails').checked&&['vehicle','squad'].includes(level)){
     for(const v of vs){
       if(level==='squad'&&v.id!==S.data.selectedVehicleId&&!S.picked.has(v.id))continue;
       const track=history.get(v.id)||[];if(track.length<2)continue;
       const d=track.map((a,i)=>(!i||a.at-track[i-1].at>5500?'M':'L')+a.x.toFixed(2)+' '+a.y.toFixed(2)).join(' ');
       host.append(svgEl('path',{d,fill:'none',stroke:'#b2def3','stroke-width':v.id===S.data.selectedVehicleId?2.4:1.2,'stroke-opacity':.85,'vector-effect':'non-scaling-stroke'}))
     }
   }
   const ref=$('#referenceLayer');ref.replaceChildren();
   if($('#showPlaces').checked)for(const place of places){
     const el=svgEl('g',{transform:'translate('+place.mapX+' '+place.mapY+') scale('+k+')'});
     const l=svgEl('text',{x:9,y:4,fill:'#ffe3a0','font-size':12,stroke:'#192e3b','stroke-width':3,'paint-order':'stroke'});l.textContent=place.name;
     el.append(svgEl('path',{d:'M0 -6L6 0 0 6-6 0Z',stroke:'#ffe4a6',fill:'#533d27'}),l);ref.append(el)
   }
   if($('#showStart').checked)for(const v of vs){
     const h=history.get(v.id);if(!h?.length)continue;
     if(v.id!==S.data.selectedVehicleId&&!S.picked.has(v.id))continue;
     const a=h.origin||h[0];ref.append(svgEl('rect',{x:a.x-4*k,y:a.y-4*k,width:8*k,height:8*k,fill:'#204353',stroke:'#c7efff','stroke-width':1.5*k}))
   }
 }
 const alertDesk=SwarmAlertDesk.create({state:S,core:C,isConnected,command,locate,serverNow,time,elem,pad,receipt});
 function alerts(){alertDesk.render()}
 function resetSession(){
   locked=false;detailId=null;navKey=null;listStamp=lastTrail=rosterStamp='';history.clear();logs.length=0;events.clear();S.picked.clear();
   if(dlg.open)dlg.close();cancel();hideMenu();clearFilters()
 }
 let shortcuts=load('shortcuts',true);
 const titleBar=$('#mapDialog .modal-title');let floating=null;
 titleBar.onpointerdown=e=>{
   if(e.button!==0||e.target.closest('button'))return;
   const rect=dlg.getBoundingClientRect();
   floating={id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top};
   titleBar.setPointerCapture(e.pointerId)
 };
 titleBar.onpointermove=e=>{
   if(e.pointerId!==floating?.id)return;
   Object.assign(dlg.style,{inset:'auto',margin:'0',left:constrain(e.clientX-floating.x,0,innerWidth-dlg.offsetWidth)+'px',top:constrain(e.clientY-floating.y,0,innerHeight-dlg.offsetHeight)+'px'})
 };
 titleBar.onlostpointercapture=()=>floating=null;
 function centerDialog(){dlg.removeAttribute('style')}
 titleBar.ondblclick=centerDialog;dlg.addEventListener('close',centerDialog);window.addEventListener('resize',centerDialog);
 $('#mapHelp').onclick=()=>{
   const h=modal('地图操作与偏好','help'),dl=elem('dl','hotkeys');
   for(const [a,b] of [['1 – 6','点选、层级、定位、航线、区域、云台'],['滚轮 / 双指捏合','以指针或双指中点缩放'],['拖动 / 双指滑动','平移地图。触控板可在图层中切换模式'],['+ / −  ·  方向键','缩放、平移。按 0 查看全图，退格返回上一层'],['单击 / 双击','点编号选取，再点取消。双击选择附近成员'],['Shift / Ctrl + 拖动','框选并追加。也可长按后拖动'],['右键 / 双指轻点','选择附近成员、标记地点或进入绘制'],['航线 / 区域','点空白处加点，拖动顶点改形，点边中间插点'],['Ctrl + Z / Y','撤销 / 重做。Delete 删点，Enter 完成绘制'],['Esc','离开绘制状态，保留草稿。取消草稿请用规划栏'],['拖动边界或标题','调整侧栏宽度或移动浮窗，双击还原']]){
     dl.append(elem('dt','',a),elem('dd','',b))
   }
   const shortcut=elem('label','preference'),toggle=elem('input');toggle.type='checkbox';toggle.checked=shortcuts;
   toggle.onchange=()=>{shortcuts=toggle.checked;save('shortcuts',shortcuts)};
   shortcut.append(toggle,'启用地图单键快捷方式');h.append(shortcut,dl);
   function preference(label,value,min,max,step,cb){
     const wrap=elem('label','preference'),input=elem('input'),out=elem('output','',value);
     Object.assign(input,{type:'range',min,max,step,value});input.oninput=()=>{out.textContent=input.value;cb(+input.value)};
     wrap.append(label,input,out);h.append(wrap)
   }
   preference('长按触发时长 (ms)',longMs,250,900,10,v=>{longMs=v;save('hold',v)});
   preference('附近选择半径 (px)',nearbyRadius,16,140,2,v=>{nearbyRadius=v;save('radius',v)});
 };
 document.addEventListener('keydown',e=>{
   if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||document.querySelector('dialog[open]')||e.target.closest?.('input,textarea,select,[contenteditable=true],#divider,[role=slider]'))return;
   if(e.key==='Escape'){hideMenu();return}
   if(!shortcuts)return;
   if(e.key==='?')$('#mapHelp').click();
   else if(/^[1-6]$/.test(e.key)&&!e.repeat)tool(all('[data-tool]')[Number(e.key)-1].dataset.tool);
   else if(['+','=','-','0','Backspace'].includes(e.key))$('#'+(e.key==='0'?'fitMap':e.key==='Backspace'?'backMap':e.key==='-'?'zoomOut':'zoomIn')).click();
   else if(e.key.startsWith('Arrow')&&(e.target===document.body||e.target===map)){
      hierarchy.stop();const m=map.getScreenCTM(),delta=(e.shiftKey?144:50)/(m?.a||1);
      S.pan.x+=(e.key==='ArrowLeft'?1:e.key==='ArrowRight'?-1:0)*delta;
      S.pan.y+=(e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0)*delta;renderMap();
   }else return;
   e.preventDefault()
 });
 return {ingest,refresh,visible,choose,record,alerts,mode,panelOpened,down,move,up,cancel,menu,layers,resetSession,multi:()=>pickMode==='multi'};
}
root.SwarmWorkspace={create};
})(window);
