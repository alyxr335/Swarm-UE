// The engine owns persistence. Never write defaults from a stale page or a
// disconnected client, and never replace an edit with a polling response.
(function (root) {
  'use strict';
  const fields = [
    ['Turn','turnRate','长按转速',5,180,5,60,'°/s'],
    ['Turn','tapDegrees','点按角度',0.5,10,0.5,2,'°'],
    ['Turn','dragScale','拖拽灵敏度',0.02,0.60,0.02,0.18,''],
    ['Zoom','zoomStep','点按 / 滚轮',1,20,1,5,'°'],
    ['Zoom','zoomRate','长按变焦',5,90,5,30,'°/s'],
    ['Move','moveSpeed','水平 WASD',1,20,1,8,' m/s'],
    ['Move','liftSpeed','升降 Q / E',1,10,1,8,' m/s']
  ];
  const defaults = {cameraWASD:false};
  for(const [,key,,,,,value] of fields) defaults[key]=value;
  const valid = p => typeof p?.cameraWASD === 'boolean' && fields.every(([,k,,min,max])=>
    Number.isFinite(p[k]) && p[k]>=min-1e-6 && p[k]<=max+1e-6);
  const same = (a,b) => a?.cameraWASD===b?.cameraWASD &&
    fields.every(([,k])=>Math.abs(a[k]-b[k])<1e-6);

  function mount({upper, getState, isConnected, command, releaseInputs, keyHint=()=>''}) {
    const $ = id=>document.getElementById(id);
    const modal=$('inputPreferences'), save=$('prefSave'), reset=$('prefDefaults');
    const status=$('prefStatus'), reload=$('prefReload'), close=$('prefClose');
    const binding=modal.querySelector('[name="prefBinding"][value="camera"]');
    const tabs=modal.querySelectorAll('.pref-tabs button');
    const knobs=[];
    let baseline=defaults, editSession, saving=false, message='', lastFocus;
    for (const [group,key,label,min,max,step,value,unit] of fields) {
      const row=document.createElement('div');
      row.className='pref-slider';
      row.innerHTML='<label></label><input type="range"><output></output>';
      const [caption,input,output]=row.children;
      Object.assign(input,{id:'pref-'+key,min,max,step,value});
      caption.htmlFor=input.id;
      caption.textContent=label;
      output.setAttribute('for',input.id);
      function display() {
        const value=Number(input.value);
        output.textContent=(key==='dragScale'?value.toFixed(2):value)+unit;
        input.setAttribute('aria-valuetext',output.textContent);
        input.style.setProperty('--progress',100*(value-min)/(max-min)+'%');
      }
      input.addEventListener('input',display);
      knobs.push({key,input,display});
      $('pref'+group).append(row);
    }
    function read() {
      const values={cameraWASD:binding.checked};
      for(const {key,input} of knobs) values[key]=Number(input.value);
      return values;
    }
    function fill(values) {
      for(const {key,input,display} of knobs) {
        input.value=values[key];
        display();
      }
      modal.querySelector('[value="'+(values.cameraWASD?'camera':'vehicle')+'"]').checked=true;
      explain();
    }
    function explain() {
      $('bindingHint').textContent=binding.checked
        ? '云台下 W / S 抬头下俯，A / D 左右转。其他视角保持原键位。'
        : 'UE 中 W 北、S 南、A 西、D 东。转动镜头请用方向键。';
    }
    function useLatest(data) {
      editSession=data?.sessionId;
      baseline=valid(data?.inputPreferences)?data.inputPreferences:defaults;
      fill(baseline);
      message='';
    }
    function update(data=getState()) {
      const connected=isConnected(), current=data?.inputPreferences;
      const supported=connected&&valid(current);
      if(!upper) {
        const hint=!connected?'连接 UE 后可调整云台':!supported?'当前 UE 版本未提供按键设置':
          data.nativeLayout==='quad'?'切回单路画面后再操作云台':
          data.viewMode!=='gimbal'?'选「机载云台」后用方向键转动镜头':
          keyHint()||(current.cameraWASD?'方向键或 WASD':'方向键')+'转动 · ＋ / − 变焦';
        if($('cameraKeyHint').textContent!==hint) $('cameraKeyHint').textContent=hint;
      }
      if(!modal.open) return;
      const dirty=!same(read(),baseline);
      const changed=supported&&(editSession!==data.sessionId||!same(current,baseline));
      if(changed&&!dirty&&!saving) useLatest(data);
      const conflict=changed&&dirty&&!saving;
      $('prefTuning').disabled=!supported||saving;
      save.disabled=!supported||saving||!dirty||conflict;
      reset.disabled=!supported||saving||conflict;
      reload.hidden=!conflict;
      close.disabled=saving;
      const line=saving?'正在等待 UE 确认…':
        !connected?'UE 未连接，可先查看新手指引。':
        !supported?'当前 UE 版本不支持操作设置，请更新副屏。':
        conflict?'副屏设置已变化。读取新值会放弃本页修改。':
        message||(dirty?'尚未保存，关闭将放弃修改。':'设置由本机 UE 保存，双屏共用。');
      status.classList.toggle('attention',!supported||conflict||dirty);
      if(status.textContent!==line) status.textContent=line;
    }
    function page(name) {
      for(const tab of tabs) {
        const key=tab.getAttribute('aria-controls');
        tab.setAttribute('aria-pressed',String(key===name));
        $(key).hidden=key!==name;
      }
      modal.querySelector('.pref-scroll').scrollTop=0;
    }
    function open(event) {
      if(modal.open) return;
      lastFocus=event.currentTarget;
      releaseInputs();
      useLatest(getState());
      page(valid(getState()?.inputPreferences)&&isConnected()?'prefTuning':'prefGuide');
      modal.showModal();
      update();
      modal.querySelector('.pref-tabs [aria-pressed=true]').focus();
    }
    $('openInputPreferences').addEventListener('click',open);
    $('cameraInputPreferences').addEventListener('click',open);
    for(const tab of tabs) tab.addEventListener('click',()=>page(tab.getAttribute('aria-controls')));
    modal.addEventListener('input',()=>{message='';explain();update()});
    close.addEventListener('click',()=>modal.close());
    modal.addEventListener('cancel',event=>{if(saving) event.preventDefault()});
    modal.addEventListener('close',()=>lastFocus?.focus({preventScroll:true}));
    reload.addEventListener('click',()=>{useLatest(getState());update()});
    reset.addEventListener('click',()=>{
      page('prefTuning');
      fill(defaults);
      message=same(defaults,baseline)?'已是默认值。':'已选默认值，保存后生效。';
      update();
    });
    save.addEventListener('click',async()=>{
      update();
      if(save.disabled) return;
      const preferences=read();
      saving=true;
      update();
      try {
        const response=await command('inputPreferences',{preferences},'保存操作设置');
        if(response?.status==='completed') {
          // The next snapshot owns the baseline, including any changes made
          // in the UE window while saving.
          baseline=preferences;
          message='设置已保存，双屏已同步。';
          status.textContent=message;
          modal.close();
        } else {
          message='UE 未确认保存，请核对连接或读取新值。';
        }
      } catch {
        message='保存未完成，请检查 UE 连接后重试。';
      } finally {
        saving=false;
        update();
      }
    });
    update();
    return {update,isOpen:()=>modal.open};
  }
  root.SwarmPreferences={mount};
})(window);
