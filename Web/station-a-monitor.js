// SwarmCC Lab / UE station. An optional low-rate JPEG monitor, independent of the native UE viewport.
function openStationMonitor(getState,onSelect,onClose){
  const win=window.open('','_blank','popup,width=1050,height=570');
  if(!win)return null;
  const doc=win.document;
  doc.title='SwarmCC · 主次画面';
  const style=doc.createElement('style');
  style.textContent='body{background:#08141e;color:white;font:16px Microsoft YaHei;margin:0;padding:8px;box-sizing:border-box;height:100vh;display:grid;grid-template:30px repeat(3,1fr)/3fr 1fr;gap:6px}header{grid-column:span 2;color:#9acac7}button{background:#132331;border:1px solid #30485b;position:relative;overflow:hidden;cursor:pointer;color:white}button:first-of-type{grid-row:span 3;border-color:#60eed2}img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}span{position:absolute;top:6px;left:6px;font:15px Consolas,Microsoft YaHei;background:#0a192be0;padding:6px 9px}';
  doc.head.append(style);
  const header=doc.createElement('header');
  header.textContent='UE 主次监看　·　低帧率预览　·　点缩略图切换机载画面';
  doc.body.append(header);
  const tiles=Array.from({length:4},()=>{
    const tile=doc.createElement('button'),img=doc.createElement('img'),label=doc.createElement('span');
    img.hidden=true;tile.append(img,label);doc.body.append(tile);
    return {tile,img,label};
  });
  let stopped=false,timer;
  function clear(t){
    t.img.hidden=true;
    if(t.url)URL.revokeObjectURL(t.url);
    t.url=null;
  }
  async function update(t,id,session){
    if(t.id!==id)clear(t);
    t.id=id;t.tile.onclick=()=>onSelect(id);
    const name='U'+id.padStart(2,'0');
    if(t.img.hidden)t.label.textContent=name+' · 等待画面';
    try{
      const r=await fetch('/api/frame?camera='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(1500)});
      const current=getState(),at=Number(r.headers.get('X-Captured-At'));
      const v=current?.vehicles.find(v=>v.id===id);
      if(!r.ok||r.headers.get('X-Session-Id')!==session||r.headers.get('X-Vehicle-Id')!==id||
         current?.sessionId!==session||!at||current.serverTime-at>2300||v?.videoFrozen||!Station.online(current,v))throw Error();
      const blob=await r.blob();
      if(stopped||win.closed)return;
      clear(t);t.url=URL.createObjectURL(blob);t.img.src=t.url;await t.img.decode();
      t.img.hidden=false;t.label.textContent=name+' · '+new Date(at).toLocaleTimeString('zh-CN');
    }catch{clear(t);t.label.textContent=name+' · 暂无新帧';}
  }
  async function tick(){
    const s=getState();
    if(stopped||win.closed)return;
    if(s){
      const order=[s.selectedVehicleId,...s.channels.filter(id=>id!==s.selectedVehicleId)].slice(0,4);
      await Promise.all(tiles.map((t,i)=>update(t,order[i],s.sessionId)));
    }else for(const t of tiles){clear(t);t.label.textContent='UE 未连接';}
    if(!stopped)timer=setTimeout(tick,420);
  }
  win.addEventListener('pagehide',()=>{stopped=true;clearTimeout(timer);tiles.forEach(clear);onClose();},{once:true});
  tick();return win;
}
