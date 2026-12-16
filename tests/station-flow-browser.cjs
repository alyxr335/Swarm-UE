// This test moves only virtual actors in an isolated, freshly started demo.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright'),C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Requires --idle-demo');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const initial=await read();
  assert.ok(initial.running&&!initial.manualControl&&initial.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
  const b=await chromium.launch({channel:'chrome',headless:true});
  const p=await b.newPage({viewport:{width:1366,height:530}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(4800);
  const click=s=>p.click(s),at=(x,y)=>p.mouse.click(x,y);
  const shot=async name=>{if(process.argv.includes('--screenshots'))await p.screenshot({path:path.join(__dirname,'../docs/station-'+name+'.png')});};
  const wait=async(fn,timeout=7000)=>{
    const start=Date.now();
    do{
      const s=await read();assert.equal(s.sessionId,initial.sessionId);
      if(fn(s,s.missions.at(-1)))return s;
      await p.waitForTimeout(140);
    }while(Date.now()-start<timeout);
    throw Error('Timed out '+fn);
  };
  try{
    await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
    await click('#record');await click('[data-page=plan]');await click('#fit');
    await click('[data-tool=box]');await p.mouse.move(555,255);await p.mouse.down();await p.mouse.move(636,364);await p.mouse.up();
    const selected=()=>p.locator('.card.member').evaluateAll(els=>els.map(e=>e.id));
    assert.deepEqual(await selected(),['v1','v2']);
    await click('#picker');await click('#saveSet');await click('#wheel .centre');
    await p.getByText('按机号',{exact:true}).click();await p.getByText('U03',{exact:true}).last().click();
    assert.deepEqual(await selected(),['v1','v2','v3']);
    await click('#wheel .centre');await p.getByText('收藏组',{exact:true}).click();await click('#wheel button:not(.centre)');
    await click('#pickDialog [data-close]');assert.deepEqual(await selected(),['v1','v2']);
    const levels=new Set();
    for(let i=0;i<7;i++){await click('#minus');levels.add(await p.innerText('#level'));}
    assert.ok(levels.has('任务群')&&levels.has('分队'));
    assert.deepEqual(await selected(),['v1','v2']);await click('#fit');
    assert.equal(await p.innerText('#level'),'单机');
    await click('[data-tool=pick]');await at(601,344);
    assert.deepEqual(await selected(),['v1']);
    await click('#addRoute');await at(649,345);await at(719,342);await at(758,292);
    await p.mouse.move(719,342);await p.mouse.down();await p.mouse.move(719,328);await p.mouse.up();
    await p.getByText('撤销',{exact:true}).click();await p.getByText('重做',{exact:true}).click();
    await click('[data-tool=pick]');await at(608,287);assert.deepEqual(await selected(),['v2']);
    await click('#addRoute');await at(647,258);await at(680,194);await at(739,160);
    await shot('plan');
    await p.selectOption('#density','group');await shot('clusters');await p.selectOption('#density','auto');
    await click('#switchPage');await p.selectOption('#addType','wait');
    await click('#flowN1 .out');await click('#flowN3 .in');
    await click('#v1 .pick');await p.selectOption('#addType','returnHome');
    await click('#layout');
    assert.equal(await p.locator('#edges path').count(),3);
    await click('#flowN4 .out');await click('#flowN1 .in');
    assert.match(await p.innerText('#note'),/闭环/);await click('#flowN4 button:first-child');
    await click('#publish');await p.waitForSelector('#dispatch:enabled');
    const saved=(await read()).missions.at(-1);
    assert.equal(saved.status,'draft');assert.equal(saved.nodes.length,4);
    assert.deepEqual(saved.nodes[0].vehicleIds,['1']);assert.deepEqual(saved.nodes[1].vehicleIds,['2']);
    assert.notEqual(saved.nodes[0].planId,saved.nodes[1].planId);
    assert.deepEqual(saved.nodes[2].dependsOn.sort(),['N1','N2']);
    await click('#dispatch');await p.selectOption('#upper','quad');await click('#acceptFlow');
    await wait((s,m)=>s.nativeLayout==='quad'&&s.channels[0]==='1'&&s.channels[1]==='2'&&m.status==='running'&&m.nodes.slice(0,2).every(n=>n.status==='running'));
    const moved=await wait(s=>s.vehicles[0].xM>initial.vehicles[0].xM+4&&s.vehicles[1].yM>initial.vehicles[1].yM+4);
    assert.equal(moved.vehicles[2].xM,initial.vehicles[2].xM);
    console.log('Parallel UE motion, quad, FPS',moved.smoothedFPS);
    const frames=await wait(s=>s.nativeChannels.length===4&&s.nativeChannels.every((c,i)=>
      c.hasFrame&&!c.frozen&&c.vehicleId===s.channels[i]&&c.frameSeq>moved.nativeChannels[i].frameSeq));
    console.log('UE native frame sequences',moved.nativeChannels.map(c=>c.frameSeq),frames.nativeChannels.map(c=>c.frameSeq));
    await shot('graph');await click('#toggleRun');
    const paused=await wait((s,m)=>m.status==='paused');await p.waitForTimeout(800);
    const still=await read();
    for(const i of [0,1])assert.equal(paused.vehicles[i].xM,still.vehicles[i].xM);
    await click('#v2 .look');await wait(s=>s.nativeFocusVehicleId==='2');
    await click('#toggleRun');await wait((s,m)=>m.status==='running');
    await click('#switchPage');await shot('execution');await click('[data-page=live]');
    assert.ok(await p.isDisabled('[data-op=inspect]'));
    await click('#record');await click('#details [data-close]');
    const record=await p.evaluate(()=>JSON.parse(localStorage.getItem('swarm.station.history.v1')).at(-1));
    assert.ok(record.events.some(e=>e.kind==='publish'&&e.nodes.length===4));
    assert.ok(record.events.some(e=>e.kind==='mission'&&e.status==='paused'));
    await p.reload();await p.waitForSelector('#missionStatus:visible');await click('#missionStatus');
    await p.waitForSelector('#toggleRun:visible');
    const joined=await wait((s,m)=>m.nodes[2].status==='running',46000);
    assert.deepEqual(joined.missions.at(-1).nodes.map(n=>n.status),['completed','completed','running','pending']);
    await wait((s,m)=>m.nodes[3].status==='running',7000);
    const finished=await wait((s,m)=>m.status==='completed',65000);
    assert.ok(finished.missions.at(-1).nodes.every(n=>n.status==='completed'));
    await click('#dispatch');await p.selectOption('#upper','2');await click('#acceptFlow');
    await wait((s,m)=>m.status==='running'&&s.selectedVehicleId==='2'&&s.viewMode==='follow');
    await click('#stopFlow');await click('#acceptFlow');
    await wait((s,m)=>m.status==='stopped'&&m.nodes[2].status==='blocked');
    assert.deepEqual(errors,[]);
    console.log('PASS: map pick/box/wheel, density, edit, join, publish, quad, pause/resume, reload, completion, follow and stop');
  }catch(e){
    console.error(errors,await p.textContent('#note'),await p.textContent('#report'));throw e;
  }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
