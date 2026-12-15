const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

// Execute the actual application handler, not a duplicate implementation.
const source=fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
const start=source.indexOf('  function openPanel(');
assert.ok(start>=0,'Delegated tab clicks must resolve openPanel');
const handler=source.slice(start,source.indexOf('  function setLayout(',start));
const ids=['control','camera','channels','alerts','planning'];
function setup(upper=false){
  const make=dataset=>({dataset,hidden:false,attributes:{},classList:{values:new Set(),toggle(k,v){v?this.values.add(k):this.values.delete(k)}},setAttribute(k,v){this.attributes[k]=v}});
  const tabs=ids.map(panel=>make({panel})),panels=Object.fromEntries(ids.map(id=>[id,make({})]));
  panels.control.hidden=false;for(const id of ids.slice(1))panels[id].hidden=true;
  const draw=['none','route','area'].map(draw=>make({draw})),hint={hidden:false},scroll={scrollTop:350};
  const calls=[],S={panel:'control',draw:'route',points:[{mapX:1,mapY:2}],armedVehicle:'19'};
  const context={upper,S,$:selector=>selector==='.panel-scroll'?scroll:selector==='#drawHint'?hint:panels[selector.slice(7)],$$:selector=>selector==='[data-panel]'?tabs:selector==='[data-draw]'?draw:selector==='.panel-content'?Object.values(panels):[],
    disarmManual:()=>{calls.push('release');S.armedVehicle=null},cancelGimbalGesture:()=>calls.push('gimbal'),cancelMapGesture:()=>calls.push('map'),refreshFrameViews:()=>calls.push('frames:'+S.panel),updateControls:()=>calls.push('controls')};
  vm.createContext(context);vm.runInContext(handler,context);
  return{...context,tabs,panels,draw,hint,scroll,calls};
}
test('each real tab shows exactly its panel and updates accessible selection',()=>{
  const t=setup();for(const id of ids){t.openPanel(id);assert.equal(t.S.panel,id);for(const tab of t.tabs)assert.equal(tab.attributes['aria-selected'],String(tab.dataset.panel===id));for(const [key,panel] of Object.entries(t.panels))assert.equal(panel.hidden,key!==id);assert.ok(t.calls.includes('frames:'+id))}
});
test('switching away releases active input and exits drawing without erasing draft',()=>{
  const t=setup();t.openPanel('camera');assert.equal(t.S.armedVehicle,null);assert.deepEqual(t.calls.slice(0,3),['release','gimbal','map']);assert.equal(t.S.draw,'none');assert.equal(t.hint.hidden,true);assert.equal(t.scroll.scrollTop,0);assert.equal(t.S.points.length,1);
});
test('reselecting current tab does not release held control or reset scroll',()=>{
  const t=setup();t.openPanel('control');assert.equal(t.S.armedVehicle,'19');assert.equal(t.scroll.scrollTop,350);assert.ok(!t.calls.includes('release'));
});
test('invalid panel and upper-screen clicks leave control state unchanged',()=>{
  const t=setup();t.openPanel('unknown');assert.equal(t.S.panel,'control');assert.equal(t.calls.length,0);const upper=setup(true);upper.openPanel('camera');assert.equal(upper.S.panel,'control');assert.equal(upper.calls.length,0);
});
