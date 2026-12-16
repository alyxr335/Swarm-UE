(function(root){
  'use strict';
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const center=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const worldAt=(p,view)=>({x:(p.x-view.pan.x)/view.zoom,y:(p.y-view.pan.y)/view.zoom});
  function zoomAt(view,point,zoom){const anchor=worldAt(point,view);zoom=clamp(zoom,.65,9);return{zoom,pan:{x:point.x-anchor.x*zoom,y:point.y-anchor.y*zoom}};}
  function pinch(view,startA,startB,a,b){const initial=center(startA,startB),now=center(a,b),anchor=worldAt(initial,view),zoom=clamp(view.zoom*distance(a,b)/Math.max(1,distance(startA,startB)),.65,9);return{zoom,pan:{x:now.x-anchor.x*zoom,y:now.y-anchor.y*zoom}};}
  function wheel(view,point,event,mode='pan'){
    const unit=event.deltaMode===1?16:event.deltaMode===2?400:1,dx=event.deltaX*unit,dy=event.deltaY*unit;
    if(event.ctrlKey||mode==='zoom')return zoomAt(view,point,view.zoom*Math.exp(-clamp(dy,-180,180)*.006));
    return{zoom:view.zoom,pan:{x:view.pan.x-dx,y:view.pan.y-dy}};
  }
  // Coordinates are SVG viewport units. A multi-pointer gesture stays consumed
  // until all pointers lift, including the two-to-one transition.
  class Gesture {
    constructor(){this.points=new Map();this.consumed=false;this.base=null;}
    down(id,point,view){if(!this.points.size)this.consumed=false;this.points.set(id,{x:point.x,y:point.y});if(this.points.size>1)this.consumed=true;this.rebase(view);}
    rebase(view){this.base={view:{zoom:view.zoom,pan:{...view.pan}},points:[...this.points].slice(0,2).map(([id,p])=>({id,...p}))};}
    move(id,point,view,threshold=5){if(!this.points.has(id)||!this.base)return null;this.points.set(id,{x:point.x,y:point.y});const start=this.base.points;if(start.length>1){this.consumed=true;return pinch(this.base.view,start[0],start[1],this.points.get(start[0].id),this.points.get(start[1].id));}const a=start[0],dx=point.x-a.x,dy=point.y-a.y;if(Math.hypot(dx,dy)>threshold)this.consumed=true;if(!this.consumed)return null;return{zoom:this.base.view.zoom,pan:{x:this.base.view.pan.x+dx,y:this.base.view.pan.y+dy}};}
    up(id,view){if(!this.points.has(id))return false;const tap=this.points.size===1&&!this.consumed;this.points.delete(id);if(this.points.size)this.rebase(view);else this.base=null;return tap;}
    cancel(){this.points.clear();this.base=null;this.consumed=true;}
  }
  const api={worldAt,zoomAt,pinch,wheel,Gesture};root.SwarmMap=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
