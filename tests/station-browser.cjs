// Uses only a dedicated local UE demo. This moves simulated vehicles and leaves UE execution records.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Start an isolated idle UE demo, then pass --idle-demo');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const original=await read();
  assert.ok(original.running&&!original.manualControl);
  assert.ok(original.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
  const b=await chromium.launch({channel:'chrome',headless:true});
  const errors=[];
  try{
    const p=await b.newPage({viewport:{width:1366,height:530}});
    p.on('pageerror',err=>errors.push(err.message));
    p.setDefaultTimeout(5500);
    const click=s=>p.click(s);
    const wait=async(fn,limit=6000)=>{
      const start=Date.now();
      do{
        const s=await read();assert.equal(s.sessionId,original.sessionId);
        if(fn(s))return s;
        await p.waitForTimeout(120);
      }while(Date.now()-start<limit);
      throw Error('Timed out: '+fn+' / '+await p.innerText('#report'));
    };
    const action=async name=>{await click('[data-op='+name+']');await click('#execute');};
    await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
    for(const n of [5,7,6]){
      await click('#setup');await p.selectOption('#size',String(n));await p.fill('#subject','TEST');await click('#apply');
      await wait(s=>s.selectedVehicleIds.length===n);
      assert.equal(await p.locator('.card').count(),n);
    }
    await click('#record');await click('#v3 .look');
    await wait(s=>s.viewMode==='follow'&&s.selectedVehicleId==='3');
    await click('[data-view=gimbal]');
    await wait(s=>s.viewMode==='gimbal'&&s.selectedVehicleId==='3');
    await click('[data-mark=review]');await click('[data-view=follow]');
    await wait(s=>s.viewMode==='follow');
    await click('[data-view=quad]');await wait(s=>s.nativeLayout==='quad'&&s.channels[0]==='3');
    await click('[data-channel="2"]');
    await wait(s=>s.nativeFocusVehicleId==='2'&&s.selectedVehicleId==='2');
    await click('[data-mark=ok]');
    const opened=p.waitForEvent('popup');await click('#aux');const popup=await opened;
    await popup.waitForFunction(()=>document.querySelectorAll('img').length===4&&[...document.querySelectorAll('img')].every(i=>!i.hidden&&i.naturalWidth>0));
    await popup.locator('button').nth(1).click();await wait(s=>s.selectedVehicleId==='1');
    await popup.close();await click('[data-view=overview]');
    await wait(s=>s.viewMode==='overview'&&s.selectedVehicleIds.length===6);
    const initial=await read();
    await click('[data-op=inspect]');await click('#cancel');
    assert.equal((await read()).executions.length,initial.executions.length);
    await action('inspect');
    const moved=await wait(s=>s.vehicles.slice(0,6).every((v,i)=>v.flightState==='route'&&v.xM-initial.vehicles[i].xM>5));
    assert.equal(moved.vehicles[6].xM,initial.vehicles[6].xM);
    console.log('6 moving; unselected 7 stationary. FPS',moved.smoothedFPS);
    await click('#v1 .look');await click('#only');await action('pause');
    const paused=await wait(s=>s.vehicles[0].taskStatus==='paused');
    await p.waitForTimeout(850);const followed=await read();
    assert.equal(followed.vehicles[0].xM,paused.vehicles[0].xM);
    assert.ok(followed.vehicles[1].progressPct>paused.vehicles[1].progressPct);
    if(process.argv.includes('--screenshots'))await p.screenshot({path:path.join(__dirname,'../docs/station-moving.png')});
    await action('resume');await wait(s=>s.vehicles[0].taskStatus==='executing');
    await action('hover');await wait(s=>s.vehicles[0].taskStatus==='stopped');
    await click('#all');await action('returnHome');
    const final=await wait(s=>s.groupCommands.at(-1)?.operation==='returnHome'&&s.groupCommands.at(-1)?.status==='completed'&&s.groupCommands.at(-1)?.results.length===6,22000);
    assert.ok(final.vehicles.slice(0,6).every((v,i)=>Math.hypot(v.xM-initial.vehicles[i].xM,v.yM-initial.vehicles[i].yM)<1));
    await p.waitForTimeout(550);
    await click('#receipts');assert.equal(await p.locator('#content .entry').count(),6);await click('#details [data-close]');
    await click('#record');await p.waitForSelector('#details[open]');
    const rec=await p.evaluate(()=>JSON.parse(localStorage.getItem('swarm.station.history.b1')).at(-1));
    assert.equal(rec.subject,'TEST');assert.equal(rec.stats.operations,5);assert.equal(rec.stats.cancels,1);
    assert.equal(rec.marks['2'],'ok');assert.equal(rec.marks['3'],'review');
    assert.equal(rec.latest.length,6);
    assert.ok(rec.latest.every(j=>j.receipt.status==='completed'));
    assert.ok(rec.samples.length>=3);
    for(let i=0;i<2;i++){
      const dl=p.waitForEvent('download');await p.locator('#content button').nth(i).click();
      assert.ok(await (await dl).path());
    }
    await click('#details [data-close]');
    await p.route('**/api/state',r=>r.abort());await p.waitForSelector('#health.bad');
    assert.ok(await p.isDisabled('[data-op=inspect]'));
    await p.unroute('**/api/state');await p.waitForSelector('#health.good');
    await click('[data-view=overview]');
    assert.deepEqual(errors,[]);
    console.log('PASS: UE 5/6/7, focus, four channels, live JPEG, inspect, pause, resume, hover, home, records, export, offline and recovery',rec.stats);
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
