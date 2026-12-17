const assert=require('node:assert/strict'),{chromium}=require('playwright'),C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Requires --idle-demo');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const s=await read();
  assert.ok(s.running&&!s.manualControl&&s.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const p=await browser.newPage({viewport:{width:1366,height:530}}),errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5500);
  const click=x=>p.click(x),shot=async name=>{if(process.argv.includes('--screenshots'))await p.screenshot({path:'docs/capacity-'+name+'.png'});};
  try{
    await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
    for(const count of [10,15,20]){
      await click('#setup');await p.selectOption('#size',String(count));await click('#apply');
      await p.waitForSelector('#v1 .look:enabled');assert.equal(await p.locator('#pages button').count(),count/5);
      assert.equal(await p.locator('.card:visible').count(),5);
    }
    await click('[data-page=plan]');await click('#justFocus');await click('#addRoute');
    await p.mouse.click(691,211);await p.mouse.click(705,188);await click('#switchPage');
    await p.selectOption('#template','clone');assert.equal(await p.locator('.node').count(),20);
    await p.selectOption('#template','join');assert.equal(await p.locator('.node').count(),22);
    await click('#dispatch');await p.waitForSelector('#acceptFlow:enabled');
    assert.match(await p.innerText('#reviewText'),/20 架共同返航/);
    await shot('planning');
    const draft=(await read()).missions.find(m=>m.nodes.length===22&&m.status==='draft');
    assert.deepEqual(draft.nodes.slice(0,20).flatMap(n=>n.vehicleIds),s.vehicles.slice(0,20).map(v=>v.id));
    assert.equal(new Set(draft.nodes.slice(0,20).map(n=>n.planId)).size,20);
    assert.equal(draft.nodes.at(-1).vehicleIds.length,20);
    await click('#acceptFlow');await p.waitForSelector('#toggleRun:visible');
    await click('[data-page=live]');await p.waitForTimeout(850);
    const live=await read();
    assert.equal(live.sessionId,s.sessionId);
    const moving=live.vehicles.slice(0,20).filter((v,i)=>v.taskStatus==='executing'&&Math.hypot(v.xM-s.vehicles[i].xM,v.yM-s.vehicles[i].yM)>1);
    assert.equal(moving.length,20);assert.equal(live.vehicles[20].xM,s.vehicles[20].xM);
    await click('#toggleRun');await p.waitForFunction(()=>document.querySelector('#toggleRun').textContent.includes('继续'));
    await click('#watch');await p.waitForTimeout(700);assert.deepEqual((await read()).channels,['5','6','7','8']);
    await p.reload();await p.waitForSelector('#toggleRun:visible');
    assert.match(await p.innerText('#watch'),/2\/5/);
    await click('#pages button:last-child');await shot('twenty');
    await click('#toggleRun');
    const started=Date.now();
    while(true){
      const current=await read();
      assert.equal(current.sessionId,s.sessionId);
      const m=current.missions.find(v=>v.missionId===draft.missionId);
      if(m.status==='completed'){
        assert.ok(m.nodes.every(n=>n.status==='completed'));
        assert.ok(current.vehicles.slice(0,20).every((v,i)=>Math.hypot(v.xM-s.vehicles[i].xM,v.yM-s.vehicles[i].yM)<1));
        break;
      }
      assert.ok(Date.now()-started<95000&&!['failed','stopped'].includes(m.status));await p.waitForTimeout(350);
    }
    assert.deepEqual(errors,[]);console.log('PASS 20 concurrent routes, 22 completed nodes, bank swap, pause, resume and return. FPS sample',live.smoothedFPS);
  }catch(e){console.log(errors,await p.textContent('#note'));await shot('scale-error');throw e;}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
