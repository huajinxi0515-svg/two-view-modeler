import assert from 'node:assert/strict';
import test from 'node:test';
import {compareProjection,displayCurves} from './curve-projection.mjs';
import {verifyStep} from './step-projection.mjs';
import {loadKernel} from './kernel-node.mjs';
import * as r from 'replicad';

const tau=2*Math.PI,strict=1e-6;
const circle=(overrides={})=>({kind:'edge',geometry:'CIRCLE',center:[4,4],radius:2,startAngle:0,sweepAngle:tau,...overrides});
const box=[[0,0],[10,0],[10,8],[0,8]];
const outline=box.map((from,i)=>({kind:'outline',from,to:box[(i+1)%box.length]}));
const drawing=(curves,options={})=>({view:'top',unit:'normalized',hiddenComplete:true,lines:[],curves,...options});
const compare=(a,b,tolerance=strict)=>compareProjection(drawing(a),drawing(b),tolerance);
const near=(a,b)=>assert.ok(Math.abs(a-b)<strict,a+' differs from '+b);

test('circle-only view is valid and its extrema determine the drawing bounds',()=>{
  const check=compare([circle()],[circle({startAngle:Math.PI})]);
  assert.equal(check.passed,true);
  assert.equal(check.bboxError,0);
  const moved=compare([circle()],[circle({center:[4.125,4]})]);
  assert.equal(moved.passed,false);
  near(moved.bboxError,.125);
});

test('an unchanged box outline cannot hide a missing or an extra circular hole',()=>{
  const expected=drawing([circle()],{lines:outline});
  const bare=drawing([],{lines:outline});
  const missing=compareProjection(expected,bare,strict);
  assert.equal(missing.passed,false);
  assert.equal(missing.missing.length,0);
  assert.equal(missing.curves.missing.length,1);
  assert.equal(compareProjection(bare,expected,strict).curves.extra.length,1);
});

test('an incorrect center, radius or start angle remains visible to the comparison',()=>{
  for(const change of [{center:[4.2,4]},{radius:2.2},{startAngle:.1}]){
    const a=circle({startAngle:0,sweepAngle:Math.PI/2});
    const check=compare([a],[{...a,...change}]);
    assert.equal(check.passed,false);
    assert.ok(check.curves.missing.length&&check.curves.extra.length);
  }
});

test('a missing middle arc cannot pass even when the bounding box is unchanged',()=>{
  const a=circle({sweepAngle:Math.PI});
  const b=circle({sweepAngle:.3});
  const c=circle({startAngle:.6,sweepAngle:Math.PI-.6});
  const expected=drawing([a],{lines:outline});
  const result=compareProjection(expected,drawing([b,c],{lines:outline}),strict);
  assert.equal(result.bboxError,0);
  assert.equal(result.passed,false);
  assert.equal(result.curves.missing.length,1);
  near(result.curves.missing[0].startAngle,.3);
  near(result.curves.missing[0].sweepAngle,.3);
});

test('canonical circular coverage can be divided at or moved through the angle seam',()=>{
  const a=circle({startAngle:-Math.PI/3,sweepAngle:2*Math.PI/3});
  const b=circle({startAngle:tau-Math.PI/3,sweepAngle:Math.PI/3});
  const c=circle({startAngle:0,sweepAngle:Math.PI/3});
  assert.equal(compare([a],[b,c]).passed,true);
  assert.equal(displayCurves([b,c]).length,1);
});

test('partly overlapping and reversed-order duplicate arcs are counted and displayed once',()=>{
  const a=circle({sweepAngle:Math.PI});
  const b=circle({startAngle:Math.PI/2,sweepAngle:Math.PI});
  const expected=circle({sweepAngle:3*Math.PI/2});
  const result=compare([expected],[b,a,a]);
  assert.equal(result.passed,true);
  assert.equal(result.curves.overlaps.output,2);
  const displayed=displayCurves([b,a,a]);
  assert.equal(displayed.length,1);
  near(displayed[0].sweepAngle,3*Math.PI/2);
});

test('two near but distinct supports cannot both match a single circle',()=>{
  const both=[circle(),circle({radius:2.005})];
  const result=compare(both,[circle()],.018);
  assert.equal(result.passed,false);
  assert.equal(result.curves.overlaps.input,0);
  assert.equal(result.curves.missing.length,1);
});

test('a near concentric arc does not displace an exact match with a different sweep',()=>{
  const exact=circle({sweepAngle:Math.PI});
  const nearSupport=circle({radius:2.004,startAngle:Math.PI,sweepAngle:Math.PI});
  const result=compare([exact,nearSupport],[exact,{...nearSupport,radius:2.012}],.018);
  assert.equal(result.passed,true);
  assert.equal(result.curves.missing.length,0);
});

