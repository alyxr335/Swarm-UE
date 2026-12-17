// Use the live UE demo for positions. Delay camera acknowledgement locally and
// intercept all commands so the test cannot change the operator's scene.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const C=require('../Web/station-core.js');
(async()=>{
  const s=C.validate(await (await fetch(C.origin+'/api/state')).json());
  const b=await chromium.launch({channel:'chrome'});
  try{
    const p=await b.newPage({viewport:{width:1366,height:530}});
    const errors=[],commands=[];
    p.on('pageerror',err=>errors.push(err.message));
    p.setDefaultTimeout(4000);
    await p.route('**/api/command',async route=>{
      const payload=route.request().postDataJSON();
      commands.push(payload.kind);
      await new Promise(done=>setTimeout(done,300));
      await route.fulfill({json:{requestId:payload.requestId,status:'accepted'}});
    });
    await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
    await p.click('#fit');
    const box=await p.locator('#terrain').boundingBox(),fleet=s.vehicles.slice(0,6);
    const xs=fleet.map(v=>v.xM),ys=fleet.map(v=>v.yM);
    const cx=(Math.min(...xs)+Math.max(...xs))/2+20,cy=(Math.min(...ys)+Math.max(...ys))/2+12;
    const k=Math.min((box.width-80)/(Math.max(...xs)-Math.min(...xs)+128),(box.height-80)/(Math.max(...ys)-Math.min(...ys)+110));
    const x=Math.round(box.x+box.width/2+(fleet[1].xM-cx)*k),y=Math.round(box.y+box.height/2+(cy-fleet[1].yM)*k);
    const selected=()=>p.locator('.card.member').evaluateAll(els=>els.map(el=>el.id));
    const ring=p.locator('#nearbyRing');
    await p.mouse.dblclick(x,y,{delay:30});await ring.waitFor({state:'visible'});
    const ids=fleet.filter(v=>Math.hypot(v.xM-fleet[1].xM,v.yM-fleet[1].yM)*k<=105).map(v=>'v'+v.id);
    assert.deepEqual(await selected(),ids);
    assert.ok((await p.innerText('#nearbyResult')).includes('已选 '+ids.length+' 架'));
    assert.equal(await ring.evaluate(el=>el.offsetWidth),210);
    await ring.waitFor({state:'hidden'});assert.deepEqual(await selected(),ids);
    await p.click('[data-tool=pick]');
    await p.mouse.dblclick(x,y,{delay:25});await ring.waitFor({state:'visible'});
    await p.click('#plus');assert.ok(await ring.isHidden());
    await p.click('#fit');await p.mouse.click(x,y);
    assert.deepEqual(await selected(),['v2']);assert.ok(await ring.isHidden());
    assert.ok(commands.length&&commands.every(c=>['selection','view','nativeLayout'].includes(c)));
    assert.deepEqual(errors,[]);console.log('PASS: delayed focus, radius, selected IDs, expiry, zoom and single selection',ids);
  }finally{await b.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
