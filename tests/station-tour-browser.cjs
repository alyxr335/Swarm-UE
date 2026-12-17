// Lab B screenshot scenario. Run only against a dedicated idle UE local demo.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Requires --idle-demo');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const initial=await read();
  assert.ok(initial.running&&!initial.manualControl&&initial.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
  const b=await chromium.launch({channel:'chrome'}),errors=[];
  const p=await b.newPage({viewport:{width:1200,height:683}});
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5500);
  const click=q=>p.click(q),txt=q=>p.innerText(q);
  const action=async name=>{await click('[data-op='+name+']');await click('#execute');await p.waitForSelector('#v2 .look:enabled');};
  const page=name=>click('[data-page='+name+']');
  const shot=async name=>{
    if(process.argv.includes('--screenshots')){
      await p.mouse.move(5,5);await p.waitForTimeout(160);await p.screenshot({path:'docs/07-'+name+'.png'});
    }
  };
  const selected=()=>p.locator('.card.member').evaluateAll(els=>els.map(el=>el.id));
  const wait=async(fn,limit=7500)=>{
    const end=Date.now()+limit;
    do{
      const s=await read();assert.equal(s.sessionId,initial.sessionId);
      if(fn(s))return s;
      await p.waitForTimeout(140);
    }while(Date.now()<end);
    throw Error('Timed out '+fn+' '+await txt('#note'));
  };
  try{
    await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
    await click('#v2 .look');await click('[data-view=gimbal]');await click('#only');
    await page('plan');await click('#addRoute');await p.mouse.click(740,232);await p.mouse.click(810,205);
    await page('graph');
    for(let i=0;i<4;i++)await p.selectOption('#addType','wait');
    await page('live');await click('#record');
    assert.match(await txt('#stageLabel'),/草稿.*5/);assert.match(await txt('#only'),/U02/);
    assert.deepEqual(await selected(),['v2']);
    assert.ok(await p.isDisabled('[data-op=pause]')&&await p.isDisabled('#receipts'));
    assert.match(await txt('#actionHint'),/暂无巡检.*回执/);
    await shot('focus');await click('#setup');
    assert.ok(await p.isDisabled('#apply'));assert.match(await txt('#setupNote'),/结束记录/);
    await click('#settings [data-close]');await p.keyboard.press('q');await click('#wheel [data-index="0"]');
    assert.match(await txt('#wheelHelp'),/一种机型/);await p.keyboard.press('Escape');
    await click('#record');await click('#details [data-close]');
    await click('#setup');await p.selectOption('#typeSource','demo');await click('#apply');
    await p.waitForSelector('#v2 .look:enabled');await click('#record');
    await click('[data-view=quad]');await click('[data-channel="2"]');await click('[data-mark=review]');
    await click('[data-channel="3"]');await click('[data-mark=ok]');
    assert.match(await txt('#checked'),/2\/6.*复查 1/);
    await click('#picker');await click('#wheelClear');await click('#wheel [data-index="0"]');
    assert.equal(await p.locator('#wheel [data-index]').count(),3);
    await click('#wheel [data-index="1"]');await click('#wheelAll');await click('#wheelBack');
    await click('#wheel [data-index="2"]');await click('#wheel [data-index="0"]');await click('#wheelDone');
    assert.deepEqual(await selected(),['v2','v3','v5']);
    await action('inspect');await wait(s=>[1,2,4].every(i=>s.vehicles[i].taskStatus==='executing'));
    await p.waitForSelector('#v2 .cardtop span:text-is("巡检")');
    await click('#v2 .look');await click('#only');await action('pause');
    const frozen=await wait(s=>s.vehicles[1].taskStatus==='paused');
    await p.waitForTimeout(450);
    const check=await read();assert.equal(check.vehicles[1].xM,frozen.vehicles[1].xM);
    assert.ok(check.vehicles[2].progressPct>frozen.vehicles[2].progressPct);
    await action('resume');await click('#receipts');assert.match(await txt('#content'),/U02/);
    await click('#details [data-close]');await page('plan');
    await click('#drafts');await click('#newDraft');
    assert.match(await txt('#planTitle'),/未建任务/);await shot('empty');
    await click('#drafts');await click('#savedDrafts button');assert.match(await txt('#planCount'),/5 节点/);
    await click('#drafts');await click('#newDraft');
    await wait(s=>[1,2,4].every(i=>s.vehicles[i].flightState==='hover'),34000);
    await p.setViewportSize({width:1366,height:530});await click('#fit');
    await p.selectOption('#density','vehicle');
    const s=await read(),fleet=s.vehicles.slice(0,6),box=await p.locator('#terrain').boundingBox();
    const xs=fleet.map(v=>v.xM),ys=fleet.map(v=>v.yM);
    const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
    const k=Math.min((box.width-80)/(dx+128),(box.height-80)/(dy+110));
    const at=(i,x=0,y=0)=>p.mouse.click(box.x+box.width/2+(fleet[i].xM+x-Math.min(...xs)-dx/2-20)*k,
      box.y+box.height/2+(Math.min(...ys)+dy/2+12-fleet[i].yM-y)*k);
    await click('[data-tool=pick]');await at(0);await click('#addRoute');await at(0,57,0);await at(0,90,15);
    await at(1);await at(1,53,39);await at(1,100,78);
    await click('#switchPage');assert.ok(await p.isEnabled('#joinReturn'));
    await shot('join');await click('#joinReturn');await click('#layout');assert.equal(await p.locator('.node').count(),4);
    await click('#dispatch');await p.waitForSelector('#reviewFlow[open]');
    const draft=(await read()).missions.at(-1);
    assert.deepEqual(draft.nodes.map(n=>n.vehicleIds),[['1'],['2'],[],['1','2']]);
    await click('#acceptFlow');await p.waitForSelector('#toggleRun:visible');
    const mission=s=>s.missions.find(m=>m.missionId===draft.missionId);
    await wait(s=>mission(s).status==='running'&&s.vehicles[0].xM>fleet[0].xM+4);
    await p.waitForSelector('#v2 .cardtop span:text-is("航线")');
    await shot('running');
    await click('#toggleRun');await wait(s=>mission(s).status==='paused');await page('live');
    await click('#v2 .look');await wait(s=>s.nativeFocusVehicleId==='2');await shot('paused');
    await page('graph');await click('#alarms');await click('#localAlarms');
    assert.equal(await p.locator('#alarmRows article').count(),0);
    await click('#allAlarms');await p.waitForSelector('#alarmRows article');
    const row=p.locator('#alarmRows article').filter({hasText:'U47'});
    assert.equal(await row.count(),1);await row.locator('button').click();
    assert.match(await txt('#exitLocator'),/U47.*最后位置/);
    assert.equal((await read()).nativeFocusVehicleId,'2');assert.deepEqual(await selected(),['v1','v2']);
    await click('#exitLocator');assert.ok(await p.isVisible('#board'));
    await page('live');assert.match(await txt('#toggleRun'),/继续整图/);await click('#toggleRun');
    const end=await wait(s=>mission(s).status==='completed',65000);
    assert.ok(mission(end).nodes.every(n=>n.status==='completed'));
    await click('#record');await p.waitForSelector('#details[open]');
    const rec=await p.evaluate(()=>JSON.parse(localStorage.getItem('swarm.station.history.b1')).at(-1));
    assert.equal(rec.marks['2'],'review');assert.equal(rec.marks['3'],'ok');
    assert.ok(rec.events.some(e=>e.kind==='alertLocate'));assert.deepEqual(errors,[]);
    console.log('PASS 5-node draft, restore, type switch, marks, single pause, receipt, join, alert, camera, graph resume and 4/4 completion');
  }catch(err){console.error(errors,await txt('#stageLabel'),await p.textContent('#note'),await p.textContent('#report'));throw err;}
  finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
