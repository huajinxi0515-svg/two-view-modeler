import assert from 'node:assert/strict';
import test from 'node:test';
import {loadKernel} from './kernel-node.mjs';
import {compareProjection} from './curve-projection.mjs';
import {reconstruct} from './reconstruct.mjs';
import {buildRoundPhoto,recognizeRoundPhotos,roundDrawing} from './round-photo.mjs';
import {verifyStep} from './step-projection.mjs';

import {recognizeFrustumSlot} from './frustum-slot-photo.mjs';
import {buildFrustumSlot} from './frustum-slot.mjs';

import {recognizeCrossBore} from './cross-bore-photo.mjs';
import {validateCrossBore} from './cross-bore.mjs';

const tolerance=.018;
const polygon=(l,t,r,b)=>[[l,t],[r,t],[r,b],[l,b],[l,t]];
const round=(x,y,r)=>Array.from({length:361},(_,i)=>[x+r*Math.cos(i*Math.PI/180),y+r*Math.sin(i*Math.PI/180)]);
const dashes=(x,start=50,number=5)=>Array.from({length:number},(_,i)=>[[x,start+i*18],[x,start+9+i*18]]);
const front=polygon(25,40,225,140),top=polygon(25,40,225,160);
const hole=round(90,93,16);
const hidden=[...dashes(74),...dashes(106)];

function image(paths,view,photographic=false){
  const width=258,height=204,data=new Uint8ClampedArray(width*height*4).fill(255);
  if(photographic)for(let i=0;i<width*height;i++)data.fill(181+Math.round(36*(i%width)/width),i*4,i*4+3);
  for(const path of paths)path.slice(1).forEach(([x1,y1],i)=>{
    const [x0,y0]=path[i],steps=Math.max(1,Math.ceil(Math.hypot(x1-x0,y1-y0)));
    for(let s=0;s<=steps;s++){
      const x=Math.round(x0+(x1-x0)*s/steps),y=Math.round(y0+(y1-y0)*s/steps);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
        const p=((y+dy)*width+x+dx)*4;
        data.set(photographic?[32,62,110]:[20,20,20],p);
      }
    }
  });
  return {image:{width,height,data},metadata:{view}};
}

const fixture=(profile,plan,{left,sharedPaper=false,photographic=false}={})=>({threshold:145,sharedPaper,views:[
  image(profile,'front',photographic),image(plan,'top',photographic),...(left?[image(left,'left',photographic)]:[])
]});
const cases={
  cylinder:fixture([front],[round(120,100,65)]),
  frustum:fixture([[[78,45],[162,45],[220,149],[20,149],[78,45]]],[round(124,102,74),round(124,102,31)]),
  through:fixture([front,...hidden],[top,hole]),
  tube:fixture([front,...dashes(95),...dashes(155)],[round(125,102,70),round(125,102,21)]),
  combination:fixture([[[25,90],[74,90],[74,40],[106,40],[106,90],[225,90],[225,140],[25,140],[25,90]],
    [[74,90],[106,90]]],[top,hole]),
  multiple:fixture([front,...hidden,...dashes(150),...dashes(186)],[top,hole,round(168,112,18)])
};

let geometry;
const kernel=()=>geometry??=loadKernel().then(kernel=>({kernel}));
const counts=check=>({view:check.view,pass:check.passed,bounds:check.bboxError,
  missing:check.missing,extra:check.extra,visibility:check.visibility,
  missingCurves:check.curves?.missing.length,extraCurves:check.curves?.extra.length});

for(const [category,input] of Object.entries(cases))test(category+' round photos reach precise CAD after raster recognition',async()=>{
  const plan=recognizeRoundPhotos(input,tolerance);
  assert.ok(plan?.params,JSON.stringify(plan?.diagnostics));
  const {kernel:cad}=await kernel(),body=buildRoundPhoto(cad,plan.params);
  try{
    const {audit,readback,projections,roundTripChecks}=await verifyStep(cad,body);
    try{
      assert.equal(audit.solids,1);
      assert.equal(roundTripChecks.length,3);
      assert.ok(roundTripChecks.every(check=>check.passed));
      const checks=plan.references.map(ref=>compareProjection(ref,roundDrawing(projections[ref.view]),tolerance));
      assert.ok(checks.every(check=>check.passed),JSON.stringify(checks.map(counts)));
      assert.equal(projections.top.displayCurves.length,['multiple','tube','frustum'].includes(category)?2:1);
      assert.equal(projections.top.lines.length,['cylinder','tube','frustum'].includes(category)?0:4);
      if(category==='tube'){
        assert.ok(plan.params.stock.round);
        assert.ok(plan.diagnostics.features[0].lineIds.includes('top:stock-rim'));
      }
    }finally{readback.delete();}
  }finally{body.delete();}
});

