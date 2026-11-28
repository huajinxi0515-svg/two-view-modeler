import {sweepSections} from './section-sweep.mjs';
import {fitEnvelope} from './contour.mjs';

// A straight slope between two flats can appear as many short segments when
// its raster boundary is serrated. Fit the entire profile and leave the
// independent projection audit to check the resulting geometry.
function fitFlatSlopeFlat(values,tolerance){
  const n=values.length-1;
  const pad=Math.max(4,Math.round(n*.09));
  const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const low=median(values.slice(0,pad)),high=median(values.slice(-pad));
  if(high-low<.15)return null;
  const samples=values.map((value,i)=>i&&i<n?median(values.slice(i-1,i+2)):value);
  const crossing=fraction=>samples.findIndex(value=>value>=low+(high-low)*fraction);
  const first=crossing(.25),last=crossing(.75);
  if(first<0||last<=first)return null;
  const estimatedStart=2*first-(first+last)/2;
  const estimatedEnd=2*last-(first+last)/2;
  const search=Math.max(3,Math.ceil(n*.04));
  let best;
  for(let start=Math.max(pad,Math.floor(estimatedStart)-search);start<=Math.min(n*.65,estimatedStart+search);start++){
    for(let end=Math.max(start+Math.ceil(n*.25),Math.floor(estimatedEnd)-search);end<=Math.min(n-pad,estimatedEnd+search);end++){
      let total=0,outliers=0;
      for(let i=0;i<=n;i++){
        const expected=low+(high-low)*Math.max(0,Math.min(1,(i-start)/(end-start)));
        const error=Math.abs(expected-samples[i]);
        if(error>tolerance)outliers++;
        total+=Math.min(error,tolerance*2)**2;
      }
      if(outliers>n*.08||best&&total>=best.total)continue;
      best={start,end,total};
    }
  }
  if(!best)return null;
  const {start,end}=best;
  return [[0,start/n,low,low],[start/n,end/n,low,high],[end/n,1,high,high]];
}

// A rear extension can cover part of the lower slope in the top view. Its
// underside must agree with the corresponding hidden lines in both drawings.
export function undersideRelief(views){
  const [front,top]=views;
  if(!front?.lower||!top?.upper)return null;
  const fw=front.r-front.l,tw=top.r-top.l;
  const tolerance=Math.max(2.2/fw,.006);
  const lower=front.lower.map(y=>(front.b-y)/fw);
  const floorFit=fitEnvelope(lower,tolerance);
  const floor=floorFit.length===3?floorFit:fitFlatSlopeFlat(lower,tolerance);
  if(!floor)return null;
  const roof=fitEnvelope(front.upper.map(y=>(front.b-y)/fw),tolerance);
  const frontProfiles=[floor,roof];
  const topProfiles=[top.upper,top.lower].map(line=>fitEnvelope(line.map(y=>(y-top.t)/tw),Math.max(2.2/tw,.006)));
  const [back,near]=topProfiles;
  const slope=floor.find(([a,b,y0,y1])=>b-a>.25&&y1-y0>.15);
  if(!slope||floor.length!==3||roof.length!==1||near.length!==1)return null;
  const [begin,end,,ceiling]=slope;
  const shoulder=back.findIndex(([a,,z],i)=>i>0&&a>begin+.06&&a<end-.05&&back[i-1][3]-z>.12);
  if(shoulder<1)return null;
  const start=back[shoulder][0],divider=back[shoulder-1][3];
  const sample=(profile,x,side)=>{
    const [a,b,v0,v1]=profile.find(([a,b])=>side<0?x>a&&x<=b:x>=a&&x<b)??profile.at(side<0?-1:0);
    return v0+(v1-v0)*(x-a)/(b-a);
  };
  const cuts=[...new Set([...frontProfiles,...topProfiles].flatMap(parts=>parts.flatMap(p=>p.slice(0,2))))].sort((a,b)=>a-b);
  const section=(x,side,relief)=>{
    const y0=sample(floor,x,side),y1=sample(roof,x,side),z0=sample(back,x,side),z1=sample(near,x,side);
    if(!relief)return {outline:[[x,y0,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1]],boxes:[[y0,y1,z0,z1]]};
    return {outline:[[x,ceiling,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1],[x,y0,divider],[x,ceiling,divider]],boxes:[[y0,y1,divider,z1],[ceiling,y1,z0,divider]]};
  };
  const mesh=sweepSections(cuts,(x,side)=>section(x,side,
    (side<0?x>start:x>=start)&&(side<0?x<=end:x<end)));
  if(!mesh)return null;
  return {type:'斜面与后伸台阶组合体',...mesh,
    reliefParameters:{frontProfiles,topProfiles,start,end,divider,ceiling}};
}
