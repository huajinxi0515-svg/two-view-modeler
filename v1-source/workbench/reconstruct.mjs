import {recognizeTwoViews} from '../experiments/phase03-8/recognize.mjs';
import {buildGroove} from '../experiments/phase03-8/reconstruct.mjs';
import {joinAndClassify,vectorize} from '../experiments/phase03-8/vectorize.mjs';
import {recognize as recognizeCut} from '../experiments/phase03-7a/recognize.mjs';
import {cutPyramid} from '../experiments/phase03-7a/geometry.mjs';
import {meshDrawings} from '../experiments/phase03-6b/holdout-compare.mjs';
import {compareProjection} from './curve-projection.mjs';
import {directions,verifyStep} from './step-projection.mjs';
import {analyzeVerified,projectionChecksPass} from '../verified.mjs';
import {photoQuality} from '../photo.mjs';
import {sideBands} from './side-bands.mjs';
import {construct} from '../experiments/phase03-5a/construct.mjs';
import {orthographicProfiles,intersectProfiles} from './three-profiles.mjs';
import {buildRoundPhoto,recognizeRoundPhotos,roundDrawing} from './round-photo.mjs';

import {buildFrustumSlot} from './frustum-slot.mjs';
import {checkSlotPlan,recognizeFrustumSlot} from './frustum-slot-photo.mjs';

import {buildCrossBore} from './cross-bore.mjs';
import {checkCrossBorePlan,recognizeCrossBore} from './cross-bore-photo.mjs';

export {directions};
const tolerance=.018;
const visible=line=>line.kind==='outline'||line.kind==='edge';
const toViewer=positions=>{
  const result=[];
  for(let i=0;i<positions.length;i+=3)result.push(positions[i],positions[i+2],-positions[i+1]);
  return result;
};
const compact=({view,passed,missing,extra,visibility,curves,bboxError})=>({
  view,passed,missing:missing.length+(curves?.missing.length??0),
  extra:extra.length+(curves?.extra.length??0),visibility:visibility.length+(curves?.visibility.length??0),bboxError});
const average=(a,b)=>(a+b)/2;
async function exactCandidate(model,{kernel,r},resolver){
  const shape=model.make(r);
  let readback;
  try{
    const result=await verifyStep(kernel,shape);
    readback=result.readback;
    const {audit,step,projections,roundTripChecks}=result;
    const options={tolerance:.001,angularTolerance:.12};
    const mesh=readback.mesh(options);
    const display={vertices:toViewer(mesh.vertices),indices:Array.from(mesh.triangles)};
    if(model.exactDisplay){
      display.normals=toViewer(mesh.normals);
      display.edgePositions=toViewer(readback.meshEdges(options).lines);
    }
    return {label:model.label,kind:'solid',params:model.params,audit,step,projections,roundTripChecks,
      mesh:display,...resolver(projections)};
  }finally{readback?.delete();shape.delete();}
}

function sourceMark(view) {
  const {width,height,lines}=view;
  return {width,height,lines:lines.map(({id,kind,joined,from,to,sourceEndpoints,original,style,support})=>({
    id,kind:kind??(style.type==='continuous'?'edge':'uncertain'),
    from:joined?.[0]??from,to:joined?.[1]??to,sourceEndpoints,original,style:style.type,support
  }))};
}