test('a circular stock with no wall evidence remains unresolved even with two concentric rims',()=>{
  const plan=recognizeRoundPhotos(fixture([front],[round(125,102,70),round(125,102,21)]),tolerance);
  assert.equal(plan.params,undefined);
  assert.equal(plan.diagnostics.depth.state,'unresolved');
  assert.equal(plan.diagnostics.hypotheses.length,2);
});

test('a circular mouth with no independent depth evidence cannot create a precise through or blind hole',async()=>{
  const input=fixture([front],[top,hole]);
  const result=recognizeRoundPhotos(input,tolerance);
  assert.match(result.diagnostics.reason,/孔深度待确认/);
  assert.deepEqual(result.diagnostics.hypotheses.map(item=>item.type),['through-bore','blind-bore']);
  assert.deepEqual(result.diagnostics.features[0].unresolved,['depth','through']);
  assert.equal(result.diagnostics.features[0].parameters.depth,undefined);
  const fallback=await reconstruct(input,async()=>{throw Error('exact CAD should not initialize');},()=>{});
  assert.ok(!fallback.candidates.some(candidate=>candidate.step||candidate.label.includes('盲孔')));
  assert.ok(fallback.candidates.every(candidate=>!candidate.exportable));
});

const floor=[[[74,100],[81,100]],[[87,100],[93,100]],[[99,100],[106,100]]];
const blindInput=()=>fixture([front,...dashes(74,50,3),...dashes(106,50,3),...floor],[top,hole]);

test('paired hidden walls plus a measured dashed floor build a blind bore and preserve three projections',async()=>{
  const input=blindInput();
  input.views[1].metadata.mapping={rasterToOriginal:[1,0,22,0,1,36,0,0,1]};
  const result=await reconstruct(input,kernel,()=>{});
  assert.equal(result.route,'round-photo',JSON.stringify(result.roundDiagnostics));
  const [solid]=result.candidates;
  assert.equal(solid.params.type,'blind-bore');
  assert.equal(solid.params.depthSource,'photo-floor');
  assert.ok(Math.abs(solid.params.depth-.3)<.012);
  assert.equal(solid.audit.solids,1);
  assert.ok(solid.roundTripChecks.every(check=>check.passed));
  assert.equal(solid.roundTripChecks.length,3);
  assert.ok(solid.checks.every(check=>check.passed));
  const feature=solid.features[0];
  assert.equal(feature.validation,'passed');
  assert.ok(feature.lineIds.includes('front:hole-floor'));
  const [rim]=feature.lines;
  assert.deepEqual(rim.originalPixels[0],rim.inputPixels[0].map((v,i)=>v+[22.5,36.5][i]));
});

test('user-supplied depth permits a measured mouth but cannot override opposing photo evidence',async()=>{
  const input={...fixture([front],[top,hole]),boreDepthFraction:.44};
  const result=await reconstruct(input,kernel,()=>{});
  assert.equal(result.route,'round-photo',JSON.stringify(result.roundDiagnostics));
  assert.equal(result.candidates[0].params.depthSource,'user');
  assert.equal(result.candidates[0].params.depth,result.candidates[0].params.stock.height*.44);
  for(const contradicts of [{...blindInput(),boreDepthFraction:.25},{...cases.through,boreDepthFraction:.5}]){
    const plan=recognizeRoundPhotos(contradicts,tolerance);
    assert.equal(plan.params,undefined);
    assert.match(plan.diagnostics.reason,/不一致/);
  }
});

test('two independent elevation depths that disagree block exact reconstruction',()=>{
  const left=polygon(25,40,145,140);
  const leftFloor=[[[62,117],[69,117]],[[75,117],[81,117]],[[87,117],[94,117]]];
  const conflicting=fixture([front,...dashes(74,50,3),...dashes(106,50,3),...floor],[top,hole],
    {left:[left,...dashes(62,50,4),...dashes(94,50,4),...leftFloor]});
  const result=recognizeRoundPhotos(conflicting,tolerance);
  assert.equal(result.params,undefined);
  assert.match(result.diagnostics.reason,/发生冲突/);
});

test('a proven drafting cross can extend beyond the circular rim without changing its radius',()=>{
  const intervals=[[-82,-63],[-56,-53],[-46,-27],[-20,-17],[-10,10],[17,20],[27,46],[53,56],[63,82]];
  const x=intervals.map(([a,b])=>[[120+a,100],[120+b,100]]);
  const y=intervals.map(([a,b])=>[[120,100+a],[120,100+b]]);
  const photo=fixture([front],[round(120,100,65),...x,...y]);
  const result=recognizeRoundPhotos(photo,tolerance);
  assert.equal(result?.params?.type,'cylinder',JSON.stringify(result?.diagnostics));
  assert.equal(result.diagnostics.features[0].basis.circle,'ring-with-drafting-axes');
  assert.ok(Math.abs(result.diagnostics.views.top.circles[0].rad-65)<1.5);
});

