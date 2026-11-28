import {auditMesh,conformSlabEdges} from './mesh-audit.mjs';
import {analyzeViews} from './analyze.mjs';
import {auditProjection} from './projection.mjs';
import {confirmsRoundedSlot,reconstructRoundedSlot,reconstructRoundedPocket,removeOutsideMarks} from './round.mjs';
import {rampPlatform} from './ramp-step.mjs';
import {orthogonalCandidates,replayOrthogonal} from './orthogonal.mjs';
import {obliqueCorner} from './oblique-corner.mjs';
import {chamferedPrism,confirmsChamferCreases} from './chamfered-prism.mjs';
import {recordGeometryChange,repairProjection,withRepairHistory} from './repair-projection.mjs';
import {centerRamp} from './center-ramp.mjs';
import {manualPixels} from './manual-lines.mjs';
import {manualSketchDiagnostics} from './manual-sketch.mjs';

export function analyzeVerified(images,thresholds,progress=()=>{},alignment,manualLines,sourceMappings){
  const {solverImages,baselineCandidates,...result}=analyzeViews(images,thresholds,progress,alignment,
    {enhanced:true,manualLines,sourceMappings});
  if(result.manualEvidence?.length)result.sketchDiagnostics=manualSketchDiagnostics(result.manualEvidence);
  if(!result.candidates?.length)return result;
  progress('正在核对主视图和俯视图的可见棱线与虚线…');
  const levels=result.diagnosticThresholds??(result.diagnostics?[128,128]:result.thresholds??thresholds);
  const inputs=(result.diagnostics??images).map((image,i)=>removeOutsideMarks(image,levels[i]));
  const auditOptions={thresholds:levels,alignment,photographicViews:result.photographicViews};
  function inspect(model){
    let meshAudit=auditMesh(model);
    // Repair only subdivisions along sweep planes. Use the repaired mesh
    // only if it closes the boundary and retains the same solid volume.
    if(meshAudit.boundaryEdges&&(model.approximate||model.profiles||model.type==='斜坡与后侧平台组合体')){
      const mesh=conformSlabEdges(model.vertices,model.indices);
      const repaired=auditMesh(mesh);
      if(repaired.closedOrientedTriangles&&Math.abs(meshAudit.signedVolume-repaired.signedVolume)<1e-8){
        model={...model,...mesh};
        meshAudit=repaired;
      }
    }
    return {model,meshAudit,viewChecks:auditProjection(model,inputs,result.overlays,auditOptions)};
  }
  const inspected=result.candidates.map(inspect);
  const passes=projectionChecksPass;
  if(result.manual){
    const tracks=result.overlays.map(()=>[]);
    const canTry=!alignment||alignment.scale===1&&alignment.offset===0;
    for(const line of result.manualEvidence){
      if(!line.constraintId)continue;
      if(line.semantic==='contour'){line.consumer='contour';continue}
      const [dx,dy]=line.to.map((v,i)=>Math.abs(v-line.from[i]));
      const vertical=dy>dx,axis=vertical?1:0,cross=1-axis;
      const view=result.overlays[line.view];
      const inside=manualPixels(line).every(([x,y])=>
        x>=view.l&&x<=view.r&&y>=view.upper[x-view.l]-2&&y<=view.lower[x-view.l]+2);
      if(!canTry||Math.min(dx,dy)>2||Math.max(dx,dy)<8||!inside){
        line.status='unsupported-geometry';continue;
      }
      line.consumer='orthogonal';
      tracks[line.view].push({vertical,type:line.lineType,
        fixed:(line.from[cross]+line.to[cross])/2,
        start:Math.min(line.from[axis],line.to[axis]),end:Math.max(line.from[axis],line.to[axis])});
    }
    if(tracks.some(items=>items.length)){
      const alternatives=orthogonalCandidates(inputs,result.overlays,levels,tracks);
      for(const model of alternatives)inspected.push(inspect({...model,approximate:true,manualConstrained:true}));
    }
    // Keep existing geometry available when an edit merely explains one of its edges.
    for(const model of baselineCandidates)inspected.push(inspect(model));
    const hasInternal=tracks.some(items=>items.length);
    for(const item of inspected){
      const checks=hasInternal?auditProjection(item.model,solverImages,result.overlays,{...auditOptions,thresholds:[128,128]}):item.viewChecks;
      item.manualMatches=result.manualEvidence.filter(line=>{
        if(!line.consumer)return false;
        const points=checks[line.view][line.semantic==='hidden'?'hiddenPoints':'visiblePoints'];
        const width=inputs[line.view].width;
        const pixels=new Set(points.map(([x,y])=>y*width+x));
        const samples=manualPixels(line);
        const hits=samples.filter(([x,y])=>[-2,-1,0,1,2].some(dy=>[-2,-1,0,1,2].some(dx=>
          x+dx>=0&&x+dx<width&&pixels.has((y+dy)*width+x+dx)))).length;
        return hits/samples.length>=.85;
      }).map(line=>line.constraintId);
      item.model={...item.model,manualConstraintMatches:item.manualMatches};
    }
    for(const line of result.manualEvidence)if(line.consumer){
      line.matchedCandidates=inspected.filter(item=>item.manualMatches.includes(line.constraintId)).map(item=>item.model.type);
    }
  }
  if(!result.manual&&result.candidates[0].approximate){
    try{
      const model=rampPlatform(inputs,result.overlays);
      if(model)inspected.push(inspect(model));
    }catch(error){if(!/平台边界|轮廓|截面/.test(error.message))throw error}
  }
  const defaultAlignment=!result.manual&&(!alignment||alignment.scale===1&&alignment.offset===0);
  const repair=defaultAlignment?repairProjection(inspected,result.overlays,inspect,passes,progress):{candidates:[],attempts:[]};
  inspected.push(...repair.candidates);
  const needsAlternative=()=>defaultAlignment&&!inspected.some(({model,meshAudit,viewChecks})=>
    !model.approximate&&meshAudit.closedOrientedTriangles&&viewChecks.every(passes));
  if(needsAlternative()){
    const started=performance.now();
    try{
      const model=centerRamp(inputs,result.overlays,levels);
      if(model){
        const item=inspect(model);
        const change=recordGeometryChange(inspected[0],item,'依据两视图重建中部斜台与端部台阶',passes,started);
        repair.attempts.push(change);
        if(item.meshAudit.closedOrientedTriangles){
          item.model=withRepairHistory(inspected[0],item.model,change);
          inspected.push(item);
        }
      }
    }catch(error){if(!/轮廓|截面|边界|连通/.test(error.message))throw error}
  }
  if(needsAlternative()){
    const pocket=reconstructRoundedPocket(inputs,levels);
    if(pocket){
      const item=inspect(pocket);
      if(item.meshAudit.closedOrientedTriangles)inspected.push(item);
    }
    const slot=reconstructRoundedSlot(inputs,levels);
    if(slot){
      const item=inspect(slot);
      if(item.meshAudit.closedOrientedTriangles&&confirmsRoundedSlot(item.viewChecks[0],result.overlays[0]))inspected.push(item);
    }
  }
  if(needsAlternative()){
    try{
      const prism=chamferedPrism(result.overlays);
      if(prism){
        const item=inspect(prism);
        if(item.meshAudit.closedOrientedTriangles&&confirmsChamferCreases(prism,item.viewChecks[0],result.overlays[0]))
          inspected.push(item);
      }
    }catch(error){if(!/轮廓|截面|边界|连通/.test(error.message))throw error}
    const corner=obliqueCorner(inputs,result.overlays,levels);
    if(corner){
      const item=inspect(corner);
      if(item.meshAudit.closedOrientedTriangles)inspected.push(item);
    }
    progress('正在用两图的线型和对应位置求解矩形槽与台阶…');
    const started=performance.now();
    const orthogonal=orthogonalCandidates(inputs,result.overlays,levels);
    const hull=orthogonal.length?inspect(replayOrthogonal({...orthogonal[0].cutPlan,boxes:[]})):null;
    const firstCuts=new Map();
    for(const model of orthogonal){
      const item=inspect(model);
      const operation='按两视图的实线和虚线试切矩形区域';
      const attempt=recordGeometryChange(hull,item,operation,passes,started);
      if(model.cutPlan.boxes.length===2){
        const [first]=model.cutPlan.boxes,key=first.join(',');
        if(!firstCuts.has(key))firstCuts.set(key,inspect(replayOrthogonal({...model.cutPlan,boxes:[first]})));
        const intermediate=firstCuts.get(key);
        attempt.steps=[recordGeometryChange(hull,intermediate,'试切第一个矩形区域',passes,started),
          recordGeometryChange(intermediate,item,'试切第二个矩形区域',passes,started)];
      }
      repair.attempts.push(attempt);
      if(!hull.viewChecks.every(passes))item.model={...item.model,repair:attempt};
      if(item.meshAudit.closedOrientedTriangles)inspected.push(item);
    }
  }
  const score=item=>item.viewChecks.reduce((sum,view)=>sum+view.observedCoverage+view.visibleCoverage+(view.coverage??1),0);
  if(result.candidates[0].approximate)inspected.sort((a,b)=>score(b)-score(a));
  const required=(result.manualEvidence??[]).filter(line=>line.constraintId);
  const passing=inspected.filter(item=>item.viewChecks.every(passes)&&
    (!required.length||required.every(line=>item.manualMatches?.includes(line.constraintId))));
  const closed=passing.filter(({meshAudit})=>meshAudit.closedOrientedTriangles);
  const structured=closed.filter(({model})=>!model.approximate);
  const selected=structured.length?structured:closed;
  const candidates=selected.slice(0,3).map(({model,viewChecks,meshAudit})=>{
    const assessment=model.manualConstrained?'unverified-preview':model.approximate?'outline-only':selected.length>1?'ambiguous':
      model.bracket?'structure-uncertain':'projection-matched';
    return {...model,assessment,verified:assessment==='projection-matched'&&meshAudit.closedOrientedTriangles,
      meshAudit,viewChecks};
  });
  const bracketStudy=!candidates.length&&inspected.find(({model,meshAudit,viewChecks:checks})=>model.bracket&&meshAudit.closedOrientedTriangles&&
    checks.every(view=>view.visibleCoverage>=.94&&view.observedCoverage>=.80&&view.dashedVisiblePixels===0));
  const study=candidates.length?undefined:bracketStudy??inspected.filter(({meshAudit})=>meshAudit.closedOrientedTriangles)
    .sort((a,b)=>(b.manualMatches?.length??0)-(a.manualMatches?.length??0)||score(b)-score(a))[0];
  const viewChecks=candidates[0]?.viewChecks??study?.viewChecks??inspected[0].viewChecks;
  const diagnostics=inputs.map((image,i)=>{
    const threshold=levels[i];
    const data=new Uint8ClampedArray(image.data.length).fill(255);
    for(let p=0;p<data.length;p+=4){
      if(image.data[p+3]>100&&image.data[p]*.299+image.data[p+1]*.587+image.data[p+2]*.114<threshold)data.fill(0,p,p+3);
    }
    return {width:image.width,height:image.height,data};
  });
  const overlays=result.overlays.map((overlay,i)=>({...overlay,unresolved:viewChecks[i].missing,extra:viewChecks[i].extra}));
  if(candidates.length)return {...result,candidates,overlays,diagnostics,viewChecks,repairAttempts:repair.attempts};
  const conflicts=viewChecks.filter(view=>!passes(view)).map(view=>{
    const percent=value=>Math.round(value*100)+'%';
    const reason=view.unsupportedVisibleEdge?'，模型多出一段连续的可见棱线':
      view.unsupportedInputEdge?'，图中有一段连续实线未被模型解释':
      view.lineTypeConflicts>=12||view.dashedVisiblePixels>=12?'，部分图线与模型的遮挡关系不符':'';
    return `${view.view}投影不符（原图图线覆盖 ${percent(view.observedCoverage)}，可见棱线吻合 ${percent(view.visibleCoverage)}${reason}）`;
  });
  const studyCandidate=study?{...study.model,meshAudit:study.meshAudit,viewChecks:study.viewChecks,
    assessment:bracketStudy?'visible-study':'unverified-preview',verified:false}:undefined;
  const failureStage=passing.length?'mesh':'projection';
  const error=failureStage==='mesh'?'候选未通过核对。通过投影核对的候选网格未通过闭合和朝向检查。':
    '候选未通过核对。'+(conflicts.join('。')||(required.length?'现有候选未同时解释原图与补线约束':'投影证据不足'))+'。';
  return {...result,candidates:undefined,rejectedCandidates:inspected.map(({model,meshAudit,viewChecks:checks})=>({model,meshAudit,viewChecks:checks})),failureStage,overlays,diagnostics,viewChecks,error,
    repairAttempts:repair.attempts,studyCandidate,guidance:bracketStudy?'当前显示可见结构示意。孔的贯通情况和红色标出的图线还需核实。':
      study?'当前显示尚未验证通过的候选；请对照红色冲突线和蓝色多余投影线。':
      '展开「识别检查」可对照红色原图冲突线与蓝色多余投影线。若原图图线已提取完整，这道题超出了当前求解范围。'};
}

export function projectionChecksPass(view){
  return view.observedCoverage>=.93&&view.visibleCoverage>=.88&&view.dashedVisiblePixels<12&&
    view.lineTypeConflicts<12&&!view.unsupportedVisibleEdge&&!view.unsupportedInputEdge&&
    (view.coverage===null||view.coverage>=.88);
}