async function grooves(input,kernel,progress) {
  const recognized=recognizeTwoViews(input.views,{sharedPaper:input.sharedPaper,threshold:input.threshold});
  const {paper,top,match}=recognized;
  const recognizedViews=['front','top'].map(view=>sourceMark(recognized.processed[view]));
  progress({stage:'geometry',text:'槽壁 X 已在两图对应，正在计算实体与遮挡。',recognition:recognizedViews});
  const walls=match.map(pair=>average(pair.frontX,pair.topX));
  const squareSupported=Math.abs(top.depth-1)<=.04;
  const families=[{label:'平底贯通槽 · 实测底面深度',depth:top.depth}];
  if(squareSupported&&Math.abs(top.depth-1)>.001)
    families.unshift({label:'平底贯通槽 · 方形底面',depth:1});
  const candidates=[];
  for(const {label,depth} of families) {
    const params={height:paper.height,floor:paper.floor,walls,depth};
    candidates.push(await exactCandidate({label,params,make:r=>buildGroove(r,params)},await kernel(),projections=>{
      const refs=[paper.drawing,top.drawing].map(view=>({...view,lines:view.lines.filter(line=>visible(line)||line.kind==='hidden')}));
      const checks=refs.map(ref=>compact(compareProjection(ref,projections[ref.view],tolerance)));
      const unresolved=recognizedViews.flatMap(view=>view.lines).some(line=>line.kind==='uncertain');
      return {checks,status:checks.every(check=>check.passed)&&!unresolved?'两张上传图片的图线通过核对':'有图线差异，待核对'};
    }));
  }
  const selected=Math.max(0,candidates.findIndex(item=>item.checks.every(check=>check.passed)));
  return {candidates,selected,recognition:recognizedViews,route:'groove',
    note:input.sharedPaper?'使用同一照片的纸面标定，深度有歧义时保留两个候选。':'分别标定两张照片，槽壁使用共同 X。缺少尺寸时保留可行的底面深度。'};
}

function photoPeak(p) {
  const {rightWall,wall,base,calibratedWidth,x0}=p.evidence;
  const div=1-rightWall.slope*wall.slope;
  if(Math.abs(div)<1e-8)throw Error('斜棱与切面交点不稳定');
  const y=(rightWall.slope*wall.intercept+rightWall.intercept)/div;
  const x=wall.slope*y+wall.intercept;
  return [(x-x0)/calibratedWidth,(base.slope*x+base.intercept-y)/calibratedWidth];
}

