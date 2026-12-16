// Deterministic stimuli for the independent two-display study. No UE commands.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined') module.exports = api;
  else root.Study = api;
})(globalThis, () => {
  'use strict';
  const tasks = [
    {name:'桥梁巡检', zones:['北岸','南岸'], metric:'清晰度', unit:'%', rule:'最低', sign:1, base:48, step:6},
    {name:'分区测绘', zones:['西区','东区'], metric:'重叠率', unit:'%', rule:'最低', sign:1, base:51, step:5},
    {name:'滨水航拍', zones:['上游','下游'], metric:'过曝率', unit:'%', rule:'最高', sign:-1, base:4, step:4},
    {name:'限时抵达', zones:['西区','东区'], metric:'剩余时间', unit:'s', rule:'最长', sign:-1, base:12, step:7}
  ];
  const defaults = {task:0, count:6, density:2, light:0, wind:3, direction:90, layout:'B', seconds:15, rounds:6, seed:17};
  const limits = {task:[0,3],count:[5,7],density:[1,3],light:[0,2],wind:[0,12],direction:[0,359],
    seconds:[5,60],rounds:[1,24],seed:[1,9999]};
  function config(input) {
    const out = {};
    for (const [key,[min,max]] of Object.entries(limits)) {
      const value = input?.[key];
      if (!Number.isInteger(value) || value<min || value>max) throw Error('无效参数 '+key);
      out[key]=value;
    }
    if (!['A','B'].includes(input.layout)) throw Error('无效界面版本');
    return Object.freeze({...out,layout:input.layout});
  }
  function random(seed) {
    let state = seed;
    return () => {
      state = (Math.imul(1664525,state)+1013904223) >>> 0;
      return state/4294967296;
    };
  }
  function shuffle(values,rng) {
    for(let i=values.length-1;i>0;i--) {
      const j=Math.floor(rng()*(i+1));
      [values[i],values[j]]=[values[j],values[i]];
    }
    return values;
  }
  function trial(c, index) {
    const rng = random(Math.imul(c.seed, 392017) + Math.imul(index+1, 730201));
    const task=tasks[c.task], zone=(index+c.seed)%2;
    const ids=Array.from({length:c.count},(_,i)=>i+1);
    const positions=shuffle(ids.slice(),rng);
    const columns=tasks.map(t=>shuffle(ids.map(i=>t.base+(i-1)*t.step+Math.floor(rng()*t.step)),rng));
    const aircraft=ids.map((id,i)=>{
      const slot=positions[i]-1, side=slot%2;
      const length=Math.floor((c.count+1-side)/2);
      const u=(Math.floor(slot/2)+0.5)/length, v=side?0.74:0.26;
      const [x,y]=[0,2].includes(c.task)?[u,v]:[v,u];
      return {id,side,x,y,values:columns.map(col=>col[i])};
    });
    const candidates=aircraft.filter(a=>a.side===zone);
    const target=candidates.sort((a,b)=>task.sign*(a.values[c.task]-b.values[c.task]))[0].id;
    return {index,zone,aircraft,target,prompt:task.zones[zone]+'中，哪架的'+task.metric+task.rule+'？'};
  }
  // All timestamps are supplied by the caller using a monotonic clock.
  class Run {
    constructor(input, now, id) {
      this.config=config(input);
      this.id=id;
      this.started=now;
      this.pausedAt=null;
      this.pauseMs=0;
      this.events=[];
      this.answers=[];
      this.status='running';
      this.record('start',now);
      this.next(now);
    }
    elapsed(now) { return Math.round((this.pausedAt??this.ended??now)-this.started-this.pauseMs); }
    record(kind,now,extra={}) {
      this.events.push({kind,trial:this.answers.length+1,ms:this.elapsed(now),wallMs:Math.round(now-this.started),...extra});
    }
    next(now) {
      this.current=trial(this.config,this.answers.length);
      this.onset=this.elapsed(now);
      this.selected=null;
      this.record('present',now);
    }
    remaining(now) {return Math.max(0,this.config.seconds*1000-(this.elapsed(now)-this.onset));}
    tick(now) {
      if(this.status==='running' && this.remaining(now)===0) {
        this.answer(now,true);
        return true;
      }
      return false;
    }
    select(id,now,via) {
      if(this.status!=='running'||this.tick(now)||!this.current.aircraft.some(a=>a.id===id)) return;
      this.record('select',now,{id,via,previous:this.selected});
      this.selected=id;
    }
    submit(now,via) {
      if(this.status==='running'&&!this.tick(now)&&this.selected!==null) this.answer(now,false,via);
    }
    answer(now,timeout,via) {
      const t=this.current;
      const result=timeout?'miss':this.selected===t.target?'correct':'wrong';
      const row={trial:t.index+1,zone:tasks[this.config.task].zones[t.zone],target:t.target,
        selected:this.selected,result,rtMs:timeout?null:this.elapsed(now)-this.onset};
      this.record('answer',now,{...row,via:timeout?'deadline':via});
      this.answers.push(row);
      if(this.answers.length===this.config.rounds) this.finish(now);
      else this.next(now);
    }
    pause(now,via) {
      if(this.status!=='running') return;
      this.tick(now);
      if(this.status!=='running') return;
      this.pausedAt=now; this.status='paused'; this.record('pause',now,{via});
    }
    resume(now) {
      if(this.status!=='paused') return;
      this.pauseMs+=now-this.pausedAt;
      this.pausedAt=null; this.status='running'; this.record('resume',now);
    }
    finish(now) {
      if(!['paused','running'].includes(this.status)) return;
      this.ended=this.pausedAt??now;
      this.status=this.answers.length===this.config.rounds?'complete':'aborted';
      this.record(this.status,now,{trial:this.current.index+1});
    }
    snapshot() {
      return {version:1,source:'SCRIPTED_STUDY',id:this.id,config:this.config,status:this.status,
        activeMs:this.elapsed(this.ended),events:this.events,answers:this.answers,
        stimuli:Array.from({length:this.current.index+1},(_,i)=>trial(this.config,i))};
    }
  }
  function summary(r) {
    const count=kind=>r.answers.filter(a=>a.result===kind).length;
    const times=r.answers.filter(a=>a.result==='correct').map(a=>a.rtMs).sort((a,b)=>a-b);
    const n=times.length;
    return {correct:count('correct'),wrong:count('wrong'),miss:count('miss'),
      median:n?(times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2:null,
      switches:r.events.filter(e=>e.kind==='select'&&e.previous!=null&&e.previous!==e.id).length};
  }
  // Classifications describe observable choices, not the cause of a mistake.
  function detail(r,answer) {
    const stimulus=r.stimuli[answer.trial-1];
    const selected=stimulus.aircraft.find(a=>a.id===answer.selected);
    const events=r.events.filter(e=>e.trial===answer.trial);
    const first=events.find(e=>e.kind==='select');
    const onset=events.find(e=>e.kind==='present');
    return {
      choice:answer.result!=='wrong'?answer.result:selected?.side===stimulus.zone?'withinZone':'otherZone',
      firstSelectMs:first&&onset?first.ms-onset.ms:null,
      switches:events.filter(e=>e.kind==='select'&&e.previous!=null&&e.previous!==e.id).length
    };
  }
  function comparable(a,b){
    if(!a?.participant||a.participant!==b?.participant||a.status!=='complete'||b.status!=='complete')return false;
    if(a.config.layout===b.config.layout||a.source!==b.source)return false;
    const same=Object.keys(defaults).every(k=>k==='layout'||a.config[k]===b.config[k]);
    return same&&JSON.stringify(a.scenario??null)===JSON.stringify(b.scenario??null)
      &&JSON.stringify(a.stimuli)===JSON.stringify(b.stimuli)
      &&JSON.stringify(a.events[0].display)===JSON.stringify(b.events[0].display);
  }
  function csv(records) {
    const keys=['id','source','status',...Object.keys(defaults),'effort','trial','zone','target','selected','result','rtMs','switches',
      'participant','sceneId','sceneSeed','sceneView','choice','firstSelectMs','displayMode'];
    const lines=[keys.join(',')];
    for (const r of records) for (const answer of r.answers) {
      const row={...r,...r.config,...answer,...detail(r,answer),sceneId:r.scenario?.sceneId,
        sceneSeed:r.scenario?.seed,sceneView:r.scenario?.labPreview?'labPreview':'builtin',displayMode:r.events[0].display?.mode};
      lines.push(keys.map(key=>row[key]??'').join(','));
    }
    return '\ufeff'+lines.join('\r\n');
  }
  function observeGroup(vehicles,focus,count) {
    const current=vehicles.find(v=>v.id===focus);
    if(!current)throw Error('Unknown UE focus');
    const priority=v=>v===current?0:v.squadId===current.squadId?1:2;
    return [...vehicles].sort((a,b)=>priority(a)-priority(b) ||
      Math.abs(a.id-focus)-Math.abs(b.id-focus) || Number(a.id)-Number(b.id))
      .slice(0,count).sort((a,b)=>Number(a.id)-Number(b.id));
  }
  return {tasks,defaults,config,random,trial,Run,summary,detail,comparable,csv,observeGroup};
});
