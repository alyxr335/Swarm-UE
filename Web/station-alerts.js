// Read-only alert index. Local and full-scene counts refer to unique aircraft.
function stationAlerts($,onLocate){
  const F=StationFlow,dialog=$('alarmDialog');
  let all=[],local=[],scope='local',stale=true,last='';
  function draw(){
    const rows=scope==='local'?local:all;
    $('localAlarms').textContent='本组 '+local.length+' 架';
    $('allAlarms').textContent='全场 '+all.length+' 架';
    $('localAlarms').setAttribute('aria-pressed',scope==='local');
    $('allAlarms').setAttribute('aria-pressed',scope==='all');
    $('alarmHint').textContent=stale?'连接中断 · 上次回传，暂不可定位':
      rows.length?'按飞机合并，优先显示高等级。定位只移动下屏地图，不改变上屏或指令对象。':
      all.length?'本组没有告警。切换到「全场」查看其他机组。':'没有未确认的告警。';
    const sig=JSON.stringify([stale,scope,rows]);
    if(sig===last)return;
    last=sig;
    $('alarmRows').replaceChildren(...rows.map(row=>{
      const line=document.createElement('article');
      const info=document.createElement('div'),unit=document.createElement('b'),badge=document.createElement('span');
      unit.textContent='U'+row.id.padStart(2,'0')+'　'+(row.inside?'本组':'组外')+' · '+row.team+'　';
      badge.dataset.tone=row.tone;badge.textContent=row.text;
      info.append(unit,badge);
      for(const text of row.details){
        const desc=document.createElement('p');desc.textContent=text;info.append(desc);
      }
      const locate=document.createElement('button');
      locate.textContent=row.online?'地图定位':'最后位置';
      locate.disabled=stale||!row.valid;
      locate.onclick=()=>{dialog.close();onLocate(row.id);};
      line.append(info,locate);return line;
    }));
  }
  $('alarms').onclick=()=>{scope=local.length||!all.length?'local':'all';draw();dialog.showModal();};
  $('localAlarms').onclick=()=>{scope='local';draw();};
  $('allAlarms').onclick=()=>{scope='all';draw();};
  return (state,ids,offline)=>{
    stale=offline;
    if(!offline){
      const vehicles=state.vehicles.map(v=>({...v,online:Station.online(state,v)}));
      const notices=state.alerts||[],byId=F.alerts(vehicles,notices);
      all=vehicles.filter(v=>byId.has(v.id)).map(v=>{
        const a=byId.get(v.id),badge=F.alarm(a);
        const details=notices.filter(e=>!e.acknowledged&&e.vehicleId===v.id)
          .map(e=>e.severity+' · '+(e.message||F.alarm(e).text));
        if(!v.online)details.unshift('本地判定 · 当前状态未知，仅保留最后位置');
        return {id:v.id,team:v.squadId||v.groupId||'未分队',inside:ids.includes(v.id),online:v.online,
          valid:Number.isFinite(v.xM)&&Number.isFinite(v.yM),severity:a.severity,text:badge.text,tone:badge.tone,details};
      }).sort((a,b)=>a.severity.localeCompare(b.severity)||Number(a.id)-Number(b.id));
      local=all.filter(row=>row.inside);
    }
    $('alarmCount').textContent=stale?'—':all.length;
    $('alarms').dataset.tone=stale?'':local[0]?.tone||'';
    $('alarms').title='全场 '+all.length+' 架有告警，本组 '+local.length+' 架';
    if(dialog.open)draw();
  };
}
