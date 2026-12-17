/* A local, deterministic inspection pass. Never writes control state to the ground station. */
(() => {
  'use strict';
  window.createRehearsal=function({view,ico,esc,tasks,notice,openDialog,download,close,play,snapshot,isComparing,update,meteo,changeTask}){
    const $=s=>document.querySelector(s), model=window.StudioMission;
    const controls=$('#missionCameras'), list=$('#flightList'), seek=$('#flightSeek'), start=$('#flightPlay');
    const panel=$('#missionPanel'), entry=$('#rehearse'), picker=$('#focusDrone'), chooser=$('#missionTask');
    const clock=s=>new Date(Math.round(s*10)*100).toISOString().slice(14,21);
    const label=(el,v)=>{if(el.textContent!==v)el.textContent=v};
    const metric=(key,value)=>'<div><dt>'+key+'</dt><dd>'+value+'</dd></div>';
    let current=null,focus='U01',camera='overview',t=0,anchor=0,running=false,frame=0,last=-1e6,signature='';
    let context=null, draft=null;
    const edits=new Map();
    const regionKey=(scene,plan=model.plan(scene))=>scene.sceneId+'|'+JSON.stringify(plan);
    function routesFor(scene){return Array.from(edits.get(regionKey(scene))?.values()||[])}
    function loadRoutes(scene,routes){
      edits.set(regionKey(scene),new Map(routes.map(track=>[track.id,cleanTrack(track)])));
    }
    const geometryKey=plan=>context.sceneId+'|'+JSON.stringify(plan);
    const cleanTrack=({id,name,target,points,area})=>({id,name,target,points,...(area?.length?{area}:{})});
    function editedPlan(){
      const plan=model.plan(context),map=edits.get(geometryKey(plan));
      if(map)plan.tracks=plan.tracks.map(track=>map.get(track.id)||track);
      if(draft)plan.tracks=plan.tracks.map(track=>track.id===draft.id?
        {...draft,draft:true,baseline:track.points}:track);
      $('#editTrack').classList.toggle('changed',!!map?.size);
      return plan;
    }
    function editTrack(){
      if(!current||isComparing())return;
      seekTo(time());
      const oldCamera=camera, original=model.plan(context), key=geometryKey(original);
      const finish=()=>{draft=null;camera=oldCamera;refresh()};
      window.openTrackEditor({scene:context,plan:structuredClone(current),focus,openDialog,close,
        onPreview(track){
          draft=cleanTrack(track);camera='overview';refresh();
        },
        onApply(track){
          const map=edits.get(key)||new Map();
          if(!track||JSON.stringify(cleanTrack(track))===JSON.stringify(cleanTrack(original.tracks.find(r=>r.id===focus))))map.delete(focus);
          else map.set(focus,cleanTrack(track));
          edits.set(key,map);finish();
          notice('已应用，演练保持暂停。保存方案或下载「观察记录」可保留航段。',4200);
        },
        onCancel:finish
      });
    }
    function time(){return current&&running?Math.min(current.duration,t+(performance.now()-anchor)/1000):t}
    const observed=sec=>model.sample(current,sec).map(row=>({...row,...model.inspect(context,row,sec)}));
    function readings(sec){
      const rows=observed(sec), active=rows.find(r=>r.id===focus);
      const n=rows.reduce((a,r)=>a+r.issues.length,0), count=rows.filter(r=>r.issues.length).length;
      label($('#fleetHealth'),n?n+' 条环境提示 · 涉及 '+count+' 架':'当前无环境提示');
      $('#fleetHealth').classList.toggle('attention',n>0);
      for(let i=0;i<rows.length;i++){
        const row=rows[i], b=list.children[i], paused=!running||isComparing();
        const held=row.speed===0;
        b.classList.toggle('on',row.id===focus);
        b.setAttribute('aria-pressed',row.id===focus);
        b.classList.toggle('attention',!!row.issues.length);
        label(b.querySelector('small'),row.issues.length?'△ '+row.issues.length:held?'驻留':'✓');
        const len=(a,b)=>Math.hypot(...a.map((x,j)=>x-b[j]));
        const segments=row.points.slice(1).map((point,j)=>len(point,row.points[j]));
        const step=(row.points.length-1)*sec/current.duration;
        const done=segments.reduce((v,d,j)=>v+d*Math.min(1,Math.max(0,step-j)),0);
        const rate=100*done/Math.max(.001,segments.reduce((a,v)=>a+v,0));
        b.style.setProperty('--progress',rate+'%');
        b.title=row.id+' · '+row.name+'　'+rate.toFixed(0)+'%　'+(held?'驻留':paused?'已暂停':'观察中')+'　'+row.issues.join('、');
      }
      label($('#currentId'),focus);
      const m=v=>v.toFixed(1)+' m';
      $('#flightReadouts').innerHTML=metric('目标斜距',m(active.distance))+metric('模型净距 ≈',m(active.clearance))+
        metric('横风分量',active.crosswind.toFixed(1)+' m/s')+metric('视线透过率 ≈',Math.round(100*active.transmission)+'%')+
        metric('太阳夹角',context.params.night?'—':active.sunAngle.toFixed(0)+'°')+metric('降雨强度',active.rain+' mm/h');
      label($('#flightNotes'),active.issues.join(' · ')||'当前视线无提示');
      $('#flightNotes').classList.toggle('attention',!!active.issues.length);
      const held=rows.filter(r=>r.speed===0).length;
      label($('#flightStrip'),focus+'  ·  '+active.name+'　'+(camera==='quad'?'UE 单路联动':'Z '+m(active.pos[2])+'　'+(running?active.speed:0).toFixed(1)+' m/s'));
      label($('#flightHint'),context.task===3?held+' / '+rows.length+' 架抵达':camera==='quad'?'点画面切换 UE 焦点机':'暂停后调环境，按住 G 对照');
      label($('#flightClock'),clock(sec));
      seek.value=sec;seek.style.setProperty('--v',100*sec/current.duration+'%');
      meteo(context.params);
    }
    function draw(){
      if(!current)return;
      const sec=time(),now=performance.now();
      view.setMission(current,focus,camera,sec);
      if(now-last>=180||!running||sec>=current.duration){last=now;readings(sec)}
    }
    function loop(){
      if(!current||!running)return;
      if(time()>=current.duration){seekTo(current.duration);return}
      draw();frame=requestAnimationFrame(loop);
    }
    function sync(){
      if(!current)return;
      last=-1e6;picker.value=focus;
      document.body.dataset.lens=camera;
      for(const b of controls.querySelectorAll('button')){
        b.setAttribute('aria-pressed',b.dataset.cam===camera);b.classList.toggle('on',b.dataset.cam===camera);
      }
      start.innerHTML=ico(running?'pause':'play')+(running?'暂停':t>=current.duration?'重播':t?'继续':'开始演练');
      draw();update();
    }
    function seekTo(value,resume=false){
      if(!current)return;
      cancelAnimationFrame(frame);
      running=resume;t=Math.max(0,Math.min(current.duration,value));anchor=performance.now();
      sync();if(running)frame=requestAnimationFrame(loop);
    }
    function togglePlay(){
      if(!current||isComparing())return;
      seekTo(!running&&t>=current.duration?0:time(),!running);
    }
    function pick(id){
      if(!current?.tracks.some(row=>row.id===id))return;
      focus=id;sync();document.body.classList.remove('left');
    }
    function refresh(){
      if(!current)return;
      context=snapshot();
      if(isComparing()&&running){t=time();running=false;cancelAnimationFrame(frame)}
      const next=editedPlan();
      const key=JSON.stringify(next);
      if(signature!==key){
        current=next;signature=key;
        if(!current.tracks.some(row=>row.id===focus))focus=current.tracks[0].id;
        list.innerHTML=current.tracks.map(row=>'<button data-track="'+row.id+'"><b>'+row.id+'</b><span>'+esc(row.name)+'</span><small></small></button>').join('');
        picker.innerHTML=current.tracks.map(row=>'<option>'+row.id+'</option>').join('');
        label($('#missionTotal'),current.tracks.length+' 架');
        seek.max=current.duration;label($('#flightDuration'),clock(current.duration));
      }
      chooser.value=context.task;sync();
    }
    function toggle(){
      if(isComparing())return;
      const enter=!current;
      play(false);running=false;t=0;cancelAnimationFrame(frame);
      document.body.classList.toggle('rehearsing',enter);
      document.body.classList.remove('wide','left','right');
      for(const el of [controls,panel,$('#timeline'),$('#flightStrip')])el.hidden=!enter;
      label(entry.querySelector('span'),enter?'退出演练':'任务演练');
      entry.setAttribute('aria-pressed',enter);
      if(enter){
        camera='overview';focus='U01';signature='';current={};refresh();
      }else{
        current=null;context=null;delete document.body.dataset.lens;
        view.setMission(null);meteo(snapshot().params);update();
      }
    }
    function review(){
      const sec=time();seekTo(sec);
      const rows=observed(sec);
      openDialog('全群环境提示 · '+clock(sec),'<p>按机号查看目标。提示基于各机到指定观察点的视线，手动偏转镜头不改变计算基准。</p>'+
        rows.map(r=>'<button class="wide" data-check="'+r.id+'">'+ico('focus')+'<span><b>'+r.id+'　'+esc(r.name)+'</b><small>'+esc(r.issues.join('、')||'暂无提示')+'</small></span></button>').join('')+
        '<p>几何遮挡按包围盒估计。进度条显示已走过的路径长度比例。环境提示不代表实际故障或作业合格。</p>');
      document.querySelectorAll('[data-check]').forEach(b=>b.onclick=()=>{close();camera='onboard';pick(b.dataset.check)});
    }
    function exportFrame(){
      const seconds=time();seekTo(seconds);
      const routes=routesFor(context);
      download('observation.json',{format:'studio-observation/1',scene:context,seconds,focus,camera,routes,
        basis:'ENU / m / s · scripted target sightlines',duration:current.duration,tracks:observed(seconds)});
    }
    function restore(record){
      loadRoutes(record.scene,record.routes||[]);
      if(!current)toggle();
      else refresh();
      focus=record.focus;camera=record.camera;view.centerMission();seekTo(record.seconds);
      notice('已还原观察时刻与目标，镜头按标准方向取景。');
    }
    chooser.innerHTML=tasks.map((task,i)=>'<option value="'+i+'">'+task+'</option>').join('');
    chooser.onchange=()=>changeTask(+chooser.value);
    controls.onclick=e=>{const mode=e.target.closest('[data-cam]')?.dataset.cam;if(mode){camera=mode;sync()}};
    picker.onchange=()=>pick(picker.value);view.onMissionFocus=pick;
    list.onclick=e=>pick(e.target.closest('[data-track]')?.dataset.track);
    entry.onclick=toggle;start.onclick=togglePlay;
    seek.oninput=()=>seekTo(+seek.value);
    $('#flightHome').onclick=()=>seekTo(0);
    $('#reviewConditions').onclick=review;
    $('#editTrack').onclick=editTrack;
    $('#flightSave').onclick=exportFrame;
    return {refresh,toggle,time,togglePlay,restore,routesFor,loadRoutes,active:()=>!!current,orbit(){if(current){camera='overview';sync()}},
      resetTime(){if(current){running=false;t=0;cancelAnimationFrame(frame);focus='U01';camera='overview'}},
      envelope(){return current?{mission:{...current,focus,camera:camera==='quad'?'onboard':camera,time:time(),running}}:{}}
    };
  };
})();
