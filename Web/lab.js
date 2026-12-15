(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const types=[['多旋翼','电量','%'],['固定翼','空速','m/s'],['巡检车','车速','km/h'],['采样船','水温','°C'],['气象站','湿度','%'],['基站','负载','%'],['地面传感器','温度','°C']];
  const states={ok:'正常',lost:'离线',warn:'关注'};
  const data=Array.from({length:224},(_,i)=>({i,id:String(i+1).padStart(3,'0'),type:i%7,button:document.createElement('button')}));
  let paused=false,seq=0,active=0,samples=[],epoch=0;
  types.forEach(([name],i)=>$('type').add(new Option(name,String(i))));
  $('legend').textContent=types.map(([name],i)=>String.fromCharCode(65+i)+' '+name).join('　');
  for(const n of data){
    const b=n.button;b.append(document.createElement('span'),document.createElement('small'));
    b.onclick=()=>{active=n.i;render()};$('grid').append(b);
  }
  function render(){
    let count=0,errors=0;
    for(const n of data){
      const b=n.button,visible=(!$('type').value||n.type===+$('type').value)&&(!$('status').value||n.status===$('status').value)&&n.id.includes($('query').value.trim());
      b.hidden=!visible;if(!visible)continue;
      count++;if(n.status!=='ok')errors++;
      b.className=n.status;b.setAttribute('aria-pressed',String(active===n.i));
      b.firstChild.textContent=String.fromCharCode(65+n.type)+n.id;
      b.lastChild.textContent=n.status==='lost'?'×':(n.status==='warn'?'! ':'')+n.value;
      b.title=types[n.type][0]+' '+states[n.status];
    }
    $('total').textContent=count+' / '+data.length;$('counts').textContent='筛选内异常 '+errors;
    const n=data[active],[type,key,unit]=types[n.type];
    $('selected').textContent=String.fromCharCode(65+n.type)+n.id+' · '+type;
    $('detail').textContent=states[n.status]+'　'+key+' '+(n.status==='lost'?'未知':n.value+' '+unit)+(n.button.hidden?'（筛选外）':'');
  }
  function tick(){
    if(paused||document.hidden)return;
    const t=performance.now(),token=epoch;seq++;
    for(const n of data){
      const x=(n.i*19+Math.floor(seq/10))%127;
      n.status=x<3?'lost':x<14?'warn':'ok';
      n.value=Math.round(29+18*Math.sin(n.i+seq/10));
    }
    render();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(token!==epoch||document.hidden||paused)return;
      samples.push(performance.now()-t);if(samples.length>300)samples.shift();
      const sorted=[...samples].sort((a,b)=>a-b);
      $('perf').textContent='P95 '+sorted[Math.ceil(.95*sorted.length)-1].toFixed(1)+' ms';
      $('stats').textContent=samples.length+' 批 · 最大 '+sorted.at(-1).toFixed(1)+' ms';
    }));
  }
  for(const id of ['type','status','query'])$(id).oninput=render;
  $('pause').onclick=()=>{paused=!paused;epoch++;$('pause').textContent=paused?'继续更新':'暂停更新';if(!paused)tick()};
  $('reset').onclick=()=>{samples=[];epoch++;$('perf').textContent='采样中';$('stats').textContent='';tick()};
  document.onvisibilitychange=()=>{epoch++;if(!document.hidden)tick()};
  tick();setInterval(tick,200);
})();
