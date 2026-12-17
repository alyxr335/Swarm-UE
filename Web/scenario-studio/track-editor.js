// Local rehearsal edits stay out of the scene and experiment schemas.
(function(root){
  'use strict';
  const mission=typeof module!=='undefined'&&module.exports?require('./mission.js'):root.StudioMission;
  const copy=x=>JSON.parse(JSON.stringify(x));
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const round=x=>Math.round(x*100)/100;
  const distance=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
  const point=(a,n)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(Number.isFinite);
  function extents(arr){
    const x=arr.map(a=>a[0]),y=arr.map(a=>a[1]);
    return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
  }
  function rectangle(a,b){return [[a[0],a[1]],[b[0],a[1]],[b[0],b[1]],[a[0],b[1]]]}
  function validate(scene,plan,track){
    const errors=[], warnings=new Set();
    const fail=err=>({ok:false,errors:[err],warnings:[]});
    const ref=plan.tracks.find(t=>t.id===track?.id), b=scene.bounds;
    if(!ref||track.name!==ref.name||!point(track.target,3)||distance(track.target,ref.target)>1e-6)
      return fail('机号或观察目标与场景不符');
    const points=track.points;
    if(!Array.isArray(points)||points.length<3||points.length>8)return fail('请保留 3 至 8 个观察点');
    const inMap=([x,y])=>x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY;
    for(const [i,p] of points.entries()){
      if(!point(p,3)||!inMap(p)||p[2]<b.minZ||p[2]>b.maxZ)
        return fail('点 '+(i+1)+' 坐标超出场景范围');
    }
    if(track.area!==undefined){
      const a=track.area;
      if(!Array.isArray(a)||![0,4].includes(a.length))return fail('作业区应为空或四角矩形');
      if(a.length){
        if(!Array.from(a).every(p=>point(p,2)&&inMap(p)))return fail('作业区角点超出场景');
        const [x,y,X,Y]=extents(a);
        if(X-x<.1||Y-y<.1||a.some(([u,v],i)=>{
          const [r,s]=a[(i+1)%4];
          return !(u===x||u===X)||!(v===y||v===Y)||((r===u)===(s===v))||distance([u,v],a[(i+2)%4])===0;
        }))return fail('请在俯视图拖出完整矩形');
        const i=points.findIndex(([u,v])=>u<x||u>X||v<y||v>Y);
        if(i!==-1)return fail('点 '+(i+1)+' 超出作业区');
      }
    }
    let length=0,minGap=Infinity,blocked=0,samples=0;
    // Bounded sampling intentionally gives study hints, not collision certification.
    for(let i=1;i<points.length;i++){
      const p=points[i-1], q=points[i], span=distance(p,q);
      const steps=clamp(Math.ceil(span),3,24);
      length+=span;
      for(let k=i===1?0:1;k<=steps;k++){
        const pos=p.map((u,j)=>u+(q[j]-u)*k/steps);
        if(distance(pos,track.target)<.05)return fail('观察点与目标重合');
        const sec=(i-1+k/steps)*plan.duration/(points.length-1);
        const r=mission.inspect(scene,{pos,target:track.target},sec);
        if(r.clearance<=0)return fail('第 '+i+' 段与场景模型重叠，请调整位置或高度');
        minGap=Math.min(minGap,r.clearance);
        if(r.occluder)blocked++;
        samples++;
        if(mission.sample(plan,sec).some(o=>o.id!==track.id&&distance(pos,o.pos)<2))
          return fail('第 '+i+' 段与其他机位过近（小于 2 m）');
        for(const msg of r.issues)warnings.add(msg);
      }
    }
    if(length<.1)return fail('至少需要一段可观察的位移');
    return {ok:true,errors,warnings:[...warnings],length,minGap,blocked,samples};
  }

  const css=`
  #dialog:has(#trackEdit){width:min(958px,96vw);padding:18px 20px;max-height:96dvh}
  #trackEdit{font-size:13px;color:var(--muted)}
  #trackEdit .te-grid{display:grid;grid-template-columns:minmax(0,1fr) 268px;gap:18px}
  #trackEdit .te-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
  #trackEdit .te-row b{color:var(--text);font-weight:600;margin-right:auto}
  #trackEdit button{font-size:13px;padding:0 10px}
  #trackEdit button[aria-pressed=true]{color:var(--sea);background:var(--soft);border-color:#488882}
  #trackEdit svg{background:#101e28;width:100%;overflow:hidden;touch-action:none;border:1px solid var(--line);border-radius:6px;user-select:none}
  #trackEdit svg text{pointer-events:none;font:600 13px system-ui,sans-serif}
  #trackEdit [data-node]{cursor:grab}
  #trackEdit [data-node]:hover circle{stroke:white;stroke-width:2.5}
  #trackEdit .te-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;margin:8px 0 12px}
  #trackEdit .te-side{display:flex;flex-direction:column;gap:10px;min-width:0}
  #trackEdit .te-side hr{border:0;border-top:1px solid var(--rule);width:100%;margin:2px 0}
  #trackEdit .te-field{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
  #trackEdit .te-field label{min-width:0;font-size:12px}
  #trackEdit .te-field input{display:block;width:100%;padding:0 6px;margin-top:4px;font-size:14px}
  #trackEdit #teNodes{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}
  #trackEdit #teNotice{font-size:12px;line-height:1.7;overflow-wrap:anywhere}
  #trackEdit .te-footer{margin-top:14px;padding-top:12px;border-top:1px solid var(--rule)}
  #trackEdit #teNote{margin-right:auto;font-size:12px}
  #trackEdit #teProfile{margin-top:6px}
  #trackEdit .te-side small{font-size:12px;line-height:1.6}
  #dialog:has(#trackEdit.te-peek){margin:auto auto clamp(12px,8vh,80px);width:fit-content;max-width:96vw;padding:9px 11px;background:#112632f5}
  #dialog:has(#trackEdit.te-peek)::backdrop{background:transparent;backdrop-filter:none}
  #dialog:has(#trackEdit.te-peek)>.bar,#trackEdit.te-peek :is(.te-grid,#teReset,#tePreview),#trackEdit:not(.te-peek) #teEdit{display:none}
  #trackEdit.te-peek .te-footer{margin:0;padding:0;border:none}
  #trackEdit.te-peek #teNote{padding-inline:5px;color:var(--sea)}
  @media(max-width:550px){#trackEdit.te-peek #teNote{display:none}}
  @media(max-width:760px){#trackEdit .te-grid{grid-template-columns:1fr}#trackEdit #teNodes{grid-template-columns:repeat(8,1fr)}#trackEdit #teNodes button{padding:0}}
  `;
  const markup=`<style>${css}</style><div id="trackEdit">
    <div class="te-grid"><div>
      <svg id="teMap" viewBox="0 0 600 306" aria-label="俯视图，可拖动点位调整东、北坐标"></svg>
      <div class="te-legend"><span style="color:var(--sea)">● 当前航段</span><span style="color:#ffd582">◆ 观察目标</span><span style="color:#98bcec">┄ 其他机位观察范围</span><span>北 ↑</span></div>
      <div class="te-row"><b>高度剖面 · m</b><span>上下拖动节点调整高度</span></div>
      <svg id="teProfile" viewBox="0 0 600 108" aria-label="高度剖面，可上下拖动节点"></svg>
    </div>
    <div class="te-side">
      <div class="te-row"><b id="teName"></b><button type="button" id="teFit">全局</button></div>
      <div id="teNodes"></div>
      <div class="te-field">${['东 X','北 Y','高 Z'].map((n,k)=>'<label>'+n+' / m<input type="number" required step="any" id="te'+'XYZ'[k]+'" data-axis="'+k+'"></label>').join('')}</div>
      <div class="te-row"><button type="button" id="teAdd">＋ 插入点</button><button type="button" id="teRemove">删除点</button></div>
      <hr><div class="te-row"><b>作业区</b><button type="button" id="teDraw">框选矩形</button><button type="button" id="teClear">清空</button></div>
      <small id="teArea"></small>
      <hr><div class="te-row"><b>排演检查</b><span id="teGrade"></span></div>
      <div id="teNotice" role="status"></div>
    </div></div>
    <div class="te-row te-footer"><button type="button" id="teReset">恢复默认</button><span id="teNote">拖动编号点改变位置，应用前可预览</span><button type="button" id="teEdit">返回编辑</button><button type="button" id="teCancel">取消</button><button type="button" id="tePreview">预览</button><button type="button" id="teApply" class="primary">应用航段</button></div>
  </div>`;

  function openTrackEditor({scene,plan,focus,openDialog,close,onPreview,onApply,onCancel}){
    const original=plan.tracks.find(t=>t.id===focus);
    if(!original)throw Error('没有找到观察机位');
    const fresh=()=>copy(mission.plan(scene).tracks.find(t=>t.id===focus));
    const clean=({id,name,target,points,area})=>copy({id,name,target,points,...(area?.length?{area}:{})});
    let draft=clean(original), selected=0, full=false, draw=false, drag=null, frame=0, done=false;
    openDialog('编辑观察航段',markup);
    const dlg=document.getElementById('dialog'), $=id=>dlg.querySelector('#te'+id);
    const map=$('Map'), profile=$('Profile'), axes=['X','Y','Z'].map($);
    const abort=new AbortController(), on=(el,k,fn)=>el.addEventListener(k,fn,{signal:abort.signal});
    const bounds=scene.bounds, p=scene.params;
    let cx,cy,scale,lo,hi;
    const xy=([x,y])=>[300+(x-cx)*scale,153-(y-cy)*scale];
    const side=(pt,i)=>[44+530*i/(draft.points.length-1),88-72*(pt[2]-lo)/(hi-lo)];
    function fit(){
      const all=full?plan.tracks.flatMap(t=>[...t.points,t.target]):[];
      const [x,y,X,Y]=extents([...all,...draft.points,draft.target,...(draft.area||[])]);
      cx=(x+X)/2;cy=(y+Y)/2;
      scale=Math.min(494/Math.max(23,X-x),230/Math.max(19,Y-y));
      const z=draft.points.map(v=>v[2]);
      lo=Math.max(0,Math.floor(Math.min(...z)-5));hi=Math.min(200,Math.ceil(Math.max(...z)+5));
    }
    function line(coords,color,width=2,extra=''){
      return '<polyline points="'+coords.join(' ')+'" stroke="'+color+'" stroke-width="'+width+'" fill="none" '+extra+'/>';
    }
    function box(x,y,w,h,c,extra=''){
      const [u,v]=xy([x,y]);
      return '<rect x="'+(u-w*scale/2)+'" y="'+(v-h*scale/2)+'" width="'+(w*scale)+'" height="'+(h*scale)+'" fill="'+c+'" '+extra+'/>';
    }
    function nodes(coords){
      return coords.map(([x,y],i)=>'<g data-node="'+i+'" transform="translate('+x+','+y+')"><circle r="12" fill="'+(i===selected?'#79ead6':'#143d43')+'" stroke="#82e8d5" stroke-width="1.5"/><text y="4" text-anchor="middle" fill="'+(i===selected?'#102f35':'white')+'">'+(i+1)+'</text></g>')
        .sort((a,b)=>Number(a.includes('data-node="'+selected+'"'))-Number(b.includes('data-node="'+selected+'"'))).join('');
    }
    function paint(){
      const w=p.bridgeWidth, bank=p.waterWidth/2, span=.38*p.waterWidth, end=2*span+20;
      let bg=box(0,0,bank*2,850,'#163847');
      for(const dir of [-1,1]){
        bg+=box(dir*(bank+12+p.roadWidth/2),0,p.roadWidth,850,'#34414a');
        bg+=box(dir*bank,0,.18,850,'#6390a1');
      }
      for(const o of scene.objects){
        if(o.kind==='drone')continue;
        const [x,y]=xy([o.x,o.y]);
        if(x<-o.w*scale||x>600+o.w*scale||y<-o.d*scale||y>306+o.d*scale)continue;
        bg+=box(o.x,o.y,o.w,o.d,o.kind==='tree'?'#27544d':o.kind==='building'?'#405267':'#ceac6d',
          'transform="rotate('+o.yaw+' '+x+' '+y+')"');
      }
      bg+=box(0,0,end*2,w,'#45545f','stroke="#71818e"')+line([xy([-end,0]),xy([end,0])],'#a1acb3',1,'stroke-dasharray="6 5"');
      for(const dir of [-1,1]){
        bg+=box(dir*span,0,4.8,w+5.2,'#718998');
        for(const n of [-1,1])bg+=box(dir*span,n*(w/2+1),3.9,2.7,'#a7bac3');
      }
      for(const t of plan.tracks)if(t.id!==focus){
        const [x,y]=xy(t.target);
        bg+='<polygon points="'+[t.target,...t.points].map(xy).join(' ')+'" fill="#85abef18" stroke="#92b8ef99" stroke-dasharray="5 5"/>';
        bg+=line(t.points.map(xy),'#8aaae0',1.4)+'<text x="'+x+'" y="'+y+'" fill="#a6c7ef">'+t.id+'</text>';
      }
      if(draft.area)bg+='<polygon points="'+draft.area.map(xy).join(' ')+'" fill="#e7ae4526" stroke="#f4c875" stroke-width="2" stroke-dasharray="6 4"/>';
      const target=xy(draft.target), points=draft.points.map(xy), profilePoints=draft.points.map(side);
      bg+=line([points[selected],target],'#ffda85',1.5,'stroke-dasharray="4 4"')+
        '<rect x="-5" y="-5" width="10" height="10" fill="#ffda85" transform="translate('+target.join(' ')+')rotate(45)"/>';
      const metres=[.5,1,2,5,10,20,50,100,200,500].filter(v=>v*scale<=92).pop()||.5;
      bg+='<path stroke="white" stroke-width="2" d="M15 285 v4 h'+(metres*scale)+' v-4"/><text x="15" y="280" fill="white">'+metres+' m</text>';
      map.innerHTML=bg+line(points,'#65f7db',2.8)+nodes(points);
      profile.innerHTML=[lo,(lo+hi)*.5,hi].map((v,i)=>'<text x="3" y="'+(92-i*36)+'" fill="#a3bdcc">'+v+'</text>'+line([[34,88-i*36],[596,88-i*36]],'#314554',1)).join('')+
        line(profilePoints,'#65f7db')+nodes(profilePoints);
    }
    function check(){
      const r=axes.some(a=>!a.validity.valid)?{ok:false,errors:['请填写完整的数值坐标']}:validate(scene,plan,draft);
      $('Apply').disabled=$('Preview').disabled=!r.ok;
      $('Grade').textContent=!r.ok?'需修改':r.warnings.length?'有干扰':'无提示';
      $('Grade').style.color=!r.ok?'#ffa192':r.warnings.length?'#ffd582':'var(--sea)';
      $('Notice').textContent=r.ok?'航程 '+r.length.toFixed(1)+' m · 最小净距约 '+r.minGap.toFixed(1)+' m。视线遮挡 '+r.blocked+'/'+r.samples+' 个采样点。'+r.warnings.join('、'):r.errors[0];
      return r.ok;
    }
    function render(refit=false,updateInputs=true){
      if(refit)fit();
      if(updateInputs)axes.forEach((a,k)=>a.value=round(draft.points[selected][k]));
      $('Nodes').innerHTML=draft.points.map((_,i)=>'<button type="button" data-pick="'+i+'" aria-pressed="'+(i===selected)+'">0'+(i+1)+'</button>').join('');
      $('Add').disabled=draft.points.length>=8;$('Remove').disabled=draft.points.length<=3;
      $('Fit').textContent=full?'聚焦':'全局';
      $('Draw').setAttribute('aria-pressed',draw);
      map.style.cursor=draw?'crosshair':'default';
      $('Clear').disabled=!draft.area&&!draw;
      const [x,y,X,Y]=extents(draft.area||[[0,0]]);
      $('Area').textContent=draw?'在俯视图拖出矩形，框住全部观察点。':draft.area?'矩形 '+round(X-x)+' × '+round(Y-y)+' m · 仅约束当前航段':'未限定。可框选航段活动范围。';
      paint();
      if(!drag)check();
    }
    $('Name').textContent=focus+' · '+draft.name;
    on($('Nodes'),'click',e=>{
      if(e.target.dataset.pick!==undefined){selected=Number(e.target.dataset.pick);render()}
    });
    axes.forEach((a,k)=>{
      a.min=[bounds.minX,bounds.minY,bounds.minZ][k];a.max=[bounds.maxX,bounds.maxY,bounds.maxZ][k];
      on(a,'input',()=>{
        if(a.validity.valid){draft.points[selected][k]=a.valueAsNumber;render(true,false)}else check();
      });
    });
    on($('Fit'),'click',()=>{full=!full;render(true)});
    on($('Add'),'click',()=>{
      const a=draft.points, j=Math.min(selected,a.length-2);
      a.splice(j+1,0,a[j].map((v,i)=>(v+a[j+1][i])*.5));selected=j+1;render(true);
    });
    on($('Remove'),'click',()=>{
      draft.points.splice(selected,1);selected=Math.min(selected,draft.points.length-1);render(true);
    });
    on($('Draw'),'click',()=>{draw=!draw;render()});
    on($('Clear'),'click',()=>{draw=false;delete draft.area;render(true)});
    on($('Reset'),'click',()=>{draft=fresh();selected=0;draw=false;full=false;render(true)});
    function local(svg,e){
      const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      return svg===profile?[round(clamp(lo+(88-pt.y)*(hi-lo)/72,0,200))]:
        [round(clamp(cx+(pt.x-300)/scale,bounds.minX,bounds.maxX)),round(clamp(cy+(153-pt.y)/scale,bounds.minY,bounds.maxY))];
    }
    for(const svg of [map,profile]){
      on(svg,'pointerdown',e=>{
        if(drag||e.button!==0)return;
        const node=e.target.closest('[data-node]'), area=draw&&svg===map;
        if(!area&&!node)return;
        e.preventDefault();
        if(!area)selected=Number(node.dataset.node);
        drag={id:e.pointerId,start:local(svg,e),area,before:copy(draft)};
        svg.setPointerCapture(e.pointerId);render();
      });
      function move(e){
        if(!drag||drag.id!==e.pointerId)return;
        const v=local(svg,e);
        if(drag.area)draft.area=rectangle(drag.start,v);
        else{
          const pt=draft.points[selected], origin=drag.before.points[selected];
          const limits=[[bounds.minX,bounds.maxX],[bounds.minY,bounds.maxY],[0,200]];
          v.forEach((n,k)=>{
            const axis=svg===profile?2:k;
            pt[axis]=clamp(round(origin[axis]+n-drag.start[k]),...limits[axis]);
          });
        }
        if(!frame)frame=requestAnimationFrame(()=>{frame=0;render()});
      }
      on(svg,'pointermove',move);
      function end(e){
        if(!drag||drag.id!==e.pointerId)return;
        if(e.type==='pointerup'){
          move(e);if(drag.area)draw=false;
        }else draft=drag.before;
        cancelAnimationFrame(frame);frame=0;drag=null;render(true);
      }
      for(const type of ['pointerup','pointercancel','lostpointercapture'])on(svg,type,end);
    }
    function finish(apply){
      if(done)return;
      done=true;abort.abort();cancelAnimationFrame(frame);
      if(dlg.open)close();
      if(apply)onApply(clean(draft));else onCancel();
    }
    on($('Preview'),'click',()=>{
      if(!check())return;
      onPreview(clean(draft));
      $('Note').textContent=focus+' · 草稿预览';
      dlg.querySelector('#trackEdit').classList.add('te-peek');
      $('Edit').focus({preventScroll:true});
    });
    on($('Edit'),'click',()=>{
      dlg.querySelector('#trackEdit').classList.remove('te-peek');
      $('Note').textContent='修改后重新预览，取消恢复原航段';
      $('Preview').focus({preventScroll:true});
    });
    on($('Apply'),'click',()=>{if(check())finish(true)});
    on($('Cancel'),'click',()=>finish(false));
    on(dlg,'cancel',e=>{e.preventDefault();finish(false)});
    on(dlg,'close',()=>{if(!dlg.open)finish(false)});
    render(true);
  }
  root.openTrackEditor=openTrackEditor;
  root.StudioTrack=Object.freeze({validate});
  if(typeof module!=='undefined'&&module.exports)module.exports=root.StudioTrack;
})(globalThis);
