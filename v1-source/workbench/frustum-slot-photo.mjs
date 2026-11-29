import {components,circle} from '../round.mjs';
import {cross,minus,vectorize,joinAndClassify} from '../experiments/phase03-8/vectorize.mjs';
import {inkMask} from './sheet-recognition.mjs';
import {mapPoint} from './sheet-coordinates.mjs';
import {compareProjection} from './curve-projection.mjs';

const turn=2*Math.PI;
const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
const midpoint=(a,b)=>a.map((value,axis)=>(value+b[axis])/2);
const pair=(points,a,b,axis)=>mean([points[a][axis],points[b][axis]]);
const distance=(a,b)=>Math.hypot(...minus(a,b));
const circleCurve=(center,radius,startAngle=0,sweepAngle=turn)=>({kind:'edge',geometry:'CIRCLE',center,radius,startAngle,sweepAngle});

function sourcePoints(source,points){
  const {metadata}=source;
  const mapping=metadata.mapping?.rasterToOriginal;
  return {pixels:points,originalPixels:mapping?
    points.map(([x,y])=>mapPoint(mapping,[x+.5,y+.5])):null,
    filename:metadata.filename??null,sha256:metadata.sha256??null};
}

function orderedProfile(ring,ids){
  if(ring.length!==8)return null;
  const longest=ring.reduce((best,a,i)=>{
    const b=ring[(i+1)%8];
    return distance(a,b)>distance(ring[best],ring[(best+1)%8])?i:best;
  },0);
  const a=ring[longest],b=ring[(longest+1)%8];
  // In a correctly assigned elevation the widest horizontal edge is the base.
  if(Math.abs(a[1]-b[1])>Math.abs(a[0]-b[0])*.12)return null;
  const reverse=a[0]<b[0];
  const indices=ring.map((_,i)=>(longest+(reverse?8-i:1+i))%8);
  const ordered=indices.map(i=>ring[i]);
  return {ordered,lineIds:indices.map(i=>ids[(i+(reverse?7:0))%8])};
}

function frontProfile(source,threshold){
  const options={threshold,measureWidth:true,recoverEnds:true};
  const color=source.metadata.color&&!source.metadata.lineEdits;
  let trace;
  for(const requireBlue of color?[true,false]:[false]){
    try{
      const result=joinAndClassify(vectorize(source.image,{...options,requireBlue}));
      const outline=orderedProfile(result.outer.ring,result.outer.ids);
      if(outline){trace={result,...outline};break;}
    }catch{}
  }
  if(!trace)return null;
  const {ordered,lineIds,result}=trace;
  const raster={width:source.image.width,height:source.image.height};
  if(ordered.some(([x,y])=>x<1||y<1||x>=raster.width-1||y>=raster.height-1))return null;
  const start=ordered[0],u=minus(ordered[7],start);
  const foot=midpoint(ordered[3],ordered[4]),lip=midpoint(ordered[2],ordered[5]);
  const direction=minus(lip,foot),span=Math.hypot(...u),verticalSpan=Math.hypot(...direction);
  if(span<40||verticalSpan<span*.08||Math.abs(direction[0])>verticalSpan*.14||direction[1]>=0)return null;
  const v=direction.map(value=>value*span/verticalSpan),det=cross(u,v);
  const project=point=>{
    const p=minus(point,start);
    return [cross(p,v)/det,cross(u,p)/det];
  };
  const profile=ordered.map(project);
  const roof=mean(profile.map(p=>p[1]).filter((_,i)=>[1,2,5,6].includes(i)));
  const floor=pair(profile,3,4,1);
  const left=pair(profile,2,3,0),right=pair(profile,4,5,0);
  const topRadius=(profile[6][0]-profile[1][0])/2;
  if(roof<.15||floor<roof*.08||floor>roof*.90||topRadius<.08||topRadius>.43||
    !(profile[1][0]+.025<left&&left+.05<right&&right+.025<profile[6][0])||
    [1,2,5,6].some(i=>Math.abs(profile[i][1]-roof)>.025)||
    Math.abs(profile[3][1]-profile[4][1])>.025||
    Math.abs(profile[2][0]-profile[3][0])>.025||Math.abs(profile[5][0]-profile[4][0])>.025||
    Math.abs(profile[1][0]+profile[6][0]-1)>.04)return null;
  const drafting=[];
  const unexpected=result.lines.filter(line=>{
    if(lineIds.includes(line.id))return false;
    const [a,b]=line.joined.map(project);
    const length=distance(a,b);
    const centerline=Math.abs(a[0]-.5)<.035&&Math.abs(b[0]-.5)<.035&&
      (Math.min(a[1],b[1])<.01||Math.max(a[1],b[1])>floor+.028)&&
      line.style.type!=='continuous';
    if(centerline)drafting.push(line.id);
    const middle=midpoint(a,b);
    return !centerline&&length>=.08&&middle[0]>.04&&middle[0]<.96&&middle[1]>.015&&middle[1]<roof;
  });
  const lines=profile.map((from,i)=>({id:lineIds[i],kind:'outline',from,to:profile[(i+1)%8]}));
  return {parameters:{height:roof,topRadius,left,right,floor},span,unexpected:unexpected.map(line=>line.id),drafting,
    observation:{...sourcePoints(source,ordered),lineIds,normalized:profile},
    drawing:{view:'front',unit:'normalized',hiddenComplete:false,lines,curves:[]},
    trace:{...raster,lines:result.lines.map(line=>{
      const [from,to]=line.joined;
      return {id:line.id,kind:drafting.includes(line.id)?'center-candidate':line.kind,from,to};
    })}};
}