function isolateCutStrokes(image,trace){
  const {width,height}=image,extent=Math.min(width,height);
  const continuous=trace.lines.filter(line=>line.style.type==='continuous');
  const levels=continuous.filter(line=>Math.abs(line.axis[1])<.18&&line.max-line.min>width*.28)
    .sort((a,b)=>b.center[1]-a.center[1]);
  const walls=continuous.filter(line=>Math.abs(line.axis[0])<.18&&line.max-line.min>height*.24);
  const near=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<=extent*.036;
  for(const floor of levels.slice(1)){
    const right=floor.from[0]>floor.to[0]?floor.from:floor.to;
    const wall=walls.find(line=>near(right,line.from[1]>line.to[1]?line.from:line.to));
    if(!wall)continue;
    const endPad=Math.max(3,extent*.016),stripe=Math.max(4,extent*.035);
    const data=new Uint8ClampedArray(image.data);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const outside=[floor,wall].some(line=>{
        const dx=x-line.center[0],dy=y-line.center[1];
        const distance=Math.abs(dx*line.normal[0]+dy*line.normal[1]);
        const along=dx*line.axis[0]+dy*line.axis[1];
        return distance<=stripe&&(along<line.min-endPad||along>line.max+endPad);
      });
      if(outside)data.fill(255,(y*width+x)*4,(y*width+x)*4+3);
    }
    return {...image,data};
  }
  return null;
}
async function pyramid(input,kernel,progress) {
  const [front,top]=input.views;
  const plan=joinAndClassify(vectorize(top.image,{threshold:input.threshold}),top.metadata.box.slice(0,2));
  if(new Set(plan.outer.ids).size!==4||plan.lines.some(line=>line.kind==='edge'||line.kind==='hidden'))
    throw Error('俯视外形与截切棱锥族不符');
  const offset=({metadata})=>input.sharedPaper?metadata.box.slice(0,2):[0,0];
  const calibration={frontOffset:offset(front),topOffset:offset(top)};
  const rawFront=vectorize(front.image,{threshold:input.threshold});
  let p;
  try {p=recognizeCut(front.image,top.image,calibration);}
  catch(error){
    const possibleStrayInk=error.message==='Line support is too short or discontinuous'||
      error.message==='The left shoulder does not support the estimated pyramid slope';
    if(!input.sharedPaper||!possibleStrayInk)throw error;
    // Limit the fit to independently observed cut strokes. The preview and
    // source checks retain the source photo and its original line evidence.
    const fittingImage=isolateCutStrokes(front.image,rawFront);
    if(!fittingImage)throw error;
    p=recognizeCut(fittingImage,top.image,calibration);
  }
  const peak=photoPeak(p);
  if(!(peak[0]>.54&&peak[0]<.86&&peak[1]>p.zFloor&&Math.abs(peak[0]-p.cut)<.025))
    throw Error('截口峰点或切面证据不足');
  const silhouettes=[[0,0],[1,0],peak,[p.cut,p.zFloor],[p.evidence.shoulder,p.zFloor]];
  const expected={view:'front',unit:'normalized',hiddenComplete:false,
    lines:[...silhouettes.map((from,i)=>({kind:'outline',from,to:silhouettes[(i+1)%silhouettes.length]})),
      {kind:'edge',from:[.5,0],to:[.5,p.zFloor]}]};
  const frontTrace=sourceMark(rawFront);
  const recognition=[frontTrace,sourceMark(plan)];
  progress({stage:'geometry',text:'由斜棱和切面求交构造共用峰点；正在生成实体。',recognition});
  const shapes=[
    {label:'截切四棱锥 · 照片峰点',zApex:peak[1]/(2*(1-p.cut))},
    {label:'截切四棱锥 · 斜棱拟合',zApex:p.zApex}
  ];
  const {width,depth,cut,zFloor}=p;
  const candidates=[];
  for(const item of shapes) {
    const params={width,depth,cut,zFloor,zApex:item.zApex};
    candidates.push(await exactCandidate({label:item.label,params,make:r=>cutPyramid(params,r).solid},
      await kernel(),projections=>({checks:[compact(compareProjection(expected,projections.front,tolerance))],
        status:'俯视截口图线由实体补全，等待核对'})));
  }
  return {candidates,selected:0,recognition,route:'pyramid',
    note:'俯视只提供底面轮廓。新生成的截口线和左视是推导结果。'};
}

function sewPlanarMesh(r,mesh) {
  const point=index=>{
    const [x,height,depth]=mesh.vertices.slice(index*3,index*3+3);
    return [x,-depth,height];
  };
  const faces=[];
  let sewn;
  try {
    for(let i=0;i<mesh.indices.length;i+=3)
      faces.push(r.makePolygon(mesh.indices.slice(i,i+3).map(point)));
    sewn=r.makeSolid(faces);
    return sewn.simplify();
  }finally{sewn?.delete();faces.forEach(face=>face.delete());}
}

