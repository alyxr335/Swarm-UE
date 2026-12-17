/* Scene coordinates are East, North, Up in metres. All meshes are generated locally. */
(() => {
  'use strict';
  const T = window.THREE, rad = Math.PI/180;
  const point = (x,y,z) => new T.Vector3(x,z,-y);
  const up = new T.Vector3(0,1,0);
  function seedRandom(n) {
    return () => ((n = (Math.imul(n,1664525)+1013904223)>>>0) / 4294967296);
  }
  // Batch identical materials and primitives. The id index is also used for picking.
  class Batches {
    constructor(parent, base) {
      this.parent=parent; this.base=base; this.all=new Map(); this.id='';
    }
    mesh(shape,color,pos,sx,sy,sz,rotation) {
      const name=shape+'-'+color;
      if(!this.all.has(name))this.all.set(name,{shape,color,items:[],ids:[]});
      const set=this.all.get(name);
      set.items.push(new T.Matrix4().compose(pos,rotation||new T.Quaternion(),new T.Vector3(sx,sy,sz)));
      set.ids.push(this.id);
    }
    box(x,y,z,w,d,h,color,yaw=0) {
      this.mesh('box',color,point(x,y,z),w,h,d,new T.Quaternion().setFromAxisAngle(up,-yaw*rad));
    }
    post(x,y,z,r,h,c,shape='post') { this.mesh(shape,c,point(x,y,z),r,h,r); }
    segment(a,b,r,c,shape='post',depth=r) {
      const from=point(...a),to=point(...b),dir=to.clone().sub(from);
      const length=dir.length();
      if(length<.0001)return;
      this.mesh(shape,c,from.lerp(to,.5),r,length,depth,new T.Quaternion().setFromUnitVectors(up,dir.normalize()));
    }
    flush() {
      for(const {shape,color,items,ids} of this.all.values()){
        const mesh=new T.InstancedMesh(this.base.geo[shape],this.base.material(color),items.length);
        items.forEach((m,i)=>mesh.setMatrixAt(i,m));
        mesh.userData.ids=ids;
        mesh.castShadow=!['land','lane','rail','strand','window','field','tile','border','surf'].includes(color);
        mesh.receiveShadow=true; this.parent.add(mesh);
      }
    }
  }

  // Route all DOM input through one frame-rate independent movement queue. OrbitControls
  // supplies the target, viewing angles and distance limits, but has no DOM handlers.
  class Navigation {
    constructor(view) {
      this.view=view;
      this.pointers=new Map();
      this.pan=new T.Vector2();
      this.orbit=new T.Vector2();
      this.logZoom=0;
      this.reduced=matchMedia('(prefers-reduced-motion: reduce)');
      this.device='auto';
      try{
        const mode=localStorage.getItem('swarmcc.studio.navigation');
        if(['mouse','pad'].includes(mode))this.device=mode;
      }catch{} // File previews may have no local storage.
      const canvas=view.canvas;
      canvas.addEventListener('contextmenu',e=>e.preventDefault());
      canvas.addEventListener('pointerdown',e=>this.down(e));
      canvas.addEventListener('pointermove',e=>this.drag(e));
      canvas.addEventListener('pointerup',e=>this.up(e));
      for(const type of ['pointercancel','lostpointercapture'])
        canvas.addEventListener(type,e=>{if(this.pointers.has(e.pointerId))this.clear()});
      window.addEventListener('blur',()=>this.clear());
      view.host.addEventListener('wheel',e=>this.wheel(e),{passive:false});
    }
    setDevice(mode) {
      this.device=mode;
      this.padUntil=0;
      try{localStorage.setItem('swarmcc.studio.navigation',mode)}catch{}
    }
    clear() {
      this.pointers.clear();
      this.tap=false;
      this.pan.set(0,0);this.orbit.set(0,0);this.logZoom=0;
      this.view.canvas.classList.remove('turning');
    }
    manual() {
      this.tap=false;
      this.view.tween=null;
      this.view.pierAnchor=null;
      this.view.onNavigate?.();
    }
    wheel(e) {
      if(e.target!==this.view.canvas&&!e.target.closest('.uav-pin'))return;
      e.preventDefault();
      if(!e.deltaY&&!e.deltaX)return;
      this.manual();
      const unit=e.deltaMode===1?16:e.deltaMode===2?this.view.h:1;
      const y=e.deltaY*unit;
      if(e.ctrlKey||e.metaKey){
        // Chromium reports a trackpad pinch as a continuous Ctrl + wheel stream.
        this.logZoom+=T.MathUtils.clamp(y*.009,-.51,.51);
        return;
      }
      // Windows also delivers both scroll devices as wheel events. Keep continuous
      // gestures together so a fast swipe crossing 100 px cannot become a zoom.
      const notch=[100,120].some(step=>Math.abs(y)>=step&&Math.abs(y%step)<.01);
      const pad=this.device==='pad'||(this.device==='auto'&&e.deltaMode===0&&
        (e.deltaX||!notch||e.timeStamp<this.padUntil));
      if(pad){
        this.padUntil=e.timeStamp+160;
        this.pan.x-=e.deltaX*unit;this.pan.y-=y;
      }else if(y)this.logZoom+=T.MathUtils.clamp(y*.0015,-.45,.45);
    }
    down(e) {
      const touch=e.pointerType==='touch', id=e.pointerId;
      if(e.button>2||this.pointers.size>=2||this.pointers.size&&(!this.touch||!touch))return;
      this.touch=touch;
      this.view.canvas.setPointerCapture(id);
      this.pointers.set(id,new T.Vector2(e.clientX,e.clientY));
      this.rotate=touch||e.button===2||e.altKey&&e.button===0;
      this.tap=this.pointers.size===1&&e.button===0&&!e.altKey;
      this.view.canvas.classList.toggle('turning',this.rotate&&this.pointers.size===1);
    }
    drag(e) {
      const p=this.pointers.get(e.pointerId);
      if(!p)return;
      const dx=e.clientX-p.x,dy=e.clientY-p.y;
      if(!(dx||dy)||this.tap&&Math.hypot(dx,dy)<=4)return;
      this.manual();
      if(this.pointers.size===2){
        const [a,b]=this.pointers.values(),old=a.distanceTo(b);
        p.set(e.clientX,e.clientY);
        const distance=a.distanceTo(b);
        if(Math.min(old,distance)>8)this.logZoom+=Math.log(old/distance);
        // Each contact moves the two-finger centroid half its own displacement.
        this.pan.x+=dx*.5;this.pan.y+=dy*.5;
      }else{
        const delta=this.rotate?this.orbit:this.pan;
        delta.x+=dx;delta.y+=dy;
        p.set(e.clientX,e.clientY);
      }
    }
    up(e) {
      if(!this.pointers.has(e.pointerId))return;
      this.drag(e);
      this.pointers.delete(e.pointerId);
      this.view.canvas.classList.toggle('turning',this.rotate&&this.pointers.size===1);
      if(this.tap)this.view.pick(e);
      this.tap=false;
    }
    step(seconds) {
      const {pan,orbit,logZoom}=this;
      if(!logZoom&&!pan.lengthSq()&&!orbit.lengthSq())return;
      const {camera,controls,h}=this.view;
      const {target}=controls;
      const a=this.reduced.matches?1:1-Math.exp(-seconds/.034);
      const mission=this.view.mission;
      if(mission?.firstPerson){
        const k=Math.max(pan.lengthSq(),orbit.lengthSq())<.01?1:a;
        const z=Math.abs(logZoom)<.00015?1:a;
        mission.yaw=T.MathUtils.clamp(mission.yaw+(pan.x+orbit.x)*.0036*k,-Math.PI,Math.PI);
        mission.pitch=T.MathUtils.clamp(mission.pitch+(pan.y+orbit.y)*.0036*k,-1.45,1.45);
        mission.fov=T.MathUtils.clamp(mission.fov*Math.exp(logZoom*z),18,86);
        pan.multiplyScalar(1-k);orbit.multiplyScalar(1-k);this.logZoom*=1-z;
        mission.aim(camera,mission.active,true);
        this.view.dirty=true;
        return;
      }
      // Drain displacement, not velocity. The result converges to exactly the
      // requested translation/angle, even for sparse events or slow GPU frames.
      const offset=camera.position.clone().sub(target);
      const scale=2*offset.length()*Math.tan(camera.fov*rad/2)/h;
      const slide=pan.lengthSq()<.01?1:a;
      target.addScaledVector(new T.Vector3(1,0,0).applyQuaternion(camera.quaternion),-pan.x*slide*scale);
      target.addScaledVector(new T.Vector3(0,1,0).applyQuaternion(camera.quaternion),pan.y*slide*scale);
      pan.multiplyScalar(1-slide);
      const polar=new T.Spherical().setFromVector3(offset);
      const turn=orbit.lengthSq()<.01?1:a;
      polar.theta-=orbit.x*turn*.0043;
      polar.phi-=orbit.y*turn*.0039;
      orbit.multiplyScalar(1-turn);
      const zoom=Math.abs(logZoom)<.00015?1:a;
      polar.radius*=Math.exp(T.MathUtils.clamp(logZoom*zoom,-4,4));
      this.logZoom*=1-zoom;
      polar.phi=T.MathUtils.clamp(polar.phi,.0001,controls.maxPolarAngle);
      camera.position.setFromSpherical(polar).add(target);
      this.view.dirty=true;
    }
  }

  // A preview never writes the sampled poses back to the editable scene.
  class MissionPreview {
    constructor(view,plan) {
      this.view=view;
      this.plan=plan;
      const {controls,camera}=view;
      this.saved={cam:camera.position.clone(),target:controls.target.clone(),fov:camera.fov,
        near:camera.near,maxPolar:controls.maxPolarAngle,minDist:controls.minDistance,anchor:view.pierAnchor};
      this.paths=new T.Group();view.world.add(this.paths);
      this.routes=new Map();
      for(const track of plan.tracks){
        const pts=track.points.map(p=>point(...p)),draft=track.draft===true;
        // ENU boundaries are horizontal outlines. They never obscure the ground or the bridge.
        const outline=(vertices,color,closed=false)=>{
          const Shape=closed?T.LineLoop:T.Line;
          const line=new Shape(new T.BufferGeometry().setFromPoints(vertices),
            new T.LineBasicMaterial({color,transparent:true,opacity:.96,depthWrite:false}));
          this.paths.add(line);
          return line;
        };
        const level=Math.min(...pts.map(p=>p.y));
        const area=track.area?.length>=3?
          outline(track.area.map(([x,y])=>point(x,y,level)),draft?0xffd071:0x79ffe0,true):null;
        const baseline=track.baseline?.length>=2?
          outline(track.baseline.map(p=>point(...p)),0x5bebff):null;
        const route=new T.Line(new T.BufferGeometry().setFromPoints(pts),new T.LineDashedMaterial({
          color:0xe2f5ff,transparent:true,depthWrite:false,opacity:.62,dashSize:2,gapSize:1.15
        }));
        route.renderOrder=1;
        route.computeLineDistances();
        const geometry=new T.BufferGeometry().setFromPoints(pts);
        const completed=new T.Line(geometry,new T.LineBasicMaterial({color:0x41ffcf,transparent:true,depthWrite:false}));
        completed.frustumCulled=false;
        const dots=new T.Points(route.geometry,new T.PointsMaterial({size:5,sizeAttenuation:false,color:0xffcd66}));
        this.paths.add(route,completed,dots);
        this.routes.set(track.id,{route,completed,dots,pts,area,baseline,draft});
      }
      this.sight=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),
        new T.LineDashedMaterial({color:0xffcc65,dashSize:.75,gapSize:.52,transparent:true,opacity:.86,depthWrite:false}));
      this.sight.frustumCulled=false;this.paths.add(this.sight);
      this.sight.computeLineDistances();
      this.ring=new T.Mesh(new T.RingGeometry(.79,1,36),new T.MeshBasicMaterial({
        color:0xffcd66,side:T.DoubleSide,depthWrite:false,transparent:true,opacity:.98
      }));
      this.paths.add(this.ring);
      this.cameras=Array.from({length:4},()=>new T.PerspectiveCamera(58,1,.09,2100));
      const grid=this.grid=document.createElement('div');
      grid.style.cssText='position:absolute;inset:0;pointer-events:none;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr';
      for(let i=0;i<4;i++){
        const cell=document.createElement('div'),label=document.createElement('span');
        cell.style.cssText='position:relative;min-width:0;box-shadow:inset 0 0 0 1px #0e2332';
        if(!i)cell.style.boxShadow='inset 0 0 0 2px #6ce5d0';
        label.style.cssText='position:absolute;bottom:46px;left:16px;padding:5px 10px;max-width:70%;border-radius:5px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:12px;font-weight:600;background:#102534dc;color:'+(i?'white':'#74efd4');
        cell.append(label);grid.append(cell);
      }
      view.host.append(grid);
      this.seconds=-1;
      this.rebind();
    }
    rebind() {
      this.view.highlight.visible=false;
      for(const {body} of this.view.markers)for(const part of body.children)part.castShadow=false;
      this.view.renderer.shadowMap.needsUpdate=true;
      this.seconds=-1;
    }
    update(focus,mode,seconds,reset=false) {
      const {view,plan}=this,{camera,controls}=view;
      const active=plan.tracks.find(t=>t.id===focus)||plan.tracks[0];
      const changed=reset||active.id!==this.focus||this.mode!==mode;
      if(!changed&&seconds===this.seconds)return;
      const previous=this.active,oldMode=this.mode;
      const samples=window.StudioMission.sample(plan,seconds);
      this.seconds=seconds;this.mode=mode;this.focus=active.id;
      const index=samples.findIndex(t=>t.id===this.focus);
      this.samples=samples.slice(index).concat(samples.slice(0,index));
      this.active=this.samples[0];
      this.firstPerson=mode==='onboard'||mode==='quad';
      if(changed){
        view.navigation.clear();view.tween=null;view.pierAnchor=null;
        this.pitch=this.yaw=0;this.fov=58;
        controls.maxPolarAngle=this.firstPerson?Math.PI:this.saved.maxPolar;
        controls.minDistance=this.firstPerson?.01:this.saved.minDist;
        camera.near=this.firstPerson?.09:this.saved.near;
        camera.fov=this.firstPerson?this.fov:this.saved.fov;camera.updateProjectionMatrix();
        this.grid.style.display=mode==='quad'?'grid':'none';
        if(mode==='quad')this.samples.slice(0,4).forEach((s,i)=>{
          this.grid.children[i].firstChild.textContent=s.id+'  ·  '+s.name;
        });
        this.paths.visible=!this.firstPerson;
        for(const [id,{dots,route,completed,area,baseline,draft}] of this.routes){
          const current=id===this.focus;
          route.material.color.setHex(current?(draft?0xffc33d:0xffda89):0xdaefff);
          route.material.opacity=current?1:.52;
          route.visible=current||(!draft&&mode==='overview');
          dots.visible=current;
          completed.visible=current&&!draft;
          if(area)area.visible=current&&!this.firstPerson;
          if(baseline)baseline.visible=current&&!this.firstPerson;
        }
      }
      const pos=point(...this.active.pos),target=point(...this.active.target);
      for(const {obj,marker,body} of view.markers){
        const s=samples.find(t=>t.id===obj.id);
        if(!s)continue;
        body.position.copy(point(...s.pos));
        body.visible=mode!=='onboard'||obj.id!==this.focus;
        if(changed||!marker.dataset.checkpoint){
          marker.classList.toggle('current',obj.id===this.focus);
          marker.dataset.checkpoint=s.id;
          marker.title=s.id+' · '+s.name;
        }
      }
      if(this.firstPerson){
        this.aim(camera,this.active,true);
      }else{
        if(mode==='follow'){
          if(changed){
            const behind=pos.clone().sub(target).setY(0);
            if(behind.lengthSq()<.001)behind.set(1,0,1);
            behind.normalize();
            controls.target.copy(pos).lerp(target,Math.min(.18,2.8/Math.max(pos.distanceTo(target),1)));
            const low=pos.y<view.config.params.bridgeHeight&&Math.abs(pos.z)<view.config.params.bridgeWidth*.5;
            camera.position.copy(pos).addScaledVector(behind,low?7:11).add(new T.Vector3(behind.z*3,low?.35:3,-behind.x*3));
          }else if(previous){
            const shift=pos.clone().sub(point(...previous.pos));
            camera.position.add(shift);controls.target.add(shift);
          }
        }else if(oldMode!=='overview'||reset){
          const bounds=new T.Box3();
          for(const {pts} of this.routes.values())for(const p of pts)bounds.expandByPoint(p);
          const {area,baseline}=this.routes.get(this.focus);
          if(area)bounds.expandByObject(area);
          if(baseline)bounds.expandByObject(baseline);
          const sphere=bounds.getBoundingSphere(new T.Sphere());
          controls.target.copy(sphere.center);
          const distance=Math.min(520,Math.max(45,sphere.radius*3.14/Math.min(camera.aspect,1)));
          camera.position.copy(sphere.center).addScaledVector(point(.54,-.87,.59).normalize(),distance);
        }
        const {pts,completed}=this.routes.get(this.focus);
        const i=Math.min(pts.length-2,Math.floor(Math.max(seconds,0)/plan.duration*(pts.length-1)));
        const a=completed.geometry.attributes.position;
        for(let k=0;k<=i;k++)a.setXYZ(k,...pts[k].toArray());
        a.setXYZ(i+1,pos.x,pos.y,pos.z);a.needsUpdate=true;
        completed.geometry.setDrawRange(0,i+2);
        const r=this.sight.geometry.attributes.position;
        r.setXYZ(0,pos.x,pos.y,pos.z);r.setXYZ(1,target.x,target.y,target.z);r.needsUpdate=true;
        const measure=this.sight.geometry.attributes.lineDistance;
        measure.setX(1,pos.distanceTo(target));measure.needsUpdate=true;
        this.ring.position.copy(target);
      }
      view.dirty=true;
    }
    aim(cam,track,selected) {
      cam.position.copy(point(...track.pos));
      const dir=point(...track.target).sub(cam.position);
      if(dir.lengthSq()<.01)dir.set(0,0,-1);
      const spherical=new T.Spherical().setFromVector3(dir);
      if(selected){spherical.theta+=this.yaw;spherical.phi+=this.pitch}
      // Deterministic optical disturbance only. No pose, route or telemetry changes.
      if(this.firstPerson){
        const p=this.view.config.params,t=this.seconds,d=p.direction*rad,w=window.SceneModel.windAt(p,t);
        spherical.theta-=Math.sin(4.1*t)*w*.00050*Math.sin(d);
        spherical.phi+=Math.cos(3.3*t)*w*.00035*Math.cos(d);
      }
      spherical.phi=T.MathUtils.clamp(spherical.phi,.001,Math.PI-.001);
      const target=dir.setFromSpherical(spherical).add(cam.position);
      if(cam===this.view.camera)this.view.controls.target.copy(target);
      cam.aspect=this.view.camera.aspect;cam.fov=selected?this.fov:58;cam.updateProjectionMatrix();
      cam.lookAt(target);
    }
    renderQuad() {
      const {renderer,world,markers,w,h}=this.view;
      const halfW=Math.floor(w/2),halfH=Math.floor(h/2);
      renderer.setScissorTest(true);
      try{
        this.cameras.forEach((cam,i)=>{
          const sample=this.samples[i];
          this.aim(cam,sample,i===0);
          const rect=[i%2?halfW:0,i<2?halfH:0,i%2?w-halfW:halfW,i<2?h-halfH:halfH];
          renderer.setViewport(...rect);renderer.setScissor(...rect);
          for(const {body,obj} of markers)body.visible=obj.id!==sample.id;
          renderer.render(world,cam);
        });
      }finally{
        for(const {body} of markers)body.visible=true;
        renderer.setScissorTest(false);renderer.setViewport(0,0,w,h);
      }
    }
    dispose() {
      const {view,saved}=this,{camera,controls}=view;
      view.navigation.clear();view.tween=null;view.pierAnchor=saved.anchor;
      controls.maxPolarAngle=saved.maxPolar;controls.minDistance=saved.minDist;
      camera.fov=saved.fov;camera.near=saved.near;camera.updateProjectionMatrix();
      camera.position.copy(saved.cam);controls.target.copy(saved.target);controls.update();
      this.grid.remove();this.paths.removeFromParent();
      this.paths.traverse(o=>{if(o.isPoints)return o.material.dispose();o.geometry?.dispose();o.material?.dispose()});
      for(const {body,obj,marker} of view.markers){
        body.visible=true;body.position.copy(point(obj.x,obj.y,obj.z));
        for(const part of body.children)part.castShadow=true;
        delete marker.dataset.checkpoint;
        marker.title='选择展示机 '+obj.id;
      }
      view.renderer.shadowMap.needsUpdate=true;
      view.preview(false);
      view.select(view.selection);
    }
  }

  class SceneView {
    constructor(host,onSelect) {
      this.host=host;
      this.canvas=host.querySelector('canvas');
      const renderer=this.renderer=new T.WebGLRenderer({canvas:this.canvas,antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:true});
      renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.75));
      renderer.shadowMap.enabled=true;
      renderer.shadowMap.type=T.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate=false;
      const scene=this.world=new T.Scene();
      scene.background=new T.Color('#bbd8e6'); scene.fog=new T.FogExp2(0xbdd7df,.0019);
      this.camera=new T.PerspectiveCamera(42,1,.35,2100);
      this.controls=new T.OrbitControls(this.camera);
      Object.assign(this.controls,{minDistance:5,maxDistance:530,maxPolarAngle:Math.PI*.85});
      this.controls.addEventListener('change',()=>{this.dirty=true});
      this.navigation=new Navigation(this);
      this.hemi=new T.HemisphereLight(0xe3f4ff,0xffead4,1.6);
      this.sun=new T.DirectionalLight(0xfff4dc,2);
      this.sun.castShadow=true;
      Object.assign(this.sun.shadow.camera,{left:-205,right:205,bottom:-195,top:195,near:10,far:940});
      this.sun.shadow.camera.updateProjectionMatrix();
      this.sun.shadow.mapSize.set(2048,2048);
      this.sun.shadow.bias=-.0003; this.sun.shadow.normalBias=.13;
      this.city=new T.Group();
      this.fleet=new T.Group();
      scene.add(this.hemi,this.sun,this.city,this.fleet);
      this.geo={box:new T.BoxGeometry(),post:new T.CylinderGeometry(1,1,1,10),bush:new T.IcosahedronGeometry(1,1),fir:new T.ConeGeometry(1,1,8),peak:new T.IcosahedronGeometry(1,0)};
      this.colors={
        land:'#74a66a',grass:'#89b473',border:'#d6dbd6',ground:'#90b479',tile:'#d5d7d0',field:'#789f64',
        street:'#647584',road:'#435767',lane:'#e3eef3',stripe:'#fac879',pillar:'#bac9d0',concrete:'#d6dcd9',
        rail:'#9cadaf',steel:'#f3f7f4',strap:'#e98b59',strand:'#f9ffff',bolt:'#4f7985',wood:'#6f6152',glass:'#749cac',
        crown0:'#467f57',crown1:'#629956',crown2:'#2d765f',crown3:'#75a650',crown4:'#3f9069',roof:'#d1dadd',
        dark:'#345363',orange:'#f29146',blue:'#2a748e',red:'#cf523e',cloud:'#cff0ff',hill:'#54927f',soft:'#81ad9e',
        uav:'#152f40',buoy:'#ff9939',post:'#576e77',light:'#fff2c7',plot0:'#a2b772',plot1:'#789f5f',plot2:'#c6bd72',plot3:'#90aa76',plot4:'#78a17d'
      };
      this.materials={};
      this.highlight=new T.Box3Helper(new T.Box3(),0x38ffde);
      this.highlight.visible=false;this.highlight.material.depthTest=false;this.highlight.renderOrder=12;scene.add(this.highlight);
      this.initSkyWater();
      this.markerRoot=host.querySelector('.markers');
      this.ray=new T.Raycaster();
      this.onSelect=onSelect;
      this.observer=new ResizeObserver(()=>this.resize());
      this.observer.observe(host);this.resize();this.animate(0);
    }
    pick(e) {
      const rect=this.canvas.getBoundingClientRect();
      if(this.mission?.mode==='quad'){
        const i=Number(e.clientX>=rect.left+rect.width/2)+2*Number(e.clientY>=rect.top+rect.height/2);
        this.onMissionFocus?.(this.mission.samples[i].id);
        return;
      }
      this.ray.setFromCamera(new T.Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height),this.camera);
      const hit=this.ray.intersectObjects([this.city,...this.fleet.children.filter(m=>m.visible)],true)[0];
      const id=hit?.object.userData.ids[hit.instanceId]||'';
      if(!this.mission)this.onSelect(id);
      else if(this.mission.routes.has(id))this.onMissionFocus?.(id);
    }
    setMission(plan,focus,mode,seconds=0) {
      if(this.mission&&plan!==this.mission.plan){
        this.mission.dispose();this.mission=null;
      }
      if(!plan)return;
      this.mission??=new MissionPreview(this,plan);
      this.mission.update(focus,mode,seconds);
    }
    centerMission() {
      const m=this.mission;
      if(m)m.update(m.focus,m.mode,m.seconds,true);
    }
    material(key) {
      if(this.materials[key])return this.materials[key];
      let m;
      if(key.startsWith('facade')){
        const variant=Number(key.slice(-1));
        const c=document.createElement('canvas');c.width=512;c.height=512;
        const ctx=c.getContext('2d');
        ctx.fillStyle=['#d9e5e7','#dcdcd3','#b7d3db','#cad8df','#b0ced2'][variant];ctx.fillRect(0,0,512,512);
        const rand=seedRandom(418+variant);
        for(let i=0;i<12;i++)for(let j=0;j<14;j++){
          const shade=rand();
          ctx.fillStyle=shade>.95?'#c9dce1':shade>.65?'#85a7b9':['#527b90','#7594a2','#45829a','#698b9d','#528696'][variant];
          ctx.fillRect(i*42.66+2,j*36.57+3,variant===1?29:39,variant===0?23:29);
          ctx.fillStyle='rgba(29,64,82,.24)';ctx.fillRect(i*42.66+2,j*36.57+3,38,4);
        }
        const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;
        m=new T.MeshPhongMaterial({map:tex,shininess:20,specular:0xa0adba});
      } else if(key==='road'||key==='street') {
        m=new T.MeshPhongMaterial({color:this.colors[key],shininess:28});
      } else {
        m=new T.MeshLambertMaterial({color:this.colors[key]||'#ffffff',flatShading:key.startsWith('crown')||key==='hill'});
        if(['strand','steel','lane','light'].includes(key))m.emissive.setHex(0x48545c);
      }
      this.materials[key]=m;return m;
    }
    initSkyWater(){
      const sky=new T.Mesh(new T.SphereGeometry(1500,40,16),new T.ShaderMaterial({
        side:T.BackSide,depthWrite:false,uniforms:{horizon:{value:new T.Color()},zenith:{value:new T.Color()}},
        vertexShader:'varying vec3 v; void main(){v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:'varying vec3 v; uniform vec3 horizon,zenith; void main(){float f=smoothstep(-.06,.57,normalize(v).y); gl_FragColor=vec4(mix(horizon,zenith,f),1.);\n#include <colorspace_fragment>\n}'
      }));
      this.sky=sky;this.world.add(sky);
      const mat=new T.MeshPhongMaterial({color:'#278b9d',shininess:44,specular:'#c3faff'});
      this.waterWind={value:new T.Vector2()};
      this.windOffset=new T.Vector2();
      mat.onBeforeCompile=shader=>{
        shader.uniforms.waterWind=this.waterWind;
        shader.vertexShader='varying vec3 vPos;\n'+shader.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvPos=(modelMatrix*vec4(transformed,1.)).xyz;');
        shader.fragmentShader='varying vec3 vPos;uniform vec2 waterWind;\n'+shader.fragmentShader.replace('#include <normal_fragment_begin>',String.raw`
          #include <normal_fragment_begin>
          vec2 q=vPos.xz-waterWind;
          q+=vec2(sin(q.x*.13+q.y*.18)*1.7,cos(q.x*.25-q.y*.2));
          float l=sin(q.y*4.1+sin(q.x*1.55+q.y*.86)*2.5+sin(q.x*3.0-q.y*.33));
          float h=sin(q.y*1.6-q.x*.8+sin(q.x*.88+q.y*.4));
          normal=normalize(normal+vec3(l*.048,h*.082,0.0));
          float ripple=smoothstep(.92,1.,l)*smoothstep(.23,1.,h);
          diffuseColor.rgb*=.88+.07*h+.03*l+.42*ripple;
          diffuseColor.rgb+=vec3(.005,.018,.018)*sin(vPos.z*.09+sin(vPos.x*.15)*.42);
          diffuseColor.rgb*=.77+.22*clamp(abs(q.x)*.028,0.,1.);
        `);
      };
      this.water=new T.Mesh(new T.PlaneGeometry(1,1600),mat);
      this.water.rotation.x=-Math.PI/2;this.water.receiveShadow=true;this.world.add(this.water);
      const rand=seedRandom(66), verts=[];
      for(let i=0;i<4500;i++)verts.push(rand()*420-210,rand()*160,rand()*420-210);
      const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(verts,3));
      this.rain=new T.Points(g,new T.PointsMaterial({color:0xe0f5ff,size:.25,opacity:.68,transparent:true}));
      this.world.add(this.rain);
      this.rainOrigin=verts.slice();
      // Wind is a visual overlay, never a force on the displayed aircraft.
      this.flow=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({
        color:0xc1fffb,transparent:true,opacity:.73,depthWrite:false
      }));
      this.flow.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(56*18),3));
      this.flow.frustumCulled=false;
      this.flow.visible=false;
      this.world.add(this.flow);
    }
    flowAt(dt,wind) {
      const p=this.config.params, a=p.direction*rad;
      const x=Math.sin(a),y=-Math.cos(a), pos=this.flow.geometry.attributes.position;
      this.waterWind.value.x+=dt*x*wind*.23;
      this.waterWind.value.y+=dt*(y*wind*.23-this.environment.currentCms/100);
      this.windOffset.x+=dt*x*wind;
      this.windOffset.y+=dt*y*wind;
      this.flow.visible=(this.playing||!!this.mission&&!this.mission.firstPerson)&&wind>0;
      if(!this.flow.visible)return;
      const loop=(n,period)=>((n%period)+period)%period-period/2;
      for(let i=0;i<56;i++) {
        const px=loop(47*i+this.windOffset.x*1.5,p.waterWidth-10);
        const py=loop(91*i+this.windOffset.y*1.5,188),z=3+i%7*.7,len=2+wind*.4;
        pos.setXYZ(i*6,px-len*x,z,py-len*y);
        pos.setXYZ(i*6+1,px,z,py);
        for(const side of [-1,1]){
          pos.setXYZ(i*6+side+3,px-x*.86+side*y*.45,z,py-y*.86-side*x*.45);
          pos.setXYZ(i*6+side+4,px,z,py);
        }
      }
      pos.needsUpdate=true;
    }
    preview(enabled) {
      this.playing=enabled;
      if(!enabled){
        this.elapsed=0;this.flow.visible=false;
        this.waterWind.value.set(0,0);this.windOffset=new T.Vector2();
        const pos=this.rain.geometry.attributes.position;
        pos.array.set(this.rainOrigin);pos.needsUpdate=true;
      }
      this.dirty=true;
    }
    terrain(b,p,task) {
      const bank=p.waterWidth/2, rw=p.roadWidth, rnd=seedRandom(917);
      const water=(p.waterLevelCm??0)*.01;
      this.water.scale.x=p.waterWidth;
      for(let s of [-1,1]) {
        b.id='';
        b.box(s*(bank+400),0,-2,800,1600,10,'land');
        b.box(s*(bank+1.4),0,3.12,.2,870,.48,'concrete');
        b.box(s*(bank+1.4),0,3.84,.15,870,.14,'steel');
        for(let y=-225;y<225;y+=3)b.box(s*(bank+1.4),y,3.49,.14,.14,.73,'rail');
        for(let y=-290;y<320;y+=36){
          b.box(s*(bank+6),y,3.18,7,1.5,.16,'tile');
          b.box(s*(bank+3),y,3.52,.76,1.6,.69,'wood');
        }
        b.box(s*(bank+1),0,1.5,2.2,1500,3.3,'border');
        b.box(s*(bank+9),0,3.01,5.6,1440,.14,'tile');
        const road=s*(bank+12+rw/2);
        b.box(road,0,3.06,rw,1450,.14,'street');
        for(let side of [-1,1]) {
          b.box(road+side*(rw/2-.5),0,3.15,.12,1200,.04,'lane');
          b.box(road+side*.15,0,3.16,.12,1200,.04,'stripe');
        }
        for(let y=-320;y<=320;y+=7) {
          for(let side of [-1,1])b.box(road+side*rw/4,y,3.16,.12,3,.04,'lane');
          if(rnd()>.8){
            const vx=road+rw*(rnd()>.5?.35:-.35);
            b.box(vx,y,3.85,1.8,4.2,1.4,rnd()>.6?'blue':'steel');
            b.box(vx,y,4.58,1.65,2.4,.3,'dark');
          }
        }
        for(let side of [-1,1]){
          const x=s*(bank+rw+20);
          b.box(x,side*184,3.04,2.5,330,.16,'tile');
          for(let i=0;i<5;i++){
            const y=side*(55+i*65);
            b.box(s*(bank+rw+36),y,3.03,45,2,.11,'tile');
          }
        }
        for(let j=0;j<13;j++) {
          const y=(j-6)*54;
          if(task===1) for(let col=0;col<4;col++)
            b.box(s*(bank+rw+74+col*45),y,3.03,43,52,.1,'plot'+Math.floor(rnd()*5));
          b.box(s*(bank+rw+36),y,3.01,38,49,.05,j%3?'grass':'ground');
          if(task===2 && j%2){
            b.box(s*(bank-6),y,water+.48,16,3,.88,'wood');
            for(let i=-1;i<=1;i++){
              b.box(s*(bank-6+i*4),y-4,water+.5,2.1,6,.9,'steel');
              b.box(s*(bank-6+i*4),y-4,water+1.05,1.8,3,.44,'blue');
            }
          }
        }
        for(let i=0;i<58;i++){
          const theta=(i+rnd())*Math.PI/58, distance=570+rnd()*180;
          b.mesh('peak',i%2?'hill':'soft',point(s*distance*Math.sin(theta),distance*Math.cos(theta),-20),115+rnd()*160,50+rnd()*78,100+rnd()*100);
        }
      }
      if(task!==1)for(const side of [-1,1]){
        const x=side*bank*.36,y=side*74;
        b.box(x,y,water+.51,3.8,12,1.05,'dark');
        b.box(x,y,water+1.08,4.0,11.8,.44,'steel');
        b.box(x,y+1,water+1.75,3.1,6,1.33,'blue');
        b.box(x,y+1,water+2.55,3.45,6.2,.36,'steel');
        b.post(x,y,water+3.6,.11,2.4,'steel');b.post(x,y,water+4.85,.29,.46,'orange');
      }
      if(task===3)for(let i=0;i<4;i++){
        const x=(i%2?1:-1)*(bank+rw+32), y=i<2?65:-65;
        b.post(x,y,3.22,9,.26,'steel');b.post(x,y,3.39,8,.12,'blue');
        for(const dy of [-2,2])b.box(x,y+dy,3.5,7,.85,.16,'lane');
        b.box(x,y,3.5,1,4,.16,'lane');
      }
    }
    // Same inspection geometry as StudioBridge.cpp, in East/North/Up metres.
    // All details belong to the bridge for picking, never to the exported object list.
    pierFace(b,x,y,z,side,signZ) {
      b.box(x,y,(z+1)/2,3.9,2.7,z-1,'concrete');
      b.box(x,y,1.41,4.3,2.95,.58,'pillar');
      for(let i=0;i<4;i++)b.box(x,y,1.875+.35*i,3.96,2.76,.347,i%2?'steel':'orange');
      // Stand the gauge clear of the base step and the alternating bands.
      const gauge=y+side*1.885, gx=x-.96;
      b.box(gx,gauge,1.5,.445,.042,4.17,'steel');
      for(let i=-5;i<=35;i++){
        const tick=i%5===0?.165:.108;
        b.box(gx-side*(.22-tick/2),gauge+side*.028,.10*i,tick,.016,.034,(i%10+10)%10>=5?'orange':'uav');
        if(i>=0&&i%5===0){
          // Each graduation is at the same absolute height used by the UE gauge.
          const digit=(offset,n)=>{
            const code=[0x3f,0x06,0x5b,0x4f,0x66,0x6d][n];
            for(const [bit,dx,dz] of [[1,0,2],[2,1,1],[4,1,-1],[8,0,-2],[16,-1,-1],[32,-1,1],[64,0,0]]){
              if(code&bit)b.box(gx+side*(offset-dx*.038),gauge+side*.028,.10*i+dz*.042,dx?.016:.084,.016,dx?.083:.016,'uav');
            }
          };
          digit(.155,Math.floor(i/10));digit(.031,i%10);
          b.box(gx+side*.091,gauge+side*.028,.10*i-.078,.019,.016,.019,'uav');
        }
      }
      for(const h of [1.86,2.92])b.box(gx,gauge-side*.26,h,.16,.52,.08,'post');

      const plate=y+side*1.37, face=plate+side*.054, right=-side;
      b.box(x,plate,signZ,1.12,.055,1.42,'steel');
      b.box(x,plate+side*.033,signZ,1.02,.024,1.32,'dark');
      if(x<0){
        b.box(x+.06*right,face,signZ,.14,.02,.90,'steel');
        b.box(x-.06*right,face,signZ+.366,.24,.02,.12,'steel');
        b.box(x,face,signZ-.422,.46,.02,.12,'steel');
      }else{
        for(let i=-1;i<=1;i++)b.box(x,face,signZ+i*.41,.54,.02,.105,'steel');
        for(const d of [-1,1])b.box(x+.215*d*right,face,signZ+.206*d,.11,.02,.31,'steel');
      }
      for(const d of [-1,1])for(const h of [-1,1]){
        const sx=x+d*.43, sz=signZ+h*.57;
        b.segment([sx,face,sz],[sx,face+side*.024,sz],.028,'rail');
      }
      const px=x+1.53, py=y+side*1.74;
      b.post(px,py,(z+1.8)/2,.102,z-2.4,'post');
      b.post(px,py,2.10,.117,.09,'dark');
      b.segment([px,py,2.1],[px,py+side*.21,1.86],.102,'post');
      b.segment([px,py+side*.21,1.86],[px,py+side*.61,1.86],.102,'post');
      b.segment([px,py+side*.61,1.86],[px,py+side*.625,1.86],.084,'uav');
      for(let h=3.25;h<z-.45;h+=2.55){
        b.post(px,py,h,.126,.11,'steel');
        b.box(px,py-side*.22,h,.10,.40,.077,'post');
        b.box(px,py+side*.122,h,.29,.055,.087,'bolt');
        for(const dx of [-.11,.11])b.segment([px+dx,py+side*.14,h],[px+dx,py+side*.167,h],.02,'steel');
      }
      b.segment([px,py,z-.3],[px,(y-side)*.96,z-.3],.105,'post');
      b.box(x,y,z-.90,4.05,2.88,1.22,'rail');
    }
    bridge(b,p) {
      const z=p.bridgeHeight, w=p.bridgeWidth, span=p.waterWidth*.38, tower=span*.63+20;
      const end=span*2+20; b.id='bridge';
      const depth=Math.min(2.52,(z-3)*.25), web=depth-.75;
      const cap=z-depth-.54, capH=Math.min(1.65,(z-depth-2.2)*.27);
      b.box(0,0,z-.44,end*2,w-.16,.5,'concrete');
      for(let j=-2;j<=2;j++){
        const y=w*.18*j;
        b.box(0,y,z-.66-web*.5,end*2,.48,web,'rail');
        b.box(0,y,z-depth+.065,end*2,.96,.13,'dark');
      }
      for(let j=-end+4;j<end;j+=7)b.box(j,0,z-.68-web*.33,.255,w*.91,web*.68,'rail');
      b.box(0,0,z-.10,end*2,w,.20,'road');
      b.box(0,0,z+.11,end*2,.28,.34,'rail');
      for(let s of [-1,1]) {
        const joint=s*(end-.42);
        b.box(joint,0,z+.011,.62,w*.855,.02,'dark');
        for(const edge of [-1,1]){
          b.box(joint+edge*.237,0,z+.029,.135,w*.855,.032,'rail');
          for(let y=-w*.42;y<w*.42;y+=.42)
            b.box(joint+edge*.058,y+edge*.103,z+.028,.24,.155,.022,'bolt');
        }
        for(const off of [.36,.42])b.box(0,s*w*off,z+.04,end*2,.13,.06,off>.4?'stripe':'lane');
        b.box(0,s*w*.463,z+.07,end*2,w*.074,.23,'tile');
        b.box(0,s*w*.493,z+.92,end*2,.19,.21,'steel');
        b.box(0,s*w*.49,z-.37,end*2,.55,.92,'steel');
        b.box(0,s*w*.495,z-1.03,end*2,.3,.23,'bolt');
        for(let x=-end;x<end;x+=3.5)b.box(x,s*w*.49,z+.45,.135,.14,1,'rail');
        for(let x=-end;x<end-2;x+=6)b.box(x,s*w*.2,z+.05,3,.14,.045,'lane');
        const x=span*s;
        b.box(x,0,.10,8,w+5.5,1.44,'pillar');
        b.box(x,0,.46,8.035,w+5.535,.13,'dark');
        b.box(x,0,.96,7.1,w+5.05,.34,'concrete');
        b.box(x,0,cap-capH/2,4.75,w+5.15,capH,'concrete');
        b.box(x,0,cap-.09,4.80,w+5.2,.18,'rail');
        for(let i=-2;i<=2;i++){
          const y=.18*w*i;
          b.box(x,y,cap+.095,1.65,1.2,.19,'concrete');
          b.box(x,y,cap+.24,1.42,1.08,.10,'rail');
          b.box(x,y,cap+.37,1.04,.89,.16,'dark');
          b.box(x,y,cap+.502,1.52,1.16,.104,'steel');
        }
        b.box(x,0,z+tower*.6,2.7,w*.7,2.35,'steel');
        b.box(x,0,z+tower-.6,3,w*.36,1.8,'steel');
        for(let side of [-1,1]){
          const y=side*(w/2+1);
          this.pierFace(b,x,y,z,side,Math.min(5.5,cap-capH-.78));
          b.segment([x,y,z-1.2],[x,y*.20,z+tower],3.25,'steel','box',2.25);
          b.segment([x,y*.21,z+tower-.9],[x,y*.18,z+tower+1.9],3.3,'strap','box',2.27);
          b.post(x,y*.18,z+tower+2.3,.35,.8,'light');
          for(let dir of [-1,1])for(let i=0;i<10;i++){
            const t=i/9, src=.48+.465*t;
            const foot=x+dir*(7+t*(span-8));
            b.segment([x,y*(1-.80*src),z+tower*src],[foot,side*(w*.475),z+.5],.109,'strand');
            b.box(foot,side*w*.475,z+.46,.58,.7,.77,'bolt');
          }
          for(let k=0;k<4;k++){
            const support=span+16+37*k;
            if(support<end-4)b.box(s*support,side*w*.29,z*.5,2.4,2.5,z-2.2,'pillar');
          }
        }
        const len=(z-3)*5;
        b.segment([s*(end-.35),0,z-.98],[s*(end+len),0,2.19],1.95,'road','box',w);
        b.box(s*(end+len+108),0,3.068,216,w,.14,'road');
        for(const dir of [-1,1]){
          b.segment([s*end,w*.474*dir,z+.36],[s*(end+len),w*.474*dir,3.42],.66,'concrete','box',.52);
          b.segment([s*end,w*.38*dir,z+.08],[s*(end+len),w*.38*dir,3.22],.06,'stripe','box',.15);
        }
        b.segment([s*end,0,z+.09],[s*(end+len),0,3.23],.15,'lane','box',.2);
        for(let k=0;k<len-8;k+=14)b.box(s*(end+6+k),0,(z-k/5)/2,2.6,w*.61,z-k/5-3,'pillar');
        for(let k=0;k<7;k++){
          const ax=(-.83+((k*5+(s>0?2:0))%7)*.26)*end, ay=s*(k%2?.11:.29)*w;
          b.box(ax,ay,z+.64,4,1.7,1.14,['steel','blue','orange','steel','dark','red','steel'][k]);
          b.box(ax,ay,z+1.37,2.55,1.57,.52,'dark');
          b.box(ax,ay,z+1.67,1.95,1.58,.13,'steel');
        }
      }
    }
    makeObject(b,obj) {
      const {x,y,z,w,d,h,variant:v,kind,yaw}=obj;
      b.id=obj.id;
      const box=(oz,sx,sy,sz,c)=>b.box(x,y,z+oz,sx,sy,sz,c,yaw);
      if(kind==='building'){
        box(h*.5,w,d,h,'facade'+v);
        box(.7,w+.6,d+.6,1.4,'concrete');
        box(h-.48,w+.38,d+.38,1,'roof');
        box(h+.72,w*.45,d*.38,1.55,'pillar');
        box(h+1.54,w*.43,d*.37,.15,'border');
        if(v%2===0)for(let i=1;i<3;i++)box(i*h/3,w+.26,d+.26,.47,'concrete');
        for(const ix of [-1,1])for(const iy of [-1,1]){
          const a=rad*yaw, dx=ix*(w/2-.2),dy=iy*(d/2-.2);
          b.box(x+dx*Math.cos(a)+dy*Math.sin(a),y+dy*Math.cos(a)-dx*Math.sin(a),z+h*.5,.67,.67,h,'roof',yaw);
        }
      } else if(kind==='tree'){
        b.post(x,y,z+h*.25,.21,h*.5,'wood');
        b.mesh(v===0?'fir':'bush','crown'+v,point(x,y,z+h*.65),w*.58,h*(v===0?.83:.37),d*.58);
        if(v!==0)b.mesh('peak','crown'+(v+1)%5,point(x+w*.24,y+.1,z+h*.69),w*.39,h*.29,d*.42);
      } else if(kind==='obstacle'){
        b.post(x,y,z+h*.5,w/2,h,'post');
        b.post(x,y,z+1,w*.65,2,'orange');
        const dx=(x<0?-1:1)*2.5*Math.cos(yaw*rad),dy=-(x<0?-1:1)*2.5*Math.sin(yaw*rad);
        b.segment([x,y,z+h-.8],[x+dx,y+dy,z+h],.13,'post');
        b.box(x+dx,y+dy,z+h,.94,.55,.3,'light',yaw);
      } else {
        box(.11,w*.44,d*.61,h*.74,'uav');
        box(h*.55,w*.32,d*.39,h*.18,'steel');
        for(const ix of [-1,1])for(const iy of [-1,1]){
          const a=yaw*rad, dx=(ix*w*Math.cos(a)+iy*d*Math.sin(a))*.39,dy=(iy*d*Math.cos(a)-ix*w*Math.sin(a))*.39;
          b.segment([x,y,z],[x+dx,y+dy,z+.14],.09,'uav');
          b.post(x+dx,y+dy,z+.19,.16,.29,'uav');b.post(x+dx,y+dy,z+.39,w*.23,.05,'dark');
        }
      }
    }

    update(scene,geometry=true) {
      if(this.environment&&this.environment.waterLevelCm!==(scene.params.waterLevelCm??0))geometry=true;
      this.config=scene;
      const p=scene.params;
      if(this.pierAnchor&&(p.waterWidth!==this.pierAnchor.waterWidth||p.bridgeWidth!==this.pierAnchor.bridgeWidth))
        this.view('pier',true);
      if(geometry){
        for(const child of this.city.children)child.dispose();
        this.city.clear();
        const b=new Batches(this.city,this);
        this.terrain(b,p,scene.task);this.bridge(b,p);
        for(const item of scene.objects)if(item.kind!=='drone')this.makeObject(b,item);
        b.flush();
        for(const body of this.fleet.children)for(const mesh of body.children)mesh.dispose();
        this.fleet.clear();
        this.markerRoot.replaceChildren();
        this.markers=scene.objects.filter(o=>o.kind==='drone').map(obj=>{
          const body=new T.Group(),batch=new Batches(body,this);
          this.makeObject(batch,{...obj,x:0,y:0,z:0});batch.flush();
          body.position.copy(point(obj.x,obj.y,obj.z));this.fleet.add(body);
          const marker=document.createElement('button');
          marker.className='uav-pin'; marker.textContent=obj.id;
          marker.title='选择展示机 '+obj.id;
          marker.onclick=()=>this.mission?this.onMissionFocus?.(obj.id):this.onSelect(obj.id);
          this.markerRoot.append(marker);
          return {obj,marker,body};
        });
        if(this.mission){
          const m=this.mission,t=m.seconds;
          m.rebind();m.update(m.focus,m.mode,t);
        }
      }
      this.markerRoot.hidden=!p.labels;
      const twilight=p.light===1,strong=p.light===2;
      const e=this.environment=window.SceneModel.effects(p);
      const night=p.night,cloud=p.weather!=='clear';
      const exposure=p.brightness/100;
      const horizon=night?'#273958':cloud?'#b0bdca':twilight?'#f3bd99':'#add2e7';
      this.sky.material.uniforms.horizon.value.set(horizon);
      this.sky.material.uniforms.zenith.value.set(night?'#080e25':cloud?'#70849b':twilight?'#7374a4':'#59a6de');
      this.world.fog.color.set(horizon);
      // Visual exponential-squared fog, matching the visibility setting at its 5% horizon.
      this.world.fog.density=Math.sqrt(2.995732)/e.visibilityM;
      this.hemi.color.set(night?'#7697db':twilight?'#c1afc6':'#def1ff');
      this.hemi.intensity=(night?.6:twilight?1.19:1.42)*exposure;
      this.sun.color.set(night?'#7caff8':twilight?'#ff9c53':'#fff1d6');
      this.sun.intensity=(night?.51:twilight?2.65:strong?3.45:2.15)*(cloud?.44:1)*exposure;
      const angle=(night?28:e.sunElevation)*rad, reach=430*Math.cos(angle);
      this.sun.position.copy(point(Math.sin(p.sun*rad)*reach,Math.cos(p.sun*rad)*reach,430*Math.sin(angle)));
      this.water.position.y=e.waterLevelCm/100;
      this.water.material.color.set(night?'#184366':twilight?'#497894':'#047887');
      this.water.material.specular.setScalar((strong?2:1)*p.waterGlint*.018);
      this.water.material.emissive.setRGB(.0016*p.waterGlint,.0024*p.waterGlint,.003*p.waterGlint).multiplyScalar((night?.10:twilight?.52:strong?1.4:.36)*exposure);
      for(const surface of ['road','street']){
        const mat=this.material(surface);
        mat.color.set(this.colors[surface]).multiplyScalar(1-.006*e.surfaceWetness);
        mat.specular.setScalar(.018+.0065*e.surfaceWetness);
        mat.shininess=18+e.surfaceWetness;
      }
      for(let i=0;i<5;i++){
        const m=this.material('facade'+i);
        m.specular.setScalar((strong?2:1)*p.glassGlint*.025);
        m.emissiveMap=m.map;
        m.emissive.set(night?'#eca764':'#bddbeb').multiplyScalar(night?.7:p.glassGlint*.006*exposure);
      }
      this.material('light').emissive.set(night?'#ffa838':'#57707a');
      this.rain.visible=e.rain>0;
      this.rain.geometry.setDrawRange(0,Math.round(4500*Math.sqrt(e.rain/60)));
      this.rain.material.size=.16+.004*e.rain;
      this.renderer.shadowMap.needsUpdate=true;
      if(this.mission?.firstPerson)this.mission.aim(this.camera,this.mission.active,true);
      this.select(this.selection);this.dirty=true;
    }
    select(id) {
      this.selection=id;this.highlight.visible=false;
      const p=this.config.params;
      const o=this.config.objects.find(i=>i.id===id);
      if(o&&o.kind!=='drone'){
        const w=Math.max(o.w,2)/2+1,d=Math.max(o.d,2)/2+1;
        this.highlight.box.set(point(o.x-w,o.y+d,o.z),point(o.x+w,o.y-d,o.z+o.h+1.6));
        this.highlight.visible=true;
      } else if(id==='bridge'){
        const l=p.waterWidth*.76+20,w=p.bridgeWidth/2+2;
        this.highlight.box.set(point(-l,w,p.bridgeHeight-2),point(l,-w,p.bridgeHeight+.4));
        this.highlight.visible=true;
      }
      if(this.mission)this.highlight.visible=false;
      for(const {marker,obj} of this.markers)marker.classList.toggle('current',(this.mission?.focus||id)===obj.id);
      this.dirty=true;
    }
    resize() {
      this.w=this.host.clientWidth; this.h=this.host.clientHeight;
      if(!this.w||!this.h)return;
      this.camera.aspect=this.w/this.h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(this.w,this.h,false);
      this.dirty=true;
    }
    view(name,instant=false) {
      const {task,params:p}=this.config, z=p.bridgeHeight;
      this.pierAnchor=null;
      const goal=this.config.objects.find(o=>o.id===this.selection);
      let target=point(0,0,26),cam=point(98,-140,61);
      if(task===1){target=point(46,-44,18);cam=point(32,-103,240)}
      if(task===2){target=point(33,0,26);cam=point(-50,-165,74)}
      if(task===3){target=point(-8,-24,18);cam=point(-102,-202,155)}
      if(name==='top'){target=point(0,0,0);cam=point(0,-.1,302)}
      if(name==='under'){target=point(-p.waterWidth*.34,6,z*.62);cam=point(2,-38,4.3)}
      if(name==='pier'){
        this.pierAnchor={waterWidth:p.waterWidth,bridgeWidth:p.bridgeWidth};
        target=point(-.38*p.waterWidth,-p.bridgeWidth*.5-2.35,2.8);
        cam=target.clone().add(point(5.1,-13.2,1.95));
      }
      if(name==='focus'&&goal){
        target=point(goal.x,goal.y,goal.z+goal.h*.45);
        const k=Math.max(7,goal.h*1.15,goal.w*1.4);
        cam=target.clone().add(point(k,-k*1.27,k*.71));
      }
      if(name==='default'&&this.camera.aspect<1.13)cam.sub(target).multiplyScalar(Math.min(1.58,1.13/this.camera.aspect)).add(target);
      this.move(cam,target,instant);
    }
    zoom(mult) {
      this.navigation.manual();
      this.navigation.logZoom+=Math.log(mult);
    }
    move(cam,target,instant) {
      this.navigation.clear();
      this.controls.update();
      this.tween={time:performance.now(),duration:instant||matchMedia('(prefers-reduced-motion: reduce)').matches?0:395,cam,target,from:this.camera.position.clone(),old:this.controls.target.clone()};
      this.dirty=true;
    }
    positionLabels() {
      const placed=[];
      for(const {marker:m,body} of this.markers){
        if(this.mission?.firstPerson){m.hidden=true;continue}
        const v=body.position.clone();v.y+=.55;v.project(this.camera);
        const x=(v.x+1)*this.w*.5,y=(1-v.y)*this.h*.5;
        let lift=13;
        while(placed.some(p=>Math.abs(p.x-x)<42&&Math.abs(p.y-y+lift)<26))lift+=26;
        m.hidden=Math.abs(v.z)>1||x<8||x>this.w-8||y<27||y>this.h;
        if(!m.hidden){
          m.style.left=x+'px';m.style.top=y+'px';m.style.setProperty('--lift',lift+'px');
          placed.push({x,y:y-lift});
        }
      }
      const az=this.controls.getAzimuthalAngle()/rad;
      const compass=document.getElementById('compass');
      if(compass)compass.style.transform='rotate('+az+'deg)';
      const arrow=document.getElementById('windArrow');
      if(arrow)arrow.style.transform='rotate('+(this.config.params.direction+az)+'deg)';
    }
    animate(now) {
      requestAnimationFrame(t=>this.animate(t));
      if(!this.config||!this.w||!this.h)return;
      if(this.tween) {
        const a=this.tween,u=a.duration?Math.min(1,Math.max(0,(now-a.time)/a.duration)):1,s=u*u*(3-2*u);
        this.camera.position.lerpVectors(a.from,a.cam,s);this.controls.target.lerpVectors(a.old,a.target,s);
        if(u===1)this.tween=null;
        this.dirty=true;
      }
      this.navigation.step(Math.max(.001,(now-(this.lastTime??now-16))/1000));
      this.controls.update();
      if(this.playing||this.mission&&this.dirty){
        const dt=Math.min(.15,(now-(this.lastTime||now))/1000);
        this.elapsed=(this.elapsed||0)+dt;
        if(this.mission){
          // Integrate the gust analytically to make scrubbing and pausing deterministic.
          const t=this.elapsed=this.mission.seconds,p=this.config.params;
          const travel=p.wind*t+(p.gust??0)*(.5*t-2/Math.PI*Math.sin(Math.PI*t/4));
          this.windOffset.set(Math.sin(p.direction*rad)*travel,-Math.cos(p.direction*rad)*travel);
          this.waterWind.value.copy(this.windOffset).multiplyScalar(.23);
          this.waterWind.value.y-=t*this.environment.currentCms/100;
        }
        const wind=window.SceneModel.windAt(this.config.params,this.elapsed);
        this.flowAt(this.mission?0:dt,wind);
        if(now-(this.lastReadout||0)>150){this.onWind?.(wind);this.lastReadout=now}
        const pos=this.rain.geometry.attributes.position;
        if(this.rain.visible){
          this.rain.position.y=0;
          const wrap=n=>((n+210)%420+420)%420-210;
          for(let i=0;i<this.rain.geometry.drawRange.count;i++){
            pos.setXYZ(i,wrap(this.rainOrigin[i*3]+this.windOffset.x),
              (this.rainOrigin[i*3+1]+160-this.elapsed*30%160)%160,
              wrap(this.rainOrigin[i*3+2]+this.windOffset.y));
          }
          pos.needsUpdate=true;
        }
        this.dirty=true;
      }
      this.lastTime=now;
      if(!this.dirty)return;
      if(this.mission?.mode==='quad')this.mission.renderQuad();
      else{
        if(this.mission?.paths.visible){
          const ring=this.mission.ring;
          ring.quaternion.copy(this.camera.quaternion);
          ring.scale.setScalar(this.camera.position.distanceTo(ring.position)*.010);
        }
        this.renderer.render(this.world,this.camera);
      }
      this.positionLabels();this.dirty=false;
    }
  }
  window.SceneView=SceneView;
})();
