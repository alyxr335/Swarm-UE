const test=require('node:test');
const assert=require('node:assert/strict');
const {LensKeys}=require('./input-control');
const pref={tapDegrees:2,turnRate:60,zoomStep:5,zoomRate:30,cameraWASD:false};

test('camera tap, system repeat, release and focus cancellation',()=>{
  const keys=new LensKeys();
  assert.deepEqual(keys.down('ArrowUp',0,pref),[0,2,0]);
  assert.equal(keys.down('ArrowUp',5,pref),null);
  assert.deepEqual(keys.advance(150,pref),[0,0,0]);
  assert.deepEqual(keys.up('ArrowUp',151,pref),[0,0,0]);
  assert.deepEqual(keys.advance(300,pref),[0,0,0]);
  keys.down('ArrowLeft',350,pref);
  keys.clear();
  assert.deepEqual(keys.advance(1000,pref),[0,0,0]);
});
test('long holds depend on elapsed time, not system repeat or frame count',()=>{
  for(const dt of [10,20,40,80]){
    const keys=new LensKeys();
    let amount=keys.down('ArrowRight',0,pref)[0];
    for(let t=dt;t<=960;t+=dt)amount+=keys.advance(t,pref)[0];
    assert(Math.abs(amount-(2+.8*60))<1e-5);
    assert.equal(keys.advance(4300,pref)[0],6);
  }
});
test('WASD is opt-in and can share an axis with the arrows',()=>{
  const keys=new LensKeys(),p={...pref,cameraWASD:true,tapDegrees:.5};
  assert.equal(keys.down('KeyW',1,pref),null);
  assert.deepEqual(keys.down('KeyW',10,p),[0,.5,0]);
  assert.deepEqual(keys.down('ArrowUp',11,p),[0,0,0]);
  assert.equal(keys.down('KeyA',15,p)[0],-.5);
  keys.down('KeyD',25,p);
  assert.equal(keys.advance(100,p)[0],0);
  keys.up('ArrowUp',105,p);
  assert.equal(keys.advance(220,p)[1],3);
});
test('zoom rate and step do not affect rotation',()=>{
  const p={...pref,zoomRate:50,zoomStep:7},keys=new LensKeys();
  assert.equal(keys.down('Equal',1,p)[2],-7);
  keys.down('ArrowRight',50,p);
  keys.advance(161,p);
  const [yaw,pitch,fov]=keys.advance(261,p);
  assert(Math.abs(yaw-3.06)<1e-8);
  assert.equal(pitch,0);
  assert.equal(fov,-5);
  keys.clear();
  assert.equal(keys.down('NumpadSubtract',0,p)[2],7);
  assert.equal(keys.accepts('Space',p),false);
});