test('a red drafting cross can overlap real edges without erasing red profile boundaries',async()=>{
  const frontRect=polygon(50,40,190,140);
  const input=fixture([frontRect],[round(120,100,70)],{left:[frontRect]});
  const paint=(role,x,y,color)=>{
    const {data,width}=input.views.find(view=>view.metadata.view===role).image;
    data.set(color,(y*width+x)*4);
  };
  const red=[218,19,31];
  for(let y=40;y<=140;y++){
    for(const x of [49,50,51,189,190,191])paint('left',x,y,red);
  }
  for(const [role,min,max] of [['front',28,154],['top',17,183],['left',28,154]]){
    for(let y=min;y<=max;y++)if((y-min)%34<24)paint(role,120,y,red);
  }
  for(let x=36;x<=204;x++)if((x-36)%34<24)paint('top',x,100,red);
  const result=await reconstruct(input,kernel,()=>{});
  assert.equal(result.route,'round-photo',JSON.stringify(result.roundDiagnostics?.reason));
  assert.equal(result.candidates[0].checks.length,3);
  assert.ok(result.candidates[0].checks.every(check=>check.passed));
  assert.match(result.note,/左视图参与/);
});

test('blind floor, wrong tangents and solid strokes do not prove a through bore',()=>{
  for(const profile of [[front,...dashes(74,50,3),...dashes(106,50,3),[[74,112],[106,112]]],
    [front,...dashes(65),...dashes(117)],[front,[[74,40],[74,140]],[[106,40],[106,140]]]]){
    const result=recognizeRoundPhotos(fixture(profile,[top,hole]),tolerance);
    assert.equal(result?.params,undefined);
    assert.ok(result.diagnostics.reason);
  }
});

test('a supplied third view is checked and a different shared-paper diameter is refused',async()=>{
  const left=polygon(25,40,145,140);
  const inputs=fixture([front,...hidden],[top,hole],{left:[left,...dashes(62),...dashes(94)]});
  assert.equal(recognizeRoundPhotos(inputs,tolerance).references.length,3);
  const withLeft=await reconstruct(inputs,kernel,()=>{});
  assert.equal(withLeft.route,'round-photo',JSON.stringify(withLeft.roundDiagnostics?.checks?.map(counts)));
  assert.equal(withLeft.candidates[0].checks.find(check=>check.view==='left').passed,true);
  const changed=fixture([front,...hidden],[top,hole],{left:[polygon(25,40,164,140),...dashes(62),...dashes(94)]});
  const incompatible=await reconstruct(changed,kernel,()=>{});
  assert.ok(!incompatible.candidates.some(candidate=>candidate.step));
  assert.equal(incompatible.roundDiagnostics.checks.find(check=>check.view==='left').passed,false);
  assert.match(recognizeRoundPhotos({...cases.cylinder,sharedPaper:true},tolerance).diagnostics.reason,/共有宽度/);
});

test('recognized geometry is preserved across generated paper shade and photometric preprocessing',()=>{
  const result=recognizeRoundPhotos(fixture([front,...hidden],[top,hole],{photographic:true}),tolerance);
  assert.ok(result?.params,JSON.stringify(result?.diagnostics));
});

test('the normal reconstruction entry returns an exact cylinder and preserves its old closed mesh',async()=>{
  const result=await reconstruct(cases.cylinder,kernel,()=>{});
  assert.equal(result.route,'round-photo',JSON.stringify(result.roundDiagnostics));
  assert.equal(result.candidates[0].kind,'solid');
  assert.ok(result.candidates[0].step.size);
  assert.ok(result.candidates[1].label.includes('原网格'),result.candidates[1].label);
  assert.equal(result.candidates[1].exportable,true);
});

test('an unavailable STEP kernel preserves only the independently verified STL fallback',async()=>{
  const result=await reconstruct(cases.cylinder,async()=>{throw Error('无法启动精确内核');},()=>{});
  assert.equal(result.route,'legacy');
  assert.match(result.roundDiagnostics.reason,/无法启动精确内核/);
  assert.equal(result.candidates[0].kind,'mesh');
  assert.equal(result.candidates[0].exportable,true);
  assert.equal(result.candidates[0].step,undefined);
});

test('concentric rim evidence cannot override incompatible tapered elevation',()=>{
  const input=fixture([[[78,45],[162,45],[220,149],[20,149],[78,45]]],[round(124,102,74),round(124,102,40)]);
  const result=recognizeRoundPhotos(input,tolerance);
  assert.equal(result?.params,undefined);
  assert.match(result.diagnostics.reason,/直径比例/);
});