test('visible coverage wins only on its own angular interval and conflicts still fail',()=>{
  const front=circle({sweepAngle:Math.PI});
  const hidden=circle({kind:'hidden'});
  const model=[front,hidden];
  const manual=[front,circle({kind:'hidden',startAngle:Math.PI,sweepAngle:Math.PI})];
  const result=compare(manual,model);
  assert.equal(result.passed,true);
  assert.equal(result.curves.visibleOverrides.output,1);
  assert.equal(displayCurves(model).length,2);
  assert.equal(compare([front],[{...front,kind:'hidden'}]).curves.visibility.length,1);
  const incomplete=drawing(manual,{hiddenComplete:false});
  assert.equal(compareProjection(incomplete,drawing([circle()]),strict).passed,false);
});

test('hidden evidence may be unspecified, but malformed analytic geometry fails',()=>{
  const a=drawing([circle()],{hiddenComplete:false});
  const b=drawing([circle(),circle({kind:'hidden',radius:1})]);
  assert.equal(compareProjection(a,b,strict).passed,true);
  const bad=compare([circle()],[circle({radius:NaN})]);
  assert.equal(bad.passed,false);
  assert.equal(bad.curves.invalid.length,1);
});

test('noncircular display samples are compared with a bidirectional distance check',()=>{
  const a={kind:'edge',geometry:'BSPLINE_CURVE',points:[[0,0],[1,1],[2,0]]};
  const b={...a,points:[[2,0],[1.5,.5],[1,1],[0,0]]};
  assert.equal(compare([a],[b]).passed,true);
  assert.equal(compare([a],[{...b,points:[[2,0],[1,.8],[0,0]]}]).passed,false);
});

test('audited cylinder, through bore, blind bore, cone and rounded corners retain curves through real STEP round trips',async()=>{
  const kernel=await loadKernel(),shapes=[];
  const own=shape=>{shapes.push(shape);return shape;};
  const stock=own(kernel.box([[0,10],[0,8],[0,6]]));
  const tool=own(kernel.makeCylinder(2,8,[4,4,-1]));
  const blindTool=own(kernel.makeCylinder(2,3,[4,4,4]));
  const section=own(r.makePolygon([[0,0,0],[5,0,0],[0,0,10]]));
  const cases=[
    ['cylinder',own(kernel.makeCylinder(2,6,[4,4,0])),24*Math.PI,2,[4,4],tau,1],
    ['through bore',own(stock.cut(tool)),480-24*Math.PI,2,[4,4],tau,1],
    ['blind bore',own(stock.cut(blindTool)),480-8*Math.PI,2,[4,4],tau,1],
    ['cone',own(r.revolution(section,[0,0,0],[0,0,1])),250*Math.PI/3,5,[0,0],tau,1],
    ['corner arcs',own(r.drawRoundedRectangle(8,6,1).sketchOnPlane('XY').extrude(4)),(44+Math.PI)*4,1,null,Math.PI/2,4]
  ];
  try{
    for(const [name,shape,volume,radius,center,sweep,count] of cases){
      const result=await verifyStep(kernel,shape);
      try{
        near(result.audit.volume,volume);
        assert.ok(result.roundTripChecks.every(check=>check.passed),name);
        const {top}=result.projections;
        if(name==='cylinder'||name==='cone')assert.equal(top.lines.length,0);
        const arcs=top.displayCurves.filter(curve=>curve.geometry==='CIRCLE');
        assert.equal(arcs.length,count,name);
        for(const arc of arcs){
          assert.equal(arc.kind,'edge');
          near(arc.radius,radius);near(arc.sweepAngle,sweep);
          if(center)assert.deepEqual(arc.center,center);
        }
        assert.equal(compareProjection(top,{...top,curves:[]},strict).passed,false,name);
        if(name.endsWith('bore')){
          const front=result.projections.front;
          assert.ok(front.displayCurves.some(curve=>curve.kind==='hidden'),name);
          const hiddenAsVisible={...front,curves:front.curves.map(curve=>({...curve,kind:'edge'}))};
          assert.ok(compareProjection(front,hiddenAsVisible,strict).curves.visibility.length>0);
        }
      }finally{result.readback.delete();}
    }
  }finally{shapes.reverse().forEach(shape=>shape.delete());}
});

test('the five audited planar controls still pass the shared STEP verifier',async()=>{
  const kernel=await loadKernel();
  const box=kernel.box([[0,10],[0,8],[0,6]]);
  const cube=kernel.box([[0,10],[0,10],[0,10]]);
  const overlapping=kernel.box([[5,15],[0,10],[0,10]]);
  const cases=[
    [box,480],[cube,1000],[cube.fuse(overlapping),1500],
    [cube.cut(overlapping),500],[cube.intersect(overlapping),500]
  ];
  try{
    for(const [shape,volume] of cases){
      const result=await verifyStep(kernel,shape);
      try{
        near(result.audit.volume,volume);
        assert.ok(result.roundTripChecks.every(check=>check.passed));
        assert.ok(Object.values(result.projections).every(view=>view.lines.length>0&&view.curves.length===0));
      }finally{result.readback.delete();}
    }
  }finally{for(const shape of [...cases.map(([shape])=>shape),overlapping])shape.delete();}
});
