// Run with Node, Chrome and Playwright. Add --ue for an active standalone demo.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const server=require('../tools/study-server.cjs');
const path=require('node:path');
const {once}=require('node:events');
const {pathToFileURL}=require('node:url');
const {defaults,trial}=require('../Web/study-model.js');
const origin='http://127.0.0.1:8776';
const shots=process.argv.includes('--screenshots');
async function handoff(page){
  const sample=require('../docs/scenario.json');
  const preset={...defaults,rounds:2};
  const upload=async docs=>page.setInputFiles('#file',docs.map((obj,i)=>({
    name:i?'scenario.json':'study-preset.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))
  })));
  await upload([preset,sample]);
  await page.waitForSelector('#unlink:visible');
  assert.equal(await page.locator('[name=density]').isDisabled(),true);
  assert.ok((await page.innerText('#sceneName')).includes(sample.sceneId));
  await upload([preset,{...sample,task:1}]);
  await page.waitForFunction(()=>document.getElementById('message').textContent.includes('不符'));
  assert.ok((await page.innerText('#sceneName')).includes(sample.sceneId));
  const download=page.waitForEvent('download');
  await page.click('#bundle');const downloaded=await (await download).path();
  await page.click('#unlink');
  assert.ok(await page.locator('[name=density]').isEnabled());
  await page.setInputFiles('#file',downloaded);
  await page.waitForSelector('#unlink:visible');
  await page.fill('#participant','P01');
  for(let n=0;n<2;n++){
    if(n)await page.click('#records article:first-child .row button:last-child');
    await page.click('#start');
    for(let i=0;i<preset.rounds;i++){
      await page.keyboard.press(String(trial(preset,i).target));await page.keyboard.press('Enter');
    }
    await page.click('#result button');
    await page.waitForSelector('#history:visible');
  }
  await page.waitForSelector('#comparison table');
  const records=await page.evaluate(()=>JSON.parse(localStorage.getItem('swarm-lab.v1.records')).slice(-2));
  assert.deepEqual(records.map(r=>r.config.layout),['B','A']);
  for(const r of records){
    assert.deepEqual(r.scenario,sample);
    assert.equal(r.participant,'P01');
    assert.ok(r.answers.every(a=>a.result==='correct'));
  }
  await page.reload();
  await page.click('[data-tab=history]');
  await page.waitForSelector('#comparison table');
  await page.click('#records article:first-child summary');
  await page.click('#records article:first-child details button');
  assert.match(await page.innerText('#headline'),/外部平面图/);
  await page.click('#start');
  assert.doesNotMatch(await page.innerText('#headline'),/外部平面图/);
}
(async()=>{
  server.listen(8776,'127.0.0.1');
  await once(server,'listening');
  let browser;
  try{
    assert.equal((await fetch(origin+'/api/command',{method:'POST'})).status,405);
    for(const resource of ['/api/command','/api/frame?camera=1','/README.md','/.git/config']){
      assert.equal((await fetch(origin+resource)).status,404);
    }
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1366,height:820}});
    page.setDefaultTimeout(5500);
    const errors=[];
    page.context().on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.click(s),text=s=>page.locator(s).innerText();
    async function shot(name){
      if(shots){await page.waitForTimeout(200);await page.screenshot({path:path.join(__dirname,'../docs/study-'+name+'.png')});}
    }
    await page.goto(pathToFileURL(path.resolve(__dirname,'../Web/study.html')).href);
    await page.waitForSelector('.unit');assert.equal(await page.locator('.unit').count(),6);
    await page.goto(origin+'/study.html');
    await shot('preview');
    await page.selectOption('[name=count]','7');
    await page.fill('[name=rounds]','2');
    await click('#save');
    await page.selectOption('[name=count]','5');await click('#restore');
    assert.equal(await page.locator('.unit').count(),7);
    const file=page.waitForEvent('download');await click('#download');
    const preset=await (await file).path();
    await page.selectOption('[name=count]','5');
    await page.setInputFiles('#file',preset);
    await page.waitForSelector('.unit:nth-child(7)');
    for(const [width,height] of [[1280,800],[1920,1200],[1024,768],[390,844],[1366,820]]){
      await page.setViewportSize({width,height});
      const size=await page.evaluate(()=>[document.body.scrollWidth,...Array.from(document.querySelectorAll('.stat'),el=>el.scrollWidth-el.clientWidth)]);
      assert.equal(size[0],width,'page width '+width);
      assert.ok(Math.max(...size.slice(1))<=1,'card overflow at '+width);
    }
    const pop=page.waitForEvent('popup');await click('#split');const upper=await pop;
    await upper.waitForSelector('canvas');
    await click('#start');
    assert.equal(await page.locator('aside').isVisible(),false);
    const c={...defaults,count:7,rounds:2};
    await page.keyboard.press(String(trial(c,0).target));await page.keyboard.press('Enter');
    assert.match(await text('#step'),/02/);
    await click('#pause');
    const before=await text('#time');await page.waitForTimeout(200);assert.equal(before,await text('#time'));
    assert.equal(await upper.locator('#veil').isVisible(),true);
    await click('#pause');
    await click('.unit[data-id="'+trial(c,1).target+'"]');await click('#submit');
    await page.waitForSelector('#result[open]');
    await page.selectOption('#effort','4');await click('#result button');
    await page.waitForSelector('#records article');
    const data=await page.evaluate(()=>JSON.parse(localStorage.getItem('swarm-lab.v1.records')));
    assert.deepEqual(data[0].answers.map(a=>a.result),['correct','correct']);
    assert.equal(data[0].effort,4);
    await click('#split');await page.waitForSelector('#scene');
    for(const sel of ['#csv','#json']){
      const download=page.waitForEvent('download');await click(sel);assert.ok(await (await download).path());
    }
    assert.equal(data[0].events[0].display.mode,'split');
    await click('#records summary');await click('#records details button');
    assert.match(await text('#hint'),/U0/);
    assert.equal(await page.locator('.unit[aria-pressed=true]').count(),1);
    await click('#start');await click('#records .row button:last-child');
    assert.equal(await page.locator('.stat.key').count(),0);
    await click('#start');await click('#stop');await click('#end [value=end]');await click('#result button');
    await click('[data-tab=settings]');
    await page.selectOption('[name=count]','6');await page.fill('[name=rounds]','6');
    for(const layout of ['A','B']){
      await click('[name=layout][value='+layout+'] + span');
      await click('#start');await click('.unit[data-id="1"]');await shot('layout-'+layout);
      await click('#stop');await click('#end [value=end]');await click('#result button');
      await click('[data-tab=settings]');
    }
    await click('[name=task][value="1"] + span');
    await page.selectOption('[name=light]','1');
    await page.selectOption('[name=count]','7');await shot('mapping');
    await page.selectOption('[name=count]','6');
    await click('[data-tab=live]');
    if(process.argv.includes('--ue')){
      await page.setViewportSize({width:1440,height:900});
      await click('#connect');await page.waitForSelector('#frame:visible');
      assert.match(await text('#prompt'),/6 \/ 96/);
      const active=await page.getAttribute('.unit[aria-pressed=true]','data-id');
      assert.ok((await text('#headline')).endsWith(active));await shot('ue');
      await page.route('**/api/state',r=>r.abort());
      await page.waitForSelector('#veil:visible');await page.waitForSelector('.unit',{state:'detached'});
      assert.equal(await page.locator('#frame').isVisible(),false);
      await click('#connect');await page.unroute('**/api/state');
    }
    await click('[data-tab=settings]');await handoff(page);
    await click('[data-tab=settings]');await click('#role');await click('#start');
    assert.equal(await page.locator('aside').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS: file, local server, paired import, invalid pair, bundle round-trip, A/B comparison, replay, sizes, split, pause, scoring, exports, layout, abort, participant, UE='+process.argv.includes('--ue'));
  }finally{
    if(browser)await browser.close();
    server.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