async function legacy(input,kernel,progress,{roundOnly=false,meshOnly=false}={}) {
  const images=input.views.map(view=>view.image);
  const result=analyzeVerified(images,images.map(()=>input.threshold),text=>progress({stage:'recognition',text}));
  const recognition=(result.diagnostics??[]).map((image,i)=>({
    ...image,lines:(result.viewChecks?.[i]?.lineEvidence??[]).map((line,index)=>({
      id:'v'+i+'-'+index,kind:line.type==='dashed'?'hidden':'edge',from:line.from,to:line.to
    })).filter(line=>line.from?.length===2&&line.to?.length===2)
  }));
  const models=result.candidates?.length?result.candidates:result.studyCandidate?[result.studyCandidate]:[];
  const candidates=[];
  for(const mesh of models) {
    if(!mesh.meshAudit?.closedOrientedTriangles)continue;
    if(roundOnly&&(!mesh.round||!mesh.verified))continue;
    // The legacy solver can preview a blind hole at an illustrative depth.
    // This workbench has no measured blind depth to attach to that geometry.
    if(mesh.round?.blind)continue;
    let views;
    try {views=meshDrawings(mesh).views;} catch {continue;}
    const checks=(mesh.viewChecks??[]).map(({view,observedCoverage,visibleCoverage,...rest},i)=>({
      view:directions[i],passed:projectionChecksPass({view,observedCoverage,visibleCoverage,...rest}),
      observedCoverage,visibleCoverage
    }));
    const status=mesh.verified?'现有网格通过两图核对':'网格候选，投影或结构仍待核对';
    if(!meshOnly&&mesh.verified&&(mesh.profiles||mesh.orthogonal)&&mesh.indices.length<=540){
      try {
        const packageCandidate=await exactCandidate({label:mesh.type,make:r=>sewPlanarMesh(r,mesh)},
          await kernel(),projections=>{
            if(!directions.every(view=>compareProjection(views[view],projections[view],1e-6).passed))
              throw Error('平面合并改变了现有投影');
            return {checks,status:'现有识别通过两图核对，平面已缝合为实体'};
          });
        if(Math.abs(packageCandidate.audit.volume-mesh.meshAudit.signedVolume)>1e-8)
          throw Error('平面合并改变了现有体积');
        candidates.push(packageCandidate);
        continue;
      }catch(error){
        progress({stage:'recognition',text:'平面实体转换未保留全部几何，保留原闭合网格候选。'});
      }
    }
    candidates.push({label:mesh.type,kind:'mesh',mesh:{vertices:mesh.vertices,indices:mesh.indices},
      audit:{volume:mesh.meshAudit.signedVolume},checks,projections:views,
      ...((roundOnly||meshOnly)&&mesh.round?{round:mesh.round}:{}),
      status:mesh.round?.depth&&!mesh.verified?'孔深或投影仍待确认，网格仅供查看':status,
      exportable:!mesh.approximate&&Boolean(result.candidates?.length)&&(!mesh.round?.depth||mesh.verified)});
  }
  return {candidates,selected:0,recognition,route:'legacy',
    note:result.error??'使用现有建模引擎。当前候选可查看正投影，以已核对的实体边为准。',
    error:candidates.length?null:result.error??'没有可用候选，请检查裁框或上传更清晰的图线。'};
}

function agreesWithRoundMesh(params,{round}){
  const {type,stock,cylinder,circles}=params;
  const close=(a,b)=>Math.abs(a-b)<=tolerance;
  if(type==='cylinder')return !round.depth&&close(cylinder.height,round.height);
  if(type!=='through-bores'||stock.round||circles.length!==1||!round.depth)return false;
  const [hole]=circles;
  return close(stock.height,round.height)&&close(stock.depth,round.depth)&&
    close(hole.center[0],round.cx)&&close(-hole.center[1],round.cz)&&close(hole.radius,round.radius);
}