// Sample separated angular stations. Crossed axes and a touching page border do
// not get more votes for being long or thick. This also finds a fragmented rim.
function rimPoints(mask,[cx,cy,rx,ry],reach){
  const points=[];
  for(let station=0;station<96;station++){
    const angle=station*turn/96,co=Math.cos(angle),si=Math.sin(angle);
    const radius=Math.hypot(rx*co,ry*si);
    const at=delta=>[cx+(1+delta/radius)*rx*co,cy+(1+delta/radius)*ry*si];
    const runs=[];
    let start=null;
    for(let delta=-reach;delta<=reach+1;delta++){
      const [x,y]=at(delta).map(Math.round);
      const marked=delta<=reach&&x>=0&&x<mask.w&&y>=0&&y<mask.h&&mask.ink[y*mask.w+x];
      if(marked){start??=delta;continue;}
      if(start===null)continue;
      const thickness=delta-start;
      if(thickness<=Math.max(6,radius*.115)&&start>-reach&&delta<=reach)
        runs.push((start+delta-1)/2);
      start=null;
    }
    if(runs.length){
      const nearest=runs.reduce((a,b)=>Math.abs(a)<=Math.abs(b)?a:b);
      points.push({station,point:at(nearest)});
    }
  }
  return points;
}

function refineRim(mask,guess){
  let model=guess.slice();
  const span=Math.min(model[2],model[3]);
  for(const fraction of [.20,.10,.06]){
    const stations=rimPoints(mask,model,Math.max(5,Math.ceil(span*fraction)));
    if(stations.length<38)return null;
    const loss=([x,y,rx,ry])=>stations.reduce((sum,{point:[u,v]})=>
      sum+Math.min(.004,(Math.hypot((u-x)/rx,(v-y)/ry)-1)**2),0);
    for(const step of [span*fraction*.30,span*fraction*.12,span*fraction*.045]){
      for(let pass=0;pass<2;pass++)for(let axis=0;axis<4;axis++){
        let best=loss(model);
        for(const sign of [-1,1]){
          const test=model.map((value,i)=>value+(axis===i?sign*step:0));
          const error=loss(test);
          if(error<best){model=test;best=error;}
        }
      }
    }
  }
  const stations=rimPoints(mask,model,Math.max(4,Math.ceil(span*.075)));
  return {model,stations};
}

function planRims(source,front,threshold){
  const mask=inkMask(source.image,threshold,!source.metadata.lineEdits);
  const outer=components(mask).slice(0,6).flatMap(part=>{
    const fitted=circle(part,mask.w,.14);
    return fitted&&fitted.rad>Math.min(mask.w,mask.h)*.24?[fitted]:[];
  })[0];
  if(!outer)return null;
  const unclear={error:'俯视外圆已找到，内圆支持不足，或内外圆不匹配。请重新裁剪、核对同心圆。'};
  const big=refineRim(mask,[outer.x,outer.y,outer.rad,outer.rad]);
  if(!big||big.stations.length<78)return unclear;
  const [cx,cy,rx,ry]=big.model;
  if(rx/ry<.80||rx/ry>1.25||cx-rx<1||cy-ry<1||cx+rx>=mask.w-1||cy+ry>=mask.h-1)return unclear;
  const ratio=front.parameters.topRadius*2;
  const guess=[cx,cy,rx*ratio,ry*ratio];
  let small=refineRim(mask,guess),basis='printed-ink';
  if(mask.color&&(!small||small.stations.length<53)){
    // The inside rim may be faint. Recover from local contrast only if the
    // same conic also has independent chromatic support in the original.
    small=refineRim(inkMask(source.image,threshold,false),guess);
    if(small&&rimPoints(mask,small.model,Math.max(5,Math.ceil(Math.min(rx,ry)*.05))).length<29)return unclear;
    basis='contrast-with-colored-corroboration';
  }
  if(!small||small.stations.length<53)return unclear;
  const project=([x,y])=>[.5+(x-cx)/(2*rx),-.5-(y-cy)/(2*ry)];
  const [x,y,r,s]=small.model,center=project([x,y]);
  const radius=mean([r/(2*rx),s/(2*ry)]);
  if(Math.abs(r/(2*rx)-s/(2*ry))>.025||
    distance(center,[.5,-.5])>.032||Math.abs(radius-front.parameters.topRadius)>.035)return unclear;
  const quadrants=Array.from({length:4},(_,i)=>small.stations.filter(({station})=>Math.floor(station/24)===i).length);
  if(quadrants.some(n=>n<8))return unclear;
  return {center,radius,outer:circleCurve([.5,-.5],.5),inner:circleCurve(center,radius),width:2*rx,
    rings:[big,small].map(({model:[u,v,a,b],stations})=>({
      ...sourcePoints(source,[[u,v],[u+a,v],[u,v+b]]),supportedStations:stations.length,
      samplePixels:stations.map(({point})=>point),axisRadii:[a,b]
    })),
    basis,innerStations:small.stations.map(({point})=>project(point))};
}

