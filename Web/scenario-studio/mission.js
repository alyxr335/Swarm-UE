// Scripted camera rehearsal in ENU metres. No aircraft, dynamics or experiment control.
(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./scene-config.js') : root.SceneModel;
  const rad = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const length = v => Math.hypot(...v);
  const delta = (a,b) => a.map((x,i) => x-b[i]);
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const angle = (u,v) => Math.acos(clamp(dot(u,v),-1,1))/rad;
  const view = (name, target, points) => ({name, points, target});

  // Same dimensions and datum as StudioBridge.cpp. The camera tracks use the
  // actual gauge face, drain, rubber bearings, expansion joint, plate and stay.
  function bridge(p) {
    const s=p.waterWidth*.38, h=p.bridgeHeight, w=p.bridgeWidth;
    const bottom=h-Math.min(2.52,(h-3)*.25), cap=bottom-.54;
    return {s,h,w,bottom,cap,capHeight:Math.min(1.65,(bottom-2.2)*.27),end:2*s+20};
  }
  function inspection(p) {
    const {s,h,w,cap,capHeight,end}=bridge(p), leg=w/2+1;
    const outside=(name,x,side,depth,z) => view(name,[x,side*(leg+depth),z],
      [[-4,16,5],[-2,10,2.4],[0,6,.9],[2.1,7,1.3],[4,12,3.6]].map(
        ([dx,dy,dz])=>[x+dx,side*(leg+dy),z+dz]));
    function bearing(side) {
      const x=side*s, y=side*w*.18;
      // Look almost parallel to the cap. Stay below the flanges and clear of the tower.
      return view(side<0?'西墩梁底支座':'东墩梁底支座',[x-side*.52,y,cap+.37],
        [[14,-2.6,1.36],[10,-1,.94],[7.4,0,.68],[8.8,1.7,.81],[12,3.2,1.14]]
          .map(([dx,dy,dz])=>[x-side*Math.min(dx,s-5),y+side*dy,cap-dz]));
    }
    return [
      outside('西墩南侧水尺',-s-.96,-1,1.90,1.8),
      outside('东墩排水管',s+1.53,-1,1.87,3.25),
      bearing(-1),bearing(1),
      view('东端伸缩缝',[end-.42,w*.15,h+.03],
        [[end+10,-4,h+14],[end+5,-2,h+10],[end+1,1,h+7],[end+2,4,h+8],[end+7,6,h+12]]),
      outside('西墩北侧铭牌',-s,1,1.42,Math.min(5.5,cap-capHeight-.78)),
      view('跨中索锚头',[-1,w*.466,h+.64],
        [[-11,leg+12,h+8],[-6,leg+8,h+6],[-1,leg+6,h+4],[4,leg+7,h+5],[8,leg+10,h+9]])
    ];
  }

  // Nominal top of the tallest object near a strip. Include the entire bounding
  // circle for rotated buildings. A manually obstructed target stays obstructed.
  function heightAbove(scene,x,y,rx,ry,base) {
    for(const o of scene.objects) {
      const r=.5*Math.hypot(o.w,o.d);
      if(o.kind!=='drone'&&Math.abs(o.x-x)<=rx+r&&Math.abs(o.y-y)<=ry+r)
        base=Math.max(base,o.z+o.h+8);
    }
    return Math.min(scene.bounds.maxZ,base);
  }
  function district(scene,i) {
    const p=scene.params, side=i%2?1:-1, bank=p.waterWidth/2, outer=bank+12+p.roadWidth;
    const shore=side>0?'东':'西', row=Math.floor(i/2);
    if(scene.task===1) {
      // Plot centres in StudioBanks.cpp. Adjacent passes are 18 m apart.
      const x=side*(outer+62+45*(row%2)), y=row<2?-108:108;
      const z=heightAbove(scene,x,y,13,54,Math.max(30,p.altitude));
      return view(shore+'岸地块 '+(row+1),[x,y,3.06],
        [[x-9,y-49,z],[x-9,y,z],[x-9,y+49,z],[x+9,y+49,z],[x+9,y,z],[x+9,y-49,z]]);
    }
    if(scene.task===2) {
      const y=[-54,54,-162,162][row], x=side*(bank-7.32), z=Math.max(14,p.altitude);
      const water=M.environment(p).waterLevelCm/100;
      return view(shore+'岸码头 '+(row+1),[x,y,water+.94],
        [[.54,-22,1.12],[.37,-12,.87],[.23,0,.66],[.32,13,.78],[.55,24,1]]
          .map(([ratio,dy,dz])=>[side*ratio*bank,y+dy,z*dz]));
    }
    // Four H pads, two separated observation slots per pad. Repeat the end
    // point to show staggered arrivals on a single shared preview clock.
    const north=(i%4)<2?1:-1, x=side*(outer+20), y=north*65, lane=i<4?-1:1;
    // Include editable trees along the approach, not just those at the pad.
    const finish=heightAbove(scene,x+side*lane*7.5,y+north*46,4,48,12+2*lane);
    const start=Math.max(p.altitude,finish+6,26), legs=4+(i%4);
    const points=Array.from({length:8},(_,n)=>{
      const u=Math.min(1,n/legs);
      return [x+side*lane*(10-5*u),y+north*(1-u)*(84+lane*8),start*(1-u)+finish*u];
    });
    return view(shore+(north>0?'北':'南')+'抵达区',[x,y,3.43],points);
  }
  function plan(scene) {
    const prepared=scene.task===0?inspection(scene.params):null;
    const tracks=Array.from({length:scene.params.count},(_,i)=>({
      id:'U'+String(i+1).padStart(2,'0'),...(prepared?prepared[i]:district(scene,i))
    }));
    return {duration:45,tracks};
  }
  function sample(mission,seconds) {
    const t=clamp(Number.isFinite(seconds)?seconds/mission.duration:0,0,1);
    return mission.tracks.map(track=>{
      const n=track.points.length-1, k=Math.min(n-1,Math.floor(t*n));
      const a=track.points[k], b=track.points[k+1], d=delta(b,a);
      const pos=t===1?b.slice():a.map((x,i)=>x+d[i]*(t*n-k));
      return {...track,pos,speed:t===1?0:length(d)*n/mission.duration,distance:length(delta(track.target,pos))};
    });
  }

  // Conservative bounds for the primary solids; fine railings, vehicles and
  // small fittings are deliberately not treated as closed surfaces.
  function structures(p,visit) {
    const {s,h,w,bottom,cap,capHeight,end}=bridge(p);
    visit('桥面',0,0,h-.69,end*2,w,.69);
    for(let i=-2;i<=2;i++) visit('纵梁',0,i*w*.18,bottom,end*2,.96,h-.69-bottom);
    for(const x of [-s,s]) {
      visit('墩基',x,0,-.62,8,w+5.5,1.75);
      visit('盖梁',x,0,cap-capHeight,4.8,w+5.2,capHeight);
      for(const sign of [-1,1]){
        const y=sign*(w/2+1);
        visit('桥墩',x,y,1,3.9,2.7,h-1);
        const step=(s*.63+20)/8;
        for(let i=0;i<8;i++) visit('桥塔',x,y*(1-.1*(i+.5)),h+i*step,3.3,2.3+.1*Math.abs(y),step);
      }
    }
  }
  const solids={building:'建筑',tree:'树木',obstacle:'灯杆'};
  function inspect(scene,track,seconds=0) {
    const p=scene.params, e=M.effects(p,seconds), pos=track.pos, target=track.target;
    const d=delta(target,pos), distance=length(d);
    const v=d.map(x=>x/Math.max(distance,1e-9));
    const el=e.sunElevation*rad, az=p.sun*rad;
    const sun=[Math.sin(az)*Math.cos(el),Math.cos(az)*Math.cos(el),Math.sin(el)];
    const sunAngle=angle(sun,v), water=e.waterLevelCm/100;
    const transmission=Math.exp(-2.995732*distance/e.visibilityM);
    const crosswind=e.wind*Math.abs(Math.sin(p.direction*rad-Math.atan2(v[0],v[1])));
    let clearance=pos[2]-(Math.abs(pos[0])<p.waterWidth/2?water:3);
    let shaded=false, occluder='', first=distance-.05, glass=0;
    function visit(label,x,y,z,w,depth,h,yaw=0,building=false) {
      const sin=Math.sin(yaw*rad), cos=Math.cos(yaw*rad);
      const a=(pos[0]-x)*cos-(pos[1]-y)*sin;
      const b=(pos[0]-x)*sin+(pos[1]-y)*cos;
      const c=pos[2]-z-h*.5;
      const dx=Math.max(0,Math.abs(a)-w*.5),dy=Math.max(0,Math.abs(b)-depth*.5);
      if(dx<clearance&&dy<clearance)
        clearance=Math.min(clearance,Math.hypot(dx,dy,Math.max(0,Math.abs(c)-h*.5)));
      // Intersect a finite sight line with a yaw-oriented box (metres along ray).
      function hit(origin,dir,max) {
        const start=[(origin[0]-x)*cos-(origin[1]-y)*sin,(origin[0]-x)*sin+(origin[1]-y)*cos,origin[2]-z-h*.5];
        const unit=[dir[0]*cos-dir[1]*sin,dir[0]*sin+dir[1]*cos,dir[2]];
        const half=[w*.5,depth*.5,h*.5];
        let near=.025;
        for(let i=0;i<3;i++) {
          if(Math.abs(unit[i])<1e-8) {
            if(Math.abs(start[i])>half[i]) return Infinity;
          }else{
            const low=(-half[i]-start[i])/unit[i], high=(half[i]-start[i])/unit[i];
            near=Math.max(near,Math.min(low,high));
            max=Math.min(max,Math.max(low,high));
            if(max<near) return Infinity;
          }
        }
        return near;
      }
      const t=hit(pos,v,first);
      if(t<first){ first=t; occluder=label; }
      if(!shaded&&!p.night&&z+h>=target[2]) shaded=hit(target,sun,1000)<Infinity;
      if(building&&!p.night&&p.glassGlint>0){
        // A vertical facade reflects the horizontal component of the sight ray.
        for(const [nx,ny,r] of [[cos,-sin,w/2],[sin,cos,depth/2]]){
          const sign=Math.sign((pos[0]-x)*nx+(pos[1]-y)*ny);
          const l=(sun[0]*nx+sun[1]*ny)*sign;
          if(l<=0) continue;
          const face=[x+sign*nx*r-pos[0],y+sign*ny*r-pos[1],z+h*.5-pos[2]];
          const norm=Math.max(length(face),1e-9), dir=face.map(f=>f/norm);
          const reflection=[sun[0]-2*l*nx*sign,sun[1]-2*l*ny*sign,sun[2]];
          if(dot(v,dir)>.8&&dot(reflection,dir)>.965) glass=Math.max(glass,p.glassGlint/100);
        }
      }
    }
    structures(p,visit);
    for(const o of scene.objects) if(o.kind!=='drone')
      visit(solids[o.kind]+' '+o.id,o.x,o.y,o.z,o.w,o.d,o.h,o.yaw,o.kind==='building');
    const waterHit=v[2]<0?(water-pos[2])/v[2]:Infinity;
    const glint=!p.night&&waterHit>0&&waterHit<Infinity&&Math.abs(pos[0]+v[0]*waterHit)<p.waterWidth/2
      &&dot(v,[sun[0],sun[1],-sun[2]])>.94?p.waterGlint/100:0;
    const issues=[];
    if(occluder) issues.push(occluder+'遮挡');
    if(clearance<1.5) issues.push(clearance===0?'模型重叠':'净距偏小');
    if(p.night||p.brightness<50) issues.push('弱光');
    else if(shaded) issues.push('目标背阴');
    if(!p.night&&p.weather==='clear'){
      if(sunAngle<22) issues.push('逆光');
      if(glint>=.55) issues.push('水面反光');
      if(glass>=.55) issues.push('玻璃反光');
    }
    if(transmission<.8) issues.push('雾中对比下降');
    if(e.rain>0) issues.push(e.rain>=20?'雨幕干扰':'降雨');
    if(crosswind>=6) issues.push('横风明显');
    else if(e.wind>=8) issues.push('风速偏高');
    return {issues,transmission,wind:e.wind,sunAngle,clearance,crosswind,rain:e.rain,occluder,shaded};
  }
  const api=Object.freeze({plan,sample,inspect});
  root.StudioMission=api;
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
})(globalThis);
