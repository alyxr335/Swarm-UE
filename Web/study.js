(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const form=$('setup'), fields=form.elements;
  const {tasks,defaults,config,trial,Run,summary,csv}=Study;
  const upper=$('upper'),canvas=$('scene'),veil=$('veil'),frame=$('frame'),headline=$('headline'),conditions=$('conditions');
  const draw=studyScene(canvas);
  const now=()=>performance.now();
  const two=n=>String(n).padStart(2,'0');
  const notice=text=>{$('message').textContent=text;};
  const recordsKey='swarm-lab.v1.records',presetKey='swarm-lab.v1.preset';
  let records=[],settings=defaults,preview,run=null,live=false,popup=null,lastDraw=-Infinity;
  let poll=0,objectURL=null,review=null,scenario=null,pending=false;
  try {
    const stored=JSON.parse(localStorage.getItem(recordsKey)||'[]');
    if(Array.isArray(stored))records=stored;
  } catch { $('storageNote').textContent='无法读取本机历史，请及时导出。'; }
  $('tasks').innerHTML=tasks.map((t,i)=>'<label><input name="task" type="radio" value="'+i+'"><span>'+t.name+'</span></label>').join('');
  function switchTab(name){
    if(run)return;
    if(live && name!=='live')disconnect();
    if(review)exitReview();
    for(const btn of document.querySelectorAll('[data-tab]')){
      const on=btn.dataset.tab===name;
      btn.classList.toggle('active',on);$(btn.dataset.tab).hidden=!on;
    }
    notice('');
    if(name==='history')history();
  }
  for(const btn of document.querySelectorAll('[data-tab]'))btn.onclick=()=>switchTab(btn.dataset.tab);
  function apply(input,scene=null) {
    const c=config(input);
    scenario=scene;
    $('sceneMode').textContent=scene?(scene.labPreview?'外部平面图':'仅关联资料'):'内置底图';
    $('sceneName').hidden=$('unlink').hidden=$('bundle').hidden=!scene;
    $('sceneName').textContent=scene?[scene.name,scene.sceneId].filter(Boolean).join(' · '):'';
    $('sceneNote').textContent=scene?(scene.labPreview?
      scene.labPreview.objects.length+' 个平面对象 · 机位仍由题组生成。解除关联后可更换任务和密度。':
      '未提供 labPreview，仍用内置底图。场景原文将随实验记录保存。'):
      '可单选十项方案，或同时选中场景和方案两个 JSON 文件。';
    for(const radio of fields.task)radio.disabled=!!scene;
    fields.density.disabled=!!scene?.labPreview;
    for(const [key,value] of Object.entries(c))fields[key].value=String(value);
    update();
  }
  function unpack(data){
    const {preset,scene}=StudyImport.decode(data);
    apply(preset,scene);
  }
  $('unlink').onclick=()=>apply(settings);
  function update(){
    if(run||live)return;
    notice('');
    const invalid=Array.from(form.querySelectorAll('input[type=number]')).some(input=>!input.validity.valid);
    $('start').disabled=invalid||!$('participant').validity.valid||pending;
    if(invalid){notice('请检查题组、题数和每题秒数。');return;}
    if(!$('participant').validity.valid)notice('匿名编号用字母或数字开头，可包含短横线或下划线。');
    settings=config(Object.fromEntries(Object.keys(defaults).map(k=>[k,k==='layout'?fields[k].value:Number(fields[k].value)])));
    $('speed').value=settings.wind+' m/s';$('heading').value=settings.direction+'°';
    // Preview is outside the scored sequence, so it cannot disclose the first item.
    preview=trial(settings,100);
    render();
  }
  form.oninput=update;
  form.onsubmit=e=>e.preventDefault();
  function download(data,name,type='application/json'){
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([data],{type}));
    link.download='SwarmCC-'+name;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  }
  $('save').onclick=()=>{
    if(!form.reportValidity())return;
    try{localStorage.setItem(presetKey,JSON.stringify(StudyImport.encode(settings,scenario)));notice('已保存为此浏览器的常用方案。');}
    catch{notice('存储不可用，请导出方案。');}
  };
  $('restore').onclick=()=>{
    try{unpack([JSON.parse(localStorage.getItem(presetKey))]);notice('已读取常用方案。');}
    catch{notice('没有可读取的方案。');}
  };
  $('download').onclick=()=>{
    if(form.reportValidity())download(JSON.stringify(settings,null,2),'study-preset.json');
  };
  $('bundle').onclick=()=>{
    if(scenario&&form.reportValidity())download(JSON.stringify(StudyImport.encode(settings,scenario)),'lab-'+scenario.sceneId+'.json');
  };
  $('load').onclick=()=>$('file').click();
  $('file').onchange=async e=>{
    const files=Array.from(e.target.files);
    if(!files.length||pending)return;
    pending=true;$('load').disabled=$('start').disabled=true;
    try{
      if(files.length>2||files.some(f=>f.size>1048576))throw Error('最多两个 JSON 文件，每个不超过 1 MiB');
      const data=await Promise.all(files.map(async f=>JSON.parse(await f.text())));
      if(!live&&!run&&!review){
        unpack(data);
        notice(scenario?'已关联场景，请核对上屏底图。':'已加载十项方案，使用内置底图。');
      }
    }catch(err){
      notice((err instanceof SyntaxError?'JSON 解析失败':err.message)+'。保留原方案。');
    }finally{
      pending=false;$('load').disabled=false;$('start').disabled=!review&&!form.checkValidity();e.target.value='';
    }
  };
  function describe(r){
    const s=summary(r);
    return '正确 '+s.correct+' · 错答 '+s.wrong+' · 漏答 '+s.miss+' · 切换 '+s.switches+
      ' 次。正确题反应时中位数 '+(s.median===null?'—':(s.median/1000).toFixed(2)+' 秒')+'。';
  }
  function display(){
    return {mode:popup?'split':'stacked',lower:[innerWidth,innerHeight],
      upper:[canvas.clientWidth,canvas.clientHeight],pixelRatio:devicePixelRatio};
  }
  function exitReview(){
    review=null;
    $('start').textContent='开始实验';
    $('role').disabled=false;
    render();
  }
  function showTrial(r,index){
    review={record:r,index};
    render();
    $('lower').scrollIntoView({block:'nearest'});
  }
  function breakdown(r){
    const details=document.createElement('details');
    const label=document.createElement('summary');
    label.textContent='逐题复盘 · '+r.answers.length+' 题';
    details.append(label);
    const lines=document.createElement('div');
    r.answers.forEach((a,i)=>{
      const btn=document.createElement('button');
      const rt=a.rtMs===null?'超时':(a.rtMs/1000).toFixed(2)+' s';
      const {choice}=Study.detail(r,a);
      btn.textContent=two(a.trial)+'　'+a.zone+'　'+({miss:'漏答',correct:'正确',withinZone:'区内错选',otherZone:'跨区错选'})[choice]+'　'+rt;
      btn.onclick=()=>showTrial(r,i);
      lines.append(btn);
    });
    details.append(lines);
    return details;
  }
  function comparison(){
    const panel=$('comparison'),latest=records.at(-1);
    panel.replaceChildren();panel.hidden=!latest?.participant;
    if(panel.hidden)return;
    const other=records.findLast(r=>Study.comparable(latest,r));
    const title=document.createElement('h3');
    title.textContent=latest.participant+' · 同题 A/B 对照';
    panel.append(title);
    if(!other){
      const note=document.createElement('p');
      note.textContent=latest.status==='complete'?'用下方「切换至另一版」完成同题对照。编号、显示尺寸、场景与其余参数须一致。':'本轮中止，不参与对照。';
      panel.append(note);return;
    }
    const runs=latest.config.layout==='A'?[latest,other]:[other,latest];
    const stats=runs.map(summary);
    const times=runs.map(r=>new Date(r.id).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}));
    const table=document.createElement('table');
    const row=(label,values)=>{
      const tr=table.insertRow();
      for(const value of [label,...values])tr.insertCell().textContent=value;
    };
    row('开始时间',['A · '+times[0],'B · '+times[1]]);
    row('正确 / 总题数',stats.map(s=>s.correct+' / '+latest.config.rounds));
    row('正确题中位数',stats.map(s=>s.median==null?'—':(s.median/1000).toFixed(2)+'s'));
    row('错答 / 漏答',stats.map(s=>s.wrong+' / '+s.miss));
    row('跨区错选',runs.map(r=>r.answers.filter(a=>Study.detail(r,a).choice==='otherZone').length));
    row('改选次数',stats.map(s=>s.switches));
    row('费力评分',runs.map(r=>r.effort??'—'));
    const note=document.createElement('small');
    const shifted=runs.some(r=>r.events.some(e=>e.kind==='resize'&&JSON.stringify(e.display)!==JSON.stringify(r.events[0].display)));
    note.textContent='最近匹配的两轮，顺序 '+other.config.layout+' → '+latest.config.layout+'。'+
      (shifted?'中途屏幕尺寸有变化。':'')+'重复答题可能产生练习效应。';
    panel.append(table,note);
  }
  function history(){
    comparison();
    const list=$('records');
    list.replaceChildren();
    $('json').disabled=$('csv').disabled=!records.length;
    if(!records.length)list.textContent='还没有完成的实验。';
    for(const r of [...records].reverse()){
      const item=document.createElement('article');
      const title=document.createElement('b'),info=document.createElement('p'),detail=document.createElement('p');
      const c=r.config;
      title.textContent=tasks[c.task].name+' · '+c.layout+' 版 · '+c.count+' 架'+(r.status==='aborted'?' · 中止':'');
      info.textContent=new Date(r.id).toLocaleString('zh-CN')+' · 题组 '+c.seed+' · 费力 '+(r.effort??'—');
      if(r.participant||r.scenario)info.textContent+=' · '+[r.participant,r.scenario?.sceneId].filter(Boolean).join(' / ');
      detail.textContent=describe(r);
      item.append(title,info,detail);
      const buttons=document.createElement('div');buttons.className='row';
      for(const alternate of [false,true]){
        const btn=document.createElement('button');
        btn.textContent=alternate?'切换至 '+(c.layout==='A'?'B':'A')+' 版':'复用方案';
        btn.onclick=()=>{
          switchTab('settings');
          if(alternate)$('participant').value=r.participant||'';
          apply({...c,layout:alternate?(c.layout==='A'?'B':'A'):c.layout},r.scenario??null);
        };
        buttons.append(btn);
      }
      item.append(buttons);
      if(r.answers.length)item.append(breakdown(r));
      list.append(item);
    }
  }
  $('json').onclick=()=>download(JSON.stringify(records,null,2),'records.json');
  $('csv').onclick=()=>download(csv(records),'answers.csv','text/csv;charset=utf-8');
  function unit(id,pairs,active,disabled,key){
    const btn=document.createElement('button');btn.className='unit';btn.disabled=disabled;
    btn.dataset.id=id;btn.setAttribute('aria-pressed',String(active));
    const label=document.createElement('span');label.className='num';label.textContent='U'+two(id);btn.append(label);
    pairs.forEach(([name,value],i)=>{
      const stat=document.createElement('span');stat.className='stat'+(key===i?' key':'');
      const val=document.createElement('b');val.textContent=value;
      stat.append(name,val);btn.append(stat);
    });
    return btn;
  }
  function render(){
    if(live)return;
    const c=review?.record.config??settings,t=review?.record.stimuli[review.index]??run?.current??preview,paused=run?.status==='paused';
    const answer=review?.record.answers[review.index];
    document.body.classList.toggle('running',!!run);
    $('role').disabled=!!run||!!review;$('split').disabled=!!run;
    $('source').textContent=run?(paused?'脚本实验 · 暂停':'脚本实验 · 进行中'):'脚本预演';
    const map=review?review.record.scenario:scenario;
    headline.textContent='上屏  /  '+tasks[c.task].name+'  ·  '+c.count+' 架'+(map?.labPreview?' · 外部平面图':map?' · 内置底图':'');
    conditions.textContent=['日间','暮色','强反光'][c.light]+'   ·   '+c.wind+' m/s   '+c.direction+'°';
    veil.hidden=!paused;veil.textContent='实验已暂停';
    $('step').textContent=run?two(t.index+1)+' / '+two(c.rounds):'示例';
    $('prompt').textContent=paused?'已暂停，继续后恢复计时':t.prompt;
    $('start').hidden=!!run;
    $('start').disabled=pending||(!review&&!form.checkValidity());
    for(const id of ['stop','pause','submit'])$(id).hidden=!run;
    $('pause').textContent=paused?'继续':'暂停';
    $('submit').disabled=paused||run?.selected==null;
    $('hint').textContent=run?(paused?'暂停时长不计入反应时间':'点选或按 1–'+c.count+' 选择，回车确认'):'上屏找分区，下屏选编号。共 '+c.rounds+' 题，每题 '+c.seconds+' 秒。';
    if(review){
      $('source').textContent='逐题复盘 · '+c.layout+' 版';
      $('step').textContent=two(answer.trial)+' / '+two(c.rounds);
      $('start').textContent='退出复盘';
      const picked=answer.selected==null?'未选':'选中 U'+two(answer.selected);
      const actions=review.record.events.filter(e=>e.trial===answer.trial&&e.kind==='select').map(e=>two(e.id));
      const first=Study.detail(review.record,answer).firstSelectMs;
      $('hint').textContent=(answer.result==='miss'?'超时 · ':'')+picked+'，正确为 U'+two(answer.target)+
        (first===null?'':'。首选 '+(first/1000).toFixed(2)+' 秒')+'。选择顺序 '+(actions.join(' → ')||'—');
    }
    $('fleet').style.setProperty('--n',c.count);
    $('fleet').style.visibility=paused?'hidden':'visible';
    const units=t.aircraft.map(a=>unit(a.id,tasks.map((task,i)=>[task.metric,a.values[i]+task.unit]),
      (answer?.selected??run?.selected)===a.id,!run||paused,c.layout==='B'?c.task:-1));
    $('fleet').replaceChildren(...units);
    paint(now());
  }
  function paint(ms){
    if(live)return;
    if(review){
      const {record,index}=review,a=record.answers[index];
      $('time').textContent=a.rtMs===null?'超时':(a.rtMs/1000).toFixed(2)+' s';
      $('bar').style.transform='scaleX(0)';
      const event=record.events.find(e=>e.kind==='answer'&&e.trial===a.trial);
      draw(record.config,record.stimuli[index],a.selected,event.ms,record.scenario);
      return;
    }
    const left=run?run.remaining(ms):settings.seconds*1000;
    $('time').textContent=(left/1000).toFixed(1)+' s';
    $('bar').style.transform='scaleX('+left/(settings.seconds*1000)+')';
    draw(settings,run?.current??preview,run?.selected,run?run.elapsed(ms):ms,scenario);
    lastDraw=ms;
  }
  function loop(ms){
    if(run?.status==='running'&&run.tick(now()))afterAction();
    if(!live&&!review&&ms-lastDraw>50&&(!run||run.status==='running'))paint(now());
    requestAnimationFrame(loop);
  }
  function afterAction(){
    if(!run)return;
    if(['complete','aborted'].includes(run.status)){
      const record=run.snapshot();
      record.scenario=scenario;
      record.participant=$('participant').value||null;
      record.effort=null;
      records.push(record);
      $('finish').textContent=record.status==='complete'?'本轮完成':'本轮已中止';
      $('outcome').textContent=describe(record);
      persist();
      $('effort').value='';
      run=null;render();$('result').showModal();
    }else render();
  }
  function persist(){
    try{localStorage.setItem(recordsKey,JSON.stringify(records));}
    catch{$('storageNote').textContent='记录只在本页暂存，请立即导出 JSON。';$('outcome').textContent+=' 存储失败，请在关闭页面前导出记录。';}
  }
  $('result').onclose=()=>{
    records.at(-1).effort=Number($('effort').value)||null;
    persist();switchTab('history');
  };
  $('start').onclick=()=>{
    if(review){exitReview();return;}
    if(run||live||pending||!form.reportValidity())return;
    run=new Run(settings,now(),new Date().toISOString());
    render();
    run.events[0].display=display();
  };
  function choose(id,via){
    if(run?.status!=='running')return;
    run.select(id,now(),via);afterAction();
  }
  $('fleet').onclick=e=>{
    const btn=e.target.closest('button');if(btn)choose(Number(btn.dataset.id),'pointer');
  };
  $('submit').onclick=()=>{if(run){run.submit(now(),'button');afterAction();}};
  function keyboard(e){
    if(!run||e.repeat||e.ctrlKey||e.altKey||e.metaKey||$('end').open)return;
    if(run.status==='running'&&/^[1-7]$/.test(e.key)){
      e.preventDefault();choose(Number(e.key),'key');
    } else if(e.key==='Enter'&&run.status==='running'&&!['stop','pause'].includes(e.target.id)){
      e.preventDefault();run.submit(now(),'key');afterAction();
    }
  }
  window.addEventListener('keydown',keyboard);
  function pause(via){
    if(run?.status==='running'){run.pause(now(),via);afterAction();}
  }
  $('pause').onclick=()=>{
    if(run?.status==='paused'){run.resume(now());$('pause').blur();render();}
    else pause('button');
  };
  $('stop').onclick=()=>{
    pause('stop');if(!run)return;
    $('end').returnValue='cancel';$('end').showModal();
  };
  $('end').onclose=()=>{
    if(run&&$('end').returnValue==='end'){run.finish(now());afterAction();}
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause('hidden');});
  window.addEventListener('beforeunload',e=>{if(run){e.preventDefault();e.returnValue=true;}});
  $('role').onclick=()=>{
    const focus=document.body.classList.toggle('focus');
    $('role').textContent=focus?'研究设置':'受试视图';
  };
  new ResizeObserver(()=>{
    if(review)paint(now());
    if(run)run.record('resize',now(),{display:display()});
  }).observe(canvas);
  function merge(){
    document.querySelector('.station').prepend(upper);popup=null;
    document.body.classList.remove('detached');$('split').textContent='分离上屏 ↗';
    pause('screen_closed');
  }
  $('split').onclick=()=>{
    if(popup){const old=popup;merge();old.close();return;}
    popup=window.open('','_blank','popup,width=1100,height=680');
    if(!popup){alert('请允许此页面打开上屏窗口。');return;}
    const doc=popup.document;
    doc.title='SwarmCC Lab · 上屏';
    const css=doc.createElement('link');css.rel='stylesheet';css.href=new URL('study.css',location.href);
    doc.head.append(css);doc.body.className='remote';doc.body.append(upper);
    document.body.classList.add('detached');$('split').textContent='合并双屏';
    popup.addEventListener('keydown',keyboard);
    popup.addEventListener('pagehide',()=>{if(popup)merge();},{once:true});
  };
  window.addEventListener('pagehide',()=>popup?.close());
  function disconnect(){
    live=false;poll++;
    if(objectURL)URL.revokeObjectURL(objectURL);
    objectURL=null;frame.hidden=true;frame.removeAttribute('src');canvas.hidden=false;
    $('role').disabled=false;$('liveStatus').textContent='';$('connect').textContent='连接本机 UE';
    $('fleet').replaceChildren();render();
  }
  async function observe(ticket){
    const get=path=>fetch(path,{cache:'no-store',signal:AbortSignal.timeout(2200)});
    try{
      const res=await get('/api/state');
      if(!res.ok)throw Error();
      const s=await res.json();
      if(s.source!=='UE_LOCAL_SIMULATION'||!s.sessionId||!Array.isArray(s.vehicles)||!s.vehicles.length)throw Error();
      if(ticket!==poll)return;
      const focus=s.cameras?.primary?.vehicleId||s.selectedVehicleId;
      const subset=Study.observeGroup(s.vehicles,focus,settings.count);
      $('step').textContent='UE';
      $('prompt').textContent='观察 '+subset.length+' / '+s.vehicles.length+' 架';
      $('time').textContent=s.running?'运行中':'已暂停';
      $('fleet').style.setProperty('--n',subset.length);
      $('fleet').replaceChildren(...subset.map(a=>{
        const ok=a.linkState==='connected'&&s.serverTime-a.telemetryAt<2500;
        return unit(a.id,[['遥测',ok?'在线':'过期'],['电量',ok?Math.round(a.batteryPct)+'%':'—'],
          ['相对高',ok?Math.round(a.aglM)+'m':'—'],['航向',ok?Math.round(a.yawDeg)+'°':'—']],a.id===focus,true,-1);
      }));
      $('liveStatus').textContent='已连接 · '+new Date().toLocaleTimeString();
      try {
        const pic=await get('/api/frame?camera=primary');
        if(!pic.ok||pic.headers.get('X-Session-Id')!==s.sessionId||!pic.headers.get('Content-Type')?.includes('image/jpeg'))throw Error();
        const capture=Number(pic.headers.get('X-Captured-At'));
        if(!capture||s.serverTime-capture>2500||s.cameras?.primary?.frozen||pic.headers.get('X-Vehicle-Id')!==focus)throw Error();
        const blob=await pic.blob();
        if(ticket!==poll)return;
        if(objectURL)URL.revokeObjectURL(objectURL);
        objectURL=URL.createObjectURL(blob);frame.src=objectURL;
        await frame.decode();if(ticket!==poll)return;
        frame.hidden=false;veil.hidden=true;
        headline.textContent='UE · 主相机 '+(pic.headers.get('X-Vehicle-Id')||'');
        conditions.textContent='只读预览 · '+new Date(capture).toLocaleTimeString();
      }catch{
        if(ticket!==poll)return;
        frame.hidden=true;veil.hidden=false;veil.textContent='UE 主相机暂无新帧';
      }
    }catch{
      if(ticket!==poll)return;
      $('liveStatus').textContent='未连接到 UE，正在重试。请检查 8765 端口。';
      $('prompt').textContent='等待 UE 遥测';$('time').textContent='';
      $('fleet').replaceChildren();frame.hidden=true;veil.hidden=false;veil.textContent='等待本机 UE';
    }
    if(ticket===poll)setTimeout(()=>observe(ticket),650);
  }
  $('connect').onclick=()=>{
    if(live){disconnect();return;}
    if(location.protocol==='file:'){$('liveStatus').textContent='请通过根目录 Start-Study.cmd 打开以连接 UE。';return;}
    live=true;$('connect').textContent='退出观察';$('role').disabled=true;
    $('source').textContent='UE 只读';$('start').hidden=true;canvas.hidden=true;
    $('hint').textContent='请在原工作台切换主相机。';$('prompt').textContent='等待 UE 遥测';
    $('bar').style.transform='scaleX(0)';$('step').textContent='UE';$('time').textContent='';
    $('fleet').replaceChildren();veil.hidden=false;veil.textContent='等待本机 UE';
    observe(++poll);
  };
  apply(defaults);requestAnimationFrame(loop);
})();
