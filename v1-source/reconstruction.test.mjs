import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeVerified,projectionChecksPass} from './verified.mjs';
import {ReconstructionEngine} from './engine.mjs';
import {auditMesh} from './mesh-audit.mjs';
import {contourCandidate,extractContour,fitEnvelope} from './contour.mjs';
import {undersideRelief} from './underside-relief.mjs';
import {auditProjection} from './projection.mjs';
import {replayOrthogonal} from './orthogonal.mjs';

test('rectangular projections with different scales determine width, height and depth',()=>{
  function rectangleObservation(width,height){
    const segments=[[[0,0],[width,0]],[[0,height],[width,height]],[[0,0],[0,height]],[[width,0],[width,height]]];
    const horizontal=segments.filter(([a,b])=>a[1]===b[1]).sort(([a],[b])=>a[1]-b[1]);
    const [[left,top],[right]]=horizontal[0];
    const bottom=horizontal[1][0][1];
    return {l:left,r:right,t:top,b:bottom,
      upper:Array(right-left+1).fill(top),lower:Array(right-left+1).fill(bottom),transverse:[]};
  }
  const mesh=new ReconstructionEngine().reconstruct(rectangleObservation(200,80),rectangleObservation(125,90));
  const audit=auditMesh(mesh);
  assert.equal(mesh.type,'长方体');
  assert.ok(audit.closedOrientedTriangles);
  assert.ok(Math.abs(audit.signedVolume-(80/200)*(90/125))<1e-10);
});

test('a transverse stroke centers a thick step boundary in the other view',()=>{
  const columns=Array.from({length:201},(_,i)=>i);
  const front={l:0,r:200,t:20,b:72,upper:columns.map(()=>20),lower:columns.map(()=>72),transverse:[]};
  const top={l:0,r:200,t:30,b:170,upper:columns.map(x=>x<=57?30:135),lower:columns.map(()=>170),transverse:[]};
  const engine=new ReconstructionEngine();
  const outline=engine.reconstruct(front,top);
  const aligned=engine.reconstruct({...front,transverse:[.27,.275]},top);
  const expected=.2725;
  assert.ok(Math.abs(outline.profiles[2][1][0]-expected)>.01);
  assert.ok(Math.abs(aligned.profiles[2][1][0]-expected)<1e-10);
});

test('scattered boundary pixels do not split a supported underside slope into separate planes',()=>{
  const width=200;
  const series=fn=>Array.from({length:width+1},(_,i)=>fn(i));
  const floor=series(i=>150-.9*Math.max(0,Math.min(96,i-60)));
  for(const x of [78,102,127,142])floor[x]+=4;
  assert.ok(fitEnvelope(floor.map(y=>(150-y)/width),2.2/width).length>3);
  const model=undersideRelief([
    {l:0,r:width,t:15,b:150,lower:floor,upper:series(()=>15)},
    {l:0,r:width,t:20,b:135,upper:series(i=>i<60?52:i<127?88:20),lower:series(()=>135)}
  ]);
  assert.ok(model);
  assert.equal(auditMesh(model).closedOrientedTriangles,true);
});

