(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SwarmInput=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  // A press owns one short-lived lease. Cancelling before acquire resolves must
  // release the returned token, never dispatch the first movement input.
  class PressLease {
    constructor({send,onState=()=>{},intervalMs=125,setTimer=(...args)=>globalThis.setTimeout(...args),clearTimer=(...args)=>globalThis.clearTimeout(...args)}){this.send=send;this.onState=onState;this.intervalMs=intervalMs;this.setTimer=(...args)=>setTimer(...args);this.clearTimer=(...args)=>clearTimer(...args);this.current=null;this.pendingRelease=Promise.resolve()}
    async start(context,vector){
      const previous=this.stop('新的按住操作');
      const hold={...context,vector:{...vector},seq:0,cancelled:false,controlId:null,released:false,timer:null};hold.acquisitionDone=new Promise(resolve=>hold.finishAcquisition=resolve);this.current=hold;this.onState('acquiring',hold);
      await previous;if(hold.cancelled){hold.finishAcquisition();return}
      let reply;try{reply=await this.send({action:'acquire',vehicleId:hold.vehicleId},hold.sessionId)}catch(_){reply=null}
      if(reply?.status!=='completed'||!reply.controlId){if(this.current===hold)this.current=null;hold.finishAcquisition();if(!hold.cancelled)this.onState('failed',hold);return}
      hold.controlId=reply.controlId;
      if(hold.cancelled||this.current!==hold){await this.release(hold);hold.finishAcquisition();return}
      hold.finishAcquisition();this.onState('moving',hold);await this.pump(hold);
    }
    async pump(hold){
      if(hold.cancelled||this.current!==hold)return;
      let reply;try{reply=await this.send({action:'input',vehicleId:hold.vehicleId,controlId:hold.controlId,inputSeq:++hold.seq,...hold.vector},hold.sessionId)}catch(_){reply=null}
      if(hold.cancelled||this.current!==hold)return;
      if(reply?.status!=='completed'){this.stop('输入未被 UE 接受');this.onState('failed',hold);return}
      hold.timer=this.setTimer(()=>this.pump(hold),this.intervalMs);
    }
    release(hold){
      if(!hold.controlId)return Promise.resolve();if(hold.released)return hold.releasePromise;hold.released=true;
      const p=Promise.resolve().then(()=>this.send({action:'release',vehicleId:hold.vehicleId,controlId:hold.controlId},hold.sessionId)).catch(()=>null);
      hold.releasePromise=p;this.pendingRelease=p;return p;
    }
    stop(reason='松手悬停'){
      const hold=this.current;if(!hold)return this.pendingRelease;
      hold.cancelled=true;this.clearTimer(hold.timer);this.current=null;this.onState('released',hold,reason);const done=hold.controlId?this.release(hold):hold.acquisitionDone;this.pendingRelease=done;return done;
    }
    snapshot(){const h=this.current;return h?{vehicleId:h.vehicleId,acquiring:!h.controlId,inputSeq:h.seq}:null}
  }
  // Keep the same point/hold split as FSwarmHeldAxis. OS repeat must not
  // generate extra steps, and camera keys never synthesize movement inputs.
  const cameraCodes={
    ArrowLeft:[0,-1], ArrowRight:[0,1], ArrowUp:[1,1], ArrowDown:[1,-1],
    KeyA:[0,-1], KeyD:[0,1], KeyW:[1,1], KeyS:[1,-1],
    Equal:[2,-1], NumpadAdd:[2,-1], Minus:[2,1], NumpadSubtract:[2,1]
  };
  class LensKeys {
    constructor(){this.clear()}
    clear(){
      this.pressed=new Set();
      this.axes=Array.from({length:3},()=>({sign:0,start:0,last:0}));
    }
    accepts(code,pref){
      return Object.hasOwn(cameraCodes,code)&&(!code.startsWith('Key')||pref.cameraWASD);
    }
    down(code,now,pref){
      if(!this.accepts(code,pref)||this.pressed.has(code))return null;
      this.pressed.add(code);
      return this.advance(now,pref);
    }
    up(code,now,pref){
      if(!this.pressed.delete(code))return null;
      return this.advance(now,pref);
    }
    advance(now,pref){
      const signs=[0,0,0],bits=[0,0,0];
      for(const code of this.pressed){
        const [axis,sign]=cameraCodes[code];
        bits[axis]|=sign>0?1:2;
        signs[axis]=bits[axis]===3?0:sign;
      }
      return this.axes.map((a,i)=>{
        const sign=signs[i];
        if(sign!==a.sign){
          a.sign=sign;a.start=a.last=now;
          return sign*(i===2?pref.zoomStep:pref.tapDegrees);
        }
        const elapsed=Math.max(0,Math.min(100,now-Math.max(a.last,a.start+160)));
        a.last=now;
        return sign*elapsed/1000*(i===2?pref.zoomRate:pref.turnRate);
      });
    }
  }
  return{PressLease,LensKeys};
});
