// Standalone, read-only front-end workload. There are deliberately no API calls.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const types=['巡检机','测绘机','气象站','地面车','中继站','水文站','补给点'];
  const tasks=['地形巡检','气象观测','水文采样','设备复核'];
  const statuses=['正常','关注','失联','陈旧'];
  const classes=['normal','warn','lost','stale'];
  const shapes=[
    'M0 -16L13 13L0 7L-13 13Z','M0 -16L15 0L0 16L-15 0Z',
    'M0 -14A14 14 0 1 1-.1 -14Z','M-15 -10H15V10H-15Z',
    'M0 -16L14 -8V8L0 16L-14 8V-8Z','M0 -17Q13 0 13 6A13 13 0 0 1-13 6Q-13 0 0 -17Z',
    'M-5 -15H5V-5H15V5H5V15H-5V5H-15V-5H-5Z'
  ];
  const fields=['type','groupId','task','status','phase','severity'];
  const dom=new Map();
  let rows=[], visible=[], selected='', imported=false, paused=false, sequence=0;
  let metrics, generation=0, sourceGeneration=0;
  const setText=(el,s)=>{ if (el.textContent!==String(s)) el.textContent=s; };
  function make(tag,txt) {
    const el=document.createElement(tag);
    if (txt!==undefined) el.textContent=txt;
    return el;
  }
  function svg(tag,attrs) {
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
    return el;
  }
  function sample(n) {
    const at=Date.now();
    return Array.from({length:224},(_,i)=>{
      const t=i%7, j=Math.floor(i/16), idx=(i+n)%59;
      const status=idx===5?'失联':idx===31?'陈旧':idx%14===0?'关注':'正常';
      const moving=(t===0 || t===1 || t===3) && status!=='失联' && status!=='陈旧';
      const tick=moving?n:0;
      return {id:String(i+1).padStart(3,'0'),type:types[t],groupId:String.fromCharCode(65+Math.floor(i/28)),
        task:tasks[Math.floor(i/7)%tasks.length],status,
        severity:({正常:'无告警',关注:'P3',失联:'P1',陈旧:'P2'})[status],
        phase:['待执行','执行中','采样中','已完成'][Math.floor(i/9+n/4)%4],
        detail:['电量 '+(55+i%38)+'%','影像 '+(12+i%24)+' 帧','气温 '+(26+i%7)+' °C',
          '里程 '+(3+i%19)+' km','链路延迟 '+(24+i%35)+' ms','水位 '+(1+i%9/10).toFixed(1)+' m','库存 '+(2+i%11)+' 件'][t],
        mapX:65+i%16*98+Math.round(Math.sin(i*2.71+tick*.23)*22),
        mapY:48+j*74+Math.round(Math.cos(i*1.67+tick*.15)*16),
        updatedAt:at-(status==='失联'?32000:status==='陈旧'?5000:0)};
    });
  }
  function parseRows(data) {
    if (!Array.isArray(data) || !data.length || data.length>2000) throw Error('请选择含 1–2000 条记录的 JSON 数组。');
    const ids=new Set();
    return data.map((v,i)=>{
      if (!v || !['string','number'].includes(typeof v.id)) throw Error('第 '+(i+1)+' 条缺少有效编号。');
      const id=String(v.id).trim();
      if (!id || id.length>40 || ids.has(id)) throw Error('第 '+(i+1)+' 条编号为空、重复或超过 40 字。');
      ids.add(id);
      for (const field of ['type','groupId','task','status']) {
        if (typeof v[field]!=='string' || !v[field].trim() || v[field].length>40) throw Error('第 '+(i+1)+' 条需要有效的 '+field+' 字段。');
      }
      if (!statuses.includes(v.status)) throw Error('第 '+(i+1)+' 条状态不在允许范围。');
      if (![v.mapX,v.mapY].every(Number.isFinite) || v.mapX<0 || v.mapX>1600 || v.mapY<0 || v.mapY>1067)
        throw Error('第 '+(i+1)+' 条坐标超出图面范围。');
      if (v.updatedAt!=null && (!Number.isFinite(v.updatedAt) || v.updatedAt<0 || v.updatedAt>8.64e15))
        throw Error('第 '+(i+1)+' 条更新时间无效。');
      for (const field of ['phase','severity','detail']) if (v[field]!=null && (typeof v[field]!=='string'||v[field].length>80)) throw Error('第 '+(i+1)+' 条的 '+field+' 需为 80 字以内的文本。');
      return {id,type:v.type.trim(),groupId:v.groupId.trim(),task:v.task.trim(),status:v.status,
        phase:v.phase?.trim()||'未提供',severity:v.severity?.trim()||'未提供',detail:v.detail?.trim()||'未提供',
        mapX:v.mapX,mapY:v.mapY,updatedAt:v.updatedAt??null};
    });
  }
  function showTiming() {
    for (const key of ['latest','p95','slowest']) setText($(key),metrics.samples?metrics[key].toFixed(1)+' ms':'—');
    setText($('samples'),metrics.samples);
    setText($('over'),metrics.over);
    $('over').classList.toggle('slow',!!metrics.over);
  }
  function reset() {
    generation++;
    metrics={batch:[],samples:0,over:0,slowest:0,latest:0,p95:0};
    showTiming();
  }
  function measure(start,token) {
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (generation!==token || document.hidden) return;
      const ms=performance.now()-start;
      metrics.latest=ms;
      metrics.slowest=Math.max(ms,metrics.slowest);
      metrics.samples++;
      if (ms>3000) metrics.over++;
      metrics.batch.push(ms);
      if (metrics.batch.length>300) metrics.batch.shift();
      const sorted=[...metrics.batch].sort((a,b)=>a-b);
      metrics.p95=sorted[Math.ceil(sorted.length*.95)-1];
      showTiming();
    }));
  }
  function filters() {
    for (const field of fields) {
      const items=field==='status'?statuses:[...new Set(rows.map(v=>v[field]))];
      const opts=items.map(name=>new Option(name,name));
      $(field).replaceChildren(new Option('全部',''),...opts);
    }
    $('search').value='';
  }
  function build() {
    const groups=[...new Set(rows.map(v=>v.type))], legend=$('legend');
    dom.clear();
    $('cells').replaceChildren();$('symbols').replaceChildren();legend.replaceChildren();
    const paths=new Map();
    for (const [i,name] of groups.entries()) {
      const path=shapes[i%shapes.length];
      paths.set(name,path);
      const key=make('button'),icon=svg('svg',{viewBox:'-18 -18 36 36','aria-hidden':'true'});
      key.dataset.type=name;
      icon.append(svg('path',{d:path}));
      key.append(icon,document.createTextNode(name));
      key.addEventListener('click',()=>{$('type').value=$('type').value===name?'':name;refreshFilter();});
      legend.append(key);
    }
    for (const v of rows) {
      const cell=make('button',v.id);
      cell.dataset.id=v.id;
      cell.tabIndex=-1;
      const symbol=svg('g',{'data-id':v.id}),title=svg('title',{});
      symbol.append(title,svg('circle',{class:'spot',r:27}),svg('path',{class:'symbol',d:paths.get(v.type)}));
      $('cells').append(cell);
      $('symbols').append(symbol);
      dom.set(v.id,{cell,symbol,title});
    }
  }
  function details() {
    const v=visible.find(v=>v.id===selected);
    setText($('detailTitle'),v?'节点 '+v.id+' · '+v.type:'未选中节点');
    if (!v) { $('detail').replaceChildren();return; }
    const pairs=[['编组 / 任务',v.groupId+' · '+v.task],['阶段',v.phase],['状态 / 等级',v.status+' · '+v.severity],
      ['图面位置',v.mapX.toFixed(1)+' / '+v.mapY.toFixed(1)],['类型参数',v.detail],
      ['样本时间',v.updatedAt==null?'未提供':new Date(v.updatedAt).toLocaleTimeString('zh-CN',{hour12:false})]];
    const detail=$('detail');
    pairs.forEach(([k,value],i)=>{
      if (!detail.children[i]) {
        const item=make('div');
        item.append(make('dt',k),make('dd'));
        detail.append(item);
      }
      setText(detail.children[i].lastChild,value);
    });
  }
  function pick(id,focus=false,scroll=false) {
    const before=dom.get(selected);
    if (before) {
      before.cell.setAttribute('aria-pressed','false');before.cell.tabIndex=-1;before.symbol.classList.remove('selected');
    }
    selected=id;
    const current=dom.get(id);
    if (current) {
      current.cell.setAttribute('aria-pressed','true');current.cell.tabIndex=0;current.symbol.classList.add('selected');
      if (focus) current.cell.focus({preventScroll:true});
      if (scroll) current.cell.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    }
    details();
  }
  function paint() {
    const q=$('search').value.trim().toLowerCase(), active=fields.filter(field=>$(field).value);
    visible=[];
    let affected=0;
    for (const v of rows) {
      const entry=dom.get(v.id), {cell,symbol,title}=entry;
      const show=active.every(key=>v[key]===$(key).value) && v.id.toLowerCase().includes(q);
      if (show!==entry.shown) {
        cell.hidden=!show;
        symbol.style.display=show?'':'none';
        entry.shown=show;
      }
      if (!show) continue;
      visible.push(v);
      if (v.status!=='正常') affected++;
      if (entry.status!==v.status || entry.phase!==v.phase) {
        const cls=classes[statuses.indexOf(v.status)];
        cell.className=cls;
        symbol.setAttribute('class',cls+(selected===v.id?' selected':''));
        cell.title=[v.id,v.type,v.groupId,v.task,v.phase,v.status,v.severity].join(' · ');
        cell.setAttribute('aria-label',cell.title);
        setText(title,cell.title);
        entry.status=v.status;entry.phase=v.phase;
      }
      if (entry.x!==v.mapX || entry.y!==v.mapY) {
        symbol.setAttribute('transform','translate('+v.mapX+' '+v.mapY+')');
        entry.x=v.mapX;entry.y=v.mapY;
      }
    }
    const count=new Set(visible.map(v=>v.type)).size;
    setText($('counts'),visible.length+' / '+rows.length+' 节点　'+count+' 类　异常 '+affected);
    $('empty').hidden=!!visible.length;
    for (const key of $('legend').children) key.setAttribute('aria-pressed',key.dataset.type===$('type').value?'true':'false');
    if (!visible.some(v=>v.id===selected)) pick(visible[0]?.id||'');
    else details();
  }
  function renderBatch(batch,rebuild=false) {
    const start=performance.now(), token=generation;
    rows=batch;
    if (rebuild) {selected='';filters();build();}
    paint();
    setText($('tick'),'浏览器接收 '+new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · 连续两帧回调估算显示耗时');
    measure(start,token);
  }
  function refreshFilter() {
    reset();
    renderBatch(rows);
  }
  function load(batch,file='') {
    sourceGeneration++;
    imported=!!file; paused=false;
    $('error').hidden=true;
    $('pause').disabled=imported;
    setText($('pause'),imported?'静态快照':'暂停样本刷新');
    setText($('origin'),imported?'本地快照 '+file:'内置模拟数据，每秒刷新');
    reset();renderBatch(batch,true);
  }
  for (const key of fields) $(key).addEventListener('change',refreshFilter);
  $('search').addEventListener('input',refreshFilter);
  $('clear').addEventListener('click',()=>{filters();refreshFilter();});
  $('reset').addEventListener('click',refreshFilter);
  $('restore').addEventListener('click',()=>{sequence=0;load(sample(0));});
  $('pause').addEventListener('click',()=>{
    if (imported) return;
    paused=!paused;
    setText($('pause'),paused?'继续样本刷新':'暂停样本刷新');
    setText($('origin'),paused?'内置模拟数据，已暂停':'内置模拟数据，每秒刷新');
    if (!paused) renderBatch(sample(++sequence));
  });
  $('cells').addEventListener('click',e=>{const id=e.target.closest('button')?.dataset.id;if (id) pick(id);});
  $('symbols').addEventListener('click',e=>{const id=e.target.closest('[data-id]')?.dataset.id;if (id) pick(id,false,true);});
  $('cells').addEventListener('keydown',e=>{
    const cols=getComputedStyle($('cells')).gridTemplateColumns.split(' ').length;
    const d={ArrowRight:1,ArrowLeft:-1,ArrowUp:-cols,ArrowDown:cols}[e.key];
    if (!d) return;
    e.preventDefault();
    const i=visible.findIndex(v=>v.id===selected);
    if (visible[i+d]) pick(visible[i+d].id,true,true);
  });
  $('load').addEventListener('click',()=>$('upload').click());
  $('upload').addEventListener('change',async e=>{
    const file=e.target.files[0];e.target.value='';
    if (!file) return;
    const token=++sourceGeneration;
    try {
      if (file.size>4*1024*1024) throw Error('文件超过 4 MB，请选择较小的快照。');
      const data=parseRows(JSON.parse(await file.text()));
      if (token===sourceGeneration) load(data,file.name);
    } catch (err) {
      if (token!==sourceGeneration) return;
      setText($('error'),'未替换当前数据。'+(err instanceof SyntaxError?'JSON 格式错误。':err.message));
      $('error').hidden=false;
    }
  });
  $('export').addEventListener('click',()=>{
    const a=make('a'),url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}));
    a.href=url;a.download='SwarmCC-节点快照.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
  });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) generation++;
    else if (!imported && !paused) renderBatch(sample(++sequence));
  });
  load(sample(0));
  setInterval(()=>{if (!imported && !paused && !document.hidden) renderBatch(sample(++sequence));},1000);
})();
