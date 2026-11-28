import {buildSweep} from './engine.mjs';
import {fitEnvelope} from './contour.mjs';
import {grooveProfile,slopeCombination} from './grooves.mjs';
import {undersideRelief} from './underside-relief.mjs';
import {conformSlabEdges} from './mesh-audit.mjs';

function profileObservations([front,top]){
  if(!front?.upper||!top?.upper)return null;
  return [front.upper,front.lower,top.upper,top.lower].map((rows,index)=>{
    const view=index<2?front:top;
    const span=view.r-view.l;
    return rows.map(y=>(index<2?view.b-y:y-view.t)/span);
  });
}

function classifyConflicts(checks){
  return checks.map(view=>({
    view:view.view,
    observedCoverage:view.observedCoverage,
    visibleCoverage:view.visibleCoverage,
    interiorCoverage:view.coverage,
    unmatchedPixels:view.missingPixels??view.missing.length,
    extraPixels:view.extraPixels??view.extra.length,
    unsupportedVisibleRun:view.unsupportedVisibleRun??0,
    unsupportedInputEdge:view.unsupportedInputEdge??false,
    visibilityConflicts:view.lineTypeConflicts,
    dashedOnVisible:view.dashedVisiblePixels,
    spans:view.conflictSpans??[]
  }));
}

function signature(model){
  return model.vertices.map(value=>Math.round(value*1e6)).join(',');
}

function signatureHash(signature){
  let hash=2166136261;
  for(let i=0;i<signature.length;i++)hash=Math.imul(hash^signature.charCodeAt(i),16777619);
  return (hash>>>0).toString(16).padStart(8,'0');
}

function sweep(type,profiles){
  const cuts=[...new Set([0,1,...profiles.flatMap(parts=>parts.map(([x])=>x))])].sort((a,b)=>a-b);
  const {vertices,indices}=buildSweep(profiles,cuts);
  return {...conformSlabEdges(vertices,indices),type,profiles};
}

export function recordGeometryChange(parent,item,operation,passes,started){
  const {model,meshAudit,viewChecks}=item;
  return {operation,beforeId:signatureHash(signature(parent.model)),afterId:signatureHash(signature(model)),
    beforeProfiles:parent.model.profiles??null,afterProfiles:model.profiles??null,
    afterRelief:model.reliefParameters??null,cutPlan:model.cutPlan??null,
    rampParameters:model.rampParameters??null,
    beforeVolume:parent.meshAudit.signedVolume,afterVolume:meshAudit.signedVolume,
    beforeClosed:parent.meshAudit.closedOrientedTriangles,
    before:classifyConflicts(parent.viewChecks),after:classifyConflicts(viewChecks),
    closed:meshAudit.closedOrientedTriangles,accepted:meshAudit.closedOrientedTriangles&&viewChecks.every(passes),
    elapsedMs:Math.round(performance.now()-started)};
}

// Keep the exact inspected parent for mixed-constructor repairs. The same
// contours can produce different triangulations in different constructors.
export function withRepairHistory(parent,model,repair){
  const repairHistory=parent.meshAudit.closedOrientedTriangles?[
    ...(parent.model.repairHistory??[]),
    {mesh:{vertices:parent.model.vertices,indices:parent.model.indices,type:parent.model.type},checks:repair.before}
  ]:[];
  return {...model,repair,repairHistory};
}

