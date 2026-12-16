// Map-only hierarchy. The telemetry owns membership; splitting a symbol never
// changes the IDs in the organisation ribbon or the current observation scope.
(function (root) {
  'use strict';
  const LEVELS = ['fleet', 'group', 'squad', 'vehicle'];
  const ZOOM = {fleet: .8, group: 1, squad: 2.2, vehicle: 4};
  const CUTS = [.9, 1.6, 3.2];
  const PALETTE = ['#a9d5ef', '#95ddc9', '#baceff', '#b5dfd2'];
  const CATEGORIES = {
    battery: ['低电量', 'M1 4h12v8H1zM15 7v2M4 6v4'],
    link: ['通信异常', 'M1 6Q8 0 15 6M4 9q4-4 8 0M7 12q1-1 2 0'],
    position: ['定位异常', 'M8 15Q2 9 3 6a5 5 0 0 1 10 0q1 3-5 9ZM8 5a1.5 1.5 0 1 0 .01 0'],
    video: ['画面异常', 'M1 4h9v8H1zM10 7l5-3v8l-5-3'],
    stale: ['数据陈旧', 'M8 1a7 7 0 1 1-.01 0M8 4v4l3 2'],
    other: ['其他异常', 'M8 1l7 13H1ZM8 5v4M8 11v.5']
  };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const pad = id => String(id).padStart(2, '0');
  const finite = Number.isFinite;
  function levelFor(zoom, previous) {
    let i = LEVELS.indexOf(previous);
    if (i < 0) return LEVELS[CUTS.filter(c => zoom >= c).length];
    // A small dead band keeps a stationary pinch near a boundary from flickering.
    while (i < 3 && zoom >= CUTS[i] * 1.025) i++;
    while (i > 0 && zoom < CUTS[i - 1] * .975) i--;
    return LEVELS[i];
  }
  function centerOf(members) {
    let x = 0, y = 0;
    for (const v of members) { x += v.mapX; y += v.mapY; }
    return {x: x / members.length, y: y / members.length};
  }
  function groupBy(values, fn) {
    const table = new Map();
    for (const item of values) {
      const key = fn(item);
      if (!table.has(key)) table.set(key, []);
      table.get(key).push(item);
    }
    return table;
  }
  // Connected components within a single parent. A distant satellite member
  // gets its own symbol instead of pulling the group's centre across the map.
  function neighbours(members, radius) {
    if (members.length < 2 || !finite(radius)) return [members];
    const parent = members.map((_, i) => i);
    const find = i => {
      while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
      return i;
    };
    const grid = new Map();
    members.forEach((v, i) => {
      const x = Math.floor(v.mapX / radius), y = Math.floor(v.mapY / radius);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get((x + dx) + ',' + (y + dy)) || []) {
          const w = members[j];
          if ((w.mapX - v.mapX) ** 2 + (w.mapY - v.mapY) ** 2 < radius ** 2) parent[find(i)] = find(j);
        }
      }
      const key = x + ',' + y;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(i);
    });
    return [...groupBy(members.map((m, i) => ({m, root: find(i)})), a => a.root).values()]
      .map(items => items.map(a => a.m));
  }
  function clusters(vehicles, level, pxPerUnit) {
    if (!vehicles.length) return [];
    if (level === 'fleet') return [{key: 'fleet', name: '全编队', members: vehicles}];
    const groups = groupBy(vehicles, v => level === 'group' ? v.groupId : v.groupId + '/' + v.squadId);
    const result = [];
    for (const members of groups.values()) {
      const parent = level === 'group' ? members[0].groupId : members[0].squadId;
      const limit = level === 'vehicle' ? 14 : level === 'squad' ? 78 : 100;
      const pieces = neighbours(members, level === 'vehicle' ? limit / pxPerUnit : Math.max(55, limit / pxPerUnit));
      for (const part of pieces) {
        const single = level === 'vehicle' && part.length === 1;
        const name = single ? part[0].id : parent;
        const key = single || pieces.length === 1 ? String(name) : String(name) + ':' + part[0].id;
        result.push({key, name, members: part, parentCount: members.length, split: pieces.length > 1});
      }
    }
    return result;
  }
  function category(type) {
    return /battery|volt|电量/i.test(type) ? 'battery' : /position|gps|定位/i.test(type) ? 'position' :
      /link|comms|latency|通信/i.test(type) ? 'link' : /camera|video|画面/i.test(type) ? 'video' : 'other';
  }
  function summary(members, telemetry, alertsById) {
    const affected = new Set(), issues = new Map(), states = new Set();
    let stale = 0, lost = 0, severity = 9, progress = 0, samples = 0, events = 0;
    const add = (v, type, score) => {
      affected.add(v.id);
      if (!issues.has(type)) issues.set(type, {type, ids: new Set(), severity: score});
      const item = issues.get(type);
      item.ids.add(v.id);
      item.severity = Math.min(item.severity, score);
      severity = Math.min(severity, score);
    };
    for (const v of members) {
      const status = telemetry.get(v.id);
      if (status === 'lost') { lost++; add(v, 'link', 1); }
      else if (status !== 'live') { stale++; add(v, 'stale', 2); }
      for (const a of alertsById.get(v.id) || []) {
        const priority = /^P[0-3]$/.test(a.severity) ? Number(a.severity[1]) : 2;
        add(v, category(a.type), priority);
        events++;
      }
      const state = v.taskStatus || 'unknown';
      states.add(state === 'executing' && v.flightState === 'returnHome' ? 'returnHome' : state);
      if (status === 'live' && v.executionId && finite(v.progressPct) && v.progressPct >= 0 && v.progressPct <= 100) {
        progress += v.progressPct;
        samples++;
      }
    }
    const phases = {returnHome:'返航中', executing:'执行中', completed:'已完成', paused:'已暂停', failed:'失败',
      stopped:'已停止', idle:'待命', pending:'待执行', waiting:'待执行', ready:'就绪', unknown:'阶段未知'};
    const state = [...states][0];
    const phase = lost + stale === members.length ? '状态未知' :
      states.size === 1 ? phases[state] || '阶段未知' : states.has('executing') ? '部分执行' : '多种阶段';
    const percent = states.size === 1 && ['executing','returnHome','paused','completed'].includes(state) &&
      samples === members.length && members.every(v => v.executionId === members[0].executionId) ? Math.round(progress / samples) : null;
    return {stale, lost, severity, phase, percent, events, affected: affected.size, live: members.length - lost - stale,
      issues: [...issues.values()].sort((a,b) => a.severity - b.severity || b.ids.size - a.ids.size)};
  }
  const overlaps = (a,b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const inside = (a, size) => a.x >= 5 && a.y >= 5 && a.x + a.w <= size.w - 5 && a.y + a.h <= size.h - 5;
  function anchors(p, w, h, offset) {
    return [[offset,-h/2],[-w-offset,-h/2],[-w/2,-h-offset],[-w/2,offset],
      [offset,-h-offset],[-w-offset,offset],[offset,offset],[-w-offset,-h-offset]]
      .map(([dx,dy], i) => ({x:p.x+dx,y:p.y+dy,w,h,i}));
  }
  function placeLabel(p, size, rects, w, h, gap, previous) {
    const choices = anchors(p,w,h,gap);
    const fits = rect => inside(rect,size) && !rects.some(other => overlaps(rect,other));
    if (choices[previous] && fits(choices[previous])) return choices[previous];
    return choices.find(fits) || anchors(p,w,h,gap+5).find(fits);
  }
  function placeTip(p, size, rects, w, h) {
    const right = size.w - w - 6, bottom = size.h - h - 6;
    if (right < 6 || bottom < 6) return null;
    const options = anchors(p,w,h,24);
    // Floating details may move away from a dense cluster. The original
    // point remains highlighted and its ID is repeated in the detail header.
    for (const x of [6,right]) for (const y of [6,bottom, (size.h-h)/2]) options.push({x,y,w,h});
    for (const y of [6,bottom]) options.push({x:(size.w-w)/2,y,w,h});
    let best = null, score = Infinity;
    for (const r of options) {
      r.x = clamp(r.x, 6, right);
      r.y = clamp(r.y, 6, bottom);
      let cost = Math.hypot(r.x+w/2-p.x,r.y+h/2-p.y);
      for (const other of rects) if (overlaps(other,r)) cost += other.weight || 500;
      if (cost < score) { best = r; score = cost; }
    }
    return best;
  }
  function tweenView(a,b,t) {
    // Interpolate the screen transform together so a common focus stays fixed.
    const k = 1 - (1 - clamp(t,0,1)) ** 3;
    const mix = (x,y) => t >= 1 ? y : x + (y-x)*k;
    return {zoom:mix(a.zoom,b.zoom),pan:{x:mix(a.pan.x,b.pan.x),y:mix(a.pan.y,b.pan.y)}};
  }
  const svg = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
    set(node,attrs);
    return node;
  };
  function set(node, attrs) {
    for (const [key,value] of Object.entries(attrs)) if (node.getAttribute(key)!==String(value)) node.setAttribute(key,value);
  }
  function write(el,value) { if (el.textContent!==value) el.textContent=value; }
  function html(tag, cls, value) {
    const el = document.createElement(tag);
    el.className=cls;
    if (value!=null) el.textContent=value;
    return el;
  }
  const stage = info => info.phase + (info.percent === null ? '' : ' ' + info.percent + '%');
  const statusColor = info => info.severity < 2 ? '#ffabba' : info.affected ? '#ffda86' : '#a2e5ce';
  const labelFor = (level, name, members) => level==='fleet' ? '全编队' : level==='group' ? name+' 任务群' :
    level==='squad' ? name+' 分队' : members.length===1 ? 'UAV '+pad(name) : name+' 同位';
  function create({state:S,core:C,scopeIds,serverNow,isConnected,renderMap,activate}) {
    const $ = expr => document.querySelector(expr);
    const map=$('#map'), pane=$('.map-pane'), host=$('#markers'), tip=$('#mapTooltip');
    let current=null, frame=0, activeTip=null, boxes=[], size={}, dockGroup=null, dockOpen=null;
    let mapVehicles=[], telemetry=new Map(), alertsById=new Map(), observed=new Set(), groupColors=new Map();
    const history=[], nodes=new Map(), widths=new Map();
    const metrics = document.createElement('canvas').getContext('2d');
    const family = getComputedStyle(pane).fontFamily;
    function measure(str,px) {
      const key=px+'|'+str;
      if (!widths.has(key)) {
        if (widths.size>2000) widths.clear();
        metrics.font='600 '+px+'px '+family;
        widths.set(key, Math.ceil(metrics.measureText(str).width)+2);
      }
      return widths.get(key);
    }
    function level() { current=S.forcedLevel || levelFor(S.zoom,current); return current; }
    function hideTip() {
      if (activeTip) activeTip.classList.remove('is-inspected');
      activeTip=null;
      tip.hidden=true;
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame=0;
      hideTip();
    }
    const snapshot=()=>({zoom:S.zoom,pan:{...S.pan},forcedLevel:S.forcedLevel,dockGroup});
    function animate(to,ms=245) {
      stop();
      const from=snapshot(), start=performance.now();
      const duration=root.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
      const tick=now=>{
        const t=duration ? Math.min(1,(now-start)/duration) : 1;
        Object.assign(S,tweenView(from,to,t));
        S.forcedLevel=t===1 ? to.forcedLevel||null : null;
        frame=t<1 ? requestAnimationFrame(tick) : 0;
        renderMap();
      };
      tick(start);
    }
    function center(x,y,zoom,forcedLevel=null) {
      if (![x,y,zoom].every(finite)) return;
      zoom=clamp(zoom,.65,9);
      animate({zoom,pan:{x:800-x*zoom,y:533.5-y*zoom},forcedLevel:forcedLevel||levelFor(zoom)});
    }
    function remember() {
      if (history.length>=16) history.shift();
      history.push(snapshot());
    }
    function go(next) {
      if (!LEVELS.includes(next)) return;
      remember();
      const vehicle=mapVehicles.find(v=>v.id===S.data?.selectedVehicleId);
      const at=vehicle && (next==='vehicle' || next==='squad') ? vehicle : null;
      center(at?.mapX??800,at?.mapY??533.5,ZOOM[next],next);
    }
    function drill(g) {
      if (!g?._members?.length) return;
      remember();
      const next=LEVELS[Math.min(3,LEVELS.indexOf(g._level || level())+1)];
      if (g._level==='group'||g._level==='squad') dockGroup=g._members[0].groupId;
      if (g._level==='fleet') dockGroup=null;
      const target=g._level==='vehicle' ? Math.min(S.zoom*1.8,9) : ZOOM[next];
      center(g._center.x,g._center.y,target,next);
    }
    function back() {
      const prev=history.pop();
      if (!prev) return false;
      dockGroup=prev.dockGroup;
      animate(prev);
      return true;
    }
    function reset() {
      stop(); history.length=0; dockGroup=null; current=null;
      nodes.clear(); host.replaceChildren(); dock.hidden=true;
    }
    function openAlert(g,e) {
      const issue=e?.target?.closest?.('[data-issue]')?.dataset.issue;
      if (!issue || !g?._info || e?.shiftKey || e?.ctrlKey || e?.metaKey) return false;
      const id=g._info.issues.find(a=>a.type===issue)?.ids.values().next().value;
      const v=mapVehicles.find(v=>v.id===id);
      if (!v) return false;
      remember(); dockGroup=v.groupId;
      activate({_members:[v],_alertFocus:true,_level:'vehicle',_center:centerOf([v]),dataset:{key:String(v.id)}},e);
      center(v.mapX,v.mapY,Math.max(4,S.zoom),'vehicle');
      return true;
    }
    const dock=html('nav','hierarchy-dock'),toggle=html('button','hierarchy-toggle');
    const strip=html('div','hierarchy-strip'),up=html('button','hierarchy-up');
    dock.id='hierarchyDock';
    dock.setAttribute('aria-label','任务组织及状态');
    dock.hidden=true;
    toggle.type=up.type='button';
    toggle.setAttribute('aria-controls','hierarchyGroups');
    strip.id='hierarchyGroups';
    dock.append(toggle,up,strip);
    pane.append(dock);
    const entries=new Map();
    function updateDock() {
      dock.hidden=!mapVehicles.length;
      if (dock.hidden) return;
      const compact=size.w<650 || size.h<540;
      const open=dockOpen ?? (!compact && S.draw==='none');
      if (dockGroup!==null && !mapVehicles.some(v=>v.groupId===dockGroup)) dockGroup=null;
      dock.classList.toggle('collapsed',!open);
      set(toggle,{'aria-expanded':open,title:open?'收起任务组织':'展开任务组织'});
      write(toggle,open?'收起':'任务组织');
      strip.hidden=!open;
      up.hidden=!open || dockGroup===null;
      if (!up.hidden) write(up,'‹ '+dockGroup+' 群');
      if (!open) return;
      const groupLevel=dockGroup===null;
      const rows=groupBy(groupLevel?mapVehicles:mapVehicles.filter(v=>v.groupId===dockGroup),
        v=>groupLevel?v.groupId:v.squadId);
      const keep=new Set();
      for (const [id,members] of rows) {
        const key=(groupLevel?'group:':'squad:')+id;
        keep.add(key);
        let entry=entries.get(key);
        if (!entry) {
          const btn=html('button','hierarchy-item'),title=html('strong','hierarchy-name'),
            count=html('span','hierarchy-size'),progress=html('span','hierarchy-progress'),
            warning=html('span','hierarchy-notice');
          btn.type='button';
          btn.append(title,count,progress,warning);
          btn.addEventListener('click',e=>activate(btn,e));
          strip.append(btn);
          entry={btn,title,count,progress,warning};
          entries.set(key,entry);
        }
        const {btn,title,count,progress,warning}=entry;
        const info=summary(members,telemetry,alertsById);
        const picked=members.filter(v=>S.picked?.has(v.id)).length;
        const chosen=observed.size<mapVehicles.length && members.some(v=>observed.has(v.id));
        const name=id+(groupLevel?' 任务群':' 分队');
        Object.assign(btn,{_level:groupLevel?'group':'squad',_fromDock:true,_members:members,_center:centerOf(members)});
        btn.dataset.key=String(id);
        btn.classList.toggle('is-observed',chosen);
        btn.classList.toggle('is-picked',picked>0);
        btn.style.setProperty('--group',groupColors.get(members[0].groupId));
        btn.style.setProperty('--severity',statusColor(info));
        btn.style.setProperty('--completion',(info.percent??0)+'%');
        const description=name+'，'+members.length+' 架，'+stage(info)+'，异常 '+info.affected+' 架'+
          (picked?'，已选 '+picked+' 架':'')+(groupLevel?'，展开分队':'，查看单机');
        set(btn,{'aria-label':description,title:description,'aria-pressed':!!(chosen || picked)});
        write(title,String(id));
        write(count,members.length+' 架');
        write(progress,stage(info));
        write(warning,info.affected?'异常 '+info.affected:'正常');
      }
      for (const [key,row] of entries) if (!keep.has(key)) {row.btn.remove();entries.delete(key);}
    }
    toggle.addEventListener('click',()=>{ dockOpen=strip.hidden;renderMap(); });
    up.addEventListener('click',()=>{dockGroup=null;go('group');});
    function blocked(origin) {
      const result=[];
      // SVG content is clipped by its own viewport, even when a surrounding
      // rail is transparent. Exclude the entire area outside that viewport.
      const world=map.getBoundingClientRect();
      const left=world.left-origin.left, top=world.top-origin.top;
      const right=world.right-origin.left, bottom=world.bottom-origin.top;
      if (left>0) result.push({x:0,y:0,w:left,h:size.h,weight:50000});
      if (top>0) result.push({x:0,y:0,w:size.w,h:top,weight:50000});
      if (right<size.w) result.push({x:right,y:0,w:size.w-right,h:size.h,weight:50000});
      if (bottom<size.h) result.push({x:0,y:bottom,w:size.w,h:size.h-bottom,weight:50000});
      for (const el of pane.querySelectorAll('.map-context>div,.map-rail,.map-bottom,.map-layers,.terrain-legend,#drawHint,#hierarchyDock,[data-map-obstacle],.map-tools,.map-toolbar,.map-actions,.tool-strip,#contextMenu')) {
        const r=el.getBoundingClientRect();
        if (!r.width || !r.height || el.hidden || getComputedStyle(el).visibility==='hidden') continue;
        result.push({x:r.left-origin.left-4,y:r.top-origin.top-4,w:r.width+8,h:r.height+8,weight:40000});
      }
      return result;
    }
    function inspect(g) {
      if (!g.isConnected || S.draw!=='none' || frame) return;
      if (activeTip!==g) hideTip();
      activeTip=g;
      g.classList.add('is-inspected');
      const info=g._info, members=g._members, v=members[0];
      const body=[g._title];
      if (g._level==='vehicle' && members.length===1) {
        body.push(v.groupId+' 群 / '+v.squadId+' 分队 · '+stage(info));
        if (info.live) {
          const battery=finite(v.batteryPct)?Math.round(v.batteryPct)+'%':'—';
          const height=finite(v.aglM)?v.aglM.toFixed(1)+' m':'—';
          body.push('电量 '+battery+' · 对地高度 '+height);
        } else {
          const age=C.telemetryStatus(v,serverNow()).ageMs;
          body.push((info.lost?'失联':'遥测陈旧')+' · 末次位置'+(finite(age)?' · '+Math.floor(age/1000)+' 秒前':''));
        }
      } else {
        body.push('在线 '+info.live+'/'+members.length+' 架 · '+stage(info));
        if (info.lost || info.stale) body.push('状态未知 '+(info.lost+info.stale)+' 架 · 使用末次位置');
      }
      if (info.affected) {
        body.push((info.severity<=3?'P'+info.severity+' · ':'')+'异常 '+info.affected+' 架'+(info.events?' · '+info.events+' 条事件':''));
        body.push(info.issues.map(item=>CATEGORIES[item.type][0]+' ×'+item.ids.size).join('　'));
      }
      if ($('#showCoverage')?.checked && S.coverageData?.groups && !S.coverageData.error) {
        const live=new Set(S.coverageData.groups.flatMap(group=>group.live.map(c=>c.id)));
        const count=members.filter(m=>live.has(m.id)).length;
        body.push('覆盖示意 '+count+'/'+members.length+' 架 · 假定 '+$('#coverageRadius').value+' m');
      }
      if (members.length>1) body.push(g._level==='vehicle'?'同队邻近成员 · 点击放大':'点击展开下一级');
      const signature=body.join('\n');
      if (tip._text!==signature) {
        tip.replaceChildren(...body.map((value,i)=>html(i?'div':'b','',value)));
        tip._text=signature;
      }
      tip.style.setProperty('--severity',statusColor(info));
      tip.hidden=false;
      const pos=placeTip(g._screen,size,boxes,tip.offsetWidth,tip.offsetHeight);
      if (!pos) {hideTip();return;}
      tip.style.left=Math.round(pos.x)+'px';
      tip.style.top=Math.round(pos.y)+'px';
    }
    function marker() {
      const g=svg('g',{class:'map-marker h-node',role:'button',tabindex:0});
      const ring=svg('circle',{class:'anchor-ring',fill:'none'}), dot=svg('circle',{class:'dot'});
      const cursor=svg('path',{class:'h-bearing',d:'M0 -13l-4 6 4-1 4 1z'});
      const selection=svg('path',{class:'h-selection',d:'M-7-15h-8v8m30 0v-8H7M-7 15h-8V7m30 0v8H7'});
      const hit=svg('circle',{class:'hit',r:15});
      const label=svg('g',{class:'h-label'}), frameRect=svg('rect',{class:'hit',rx:3});
      const title=svg('text',{class:'h-title'}), status=svg('text',{class:'status'}), incidents=svg('g',{class:'h-incidents'});
      label.append(frameRect,title,status,incidents);
      g.append(hit,ring,dot,cursor,selection,label);
      g._parts={ring,dot,cursor,selection,hit,label,frameRect,title,status,incidents};
      g.addEventListener('keydown',e=>{
        if (e.key==='Enter' || e.key===' ') { e.preventDefault(); e.stopPropagation(); if (!e.repeat && S.draw==='none') activate(g,e); }
        if (e.key==='Escape') hideTip();
      });
      g.addEventListener('click',e=>{ if (e.detail===0 && S.draw==='none') activate(g,e); });
      g.addEventListener('pointerenter',e=>{ if (e.pointerType!=='touch' && !e.buttons) inspect(g); });
      g.addEventListener('focus',()=>inspect(g));
      for (const name of ['blur','pointerleave']) g.addEventListener(name,()=>{ if (activeTip===g) hideTip(); });
      return g;
    }
    function badges(g,items,x,y) {
      const row=g._parts.incidents;
      const key=items.map(a=>a.type+'/'+a.ids.size+'/'+a.severity).join('|');
      set(row,{transform:'translate('+x+' '+y+')'});
      if (key===row._key) return;
      row._key=key;
      row.replaceChildren();
      let at=0;
      for (const item of items) {
        const holder=svg('g',{'data-issue':item.type,transform:'translate('+at+' 0)',class:'h-issue'});
        const color=item.severity<2?'#ffabba':'#ffda86';
        const label=svg('text',{x:15,y:5});
        label.textContent=item.ids.size;
        label.style.fill=color;
        const advance=item.ids.size>=10?34:27;
        holder.append(svg('rect',{class:'hit',x:-2,y:-6,width:advance,height:23}),
          svg('path',{d:CATEGORIES[item.type][1],stroke:color}),label);
        row.append(holder);
        at+=advance;
      }
    }
    function drawLabel(g, item, rects, name) {
      const {label,frameRect,title,status}=g._parts;
      const {info,selected,picked,screen,members,level:kind}=item;
      const isSingle=kind==='vehicle'&&members.length===1;
      const compact=name+(isSingle?'':' · '+members.length);
      const alarm=!info.affected?'':isSingle?CATEGORIES[info.issues[0].type][0]:'异常 '+info.affected+' 架';
      const shortState=info.lost?'末次位置':info.stale?'数据陈旧':stage(info);
      const detail=isSingle ? (info.live ? [alarm,stage(info)].filter(Boolean).join(' · ') : shortState) :
        [stage(info),alarm || '正常'].join(' · ');
      const forms=[];
      if (!isSingle || selected || picked || info.affected) {
        const badgeList=isSingle ? [] : info.issues.slice(0,3);
        forms.push({main:g._title,sub:detail,icons:badgeList,px:kind==='fleet'?16:kind==='group'?15:13});
        if (badgeList.length) forms.push({main:g._title,sub:detail,icons:[],px:13});
      }
      forms.push({main:compact,sub:isSingle&&!info.affected?'':isSingle?shortState:alarm||stage(info),icons:[],px:13});
      forms.push({main:compact+(alarm&&!isSingle?' !'+info.affected:''),sub:'',icons:[],px:12});
      const start=(S.draw!=='none' && forms.length>2) ? forms.length-2 : 0;
      for (let i=start;i<forms.length;i++) {
        const f=forms[i];
        const badgeWidth=f.icons.reduce((sum,a)=>sum+(a.ids.size>=10?34:27),0);
        const w=Math.max(measure(f.main,f.px)+badgeWidth+(badgeWidth?9:0),f.sub?measure(f.sub,12):0)+6;
        const h=f.sub?39:21, gap=(picked||selected||!isSingle)?18:11;
        const box=placeLabel(screen,size,rects,w,h,gap,g._anchor);
        if (!box) continue;
        g._anchor=box.i;
        rects.push({...box,weight:info.affected || selected || picked?2800:310});
        set(label,{display:'inline',transform:'translate('+(box.x-screen.x)+' '+(box.y-screen.y)+')'});
        set(frameRect,{width:w,height:h});
        set(title,{x:3,y:f.px+2});
        title.style.fontSize=f.px+'px';
        write(title,f.main);
        set(status,{x:3,y:h-5});
        status.style.fill=statusColor(info);
        write(status,f.sub);
        badges(g,f.icons,w-badgeWidth-2,3);
        return;
      }
      set(label,{display:'none'});
    }
    function render(vehicles,now=serverNow()) {
      const matrix=map.getScreenCTM(), connected=isConnected();
      if (!matrix) return;
      const origin=pane.getBoundingClientRect(), viewport=map.getBoundingClientRect();
      const px=Math.hypot(matrix.a,matrix.b)*S.zoom;
      if (!px || !origin.width || !origin.height) return;
      const project=(x,y)=>({
        x:matrix.e-origin.left+(S.pan.x+x*S.zoom)*matrix.a,
        y:matrix.f-origin.top+(S.pan.y+y*S.zoom)*matrix.d
      });
      size={w:origin.width,h:origin.height};
      const bottom=pane.querySelector('.map-bottom')?.getBoundingClientRect();
      dock.style.bottom=Math.max(38,bottom?.height?origin.bottom-bottom.top+5:0)+'px';
      mapVehicles=vehicles;
      observed=new Set(scopeIds());
      const kind=level(), focus=S.data?.selectedVehicleId;
      telemetry=new Map(vehicles.map(v=>[v.id,connected?C.telemetryStatus(v,now).kind:'stale']));
      alertsById=groupBy(S.data?.alerts||[],a=>a.vehicleId);
      groupColors=new Map([...new Set((S.data?.vehicles||vehicles).map(v=>v.groupId))].sort().map((id,i)=>[id,PALETTE[i%PALETTE.length]]));
      updateDock();
      boxes=blocked(origin);
      const reserve=(p,r,weight)=>boxes.push({x:p.x-r,y:p.y-r,w:r*2,h:r*2,weight});
      for (const shape of [S.points||[],S.polygon||[]]) for (const v of shape) reserve(project(v.mapX,v.mapY),12,22000);
      const visible=[];
      for (const row of clusters(vehicles,kind,px)) {
        const members=row.members;
        const center=centerOf(members), screen=project(center.x,center.y);
        if (screen.x<viewport.left-origin.left-12 || screen.y<viewport.top-origin.top-12 ||
          screen.x>viewport.right-origin.left+12 || screen.y>viewport.bottom-origin.top+12) continue;
        const selected=members.some(v=>v.id===focus);
        const picked=members.filter(v=>S.picked?.has(v.id)).length;
        const monitored=observed.size<vehicles.length && members.some(v=>observed.has(v.id));
        const info=summary(members,telemetry,alertsById);
        const priority=(selected?40:0)+(picked?20:0)+(monitored?8:0)+(info.affected?10-info.severity:0);
        visible.push({...row,center,screen,selected,picked,monitored,info,priority,level:kind});
        reserve(screen,selected||picked?14:kind==='vehicle'?7:11,priority?50000:10000);
      }
      visible.sort((a,b)=>b.priority-a.priority);
      const keep=new Set();
      for (const item of visible) {
        const {key,name,members,center,screen,selected,picked,monitored,info}=item;
        const single=kind==='vehicle' && members.length===1;
        const id=kind+':'+key;
        keep.add(id);
        let g=nodes.get(id);
        if (!g) {
          g=marker(); host.append(g); nodes.set(id,g);
          g.dataset.key=String(key); g.dataset.mapLevel=kind;
        }
        const main=labelFor(kind,name,members);
        g._members=members;g._center=center;g._screen=screen;g._info=info;g._level=kind;
        g._title=main+(single?'':' · '+members.length+' 架');
        const state=info.affected?'异常 '+info.affected+' 架'+(info.lost+info.stale?'，末次位置 '+(info.lost+info.stale)+' 架':''):'正常';
        const color=statusColor(info);
        const colorGroup=kind==='fleet'?'#b6e7d9':groupColors.get(members[0].groupId);
        const {ring,dot,cursor,selection,hit}=g._parts;
        const scale=1/px;
        set(g,{transform:'translate('+center.x+' '+center.y+') scale('+scale+')',
          'aria-label':g._title+'，'+state+'，'+stage(info)+(picked?'，已选 '+picked+' 架':''),
          'aria-pressed':!!(picked || monitored),'data-members':members.length,'data-affected':info.affected,
          'data-picked':picked,'data-telemetry':info.live===members.length?'live':info.live?'mixed':'unknown'});
        g.classList.toggle('is-current',selected);
        g.classList.toggle('is-picked',picked>0);
        g.classList.toggle('is-observed',monitored);
        set(hit,{r:single?11:16});
        set(ring,{r:single?selected?11:7.5:kind==='fleet'?15:12,stroke:monitored || selected?'#f1fffb':colorGroup,
          'stroke-width':monitored||selected?2:1.3,'stroke-dasharray':info.live===0?'3 3':'none'});
        set(dot,{r:single?4:kind==='fleet'?7:5.5,fill:info.live===0?'#102c37':color,stroke:info.live===0?color:'#112c37','stroke-width':1.7});
        set(cursor,{display:single && info.live && finite(members[0].yawDeg)?'inline':'none',
          transform:'rotate('+(90-(members[0].yawDeg||0))+')',fill:colorGroup});
        set(selection,{display:picked?'inline':'none','stroke-dasharray':picked===members.length?'none':'4 2'});
        drawLabel(g,item,boxes,single?pad(name):String(name));
      }
      for (const [key,g] of nodes) if (!keep.has(key)) {g.remove();nodes.delete(key);}
      if (activeTip) {
        if (activeTip.isConnected && !tip.hidden) inspect(activeTip);
        else hideTip();
      }
      for (const btn of document.querySelectorAll('[data-level]:not(.map-marker)')) {
        if (btn.tagName==='BUTTON') set(btn,{'aria-pressed':btn.dataset.level===kind});
      }
    }
    map.addEventListener('pointerdown',hideTip);
    map.addEventListener('wheel',hideTip,{passive:true});
    document.addEventListener('keydown',e=>{if (e.key==='Escape') hideTip();});
    return {level,go,drill,center,stop,back,reset,render,openAlert,scroll:to=>animate(to,155)};
  }
  const api={create,levelFor,clusters,summary,placeLabel,placeTip,tweenView,centerOf};
  root.SwarmHierarchy=api;
  if (typeof module!=='undefined') module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
