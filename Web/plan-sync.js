/* A web edit is local until the exact selection and geometry are acknowledged.
   All writes for one plan share a queue. A delayed preview cannot undo a cancel. */
(function(root){
  'use strict';
  function create({state:s,command,connected,applied,editor,collect,validate,refresh,receipt,log}){
    const $=id=>document.getElementById(id);
    let revision=0, timer, chain=Promise.resolve(), acknowledged='', pending=0, issue='', fixed=[], generation=0, hadDraft=false, confirmedAt=0;
    const signature=p=>JSON.stringify([p.vehicleIds,p.points.map(a=>[a.mapX,a.mapY,a.aglM]),p.polygon.map(a=>[a.mapX,a.mapY])]);
    function payload(){const p=collect();if($('planScope').value==='fixed')p.vehicleIds=[...fixed];return p}
    function update(){
      const p=payload(),active=s.planDirty||s.planPhase==='draft',valid=validate(p),can=connected(),empty=!p.points.length&&!p.polygon.length;
      const exact=!!acknowledged&&signature(p)===acknowledged;
      $('planState').textContent=pending?'同步中':!can&&active?'本地草稿':s.planDirty?'未同步':s.planPhase==='applied'?'已应用':exact?'已预览':'未编辑';
      $('planCheck').textContent=issue||(!can?'等待 UE 连接':empty?'画线至少 2 点，画区至少 3 点':valid|| (p.vehicleIds.length+' 架 · '+(active?(exact?'三维草稿已同步':'待预览'):'已生效')));
      $('planCheck').classList.toggle('warning-text',!!issue||(!empty&&!!valid));
      $('previewPlan').disabled=!can||!!valid||!!pending||!active;
      $('applyPlan').disabled=!can||!exact||!!valid||!!pending||!active||s.planDirty;
      $('cancelPlan').disabled=!active&&!hadDraft&&!pending;
    }
    function install(plan,phase){
      fixed=[...(plan?.vehicleIds||[])];
      if(fixed.length){const f=$('planScope').querySelector('[value=fixed]');f.hidden=false;f.textContent='方案成员 · '+fixed.length+' 架';$('planScope').value='fixed'}
      else if($('planScope').value==='fixed')$('planScope').value='selected';
      s.points=(plan?.points||[]).map(p=>({...p}));s.polygon=(plan?.polygon||[]).map(p=>({...p}));
      s.history=[];s.planDirty=false;s.planPreview=!!plan;s.planPhase=phase;
      s.loadedPlanRevision=applied()?.updatedAt;editor.reset();issue='';acknowledged=phase==='draft'?signature(payload()):'';
    }
    function reset(){confirmedAt=0;generation++;revision++;clearTimeout(timer);fixed=[];acknowledged='';hadDraft=false;issue='';s.loadedPlanRevision=null;editor.reset();$('planScope').value='selected'}
    function readback(){
      if(pending||s.planDirty||s.data?.serverTime<confirmedAt)return;
      const p=applied(),draft=s.data?.plans?.find(p=>p.planId===s.planId&&p.phase==='draft');
      if(s.planPhase==='empty'&&draft){install(draft,'draft');hadDraft=true;return}
      if(s.planPhase==='draft'){
        if(acknowledged&&(!draft||signature(draft)!==acknowledged)){
          acknowledged='';s.planPreview=false;s.planDirty=true;issue='副屏草稿变化，请核对后重新预览';
        }
        return;
      }
      if(p&&p.updatedAt!==s.loadedPlanRevision)install(p,'applied');
      if(!p&&s.planPhase==='applied')install(null,'empty');
    }
    function enqueue(phase,automatic=false){
      clearTimeout(timer);
      const p=payload(),sig=signature(p),rev=revision,epoch=generation,session=s.data?.sessionId;
      if(phase==='apply'&&(sig!==acknowledged||s.planDirty||pending||s.planPhase!=='draft'))return;
      if(phase!=='cancel'&&phase!=='withdraw'&&validate(p)){issue=validate(p);update();return}
      pending++;update();
      chain=chain.then(async()=>{
        if(epoch!==generation||rev!==revision&&phase!=='cancel')return;
        const remove=phase==='withdraw'||phase==='cancel';
        if(!connected()||session!==s.data?.sessionId){
          if(phase==='cancel'&&!hadDraft){install(applied(),applied()?'applied':'empty');return}
          issue='未连接，保留本地修改，重连后请核对';return
        }
        const label={draft:'预览空间草稿',apply:'应用空间方案',cancel:'取消空间草稿',withdraw:'移除过期预览'}[phase];
        const r=await command('plan',remove?{phase:'cancel',planId:p.planId}:{phase,...p},label,{quiet:automatic,sessionId:session});
        if(epoch!==generation)return;
        if(!r){issue=label+'未获确认，请重试';return}
        confirmedAt=Math.max(confirmedAt,Number(r.appliedAt)||0);hadDraft=phase==='draft';
        if(rev!==revision||sig!==signature(payload()))return;
        if(phase==='withdraw'){acknowledged='';return}
        issue='';
        if(phase==='cancel'){install(applied(),applied()?'applied':'empty');editor.mode('none')}
        if(phase==='apply'){
          install(p,'applied');s.loadedPlanRevision=null;editor.mode('none');log(label+' · '+p.vehicleIds.length+' 架 · '+p.points.length+' 航点');
        }
        if(phase==='draft'){s.planDirty=false;s.planPreview=true;s.planPhase='draft';acknowledged=sig}
        if(!automatic)receipt(label+'已确认'+(phase==='apply'?'，未启动执行':''),'success');
      }).catch(e=>{issue='草稿处理失败 · '+e.message}).finally(()=>{pending--;refresh();update()});
      return chain;
    }
    function changed(){
      clearTimeout(timer);revision++;acknowledged='';issue='';s.planDirty=true;s.planPreview=false;s.planPhase='draft';update();
      if(connected()&&$('autoPreview').checked){
        timer=setTimeout(()=>{if(!validate(payload()))enqueue('draft',true);else if(hadDraft||pending)enqueue('withdraw',true)},300)
      }
    }
    $('planScope').addEventListener('change',changed);
    $('autoPreview').addEventListener('change',()=>{clearTimeout(timer);if($('autoPreview').checked&&s.planDirty)changed()});
    for(const [id,phase] of [['previewPlan','draft'],['cancelPlan','cancel'],['applyPlan','apply']]){
      $(id).addEventListener('click',()=>{if(phase==='cancel'){revision++;clearTimeout(timer)}enqueue(phase)})
    }
    function appliedMatches(){
      const latest=applied();
      return !!latest&&!pending&&s.data.serverTime>=confirmedAt&&s.planPhase==='applied'&&!s.planDirty
        &&s.loadedPlanRevision===latest.updatedAt&&signature(payload())===signature(latest);
    }
    return {reset,update,changed,readback,payload,appliedMatches,scopeChanged(type){
      if($('planScope').value===type&&(s.points.length||s.polygon.length))changed()
    }};
  }
  root.SwarmPlanSync={create};
})(window);