const uncutTop=(cx=125,cy=102)=>[round(cx,cy,72),round(cx,cy,37)];
const slotFront=[[53,149],[88,29],[113,29],[113,94],[137,94],[137,29],[162,29],[197,149],[53,149]];
const slotPhoto=()=>fixture([slotFront],uncutTop(),{sharedPaper:true});

test('frustum slot requires an open U profile and the two corresponding concentric rims', async()=>{
  const input=slotPhoto();
  const geometry=await reconstruct(input,kernel,()=>{});
  assert.equal(geometry.route,'frustum-slot-photo',JSON.stringify(geometry.error));
  const [candidate]=geometry.candidates;
  assert.equal(candidate.audit.solids,1);
  assert.ok(candidate.audit.valid&&candidate.step.size>0);
  assert.ok(candidate.checks.every(check=>check.passed));
  assert.ok(candidate.checks.find(check=>check.view==='top').additions>=4);
  assert.ok(candidate.roundTripChecks.every(({passed,tolerance})=>passed&&tolerance===1e-6));
  assert.ok(candidate.projections.left.lines.some(line=>line.kind==='hidden'));
  assert.ok(candidate.mesh.edgePositions.length>0&&candidate.mesh.edgePositions.length%6===0);
  assert.equal(candidate.mesh.normals.length,candidate.mesh.vertices.length);
});

test('flat U profile plus an outer circle without a measured inner rim fails before CAD',()=>{
  const input=fixture([slotFront],uncutTop().slice(0,1),{sharedPaper:true});
  const result=recognizeFrustumSlot(input,tolerance);
  assert.match(result?.error,/内圆/);
  assert.equal(result.params,undefined);
});

test('slot parameter edits change the solid and reject a floor or wall outside the stock', async()=>{
  const {kernel:cad}=await kernel();
  const original=recognizeFrustumSlot(slotPhoto(),tolerance).params;
  assert.ok(original);
  for(const edit of [{floor:original.height},{left:0.01},{topRadius:Number.NaN}])
    assert.throws(()=>buildFrustumSlot(cad,{...original,...edit}),/圆台高度/);
  const a=buildFrustumSlot(cad,original);
  const b=buildFrustumSlot(cad,{...original,floor:original.floor-.07});
  try{assert.ok(cad.check(b).valid&&cad.check(b).volume<cad.check(a).volume);}
  finally{b.delete();a.delete();}
});

const crossBoreFront=polygon(53,28,197,172);
const crossBoreOpening=polygon(89,40,161,112);
const taperedDashes=(a,b)=>Array.from({length:8},(_,i)=>{
  const at=f=>a.map((v,k)=>v+(b[k]-v)*f);
  return [at(i/8),at(Math.min(1,(i+.61)/8))];
});
const crossBoreInput=(rings=[72,26,58])=>fixture([crossBoreFront,crossBoreOpening,
  ...taperedDashes([67,28],[99,172]),...taperedDashes([183,28],[151,172])],
  rings.map(radius=>round(125,100,radius)),{sharedPaper:true});

test('the crossed bore keeps two true openings, hidden front slopes and STEP integrity',async()=>{
  const result=await reconstruct(crossBoreInput(),kernel,()=>{});
  assert.equal(result.route,'cross-bore-photo',JSON.stringify(result.error));
  const [candidate]=result.candidates;
  assert.equal(candidate.params.outerBottom,candidate.params.outerTop);
  assert.equal(candidate.params.depth,candidate.params.height);
  assert.equal(candidate.params.direction,'y');
  assert.ok(candidate.audit.valid&&candidate.audit.solids===1);
  assert.ok(candidate.checks.every(check=>check.passed));
  assert.ok(candidate.roundTripChecks.every(check=>check.passed));
  assert.equal(candidate.projections.front.lines.filter(l=>l.kind==='hidden').length,2);
  assert.equal(candidate.checks.find(check=>check.view==='top').matched,3);
  assert.ok(candidate.projections.left.lines.some(l=>l.kind==='hidden'));
});

test('the crossed bore asks for missing nested-rim evidence and rejects invalid cutter dimensions',()=>{
  assert.match(recognizeCrossBore(crossBoreInput([72,58]),tolerance)?.error,/三个同心圆/);
  const measured=recognizeCrossBore(crossBoreInput(),tolerance);
  assert.ok(measured?.params);
  assert.throws(()=>validateCrossBore({...measured.params,depth:2*measured.params.height}),/深度/);
  assert.throws(()=>validateCrossBore({...measured.params,width:1.5}),/方孔/);
});
