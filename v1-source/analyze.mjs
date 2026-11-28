import {detect,ReconstructionEngine} from './engine.mjs';
import {reconstructRound,removeOutsideMarks} from './round.mjs';
import {reconstructBracket} from './bracket.mjs';
import {preparePhoto,straighten,removeDetachedStrokes} from './preprocess.mjs';
import {extractContour,contourCandidate} from './contour.mjs';
import {concaveSilhouetteCandidate} from './concave-silhouette.mjs';
import {auditProjection} from './projection.mjs';
import {applyManualEvidence,readManualLines,resolveManualLines} from './manual-lines.mjs';

export function analyzeViews(images,thresholds,progress=()=>{},alignment,options={}){
  const initialPreparation=options.enhanced?images.map((image,i)=>preparePhoto(image,thresholds[i])):null;
  const photograph=initialPreparation?.some(item=>item.photographic);
  const manualLines=readManualLines(options.manualLines);
  const hasEdits=manualLines.length>0;
  const engine=new ReconstructionEngine();
  const attempt=values=>{
    const overlays=[], errors=[];
    const cleaned=images.map((image,i)=>removeOutsideMarks(image,values[i]));
    cleaned.forEach((image,i)=>{
      try{overlays[i]=detect(image,values[i])}
      catch(e){errors.push((i?'俯视图':'主视图')+'：'+e.message)}
    });
    try{
      if(errors.length){
        const bracket=reconstructBracket(images,values);
        if(bracket)return bracket;
      }
      const candidates=reconstructRound(cleaned,values);
      if(candidates){
        if(alignment&&(alignment.scale!==1||alignment.offset!==0))throw Error('圆柱和圆孔由圆线自动对齐。请把宽度重置为 100%、中心重置为 0%。');
        return {overlays:candidates[0].roundObservation,candidates};
      }
      if(errors.length)throw Error(errors.join('\n'));
      return {overlays,candidates:[engine.reconstruct(...overlays,alignment)]};
    }catch(e){return {overlays,error:e.message}}
  };
  progress('正在检查轮廓和特征…');
  const first=hasEdits?{error:'正在准备手动补线坐标',overlays:[]}:attempt(thresholds);
  if(!first.error&&(!photograph||first.candidates?.[0]?.bracket)){
    if(!initialPreparation)return first;
    return {...first,photographicViews:initialPreparation.map(item=>item.photographic),
      diagnostics:initialPreparation.map(item=>item.image),
      diagnosticThresholds:initialPreparation.map((item,i)=>item.binary?128:thresholds[i]),
      notes:[...new Set(initialPreparation.flatMap(item=>item.notes))]};
  }
  if(/过小或线条太淡/.test(first.error)){
    progress('线条偏淡，正在检查相邻阈值…');
    const raised=thresholds.map((threshold,i)=>first.overlays[i]?threshold:Math.min(225,threshold+22));
    if(raised.some((value,i)=>value!==thresholds[i])){
      const next=attempt(raised);
      if(!next.error)return {...next,thresholds:raised,
        photographicViews:initialPreparation?.map(item=>item.photographic)};
    }
  }
  if(!options.enhanced)return first;
  progress('正在自动消除阴影、分离图线和校正倾斜…');
  const prepared=initialPreparation;
  const isolated=prepared.map(item=>removeDetachedStrokes(item.image));
  const fixed=isolated.map(item=>straighten(item.image));
  const normalized=fixed.map(item=>item.image),transforms=fixed.map(item=>item.transform);
  const notes=[...new Set(prepared.flatMap(item=>item.notes))];
  const photographicViews=prepared.map(item=>item.photographic);
  if(isolated.some(item=>item.removed))notes.push('已排除主体外分离的直线杂边，保留主体内部实线、虚线和孔线');
  if(transforms.some(t=>t.sx||t.sy))notes.push('已按横竖图线自动校正轻度倾斜');
  const diagnostics=normalized.map(image=>({width:image.width,height:image.height,data:image.data}));
  const manualEvidence=resolveManualLines(manualLines,normalized,options.sourceMappings,transforms);
  const {contourImages:marked,solverImages}=applyManualEvidence(normalized,manualEvidence);
  const manual=manualEvidence.some(line=>line.constraintId);
  const context={transforms,diagnostics,notes,photographicViews,...(hasEdits?{manualEvidence}:{})};
  const solved=analyzeViews(normalized,[145,145],()=>{},alignment);
  if(!manual&&!solved.error)return {...solved,...context};
  if(!manual&&/孔径或孔位不符|距离外边缘过近|仅找到一侧孔线|左右端点偏离/.test(solved.error))return {...solved,...context,
    guidance:'已识别到明确的几何冲突，不能用外轮廓候选覆盖这个冲突。请核对两图是否属于同一零件及其方向。'};
  progress('正在求解组合轮廓并检查两个方向的回投影…');
  const overlays=[],failures=[];
  const contourDiagnostics={views:marked.map((_,i)=>({view:i?'俯视图':'主视图',repairs:[]}))};
  if(manual)notes.push('手动补线仅参与建模，回投影仍比对原始识别图线');
  const extract=(image,i,provisional=false)=>{
    const info=contourDiagnostics.views[i];
    try{
      const overlay=extractContour(image,{provisional});
      Object.assign(info,{repairs:[...overlay.contourRepairs,...manualMarks(i)],filled:overlay.filled,
        boundarySupport:overlay.boundarySupport,error:null});
      return {...overlay,manualConstraints:manualEvidence.filter(line=>line.view===i&&line.constraintId)};
    }catch(error){
      Object.assign(info,{repairs:[...(error.contourRepairs??[]),...manualMarks(i)],error:error.message});
      throw error;
    }
  };
  const manualMarks=i=>manualEvidence.filter(line=>line.view===i&&line.from&&line.semantic==='contour')
    .map(line=>({...line,kind:'manual',reason:'用户指定'}));
  marked.forEach((image,i)=>{
    try{overlays[i]=extract(image,i)}catch(e){failures.push((i?'俯视图':'主视图')+'：'+e.message)}
  });
  if(failures.some(message=>message.includes('轮廓缺口'))){
    const provisional=[];
    marked.forEach((image,i)=>{
      try{provisional[i]=extract(image,i,true)}catch{}
    });
    if(provisional.filter(Boolean).length===normalized.length){
      overlays.splice(0,overlays.length,...provisional);
      failures.length=0;
      if(provisional.some(view=>view.filled))notes.push('局部断线已插值构造候选；插值不是原图证据，候选需投影复核');
    }
  }
  if(!failures.length){
    try{
      if(alignment&&(Math.abs(alignment.scale-1)>.001||Math.abs(alignment.offset)>.001))throw Error('组合轮廓候选暂不支持手动缩放偏移，请重置微调后生成');
      let model;
      try{model=contourCandidate(...overlays)}
      catch(error){
        if(error.section)contourDiagnostics.section=error.section;
        if(!/退化截面|不连通|回投影轮廓/.test(error.message))throw error;
        const fallback=contourDiagnostics.fallback={};
        try{model=concaveSilhouetteCandidate(marked[0],...overlays,fallback)}
        catch(fallbackError){fallback.reason=fallbackError.message;throw error}
        if(!model)throw error;
      }
      contourDiagnostics.minimumSections=model.evidence?.minimumSections;
      model.lineAudit=auditProjection(model,normalized,overlays);
      model.conflicts=model.lineAudit.flatMap(view=>view.conflicts);
      overlays.forEach((overlay,i)=>overlay.unresolved=model.lineAudit[i].unresolved);
      return {overlays,candidates:[model],...context,ruleConflict:solved.error,contourDiagnostics,manual,
        ...(manual?{solverImages,baselineCandidates:solved.candidates??[]}: {})};
    }catch(e){failures.push(e.message)}
  }
  return {overlays,...context,contourDiagnostics,error:failures.join('\n'),failureStage:'contour',
    guidance:'自动处理后仍缺少可靠的闭合轮廓，未编造模型。请查看下方“识别检查”中的图线；若原图完整而提取图有缺失，可切换识别阈值。'};
}