async function roundPhoto(input,pair,kernel,progress){
  const result=recognizeRoundPhotos(input,tolerance);
  if(!result||!result.params)return {diagnostics:result?.diagnostics};
  const {params,references,diagnostics}=result;
  const label={cylinder:'圆柱',frustum:'圆台','cylinder-boss':'圆柱凸台','blind-bore':'圆盲孔',
    'through-bores':params.circles.length+' 个圆通孔'}[params.type];
  progress({stage:'geometry',text:'已提取圆线和立面对应，正在构造精确实体并回读 STEP。'});
  try{
    const dependency=await kernel();
    const solid=await exactCandidate({label:label+' · 精确实体',params,
      make:()=>buildRoundPhoto(dependency.kernel,params)},dependency,projections=>{
      const drawings=Object.fromEntries(directions.map(view=>[view,roundDrawing(projections[view])]));
      diagnostics.checks=references.map(ref=>compareProjection(ref,drawings[ref.view],tolerance));
      if(!diagnostics.checks.every(check=>check.passed))throw Error('精确实体回投影与至少一张输入图的图线不符。');
      return {projections:drawings,checks:diagnostics.checks.map(compact),status:references.length+' 张输入图核对通过'};
    });
    diagnostics.roundTrip=solid.roundTripChecks;
    diagnostics.entity=solid.audit;
    for(const feature of diagnostics.features)feature.validation='passed';
    solid.features=diagnostics.features;
    let previous;
    try{previous=await legacy(pair,kernel,()=>{},{roundOnly:true});}
    catch(error){diagnostics.meshFallbackReason=error.message;}
    const legacyMesh=(previous?.candidates??[]).filter(item=>agreesWithRoundMesh(params,item))
      .map(({round,...item})=>({...item,label:item.label+' · 原网格'}));
    const mesh=legacyMesh.length?legacyMesh:[{label:label+' · 实体显示网格',kind:'mesh',mesh:solid.mesh,
      audit:solid.audit,projections:solid.projections,checks:solid.checks,exportable:true,
      status:'由同一精确实体细分，可导出 STL'}];
    return {diagnostics,result:{candidates:[solid,...mesh],selected:0,route:'round-photo',
      recognition:previous?.recognition,note:'尺寸以主视共有宽度归一化。'+
        (references.some(({view})=>view==='left')?'左视图参与回投影核对。':'左视图由实体推导。')+
        (params.depthSource==='user'?'盲孔深度使用用户提供的比例。':'')}};
  }catch(error){
    for(const feature of diagnostics.features)feature.validation='failed';
    return {diagnostics:{...diagnostics,reason:error.message}};
  }
}

async function frustumSlotPhoto(input,kernel,progress){
  const observed=recognizeFrustumSlot(input,tolerance);
  if(!observed)return null;
  if(observed.error)return {error:observed.error,recognition:observed.recognition,revisedRecognition:true};
  const {params,automatic,manual,source,features,recognition,front,plan}=observed;
  progress({stage:'geometry',text:'已找到梯形圆台、同心圆和 U 形切口，正在执行布尔切除与 STEP 回读。',
    recognition,revisedRecognition:true});
  const evidence={automatic,parameters:params,manual,source,features,front,
    topGuide:{view:'top',unit:'normalized',hiddenComplete:false,lines:[],curves:[plan.outer,plan.inner]}};
  try{
    const dependency=await kernel();
    const label=manual?'切口圆台 · 手调参数':'切口圆台 · 自动识别';
    const solid=await exactCandidate({label,params,exactDisplay:true,make:()=>buildFrustumSlot(dependency.kernel,params)},
      dependency,projections=>{
        const drawings=Object.fromEntries(directions.map(view=>[view,roundDrawing(projections[view])]));
        const elevation=compareProjection(front,drawings.front,tolerance);
        const top=checkSlotPlan(plan,drawings.top,automatic,tolerance);
        evidence.checks={front:elevation,top};
        if(!manual&&(!elevation.passed||!top.passed))
          throw Error('切口圆台的回投影与主视轮廓或俯视圆弧不符。请检查视图分类、裁框及轮廓。');
        const status=[manual?'使用手调参数。':'',elevation.passed&&top.passed?
          '主视轮廓和俯视给定圆线已核对。':'与原图有差异，请检查调整后的参数。'].join('');
        return {projections:drawings,checks:[compact(elevation),top],status};
      });
    evidence.entity=solid.audit;
    evidence.roundTrip=solid.roundTripChecks;
    const side=input.views.some(({metadata})=>metadata.view==='left')?
      '上传的左视尚未完成教材核对。':'原题留空的左视由模型推导。';
    return {candidates:[solid],selected:0,recognition,revisedRecognition:true,route:'frustum-slot-photo',
      frustumSlot:evidence,note:'根据主视开口轮廓生成平底槽，沿前后方向贯通。俯视补全了槽壁线和槽底弧。'+side};
  }catch(error){
    return {error:error.message,recognition,revisedRecognition:true,frustumSlot:evidence};
  }
}

