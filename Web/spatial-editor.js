/* Spatial drafts for the Web/UE local terrain. No command or network calls here. */
(function (root) {
  'use strict';

  const W = 1600, H = 1067, R = 6378137, rad = Math.PI / 180;
  // Data/terrain-source.json. These are the actual Web Mercator image bounds,
  // not its ground width and height (using those here shifts the endpoints).
  const sceneBounds = [1697513.5241571942, -2847126.4295662446, 1712189.4335879479, -2837342.4899457423];
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const finite = Number.isFinite;
  const pad = n => String(n).padStart(2, '0');
  const copy = list => list.map(p => ({...p}));
  const kindKey = kind => kind === 'route' ? 'points' : 'polygon';
  const kindLabel = kind => kind === 'route' ? '航点' : '顶点';
  const clone = plan => ({points:copy(plan.points), polygon:copy(plan.polygon)});
  const validPoint = p => p && finite(p.mapX) && finite(p.mapY) && p.mapX >= 0 && p.mapX <= W && p.mapY >= 0 && p.mapY <= H;
  const equals = (a,b) => Math.abs(a.mapX-b.mapX) < 1e-7 && Math.abs(a.mapY-b.mapY) < 1e-7;
  const metric = frame => ({x:(frame?.widthM || 13330.30574700025)/W, y:(frame?.heightM || 8886.870498000026)/H});
  function toGeo(p, b=sceneBounds) {
    const x = b[0] + p.mapX / W * (b[2]-b[0]);
    const y = b[3] - p.mapY / H * (b[3]-b[1]);
    return {lat:Math.atan(Math.sinh(y / R)) / rad, lon:x / R / rad};
  }
  function fromGeo(lat, lon, b=sceneBounds) {
    if (!finite(lat)||!finite(lon)||Math.abs(lat)>=90||Math.abs(lon)>180) return null;
    const x = lon * rad * R, y = Math.asinh(Math.tan(lat * rad)) * R;
    const mapX = (x-b[0])/(b[2]-b[0])*W, mapY = (b[3]-y)/(b[3]-b[1])*H;
    // Accept values rounded to the displayed 7 decimal places at the edge.
    if (mapX < -.001 || mapX > W+.001 || mapY < -.001 || mapY > H+.001) return null;
    return {mapX:clamp(mapX,0,W),mapY:clamp(mapY,0,H)};
  }
  function asDms(val) {
    const ticks = Math.round(Math.abs(val)*36000000);
    return {degrees: Math.floor(ticks/36000000), minutes: Math.floor(ticks/600000)%60, seconds:(ticks%600000)/10000, sign:val<0?-1:1};
  }
  function fromDms(degrees,minutes,seconds,sign,max) {
    if (![degrees,minutes,seconds].every(finite) || !Number.isInteger(degrees) || !Number.isInteger(minutes) ||
        degrees<0 || minutes<0 || minutes>=60 || seconds<0 || seconds>=60 || ![1,-1].includes(sign)) return null;
    const val=degrees+minutes/60+seconds/3600;
    return val<=max?val*sign:null;
  }
  function orient(a,b,c) {
    const v=(b.mapX-a.mapX)*(c.mapY-a.mapY)-(b.mapY-a.mapY)*(c.mapX-a.mapX);
    return Math.abs(v)<1e-8 ? 0 : Math.sign(v);
  }
  function between(a,b,c) {
    return c.mapX>=Math.min(a.mapX,b.mapX)-1e-8 && c.mapX<=Math.max(a.mapX,b.mapX)+1e-8 &&
           c.mapY>=Math.min(a.mapY,b.mapY)-1e-8 && c.mapY<=Math.max(a.mapY,b.mapY)+1e-8;
  }
  function intersects(a,b,c,d) {
    const u=orient(a,b,c),v=orient(a,b,d),w=orient(c,d,a),z=orient(c,d,b);
    return (u*v<0&&w*z<0)||(!u&&between(a,b,c))||(!v&&between(a,b,d))||(!w&&between(c,d,a))||(!z&&between(c,d,b));
  }
  function signedArea(ps) {
    return ps.reduce((a,p,i) => { const q=ps[(i+1)%ps.length];return a+p.mapX*q.mapY-q.mapX*p.mapY; },0)/2;
  }
  function validate({points=[],polygon=[]}) {
    if (!Array.isArray(points)||!Array.isArray(polygon)) return '草稿格式无效';
    if (!points.length&&!polygon.length) return '请在地图上绘制航线或区域';
    if (points.length===1) return '再添加 1 个航点即可连线';
    if (points.length>500) return '航线最多支持 500 个航点';
    if (polygon.length>0&&polygon.length<3) return '区域还差 '+(3-polygon.length)+' 个顶点';
    if (polygon.length>128) return '区域最多支持 128 个顶点';
    if (![...points,...polygon].every(validPoint)) return '坐标超出当前底图范围';
    for(let i=0;i<points.length;i++) {
      const p=points[i];
      if(!finite(p.aglM)||p.aglM<5||p.aglM>500) return '航点 '+(i+1)+' 的对地高度需为 5–500 m';
      if(i&&equals(points[i-1],p)&&Math.abs(points[i-1].aglM-p.aglM)<1e-6) return '航点 '+i+' 与 '+(i+1)+' 重合，请移开或删除';
    }
    const n=polygon.length;
    for(let i=0;i<n;i++){
      const a=polygon[i], b=polygon[(i+1)%n], c=polygon[(i+2)%n];
      if(equals(a,b)) return '区域第 '+(i+1)+' 条边的两端重合';
      if(!orient(a,b,c)&&(between(a,b,c)||between(b,c,a)))return '顶点 '+((i+1)%n+1)+' 附近的边重叠，请移开顶点';
      for(let j=i+2;j<n;j++){
        if(i===0&&j===n-1) continue;
        if(intersects(a,b,polygon[j],polygon[(j+1)%n])) return '区域第 '+(i+1)+'、'+(j+1)+' 条边相交，请调整顶点';
      }
    }
    if(n && Math.abs(signedArea(polygon))<1e-6)return '区域没有面积，请移开共线顶点';
    return '';
  }
  function rect(a,b) {
    return [{mapX:a.mapX,mapY:a.mapY},{mapX:b.mapX,mapY:a.mapY},{mapX:b.mapX,mapY:b.mapY},{mapX:a.mapX,mapY:b.mapY}];
  }
  function modify(ps,{factor=1,angle=0,dx=0,dy=0},frame) {
    if(!ps.length)return [];
    const m=metric(frame), c=Math.cos(angle*rad), s=Math.sin(angle*rad);
    const cx=ps.reduce((sum,p)=>sum+p.mapX,0)/ps.length,cy=ps.reduce((sum,p)=>sum+p.mapY,0)/ps.length;
    return ps.map(p=>{
      const x=(p.mapX-cx)*m.x*factor,y=(p.mapY-cy)*m.y*factor;
      return {...p,mapX:cx+(x*c-y*s)/m.x+dx,mapY:cy+(x*s+y*c)/m.y+dy};
    });
  }
  function heading(a,b,frame) {
    if(!a||!b||equals(a,b))return null;
    const m=metric(frame);
    return (Math.atan2((b.mapX-a.mapX)*m.x,(a.mapY-b.mapY)*m.y)/rad+360)%360;
  }
  function segmentPoint(a,b,p){
    const x=b.mapX-a.mapX,y=b.mapY-a.mapY;
    const t=p?clamp(((p.mapX-a.mapX)*x+(p.mapY-a.mapY)*y)/(x*x+y*y||1),0,1):.5;
    const pt={mapX:a.mapX+t*x,mapY:a.mapY+t*y};
    if(finite(a.aglM)&&finite(b.aglM))pt.aglM=+(a.aglM+(b.aglM-a.aglM)*t).toFixed(2);
    return pt;
  }
  function metrics(plan,frame) {
    const m=metric(frame);
    const length=plan.points.reduce((sum,p,i)=>i?sum+Math.hypot((p.mapX-plan.points[i-1].mapX)*m.x,(p.mapY-plan.points[i-1].mapY)*m.y):0,0);
    return {length,area:Math.abs(signedArea(plan.polygon))*m.x*m.y};
  }
  // Screen-space line generalization for overview only. The editor, figures,
  // saved copies and UE always use the complete, unchanged point arrays.
  function simplify(ps,tolerance) {
    if(ps.length<3||tolerance<=0)return ps;
    const keep=new Set([0,ps.length-1]),stack=[[0,ps.length-1]];
    while(stack.length){
      const [a,b]=stack.pop();let best=tolerance,at=-1;
      for(let i=a+1;i<b;i++){
        const q=segmentPoint(ps[a],ps[b],ps[i]),d=Math.hypot(q.mapX-ps[i].mapX,q.mapY-ps[i].mapY);
        if(d>best){best=d;at=i}
      }
      if(at!==-1){keep.add(at);stack.push([a,at],[at,b])}
    }
    return ps.filter((_,i)=>keep.has(i));
  }
  function svg(tag,attrs,text){
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,val]of Object.entries(attrs)) n.setAttribute(key,val);
    if(text!==undefined)n.textContent=text;
    return n;
  }
  function button(label,action,cls='') {
    const b=document.createElement('button');b.type='button';b.textContent=label;b.className=cls;b.addEventListener('click',action);return b;
  }
  const asText=(el,txt)=>{if(el.textContent!==txt)el.textContent=txt};
  const numberOf=input=>input.value.trim()===''?NaN:Number(input.value);
  const expected=(k)=>k==='route'?2:3;
  function create({state:S,appliedPlan=()=>null,receipt=()=>{},onChange=()=>{},onMode=()=>{},centerMap=()=>{}}) {
    const $=sel=>document.querySelector(sel), map=$('#map'),host=$('#planLayer'), panel=$('#spatialEditor');
    const altitude=$('#planAltitude'),undo=$('#undoPlan'),clear=$('#clearPlan'),hint=$('#drawHint');
    let chosen='route',index=-1,sessionStart=null,drag=null,box=false,anchor=null,ghost=null,lastTap=null;
    let mapSig='',panelSig='',lastCoord='',lastType='',picking=false;
    const back=[],forward=[],snapshots=[];
    const frame=()=>S.data?.coordinateFrame, bounds=()=>frame()?.bounds || sceneBounds;
    const validKind=k=>k==='route'||k==='area';
    const list=(k=chosen)=>S[kindKey(k)];
    const title=k=>k==='route'?'航线':'区域';
    const active=()=>validKind(S.draw)&&S.panel==='planning';
    const save=()=>({...clone(S),index,chosen});
    const displayed=()=>drag?.preview || S;
    const xy=e=>{const matrix=$('#mapWorld').getScreenCTM();if(!matrix)return null;const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());return {mapX:pt.x,mapY:pt.y}};
    const err=msg=>receipt(msg,'error');
    const refresh=()=>{panelSig='';mapSig='';render()};
    function changed(){
      S.planDirty=true;S.planPreview=false;S.planPhase='draft';lastCoord='';refresh();onChange();
    }
    function push(plan) {
      back.push(plan);if(back.length>100)back.shift();forward.length=0;
    }
    function replace(next,k=chosen,i=index) {
      if(next.length>(k==='route'?500:128)){err(k==='route'?'最多 500 个航点':'最多 128 个区域顶点');return false}
      if(!next.every(validPoint)){err('超出当前地图范围，请缩小或换一个位置');return false}
      push(save());S[kindKey(k)]=next;chosen=k;index=i;changed();return true;
    }
    function load(snap) {
      S.points=copy(snap.points);S.polygon=copy(snap.polygon);index=snap.index;chosen=snap.chosen;
      if(active()&&S.draw!==chosen) setMode(chosen);
      anchor=null;box=false;lastTap=null;changed();
    }
    function travel(from,to){
      if(!from.length)return;
      cancelDrag();to.push(save());load(from.pop());
    }
    function setMode(k) {
      S.draw=k;
      document.querySelectorAll('[data-draw]').forEach(b=>{
        b.classList.toggle('active',b.dataset.draw===k);b.setAttribute('aria-pressed',String(b.dataset.draw===k));
      });
      map.classList.toggle('sp-drawing',validKind(k));onMode(k);
    }
    function mode(k){
      if(!validKind(k))k='none';
      cancelDrag();box=false;anchor=null;lastTap=null;
      if(validKind(k)){
        if(S.draw!==k)sessionStart=save();
        if(chosen!==k || index<0 || index>=list(k).length)index=list(k).length-1;
        chosen=k;
      }else sessionStart=null;
      setMode(k);refresh();
    }
    function reset(){
      drag=null;box=false;anchor=null;lastTap=null;sessionStart=null;ghost=null;
      back.length=0;forward.length=0;lastCoord='';
      chosen=active()?S.draw:S.points.length?'route':S.polygon.length?'area':'route';
      index=list().length-1;if(active())sessionStart=save();refresh();
    }
    function finish() {
      if(!active())return;
      const error=validate({[kindKey(chosen)]:list()});
      if(error){err(error);return}
      mode('none');receipt('已结束绘制，草稿保留。确认应用前不会替换原方案。','success');
    }
    function revert() {
      if(!sessionStart)return;
      const original=sessionStart;
      if(JSON.stringify(clone(original))!==JSON.stringify(clone(S))){push(save());load(original)}
      mode('none');receipt('已恢复本次绘制前的图形。');
    }
    function pick(k,i){
      if(k!==S.draw)mode(k);
      chosen=k;index=clamp(i,-1,list().length-1);lastCoord='';refresh();
    }
    function remove(i=index) {
      if(!list()[i])return;
      const next=copy(list());next.splice(i,1);replace(next,chosen,Math.min(i,next.length-1));
    }
    function applyTransform(options){
      if(!list().length)return;
      replace(modify(list(),options,frame()));
    }
    function add(p) {
      if(!validPoint(p)){err('请在底图范围内落点');return}
      if(chosen==='route'){
        const h=numberOf(altitude);
        if(!finite(h)||h<5||h>500){err('新增航点对地高度应为 5–500 m');altitude.focus();return}
        p={...p,aglM:h};
      }
      if(list().length&&equals(list().at(-1),p))return;
      replace([...list(),p],chosen,list().length);
    }
    function down(e,count) {
      if(count>1){cancelDrag();lastTap=null;return false}
      if(!active()||e.button>0)return false;
      const start=xy(e);if(!validPoint(start))return false;
      // The host captures pointerdown. Move focus off the previous numeric field
      // so drawing shortcuts never edit a stale input or re-trigger a toolbar button.
      if(!map.hasAttribute('tabindex'))map.setAttribute('tabindex','-1');
      map.focus({preventScroll:true});
      const h=e.target.closest('[data-sp-hit]');
      const type=box?'rect':h?.dataset.spHit||'blank';
      const i=Number(h?.dataset.i??-1);
      drag={id:e.pointerId,start,x:e.clientX,y:e.clientY,type,i,whole:e.ctrlKey||e.metaKey,alt:e.altKey,preview:null,moved:false};
      return type!=='blank';
    }
    function move(e){
      if(!drag || e.pointerId!==drag.id || !active() || drag.type==='blank')return false;
      if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return true;
      const pt=xy(e);if(!pt)return true;
      drag.moved=true;drag.preview=clone(S);
      const key=kindKey(chosen),ps=drag.preview[key],i=drag.i;
      if(drag.type==='rect') drag.preview.polygon=rect(anchor||drag.start,pt);
      else if(drag.whole)drag.preview[key]=modify(ps,{dx:pt.mapX-drag.start.mapX,dy:pt.mapY-drag.start.mapY},frame());
      else if(drag.type==='edge'){
        const p=segmentPoint(ps[i],ps[(i+1)%ps.length],drag.start);
        ps.splice(i+1,0,{...p,...pt});
      }else if(ps[i]){
        ps[i].mapX+=pt.mapX-drag.start.mapX;ps[i].mapY+=pt.mapY-drag.start.mapY;
      }
      ghost=drag.preview;paint();return true;
    }
    function up(e,tap){
      const g=drag;
      if(!active()||!g||e.pointerId!==g.id)return false;
      drag=null;ghost=null;
      const p=xy(e);
      if(g.moved && g.preview) {
        if(g.type==='rect'){
          const ps=g.preview.polygon;
          if(!validate({polygon:ps})){box=false;anchor=null;replace(ps,'area',2)}
          else err('矩形超出底图或面积为零，请重新框选');
        }else replace(g.preview[kindKey(chosen)],chosen,g.type==='edge'&&!g.whole?g.i+1:g.i);
        refresh();return true;
      }
      if(!tap)return true;
      if(g.type==='rect'){
        if(!anchor){anchor=g.start;refresh();return true}
        if(!validPoint(p))return true;
        const ps=rect(anchor,p);
        if(validate({polygon:ps})){err('请点选矩形另一角');return true}
        anchor=null;box=false;replace(ps,'area',2);return true;
      }
      const now=performance.now(),dbl=lastTap&&Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<8&&now-lastTap.at<345;
      lastTap={x:e.clientX,y:e.clientY,at:now};
      if(dbl&&!g.alt&&list().length>=expected(chosen)){finish();return true}
      if(g.type==='point'){
        if(g.alt)remove(g.i);else pick(chosen,g.i);
      }else if(g.type==='edge'){
        const ps=copy(list());
        ps.splice(g.i+1,0,segmentPoint(ps[g.i],ps[(g.i+1)%ps.length],g.start));
        replace(ps,chosen,g.i+1);
      }else add(p);
      return true;
    }
    function cancelDrag() {
      const redraw=!!drag?.preview;drag=null;ghost=null;if(redraw){mapSig='';paint()}
    }

    function paint() {
      const plan=displayed(),original=appliedPlan(),isDraft=S.planDirty||S.planPhase==='draft';
      const m=$('#mapWorld').getScreenCTM(),pixels=m&&Math.hypot(m.a,m.b)||S.zoom||1;
      const show=k=>(active()&&chosen===k)||(S.planVisible!==false&&$(k==='route'?'#showPaths':'#showAreas')?.checked!==false);
      const level=S.mapLevel||'vehicle',far=level==='fleet'||level==='group';
      const sig=JSON.stringify([plan.points,plan.polygon,original?.updatedAt,isDraft,active(),chosen,index,box,anchor,pixels,!!ghost,level,show('route'),show('area')]);
      if(sig===mapSig)return;
      mapSig=sig;
      const frag=document.createDocumentFragment(),unit=1/pixels;
      const path=(ps,area,cls)=>{
        if(ps.length<2||!show(area?'area':'route'))return;
        const overview=!area&&!active()&&far;
        const visible=overview?simplify(ps,(level==='fleet'?3:1.5)*unit):ps;
        const line=svg(area&&visible.length>2?'polygon':'polyline',{points:visible.map(p=>p.mapX+','+p.mapY).join(' '),class:'sp-outline '+cls,'vector-effect':'non-scaling-stroke'});
        frag.append(line);
        if(overview&&cls==='sp-applied'){
          const flow=line.cloneNode(false);flow.setAttribute('class','sp-flow');frag.append(flow);
          for(let i=1;i<visible.length;i++){
            const p=visible[i-1],q=visible[i],dx=q.mapX-p.mapX,dy=q.mapY-p.mapY;
            if(Math.hypot(dx,dy)<65*unit)continue;
            frag.append(svg('path',{d:'M-4 -4L1 0L-4 4',class:'sp-chevron',transform:'translate('+((p.mapX+q.mapX)/2)+' '+((p.mapY+q.mapY)/2)+') rotate('+(Math.atan2(dy,dx)/rad)+') scale('+unit+')'}));
          }
        }
      };
      if(isDraft&&original) {
        path(original.polygon||[],true,'sp-original sp-area');path(original.points||[],false,'sp-original');
      }
      const vertices=[];
      for(const k of chosen==='route'?['area','route']:['route','area']){
        if(!show(k))continue;
        const area=k==='area',ps=plan[kindKey(k)],editable=active()&&k===chosen&&!box;
        const invalid=ps.length>=expected(k)&&validate({[kindKey(k)]:ps});
        path(ps,area,(area?'sp-area ':'')+(invalid?'sp-invalid':isDraft||ghost?'sp-draft':'sp-applied'));
        if(!active()&&far)continue;
        const n=ps.length;
        for(let i=0;i<n;i++){
          const p=ps[i],q=ps[(i+1)%n];
          if(!active()&&level==='squad'&&(area||(i!==0&&i!==n-1)))continue;
          if(editable && (i<n-1||(area&&n>2))){
            const edge=svg('line',{x1:p.mapX,y1:p.mapY,x2:q.mapX,y2:q.mapY,'stroke-width':16*unit,class:'sp-edge','data-sp-hit':'edge','data-i':i});
            frag.append(edge);
            if(Math.hypot(p.mapX-q.mapX,p.mapY-q.mapY)>76*unit){
              const mid=segmentPoint(p,q);
              const plus=svg('g',{transform:'translate('+mid.mapX+' '+mid.mapY+') scale('+unit+')',class:'sp-mid','data-sp-hit':'edge','data-i':i});
              plus.append(svg('circle',{r:8}),svg('path',{d:'M-3.5 0H3.5 M0 -3.5V3.5'}));frag.append(plus);
            }
          }
          const hot=editable&&i===index,showLabel=hot||(editable||!active()&&level==='vehicle'&&!area)&&(!ps.slice(0,i).some(v=>Math.hypot(v.mapX-p.mapX,v.mapY-p.mapY)<26*unit));
          const g=svg('g',{transform:'translate('+p.mapX+' '+p.mapY+') scale('+unit+')',class:'sp-pin '+(hot?'is-current ':'')+(area?'is-area ':'')+(editable?'is-editable':'')});
          if(editable){
            g.dataset.spHit='point';g.dataset.i=String(i);
            g.append(svg('circle',{class:'sp-touch',r:15}));
          }
          if(hot)g.append(svg('circle',{class:'sp-halo',r:14}));
          g.append(svg('circle',{class:'sp-core',r:showLabel?i>=99?12:10:editable?5.5:4}));
          if(showLabel)g.append(svg('text',{y:0,'text-anchor':'middle','dominant-baseline':'central'},i+1));
          vertices.push({el:g,hot});
        }
      }
      for(const {el}of vertices.sort((a,b)=>Number(a.hot)-Number(b.hot)))frag.append(el);
      if(anchor)frag.append(svg('circle',{cx:anchor.mapX,cy:anchor.mapY,r:6*unit,class:'sp-start','vector-effect':'non-scaling-stroke'}));
      host.replaceChildren(frag);
    }

    panel.innerHTML=[
      '<div class="sp-tools"><button type="button" id="spBox" aria-pressed="false">矩形框绘</button><button type="button" id="spEnd">完成绘制</button><button type="button" id="spRevert">取消本次</button></div>',
      '<p class="sp-status" role="status" id="spStatus"></p>',
      '<div class="sp-summary"><span id="spLength"></span><span id="spArea"></span></div>',
      '<div id="spDiff" class="sp-diff"></div>',
      '<div class="sp-select" id="spPick"><div class="sp-head"><b id="spName"></b><button type="button" id="spLocate">定位</button><button type="button" id="spDel">删点</button></div>',
      '<div id="spNodes" class="sp-nodes"></div>',
      '<div class="sp-grid"><label>纬度 °<input id="spLat" type="number" step="any" min="-90" max="90" inputmode="decimal"></label><label>经度 °<input id="spLon" type="number" step="any" min="-180" max="180" inputmode="decimal"></label>',
      '<label id="spAglParent">对地高度 m<input id="spAgl" type="number" min="5" max="500" step="any" inputmode="decimal"></label>',
      '<button type="button" id="spPrecision">度分秒 / 量角器</button></div>',
      '<div class="sp-pair"><button type="button" id="spWrite">更新选中点</button><button type="button" id="spInsert">后插中点</button></div>',
      '<div id="spGeoError" role="alert" hidden></div></div>',
      '<div id="spDirection"><div class="sp-angle" id="spCompass" role="slider" aria-label="图形基准方向" aria-valuemin="0" aria-valuemax="360" tabindex="0">',
      '<svg viewBox="0 0 90 90" aria-hidden="true"><circle cx="45" cy="45" r="34" class="sp-ring"/><path class="sp-ticks" d="M45 11v7M45 72v7M11 45h7M72 45h7M21 21l4 4M65 65l4 4M21 69l4-4M65 25l4-4"/>',
      '<text x="45" y="9" text-anchor="middle">N</text><path id="spArrow" d="M45 17L51 34L46 31V66H44V31L39 34Z"/><circle cx="45" cy="45" r="3"/></svg></div>',
      '<div><label id="spBearingLabel" for="spBearing">首段朝向 °</label><div class="sp-pair"><input id="spBearing" inputmode="decimal" type="number" step="any" min="0" max="360"><button type="button" id="spTurn">旋转整体</button></div><small>正北为 0°，顺时针增加</small></div></div>',
      '<details class="sp-more"><summary>移动、缩放与副本</summary><div id="spMove"><div class="sp-triple">',
      '<label>向东 m<input id="spEast" type="number" step="any" value="0"></label><label>向北 m<input id="spNorth" type="number" step="any" value="0"></label><label>缩放 %<input id="spScale" type="number" min="1" step="any" value="100"></label></div>',
      '<div class="sp-pair"><button type="button" id="spTransform">调整图形</button><button type="button" id="spRemove">移除此图形</button></div></div>',
      '<div class="sp-pair"><button type="button" id="spSave">保存草稿副本</button><button type="button" id="spRestore">载入副本</button></div><select id="spCopies" aria-label="本次页面中的草稿副本"></select>',
      '<small>副本只保留在本页，含航线和区域。载入后可撤销。</small></details>',
      '<details class="sp-help"><summary>地图编辑快捷操作</summary><p>点空白处追加，点线段插入，拖动编号改位置。按住 Ctrl 拖点可整体移动，Alt 点按删除。矩形可直接拖框或依次点两个对角。</p>',
      '<p>双击或 Enter 完成，Esc 停止绘制并保留草稿。Delete 删除选中点，Ctrl+Z 撤销，Ctrl+Y 重做。坐标采用 WGS 84。</p></details>'
    ].join('');
    const redo=button('重做',()=>travel(forward,back));redo.id='redoPlan';undo.after(redo);
    undo.textContent='撤销';clear.textContent='清空草稿';
    const set=(sel,value)=>{$(sel).value=String(value)};
    const errorBox=msg=>{const el=$('#spGeoError');el.hidden=!msg;el.textContent=msg};
    const geoError=()=>{const nw=toGeo({mapX:0,mapY:0},bounds()),se=toGeo({mapX:W,mapY:H},bounds());return '超出底图范围。纬度 '+se.lat.toFixed(7)+' 至 '+nw.lat.toFixed(7)+'°，经度 '+nw.lon.toFixed(7)+' 至 '+se.lon.toFixed(7)+'°'};
    function setCoordinates(){
      const p=list()[index];if(!p)return;
      const geo=toGeo(p,bounds());
      set('#spLat',geo.lat.toFixed(7));set('#spLon',geo.lon.toFixed(7));set('#spAgl',p.aglM??'');errorBox('');
    }
    function writePoint(lat,lon,aglM){
      const selected=list()[index];if(!selected)return false;
      const p=fromGeo(lat,lon,bounds());
      if(!p){errorBox(geoError());return false}
      if(chosen==='route'&&(!finite(aglM)||aglM<5||aglM>500)){errorBox('对地高度需为 5–500 m');return false}
      const ps=copy(list());ps[index]={...selected,...p};if(chosen==='route')ps[index].aglM=aglM;
      return replace(ps);
    }
    function render(){
      paint();
      const original=appliedPlan(),isDraft=S.planDirty||S.planPhase==='draft';
      const sig=JSON.stringify([S.points,S.polygon,S.panel,S.draw,chosen,index,box,anchor,original?.updatedAt,isDraft,back.length,forward.length,snapshots.length]);
      if(sig===panelSig)return;
      panelSig=sig;
      if(!list().length&&!active()){chosen=S.points.length?'route':S.polygon.length?'area':'route'}
      if(index>=list().length||index<0)index=list().length-1;
      const ps=list(),p=ps[index],error=validate(S),has=!!(S.polygon.length||S.points.length);
      asText($('#routeCount'),String(S.points.length));asText($('#areaCount'),String(S.polygon.length));
      const lead=title(chosen)+' · ';
      const status=$('#spStatus');status.classList.toggle('is-warning',!!error&&has);
      asText(status,box?anchor?'请点选矩形另一角':'拖框或点两个对角，将替换当前区域':error||'几何检查通过');
      undo.disabled=!back.length;redo.disabled=!forward.length;clear.disabled=!has;
      $('#spEnd').disabled=!active()||!!validate({[kindKey(chosen)]:ps});
      $('#spRevert').disabled=!active()||!sessionStart;
      $('#spBox').setAttribute('aria-pressed',String(box));asText($('#spBox'),box?'退出框绘':'矩形框绘');
      hint.hidden=!active();
      if(active())asText(hint,box?anchor?'点选矩形另一角':'拖框或点两个对角':lead+'点按添加，拖点调整，双击完成');
      const data=metrics(S,frame());
      asText($('#spLength'),'航线 '+(data.length>1000?(data.length/1000).toFixed(2)+' km':Math.round(data.length)+' m'));
      asText($('#spArea'),'区域 '+(data.area>=1e6?(data.area/1e6).toFixed(2)+' km²':Math.round(data.area).toLocaleString()+' m²'));
      const diff=$('#spDiff');diff.hidden=!(isDraft&&original);
      if(!diff.hidden){
        const previous=metrics(original,frame());
        const changes=(a,b)=>Math.max(a.length,b.length)-a.filter((p,i)=>b[i]&&equals(p,b[i])&&p.aglM===b[i].aglM).length;
        asText(diff,'与生效方案比较 · '+changes(S.points,original.points)+' 个航点、'+changes(S.polygon,original.polygon)+' 个顶点有变化，原航线 '+Math.round(previous.length)+' m。青绿实线为原方案，黄虚线为草稿。');
      }
      $('#spPick').hidden=!p;$('#spMove').hidden=!p;$('#spSave').disabled=!has;
      $('#spRestore').disabled=!snapshots.length;$('#spCopies').hidden=!snapshots.length;
      const h=heading(ps[0],ps[1],frame());$('#spDirection').hidden=h===null;
      if(!p){lastCoord='';return}
      const coordSig=JSON.stringify([chosen,index,p]);
      if(coordSig!==lastCoord){lastCoord=coordSig;setCoordinates()}
      asText($('#spName'),'编辑'+kindLabel(chosen)+' '+pad(index+1));$('#spAglParent').hidden=chosen!=='route';
      $('#spInsert').disabled=ps.length<2||chosen==='route'&&index===ps.length-1;
      const nodes=$('#spNodes'),key=chosen+'-'+ps.length;
      if(key!==lastType){
        lastType=key;nodes.replaceChildren();
        ps.forEach((_,i)=>{const b=button(pad(i+1),()=>pick(chosen,i));b.setAttribute('aria-label',kindLabel(chosen)+' '+(i+1));nodes.append(b)});
      }
      [...nodes.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(index===i)));
      const node=nodes.children[index];if(node){
        if(node.offsetLeft+node.offsetWidth>nodes.scrollLeft+nodes.clientWidth)nodes.scrollLeft=node.offsetLeft+node.offsetWidth-nodes.clientWidth;
        else if(node.offsetLeft<nodes.scrollLeft)nodes.scrollLeft=node.offsetLeft;
      }
      if(h!==null&&!picking&&document.activeElement!==$('#spBearing'))indicateBearing(h);
      asText($('#spBearingLabel'),chosen==='route'?'航线首段方向 °':'区域首边方向 °');
    }
    function indicateBearing(angle){
      const n=(Math.round(angle*100)+36000)%36000/100;
      set('#spBearing',n);$('#spCompass').setAttribute('aria-valuenow',String(n));$('#spArrow').setAttribute('transform','rotate('+n+' 45 45)');
    }
    function turn(){
      const ps=list(),h=heading(ps[0],ps[1],frame()),angle=numberOf($('#spBearing'));
      if(!finite(angle)||angle<0||angle>360||h===null){err('方向需要在 0° 至 360° 之间');return}
      if(Math.abs(h-angle)>.000001)applyTransform({angle:angle-h});
    }
    const compass=$('#spCompass');
    function compassInput(e){
      const r=compass.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2;
      if(Math.hypot(dx,dy)>4)indicateBearing((Math.atan2(dx,-dy)/rad+360)%360);
    }
    compass.addEventListener('pointerdown',e=>{if(e.button!==0)return;picking=true;compass.setPointerCapture(e.pointerId);compassInput(e)});
    compass.addEventListener('pointermove',e=>{if(picking&&compass.hasPointerCapture(e.pointerId))compassInput(e)});
    for(const t of ['pointerup','pointercancel','lostpointercapture'])compass.addEventListener(t,()=>picking=false);
    compass.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();e.stopPropagation();const n=numberOf($('#spBearing'));indicateBearing((finite(n)?n:0)+(['ArrowUp','ArrowRight'].includes(e.key)?1:-1))});
    $('#spBearing').addEventListener('input',()=>{const n=numberOf($('#spBearing'));if(finite(n)&&n>=0&&n<=360){$('#spArrow').setAttribute('transform','rotate('+n+' 45 45)');compass.setAttribute('aria-valuenow',String(n))}});
    const act=(id,fn)=>$('#'+id).addEventListener('click',fn);
    act('spTurn',turn);
    act('spBox',()=>{if(S.draw!=='area')mode('area');box=!box;anchor=null;refresh()});
    act('spEnd',finish);act('spRevert',revert);
    act('spWrite',()=>writePoint(numberOf($('#spLat')),numberOf($('#spLon')),numberOf($('#spAgl'))));
    act('spLocate',()=>{const p=list()[index];if(p)centerMap(p.mapX,p.mapY,Math.max(S.zoom,2))});
    act('spDel',()=>remove());
    act('spInsert',()=>{const ps=copy(list());if(!ps[index]||ps.length<2||chosen==='route'&&index===ps.length-1)return;ps.splice(index+1,0,segmentPoint(ps[index],ps[(index+1)%ps.length]));replace(ps,chosen,index+1)});
    act('spTransform',()=>{
      const x=numberOf($('#spEast')),y=numberOf($('#spNorth')),scale=numberOf($('#spScale')),m=metric(frame());
      if(!finite(x)||!finite(y)||!finite(scale)||scale<1){err('请填写平移距离和至少 1% 的缩放比例');return}
      if(x||y||scale!==100)applyTransform({dx:x/m.x,dy:-y/m.y,factor:scale/100});
    });
    act('spRemove',()=>replace([],chosen,-1));
    act('spSave',()=>{
      snapshots.unshift(save());if(snapshots.length>24)snapshots.pop();const select=$('#spCopies');select.replaceChildren();
      snapshots.forEach((p,i)=>select.add(new Option('副本 '+(snapshots.length-i)+' · '+p.points.length+' 航点 / '+p.polygon.length+' 顶点',String(i))));
      refresh();receipt('副本已保留在本页，刷新页面后清除。','success');
    });
    act('spRestore',()=>{const p=snapshots[Number($('#spCopies').value)];if(!p)return;push(save());load(p);receipt('已载入副本，可撤销。')});
    act('undoPlan',()=>travel(back,forward));
    act('clearPlan',()=>{if(!S.points.length&&!S.polygon.length)return;push(save());S.points=[];S.polygon=[];index=-1;anchor=null;changed();receipt('本地草稿已清空，可撤销。已应用方案仍保留。')});
    document.querySelectorAll('[data-draw]').forEach(b=>b.addEventListener('click',()=>mode(b.dataset.draw)));
    altitude.addEventListener('change',()=>{const v=numberOf(altitude);if(!finite(v)||v<5||v>500)err('新增航点高度应为 5–500 m')});

    // A single touch-friendly editor rounds only on explicit confirmation.
    const dial=document.createElement('dialog');dial.className='sp-precision';dial.setAttribute('aria-label','分段坐标编辑');
    dial.innerHTML=[
      '<div class="sp-head"><strong>精确坐标</strong><small>WGS 84</small><button type="button" id="spClose" aria-label="关闭坐标编辑">×</button></div>',
      '<div class="sp-pair"><button type="button" id="spLatTab">纬度</button><button type="button" id="spLonTab">经度</button></div>',
      '<div class="sp-dms"><button type="button" id="spSign" aria-label="切换半球"></button>',
      '<label><input inputmode="numeric" id="spDeg" aria-label="度" maxlength="3">°</label><label><input inputmode="numeric" id="spMin" aria-label="分" maxlength="2">′</label><label><input inputmode="decimal" id="spSec" aria-label="秒" maxlength="7">″</label></div>',
      '<svg id="spProtractor" viewBox="0 0 300 150" role="slider" aria-label="量角器调整坐标" tabindex="0" aria-valuemin="0"><path d="M22 134 A128 128 0 0 1 278 134 L22 134Z" class="sp-pro-arc"/>',
      '<g id="spProTicks"></g><g id="spNeedle"><path d="M150 134H278"/><circle cx="278" cy="134" r="5"/></g><circle cx="150" cy="134" r="3"/></svg>',
      '<div class="sp-preview" id="spPreview"></div><div class="sp-pad" id="spPad"></div>',
      '<p class="sp-caution" id="spPrecisionError" role="alert"></p>',
      '<div class="sp-pair"><button type="button" id="spOriginal">恢复原值</button><button type="button" id="spConfirm" class="primary">更新坐标</button></div>'
    ].join('');
    document.body.append(dial);
    const dmsInputs=[$('#spDeg'),$('#spMin'),$('#spSec')],pro=$('#spProtractor');
    let axis='lat',direction=1,coords={},originalPoint={},focus=2,dragArc=false;
    function dmsValue(){return fromDms(...dmsInputs.map(numberOf),direction,axis==='lat'?90:180)}
    function updateDial() {
      const n=dmsValue(),max=axis==='lat'?90:180;
      $('#spSign').textContent=axis==='lat'?direction>0?'N':'S':direction>0?'E':'W';
      if(n===null){
        $('#spPrecisionError').textContent='请检查度数，分与秒均应在 0 至 60 之间且不含 60。';
        $('#spPreview').textContent='输入未完成';$('#spConfirm').disabled=true;return;
      }
      coords[axis]=n;
      const valid=!!fromGeo(coords.lat,coords.lon,bounds());
      $('#spPrecisionError').textContent=valid?'':geoError();
      $('#spPreview').textContent='纬度 '+coords.lat.toFixed(7)+'°　经度 '+coords.lon.toFixed(7)+'°';
      $('#spConfirm').disabled=!valid;
      $('#spNeedle').setAttribute('transform','rotate('+(-180+180*Math.abs(n)/max)+' 150 134)');
      pro.setAttribute('aria-valuenow',String(Math.abs(n)));
    }
    function setAxis(next){
      axis=next;
      const d=asDms(coords[axis]),max=axis==='lat'?90:180;
      direction=d.sign;focus=2;
      [d.degrees,pad(d.minutes),d.seconds.toFixed(4)].forEach((value,i)=>{dmsInputs[i].value=String(value);dmsInputs[i].parentElement.classList.toggle('is-active',i===focus)});
      $('#spLatTab').setAttribute('aria-pressed',String(axis==='lat'));$('#spLonTab').setAttribute('aria-pressed',String(axis==='lon'));
      const ticks=$('#spProTicks');ticks.replaceChildren();pro.setAttribute('aria-valuemax',String(max));
      for(let i=0;i<=36;i++){
        const angle=(i*5-180)*rad,u=Math.cos(angle),v=Math.sin(angle),r=i%6?122:117;
        ticks.append(svg('line',{x1:150+128*u,y1:134+128*v,x2:150+r*u,y2:134+r*v}));
        if(i%6===0)ticks.append(svg('text',{x:150+102*u,y:136+102*v,'text-anchor':'middle'},i/36*max+'°'));
      }
      updateDial();
    }
    function useArc(e){
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(pro.getScreenCTM().inverse());
      const angle=Math.atan2(Math.max(0,134-p.y),150-p.x);
      coords[axis]=direction*angle/Math.PI*(axis==='lat'?90:180);setAxis(axis);
    }
    function inputKey(key){
      const input=dmsInputs[focus];let v=input.value;
      const start=input.selectionStart??v.length,end=input.selectionEnd??v.length;
      if(key==='⌫')v=v.slice(0,start===end?Math.max(0,start-1):start)+v.slice(end);
      else v=v.slice(0,start)+key+v.slice(end);
      if(v.length>input.maxLength || !/^\d*\.?\d*$/.test(v) || (focus!==2&&v.includes('.')))return;
      input.value=v;const pos=key==='⌫'?Math.max(0,start-(start===end?1:0)):start+1;
      input.setSelectionRange(pos,pos);updateDial();
    }
    dmsInputs.forEach((input,i)=>{
      input.addEventListener('input',updateDial);
      input.addEventListener('focus',()=>{focus=i;dmsInputs.forEach((v,k)=>v.parentElement.classList.toggle('is-active',i===k));input.select()});
    });
    for(const key of '123456789.0⌫'){
      const b=button(key,()=>inputKey(key));b.addEventListener('pointerdown',e=>e.preventDefault());$('#spPad').append(b);
    }
    pro.addEventListener('pointerdown',e=>{if(e.button!==0)return;pro.setPointerCapture(e.pointerId);dragArc=true;useArc(e)});
    pro.addEventListener('pointermove',e=>{if(dragArc&&pro.hasPointerCapture(e.pointerId))useArc(e)});
    for(const t of ['pointerup','lostpointercapture','pointercancel'])pro.addEventListener(t,()=>dragArc=false);
    pro.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();coords[axis]=direction*clamp(Math.abs(coords[axis])+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?.001:.000001),0,axis==='lat'?90:180);setAxis(axis)});
    act('spClose',()=>dial.close());act('spSign',()=>{direction*=-1;updateDial()});
    act('spLatTab',()=>setAxis('lat'));act('spLonTab',()=>setAxis('lon'));
    act('spOriginal',()=>{coords={...originalPoint};setAxis(axis)});
    act('spPrecision',()=>{
      const p=list()[index];if(!p)return;
      originalPoint=toGeo(p,bounds());coords={...originalPoint};setAxis('lat');dial.showModal();
    });
    act('spConfirm',()=>{if(!$('#spConfirm').disabled&&writePoint(coords.lat,coords.lon,list()[index]?.aglM))dial.close()});
    panel.addEventListener('keydown',e=>{
      if(e.key!=='Enter'||e.target.tagName!=='INPUT')return;
      e.preventDefault();
      if(e.target.id==='spBearing')turn();
      else if(e.target.closest('#spMove'))$('#spTransform').click();
      else if(e.target.closest('#spPick'))$('#spWrite').click();
    });
    document.addEventListener('keydown',e=>{
      if(S.panel!=='planning'||e.defaultPrevented||e.isComposing||dial.open||document.querySelector('dialog[open]')||
         e.target.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="slider"]'))return;
      const k=e.key.toLowerCase();
      if((e.ctrlKey||e.metaKey)&&k==='z'){e.preventDefault();if(e.shiftKey)travel(forward,back);else travel(back,forward);return}
      if((e.ctrlKey||e.metaKey)&&k==='y'){e.preventDefault();travel(forward,back);return}
      if(!active())return;
      if(e.key==='Escape'){e.preventDefault();if(drag?.preview)cancelDrag();else if(box){box=false;anchor=null;refresh()}else mode('none')}
      else if(e.key==='Delete'&&!e.repeat){e.preventDefault();remove()}
      else if(e.key==='Enter'&&!e.target.closest?.('button,summary,a')){e.preventDefault();finish()}
    });
    if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{if(S.points.length||S.polygon.length)paint()}).observe(map);
    reset();
    return {render,mode,down,move,up,cancelDrag,reset,finish,undo:()=>travel(back,forward),redo:()=>travel(forward,back)};
  }
  const api={create,validate,toGeo,fromGeo,asDms,fromDms,rect,modify,heading,metrics,segmentPoint,intersects,simplify};
  root.SwarmSpatial=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window==='undefined'?globalThis:window);
