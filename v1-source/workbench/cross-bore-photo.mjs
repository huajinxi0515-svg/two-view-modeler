import {components,circle} from '../round.mjs';
import {cross,minus,mean,vectorize,joinAndClassify} from '../experiments/phase03-8/vectorize.mjs';
import {inkMask} from './sheet-recognition.mjs';
import {measureNestedRim,refineRim,rimObservation,sourcePoints} from './photo-rims.mjs';
import {compareProjection,displayCurves} from './curve-projection.mjs';

const turn=2*Math.PI;
const center=[.5,-.5];
const distance=(a,b)=>Math.hypot(...minus(a,b));
const midpoint=(a,b)=>a.map((value,i)=>(value+b[i])/2);
const polygon=(ring,kind)=>ring.map((from,i)=>({kind,from,to:ring[(i+1)%ring.length]}));
const endpoints=({from,to})=>[from,to];
const segmentAt=([a,b],height)=>a[0]+(b[0]-a[0])*(height-a[1])/(b[1]-a[1]);

function frontEvidence(source,threshold){
  let tracing;
  try{
    tracing=joinAndClassify(vectorize(source.image,{threshold,requireBlue:false,measureWidth:true,recoverEnds:true}));
  }catch{return null;}
  if(tracing.outer.ring.length!==4)return null;
  const raster={width:source.image.width,height:source.image.height};
  const ordered=tracing.outer.ring.slice().sort((a,b)=>b[1]-a[1]);
  const [a,b]=ordered.slice(0,2).sort((a,b)=>a[0]-b[0]);
  const [c,d]=ordered.slice(2).sort((a,b)=>a[0]-b[0]);
  if(ordered.some(([x,y])=>x<1||y<1||x>=raster.width-1||y>=raster.height-1))return null;
  const u=minus(b,a),span=Math.hypot(...u);
  const v=minus(midpoint(c,d),midpoint(a,b)),rise=Math.hypot(...v);
  if(span<40||rise<span*.25||Math.abs(u[1])>span*.13||Math.abs(v[0])>rise*.15||
    Math.abs(distance(c,d)/span-1)>.04)return null;
  const z=v.map(n=>n*span/rise),det=cross(u,z);
  const project=point=>{
    const relative=minus(point,a);
    return [cross(relative,z)/det,cross(u,relative)/det];
  };
  const [baseL,baseR,topL,topR]=[a,b,c,d].map(project);
  const height=mean([topL[1],topR[1]]);
  if(Math.abs(topL[1]-topR[1])>.025||Math.abs(topL[0]+topR[0]-1)>.035)return null;
  const interior=tracing.lines.filter(line=>!tracing.outer.ids.includes(line.id)).map(line=>({
    line,normalized:line.joined.map(project)
  }));
  const sides=interior.filter(({line,normalized:[p,q]})=>line.style.type==='dashed'&&line.style.strokes.length>=3&&
    Math.min(p[1],q[1])<height*.10&&Math.max(p[1],q[1])>height*.90&&
    Math.abs(p[0]-q[0])>.08&&Math.abs(p[0]-q[0])<.48)
    .map(({line,normalized})=>({line,foot:segmentAt(normalized,0),mouth:segmentAt(normalized,height)}))
    .sort((a,b)=>a.foot-b.foot);
  if(sides.length!==2)return null;
  const [left,right]=sides;
  if(!(left.mouth>.025&&left.mouth<left.foot&&left.foot+.10<right.foot&&right.foot<right.mouth&&right.mouth<.975)||
    Math.abs(left.foot+right.foot-1)>.035||Math.abs(left.mouth+right.mouth-1)>.035)return null;
  const innerBottom=(right.foot-left.foot)/2,innerTop=(right.mouth-left.mouth)/2;

  const rectangle=interior.filter(({line,normalized:[p,q]})=>line.style.type==='continuous'&&
    distance(p,q)>.12&&[p,q].every(([x,y])=>x>.07&&x<.93&&y>.03&&y<height-.025));
  const direction=axis=>rectangle.filter(({normalized:[p,q]})=>Math.abs(p[axis]-q[axis])<.024)
    .map(item=>({...item,station:mean(item.normalized.map(p=>p[axis]))})).sort((a,b)=>a.station-b.station);
  const vertical=direction(0),horizontal=direction(1);
  if(vertical.length!==2||horizontal.length!==2||rectangle.length!==4)
    return {error:'找到了倒圆台孔的两条隐藏边，但主视方孔的四边未能闭合，请检查裁框或补线。'};
  const [x0,x1]=vertical.map(line=>line.station),[z0,z1]=horizontal.map(line=>line.station);
  if(Math.abs((z1-z0)/(x1-x0)-1)>.15||
    vertical.some(({normalized})=>normalized.some(([x,y])=>Math.min(Math.abs(y-z0),Math.abs(y-z1))>.034))||
    horizontal.some(({normalized})=>normalized.some(([x])=>Math.min(Math.abs(x-x0),Math.abs(x-x1))>.034)))
    return {error:'主视开口的四边端点或宽高不符合方孔，请检查识别图线。'};
  const centerlines=interior.filter(({normalized:[p,q],line})=>line.style.type!=='continuous'&&
    [p[0],q[0]].every(x=>Math.abs(x-.5)<.028)).map(({line})=>line.id);
  const hiddenIds=sides.map(({line})=>line.id);
  const used=[...tracing.outer.ids,...hiddenIds,...rectangle.map(({line})=>line.id),...centerlines];
  if(interior.some(({line,normalized:[p,q]})=>{
    const [x,y]=midpoint(p,q);
    return !used.includes(line.id)&&line.style.type==='continuous'&&distance(p,q)>.10&&x>.07&&x<.93&&y>.03&&y<height-.025;
  }))return {error:'主视孔口附近存在未解释的实线，请编辑图线后重新生成。'};
  const lines=[...polygon([baseL,baseR,topR,topL],'outline'),
    ...rectangle.map(({line,normalized:[from,to]})=>({id:line.id,kind:'edge',from,to})),
    ...sides.map(({line,foot,mouth})=>({id:line.id,kind:'hidden',from:[foot,0],to:[mouth,height]}))];
  const trace={...raster,lines:tracing.lines.map(line=>({
    id:line.id,kind:centerlines.includes(line.id)?'center-candidate':hiddenIds.includes(line.id)?'hidden':line.kind,
    from:line.joined[0],to:line.joined[1]
  }))};
  const observations=[{kind:'outer',lineIds:tracing.outer.ids,...sourcePoints(source,[a,b,d,c])},
    ...[...rectangle.map(({line})=>line),...sides.map(({line})=>line)].map(line=>({
      kind:hiddenIds.includes(line.id)?'hidden':'edge',id:line.id,...sourcePoints(source,line.joined)
    }))];
  return {span,parameters:{height,outerBottom:.5,outerTop:.5,innerBottom,innerTop,depth:height,
    width:x1-x0,boreHeight:z1-z0,center:(x0+x1)/2,bottom:z0,direction:'y'},
    front:{view:'front',unit:'normalized',hiddenComplete:true,lines,curves:[]},
    observations,trace,centerlines};
}