async function crossBorePhoto(input,kernel,progress){
  const measured=recognizeCrossBore(input,tolerance);
  if(!measured)return null;
  const {params,automatic,manual,front,plan,recognition,observations,geometryEvidence}=measured;
  if(measured.error)return {error:measured.error,recognition,revisedRecognition:true};
  progress({stage:'geometry',text:'已找到同轴倒圆台孔和方孔，正在切除实体并回读 STEP。',recognition,revisedRecognition:true});
  const evidence={parameters:params,automatic,manual,observations,geometryEvidence,front,
    top:{view:plan.view,lines:plan.lines,curves:plan.curves}};
  try{
    const dependency=await kernel();
    const label='双孔回转体 · '+(manual?'手调参数':'自动识别');
    const solid=await exactCandidate({label,params,exactDisplay:true,make:()=>buildCrossBore(dependency.kernel,params)},
      dependency,projections=>{
        const drawings=Object.fromEntries(directions.map(view=>[view,roundDrawing(projections[view])]));
        const elevation=compareProjection(front,drawings.front,tolerance);
        const top=checkCrossBorePlan(plan,drawings.top,tolerance);
        evidence.checks={front:elevation,top};
        if(!manual&&(!elevation.passed||!top.passed))
          throw Error('双孔候选与主视实线、隐藏斜边或俯视圆口存在差异，请核对同题裁框和图线。');
        const status=(manual?'使用手调参数。':'')+(elevation.passed&&top.passed?
          '给定主视与俯视圆线已核对。':'模型与原图有差异，请复核。');
        return {projections:drawings,checks:[compact(elevation),{...top,observation:'circles'}],status};
      });
    evidence.entity=solid.audit;
    evidence.roundTrip=solid.roundTripChecks;
    const suppliedSide=input.views.some(({metadata})=>metadata.view==='left');
    const stock=params.outerTop===params.outerBottom?'外形为等径圆柱。':'外形使用不同的上下半径。';
    return {candidates:[solid],selected:0,route:'cross-bore-photo',recognition,revisedRecognition:true,crossBore:evidence,
      note:stock+'俯视方孔交线由实体补全。'+(suppliedSide?'已上传的左视尚待独立核对。':'左视由实体推导。')};
  }catch(error){return {error:error.message,recognition,revisedRecognition:true,crossBore:evidence};}
}

export async function reconstruct(input,kernel,progress) {
  const warnings=input.views.map(({image})=>photoQuality(image));
  const slot=await frustumSlotPhoto(input,kernel,progress);
  if(slot)return {...slot,warnings};
  const crossBore=await crossBorePhoto(input,kernel,progress);
  if(crossBore)return {...crossBore,warnings};
  const left=input.views.find(v=>v.metadata.view==='left');
  const pair={...input,views:input.views.filter(v=>v.metadata.view!=='left')};
  const finish=result=>left?withLeftEvidence(result,pair.views[0],left,input.threshold,input.sharedPaper):result;
  const routeErrors=[];
  const round=await roundPhoto(input,pair,kernel,progress);
  if(round.result)return {...round.result,warnings,roundDiagnostics:round.diagnostics};
  const recover=result=>{
    if(!round.diagnostics)return result;
    const {parameters,checks,reason}=round.diagnostics;
    return {...result,roundDiagnostics:round.diagnostics,note:[reason,result.note].filter(Boolean).join(' '),
      candidates:result.candidates?.map(({round:shape,...item})=>{
        const exportable=Boolean(!left&&parameters&&!checks.length&&shape&&item.exportable&&
          item.checks.length===2&&item.checks.every(check=>check.passed)&&agreesWithRoundMesh(parameters,{round:shape}));
        return {...item,exportable,status:exportable?'精确实体暂不可用，已核对的原网格可导出 STL。':
          '精确圆形路线未通过，保留网格供核对。'};
      })};
  };
  if(left&&!round.diagnostics){
    const front=pair.views.find(v=>v.metadata.view==='front');
    if(pair.views.length===1&&front){
      try{
        const result=await obliqueSideBands(input,front,left,kernel,progress);
        if(result)return {...result,warnings};
      }catch(error){routeErrors.push(error.message);}
    }
    const tryJoint=await jointViews(input,kernel,progress);
    if(tryJoint.result)return {...tryJoint.result,warnings};
    routeErrors.push(tryJoint.error);
    if(pair.views.length!==2)return {candidates:[],recognition:tryJoint.recognition,warnings,routeErrors,
      error:'这组侧视参与的两视图无法闭合建模。'+tryJoint.error+'。可调整裁图或补充另一张正投影。'};
  }
  // Shape gates precede kernel initialization. Every route uses only the uploads.
  for(const route of round.diagnostics?[]:[grooves,pyramid]) {
    try {return {...finish(await route(pair,kernel,progress)),warnings};}
    catch(error) {routeErrors.push(error.message);}
  }
  progress({stage:'recognition',text:'正在使用通用轮廓和内部图线识别。'});
  return recover({...finish(await legacy(pair,kernel,progress,{meshOnly:Boolean(round.diagnostics)})),warnings,routeErrors});
}

