import {classifyTrace} from '../line-style.mjs';
import {transform} from '../experiments/phase03-8/recognize.mjs';
import {cross,dot,mean,minus,plus,scale,vectorize} from '../experiments/phase03-8/vectorize.mjs';
import {correspondence,tolerance} from '../experiments/phase03-5a/constraints.mjs';
import {hypotheses} from '../experiments/phase03-5a/plans.mjs';

const midpoint=line=>scale(plus(line.from,line.to),.5);
const between=(x,a,b)=>x>=Math.min(a,b)&&x<=Math.max(a,b);
const distance=(a,b)=>Math.hypot(...minus(a,b));
const horizontal=l=>Math.abs(l.axis[1])<.14;
const vertical=l=>Math.abs(l.axis[0])<.14;
const slope=l=>l.axis[1]/l.axis[0];
const span=l=>l.max-l.min;
const solid=l=>l.style.type==='continuous';


function intersect(a,b,tail){
  if(!a||!b)return null;
  const denominator=cross(a.axis,b.axis);
  if(Math.abs(denominator)<.23)return null;
  const offset=minus(b.center,a.center);
  const s=cross(offset,b.axis)/denominator,t=cross(offset,a.axis)/denominator;
  if(tail!==undefined&&(!between(s,a.min-tail,a.max+tail)||!between(t,b.min-tail,b.max+tail)))return null;
  return plus(a.center,scale(a.axis,s));
}

function traceBetween(line,from,to,width){
  const values=[from,to].map(point=>Math.round(dot(minus(point,line.center),line.axis))).sort((a,b)=>a-b);
  // Crossing pixels belong to both strokes, so omit one stroke width around each junction.
  const [min,max]=[values[0]+line.strokeWidth,values[1]-line.strokeWidth];
  const samples=Array.from({length:Math.max(0,max-min+1)},(_,i)=>({marked:line.occupied.has(i+min)}));
  return classifyTrace(samples,line.strokeWidth,width);
}

function axes(trace){
  const tail=Math.min(trace.width,trace.height)*.045;
  const horizontals=trace.lines.filter(l=>solid(l)&&horizontal(l));
  const verticals=trace.lines.filter(l=>solid(l)&&vertical(l));
  const base=horizontals.filter(line=>span(line)>=trace.width*.55)
    .sort((a,b)=>midpoint(b)[1]-midpoint(a)[1])[0];
  if(!base)return null;
  const walls=verticals.map(line=>({line,point:intersect(base,line,tail)}))
    .filter(item=>item.point).sort((a,b)=>a.point[0]-b.point[0]);
  if(walls.length!==2)return null;
  const [a,b]=walls;
  if(distance(a.point,b.point)<trace.width*.55)return null;
  return {base, horizontals:horizontals.filter(line=>line!==base),left:a.line,right:b.line,
    bottomLeft:a.point,bottomRight:b.point,tail};
}

const lineRecord=(line,kind,from,to)=>({line,kind,from,to});
const outline=(ring,source)=>ring.map((from,i)=>lineRecord(source[i],'outline',from,ring[(i+1)%ring.length]));

function frontFeatures(trace){
  const outer=axes(trace);
  if(!outer)return null;
  const {base,horizontals,left,right,bottomLeft,bottomRight,tail}=outer;
  const positive=trace.lines.filter(l=>solid(l)&&slope(l)>.22&&slope(l)<1.7);
  const negative=trace.lines.filter(l=>solid(l)&&slope(l)<-.22&&slope(l)>-1.7);
  for(const highSlope of negative)for(const lowSlope of positive)for(const shoulder of horizontals){
    const midLeft=intersect(shoulder,left,tail);
    const atUpper=intersect(shoulder,highSlope,tail),atLower=intersect(shoulder,lowSlope,tail);
    const atBoth=intersect(highSlope,lowSlope,tail);
    if(!midLeft||!atUpper||!atLower||!atBoth||Math.max(distance(atUpper,atBoth),distance(atLower,atBoth))>tail)continue;
    const common=[0,1].map(axis=>mean([atUpper[axis],atLower[axis],atBoth[axis]]));
    const exit=(ramp,above)=>horizontals.filter(l=>l!==shoulder).map(l=>({
      line:l,knee:intersect(l,ramp,tail),wall:intersect(l,right,tail)
    })).find(({knee,wall})=>knee&&wall&&common[0]<knee[0]&&knee[0]<wall[0]&&
      (above?knee[1]<common[1]:knee[1]>common[1])&&knee[1]<bottomRight[1]);
    const high=exit(highSlope,true),low=exit(lowSlope,false);
    if(!high||!low||!(midLeft[0]<common[0]&&common[1]<bottomLeft[1]))continue;
    const ring=[bottomLeft,bottomRight,high.wall,high.knee,common,midLeft];
    const corners=[intersect(high.line,left),high.wall,bottomRight,bottomLeft];
    return {trace,ring,corners,shelf:common,lower:low.knee,lines:[...outline(ring,[base,right,high.line,highSlope,shoulder,left]),
      lineRecord(lowSlope,'edge',common,low.knee),lineRecord(low.line,'edge',low.knee,low.wall)]};
  }
  return null;
}

