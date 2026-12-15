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
  return{PressLease};
});