function drawing(kind, scale) {
  const width=220*scale,height=170*scale;
  const data=new Uint8ClampedArray(width*height*4).fill(255);
  function line(x,y,xx,yy,dashed=false) {
    const length=Math.max(Math.abs(xx-x),Math.abs(yy-y))*scale;
    for (let i=0;i<=length;i++) {
      if (dashed && i%(12*scale)>=7*scale) continue;
      const px=Math.round(x*scale+(xx-x)*scale*i/length);
      const py=Math.round(y*scale+(yy-y)*scale*i/length);
      for(let offset=0;offset<scale;offset++) {
        const p=(py*width+px+(x===xx?offset:offset*width))*4;
        data.fill(0,p,p+3);
      }
    }
  }
  function rectangle(x,y,xx,yy) {
    line(x,y,xx,y);line(x,yy,xx,yy);line(x,y,x,yy);line(xx,y,xx,yy);
  }
  if(kind.startsWith('notched-silhouette-')){
    const outline=kind.endsWith('front')?
      [[30,135],[53,94],[150,94],[80,45],[110,8],[190,135]]:
      [[30,76],[110,12],[190,76],[110,140]];
    outline.forEach((point,i)=>line(...point,...outline[(i+1)%outline.length]));
    if(kind.endsWith('front'))line(110,94,110,135);
    else line(30,76,190,76,true);
  } else if(kind==='plan'){
    rectangle(25,24,195,144);
    rectangle(72,62,121,108);
  } else if(kind==='double-plan'){
    rectangle(25,24,195,144);
    rectangle(50,52,82,109);
    rectangle(120,66,154,120);
  } else if(kind==='rounded-pocket-plan'){
    rectangle(25,24,195,144);
    const outline=[[130,101],[75,101],[75,64],[130,64]].flatMap(([x,y],corner)=>
      Array.from({length:13},(_,i)=>{
        const a=(corner+i/12)*Math.PI/2;
        return [Math.round(x+13*Math.cos(a)),Math.round(y+13*Math.sin(a))];
      }));
    outline.forEach(([x,y],i)=>{
      const [xx,yy]=outline[(i+1)%outline.length];
      if(x!==xx||y!==yy)line(x,y,xx,yy);
    });
  } else if(kind.startsWith('rounded-pocket-front')){
    rectangle(25,30,195,130);
    if(!kind.endsWith('missing')){
      line(62,66,143,66,!kind.endsWith('solid'));
      line(62,30,62,66,true);line(143,30,143,66,true);
    }
  } else if(kind==='pocket-plan'){
    rectangle(25,10,195,164);
    rectangle(38,38,135,113);
  } else if(kind==='pocket-solid'){
    rectangle(25,30,195,100);
    line(38,30,38,81);line(38,81,135,81);line(135,81,135,30);
  } else if(kind==='offset-step-front'||kind==='offset-step-plan'){
    const step=kind==='offset-step-front'?105:135;
    const outline=[[25,68],[step,68],[step,28],[195,28],[195,140],[25,140]];
    outline.forEach((point,i)=>line(...point,...outline[(i+1)%outline.length]));
    if(kind==='offset-step-front')line(46,115,154,115);
  } else if(kind==='center-ramp-front'){
    const outline=[[25,82],[81,82],[151,40],[195,40],[195,140],[25,140]];
    outline.forEach((point,i)=>line(...point,...outline[(i+1)%outline.length]));
    line(25,110,151,110);line(151,40,151,110);
  } else if(kind.startsWith('center-ramp-plan')){
    rectangle(25,24,195,144);
    line(151,24,151,144);line(25,64,151,64);line(25,104,151,104);
    if(kind==='center-ramp-plan')line(81,64,81,104);
  } else if(kind==='rounded-slot-plan'){
    rectangle(25,24,195,144);
    const outline=[142,80].flatMap((center,side)=>Array.from({length:17},(_,i)=>{
      const angle=(side-.5+i/16)*Math.PI;
      return [Math.round(center+20*Math.cos(angle)),Math.round(84+20*Math.sin(angle))];
    }));
    outline.forEach(([x,y],i)=>{
      const [xx,yy]=outline[(i+1)%outline.length];
      if(x!==xx||y!==yy)line(x,y,xx,yy);
    });
  } else if(kind.startsWith('rounded-slot-front')){
    rectangle(25,30,195,130);
    for(const x of [60,162])line(x,30,x,kind.endsWith('blind')?78:130,!kind.endsWith('solid'));
  } else if(kind==='chamfer-plan'){
    const corners=[[25,54],[51,28],[169,28],[195,54],[195,118],[169,144],[51,144],[25,118]];
    corners.forEach((point,i)=>line(...point,...corners[(i+1)%corners.length]));
  } else if(kind.startsWith('chamfer-front')){
    rectangle(25,32,195,126);
    line(51,32,51,126);
    if(kind==='chamfer-front')line(169,32,169,126);
    if(kind==='chamfer-front-dashed')line(169,32,169,126,true);
    if(kind==='chamfer-front-short')line(169,32,169,52);
  } else if(kind.startsWith('corner-')){
    rectangle(25,24,195,144);
    if(kind==='corner-front')line(114,24,195,83);
    else if(kind==='corner-top')line(114,144,195,101);
    else line(147,144,195,101);
  } else {
    rectangle(25,30,195,130);
    if(kind==='box')return {width,height,data};
    if(kind==='double-hidden'){
      for(const x of [50,82,120,154])line(x,30,x,130,true);
    } else {
      const end=kind==='blind'?87:130;
      line(72,30,72,end,kind!=='solid');
      const right=kind==='shifted'?145:121;
      line(right,30,right,end,kind!=='solid');
      if(kind==='blind')line(72,end,right,end,true);
    }
  }
  return {width,height,data};
}

