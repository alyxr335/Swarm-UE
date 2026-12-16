const {test}=require('node:test'),assert=require('node:assert/strict'),M=require('./map-interaction.js');
const v={zoom:2,pan:{x:40,y:-50}},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
test('pinch anchors the original map point while both fingers translate',()=>{const n=M.pinch(v,{x:100,y:100},{x:200,y:100},{x:80,y:130},{x:280,y:130});assert.equal(n.zoom,4);const old=M.worldAt({x:150,y:100},v),after=M.worldAt({x:180,y:130},n);near(old.x,after.x);near(old.y,after.y)});
test('two-finger slide keeps zoom and moves both axes',()=>{const n=M.pinch(v,{x:100,y:100},{x:200,y:100},{x:120,y:140},{x:220,y:140});assert.deepEqual(n,{zoom:2,pan:{x:60,y:-10}})});
test('zoom limits keep the focal point stable',()=>{for(const amount of [.001,200]){const p={x:411,y:223},n=M.zoomAt(v,p,amount);assert.ok(n.zoom>=.65&&n.zoom<=9);near(M.worldAt(p,n).x,M.worldAt(p,v).x);near(M.worldAt(p,n).y,M.worldAt(p,v).y)}});
test('two-to-one transition does not jump or create a tap',()=>{const g=new M.Gesture();g.down(1,{x:100,y:100},v);g.down(2,{x:200,y:100},v);const n=g.move(2,{x:260,y:160},v);assert.equal(g.up(2,n),false);const next=g.move(1,{x:110,y:120},n);near(next.pan.x,n.pan.x+10);near(next.pan.y,n.pan.y+20);assert.equal(g.up(1,next),false)});
test('pinch without movement never places a waypoint; next new tap works',()=>{const g=new M.Gesture();g.down(1,{x:10,y:20},v);g.down(2,{x:20,y:20},v);assert.equal(g.up(2,v),false);assert.equal(g.up(1,v),false);g.down(3,{x:10,y:20},v);assert.equal(g.up(3,v),true)});
test('cancel and late pointer-up never place points',()=>{const g=new M.Gesture();g.down(1,{x:10,y:20},v);g.cancel();assert.equal(g.up(1,v),false);assert.equal(g.move(1,{x:20,y:30},v),null)});
test('trackpad pans; ctrl-wheel zooms about cursor; explicit mouse mode zooms',()=>{const p={x:400,y:300},e={deltaX:15,deltaY:30,deltaMode:0,ctrlKey:false};assert.deepEqual(M.wheel(v,p,e),{zoom:2,pan:{x:25,y:-80}});for(const [ev,mode]of [[{...e,ctrlKey:true},'pan'],[e,'zoom']]){const n=M.wheel(v,p,ev,mode);assert.ok(n.zoom<2);near(M.worldAt(p,n).x,M.worldAt(p,v).x)}});

test('DOMPoint-like coordinates on the prototype survive pan and pinch rebasing',()=>{
 const {Gesture}=require('./map-interaction.js'),g=new Gesture(),v={zoom:1,pan:{x:0,y:0}};
 const point=(x,y)=>Object.create({get x(){return x},get y(){return y}});
 g.down(2,point(10,30),v);g.down(3,point(110,30),v);
 const m=g.move(3,point(210,30),v);assert.equal(m.zoom,2);assert.deepEqual(m.pan,{x:-10,y:-30});
 g.up(3,m);const p=g.move(2,point(30,40),m);assert.deepEqual(p.pan,{x:10,y:-20});
});