export function repairProjection(inspected,overlays,inspect,passes,progress=()=>{}){
  const observations=profileObservations(overlays);
  if(!observations||inspected.some(item=>!item.model.approximate&&item.meshAudit.closedOrientedTriangles&&item.viewChecks.every(passes)))
    return {candidates:[],attempts:[]};
  const initial=inspected.find(item=>item.meshAudit.closedOrientedTriangles)??inspected[0];
  if(!initial||!initial.viewChecks.some(view=>view.missing.length||view.extra.length||view.dashedVisiblePixels))
    return {candidates:[],attempts:[]};
  const evidence=classifyConflicts(initial.viewChecks);
  const seen=new Set(inspected.map(({model})=>signature(model)));
  const candidates=[],attempts=[];
  const started=performance.now();
  const tolerances=overlays.map(view=>Math.max(2.2/(view.r-view.l),.006));
  const sweepWithUpper=(type,upper)=>{
    const remaining=initial.model.profiles?.slice(1)??observations.slice(1).map((values,index)=>
      fitEnvelope(values,tolerances[index===0?0:1]).map(([x,,a,b])=>[x,a,b]));
    return sweep(type,[upper,...remaining]);
  };
  const hypotheses=[
    {operation:'重建后伸台阶下方的斜面',construct:()=>undersideRelief(overlays)}
  ];
  if(evidence[0].unmatchedPixels||evidence[0].extraPixels){
    const upper=observations[0];
    const feature=grooveProfile(upper,tolerances[0])??slopeCombination(upper,tolerances[0]);
    if(feature)hypotheses.push({
      operation:feature.type.includes('槽')?'按主视图重拟合槽宽、槽深及位置':'按主视图重拟合斜面的起止高度',
      construct:()=>sweepWithUpper(feature.type,feature.parts)
    });
    hypotheses.push({
      operation:'按主视图修正单斜面的方向和高度',
      construct:()=>{
        const parts=fitEnvelope(upper,tolerances[0]);
        if(parts.length!==1||Math.abs(parts[0][3]-parts[0][2])<=.06)return null;
        return sweepWithUpper('单斜面体',[[0,parts[0][2],parts[0][3]]]);
      }
    });
    hypotheses.push({
      operation:'按主视图重定位台阶分界',
      construct:()=>{
        const parts=fitEnvelope(upper,tolerances[0]);
        if(parts.length!==2||parts.some(([, ,a,b])=>Math.abs(a-b)>tolerances[0])||
          Math.abs(parts[0][3]-parts[1][2])<.08)return null;
        return sweepWithUpper('阶梯体',parts.map(([x,,a,b])=>[x,a,b]));
      }
    });
  }
  progress('正在按冲突图线修改候选实体，并重新核对投影…');
  for(let i=0;i<hypotheses.length&&i<5;i++){
    if(performance.now()-started>350)break;
    const {operation,construct,parent=initial}=hypotheses[i];
    try{
      const model=construct();
      if(!model)continue;
      const key=signature(model);
      if(seen.has(key))continue;
      seen.add(key);
      const item=inspect(model);
      const attempt=recordGeometryChange(parent,item,operation,passes,started);
      attempts.push(attempt);
      item.model=withRepairHistory(parent,item.model,attempt);
      candidates.push(item);
      if(!attempt.accepted&&parent===initial&&item.meshAudit.closedOrientedTriangles&&/^[UV] 形/.test(model.type)&&model.profiles){
        const [profile,...remaining]=model.profiles;
        const roof=Math.max(profile[0][1],profile.at(-1)[2]);
        const cavity=profile.filter(([,a,b])=>Math.min(a,b)<roof-tolerances[0]);
        const from=cavity[0]?.[0],last=profile.indexOf(cavity.at(-1));
        const to=profile[last+1]?.[0];
        const top=overlays[1],span=top.r-top.l;
        const boundaries=attempt.after[1].spans.filter(line=>line.kind==='unmatched-input'&&
          Math.abs(line.angleDegrees)>80&&line.length>span*.08).map(line=>
          ((line.from[0]+line.to[0])/2-top.l)/span);
        const findNear=x=>boundaries.filter(value=>Math.abs(value-x)<.06)
          .sort((a,b)=>Math.abs(a-x)-Math.abs(b-x))[0];
        const left=findNear(from),right=findNear(to);
        if(left>0&&right<1&&right-left>.12&&from>0&&to<1)hypotheses.push({
          operation:'依据俯视图剩余的两条槽边校正宽度和位置',parent:item,
          construct:()=>{
            const move=x=>x<from?x*left/from:x>to?right+(x-to)*(1-right)/(1-to):
              left+(x-from)*(right-left)/(to-from);
            return sweep(model.type,[profile.map(([x,a,b])=>[move(x),a,b]),...remaining]);
          }
        });
      }
    }catch(error){
      attempts.push({operation,beforeId:signatureHash(signature(parent.model)),before:classifyConflicts(parent.viewChecks),
        error:error.message,accepted:false});
    }
  }
  return {candidates,attempts};
}
