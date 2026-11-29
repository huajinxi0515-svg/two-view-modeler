import test from 'node:test';
import assert from 'node:assert/strict';
import {intersectLines,solveSketch} from './sketch-solver.mjs';
import {manualSketchDiagnostics} from './manual-sketch.mjs';
import {analyzeVerified} from './verified.mjs';
import {createManualLine,editManualHistory} from './manual-lines.mjs';

const p=(id,xy,fixed=true)=>({id,xy,fixed});
const l=(id,start,end)=>({id,start,end});
const c=(id,type,fields)=>({id,type,...fields});
const near=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
const coords=(result,id)=>result.geometry.points.find(p=>p.id===id).xy;

test('A. rectangle solves parallel, perpendicular, length and directed closure',()=>{
  const points=[p('A',[0,0]),p('B',[4,0]),p('C',[3.7,2.2],false),p('D',[.2,1.8],false)];
  const segments=[l('ab','A','B'),l('bc','B','C'),l('cd','C','D'),l('da','D','A')];
  const constraints=[c('square-corner','perpendicular',{a:'ab',b:'bc'}),
    c('parallel-top','parallel',{a:'ab',b:'cd'}),c('parallel-left','parallel',{a:'bc',b:'da'}),
    c('height','length',{line:'bc',value:2}),c('loop','closed-chain',{edges:segments.map(({id})=>({id}))})];
  const result=solveSketch({points,segments,constraints});
  assert.ok(result.solved,JSON.stringify(result.unsatisfied));
  assert.equal(result.dof,0);
  near(coords(result,'C')[0],4);near(coords(result,'D')[1],2);
  assert.ok(result.redundant.includes('loop'));
  assert.deepEqual(coords(result,'B'),[4,0]);
});

test('B. trapezoid recovers an arbitrary directed slope angle and connects an endpoint',()=>{
  const points=[p('A',[0,0]),p('B',[6,0]),p('C',[4.3,2.7],false),p('D',[1,3]),
    p('Q',[4.7,3.5],false)];
  const segments=[l('ab','A','B'),l('bc','B','C'),l('dc','D','C'),l('qd','Q','D')];
  const constraints=[c('slope-angle','angle',{a:'ab',b:'bc',value:3*Math.PI/4}),
    c('parallel','parallel',{a:'ab',b:'dc'}),c('join','coincident',{a:'Q',b:'C'})];
  const result=solveSketch({points,segments,constraints});
  assert.ok(result.solved);
  for(const id of ['C','Q']){near(coords(result,id)[0],3);near(coords(result,id)[1],3);}
  assert.equal(result.dof,0);
});

test('C. oblique edge meets a level line at the calculated point',()=>{
  const edges=[[0,0],[8,4],[0,2],[6,2]];
  const hit=intersectLines(...edges);
  assert.equal(hit.onSegments,true);assert.deepEqual(hit.point,[4,2]);
  const result=solveSketch({points:[...edges.map((xy,i)=>p('p'+i,xy)),p('hit',[5,1.9],false)],
    segments:[l('s','p0','p1'),l('h','p2','p3')],
    constraints:[c('slope','point-on-line',{line:'s',point:'hit'}),c('level','point-on-line',{line:'h',point:'hit'})]});
  assert.ok(result.solved);near(coords(result,'hit')[0],4);near(coords(result,'hit')[1],2);
  assert.equal(intersectLines([0,0],[1,1],[2,2],[3,3]).kind,'collinear');
  assert.equal(intersectLines([0,0],[1,1],[0,1],[1,2]).kind,'parallel');
  assert.equal(intersectLines([0,0],[1,1],[2,0],[2,3]).onSegments,false);
  assert.equal(intersectLines([0,0],[0,0],[2,0],[2,3]).kind,'degenerate');
  const collinear=solveSketch({points:[p('a',[0,0]),p('b',[1,1]),p('e',[2,2.5],false),p('f',[3,3.25],false)],
    segments:[l('base','a','b'),l('other','e','f')],constraints:[c('same','collinear',{a:'base',b:'other'})]});
  assert.ok(collinear.solved);near(coords(collinear,'e')[0],coords(collinear,'e')[1]);
});

test('D. circle tangent to an oblique line with a positive solved radius',()=>{
  const result=solveSketch({points:[p('a',[0,0]),p('b',[6,8]),p('o',[-4,3])],
    segments:[l('axis','a','b')],circles:[{id:'circle',center:'o',radius:3}],
    constraints:[c('t','tangent-line',{curve:'circle',line:'axis',side:1})]});
  assert.ok(result.solved);
  near(result.geometry.circles[0].radius,5);
  assert.equal(result.dof,0);
});

test('D. internal and external circle tangency stay on their selected topology',()=>{
  const points=[p('a',[0,0]),p('b',[0,8]),p('c',[0,-2])];
  const circles=[{id:'outer',center:'a',radius:5,fixedRadius:true},
    {id:'outside',center:'b',radius:3,fixedRadius:true},{id:'inside',center:'c',radius:3,fixedRadius:true}];
  assert.ok(solveSketch({points,circles,constraints:[
    c('out','tangent-circles',{a:'outer',b:'outside',mode:'external'}),
    c('in','tangent-circles',{a:'outer',b:'inside',mode:'internal'})]}).solved);
  assert.equal(solveSketch({points,circles,constraints:[
    c('wrong','tangent-circles',{a:'outer',b:'inside',mode:'external'})]}).solved,false);
});

