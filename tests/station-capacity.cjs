// Explicitly target an idle, local demo. All mutations go through the visible station UI.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Use --idle-demo with a dedicated local simulation.');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const initial=await read();
  assert.ok(initial.running&&!initial.manualControl&&initial.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
  const b=await chromium.launch({channel:'chrome',headless:true});
  const errors=[];
  async function run(variant){
    const B=variant==='B';
    const p=await b.newPage({viewport:{width:1366,height:530}});
    p.on('pageerror',err=>errors.push(err.message));p.setDefaultTimeout(6000);
    const click=s=>p.click(s),snap=async name=>{
      if(process.argv.includes('--screenshots'))await p.screenshot({path:'docs/capacity-'+variant+'-'+name+'.png'});
    };
    const tally=()=>p.evaluate(()=>window.auditCounts);
    const wait=async(fn,limit=6500)=>{
      const start=Date.now();
      do{
        const s=await read();assert.equal(s.sessionId,initial.sessionId);
        if(fn(s,s.missions.find(m=>m.missionId===missionId)))return s;
        await p.waitForTimeout(120);
      }while(Date.now()-start<limit);
      throw Error('Delayed '+fn);
    };
    let missionId;
    try{
      await p.goto(C.origin+'/station'+(B?'':'-a')+'.html');
      await p.waitForSelector('#v1');
      await click('#v1 .look');await p.waitForSelector('#v1 .look:enabled');await click('#fit');
      await p.evaluate(()=>{
        window.auditCounts={clicks:0,choices:0,pages:0};
        document.addEventListener('click',e=>{
          window.auditCounts.clicks++;
          if(e.target.closest('[data-page],#switchPage,#missionStatus'))window.auditCounts.pages++;
        },true);
        document.addEventListener('change',e=>{if(e.target.matches('select'))window.auditCounts.choices++;},true);
      });
      await click('[data-page=plan]');
      // Use the same physical test routes even if the footer height differs.
      const box=await p.locator('#terrain').boundingBox(),fleet=initial.vehicles.slice(0,6);
      const xs=fleet.map(v=>v.xM),ys=fleet.map(v=>v.yM);
      const cx=(Math.min(...xs)+Math.max(...xs))/2+20,cy=(Math.min(...ys)+Math.max(...ys))/2+12;
      const k=(Math.round(box.height)-80)/(Math.max(...ys)-Math.min(...ys)+110);
      const at=(i,x=0,y=0)=>p.mouse.click(box.x+box.width/2+(fleet[i].xM+x-cx)*k,box.y+box.height/2+(cy-fleet[i].yM-y)*k);
      await at(0);await click('#addRoute');await at(0,65,0);await at(0,112,24);
      if(!B)await click('[data-tool=pick]');
      await at(1);if(!B)await click('#addRoute');
      await at(1,47,36);await at(1,100,98);
      await snap('lines');
      await click('#switchPage');
      if(B)await p.selectOption('#template','join');
      else{
        await p.selectOption('#addType','wait');await click('[data-before=N1]');
        await click('#v1 .pick');await p.selectOption('#addType','returnHome');
        await click('#publish');
      }
      await click('#dispatch');await p.waitForSelector('#reviewFlow[open]');
      if(!B)await p.selectOption('#upper','quad');
      await snap('review');
      const saved=(await read()).missions.find(m=>m.status==='draft'&&m.nodes.length===4);
      assert.ok(saved);missionId=saved.missionId;
      assert.deepEqual(saved.nodes.map(n=>n.vehicleIds),[['1'],['2'],[],['1','2']]);
      assert.deepEqual(saved.nodes[2].dependsOn.sort(),['N1','N2']);
      const geometry=saved.nodes.slice(0,2).map(n=>n.planId);
      await click('#acceptFlow');const setup=await tally();
      const moved=await wait((s,m)=>m?.status==='running'&&s.nativeLayout==='quad'&&s.vehicles[0].xM>fleet[0].xM+5&&s.vehicles[1].yM>fleet[1].yM+5);
      assert.equal(moved.vehicles[2].xM,fleet[2].xM);
      assert.ok(moved.plans.filter(pl=>geometry.includes(pl.planId)).every(pl=>pl.points.length===2));
      await wait(s=>s.nativeChannels.every((c,i)=>c.hasFrame&&c.frameSeq>moved.nativeChannels[i].frameSeq));
      await click('#toggleRun');await wait((s,m)=>m.status==='paused');
      await click('#v2 .look');await wait(s=>s.nativeFocusVehicleId==='2');
      await click('[data-page=live]');await snap('pause');
      if(!B)await click('#missionStatus');
      await click('#toggleRun');await wait((s,m)=>m.status==='running');
      if(!B)await click('[data-page=live]');
      await snap('live');
      const counts=await tally();
      const joined=await wait((s,m)=>m.nodes[2].status==='running',30000);
      assert.deepEqual(joined.missions.find(m=>m.missionId===missionId).nodes.map(n=>n.status),['completed','completed','running','pending']);
      await wait((s,m)=>m.nodes[3].status==='running',7000);
      const end=await wait((s,m)=>m.status==='completed',40000);
      for(const [i,v] of end.vehicles.slice(0,2).entries())assert.ok(Math.hypot(v.xM-fleet[i].xM,v.yM-fleet[i].yM)<1);
      await p.waitForTimeout(450);await snap('done');
      const result={variant,setup,counts,fps:moved.smoothedFPS,paths:geometry.map(id=>moved.plans.find(pl=>pl.planId===id).points)};
      console.log(JSON.stringify(result));return result;
    }catch(e){await snap('failure');console.error(await p.textContent('#note'),errors);throw e;}
    finally{await p.close();}
  }
  try{
    const a=await run('A'),bResult=await run('B');
    for(let i=0;i<2;i++)for(let j=0;j<2;j++){
      const x=a.paths[i][j],y=bResult.paths[i][j];
      assert.ok(Math.hypot(x.mapX-y.mapX,x.mapY-y.mapY)<.28&&x.aglM===y.aglM);
    }
    assert.deepEqual(errors,[]);
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
