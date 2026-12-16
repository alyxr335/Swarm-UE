// SwarmCC Lab / UE station. Local metric terrain, projected from the existing DEM.
function stationMap(canvas,choose,trace){
  const ctx=canvas.getContext('2d'),bg=document.createElement('canvas');
  let dem,frame,group=[],focus,scope=[],paths=[],tracks={},centre,scale=1,w=0,h=0,stamp='',drag;
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const project=(x,y)=>[w/2+(x-centre.x)*scale,h/2+(centre.y-y)*scale];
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
        data[p]=32+shade;data[p+1]=61+shade;data[p+2]=69+shade*.7;data[p+3]=255;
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
  function fit(){
    if(!group.length)return;
    const xs=group.map(v=>v.xM),ys=group.map(v=>v.yM);
    const x=Math.min(...xs),y=Math.min(...ys),dx=Math.max(...xs)-x,dy=Math.max(...ys)-y;
    centre={x:x+dx/2+20,y:y+dy/2+12};
    scale=clamp(Math.min((w-80)/(dx+128),(h-80)/(dy+110)),.025,6);paint();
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
    for(const p of paths)line(p.map(pt=>project((pt.mapX/1600-.5)*frame.widthM,(.5-pt.mapY/1067)*frame.heightM)),'#ffd28b',2,[6,5]);
    for(const v of group)line((tracks[v.id]||[]).map(p=>project(...p)),'#8ffff9a6',2);
    for(const v of [...group].sort((a,b)=>Number(a.id===focus)-Number(b.id===focus))){
      const [x,y]=project(v.xM,v.yM),chosen=scope.includes(v.id);
      const color=!v.online?'#ff9e84':chosen?'#67f1cf':'#b5cfde';
      if(focus===v.id)dot(x,y,26,'#112431b3','#fff');
      dot(x,y,18,chosen?'#113937':'#122530',color);
      ctx.font='bold 15px Consolas';ctx.fillStyle=color;ctx.fillText(v.id.padStart(2,'0'),x,y+5);
      if(chosen){dot(x+14,y-14,7,color);line([[x+10,y-14],[x+13,y-11],[x+18,y-17]],'#103533',2);}
    }
  }
  function zoom(factor,x=w/2,y=h/2){
    if(!centre)return;
    const prev=scale;scale=clamp(scale*factor,.025,8);
    centre.x+=(x-w/2)*(1/prev-1/scale);centre.y-=(y-h/2)*(1/prev-1/scale);paint();
  }
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY);};
  canvas.onpointerdown=e=>{
    if(!centre||drag)return;
    canvas.setPointerCapture(e.pointerId);drag={x:e.offsetX,y:e.offsetY,start:{...centre},id:e.pointerId};
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const dx=e.offsetX-drag.x,dy=e.offsetY-drag.y;
    centre={x:drag.start.x-dx/scale,y:drag.start.y+dy/scale};
    paint();
  };
  canvas.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    const click=Math.hypot(drag.x-e.offsetX,drag.y-e.offsetY)<6;
    drag=null;paint();
    if(!click){trace('pan');return;}
    const dist=v=>{const [x,y]=project(v.xM,v.yM);return Math.hypot(x-e.offsetX,y-e.offsetY);};
    const v=[...group].sort((a,b)=>dist(a)-dist(b))[0];
    if(v&&dist(v)<=26)choose(v.id);
  };
  canvas.onpointercancel=()=>{drag=null;paint();};
  new ResizeObserver(()=>{
    w=canvas.clientWidth;h=canvas.clientHeight;
    canvas.width=w*Math.min(2,devicePixelRatio);canvas.height=h*Math.min(2,devicePixelRatio);
    fit();
  }).observe(canvas);
  return {fit,zoom,update(data){
    frame=data.frame;group=data.group;focus=data.focus;scope=data.scope;paths=data.paths;tracks=data.tracks;
    if(!centre||data.reset)fit();else paint();
  }};
}
