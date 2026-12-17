/* Offline-capable research editor with an optional local ScenarioStudio UE preview. */
(() => {
'use strict';
const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
const M=window.SceneModel, tasks=['桥梁巡检','区域测绘','滨水航拍','限时抵达'];
const names={building:'建筑',tree:'树木',obstacle:'灯杆',drone:'展示机'};
const glyph={building:'building-2',tree:'trees',obstacle:'cone',drone:'waypoints'};
const stable=s=>JSON.stringify(s), clone=o=>structuredClone(o);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico=(id,cl='')=>'<svg class="i '+cl+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(glyphs[id]||glyphs.box)+'</svg>';
const act=(id,icon,label,cls='')=>'<button data-action="'+id+'" class="'+cls+'">'+(icon?ico(icon):'')+label+'</button>';
const set=(id,value)=>$(id).textContent=value;
const forAction=(id)=>$('[data-action="'+id+'"]');
const storeKey='swarmcc.studio.v1.';
const history=[],future=[],expanded=new Set();
let scene=M.create(), saved='',tab='env',selected='',view,editStart=null,timer,playing=false,ue,rehearsal;
const work=new Map(),changedTasks=new Set();
const dlg=$('#dialog');
function notice(text,ms=2700){
  clearTimeout(timer);set('#notice',text);$('#notice').className='show';
  timer=setTimeout(()=>$('#notice').className='',ms);
}
function openDialog(title,body){
  dlg.innerHTML='<div class="bar"><h2>'+title+'</h2>'+act('close','x','','plain icon')+'</div>'+body;
  dlg.querySelector('[data-action=close]').setAttribute('aria-label','关闭');
  if(!dlg.open)dlg.showModal();
}
function close(){dlg.close()}
function buttons(label,id){
  return '<div class="actions">'+act('close','','取消')+act(id,'',label,'primary')+'</div>';
}
function confirmDialog(title,body,doit,label='确定'){
  openDialog(title,'<p>'+body+'</p>'+buttons(label,'accept'));
  forAction('accept').onclick=()=>{close();doit()};
}
function push(state){
  history.push(state);if(history.length>50)history.shift();future.length=0;
  changedTasks.add(scene.task);
}
function mutate(fn){
  const old=clone(scene);
  try { fn(); M.validate(scene); if(stable(old)!==stable(scene))push(old); refresh(); }
  catch(e){scene=old;refresh();notice(e.message)}
}
function loadScene(next,saveMark='',keepCamera=false){
  rehearsal?.resetTime();
  const oldTask=scene.task;
  if(oldTask!==next.task)work.set(oldTask,{scene:clone(scene),saved});
  work.delete(next.task);
  scene=next;saved=saveMark;selected='';tab='env';expanded.clear();history.length=0;future.length=0;
  play(false);refresh();$('#properties').scrollTop=0;if(!keepCamera)camera('default',true);
}
function updateStatus(){
  const dirty=stable(scene)!==saved;
  $('#dirty').hidden=!dirty;
  $('#compare').hidden=!history.length||playing;
  $('#name').textContent=scene.name;
  $('#name').title=scene.name+' · 点击重命名';
  set('#status',dirty?(saved?'有未保存的修改':'本地草稿'):'已保存到此浏览器');
  if(!dirty)changedTasks.delete(scene.task);
  set('#metrics',scene.params.buildingCount+' 栋建筑　'+scene.params.treeCount+' 棵树　'+scene.params.count+' 架展示机');
  set('#total',scene.objects.length+3+' 项');
  $('#seed').value=scene.seed;
  forAction('undo').disabled=!history.length;forAction('redo').disabled=!future.length;
  meteo(scene.params);
  ue?.update();
}
function meteo(p){
  const w=p.weather;
  set('#wind',M.windAt(p,playing?view.elapsed:rehearsal?.time()||0).toFixed(1)+' m/s　'+p.direction+'°');
  $('#weather').innerHTML=ico(w==='rain'?'cloud-rain':w==='overcast'?'cloudy':p.night?'moon':'sun');
  set('#weatherName',(w==='clear'?'晴':w==='rain'?'雨':'阴')+' · '+(p.night?'夜间':['日间','暮色','强反光'][p.light]));
  updateEffects(p);
}
const conditions=[
  ['waves','涨水','+120 cm',{waterLevelCm:120}],
  ['cloud-fog','浓雾','120 m',{visibilityM:120}],
  ['wind','阵风','+6 m/s',{gust:6}],
  ['cloud-rain','降雨','30 mm/h',{weather:'rain',rainRate:30}]
];
function updateEffects(p){
  const e=M.effects(p,playing?view.elapsed:rehearsal?.time()||0);
  const values={
    clearance:e.clearance.toFixed(2)+' m',
    contrast:(100*e.contrast).toFixed(1)+'%',
    wet:Math.round(e.surfaceWetness)+'%',
    shadow:p.night?'夜间无日影':e.shadowLength.toFixed(1)+' m · '+e.shadowBearing+'°',
    flow:e.currentCms===0?'静水':(e.currentCms>0?'向北 ':'向南 ')+(Math.abs(e.currentCms)/100).toFixed(2)+' m/s',
    wind:e.wind.toFixed(1)+' m/s',
    rain:e.rain+' mm/h'
  };
  all('[data-effect]').forEach(el=>{el.textContent=values[el.dataset.effect]});
  all('[data-condition]').forEach(el=>{
    const changes=conditions[+el.dataset.condition][3];
    el.setAttribute('aria-pressed',Object.entries(changes).every(([k,v])=>(p[k]??e[k])===v));
  });
}
function readout(label,key){
  return '<div class="readout"><span>'+label+'</span><b data-effect="'+key+'"></b></div>';
}
function renderLibrary(){
  $('#scenes').innerHTML=tasks.map((label,i)=>'<button data-task="'+i+'" class="scene '+(scene.task===i?'on':'')+'"><img src="presets/task-'+i+'.jpg" alt=""><span><strong>'+label+'</strong><small>'+['桥梁与设施','区域环境采样','城市与水岸','多机进度观察'][i]+'</small></span></button>').join('');
}
function renderTree(){
  const scroll=$('#tree').scrollTop;
  const row=(key,icon,title,n=0,isGroup=false)=>'<button class="plain '+(key===selected?'on ':'')+(expanded.has(key)?'open':'')+'" data-'+(isGroup?'group':'select')+'="'+key+'">'+ico(icon)+title+'<span class="count">'+(n||'')+'</span>'+(isGroup?ico('chevron-right','caret'):'')+'</button>';
  let html=row('bridge','landmark','跨河大桥')+row('water','waves','河道与水面')+row('road','route','两岸道路');
  for(const k of ['building','tree','obstacle','drone']){
    const list=scene.objects.filter(o=>o.kind===k);
    html+=row(k,glyph[k],['城市建筑','植被','可见障碍物','仿真无人机'][['building','tree','obstacle','drone'].indexOf(k)],String(list.length),true);
    if(expanded.has(k))html+='<div class="members">'+(list.map(o=>row(o.id,'box',names[k]+' '+o.id)).join('')||'<div class="note">当前数量为 0</div>')+'</div>';
  }
  $('#tree').innerHTML=html;$('#tree').scrollTop=scroll;
}
function slider(k,label,unit='',opts,disabled=false){
  const v=opts?opts[0]:scene.params[k]??M.environment(scene.params)[k];
  const [min,max]=opts?opts.slice(1,3):M.spec[k]||M.environmentSpec[k],step=opts?.[3]||1;
  const at=' data-key="'+k+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'"'+(disabled?' disabled':'');
  return '<div class="range"><div class="propHead"><label for="r-'+k+'">'+label+'</label><div class="pair"><input type="number" aria-label="'+label+'数值"'+at+'><small>'+unit+'</small></div></div><input type="range" id="r-'+k+'" style="--v:'+((v-min)/(max-min)*100)+'%"'+at+'></div>';
}
function choice(k,label,labels){
  const vals=M.spec[k];
  return '<label class="propHead">'+label+'<select data-key="'+k+'">'+labels.map((s,i)=>'<option value="'+vals[i]+'" '+(vals[i]===scene.params[k]?'selected':'')+'>'+s+'</option>').join('')+'</select></label>';
}
function modes(k,vals,labels){
  return '<div class="modes">'+vals.map((v,i)=>'<button class="'+(scene.params[k]===v?'on':'')+'" data-set="'+k+'" data-value="'+v+'">'+labels[i]+'</button>').join('')+'</div>';
}
function section(icon,title,body,id=''){
  return '<section class="group" id="'+id+'"><h3>'+ico(icon)+title+'</h3>'+body+'</section>';
}
const note=t=>'<p class="note">'+t+'</p>';
function drawProperties(keep=false){
  const p=scene.params, object=scene.objects.find(o=>o.id===selected);
  if(!object&&tab==='object')tab='space';
  const box=$('#properties'), pos=box.scrollTop;
  $('#level').innerHTML='<div class="propHead" style="margin-bottom:8px"><label>环境复杂度</label><small>预设</small></div><div class="levels">'+['简单','中等','复杂'].map((s,i)=>'<button data-level="'+(i+1)+'" class="'+(scene.level===i+1?'on':'')+'"><svg viewBox="0 0 18 14">'+[0,1,2].map(j=>'<rect x="'+(j*6+1)+'" y="'+(9-j*4)+'" rx="1" width="3.5" height="'+(5+j*4)+'" fill="currentColor" opacity="'+(j<=i?1:.25)+'"/>').join('')+'</svg>'+s+'</button>').join('')+'</div>';
  const tabs=[['env','sun','环境'],['space','boxes','空间'],['fleet','waypoints','机群']];
  if(object)tabs.push(['object','','单体']);
  $('#tabs').innerHTML=tabs.map(([id,i,name])=>'<button class="'+(tab===id?'on':'')+'" data-tab="'+id+'">'+(!object&&i?ico(i):'')+name+'</button>').join('');
  set('#inspectTitle',tab==='object'?names[object.kind]+' '+object.id:'场景属性');
  if(tab==='env'){
    const lights='<div class="factors">'+['日间','暮色','强反光','夜间'].map((s,i)=>'<button data-light="'+i+'" class="'+((p.night?3:p.light)===i?'on':'')+'">'+ico(['sun','sunset','contrast','moon'][i])+s+'</button>').join('')+'</div>';
    const quick=conditions.map(([icon,title,value],i)=>'<button data-condition="'+i+'">'+ico(icon)+title+'<span>'+value+'</span></button>').join('');
    box.innerHTML=section('sliders-horizontal','条件快调','<div class="conditions">'+quick+'</div>'+
      '<small>只改所选条件，可叠加。按住 G 对照上一步。</small>'+
      '<div class="estimates">'+readout('梁底距水面','clearance')+readout('100 m 对比保留','contrast')+readout('表面湿润','wet')+'</div>')+
      section('sun','光照条件',lights+slider('brightness','环境亮度','%')+slider('sun','光照方位','°')+
        slider('sunElevation','太阳高度角','°',null,p.night)+readout('10 m 立杆日影估算','shadow'))+
      section('cloud-sun','天气与能见度',modes('weather',['clear','overcast','rain'],['晴朗','多云','降雨'])+
        slider('rainRate','降雨强度','mm/h',null,p.weather!=='rain')+readout('当前降雨','rain')+
        slider('wetness','残余湿润','%')+readout('表面湿润','wet')+
        slider('fog','雾强度','%')+slider('visibilityM','能见度','m')+readout('100 m 对比保留估算','contrast'))+
      section('wind','风场显示',slider('wind','基础风速','m/s')+slider('direction','风吹向','°')+
        slider('gust','阵风增量','m/s')+readout('当前风速','wind')+note('按「运行预览」查看 8 秒周期的阵风、降雨与水流。'))+
      section('waves','河流水位',slider('waterLevelCm','相对基准水位','cm')+readout('跨中梁底距水面','clearance')+
        slider('currentCms','流速 · 正值向北','cm/s')+readout('河流方向与速度','flow'))+
      section('waves','材质反光',slider('waterGlint','水面反光','%')+slider('glassGlint','玻璃反光','%'))+
      note('方向以正北为 0°，顺时针增加。对比度和投影为简化估计。预览只展示环境变化，不计算受力。');
  } else if(tab==='space'){
    box.innerHTML=section('landmark','桥梁结构',slider('bridgeHeight','桥面高度','m')+slider('bridgeWidth','桥面宽度','m')+readout('跨中梁底距水面','clearance'),'bridge')+
      section('building-2','城市建筑',modes('density',[1,2,3],['稀疏','适中','密集'])+slider('buildingCount','建筑数量','栋')+slider('buildingHeight','平均高度','m')+slider('spacing','建筑间距','m'),'building')+
      section('trees','植被与障碍',slider('treeCount','树木数量','棵')+choice('treeLayout','树木分布',['沿岸','公园','混合'])+slider('obstacleCount','岸边灯杆','座'),'tree')+
      section('waves','水面与道路',slider('waterWidth','河道宽度','m')+slider('roadWidth','沿岸道路宽度','m'),'water')+
      note('桥面高度相对于基准水面。改变河宽或道路宽度时，沿岸对象会按新岸线重新布置。');
  } else if(tab==='fleet'){
    box.innerHTML=section('waypoints','初始分布',modes('count',[5,6,7],['5 架','6 架','7 架'])+choice('formation','排列方式',['横排','弧形','矩形'])+
      '<label class="check">显示编号<input type="checkbox" data-key="labels" '+(p.labels?'checked':'')+'></label>')+
      section('move-3d','排列中心',slider('groupX','东西偏移 X','m')+slider('groupY','南北偏移 Y','m')+slider('altitude','相对基准面高度 Z','m'))+
      note('点击画面中的编号可单独调整位置。改变排列参数会重排展示机。此处只编辑初始状态。');
  } else {
    const o=object;
    box.innerHTML=section('move-3d','位置与朝向',slider('@x','东向 X','m',[o.x,-300,300,.01])+slider('@y','北向 Y','m',[o.y,-330,330,.01])+
      (o.kind==='drone'?slider('@z','高度 Z','m',[o.z,0,200,.1]):'')+
      (o.kind==='tree'?'':slider('@yaw','朝向','°',[o.yaw,0,359])))+
      section('ruler','对象尺寸',slider('@h','高度','m',[o.h,.1,150,.01])+
      (o.kind==='building'?slider('@w','宽度','m',[o.w,1,80,.1])+slider('@d','进深','m',[o.d,1,80,.1]):''))+
      act('focus','focus','聚焦此对象')+note('对象单独编辑后可导出完整场景。重新生成同类布局会覆盖手动位置，支持撤销。');
  }
  box.scrollTop=keep?pos:0;
  updateEffects(p);
}
function refresh(){
  if(selected&&!['bridge','road','water'].includes(selected)&&!scene.objects.some(o=>o.id===selected))selected='';
  renderLibrary();renderTree();drawProperties(true);updateStatus();
  view.update(scene);view.select(selected);
  rehearsal?.refresh();
  const info=$('#inScene');info.hidden=!selected;
  if(selected)info.innerHTML=({bridge:'跨河大桥',road:'两岸道路',water:'河道与水面'}[selected]||selected)+'　'+act('focus','focus','聚焦','plain')+act('deselect','x','','plain icon');
}
function select(id) {
  selected=id;
  const item=scene.objects.find(o=>o.id===id);
  if(item){expanded.add(item.kind);tab='object'}
  else if(id)tab='space';
  else if(tab==='object')tab='space';
  refresh();
  const sectionId=id==='road'?'water':id;
  $('#properties').scrollTop=$('#'+(sectionId||'nothing'))?.offsetTop-$('#properties').offsetTop||0;
  $('#tree button.on')?.scrollIntoView({block:'nearest'});
  if(innerWidth<=810&&id){document.body.classList.remove('left','wide');document.body.classList.add('right')}
}
function camera(key,instant=false) {
  if(rehearsal?.active())rehearsal.orbit();
  view.view(key,instant);
  ue?.update(key);
  all('[data-view]').forEach(b=>b.classList.toggle('on',b.dataset.view===key));
}
function play(flag){
  playing=flag;view.preview(flag);$('#playing').hidden=!flag;
  meteo(scene.params);
  ue?.update();
  $('#compare').hidden=!history.length||playing;
  forAction('play').innerHTML=ico(flag?'pause':'play')+(flag?'结束预览':'运行预览');
}
let comparing=false;
const compareButton=$('#compare');
function compare(flag){
  if(!history.length||!view||playing||flag===comparing)return;
  comparing=flag;
  const snapshot=flag?history.at(-1):scene;
  view.update(snapshot);meteo(snapshot.params);
  rehearsal?.refresh();
  ue?.update();
  compareButton.innerHTML=ico('split')+(flag?'编辑前 · 松开返回':'按住对照');
  compareButton.classList.toggle('on',flag);
}
compareButton.addEventListener('pointerdown',e=>{compareButton.setPointerCapture(e.pointerId);compare(true)});
for(const type of ['pointerup','pointercancel','lostpointercapture'])compareButton.addEventListener(type,()=>compare(false));
window.addEventListener('blur',()=>compare(false));
window.addEventListener('keyup',e=>{if(e.code==='KeyG'||e.code==='Space')compare(false)});
const affected={buildingCount:['building'],buildingHeight:['building'],density:['building'],spacing:['building'],treeCount:['tree'],treeLayout:['tree'],obstacleCount:['obstacle'],count:['drone'],formation:['drone'],groupX:['drone'],groupY:['drone'],altitude:['drone'],waterWidth:['building','tree','obstacle'],roadWidth:['building','tree']};
function change(key,value){
  const scoped=key.startsWith('@');
  if(scoped){
    const obj=scene.objects.find(o=>o.id===selected);obj[key.slice(1)]=value;
  }else{
    M.setParam(scene,key,value);
    if(key==='fog'||key==='visibilityM'){
      const other=key==='fog'?'visibilityM':'fog';
      const n=scene.params[other]??M.environment(scene.params)[other];
      all('[data-key="'+other+'"]').forEach(el=>{
        el.value=n;
        if(el.type==='range')el.style.setProperty('--v',100*(n-el.min)/(el.max-el.min)+'%');
      });
    }
    if(affected[key]){
      const previous=new Map(scene.objects.map(o=>[o.id,o]));
      M.rebuild(scene);
      scene.objects=scene.objects.map(o=>affected[key].includes(o.kind)?o:previous.get(o.id)||o);
    }
  }
  const structural=scoped||!!affected[key]||key.startsWith('bridge');
  if(structural){
    if(selected&&!['bridge','road','water'].includes(selected)&&!scene.objects.some(o=>o.id===selected)){
      selected='';view.select('');$('#inScene').hidden=true;
    }
    renderTree();
  }
  updateStatus();view.update(scene,structural);
  rehearsal?.refresh();
}
function finishEdit(){
  if(editStart&&stable(editStart)!==stable(scene))push(editStart);
  editStart=null;updateStatus();
}
$('#properties').addEventListener('input',e=>{
  const el=e.target,k=el.dataset.key;
  if(!k||el.type!=='range')return;
  editStart??=clone(scene);
  const v=Number(el.value);el.style.setProperty('--v',100*(v-el.min)/(el.max-el.min)+'%');
  el.closest('.range').querySelector('input[type=number]').value=v;
  change(k,v);
});
$('#properties').addEventListener('change',e=>{
  const el=e.target,k=el.dataset.key;if(!k)return;
  if(el.type==='range'){finishEdit();return}
  if(el.type==='number'&&(el.value===''||!el.checkValidity())){notice('请填写 '+el.min+' 到 '+el.max+' 之间的有效值');drawProperties(true);return}
  const v=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;
  mutate(()=>change(k,v));
});
$('#seed').onchange=e=>{
  const el=e.target;
  if(el.value===''||!el.checkValidity()){el.value=scene.seed;notice('种子须为 1 至 9999 的整数');return}
  if(Number(el.value)!==scene.seed)mutate(()=>{scene.seed=+el.value;M.rebuild(scene)});
};

function checkRoutes(data,routes){
  const plan=StudioMission.plan(data);
  if(!Array.isArray(routes)||routes.length>plan.tracks.length)throw Error('观察路线数量不符');
  const ids=new Set();
  for(const track of routes){
    if(!track||ids.has(track.id)||!plan.tracks.some(t=>t.id===track.id))
      throw Error('自定义观察机号不匹配');
    ids.add(track.id);
    plan.tracks[plan.tracks.findIndex(t=>t.id===track.id)]={...plan.tracks.find(t=>t.id===track.id),points:track.points};
  }
  for(const track of routes){
    const result=StudioTrack.validate(data,plan,track);
    if(!result.ok)throw Error(track.id+' · '+result.errors[0]);
  }
}
function save(){
  try{
    M.validate(scene);
    const data=stable(scene);
    const routes=rehearsal?.routesFor(scene)||[];
    if(routes.length)checkRoutes(scene,routes);
    localStorage.setItem(storeKey+scene.sceneId,JSON.stringify({at:Date.now(),data:scene,routes}));
    saved=data;updateStatus();notice('已保存到「我的方案」');
  }catch(e){notice('未能保存 · '+e.message+'。请导出完整场景。',4600)}
}
function stored(){
  const list=[];
  try{
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);if(!key.startsWith(storeKey))continue;
      try{
        const item=JSON.parse(localStorage.getItem(key));M.validate(item.data);
        if(key===storeKey+item.data.sceneId&&Number.isFinite(item.at))list.push(item);
      }catch{}
    }
  }catch{notice('浏览器不支持本地存储，请使用 JSON。')}
  return list.sort((a,b)=>b.at-a.at);
}
function replaceWith(next,mark='',routes=[]){
  const load=()=>{
    try{
      if(routes.length)checkRoutes(next,routes);
      rehearsal?.loadRoutes(next,routes);close();loadScene(next,mark);notice('已加载 '+next.name);
    }catch(err){close();notice('加载失败 · '+err.message)}
  };
  if(saved!==stable(scene))confirmDialog('切换方案','当前草稿尚未保存，继续会替换当前编辑内容。',load,'继续加载');
  else load();
}
function openSaved(){
  const list=stored();
  openDialog('我的方案','<p>保存在这台设备的当前浏览器中。跨电脑演示请导出完整 JSON。</p><div class="modalList">'+
    (list.map(({data:s,at},i)=>'<button class="wide" data-load="'+i+'">'+ico('folder-open')+'<span><b>'+esc(s.name)+'</b><small>'+tasks[s.task]+' · 种子 '+s.seed+' · '+new Date(at).toLocaleString('zh-CN')+'</small></span></button>').join('')||note('还没有保存的方案。点击顶部「保存」建立第一份记录。'))+'</div>'+buttons('导入 JSON','import'));
  all('[data-load]').forEach(b=>b.onclick=()=>{const {data,routes}=list[b.dataset.load];replaceWith(data,stable(data),routes)});
}
function naming(mode){
  const fresh=mode==='new',copy=mode==='copy';
  const value=fresh?'新建'+tasks[scene.task]:scene.name+(copy?' · 副本':'');
  openDialog(fresh?'新建场景':copy?'复制当前方案':'重命名场景',(fresh?'<label>任务类型<select id="task">'+tasks.map((t,i)=>'<option value="'+i+'" '+(i===scene.task?'selected':'')+'>'+t+'</option>').join('')+'</select></label>':'')+
  '<label>场景名称<input type="text" id="newName" maxlength="128" value="'+esc(value.slice(0,128))+'"></label>'+
  (fresh||copy?note('新方案独立保存，当前编辑版本会保留在「我的方案」。'):'')+buttons(fresh?'新建':copy?'创建副本':'确认','accept'));
  const input=$('#newName'); input.focus();input.select();
  if(fresh)$('#task').onchange=e=>{input.value='新建'+tasks[+e.target.value]};
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)forAction('accept').click()};
  forAction('accept').onclick=()=>{
    const name=input.value.trim();if(!name){input.focus();return}
    if(fresh||copy){
      const next=fresh?M.create(+$('select#task').value):clone(scene);
      next.sceneId=M.uid();next.name=name;
      if(saved!==stable(scene)){save();if(saved!==stable(scene)){close();return}}
      loadScene(next);save();
    }else mutate(()=>{scene.name=name});
    close();
  };
}
function download(file,data,mime='application/json'){
  const link=document.createElement('a');
  link.download=file;link.href=URL.createObjectURL(new Blob([mime==='application/json'?JSON.stringify(data,null,2):data],{type:mime+';charset=utf-8'}));
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),20000);
  close();notice('已请求下载 '+file);
}
function openExport(){
  const night=scene.params.night;
  const entry=(id,icon,title,description,disabled=false)=>'<button class="wide" data-action="'+id+'" '+(disabled?'disabled':'')+'>'+ico(icon)+'<span><b>'+title+'</b><small>'+description+'</small></span></button>';
  openDialog('导出方案','<p>'+esc(scene.name)+' · '+scene.objects.length+' 个对象 · 种子 '+scene.seed+'</p>'+
    entry('full','file-json','完整场景 · scenario.json','格式 '+scene.schemaVersion+' · 保存环境、对象位置及尺寸，重新导入可复现。')+
    entry('study','sliders-horizontal','实验条件 · study-preset.json','只含约定的 10 个字段。水位、能见度等环境细节请另存完整场景。',night)+
    (night?'<p class="warn">实验接口没有夜间选项。请保留完整场景，或明确改选其他光照条件。</p>':'')+
    entry('csv','table-2','参数清单 · parameters.csv','列出场景和实验条件，便于存档与对照。'));
}
function openParams(){
  const p=scene.params;
  openDialog('实验参数','<p>以下三项只随方案保存，场景编辑器不启动倒计时或实验轮次。种子可在底栏调整。</p>'+
  '<label class="row">布局 layout<select id="layout" style="width:110px;margin:0"><option>A</option><option>B</option></select></label>'+
  '<label class="row">时长 seconds（5–60 秒）<input type="number" min="5" max="60" id="seconds" value="'+p.seconds+'"></label>'+
  '<label class="row">轮次 rounds（1–24）<input type="number" min="1" max="24" id="rounds" value="'+p.rounds+'"></label>'+
  '<p class="warn" id="paramError"></p>'+note('当前任务 '+scene.task+'　数量 '+p.count+'　密度 '+p.density+'　光照 '+(p.night?'夜间不可导出':p.light)+'<br>风速 '+p.wind+' m/s　吹向 '+p.direction+'°　种子 '+scene.seed)+buttons('应用','accept'));
  $('#layout').value=p.layout;
  forAction('accept').onclick=()=>{
    const next=clone(scene);
    Object.assign(next.params,{layout:$('#layout').value,seconds:Number($('#seconds').value),rounds:Number($('#rounds').value)});
    try{M.validate(next);mutate(()=>{scene=next});close()}catch(e){set('#paramError',e.message)}
  };
}
$('#file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  e.target.value='';
  try{
    if(file.size>1048576)throw Error('文件超过 1 MiB 限制');
    const data=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
    if(data?.format==='studio-observation/1'){
      M.validate(data.scene);
      const plan=StudioMission.plan(data.scene);
      if(data.routes!==undefined)checkRoutes(data.scene,data.routes);
      if(!Number.isFinite(data.seconds)||data.seconds<0||data.seconds>plan.duration||
         !['overview','follow','onboard','quad'].includes(data.camera)||!plan.tracks.some(t=>t.id===data.focus))
        throw Error('观察记录的机位、时间或编号无效');
      confirmDialog('复现观察记录','这将替换当前草稿。将按记录中的场景参数重新生成观察路线，并暂停在选定时刻。',()=>{
        loadScene(data.scene);rehearsal.restore(data);
      },'还原观察');
    }else if(data&&typeof data==='object'&&'schemaVersion' in data){
      M.validate(data);replaceWith(data);
    }else{
      M.validateStudy(data);
      const {task,seed,...p}=data;
      const next=M.create(task,2);next.seed=seed;
      Object.assign(next.params,p);M.rebuild(next);M.validate(next);
      confirmDialog('导入十字段实验条件','建筑细节、天气等缺失字段将使用中等预设。继续会替换当前草稿，原有已保存文件不受影响。',()=>loadScene(next),'按条件新建');
    }
  }catch(err){openDialog('无法导入','<p class="warn">'+esc(err.message)+'</p><p>当前场景已保留。请选择有效的完整场景或十字段实验条件 JSON。</p>'+act('close','','返回','primary'))}
};
function help(){
  openDialog('操作指南','<p>从「桥梁巡检」开始。在空间面板修改桥高，切换「桥下」检查净空，或选「桥墩」查看西侧 1 号墩的水位尺、反光条和排水立管。</p>'+
  '<p>从场景插件入口打开工作台，顶部显示「UE 已应用」后即可联动。单击 UE 状态可检查连接或重试。单独打开本地 HTML 默认离线。</p>'+
  '<label class="row">网页输入设备<select id="navDevice" style="width:145px;margin:0"><option value="auto">自动识别</option><option value="pad">触控板</option><option value="mouse">鼠标</option></select></label>'+
  note('如果双指滑动变成了缩放，请选「触控板」。如鼠标滚轮变成了平移，请选「鼠标」。选择仅在此浏览器生效。')+
  [['双指滑动 / 左键拖动','平移视角'],['双指捏合 / 鼠标滚轮','缩放'],['右键拖动 / Alt + 左键拖动','旋转视角'],['单击对象或编号','编辑单体'],['F / Esc','聚焦 / 返回'],['Ctrl + Z / Ctrl + Shift + Z','撤销 / 重做'],['Ctrl + S','本地保存']].map(([k,t])=>'<div class="row">'+t+'<kbd>'+k+'</kbd></div>').join('')+
  note('触摸屏可单指旋转，双指平移或捏合缩放。')+
  note('环境预览播放风向、水纹和降雨。点「任务演练」进入观察航段，按空格播放或暂停，拖动时间轴复看。切换下拉机号与视角，按 R 让网页镜头回正。四路在网页分格，UE 跟随当前选中的机载画面。点「观察记录」下载当前时刻，退出演练后用「导入」复现。')+
  note('演练按构件位置生成独立观察路线，退出后恢复编辑器摆位。暂停后改环境，按住 G 对照上次修改。提示基于简化几何和气象估计，不计算受力或飞控响应。'));
  const device=$('#navDevice');
  device.value=view.navigation.device;
  device.onchange=()=>view.navigation.setDevice(device.value);
}
function togglePanel(which){
  document.body.classList.remove('wide',which==='left'?'right':'left');document.body.classList.toggle(which);
}
const actions={
  help,save,load:openSaved,new:()=>naming('new'),copy:()=>naming('copy'),rename:()=>naming('rename'),
  undo:()=>{if(history.length){future.push(clone(scene));scene=history.pop();selected='';refresh()}},
  redo:()=>{if(future.length){history.push(clone(scene));scene=future.pop();selected='';refresh()}},
  play:()=>play(!playing),close,
  reset:()=>confirmDialog('恢复默认参数','将恢复当前任务的中等预设和默认种子。场景名称和标识保留，可用撤销返回。',()=>mutate(()=>{
    const next=M.create(scene.task,2);next.name=scene.name;next.sceneId=scene.sceneId;scene=next;selected='';camera('default');
  }),'恢复默认'),
  params:openParams,export:openExport,import:()=>{close();$('#file').click()},
  full:()=>download('scenario.json',M.validate(scene)),
  study:()=>download('study-preset.json',M.study(scene)),
  csv:()=>download('parameters.csv','\uFEFFfield,value\r\n'+Object.entries({sceneId:scene.sceneId,task:scene.task,level:scene.level,seed:scene.seed,...scene.params}).map(([k,v])=>k+','+v).join('\r\n'),'text/csv'),
  focus:()=>camera('focus'),fit:()=>camera('default'),closer:()=>view.zoom(.78),further:()=>view.zoom(1.27),
  left:()=>togglePanel('left'),right:()=>togglePanel('right'),
  expand:()=>{document.body.classList.remove('left','right');document.body.classList.toggle('wide')},
  deselect:()=>select('')
};
document.addEventListener('click',e=>{
  const btn=e.target.closest('button');if(!btn||btn.disabled)return;
  const d=btn.dataset;
  if(d.action&&Object.hasOwn(actions,d.action)){actions[d.action]();return}
  if(d.task!==undefined){
    const i=+d.task;if(scene.task===i)return;
    const old=work.get(i);
    loadScene(old?old.scene:M.create(i),old?.saved||'');document.body.classList.remove('left');
  }
  if(d.view)camera(d.view);
  if(d.group){
    if(expanded.has(d.group))expanded.delete(d.group);
    else expanded.add(d.group);
    renderTree();
  }
  if(d.select)select(d.select);
  if(d.tab){tab=d.tab;drawProperties()}
  if(d.level)mutate(()=>{selected='';M.preset(scene,+d.level)});
  if(d.light!==undefined)mutate(()=>{scene.params.night=d.light==='3';if(!scene.params.night)M.setParam(scene,'light',+d.light)});
  if(d.condition!==undefined)mutate(()=>{
    for(const [key,value] of Object.entries(conditions[+d.condition][3]))M.setParam(scene,key,value);
  });
  if(d.set)mutate(()=>change(d.set,typeof scene.params[d.set]==='number'?Number(d.value):d.value));
});
window.addEventListener('keydown',e=>{
  if(dlg.open||e.isComposing||e.target.closest('input,select,textarea'))return;
  const k=e.key.toLowerCase();
  if(comparing)return;
  if(rehearsal?.active()&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
    if(k==='escape'&&!document.body.matches('.left,.right,.wide')){rehearsal.toggle();return}
    if(k==='r'){view.centerMission();return}
    if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();if(!e.repeat)rehearsal.togglePlay();return}
  }
  if((e.code==='KeyG'&&!e.ctrlKey&&!e.metaKey&&!e.altKey)||(e.target===compareButton&&e.code==='Space')){
    e.preventDefault();compare(true);return;
  }
  if(e.ctrlKey||e.metaKey){
    if(k==='s'){e.preventDefault();save()}
    if(k==='z'){e.preventDefault();e.shiftKey?actions.redo():actions.undo()}
    return;
  }
  if(k==='f')selected?actions.focus():actions.fit();
  if(k==='?')help();
  if(k==='escape'){document.body.classList.remove('left','right','wide');select('')}
});
window.addEventListener('beforeunload',e=>{
  if((history.length&&saved!==stable(scene))||changedTasks.size){
    e.preventDefault();e.returnValue='';
  }
});
all('[data-icon]').forEach(el=>{el.insertAdjacentHTML('afterbegin',ico(el.dataset.icon));if(el.title&&!el.textContent.trim())el.setAttribute('aria-label',el.title)});
try{
  view=new SceneView($('#viewport'),select);
  view.onNavigate=()=>$('.camera [data-view].on')?.classList.remove('on');
  view.onWind=speed=>{
    set('#wind',speed.toFixed(1)+' m/s　'+scene.params.direction+'°');
    const output=$('[data-effect="wind"]');
    if(output)output.textContent=speed.toFixed(1)+' m/s';
  };
  loadScene(scene);
  if(window.StudioMission&&window.createRehearsal&&window.StudioTrack)rehearsal=window.createRehearsal({view,ico,esc,tasks,notice,openDialog,download,close,play,
    snapshot:()=>comparing&&history.length?history.at(-1):scene,
    isComparing:()=>comparing,update:()=>ue?.update(),meteo,
    changeTask:index=>$('[data-task="'+index+'"]')?.click()});
  else {$('#rehearse').hidden=true;$('#missionCameras').hidden=true;$('#timeline').hidden=true}
  ue=window.createStudioLink({
    button:$('#ueLink'),openDialog,close,
    readScene(){
      const snapshot=comparing&&history.length?history.at(-1):scene;
      const exists=['bridge','water','road'].includes(selected)||snapshot.objects.some(o=>o.id===selected);
      return {scene:snapshot,selected:exists?selected:'',playing,compare:comparing,...rehearsal?.envelope()};
    }
  });
}catch(e){
  console.error(e);
  openDialog('三维视图未能启动','<p>请使用启用硬件加速且支持 WebGL 2 的新版 Chrome 或 Edge，并保留完整文件夹。</p>'+note(esc(e.message)));
}
})();