test('an approximate sweep with split slab edges gets a closed diagnostic preview',()=>{
  const images=['offset-step-front','offset-step-plan'].map(kind=>drawing(kind,1));
  const shell=contourCandidate(...images.map(extractContour));
  const before=auditMesh(shell);
  assert.ok(before.boundaryEdges>0);
  const result=analyzeVerified(images,[145,145]);
  const preview=result.studyCandidate;
  assert.equal(preview?.assessment,'unverified-preview',JSON.stringify({error:result.error,candidates:result.candidates?.map(c=>c.type)}));
  assert.ok(preview?.approximate);
  assert.ok(preview.meshAudit.closedOrientedTriangles);
  assert.ok(Math.abs(preview.meshAudit.signedVolume-before.signedVolume)<1e-8);
  assert.ok(result.viewChecks.some(view=>view.missingPixels||view.extraPixels));
});

test('a central ramp and end step explain both drawings with a closed solid',()=>{
  const front=drawing('center-ramp-front',1);
  const result=analyzeVerified([front,drawing('center-ramp-plan',1)],[145,145]);
  const model=result.candidates?.find(candidate=>candidate.rampParameters);
  assert.ok(model?.verified,result.error);
  const volume=(126*120*30+40*(56*28+70*(28+70)/2)+44*120*100)/170**3;
  assert.ok(Math.abs(model.meshAudit.signedVolume-volume)/volume<.04);
  assert.ok(model.repair.accepted);
  const missing=analyzeVerified([front,drawing('center-ramp-plan-missing',1)],[145,145]);
  assert.ok(!missing.candidates?.some(candidate=>candidate.rampParameters));
});

test('a horizontal rounded through slot matches its two hidden tangents and analytical volume',()=>{
  const result=analyzeVerified([drawing('rounded-slot-front',1),drawing('rounded-slot-plan',1)],[145,145]);
  const model=result.candidates?.find(item=>item.type==='圆头贯通槽');
  assert.ok(model?.verified,result.error??result.candidates?.map(item=>`${item.type} ${item.assessment}`).join(', '));
  const expected=(170*120-(62*40+Math.PI*20**2))*100/170**3;
  assert.ok(Math.abs(model.meshAudit.signedVolume-expected)/expected<.025);
});

for(const variant of ['blind','solid']){
  test('a rounded through slot requires full-height hidden tangents: '+variant,()=>{
    const result=analyzeVerified([drawing('rounded-slot-front-'+variant,1),drawing('rounded-slot-plan',1)],[145,145]);
    assert.ok(!result.candidates?.some(model=>model.verified&&model.slot));
  });
}

test('a long unexplained input stroke cannot pass on aggregate coverage alone',()=>{
  const front=drawing('box',1),top=drawing('box',1);
  const base=analyzeVerified([front,top],[145,145]);
  const model={...base.candidates[0],orthogonal:true};
  for(let x=87;x<=122;x++){
    const p=(23*front.width+x)*4;
    front.data.fill(0,p,p+3);
  }
  const [check]=auditProjection(model,[front,top],base.overlays);
  assert.ok(projectionChecksPass({...check,unsupportedInputEdge:false}));
  assert.equal(check.unsupportedInputEdge,true);
  assert.equal(projectionChecksPass(check),false);
});

test('a chamfered vertical prism recovers the measured area and height',()=>{
  const result=analyzeVerified([drawing('chamfer-front',1),drawing('chamfer-plan',1)],[145,145]);
  const model=result.candidates?.find(model=>model.type==='竖棱倒角体');
  assert.ok(model?.verified,result.error);
  const volume=(170*116-2*26**2)*94/170**3;
  assert.ok(Math.abs(model.meshAudit.signedVolume-volume)/volume<.04);
});

for(const variant of ['missing','dashed','short']){
  test('chamfer evidence must support each full-height visible crease: '+variant,()=>{
    const result=analyzeVerified([drawing('chamfer-front-'+variant,1),drawing('chamfer-plan',1)],[145,145]);
    assert.ok(!result.candidates?.some(model=>model.verified&&model.type==='竖棱倒角体'));
  });
}

for(const scale of [1,2]){
  test('high aggregate coverage cannot hide a missing continuous pocket edge at scale '+scale,()=>{
    const result=analyzeVerified([drawing('pocket-solid',scale),drawing('pocket-plan',scale)],[145,145]);
    const localConflict=result.rejectedCandidates?.find(({model,viewChecks})=>model.orthogonal&&viewChecks.every(view=>
      projectionChecksPass({...view,unsupportedVisibleEdge:false})));
    assert.ok(localConflict,'expected a candidate that would pass the aggregate checks');
    assert.equal(localConflict.viewChecks[1].unsupportedVisibleEdge,true);
    assert.equal(result.candidates,undefined);
    assert.match(result.error,/连续的可见棱线/);
  });
}

