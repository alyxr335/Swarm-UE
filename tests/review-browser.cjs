// From the standalone package root, run on a fresh demo using Node with Playwright and Chrome.
const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
const page=await browser.newPage({viewport:{width:1280,height:800}});
page.setDefaultTimeout(4500);
const errors=[];page.on('pageerror',err=>{errors.push(err.message);console.log(err.stack)});
const url='http://127.0.0.1:8765/';
const save=async name=>{await page.waitForTimeout(480);await page.screenshot({path:'logs/after-'+name+'.png'});};
const click=async s=>page.click(s),read=async s=>page.locator(s).innerText(),tab=async id=>click('[data-panel='+id+']');
await page.goto(url);await page.waitForSelector('#markers > g');await page.waitForTimeout(800);
const state=()=>page.evaluate(()=>window.SwarmUELive.getState());
const expectScope=async n=>page.waitForFunction(n=>window.SwarmUELive.getState().selectedVehicleIds.length===n,n);
const original=await state();
assert.equal(original.selectedVehicleIds.length,96,'Use a fresh demo session');
assert.equal(original.selectedVehicleId,'19','Use a fresh demo session');console.log('connected',original.connected,original.registeredCount);
assert.equal(original.registeredCount,96);
const pick=async n=>click('.fleet-unit:nth-child('+n+')');
try{
await click('#boxMode');await page.mouse.move(296,220);await page.mouse.down();await page.mouse.move(436,350,{steps:10});await page.mouse.up();await expectScope(24);await click('#backView');await expectScope(96);console.log('box ok');
await pick(1);await expectScope(24);await pick(4);await expectScope(6);await save('squad');
await click('#backView');await expectScope(24);await click('#backView');await expectScope(96);
assert.equal((await state()).selectedVehicleId,original.selectedVehicleId);
console.log('scope ok');
await tab('alerts');await page.selectOption('#alertType','battery');assert.equal(await read('#alertSummary'),'2 事件 / 2 架');
await page.selectOption('#ackState','done');assert.equal(await read('#alertSummary'),'0 事件 / 0 架');
await page.selectOption('#ackState','');await page.selectOption('#alertType','');await save('alerts');
await tab('review');await page.selectOption('#nodeFilter','warn');assert.equal(await page.locator('#nodeGrid button').count(),4);
await page.fill('#nodeQuery','47');assert.equal(await page.locator('#nodeGrid button').count(),1);
await page.fill('#nodeQuery','');await page.selectOption('#nodeFilter','all');await page.locator('#pastTime').press('Home');assert.match(await read('#pastTitle'),/历史/);await save('matrix');await click('#goLive');
console.log('alerts/records ok');
await click('#openMissionGraph');await click('#mcLoadExample');await save('graph');assert.equal(await page.locator('#mcGraph path').count(),3);
await click('[data-step=N3]');assert.equal(await read('#mcNodeId'),'N3');
await click('#mcSnapshot');await click('#mcAddNode');assert.match(await read('#mcDiff'),/N5/);await click('#mcRestore');assert.equal(await read('#mcNodeCount'),'4 节点');await click('#mcRevert');assert.equal(await read('#mcNodeCount'),'5 节点');
await page.keyboard.press('Escape');console.log('task ok');
await tab('planning');await click('[data-draw=area]');
for(const [x,y]of [[308,280],[518,304],[482,456],[291,462]])await page.mouse.click(x,y);
assert.equal((await state()).plan.polygon,4);
const vertex=page.locator('.edit-point').first(),start=await vertex.getAttribute('cx');
await page.mouse.move(308,280);await page.mouse.down();await page.mouse.move(250,230,{steps:8});await page.mouse.up();assert.notEqual(await vertex.getAttribute('cx'),start);await save('edit');
await click('#undoPlan');assert.equal(await vertex.getAttribute('cx'),start);assert.equal((await state()).plan.polygon,4);
await click('.point-edit summary');await page.fill('#pointX','-12');await click('#adjustPoint');assert.equal(await vertex.getAttribute('cx'),start);await page.fill('#pointX','433');await click('#adjustPoint');assert.equal(await vertex.getAttribute('cx'),'433');await click('#undoPlan');assert.equal(await vertex.getAttribute('cx'),start);
console.log('draft move undo ok');
await page.route('**/api/state',r=>r.abort());await page.waitForTimeout(3850);assert.equal((await state()).connected,false);await save('offline');
await page.unroute('**/api/state');await page.waitForFunction(()=>window.SwarmUELive.getState().connected);assert.equal((await state()).plan.polygon,4);console.log('recover ok');
await page.reload();await page.waitForSelector('.fleet-unit');await page.locator('.resize-grip').press('ArrowLeft');await page.reload();await page.waitForSelector('.fleet-unit');assert.equal((await page.locator('.inspector').boundingBox()).width,414);
await page.locator('.resize-grip').press('Home');console.log('resize ok');
for(const [width,height] of [[1024,640],[1440,900],[390,844]]){await page.setViewportSize({width,height});await save('w'+width);console.log(width,await page.evaluate(()=>[document.documentElement.scrollWidth,document.querySelector('.inspector').scrollWidth]))}
}finally{
 const current=await state();
 if(current.selectedVehicleId!==original.selectedVehicleId||current.selectedVehicleIds.length!==original.selectedVehicleIds.length){
 await page.request.post(url+'api/command',{data:{requestId:'review-restore-'+Date.now(),kind:'selection',sessionId:original.sessionId,vehicleId:original.selectedVehicleId,vehicleIds:original.selectedVehicleIds}});
 }
}
console.log('errors',errors);assert.equal(errors.length,0);
await page.goto(url+'?screen=upper');
await page.waitForFunction(()=>window.SwarmUELive?.getState().frames.some(f=>f.frameSeq>0),null,{timeout:12000});
const snap=async()=>page.evaluate(()=>window.SwarmUELive.getState().frames.map(f=>[f.camera,f.frameSeq,f.kind]));
const one=await snap();await page.waitForTimeout(2200);const two=await snap();console.log(one,two);
await save('upper');assert.notDeepEqual(one,two);assert.equal(errors.length,0);}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