function draftingCross(source,threshold,project){
  const tracing=vectorize(source.image,{threshold,requireBlue:false,measureWidth:true,recoverEnds:true});
  const candidates=tracing.lines.filter(line=>line.style.type!=='continuous'&&line.style.strokes.length>=3)
    .map(line=>endpoints(line).map(project))
    .filter(([a,b])=>distance(a,b)>.78);
  const crossing=axis=>candidates.find(([a,b])=>Math.abs(a[axis]-b[axis])<.12&&
    Math.min(a[1-axis],b[1-axis])<(axis===0?-.80:.20)&&Math.max(a[1-axis],b[1-axis])>(axis===0?-.20:.80));
  const vertical=crossing(0),horizontal=crossing(1);
  if(!vertical||!horizontal)return null;
  const [a,b]=vertical,[c,d]=horizontal,u=minus(b,a),v=minus(d,c);
  const scale=cross(minus(c,a),v)/cross(u,v);
  const p=a.map((value,i)=>value+scale*u[i]);
  return distance(p,center)<.055?p:null;
}

function planEvidence(source,threshold,{innerBottom,innerTop}){
  const mask=inkMask(source.image,threshold,!source.metadata.lineEdits);
  const parts=components(mask);
  // The outer rim can touch a chain line. Select by horizontal extent,
  // then use a clean circle component as a center seed when available.
  const nearby=parts.filter(p=>p.bounds[2]-p.bounds[0]>Math.min(mask.w,mask.h)*.5&&p.bounds[0]>1&&p.bounds[2]<mask.w-2);
  const outer=nearby.sort((a,b)=>(b.bounds[2]-b.bounds[0])-(a.bounds[2]-a.bounds[0]))[0];
  if(!outer)return null;
  const [l,t,r,b]=outer.bounds,rx=(r-l)/2;
  const centered=nearby.map(part=>({part,fit:circle(part,mask.w,.14)}))
    .find(({fit})=>fit&&Math.abs(fit.x-(l+r)/2)<rx*.12);
  const cy=centered?.fit.y??(t+b)/2;
  const basis=centered?.part.bounds;
  const aspect=basis?(basis[3]-basis[1])/(basis[2]-basis[0]):1;
  const big=refineRim(mask,[(l+r)/2,cy,rx,rx*Math.min(1.18,Math.max(.86,aspect))]);
  if(!big||big.stations.length<78)return null;
  const [x,y,a,d]=big.model;
  if(a/d<.8||a/d>1.25||x-a<1||x+a>=mask.w-1||y-d<1||y+d>=mask.h-1)return null;
  const rings=[{rim:big,basis:'printed-ink'},...([innerBottom,innerTop].map(radius=>
    measureNestedRim(source,threshold,mask,big.model,radius*2)))];
  if(rings.some(item=>!item))return null;
  const project=([u,v])=>[.5+(u-x)/(2*a),-.5-(v-y)/(2*d)];
  const axis=draftingCross(source,threshold,project);
  const measured=rings.map(({rim,basis})=>{
    const [u,v,s,t]=rim.model;
    const radius=mean([s/(2*a),t/(2*d)]),rawCenter=project([u,v]);
    // Concentric conics in a photographed plane shift away from the physical
    // center as radius increases. Use the independently seen drafting cross
    // and outer rim to estimate this first-order projective displacement.
    const c=axis?rawCenter.map((value,i)=>center[i]+value-axis[i]-(center[i]-axis[i])*(2*radius)**2):rawCenter;
    const quadrants=Array.from({length:4},(_,i)=>rim.stations.filter(({station})=>Math.floor(station/24)===i).length);
    return {curve:{kind:'edge',geometry:'CIRCLE',center:c,radius,startAngle:0,sweepAngle:turn},
      source:{...rimObservation(source,rim),basis,rawCenter,center:c,radius},valid:quadrants.every(n=>n>=9)&&
        distance(c,center)<=.028&&Math.abs(s/(2*a)-t/(2*d))<=.025};
  });
  if(measured.some(item=>!item.valid)||Math.abs(measured[1].curve.radius-innerBottom)>.034||
    Math.abs(measured[2].curve.radius-innerTop)>.034||measured[2].curve.radius-measured[1].curve.radius<.065)return null;
  return {view:'top',unit:'normalized',hiddenComplete:false,width:a*2,lines:[],
    axis,curves:measured.map(item=>item.curve),observations:measured.map(item=>item.source)};
}