test('E. arc and three lines form a directed closed contour with endpoint tangency',()=>{
  const points=[p('o',[0,0]),p('s',[2,0]),p('e',[-2,0]),p('b',[-2,-3]),p('d',[2,-3])];
  const arcs=[{id:'arc',center:'o',start:'s',end:'e',direction:'ccw'}];
  const segments=[l('left','e','b'),l('floor','b','d'),l('right','d','s')];
  const result=solveSketch({points,segments,arcs,constraints:[
    c('left-touch','tangent-line',{line:'left',curve:'arc',at:'e'}),
    c('angle','arc-sweep',{curve:'arc',value:Math.PI}),
    c('closed','closed-chain',{edges:[{id:'arc'},...segments.map(({id})=>({id}))]})]});
  assert.ok(result.solved);near(result.geometry.arcs[0].radius,2);
  near(result.geometry.arcs[0].sweep,Math.PI);
  const wrong=solveSketch({points:[...points,p('x',[-1,-2]),p('y',[1,-2])],arcs,
    segments:[l('outside','x','y')],constraints:[c('wrong-contact','tangent-line',{line:'outside',curve:'arc'})]});
  assert.equal(wrong.solved,false,'carrier circle contact must fall on the arc');
  assert.ok(wrong.unsatisfied.some(x=>x.id==='wrong-contact'));
});

test('F. two oblique strokes intersect as segments, without endpoint snapping',()=>{
  const a={status:'applied',id:'one',view:0,from:[10,10],to:[60,45]};
  const b={status:'applied',id:'two',view:0,from:[9,52],to:[58,11]};
  const [result]=manualSketchDiagnostics([a,b]);
  assert.equal(result.intersections.length,1);
  assert.equal(result.dof,0);assert.equal(result.satisfied.length,2);
  assert.deepEqual(result.geometry.segments[1].from,b.from);
  assert.ok(a.sketch.direction>0&&b.sketch.direction<0);
});

test('G. conflicting length instructions have removal witnesses and leave locks unchanged',()=>{
  const points=[p('a',[0,0]),p('b',[3,0],false),p('guard',[2,6])];
  const segments=[l('s','a','b')];
  const result=solveSketch({points,segments,constraints:[
    c('three','length',{line:'s',value:3}),c('four','length',{line:'s',value:4})]});
  assert.equal(result.solved,false);
  assert.equal(result.unsatisfied.length,2);
  assert.deepEqual(result.conflicts.map(c=>c.id),['three','four']);
  assert.deepEqual(coords(result,'guard'),[2,6]);
  const locked=solveSketch({points:[p('a',[0,0]),p('b',[3,0])],segments,
    constraints:[c('four','length',{line:'s',value:4})]});
  assert.equal(locked.conflicts[0].basis,'locked-geometry');
  assert.deepEqual(coords(locked,'b'),[3,0]);
});

test('H. incomplete sketch has a free degree, multiple branches need witnessed seeds',()=>{
  const points=[p('a',[0,0]),p('b',[2.3,.3],false),p('x',[0,-1]),p('y',[1,-1])];
  const segments=[l('s','a','b'),l('axis','x','y')];
  const length=c('len','length',{line:'s',value:2});
  const free=solveSketch({points,segments,constraints:[length]});
  assert.ok(free.solved);assert.equal(free.dof,1);assert.equal(free.multiplicity,'continuous');
  const directional=c('align','parallel',{a:'s',b:'axis'});
  const both=solveSketch({points,segments,constraints:[length,directional]},{seeds:[{b:[-2,.1]}]});
  assert.equal(both.dof,0);assert.equal(both.alternativeCount,2);
  assert.equal(both.multiplicity,'multiple');assert.deepEqual(both.flipped,[]);
  const flipped=solveSketch({points:[p('a',[0,0]),p('b',[2,0],false),p('target',[-2,0])],segments:[segments[0]],
    constraints:[c('join','coincident',{a:'b',b:'target'})]});
  assert.ok(flipped.solved);
  assert.deepEqual(flipped.flipped,[{id:'s',kind:'segment-direction'}]);
  assert.deepEqual(coords(flipped,'target'),[-2,0]);
});

test('reflection across locked points probes a second isolated intersection',()=>{
  const points=[p('a',[0,0]),p('b',[6,0]),p('c',[2.9,3.1],false)];
  const segments=[l('left','a','c'),l('right','b','c')];
  const constraints=segments.map(s=>c('len-'+s.id,'length',{line:s.id,value:5}));
  const result=solveSketch({points,segments,constraints});
  assert.equal(result.multiplicity,'multiple');
  assert.equal(result.alternativeCount,2);
  near(coords(result,'c')[1],4);
});

test('manual oblique graph is recalculated on verification failure, undo and redo',()=>{
  const width=120,height=100;
  const photo=()=>({width,height,data:new Uint8ClampedArray(width*height*4).fill(255)});
  const mapping={width,height,angle:0,perspective:0,centerX:60,centerY:50,drawWidth:120,drawHeight:100};
  const first=createManualLine({id:'slope',view:0,width,height,mapping,from:[25,30],to:[65,47],semantic:'visible'});
  const images=[photo(),photo()];
  const run=history=>analyzeVerified(images,[145,145],()=>{},undefined,history.lines,[mapping,mapping]);
  let history=editManualHistory({lines:[]},'add',first);
  const withLine=run(history);
  assert.equal(withLine.sketchDiagnostics[0].geometry.segments[0].id,'slope');
  near(withLine.manualEvidence[0].sketch.length,Math.hypot(40,17));
  assert.equal(withLine.candidates,undefined);
  history=editManualHistory(history,'undo');
  assert.equal(run(history).sketchDiagnostics,undefined);
  history=editManualHistory(history,'redo');
  assert.equal(run(history).sketchDiagnostics[0].geometry.segments[0].id,'slope');
});
