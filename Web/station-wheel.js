// The wheel edits a private shortlist. Only confirmation changes the command scope.
function stationWheel(api,actions){
  const {$,log,render}=api,dialog=$('pickDialog'),ring=$('wheel'),F=StationFlow;
  const fmt=id=>'U'+id.padStart(2,'0');
  let stack,entries,shortlist,drag,session,task,choice,alerts,fleet,cache,scope;
  const current=()=>stack.at(-1);
  const groupBy=key=>{
    const groups=new Map();
    for(const v of fleet){
      const label=v[key]||'未知';
      if(!groups.has(label))groups.set(label,[]);
      groups.get(label).push(v.id);
    }
    return [...groups].map(([label,ids])=>({label,ids,next:'unit',sub:key==='squadId'&&ids.length>1?
      fmt(ids[0])+'–'+ids.at(-1).padStart(2,'0'):ids.length+' 架 ›'}));
  };
  function options({kind,ids}){
    switch(kind){
      case 'root':return [
        ['按机型','types','◇'],['按机号','unit','№'],['按分队','squads','⊞'],
        ['按状态','state','◉'],['按任务','tasks','⇢'],['收藏组','saved','☆']
      ].map(([label,next,sub])=>({label,next,sub}));
      case 'types':return groupBy('modelName');
      case 'squads':return groupBy('squadId');
      case 'unit':return ids.map(id=>({label:fmt(id),ids:[id],sub:fleet.find(v=>v.id===id).modelName}));
      case 'saved':return actions.saved().map((ids,i)=>({label:'组 '+(i+1),ids,replace:true}));
      case 'tasks':return actions.nodes().filter(n=>n.vehicleIds.length).map(n=>({label:n.id+' '+F.names[n.type],ids:n.vehicleIds,replace:true}));
      case 'action':return Object.entries(F.names).map(([type,label])=>({type,label,sub:F.icons[type]}));
      case 'state':return [
        ['在线',v=>v.online],['有告警',v=>alerts.has(v.id)],['悬停',v=>v.flightState==='hover'],
        ['执行中',v=>v.taskStatus==='executing'],['暂停',v=>v.taskStatus==='paused'],['未知',v=>!v.online]
      ].map(([label,fn])=>({label,ids:fleet.filter(fn).map(v=>v.id),replace:true}));
    }
  }
  const full=ids=>!!ids?.length&&ids.every(id=>shortlist.has(id));
  function mark(ids,on,replace=false){
    if(replace)shortlist.clear();
    for(const id of ids)if(on)shortlist.add(id);else shortlist.delete(id);
  }
  const ordered=()=>scope.filter(id=>shortlist.has(id));
  function select(entry){
    if(entry.next){
      const next={kind:entry.next,ids:entry.ids||scope,label:entry.label,page:0};
      // A homogeneous group has no category choice. Open its members directly.
      if(['types','squads'].includes(next.kind)){
        const groups=options(next);
        if(groups.length===1){next.kind='unit';next.label=groups[0].label+' · 全组';next.homogeneous=entry.next==='types';}
      }
      stack.push(next);draw();return;
    }
    if(task)choice=entry;
    else if(entry.ids.length)mark(entry.ids,entry.replace||!full(entry.ids),entry.replace);
    refresh();render();
  }
  function back(){
    if(stack.length>1){stack.pop();draw();}
  }
  function refresh(){
    const ids=ordered(),view=current();
    for(const [i,e] of entries.entries()){
      const selected=task?e===choice:full(e.ids),alert=e.ids?.length===1&&alerts.get(e.ids[0]);
      const btn=ring.querySelector('[data-index="'+i+'"]');
      btn.setAttribute('aria-pressed',selected);
      btn.dataset.alert=alert?F.alarm(alert).tone:'';
      btn.querySelector('small').textContent=alert&&view.kind==='unit'?F.alarm(alert).text:e.sub||e.ids?.length+' 架';
      if(e.ids)btn.title=e.ids.map(fmt).join(' · ');
      ring.querySelector('#arc'+i).classList.toggle('marked',selected);
    }
    $('pickHint').textContent=task?(choice?'添加 '+choice.label+' · '+actions.target(choice.type):'选择任务类型'):
      '已选 '+ids.length+' 架　'+(ids.map(fmt).join('  ')||'—');
    const warnings=ids.filter(id=>alerts.has(id)).sort((a,b)=>alerts.get(a).severity.localeCompare(alerts.get(b).severity));
    const warning=$('pickAlerts');
    warning.textContent=warnings.map(id=>fmt(id)+' '+F.alarm(alerts.get(id)).text).join(' · ');
    warning.dataset.tone=warnings.length?F.alarm(alerts.get(warnings[0])).tone:'';
    warning.hidden=task||!warnings.length;
    $('saveSet').disabled=!ids.length;
    $('wheelAll').textContent=full(view.ids)?'取消本组':'选本组';
    $('wheelDone').disabled=api.blocked||actions.locked()||session!==api.state.sessionId||(task&&(!choice||!actions.canAdd(choice.type)));
    const center=ring.querySelector('.centre');
    center.textContent=stack.length>1?'↶ 返回':task?choice?.label||'任务':ids.length+' 架';
  }
  function draw(){
    drag=null;
    const view=current(),opts=options(view),pages=Math.ceil(opts.length/7);
    view.page=Math.min(view.page,Math.max(0,pages-1));
    entries=opts.slice(view.page*7,view.page*7+7);
    $('wheelTitle').textContent=view.label;
    $('wheelBack').disabled=stack.length===1;
    $('wheelOrigin').textContent=task?'任务图 · 新节点':api.demo?'演练标签 · 非 UE 机型':'UE 回传机型';
    $('wheelPages').hidden=pages<2;
    $('wheelPages').querySelector('span').textContent=(view.page+1)+' / '+pages;
    $('wheelOps').hidden=task;
    $('wheelDone').textContent=task?'添加节点':'确认选取';
    $('wheelHelp').textContent=!entries.length?'暂无分组，可返回上一级。':({
      root:'按机型或分队进入单机层，按机号可直接多选。',unit:'点按切换，沿外圈划过可连续勾选或取消。',
      action:'确认后加入草稿，不会立即执行。',types:'点击机型选择具体飞机，沿外圈可整类勾选。',
      squads:'点击分队查看成员，沿外圈可整队勾选。'
    }[view.kind]||'点击扇区替换当前勾选，确认后应用。');
    if(view.homogeneous)$('wheelHelp').textContent='本组只有一种机型，已展开机号。体验其他机型请在「实验设置」切换到混合机型演练。';
    const n=entries.length,step=Math.PI*2/n;
    const xy=(r,a)=>[200+Math.sin(a)*r,200-Math.cos(a)*r].join(',');
    const path=(i,r,R)=>{
      const a=(i-.5)*step+.009,b=(i+.5)*step-.009,large=n===1?1:0;
      return 'M'+xy(R,a)+'A'+R+' '+R+' 0 '+large+' 1 '+xy(R,b)+'L'+xy(r,b)+'A'+r+' '+r+' 0 '+large+' 0 '+xy(r,a)+'Z';
    };
    // Only computed coordinates go into the SVG. Telemetry labels use textContent.
    ring.innerHTML='<svg viewBox="0 0 400 400" aria-hidden="true">'+entries.map((_,i)=>
      '<g id="arc'+i+'"><path d="'+path(i,78,178)+'"/><path class="rim" d="'+path(i,181,198)+'"/></g>').join('')+'</svg>';
    entries.forEach((e,i)=>{
      const b=document.createElement('button');b.dataset.index=i;
      const angle=i*step;b.style.left=(50+32*Math.sin(angle))+'%';b.style.top=(50-32*Math.cos(angle))+'%';
      const text=document.createElement('span');text.textContent=e.label;b.append(text,document.createElement('small'));
      if(view.kind==='types'){
        const symbols={
          '多旋翼':'M6 5L22 21M22 5L6 21M10 5a4 4 0 1 0 0 .1M26 5a4 4 0 1 0 0 .1M10 21a4 4 0 1 0 0 .1M26 21a4 4 0 1 0 0 .1',
          '固定翼':'M14 1L17 9 27 15 27 18 17 15 16 21 20 24 8 24 12 21 11 15 1 18 1 15 11 9Z',
          '复合翼':'M14 2L17 10 26 13 26 16 16 15 16 21 20 24 8 24 12 21 12 15 2 16 2 13 11 10Z M6 6V21M22 6V21 M3 6H9M19 6H25 M3 21H9M19 21H25'
        };
        if(Object.hasOwn(symbols,e.label))b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 28 26" aria-hidden="true"><path d="'+symbols[e.label]+'"/></svg>');
      }
      b.disabled=e.ids?.length===0;b.onclick=()=>select(e);ring.append(b);
    });
    const center=document.createElement('button');center.className='centre';center.onclick=back;
    center.disabled=stack.length===1;ring.append(center);
    refresh();log('wheel',{action:view.kind,page:view.page});
  }
  function locate(e){
    const box=ring.getBoundingClientRect(),x=(e.clientX-box.left)/box.width-.5,y=(e.clientY-box.top)/box.height-.5;
    return {r:Math.hypot(x,y),angle:Math.atan2(x,-y)};
  }
  const sector=a=>((Math.round(a*entries.length/(2*Math.PI))%entries.length)+entries.length)%entries.length;
  function sweep(a){
    const i=sector(a),entry=entries[i];
    if(!entry?.ids?.length||drag.seen.has(i))return;
    drag.seen.add(i);mark(entry.ids,drag.on);
  }
  ring.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||!entries.length)return;
    const {r,angle}=locate(e);
    if(r<.194||r>.51)return;
    const entry=entries[sector(angle)];
    const stroke=r>=.424&&['unit','types','squads'].includes(current().kind);
    drag={id:e.pointerId,stroke,angle,on:!full(entry.ids),seen:new Set(),start:new Set(shortlist)};
    ring.setPointerCapture(e.pointerId);
    log('wheelInput',{action:current().kind,gesture:stroke?'sweep':'tap',entry:entry.label});
    if(stroke){sweep(angle);refresh();render();}
  };
  ring.onpointermove=e=>{
    if(drag?.id!==e.pointerId||!drag.stroke)return;
    const {r,angle}=locate(e);
    if(r<.34||r>.65){drag.angle=null;return;}
    const prev=drag.angle??angle,delta=Math.atan2(Math.sin(angle-prev),Math.cos(angle-prev));
    const count=Math.max(1,Math.ceil(Math.abs(delta)*entries.length/Math.PI)),before=drag.seen.size;
    for(let j=1;j<=count;j++)sweep(prev+delta*j/count);
    drag.angle=angle;
    if(before!==drag.seen.size){refresh();render();}
  };
  ring.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    const {r,angle}=locate(e),d=drag;drag=null;
    if(!d.stroke&&r>.19&&r<.52)select(entries[sector(angle)]);
  };
  ring.onpointercancel=()=>{if(drag){shortlist=drag.start;drag=null;refresh();render();}};
  $('wheelPrev').onclick=()=>{current().page--;if(current().page<0)current().page=Math.ceil(options(current()).length/7)-1;draw();};
  $('wheelNext').onclick=()=>{current().page=(current().page+1)%Math.ceil(options(current()).length/7);draw();};
  $('wheelBack').onclick=back;
  $('wheelInvert').onclick=()=>{shortlist=new Set(scope.filter(id=>!shortlist.has(id)));refresh();render();};
  $('wheelClear').onclick=()=>{shortlist.clear();refresh();render();};
  $('wheelAll').onclick=()=>{const ids=current().ids;mark(ids,!full(ids));refresh();render();};
  $('saveSet').onclick=()=>{actions.save(ordered());stack=[stack[0],{kind:'saved',ids:scope,label:'收藏组',page:0}];draw();};
  $('wheelCancel').onclick=()=>dialog.close();
  $('wheelDone').onclick=()=>{
    if(api.blocked||actions.locked()||session!==api.state.sessionId)return;
    dialog.close();
    if(task)actions.add(choice.type);else actions.confirm(ordered());
  };
  dialog.onclose=()=>{drag=null;render();};
  function open(node=false){
    if(api.blocked||actions.locked()||dialog.open)return;
    task=node;choice=null;session=api.state.sessionId;scope=api.ids.slice();shortlist=new Set(api.members);
    stack=[{kind:task?'action':'root',ids:scope,label:task?'添加任务':'轮盘选机',page:0}];
    cache='';draw();dialog.showModal();render();
  }
  function update(group,warnings){
    fleet=group;alerts=warnings;
    if(!dialog.open)return;
    if(session!==api.state.sessionId||actions.locked()||scope.join()!==api.ids.join()){dialog.close();return;}
    const key=group.map(v=>[v.online,v.taskStatus,v.flightState,alerts.get(v.id)?.severity,alerts.get(v.id)?.type].join()).join();
    if(cache!==key&&current().kind==='state'&&!drag)draw();
    if(!drag)cache=key;
    refresh();
    if(!task)return ordered();
  }
  $('picker').onclick=$('chooseGroup').onclick=()=>open();
  $('taskWheel').onclick=()=>open(true);
  return {open,update};
}
