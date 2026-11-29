import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confidenceLabel} from './confidence.mjs';
import {extractContour} from './contour.mjs';

test('unverified closed candidate has low confidence despite a strong visible outline',()=>{
  const label=confidenceLabel({assessment:'unverified-preview',meshAudit:{closedOrientedTriangles:true},
    viewChecks:[{view:'主视图',observedCoverage:.97,visibleCoverage:.99},
      {view:'俯视图',observedCoverage:.53,visibleCoverage:.88}]});
  assert.match(label,/可信度：低/);
  assert.match(label,/俯视图原图图线覆盖 53%/);
  assert.match(label,/不是三维答案正确概率/);
});

test('passing both projections has qualified confidence, not a certainty claim',()=>{
  const label=confidenceLabel({assessment:'projection-matched',meshAudit:{closedOrientedTriangles:true},
    viewChecks:[{view:'主视图',observedCoverage:.96,visibleCoverage:.95},
      {view:'俯视图',observedCoverage:.95,visibleCoverage:.94}]});
  assert.match(label,/可信度：较高/);
  assert.match(label,/隐藏结构仍可能有多解/);
});

test('a bounded interrupted outline may seed an explicitly provisional candidate',()=>{
  const width=124,height=72,data=new Uint8ClampedArray(width*height*4).fill(255);
  const ink=(x,y)=>{const p=(y*width+x)*4;data[p]=data[p+1]=data[p+2]=0};
  for(let x=10;x<=110;x++){
    if(x<49||x>60)ink(x,10);
    ink(x,60);
  }
  for(let y=10;y<=60;y++){ink(10,y);ink(110,y)}
  const image={width,height,data};
  assert.throws(()=>extractContour(image),/轮廓缺口/);
  const candidate=extractContour(image,{provisional:true});
  assert.ok(candidate.filled>=12);
  assert.ok(candidate.boundarySupport<.98);
});
