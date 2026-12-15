/* Exact boundary arcs for a union of ideal circular ground footprints.
 * Geometry only: callers decide which telemetry and sensor assumptions are eligible.
 * No convex hull, contour smoothing, probability field or terrain-occlusion model.
 */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.SwarmCoverageGeometry=api;
})(typeof window!=='undefined'?window:typeof globalThis!=='undefined'?globalThis:null,function(){
  'use strict';
  const TAU=Math.PI*2;
  const valid=c=>c&&Number.isFinite(c.x)&&Number.isFinite(c.y)&&Number.isFinite(c.r)&&c.r>0;
  const fmt=n=>Object.is(n,-0)?'0':String(Number(n.toPrecision(12)));
  const at=(c,t)=>({x:c.x+c.r*Math.cos(t),y:c.y+c.r*Math.sin(t)});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function tolerance(circles){
    let radius=0,coordinate=0;
    for(const c of circles){radius=Math.max(radius,c.r);coordinate=Math.max(coordinate,Math.abs(c.x),Math.abs(c.y));}
    return Math.max(radius*1e-10,coordinate*Number.EPSILON*64,1e-12);
  }
  function normalize(input){
    if(!Array.isArray(input))throw new TypeError('Footprints must be an array of {x,y,r} circles.');
    const items=input.map((c,i)=>valid(c)?{x:c.x,y:c.y,r:c.r,sourceIndex:i,id:c.id}:null).filter(Boolean);
    const epsilon=tolerance(items),circles=[];
    for(const c of items){
      // Coincident copies must not erase each other's exposed boundary.
      if(!circles.some(d=>distance(c,d)<=epsilon&&Math.abs(c.r-d.r)<=epsilon))circles.push(c);
    }
    return {circles,epsilon,validInputCount:items.length};
  }
  function contains(circles,x,y){
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Array.isArray(circles))return false;
    return circles.some(c=>valid(c)&&Math.hypot(x-c.x,y-c.y)<=c.r);
  }
  function exposedRanges(c,others,epsilon){
    const blocked=[],angularEpsilon=epsilon/c.r;
    for(const d of others){
      if(c===d)continue;
      const separation=distance(c,d);
      if(separation+c.r<=d.r+epsilon)return [];
      if(separation>=c.r+d.r-epsilon||separation+d.r<=c.r+epsilon)continue;
      const angle=Math.atan2(d.y-c.y,d.x-c.x);
      const half=Math.acos(Math.max(-1,Math.min(1,(separation*separation+c.r*c.r-d.r*d.r)/(2*separation*c.r))));
      const start=((angle-half)%TAU+TAU)%TAU,end=start+2*half;
      if(end>TAU){blocked.push([start,TAU],[0,end-TAU]);}else blocked.push([start,end]);
    }
    if(!blocked.length)return [[0,TAU]];
    blocked.sort((a,b)=>a[0]-b[0]);
    const merged=[];
    for(const pair of blocked){
      const previous=merged[merged.length-1];
      if(previous&&pair[0]<=previous[1]+angularEpsilon)previous[1]=Math.max(previous[1],pair[1]);
      else merged.push(pair.slice());
    }
    const exposed=[];let cursor=0;
    for(const [start,end]of merged){if(start-cursor>angularEpsilon)exposed.push([cursor,start]);cursor=Math.max(cursor,end);}
    if(TAU-cursor>angularEpsilon)exposed.push([cursor,TAU]);
    // The zero-angle seam is not a geometric intersection; join its two pieces.
    if(exposed.length>1&&exposed[0][0]<=angularEpsilon&&TAU-exposed[exposed.length-1][1]<=angularEpsilon){
      const first=exposed.shift(),last=exposed.pop();exposed.push([last[0],first[1]+TAU]);
    }
    return exposed;
  }
  function arc(c,startAngle,endAngle){
    return {...c,startAngle,endAngle,start:at(c,startAngle),end:at(c,endAngle)};
  }
  function arcPath(a){
    const span=a.endAngle-a.startAngle;
    if(span>=TAU-1e-10){
      const middle=at(a,a.startAngle+Math.PI);
      return `A${fmt(a.r)} ${fmt(a.r)} 0 0 1 ${fmt(middle.x)} ${fmt(middle.y)} A${fmt(a.r)} ${fmt(a.r)} 0 0 1 ${fmt(a.end.x)} ${fmt(a.end.y)}`;
    }
    return `A${fmt(a.r)} ${fmt(a.r)} 0 ${span>Math.PI?1:0} 1 ${fmt(a.end.x)} ${fmt(a.end.y)}`;
  }
  function loopFrom(arcs){
    const first=arcs[0];
    const path=`M${fmt(first.start.x)} ${fmt(first.start.y)} `+arcs.map(arcPath).join(' ')+' Z';
    // Green's theorem applied to true circular arcs, not a sampled polyline.
    // Translate to a nearby origin to avoid cancellation for large map coordinates.
    const ox=first.x,oy=first.y;
    const signedArea=arcs.reduce((sum,a)=>sum+.5*(
      a.r*(a.x-ox)*(Math.sin(a.endAngle)-Math.sin(a.startAngle))+
      a.r*(a.y-oy)*(Math.cos(a.startAngle)-Math.cos(a.endAngle))+
      a.r*a.r*(a.endAngle-a.startAngle)),0);
    return {path,arcs,signedArea,isHole:signedArea<0};
  }
  function union(input){
    const {circles,epsilon,validInputCount}=normalize(input);
    if(!circles.length)return {path:'',loops:[],bounds:null,area:0,circleCount:0,validInputCount,outerLoopCount:0,holeCount:0,fillRule:'evenodd'};
    const arcs=[],loops=[];
    for(const c of circles){
      for(const [start,end] of exposedRanges(c,circles,epsilon)){
        const a=arc(c,start,end);
        if(end-start>=TAU-epsilon/c.r)loops.push(loopFrom([a]));else arcs.push(a);
      }
    }
    const visited=new Set(),endpointTolerance=epsilon*64;
    for(let i=0;i<arcs.length;i++){
      if(visited.has(i))continue;
      const chain=[arcs[i]];visited.add(i);
      while(distance(chain[chain.length-1].end,chain[0].start)>endpointTolerance){
        const end=chain[chain.length-1].end;let next=-1,best=Infinity;
        for(let j=0;j<arcs.length;j++){
          if(visited.has(j))continue;
          const gap=distance(end,arcs[j].start);
          if(gap<best){best=gap;next=j;}
        }
        // Never conceal a topology error by drawing a straight closing chord.
        if(next<0||best>endpointTolerance)throw new Error('Circular footprint union could not close its boundary.');
        visited.add(next);chain.push(arcs[next]);
      }
      loops.push(loopFrom(chain));
    }
    const minX=Math.min(...circles.map(c=>c.x-c.r)),maxX=Math.max(...circles.map(c=>c.x+c.r));
    const minY=Math.min(...circles.map(c=>c.y-c.r)),maxY=Math.max(...circles.map(c=>c.y+c.r));
    return {path:loops.map(l=>l.path).join(' '),loops,bounds:{minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY},
      area:Math.max(0,loops.reduce((sum,l)=>sum+l.signedArea,0)),circleCount:circles.length,validInputCount,
      outerLoopCount:loops.filter(l=>!l.isHole).length,holeCount:loops.filter(l=>l.isHole).length,fillRule:'evenodd'};
  }
  return {union,contains};
});
