'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('./spatial-editor.js');
const p=(mapX,mapY)=>({mapX,mapY});
const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol, a+' is not close to '+b);
const quad=G.rect(p(100,200),p(550,400));
const w=(x,y,h=60)=>({...p(x,y),aglM:h});
test('Overview simplification retains turns, endpoints and all original geometry',()=>{
  const points=[w(0,0),w(10,.2),w(20,0),w(20,5),w(20,10)],before=structuredClone(points);
  assert.deepEqual(G.simplify(points,1),[points[0],points[2],points[4]]);
  assert.deepEqual(G.simplify(points,0),points);
  assert.deepEqual(points,before);
});
test('Image corners agree with the registered terrain, including the inverted Y axis',()=>{
  const nw=G.toGeo(p(0,0)),se=G.toGeo(p(1600,1067));
  close(nw.lon,15.2490234375);close(nw.lat,-24.68695241199915);
  close(se.lon,15.380859375);close(se.lat,-24.766784522874435);
  for (const point of [p(0,0),p(1600,1067),p(55.5,1040.22),p(800,533.5)]){
    const {lat,lon}=G.toGeo(point),result=G.fromGeo(lat,lon);
    close(point.mapX,result.mapX);close(point.mapY,result.mapY);
  }
  assert.equal(G.fromGeo(0,0),null);assert.equal(G.fromGeo(91,15.29),null);
  assert.equal(G.fromGeo(-24.72,Infinity),null);
});
test('DMS retains southern/western hemispheres and carries seconds without emitting 60',()=>{
  for (const v of [-24.7286,-.000202,0,15.3149,89.999999999]){
    const d=G.asDms(v);assert.ok(d.seconds<60&&d.minutes<60);
    close(G.fromDms(d.degrees,d.minutes,d.seconds,d.sign,90),v,2e-8);
  }
  for (const bad of [[90,1,0,1,90],[12,60,0,1,180],[2,3,60,-1,180],[2,3,NaN,1,90],[1,3,-1,1,90],[1,2,5,0,90],[2.5,2,3,1,90]])assert.equal(G.fromDms(...bad),null);
});
test('A rectangle does not repeat its first vertex and can coexist with a route',()=>{
  assert.equal(quad.length,4);assert.equal(G.validate({polygon:quad,points:[w(0,0),w(5,10)]}),'');
  assert.equal(G.validate({polygon:[...quad].reverse()}),'');
  assert.equal(G.validate({polygon:[p(2,2),p(3,3),p(4,2),p(4,5),p(2,5)]}),'');
  assert.ok(G.validate({polygon:G.rect(p(100,100),p(100,200))}));
});
test('Topology catches non-adjacent intersection, overlapping edges, repeated vertices and out-of-frame points',()=>{
  assert.match(G.validate({polygon:[p(2,2),p(8,9),p(2,9),p(8,2)]}),/相交/);
  for(const polygon of [
    [p(1,1),p(6,1),p(3,1),p(6,5),p(1,5)],
    [p(1,1),p(8,1),p(7,9),p(4,1),p(1,8)],
    [p(1,1),p(2,2),p(3,3)],
    [p(1,1),p(5,1),p(5,5),p(1,1)],
    [p(0,-1),p(10,1),p(1,1)], [p(1,1),p(2,2)]
  ])assert.ok(G.validate({polygon}));
});
test('Basic plan limits, duplicate waypoints and height validation do not depend on rendering',()=>{
  for(const points of [[w(0,0)],[w(1,2),w(1,2)],[w(1,2),w(1601,0)],[w(1,2),w(1,5,501)],[w(1,2),w(4,5,4.9)],Array.from({length:501},(_,i)=>w(i,0))])assert.ok(G.validate({points}));
  assert.equal(G.validate({points:[w(1,1,5),w(10,20,500)]}),'');
  assert.equal(G.validate({points:[w(5,3),w(4,2),w(5,3)]}),'');
});
test('Inserting a projected waypoint interpolates height, area insertion has no flight fields',()=>{
  assert.deepEqual(G.segmentPoint(w(2,10,40),w(10,10,80),p(4,12)),w(4,10,50));
  assert.deepEqual(G.segmentPoint(p(2,10),p(10,10)),p(6,10));
});
test('Translation and north-referenced rotation use metre scales and leave source geometry intact',()=>{
  const frame={widthM:3200,heightM:1067},route=[w(200,150),w(200,50,80)],original=structuredClone(route);
  const turned=G.modify(route,{angle:90},frame);close(G.heading(...turned,frame),90);
  close(G.metrics({points:turned,polygon:[]},frame).length,100);
  const scaled=G.modify(quad,{factor:2,dx:500,dy:50},frame);
  close(G.metrics({points:[],polygon:scaled},frame).area,4*G.metrics({points:[],polygon:quad},frame).area);
  assert.deepEqual(route,original);assert.equal(turned[1].aglM,80);
  assert.match(G.validate({polygon:G.modify(quad,{dx:-120})}),/范围/);
});
