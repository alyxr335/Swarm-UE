// Orthographic study illustration. Cached scenery and a separate dynamic overlay.
function studyScene(canvas) {
  const bg=document.createElement('canvas');
  let key='',lastScene=null,w,h,scale,ctx;
  const point=(x,y)=>[x*w+(y-.5)*w*.065,y*h];
  function path(points,fill,stroke,width=1) {
    ctx.beginPath();
    for (const [x,y] of points) ctx.lineTo(x,y);
    if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill();}
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}
  }
  function dot(x,y,r,color) {
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  }
  function builtin(c) {
    const rand=Study.random(930+c.task);
    ctx.fillStyle='#607f72';ctx.fillRect(0,0,w,h);
    const road=(a,b,size)=>{
      for(const [color,t] of [['#9baca2',size+4],['#485864',size],['#b3bdac',1]]) {
        if(t===1)ctx.setLineDash([5,8]);
        path([a,b],null,color,t);
        ctx.setLineDash([]);
      }
    };
    const cols=Math.max(6,Math.round(w/115)), rows=Math.max(4,Math.round(h/90));
    for(let y=0;y<=rows;y++)road(point(-.1,y/rows),point(1.1,y/rows),10);
    for(let x=0;x<=cols;x++)road(point(x/cols,-.1),point(x/cols,1.1),12);
    function block(x,y,a,b,z) {
      const dx=b*w/h*.065;
      const p=[[x,y],[x+a,y],[x+a+dx,y+b],[x+dx,y+b]];
      const top=p.map(([u,v])=>[u-3,v-z]);
      path([...p.slice(1),[x+a*.6,y+b+z*.52],[x-z*.76,y+b+z*.52],[x-z*.76,y+z*.52]],'#192e3e70');
      path([top[2],top[3],p[3],p[2]],'#576879');
      path([top[1],top[2],p[2],p[1]],'#354d60');
      for(let i=5;i<z;i+=6)path([[x+dx-2,y+b-i],[x+a+dx-3,y+b-i]],null,'#304b5a',2);
      path(top,rand()>.5?'#b5bdb0':'#93a7a5','#d1d5c6',1);
      ctx.fillStyle='#667e7c';ctx.fillRect(x+3,y-z+3,a*.34,b*.38);
    }
    for(let j=0;j<rows;j++)for(let i=-1;i<=cols;i++){
      const [x,y]=point(i/cols,j/rows),sx=w/cols,sy=h/rows;
      for(let k=0;k<14;k++){
        const u=x+11+rand()*(sx-21),v=y+10+rand()*(sy-19),r=2+rand()*4;
        dot(u-2,v+3,r+1,'#365452');dot(u,v,r,'#497060');dot(u+1,v-2,r*.72,'#789962');
      }
      if((c.task===1 && j%2===1)||(c.task===3 && i%2===1)) {
        const [u,v]=point((i+1)/cols,(j+1)/rows);
        path([[x+11,y+9],[x+sx-8,y+9],[u-11,v-9],[u-sx+8,v-9]],c.task===1?'#a7a56a':'#728f6b');
        for(let s=14;s<sy-9;s+=6)path([[x+13,y+s],[x+sx-11,y+s]],null,'#d8db9188',2);
      } else {
        for(let k=0;k<3;k++) {
          const u=rand(),z=7+rand()*28;
          if(k<c.density && u<.84)block(x+11+k*(sx-20)/3,y+sy*.32,(sx-21)*.27,sy*.42,z);
        }
      }
    }
    if(c.task===0||c.task===2) {
      const river=x=>h*(.5+.046*Math.sin(5*x-.7));
      const line=Array.from({length:90},(_,i)=>[(i-1)*w/87,river((i-1)/87)]);
      const depth=h*(c.task===0?.21:.29);
      for(const [color,t] of [['#b0b5a0',depth+12],['#335361',depth+5],['#277891',depth]])path(line,null,color,t);
      for(let i=0;i<290;i++){
        const x=rand(),y=river(x)+(rand()-.5)*depth*.95;
        path([[x*w,y],[x*w+rand()*40,y-1]],null,'#90dbec55',1);
      }
      if(c.task===0)for(const x of [.26,.7]){
        const y=river(x),p=[x*w-13,y-depth*.5-14],q=[x*w+13,y+depth*.5+14];
        path([p,[q[0]-6,q[1]+4]],null,'#122e3d99',33);road(p,q,24);
        for(const k of [-1,1])path([[p[0]+11*k,p[1]],[q[0]+11*k,q[1]]],null,'#e8c78e',2);
      }
    } else road(point(.5,0),point(.5,1),22);
  }
  // Lab footprint layer: centre-origin metres, east/right, north/up.
  // Keep the fitted map undistorted. Aircraft slots still belong to the script.
  function footprint(scene) {
    const map=scene.labPreview,rand=Study.random(scene.seed);
    const s=Math.min(w/map.widthM,h/map.heightM);
    ctx.fillStyle='#223c3a';ctx.fillRect(0,0,w,h);
    ctx.save();
    ctx.translate(w/2,h/2);
    ctx.scale(s,s);
    ctx.beginPath();ctx.rect(-map.widthM/2,-map.heightM/2,map.widthM,map.heightM);ctx.clip();
    ctx.fillStyle='#547766';ctx.fill();
    const grid=Math.max(map.widthM,map.heightM)/24;
    for(let i=-12;i<=12;i++){
      path([[i*grid,-map.heightM/2],[i*grid,map.heightM/2]],null,'#f1ffdc20',1/s);
      path([[-map.widthM/2,i*grid],[map.widthM/2,i*grid]],null,'#f1ffdc20',1/s);
    }
    for(const o of map.objects){
      ctx.save();ctx.translate(o.xM,-o.yM);ctx.rotate((o.yawDeg??0)*Math.PI/180);
      const a=o.widthM/2,b=o.depthM/2;
      const box=color=>{ctx.fillStyle=color;ctx.fillRect(-a,-b,2*a,2*b);};
      if(o.kind==='water'){
        box('#287e95');
        for(let i=0;i<64;i++){
          const x=(rand()*1.85-1)*a,y=(rand()*2-1)*b;
          path([[x,y],[x+.14*a,y]],null,'#97ebec66',1/s);
        }
      }else if(o.kind==='building'){
        ctx.fillStyle='#1c303d88';ctx.fillRect(-a-5/s,-b+7/s,2*a,2*b);
        box('#a6b7ae');ctx.fillStyle='#586d72';ctx.fillRect(-a,b*.68,a*2,b*.32);
        ctx.fillStyle='#839793';ctx.fillRect(-a*.8,-b*.75,a*.7,b*.6);
      }else if(o.kind==='tree'){
        ctx.scale(a,b);dot(-.1,.2,1,'#253e3e');dot(0,0,1,'#346253');dot(.18,-.2,.73,'#79a164');
      }else{
        box('#485964');ctx.strokeStyle=o.kind==='bridge'?'#e5c582':'#9faeaa';
        ctx.lineWidth=(o.kind==='bridge'?3:1)/s;ctx.strokeRect(-a,-b,a*2,b*2);
        ctx.setLineDash([6/s,6/s]);path([[-a,0],[a,0]],null,'#ecedd9bb',1.5/s);
      }
      ctx.restore();
    }
    ctx.restore();
  }
  function scenery(c,scene){
    if(scene?.labPreview)footprint(scene);
    else builtin(c);
    ctx.fillStyle=['#09233747','#0f1d45af','#85662d21'][c.light];ctx.fillRect(0,0,w,h);
    if(c.light===2) {
      const gradient=ctx.createRadialGradient(w*.62,h*.5,5,w*.62,h*.5,w*.36);
      gradient.addColorStop(0,'#fffceadd');gradient.addColorStop(1,'#ffeaac00');
      ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
    }
    const shade=ctx.createLinearGradient(0,0,0,h);
    shade.addColorStop(0,'#08182682');shade.addColorStop(.28,'#08182600');shade.addColorStop(1,'#08182640');
    ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
    const horizontal=[0,2].includes(c.task);
    ctx.setLineDash([8,7]);
    path(horizontal?[[0,h*.5],[w,h*.5]]:[point(.5,0),point(.5,1)],null,'#fffde3cc',1.5);
    ctx.setLineDash([]);
    Study.tasks[c.task].zones.forEach((name,i)=>{
      const x=horizontal?10:(i?w-64:10),y=horizontal?h*(i?.75:.25):h*.5;
      ctx.fillStyle='#091a29ed';ctx.fillRect(x,y-16,54,32);
      ctx.fillStyle=i?'#ffc276':'#79f7da';ctx.fillRect(x,y-16,3,32);
      ctx.font='bold 14px Microsoft YaHei';ctx.textAlign='center';ctx.fillText(name,x+28,y+5);
    });
  }
  function marker(x,y,id,side,active) {
    const accent=side?'#ffc276':'#79f7da';
    ctx.save();ctx.translate(x,y);
    const size=Math.min(w<580?.78:1,Math.max(.6,(h-82)/274));
    ctx.scale(size,size);
    if(active) {
      dot(0,0,32,'#081b29bd');
      ctx.beginPath();ctx.arc(0,0,32,0,Math.PI*2);ctx.strokeStyle='#fff';ctx.lineWidth=2.5;ctx.stroke();
    }
    ctx.shadowColor='#071421';ctx.shadowBlur=5;
    for(const i of [-1,1]) for(const j of [-1,1]){
      const a=i*13,b=j*10;
      path([[0,0],[a,b]],null,'#091626',6);
      dot(a,b,8,'#0a1d2ce8');dot(a,b,6,accent);dot(a,b,4,'#223440');
    }
    dot(0,0,7,'#f5fffe');
    ctx.fillStyle=active?'#fff':'#091a29';ctx.fillRect(-23,21,46,23);ctx.shadowBlur=0;
    ctx.fillStyle=active?'#091a29':accent;ctx.textAlign='center';ctx.font='bold 16px Consolas';
    ctx.fillText(String(id).padStart(2,'0'),0,38);
    ctx.restore();
  }
  return function draw(c,t,selected,ms,scene=null) {
    const rect=canvas.getBoundingClientRect();
    w=Math.round(rect.width);h=Math.round(rect.height);
    if(!w||!h)return;
    scale=Math.min(2,canvas.ownerDocument.defaultView.devicePixelRatio||1);
    const next=[w,h,scale,c.task,c.light,c.density].join();
    if(key!==next||lastScene!==scene){
      key=next;lastScene=scene;
      canvas.width=bg.width=Math.round(w*scale);canvas.height=bg.height=Math.round(h*scale);
      ctx=bg.getContext('2d');ctx.setTransform(scale,0,0,scale,0,0);scenery(c,scene);
    }
    ctx=canvas.getContext('2d');ctx.setTransform(scale,0,0,scale,0,0);
    ctx.drawImage(bg,0,0,w,h);
    if(c.wind){
      const angle=c.direction*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle);
      const d=ms*.011*c.wind,len=4+c.wind*2;
      for(let i=0;i<48;i++){
        const x=((i*193+d*dx)%w+w)%w,y=((i*137+d*dy)%h+h)%h;
        path([[x,y],[x+dx*len,y+dy*len]],null,'#edffff66',1.4);
      }
    }
    for(const a of t.aircraft){
      const horizontal=[0,2].includes(c.task);
      const x=horizontal?58+a.x*(w-76):w*a.x;
      const y=horizontal?a.y*h:42+a.y*(h-82);
      marker(x,y,a.id,a.side,a.id===selected);
    }
  };
}