async function obliqueSideBands(input,front,left,kernel,progress){
  const observed=sideBands(front,left,input.threshold,input.sharedPaper);
  if(!observed)return null;
  const {refs,plans,calibrationError}=observed;
  const recognition=[sourceMark(refs[0].recognition),null,sourceMark(refs[1].recognition)];
  progress({stage:'geometry',text:'已找到主视图斜面与左视图 L 形隐藏边，正在比较深度方向候选。',
    recognition,revisedRecognition:true});
  const dependency=await kernel();
  const candidates=[],rejected=[];
  const difference=check=>check.missing+check.extra+check.visibility;
  for(const [index,plan] of plans.entries()){
    try{
      const label='前后分带斜面 · 方案 '+(index+1);
      const candidate=await exactCandidate({label,params:{plan,calibrationError},make:()=>construct(dependency.kernel,plan)},
        dependency,projections=>{
          const checks=refs.map(ref=>compact(compareProjection(ref,projections[ref.view],tolerance)));
          const unresolved=refs.some(ref=>!ref.hiddenComplete);
          return {checks,status:checks.every(check=>check.passed)&&!unresolved?'两张上传视图均通过回投影核对。':
            '投影存在差异或有待确认的图线。'};
        });
      candidates.push(candidate);
    }catch(error){rejected.push('方案 '+(index+1)+'：'+error.message);}
  }
  if(!candidates.length)throw Error(rejected.join('；'));
  const sortKey=candidate=>candidate.checks.reduce((sum,check)=>sum+difference(check)+(check.passed?0:1),0);
  const best=candidates.reduce((index,candidate,i)=>sortKey(candidate)<sortKey(candidates[index])?i:index,0);
  return {candidates,selected:best,recognition,route:'oblique-side-bands',revisedRecognition:true,
    note:'主、左视图的斜边、台阶与 L 形虚线共同约束实体。俯视图由候选推导，原图没有俯视图可对照。'};
}

function observedView({image,metadata},threshold){
  const raw=vectorize(image,{threshold,requireBlue:metadata.color??false,measureWidth:true});
  try{return {...joinAndClassify(raw,metadata.box.slice(0,2)),closed:true};}
  catch{return {...raw,closed:false};}
}

