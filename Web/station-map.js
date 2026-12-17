// SwarmCC Lab / UE station. Local metric terrain, projected from the existing DEM.
function stationMap(canvas,choose,trace){
  const ctx=canvas.getContext('2d'),bg=document.createElement('canvas');
  let dem,frame,group=[],focus,scope=[],paths=[],tracks={},centre,scale=1,w=0,h=0,stamp='',drag;
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const project=(x,y)=>[w/2+(x-centre.x)*scale,h/2+(centre.y-y)*scale];
  let locator=null,origin=null;
  function locate(v){
    if(!v||!centre)return;
    if(!locator)origin={centre:{...centre},scale,fitted};
    locator=v;clearNearby();fitted=false;
    centre={x:v.xM,y:v.yM};scale=Math.max(.68,scale);paint();
  }
  function returnFromAlert(){
    if(!locator)return;
    ({centre,scale,fitted}=origin);locator=origin=null;paint();
  }
  fetch('assets/terrain-elevation.json').then(r=>r.json()).then(data=>{
    if(data.heights?.length!==data.width*data.height)throw Error();
    dem=data;paint();
  }).catch(()=>{dem=null;paint()});
  function background(){
    const key=[w,h,scale,centre.x,centre.y,frame.widthM,frame.heightM,!!dem].join();
    if(key===stamp)return;
    stamp=key;
    const q=Math.min(1,1000/w),bw=bg.width=Math.round(w*q),bh=bg.height=Math.round(h*q);
    const g=bg.getContext('2d');
    g.fillStyle='#14303a';g.fillRect(0,0,bw,bh);
    if(!dem)return;
    const {width:cols,height:rows,heights}=dem;
    const image=g.createImageData(bw,bh),data=image.data;
    for(let j=0;j<bh;j++){
      const v=(.5-(centre.y+(h/2-j/q)/scale)/frame.heightM)*(rows-1);
      const iy=Math.floor(v),fv=v-iy;
      for(let i=0;i<bw;i++){
        const u=(.5+(centre.x+(i/q-w/2)/scale)/frame.widthM)*(cols-1);
        const ix=Math.floor(u),fu=u-ix,k=iy*cols+ix,p=(j*bw+i)*4;
        if(ix<0||iy<0||ix>=cols-1||iy>=rows-1)continue;
        const a=heights[k],b=heights[k+1],c=heights[k+cols],d=heights[k+cols+1];
        const z=(a*(1-fu)+b*fu)*(1-fv)+(c*(1-fu)+d*fu)*fv;
        const band=Math.abs(z-5*Math.round(z/5));
        const shade=clamp((z-630)*.55,-22,26)+Math.max(0,1-band/.27)*19;
        data[p]=42+shade;data[p+1]=47+shade;data[p+2]=50+shade;data[p+3]=255;
      }
    }
    g.putImageData(image,0,0);
  }
  function line(points,color,width=1,dash=[]){
    ctx.beginPath();ctx.setLineDash(dash);
    for(const [x,y] of points)ctx.lineTo(x,y);
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();ctx.setLineDash([]);
  }
  function dot(x,y,r,fill,stroke){
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=fill;ctx.fill();
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=2.5;ctx.stroke();}
  }
  function fit(includeRoutes=false){
    clearNearby();
    if(!group.length||!w||!h)return;
    fitted=!includeRoutes;
    const xs=group.map(v=>v.xM),ys=group.map(v=>v.yM);
    if(includeRoutes)for(const route of ui.routes)for(const p of route.points){
      xs.push((p.mapX/1600-.5)*frame.widthM);ys.push((.5-p.mapY/1067)*frame.heightM);
    }
    const x=Math.min(...xs),y=Math.min(...ys),dx=Math.max(...xs)-x,dy=Math.max(...ys)-y;
    centre={x:x+dx/2+20,y:y+dy/2+12};
    scale=clamp(Math.min((w-80)/(dx+128),(h-(group.length>7?114:80))/(dy+110)),.025,6);paint();
  }
  function paint(){
    if(!centre||!frame||!w||!h)return;
    const dpr=Math.min(2,devicePixelRatio);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#0f222d';ctx.fillRect(0,0,w,h);
    if(!drag)background();
    if(bg.width)ctx.drawImage(bg,drag?(drag.start.x-centre.x)*scale:0,drag?(centre.y-drag.start.y)*scale:0,w,h);
    const step=[5,10,25,50,100,200,500,1000,2000,5000].find(n=>n*scale>=70)||5000;
    const gap=step*scale,[ox,oy]=project(0,0);
    for(let x=(ox%gap+gap)%gap;x<w;x+=gap)line([[x,0],[x,h]],'#d3f1fd1c');
    for(let y=(oy%gap+gap)%gap;y<h;y+=gap)line([[0,y],[w,y]],'#d3f1fd1c');
    ctx.textAlign='right';ctx.font='13px Segoe UI';ctx.fillStyle='#c4dce0';
    ctx.fillText((dem?'DEM':'无地形')+'  ·  '+step+' m',w-21,h-28);
    line([[w-20-gap,h-22],[w-20-gap,h-18],[w-20,h-18],[w-20,h-22]],'#c4dce0',2);
    ctx.textAlign='center';ctx.fillText('N',w-36,28);
    line([[w-42,48],[w-36,34],[w-30,48]],'#d3fefa',2);
    const F=StationFlow;
    const auto=F.level(scale,previous);
    previous=auto;
    const level=ui.density==='auto'?auto:ui.density;
    ui.onLevel(level);
    const xy=p=>project((p.mapX/1600-.5)*frame.widthM,(.5-p.mapY/1067)*frame.heightM);
    const far=level==='group',near=level==='vehicle';
    const compact=ui.bulk&&!near;
    const active=ui.routes.find(n=>n.id===ui.active);
    handles=[];
    for(const p of paths)line(p.map(xy),'#e9eced',2,[6,5]);
    const drawn=new Set();
    for(const n of [...ui.routes].sort((a,b)=>Number(a===active)-Number(b===active))){
      const selected=n===active&&!far,clr=F.signal(n.status).color;
      const secondary=compact&&!selected&&!n.vehicleIds.includes(focus)&&!n.vehicleIds.some(id=>ui.alerts.has(id));
      const muted=secondary||ui.quiet&&!selected&&!n.vehicleIds.includes(focus)&&n.status!=='running';
      ctx.globalAlpha=muted?.36:1;
      const pts=n.points.map(xy);
      if(selected&&ui.tool==='draw')handles=pts;
      if(selected&&drag?.mode==='move')pts[drag.index]=[drag.u,drag.v];
      // Preserve endpoints and distinct branches while dropping minor bends at small scales.
      let prev=pts[0];
      for(let i=1;i<pts.length;i++){
        const p=pts[i];
        if(far&&!selected&&i+1<pts.length&&Math.hypot(p[0]-prev[0],p[1]-prev[1])<20)continue;
        const key=[...prev,...p].map(Math.round).join();
        if(!far||selected||!drawn.has(key)){
          ctx.lineDashOffset=n.status==='running'?-performance.now()/78:0;
          line([prev,p],clr,selected?3:2,n.status==='completed'?[]:[9,5]);
          ctx.lineDashOffset=0;
          drawn.add(key);
        }
        prev=p;
      }
      if(pts.length&&!['completed','stopped','failed'].includes(n.status)){
        for(const v of group.filter(v=>n.vehicleIds.includes(v.id)&&ui.teams[v.id]===n.id)){
          line([project(v.xM,v.yM),pts[0]],clr+'aa',1,[3,5]);
        }
      }
      pts.forEach(([x,y],i)=>{
        if(far||muted)return;
        const label=selected||i===pts.length-1;
        dot(x,y,label?10:4,'#0c222b',clr);
        if(label){
          ctx.font='bold 12px Consolas';ctx.fillStyle=clr;
          ctx.fillText(selected?i+1:n.id,x,y+4);
        }
      });
    }
    ctx.globalAlpha=1;
    const items=group.map(v=>{
      const [x,y]=project(v.xM,v.yM),team=ui.teams[v.id];
      if((near&&!ui.quiet)||!compact&&ui.moving.includes(v.id)||v.id===focus||ui.alerts.has(v.id)||active?.vehicleIds.includes(v.id))
        line((tracks[v.id]||[]).map(p=>project(...p)),'#cbd1d586',2);
      return {...v,x,y,parent:team?'任务群':'待命',team:compact&&team?('组 '+(1+Math.floor(group.indexOf(v)/5))):team||v.squadId||'待命'};
    });
    const seen=new Set(),markers=[];
    const reserved=[...items.filter(v=>!compact||v.id===focus||ui.alerts.has(v.id)).map(v=>[v.x,v.y,23,23]),...handles.map(([x,y])=>[x,y,14,14])];
    function labelAt(x,y,text,clr,size,offset,fill){
      ctx.font='bold '+size+'px "Segoe UI","Microsoft YaHei"';
      const width=ctx.measureText(text).width/2+9;
      const opts=[[0,offset],[width+26,0],[-width-26,0],[0,-offset],[width+22,28],[-width-22,28],
        [width+22,-28],[-width-22,-28],[0,offset*2],[0,-offset*2],
        [width+46,0],[-width-46,0],[width+46,-44],[-width-46,-44],[width+46,44],[-width-46,44]];
      if(compact)for(const dx of [width+85,width+125,width+165])for(const dy of [0,35,-35]){
        opts.push([dx,dy],[-dx,dy]);
      }
      let pos;
      for(const [dx,dy] of opts){
        const u=x+dx,v=y+dy;
        if(u<width||u>w-width||v<13||v>h-20||(u<540&&v<65))continue;
        if(!reserved.some(([a,b,c,d])=>Math.abs(u-a)<width+c&&Math.abs(v-b)<12+d)){
          pos=[u,v];break;
        }
      }
      const [u,v]=pos||[x,y+offset];
      if(Math.hypot(u-x,v-y)>40)line([[x,y],[u,v]],(fill||clr)+'a0');
      reserved.push([u,v,width,12]);tag(u,v,text,clr,size,fill);
      return {x:u,y:v,half:width};
    }
    hits=[];
    const single=(v,forced=false)=>{
      if(seen.has(v.id))return;
      seen.add(v.id);
      const alert=ui.alerts.get(v.id);
      let {x,y}=v;
      if(x<-22||y<-22||x>w+22||y>h+22)return;
      // Fan out overlapping markers. A leader points back to the true map position.
      const clear=(a,b)=>!markers.some(p=>Math.hypot(p.x-a,p.y-b)<41)&&
        !hits.some(p=>p.half&&Math.abs(p.x-a)<p.half+19&&Math.abs(p.y-b)<33);
      if(!clear(x,y)){
        for(let i=0;i<36;i++){
          const r=48+43*Math.floor(i/12),a=x+r*Math.cos(i*Math.PI/6),b=y+r*Math.sin(i*Math.PI/6);
          if(clear(a,b)&&a>22&&a<w-22&&b>65&&b<h-25){
            line([[x,y],[a,b]],'#b1d7e696',1);x=a;y=b;
            reserved.push([a,b,22,22]);break;
          }
        }
      }
      markers.push({x,y});
      const chosen=scope.includes(v.id),clr=alert?F.alarm(alert).color:chosen?'#ffffff':'#c6cbcc';
      const r=forced?13:17;
      if(focus===v.id)dot(x,y,r+5,'#112431b3','#fff');
      dot(x,y,r,chosen?'#414749':'#171a1c',clr);
      ctx.font='bold 14px Consolas';ctx.fillStyle=clr;ctx.fillText(v.id.padStart(2,'0'),x,y+5);
      if(chosen){dot(x+r-3,y-r+3,7,'#ffffff');line([[x+r-7,y-r+3],[x+r-4,y-r+6],[x+r+1,y-r]],'#103533',2);}
      if(alert||near&&(!ui.quiet||v.id===focus||active?.vehicleIds.includes(v.id))){
        const label=alert?F.alarm(alert).text+(!v.online?' · 最后位置':''):(ui.teams[v.id]?v.team+' · ':'')+Math.round(v.batteryPct)+'% '+Math.round(v.aglM)+' m';
        labelAt(x,y,label,alert?'#16191a':'#e9eced',12,r+20,alert?clr:null);
      }
      hits.push({x,y,r:r+5,ids:[v.id]});
    };
    const sets=F.clusters(items,level);
    for(const {items:list,key} of sets){
      if(list.length===1)continue;
      const xs=list.map(v=>v.x),ys=list.map(v=>v.y);
      const x=xs.reduce((a,b)=>a+b)/list.length,y=ys.reduce((a,b)=>a+b)/list.length;
      const r=Math.max(...list.map(v=>Math.hypot(x-v.x,y-v.y)))+15;
      const clr='#e9eced';
      ctx.setLineDash([5,5]);dot(x,y,r,clr+'10',clr+'68');ctx.setLineDash([]);
      const warns=list.map(v=>ui.alerts.get(v.id)).filter(Boolean).sort((a,b)=>a.severity.localeCompare(b.severity));
      const count=list.filter(v=>scope.includes(v.id)).length;
      // The same five-member bank can span two distant parts of the map.
      const ids=list.map(v=>Number(v.id)).sort((a,b)=>a-b);
      const range=ids.at(-1)-ids[0]===ids.length-1?ids[0]+'–'+ids.at(-1):ids.join('/');
      const caption=compact&&!far?'U'+range:key+' ×'+list.length;
      const label=caption+(compact?' · '+Math.round(list.reduce((s,v)=>s+(v.progressPct||0),0)/list.length)+'%':count?'  ✓'+count:'')+(warns.length?'  '+warns[0].severity+' !'+warns.length+' '+F.breakdown(warns):'');
      const tagHit=labelAt(x,y,label,warns.length?'#16191a':clr,14,-40,warns.length?F.alarm(warns[0]).color:null);
      hits.push({x,y,r:18,ids:list.map(v=>v.id)},{...tagHit,r:19,ids:list.map(v=>v.id)});
    }
    for(const s of sets)if(s.items.length===1)single(s.items[0]);
    for(const v of items)if(ui.alerts.has(v.id)||v.id===focus||(!far&&ui.expanded.includes(v.id)))single(v,true);
    // Keep editable points above telemetry at the same position.
    handles.forEach(([x,y],i)=>{
      dot(x,y,10,'#0c222b',F.palette.neutral);ctx.fillStyle=F.palette.neutral;ctx.font='bold 12px Consolas';ctx.fillText(i+1,x,y+4);
    });
    if(locator){
      const [x,y]=project(locator.xM,locator.yM);
      ctx.setLineDash([6,4]);dot(x,y,33,'#ffffff0c','#ffffff');ctx.setLineDash([]);
      if(!group.some(v=>v.id===locator.id)){
        dot(x,y,19,'#171a1c','#fff');ctx.fillStyle='#fff';ctx.font='bold 14px Consolas';
        ctx.fillText(locator.id.padStart(2,'0'),x,y+5);
      }
    }
    if(drag?.mode==='box'){
      ctx.fillStyle='#ffffff30';ctx.fillRect(drag.x,drag.y,drag.u-drag.x,drag.v-drag.y);
      ctx.strokeStyle='#ffffff';ctx.strokeRect(drag.x,drag.y,drag.u-drag.x,drag.v-drag.y);
    }
  }
  function tag(x,y,label,color,size=12,fill){
    ctx.font='bold '+size+'px "Segoe UI","Microsoft YaHei"';
    const width=ctx.measureText(label).width+14;
    ctx.fillStyle=fill||'#111416ef';ctx.fillRect(x-width/2,y-size/2-5,width,size+10);
    ctx.fillStyle=color;ctx.fillText(label,x,y+size*.35);
  }
  let ui,previous,hits=[],handles=[],timer,lastTap,fitted=true;
  const radius=105,ring=document.getElementById('nearbyRing'),result=document.getElementById('nearbyResult');
  let hideTimer;
  function clearNearby(){
    clearTimeout(hideTimer);ring.hidden=result.hidden=true;lastTap=null;
  }
  function showNearby(x,y,count){
    const diameter=radius*2;
    ring.style.cssText='left:'+(x-radius)+'px;top:'+(y-radius)+'px;width:'+diameter+'px;height:'+diameter+'px';
    result.textContent='附近已选 '+count+' 架 · 半径约 '+Math.round(radius/scale)+' m';
    ring.hidden=result.hidden=false;
    const left=clamp(x-result.offsetWidth/2,5,w-result.offsetWidth-5);
    const top=y>radius+88?y-radius-result.offsetHeight-5:y+radius+5;
    result.style.cssText='left:'+left+'px;top:'+clamp(top,53,h-result.offsetHeight-43)+'px';
    hideTimer=setTimeout(clearNearby,1900);
  }
  function zoom(factor,x=w/2,y=h/2){
    if(!centre||drag)return;
    clearNearby();
    fitted=false;
    const prev=scale;scale=clamp(scale*factor,.025,8);
    centre.x+=(x-w/2)*(1/prev-1/scale);centre.y-=(y-h/2)*(1/prev-1/scale);paint();
  }
  const hit=(x,y)=>[...hits].reverse().find(v=>v.half?Math.abs(v.x-x)<=v.half&&Math.abs(v.y-y)<16:Math.hypot(v.x-x,v.y-y)<=v.r);
  const handle=e=>handles.findIndex(([x,y])=>Math.hypot(x-e.offsetX,y-e.offsetY)<=12);
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY);};
  canvas.oncontextmenu=e=>{e.preventDefault();const i=handle(e);if(i>=0)ui.edit('remove',i);};
  canvas.onpointerdown=e=>{
    if(!centre||drag||e.button===2)return;
    if(!ring.hidden)clearNearby();
    const index=handle(e),x=e.offsetX,y=e.offsetY;
    const mode=e.button===1?'pan':ui.tool==='draw'&&hit(x,y)?'switch':index>=0?'move':ui.tool;
    canvas.setPointerCapture(e.pointerId);
    drag={x,y,u:x,v:y,start:{...centre},id:e.pointerId,mode,index,hit:hit(x,y),active:ui.active};
    if(['pan','pick'].includes(mode))timer=setTimeout(()=>{
      if(drag&&!drag.moved){drag.mode='box';canvas.style.cursor='crosshair';}
    },430);
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const dx=e.offsetX-drag.x,dy=e.offsetY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<5)return;
    drag.moved=true;drag.u=e.offsetX;drag.v=e.offsetY;
    if(['pan','pick','draw'].includes(drag.mode)){
      fitted=false;
      centre={x:drag.start.x-dx/scale,y:drag.start.y+dy/scale};
    }
    paint();
  };
  canvas.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    const d=drag,x=e.offsetX,y=e.offsetY;
    clearTimeout(timer);drag=null;paint();
    if(d.mode==='box'){
      const list=group.filter(v=>{
        const [u,t]=project(v.xM,v.yM);
        return (u-d.x)*(u-x)<=0&&(t-d.y)*(t-y)<=0;
      });
      ui.pick(list.map(v=>v.id),e.shiftKey?'add':'replace');return;
    }
    if(d.mode==='switch'&&!d.moved){if(d.hit.ids.length>1||ui.far())zoom(2,x,y);else ui.switchRoute(d.hit.ids);return;}
    if(d.mode==='draw'&&!d.moved&&ui.far()){zoom(2,x,y);return;}
    if(d.mode==='move'||(d.mode==='draw'&&!d.moved)){
      if(d.active===ui.active&&(d.mode!=='move'||d.moved))
        ui.edit(d.mode,d.index,centre.x+(x-w/2)/scale,centre.y-(y-h/2)/scale);
      return;
    }
    if(d.moved){lastTap=null;trace('pan');return;}
    const ids=d.hit?.ids;
    if(!ids){lastTap=null;return;}
    const now=performance.now();
    if(ids.length===1&&lastTap&&now-lastTap.time<350&&lastTap.ids===ids.join()&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey){
      const nearby=group.filter(v=>{const [u,t]=project(v.xM,v.yM);return ids.includes(v.id)||Math.hypot(x-u,y-t)<=radius;}).map(v=>v.id);
      if(ui.pick(nearby,'replace'))showNearby(x,y,nearby.length);
      lastTap=null;return;
    }
    lastTap={ids:ids.join(),time:now};
    if(e.shiftKey||e.ctrlKey||e.metaKey)ui.pick(ids,'toggle');
    else if(d.mode==='pick')ui.pick(ids,'replace');
    else if(ids.length>1){ui.expand(ids);zoom(2,x,y);}
    else choose(ids[0]);
  };
  canvas.onpointercancel=()=>{clearTimeout(timer);drag=null;paint();};
  new ResizeObserver(()=>{
    w=canvas.clientWidth;h=canvas.clientHeight;
    canvas.width=w*Math.min(2,devicePixelRatio);canvas.height=h*Math.min(2,devicePixelRatio);
    if(centre&&!fitted)paint();else fit();
  }).observe(canvas);
  return {fit,zoom,locate,returnFromAlert,update(data){
    if(ui&&(data.reset||ui.tool!==data.ui.tool||ui.density!==data.ui.density||ui.page!==data.ui.page||ui.locked!==data.ui.locked))clearNearby();
    frame=data.frame;group=data.group;focus=data.focus;scope=data.scope;paths=data.paths;tracks=data.tracks;ui=data.ui;
    canvas.style.cursor=ui.tool==='pan'?'grab':ui.tool==='pick'?'pointer':'crosshair';
    if(!centre||data.reset)fit();else paint();
  }};
}