export function recognizeCrossBore(input,tolerance){
  const front=input.views.find(({metadata})=>metadata.view==='front');
  const top=input.views.find(({metadata})=>metadata.view==='top');
  if(!front||!top)return null;
  const result=frontEvidence(front,input.threshold);
  if(!result||result.error)return result;
  const {parameters,span,trace,observations,centerlines}=result;
  const plan=planEvidence(top,input.threshold,parameters);
  if(!plan)return {error:'主视找到了倒圆台孔与方孔，但俯视的三个同心圆证据不足。请核对同题视图和裁框。',
    recognition:[trace]};
  const scaleDifference=plan.width/span-1;
  if(input.sharedPaper&&Math.abs(scaleDifference)>.12)
    return {error:'主视、俯视的底径比例冲突。请重新确认两个视图属于同一题。',recognition:[trace]};
  const automatic={...parameters,
    innerBottom:mean([parameters.innerBottom,plan.curves[1].radius]),
    innerTop:mean([parameters.innerTop,plan.curves[2].radius])};
  return {automatic,params:{...automatic,...input.crossBore},manual:Boolean(input.crossBore),recognition:[trace],
    front:result.front,plan,observations:{front:observations,top:plan.observations,centerlines},
    geometryEvidence:{elevationRadii:[parameters.innerBottom,parameters.innerTop],
      planRadii:plan.curves.map(curve=>curve.radius),planAxis:plan.axis,scaleDifference,tolerance,
      axial:'paired-hidden-slopes-reach-both-end-faces',transverse:'visible-four-sided-opening-normal-to-front'}};
}

export function checkCrossBorePlan(reference,drawing,tolerance){
  const visible=displayCurves(drawing.curves);
  const circles=visible.filter(curve=>curve.geometry==='CIRCLE'&&curve.sweepAngle>=turn-1e-8);
  const result=compareProjection(reference,{...drawing,lines:[],curves:circles},tolerance);
  const additions=drawing.lines.length+visible.length-circles.length;
  return {view:'top',partial:true,passed:result.passed,
    missing:result.curves.missing.length,extra:result.curves.extra.length,visibility:result.curves.visibility.length,
    bboxError:result.bboxError,observed:reference.curves.length,matched:reference.curves.length-result.curves.missing.length,
    additions,comparison:result};
}