async function jointViews(input,kernel,progress){
  const drawings=directions.map(name=>{
    const view=input.views.find(v=>v.metadata.view===name);
    return view?observedView(view,input.threshold):null;
  });
  const recognition=drawings.map(view=>view?sourceMark(view):null);
  try{
    const {source,plans}=orthographicProfiles(drawings,{sharedPaper:input.sharedPaper});
    progress({stage:'geometry',text:'正在以共同尺度构造视图包络，并逐视检查回投影。',recognition});
    const dependency=await kernel();
    const build=async (parts,label)=>exactCandidate({label,make:()=>intersectProfiles(dependency.kernel,parts)},
      dependency,projections=>{
        const checks=source.map(ref=>compact(compareProjection(ref,projections[ref.view],tolerance)));
        return {checks,status:checks.every(view=>view.passed)?'本候选通过各输入视图核对':
          '实体已生成，投影线仍有差异'};
      });
    const primary=await build(plans,plans.length===3?'三视图联合轮廓':'两视图联合轮廓');
    const candidates=[primary];
    if(plans.length===3){
      // Retain a materially different two-view envelope for the user to compare.
      try {
        const alternate=await build(plans.slice(0,2),'主、俯包络候选');
        if(Math.abs(alternate.audit.volume-primary.audit.volume)>1e-8)candidates.push(alternate);
      }catch{/* The joint candidate remains valid. */}
    }
    const best=candidates.findIndex(c=>c.checks.every(view=>view.passed));
    return {result:{candidates,selected:best>=0?best:0,recognition,route:'joint-profiles',
      note:plans.length===3?
        (best>=0?'三张输入视图均参与几何约束与回投影验收。':'三张输入视图均参与构造。暂无候选通过全部输入图线核对。'):
        '用现有两张视图约束实体，缺少的视图由回投影推导。'}};
  }catch(error){return {error:error.message,recognition};}
}

function withLeftEvidence(result,front,left,threshold,sharedPaper){
  const side=observedView(left,threshold);
  const recognition=[result.recognition?.[0]??null,result.recognition?.[1]??null,sourceMark(side)];
  if(!result.candidates.length)return {...result,recognition,
    note:'三视图已送入重建，当前求解器未能为主、俯视找到有效候选。'};
  if(!side.closed)return {...result,recognition,
    note:'已读取左视图。连续轮廓证据不足，候选暂由主、俯视生成。'};
  const box=points=>[0,1].map(axis=>[Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))]);
  const [[x0],[y0,y1]]=box(side.outer.ring);
  const observed=front.metadata.inkBox;
  let width=observed?observed[2]-observed[0]:0;
  if(sharedPaper&&!width){
    const traced=observedView(front,threshold);
    if(!traced.closed)return {...result,recognition,note:'左视已读取，主视比例基准不清，无法严格比较。'};
    const [[a,b]]=box(traced.outer.ring);
    width=b-a;
  }
  if(!sharedPaper){
    width=y1-y0;
  }
  if(!(width>0))return {...result,recognition,note:'左视有效比例基准不足。'};
  const map=([x,y])=>[(x-x0)/width,(y1-y)/width];
  const ref={view:'left',unit:'normalized',hiddenComplete:side.lines.every(line=>line.kind!=='uncertain'),
    lines:side.lines.filter(line=>visible(line)||line.kind==='hidden').map(line=>({...line,
      from:map(line.joined[0]),to:map(line.joined[1])}))};
  for(const candidate of result.candidates){
    const view=candidate.projections.left;
    const [[a],[c,d]]=box(view.lines.filter(visible).flatMap(line=>[line.from,line.to]));
    const scale=sharedPaper?1:d-c;
    if(!(scale>0))continue;
    const translate=([x,y])=>[(x-a)/scale,(y-c)/scale];
    const output={...view,lines:view.lines.map(l=>({...l,from:translate(l.from),to:translate(l.to)})),
      curves:view.curves?.map(curve=>({...curve,points:curve.points.map(translate),...(curve.geometry==='CIRCLE'?
        {center:translate(curve.center),radius:curve.radius/scale}:{})}))};
    const check=compareProjection(ref,output,tolerance);
    candidate.sideCheck=compact(check);
    candidate.checks.push(candidate.sideCheck);
    if(!check.passed)candidate.status+='。左视有差异';
  }
  const preferred=result.candidates.findIndex(item=>item.sideCheck?.passed&&
    item.checks.filter(check=>check.view!=='left').every(check=>check.passed));
  return {...result,recognition,selected:preferred>=0?preferred:result.selected,
    note:preferred>=0?'左视已参与候选筛选，优先显示三图吻合的候选。':
      '左视已参与回投影核对。暂无候选同时通过三图，保留现有模型供对照。'};
}
