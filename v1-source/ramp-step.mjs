// A ramp with a raised rear platform. The front supplies the ramp and height;
// the interior line in the plan supplies the platform's front boundary.
import {extractContour,fitEnvelope} from './contour.mjs';

function fitLine(points){
  const n=points.length;
  const mx=points.reduce((s,p)=>s+p[0],0)/n,my=points.reduce((s,p)=>s+p[1],0)/n;
  const denominator=points.reduce((s,p)=>s+(p[0]-mx)**2,0);
  const slope=points.reduce((s,p)=>s+(p[0]-mx)*(p[1]-my),0)/denominator;
  return x=>my+slope*(x-mx);
}

export function rampPlatform(images,overlays){
  const [front,top]=overlays??images.map(extractContour);
  if(!front.upper||!top.upper)return null;
  const fw=front.r-front.l,tw=top.r-top.l;
  const frontHeight=front.upper.map(y=>(front.b-y)/fw);
  const band=Math.max(2,Math.round(fw*.012));
  const jumps=[];
  for(let i=band;i<fw-band;i++)if(frontHeight[i+band]-frontHeight[i-band]>.13)jumps.push(i);
  if(!jumps.length||jumps.at(-1)-jumps[0]>fw*.05)return null;
  const start=Math.round((jumps[0]+jumps.at(-1))/2),step=start/fw;
  if(step<.16||step>.65)return null;
  const rampPoints=frontHeight.slice(band,jumps[0]-band).map((y,i)=>[(i+band)/fw,y]);
  if(rampPoints.length<8)return null;
  const ramp=fitLine(rampPoints),rise=ramp(step)-ramp(0);
  if(rise<.06||rise>.75*step||rampPoints.some(([x,y])=>Math.abs(ramp(x)-y)>.022))return null;
  const high=frontHeight.slice(jumps.at(-1)+band).sort((a,b)=>a-b);
  const roof=high[Math.floor(high.length/2)];
  if(high.at(-1)-high[0]>.045||roof-ramp(step)<.12)return null;
  const [frontImage,topImage]=images;
  let end=start,misses=0;
  for(let i=start+band;i<=fw;i++){
    const y=Math.round(front.b-ramp(i/fw)*fw),x=front.l+i;
    let found=false;
    for(let dy=-band;dy<=band;dy++)if(frontImage.data[((y+dy)*frontImage.width+x)*4]<128)found=true;
    if(found){end=i;misses=0}else if(++misses>band*4)break;
  }
  if(end-start<fw*.13||roof-ramp(end/fw)<.08)return null;
  const boundary=[];
  const margin=Math.max(4,Math.round(tw*.025));
  for(let i=Math.ceil(step*tw)+margin;i<tw-margin;i++){
    const line=[];
    for(let y=Math.ceil(top.upper[i])+margin;y<top.lower[i]-margin;y++){
      if(topImage.data[(y*topImage.width+top.l+i)*4]<128)line.push(y);
    }
    if(line.length&&line.length<=margin*2)boundary.push([i/tw,(line[Math.floor(line.length/2)]-top.t)/tw]);
  }
  if(boundary.length<tw*(1-step)*.65)return null;
  let divider=fitLine(boundary);
  const support=boundary.filter(([x,z])=>Math.abs(divider(x)-z)<.04);
  if(support.length<boundary.length*.83)return null;
  divider=fitLine(support);
  if(Math.abs(divider(1)-divider(step))<.10)return null;
  const edges=[top.upper,top.lower].map(line=>fitEnvelope(line.map(y=>(y-top.t)/tw),Math.max(2/tw,.007)));
  const read=(segments,x)=>{
    const [a,b,z0,z1]=segments.find(([a,b])=>x>=a&&x<=b)??segments.at(-1);
    return z0+(z1-z0)*(x-a)/(b-a);
  };
  // This construction assumes continuous outer depth and a common flat base.
  if(edges.some(parts=>parts.some((part,i)=>i&&Math.abs(part[2]-parts[i-1][3])>.012)))return null;
  if(front.lower.some(y=>Math.abs(y-front.b)>Math.max(4,fw*.025)))return null;
  const cuts=[...new Set([0,step,end/fw,1,...edges.flatMap(parts=>parts.map(p=>p[0]))])].sort((a,b)=>a-b);
  const vertices=[],indices=[];
  const quad=(...points)=>{
    const k=vertices.length/3;vertices.push(...points.flat());indices.push(k,k+1,k+2,k,k+2,k+3);
  };
  const ring=x=>{
    const back=read(edges[0],x),near=read(edges[1],x),height=ramp(Math.min(x,end/fw));
    const split=x<step?back:divider(x);
    if(height<.02||near-back<.02||x>=step&&(split-back<.015||near-split<.015))throw Error('平台边界超出俯视图');
    return {a:[x,0,back],b:[x,0,near],c:[x,height,near],d:[x,height,back],e:[x,height,split],f:[x,roof,split],g:[x,roof,back]};
  };
  for(let i=0;i<cuts.length-1;i++){
    const left=ring(cuts[i]),right=ring(cuts[i+1]),raised=cuts[i]>=step;
    const outline=raised?'abcefg':'abcd';
    for(let j=0;j<outline.length;j++){
      const a=outline[j],b=outline[(j+1)%outline.length];
      quad(left[b],left[a],right[a],right[b]);
    }
    if(i===0)quad(left.a,left.b,left.c,left.d);
    if(cuts[i]===step)quad(left.d,left.e,left.f,left.g);
    if(i===cuts.length-2){quad(right.d,right.c,right.b,right.a);quad(right.g,right.f,right.e,right.d)}
  }
  return {vertices,indices,type:'斜坡与后侧平台组合体'};
}