for(const mirror of [false,true]){
  test('two oblique diagonals determine a clipped corner with the expected volume, mirrored='+mirror,()=>{
    const images=['corner-front','corner-top'].map(kind=>drawing(kind,1));
    if(mirror)for(const {width,height,data} of images){
      const source=data.slice();
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const offset=(y*width+width-1-x)*4;
        data.set(source.subarray(offset,offset+4),(y*width+x)*4);
      }
    }
    const result=analyzeVerified(images,[145,145]);
    const model=result.candidates?.find(model=>model.type==='双视图斜切角');
    assert.ok(model?.verified,result.error);
    const expected=(170*120**2-81*59*43/6)/170**3;
    assert.ok(Math.abs(model.meshAudit.signedVolume-expected)<.008);
    assert.ok(model.viewChecks.every(view=>view.observedCoverage>=.98&&view.visibleCoverage>=.98));
  });
}

test('two corner diagonals with incompatible starting positions do not define a common plane',()=>{
  const result=analyzeVerified([drawing('corner-front',1),drawing('corner-shifted',1)],[145,145]);
  assert.equal(result.candidates,undefined);
});

for(const [front,top,removed] of [
  ['blind','plan',49*46*57],
  ['double-hidden','double-plan',(32*57+34*54)*100],
]){
  test('rectangular material removal matches an independently specified volume: '+front,()=>{
    const result=analyzeVerified([drawing(front,1),drawing(top,1)],[145,145]);
    const model=result.candidates?.find(model=>model.orthogonal);
    assert.ok(model?.verified,result.error);
    assert.ok(Math.abs(model.meshAudit.signedVolume-(170*120*100-removed)/170**3)<.008);
    const repair=model.repair;
    assert.ok(repair.accepted);
    assert.notEqual(repair.beforeId,repair.afterId);
    assert.ok(repair.afterVolume<repair.beforeVolume);
    assert.deepEqual(replayOrthogonal(repair.cutPlan).vertices,model.vertices);
    if(front==='double-hidden'){
      assert.equal(repair.steps.length,2);
      assert.equal(repair.steps[0].afterId,repair.steps[1].beforeId);
      assert.equal(repair.steps[1].afterId,repair.afterId);
    }
  });
}

for(const scale of [1,2]){
  test('two-view rectangular bore preserves projected tangents and true solid volume at scale '+scale,()=>{
    const result=analyzeVerified([drawing('hidden',scale),drawing('plan',scale)],[145,145]);
    const model=result.candidates?.find(model=>model.type==='正交切槽与台阶组合体');
    assert.ok(model?.verified,result.error);
    const expected=(170*120-49*46)*100/170**3;
    assert.ok(Math.abs(model.meshAudit.signedVolume-expected)<.012);
    assert.ok(model.viewChecks[0].lineEvidence.filter(line=>line.occluded&&line.type==='dashed').length>=2);
  });
}

for(const front of ['solid','shifted']){
  test('a conflicting rectangular bore projection is rejected: '+front,()=>{
    const result=analyzeVerified([drawing(front,1),drawing('plan',1)],[145,145]);
    assert.equal(result.candidates,undefined);
  });
}


test('rounded blind pocket uses the visible opening and hidden floor depth',()=>{
  const plan=drawing('rounded-pocket-plan',2);
  const result=analyzeVerified([drawing('rounded-pocket-front',2),plan],[145,145]);
  const model=result.candidates?.find(item=>item.pocket);
  assert.ok(model?.verified,result.error??result.candidates?.map(item=>item.type).join(', '));
  const expected=(170*120*100-(81*63-(4-Math.PI)*13**2)*36)/170**3;
  assert.ok(Math.abs(model.meshAudit.signedVolume-expected)/expected<.025);
  for(const variant of ['missing','solid']){
    const inconsistent=analyzeVerified([drawing('rounded-pocket-front-'+variant,2),plan],[145,145]);
    assert.ok(!inconsistent.candidates?.some(item=>item.pocket&&item.verified),variant);
  }
});


test('a notched elevation and a pointed plan produce a closed study candidate',()=>{
  const images=['front','top'].map(side=>drawing('notched-silhouette-'+side,2));
  const result=analyzeVerified(images,[145,145]);
  const model=result.studyCandidate??result.candidates?.[0];
  assert.equal(model?.type,'凹形轮廓候选');
  assert.equal(model.verified,false);
  assert.ok(model.meshAudit.closedOrientedTriangles);
  assert.ok(result.overlays[1].tips.every(Number.isFinite));
  assert.ok(result.viewChecks.some(view=>view.missingPixels>0));
});