function sideFeatures(trace){
  const outer=axes(trace);
  if(!outer)return null;
  const {base,horizontals,left,right,bottomLeft,bottomRight,tail}=outer;
  for(const shelf of horizontals)for(const high of horizontals){
    if(midpoint(high)[1]>=midpoint(shelf)[1])continue;
    const highLeft=intersect(high,left,tail);
    const shelfLeft=intersect(shelf,left,tail),shelfRight=intersect(shelf,right,tail);
    if(!highLeft||!shelfLeft||!shelfRight)continue;
    for(const divide of trace.lines.filter(l=>l!==left&&l!==right&&vertical(l))){
      const top=intersect(high,divide,tail),step=intersect(shelf,divide,tail);
      if(!top||!step||!between(step[0],shelfLeft[0]+tail,shelfRight[0]-tail))continue;
      const upperTrace=traceBetween(divide,top,step,trace.width);
      if(upperTrace.type!=='continuous')continue;
      for(const hidden of trace.lines.filter(l=>l.style.type==='dashed'&&horizontal(l))){
        const elbow=intersect(hidden,divide,tail),end=intersect(hidden,right,tail);
        if(!elbow||!end||!(elbow[1]>step[1]&&end[1]<bottomRight[1]))continue;
        const verticalTrace=traceBetween(divide,step,elbow,trace.width);
        if(verticalTrace.type!=='dashed')continue;
        const ring=[bottomLeft,bottomRight,shelfRight,step,top,highLeft];
        return {trace,ring,shelf:step,lower:elbow,corners:[highLeft,intersect(high,right),bottomRight,bottomLeft],
          lines:[...outline(ring,[base,right,shelf,{...divide,style:upperTrace},high,left]),
            lineRecord(shelf,'edge',shelfLeft,step),lineRecord({...divide,style:verticalTrace},'hidden',step,elbow),
            lineRecord(hidden,'hidden',elbow,end)]};
      }
    }
  }
  return null;
}

const size=({corners:[a,b,c,d]})=>[mean([distance(a,b),distance(c,d)]),mean([distance(a,d),distance(b,c)])];

function source(features,view,u,height,metadata){
  const {trace,ring,corners,lines,shelf,lower}=features;
  const {map}=transform(corners,[[0,height],[u,height],[u,0],[0,0]]);
  const offset=metadata.box.slice(0,2);
  const calibrated=lines.map(({line,kind,from,to},i)=>({id:'B'+(i+1),kind,from:map(from),to:map(to),
    sourceId:line.id,sourceEndpoints:[line.from,line.to].map(p=>plus(p,offset)),
    original:[from,to].map(p=>plus(p,offset))}));
  const recognition={width:trace.width,height:trace.height,lines:lines.map(({line,kind,from,to},i)=>({
    ...line,id:calibrated[i].id,kind,joined:[from,to],sourceEndpoints:calibrated[i].sourceEndpoints,
    original:calibrated[i].original
  }))};
  const used=new Set(lines.map(({line})=>line.id));
  const remaining=trace.lines.filter(line=>!used.has(line.id));
  recognition.lines.push(...remaining.map(line=>({...line,kind:'uncertain',
    sourceEndpoints:[line.from,line.to].map(point=>plus(point,offset))
  })));
  return {view,unit:'normalized',lines:calibrated,ring:ring.map(map),shelf:map(shelf),lower:map(lower),
    hiddenComplete:remaining.length===0,recognition};
}

export function sideBands(front,left,threshold,sharedPaper){
  const vectors=(view,requireBlue)=>vectorize(view.image,{threshold,requireBlue,measureWidth:true,recoverEnds:true});
  const f=frontFeatures(vectors(front,front.metadata.color??false));
  if(!f)return null;
  const s=sideFeatures(vectors(left,false));
  if(!s)return null;
  const [fw,fh]=size(f),[sw,sh]=size(s);
  if(sharedPaper&&Math.abs(fh-sh)/mean([fh,sh])>.09)return null;
  const height=(sharedPaper?mean([fh,sh]):fh)/fw;
  const depth=sw/sh*height;
  const refs=[source(f,'front',1,height,front.metadata),source(s,'left',depth,height,left.metadata)];
  const [a,b]=refs;
  const [,frontStep]=a.shelf,[elbow,leftStep]=b.shelf;
  const [innerEnd,frontLow]=a.lower,[,leftLow]=b.lower;
  const calibrationError=Math.max(Math.abs(frontStep-leftStep),Math.abs(frontLow-leftLow));
  // Two independent elevation observations must agree within the established
  // projection tolerance before either may influence the model.
  if(calibrationError>tolerance)return null;
  const mid=mean([frontStep,leftStep]), low=mean([frontLow,leftLow]);
  const ring=a.ring.map(([x,z],i)=>[x,i>=4?mid:i>=2?height:0]);
  const descend={kind:'edge',from:ring[4],to:[innerEnd,low]};
  const calibrated=[
    {...a,ring,lines:[descend]},
    {...b,ring:[[0,0],[depth,0],[depth,mid],[elbow,mid],[elbow,height],[0,height]],
      lines:[{kind:'hidden',from:[elbow,low],to:[depth,low]}]}
  ];
  const plans=hypotheses(calibrated,correspondence(calibrated)).filter(plan=>plan.kind==='oblique-depth-bands');
  return plans.length?{refs,plans,calibrationError}:null;
}