export function recognizeFrustumSlot(input,tolerance){
  const find=role=>input.views.find(({metadata})=>metadata.view===role);
  const front=find('front'),top=find('top');
  if(!front||!top)return null;
  const measured=frontProfile(front,input.threshold);
  if(!measured)return null;
  const plan=planRims(top,measured,input.threshold);
  const fail=error=>({error,recognition:[measured.trace]});
  if(plan?.error)return fail(plan.error);
  if(!plan)return input.frustumSlot?fail('俯视图缺少可核对的同心圆。请扩大裁框或核对内外圆。'):null;
  if(measured.unexpected.length)return fail('主视切口轮廓内存在未解释的图线。请用「编辑图线」核对实线、虚线或辅助线。');
  const widthDifference=plan.width/measured.span-1;
  if(input.sharedPaper&&Math.abs(widthDifference)>.13)
    return fail('主视与俯视的底径比例差异过大。请确认两个视图来自同一道题，或重新裁剪。');
  const {parameters}=measured;
  // Use both views to estimate the crown diameter, retaining independent
  // measurements for comparing the solid against either input.
  const base={...parameters,topRadius:mean([parameters.topRadius,plan.radius])};
  return {params:{...base,...input.frustumSlot},automatic:base,manual:Boolean(input.frustumSlot),
    recognition:[measured.trace],front:measured.drawing,plan,
    source:{front:measured.observation,top:plan.rings},features:{drafting:measured.drafting,
      frontTopRadius:parameters.topRadius,planTopRadius:plan.radius,frontSpan:measured.span,
      planSpan:plan.width,planBasis:plan.basis,sharedPaper:input.sharedPaper,widthDifference,tolerance}};
}

function matchedRim(rim,curve,tolerance){
  return curve.geometry==='CIRCLE'&&
    distance(rim.center,curve.center)+Math.abs(rim.radius-curve.radius)<=tolerance;
}

export function checkSlotPlan(plan,drawing,automatic,tolerance){
  const outerCurves=drawing.curves.filter(curve=>matchedRim(plan.outer,curve,tolerance));
  const innerCurves=drawing.curves.filter(curve=>matchedRim(plan.inner,curve,tolerance));
  const outer=compareProjection({view:'top',unit:'normalized',hiddenComplete:false,lines:[],curves:[plan.outer]},
    {...drawing,lines:[],curves:outerCurves},tolerance);
  const margin=tolerance;
  const observations=plan.innerStations.filter(([x])=>x<=automatic.left-margin||x>=automatic.right+margin);
  const innerMatched=observations.filter(point=>innerCurves.some(curve=>{
    if(curve.kind==='hidden')return false;
    const [x,y]=minus(point,curve.center);
    const angle=(Math.atan2(y,x)-curve.startAngle+turn*2)%turn;
    return angle<=curve.sweepAngle+tolerance/curve.radius&&
      Math.abs(Math.hypot(x,y)-curve.radius)<=tolerance;
  })).length;
  const retainedArcPass=innerMatched===observations.length&&observations.length>=26;
  const additions=drawing.lines.filter(line=>line.kind!=='hidden').length+
    (drawing.displayCurves??drawing.curves).filter(curve=>curve.kind!=='hidden'&&
      !matchedRim(plan.outer,curve,tolerance)&&!matchedRim(plan.inner,curve,tolerance)).length;
  return {view:'top',partial:true,passed:outer.passed&&retainedArcPass,
    missing:outer.curves.missing.length+Number(!retainedArcPass),extra:0,visibility:outer.curves.visibility.length,
    bboxError:outer.bboxError,observed:observations.length,matched:innerMatched,additions};
}
