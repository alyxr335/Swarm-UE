// Dedicated UE_LOCAL_SIMULATION only. Use a fresh browser context for each cohort.
const assert=require('node:assert/strict'),{chromium}=require('playwright'),C=require('../Web/station-core.js');
if(!process.argv.includes('--idle-demo'))throw Error('Use a dedicated idle local demo with --idle-demo');
const read=async()=>C.validate(await (await fetch(C.origin+'/api/state')).json());
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    for(const count of [5,6,7]){
      const start=await read(),errors=[];
      assert.ok(start.running&&!start.manualControl&&start.vehicles.every(v=>v.flightState==='hover'&&v.taskStatus!=='paused'));
      const p=await browser.newPage({viewport:{width:1366,height:530}});
      p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5000);
      const click=s=>p.click(s),item=i=>click('#wheel button[data-index="'+i+'"]');
      const selected=()=>p.locator('.card.member').evaluateAll(els=>els.map(e=>e.id.slice(1)));
      const fleet=start.vehicles.slice(6,6+count),ids=fleet.map(v=>v.id);
      const shot=async name=>{if(count===7&&process.argv.includes('--screenshots'))await p.screenshot({path:'docs/05-'+name+'.png'});};
      const wait=async(fn,limit=6000)=>{
        const end=Date.now()+limit;
        do{
          const s=await read();assert.equal(s.sessionId,start.sessionId);
          if(fn(s))return s;
          await p.waitForTimeout(130);
        }while(Date.now()<end);
        throw Error('Timed out '+fn+' '+await p.innerText('#note'));
      };
      await p.goto(C.origin+'/station.html');await p.waitForSelector('#v1');
      await click('#setup');await p.fill('#first','7');await p.selectOption('#size',String(count));await click('#apply');
      await p.waitForSelector('#v7 .look:enabled');await click('[data-page=plan]');await click('#fit');
      await p.keyboard.press('q');await item(0);
      assert.match(await p.innerText('#wheelTitle'),/多旋翼/);
      const box=await p.locator('#wheel').boundingBox();
      const sweep=async()=>{
        for(let i=0;i<=18;i++){
          const a=i*4*Math.PI/(18*count);
          await p.mouse.move(box.x+box.width*(.5+.47*Math.sin(a)),box.y+box.height*(.5-.47*Math.cos(a)));
          if(i===0)await p.mouse.down();
        }
        await p.mouse.up();
      };
      await sweep();assert.deepEqual(await selected(),ids.slice(0,3));
      await sweep();assert.deepEqual(await selected(),[]);
      await item(0);await click('#wheelBack');await p.keyboard.press('Escape');
      await p.waitForFunction(()=>!document.querySelector('.card.member'));
      await click('#picker');await item(1);await item(0);await click('#wheelDone');
      assert.deepEqual(await selected(),['7']);
      await click('[data-page=graph]');await click('#taskWheel');await item(0);await click('#wheelDone');
      await p.waitForSelector('#finishLine:visible');
      const bounds=await p.locator('#terrain').boundingBox(),xs=fleet.map(v=>v.xM),ys=fleet.map(v=>v.yM);
      const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
      const scale=Math.min((bounds.width-80)/(dx+128),(bounds.height-80)/(dy+110));
      for(const [x,y] of [[60,-20],[100,-45]])await p.mouse.click(bounds.x+bounds.width/2+(dx/2+x-20)*scale,
        bounds.y+bounds.height/2+(Math.min(...ys)+dy/2+12-fleet[0].yM-y)*scale);
      await click('#switchPage');await p.selectOption('#template','clone');
      assert.equal(await p.locator('.node').count(),count);
      await p.selectOption('#template','join');await click('#dispatch');await p.waitForSelector('#reviewFlow[open]');
      const draft=(await read()).missions.at(-1);
      assert.equal(draft.status,'draft');assert.deepEqual(draft.nodes.at(-1).vehicleIds,ids);
      await click('#acceptFlow');await p.waitForSelector('#toggleRun:visible');
      const moving=await wait(s=>s.vehicles.slice(6,6+count).every((v,i)=>v.xM-fleet[i].xM>1&&v.taskStatus==='executing'));
      assert.equal(moving.vehicles[6+count].xM,start.vehicles[6+count].xM);
      await click('#toggleRun');await p.waitForFunction(()=>document.querySelector('#toggleRun').textContent.includes('继续'));
      await click('#watch');await p.waitForSelector('#watch:enabled');
      await p.reload();await p.waitForSelector('#toggleRun:visible');assert.match(await p.innerText('#watch'),/2\/2/);
      await click('#toggleRun');await click('#missionStatus');
      await p.waitForFunction(()=>document.querySelector('#flowN'+(document.querySelectorAll('.node').length-1))?.dataset.state==='running',null,{timeout:35000});
      assert.ok(await p.evaluate(()=>{
        const view=document.querySelector('#scroll').getBoundingClientRect();
        return [...document.querySelectorAll('.node')].every(el=>{
          const rect=el.getBoundingClientRect();
          return rect.left>=view.left&&rect.right<=view.right&&rect.top>=view.top&&rect.bottom<=view.bottom;
        });
      }));
      await shot('running');
      const end=await wait(s=>s.missions.find(m=>m.missionId===draft.missionId)?.status==='completed',45000);
      assert.ok(end.missions.find(m=>m.missionId===draft.missionId).nodes.every(n=>n.status==='completed'));
      assert.ok(end.vehicles.slice(6,6+count).every((v,i)=>Math.hypot(v.xM-fleet[i].xM,v.yM-fleet[i].yM)<1));
      assert.deepEqual(errors,[]);console.log('PASS cohort',count,'all returned, completed nodes',count+2,'sample FPS',moving.smoothedFPS);
      await p.close();
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
