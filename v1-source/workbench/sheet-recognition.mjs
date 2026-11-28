import {cropBounds,dimensionRegions,overlapRatio,pictorialEvidence,recoverDetachedCorner,splitNeighbors,textRegions} from './sheet-regions.mjs';
import {affine,compose,cropMapping,identity,mapPoint,originalMapping,turnToPrevious} from './sheet-coordinates.mjs';
import {preparePhoto} from '../preprocess.mjs';
import {circle,components} from '../round.mjs';
import {estimateTilt} from '../photo.mjs';
import {joinAndClassify,vectorize} from '../experiments/phase03-8/vectorize.mjs';

const span=(box,axis)=>box[axis+2]-box[axis];
const mid=(box,axis)=>(box[axis]+box[axis+2])/2;
const pixels=box=>span(box,0)*span(box,1);
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

export function cropPixels(image,box) {
  const [left,top,right,bottom]=box;
  const width=right-left,height=bottom-top;
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++){
    const start=((top+y)*image.width+left)*4;
    data.set(image.data.subarray(start,start+width*4),y*width*4);
  }
  return {width,height,data};
}

function remap(image,width,height,matrix){
  const data=new Uint8ClampedArray(width*height*4).fill(255);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [u,v]=mapPoint(matrix,[x,y]).map(Math.round);
    if(u<0||u>=image.width||v<0||v>=image.height)continue;
    const k=(v*image.width+u)*4,j=(y*width+x)*4;
    data[j]=image.data[k];data[j+1]=image.data[k+1];data[j+2]=image.data[k+2];
  }
  return {width,height,data};
}

export function quarter(image,turn){
  const {width:w,height:h}=image;
  if(!turn)return image;
  return remap(image,turn%2?h:w,turn%2?w:h,turnToPrevious(w,h,turn));
}

export function inkMask(image,threshold=145,blueOnly=true) {
  const {width:w,height:h,data}=image;
  const ink=new Uint8Array(w*h);
  let strong=0;
  for(let k=0;k<ink.length;k++){
    const p=k*4,r=data[p],g=data[p+1],b=data[p+2];
    if(data[p+3]>100&&b-r>=12&&g-r>=3&&b-g>=1&&(r+g+b)/3<224){ink[k]=1;strong++;}
  }
  if(blueOnly&&strong>=Math.max(130,ink.length*.0013))return {w,h,ink,color:true};
  const mask=preparePhoto(image,threshold).image.data;
  for(let k=0;k<ink.length;k++)ink[k]=Number(mask[k*4]<128);
  return {w,h,ink,color:false};
}

function slim(component,w,h) {
  const box=component.bounds;
  const u=span(box,0)+1,v=span(box,1)+1;
  const n=component.queue.length;
  if(Math.max(u,v)<Math.min(w,h)*.37)return false;
  return Math.min(u,v)<Math.max(11,Math.max(u,v)*.12)&&n<Math.max(u,v)*12;
}

function lineFit(queue,w,axis){
  let sx=0,sy=0,xx=0,xy=0;
  for(const k of queue){
    const point=[k%w,Math.floor(k/w)],x=point[axis],y=point[1-axis];
    sx+=x;sy+=y;xx+=x*x;xy+=x*y;
  }
  const n=queue.length,m=(n*xy-sx*sy)/(n*xx-sx*sx);
  return {m,b:(sy-m*sx)/n};
}

function pageFrame(mask,parts) {
  const {w,h}=mask;
  // Detect four near-page-length edges. A partial frame is reported separately.
  const rules=[
    {along:1,at:0,extent:h,from:w,near:true},
    {along:1,at:0,extent:h,from:w,near:false},
    {along:0,at:1,extent:w,from:h,near:true},
    {along:0,at:1,extent:w,from:h,near:false}
  ];
  const all=rules.map(({along,at,extent,from,near})=>{
    // A connected rectangular frame is usually one component. Fit only its
    // pixels in the candidate border band, and require support along most rows.
    const band=Math.max(12,Math.floor(from*.19));
    let best;
    for(const component of parts) {
      if(span(component.bounds,along)<extent*.62)continue;
      const points=component.queue.filter(k=>{
        const value=at===0?k%w:Math.floor(k/w);
        const station=along===0?k%w:Math.floor(k/w);
        return station>extent*.13&&station<extent*.87&&(near?value<band:value>=from-band);
      });
      if(points.length<extent*.44)continue;
      const occupied=new Set(points.map(k=>along===0?k%w:Math.floor(k/w)));
      if(occupied.size<extent*.62)continue;
      const fit=lineFit(points,w,along);
      if(!Number.isFinite(fit.m)||Math.abs(fit.m)>.21)continue;
      const errors=points.filter(k=>{
        const p=[k%w,Math.floor(k/w)];
        return Math.abs(p[at]-fit.m*p[along]-fit.b)<=extent*.012;
      });
      if(errors.length<points.length*.75)continue;
      if(!best||errors.length>best.count)best={...fit,count:errors.length};
    }
    return best;
  });
  const hits=all.filter(Boolean).length;
  if(hits!==4)return {hits};
  const [l,r,t,b]=all;
  const intersection=(vertical,horizontal)=>{
    const y=(horizontal.m*vertical.b+horizontal.b)/(1-horizontal.m*vertical.m);
    return [vertical.m*y+vertical.b,y];
  };
  const quad=[intersection(l,t),intersection(r,t),intersection(r,b),intersection(l,b)];
  if(quad.some(([x,y])=>x<-.03*w||y<-.03*h||x>w*1.03||y>h*1.03)||
     quad[1][0]-quad[0][0]<w*.55||quad[3][1]-quad[0][1]<h*.55)return {hits};
  return {hits,quad};
}

function rectify(image,[a,b,c,d]){
  const distance=([x,y],[u,v])=>Math.hypot(x-u,y-v);
  const width=Math.round((distance(a,b)+distance(d,c))/2),height=Math.round((distance(a,d)+distance(b,c))/2);
  const [dx1,dy1]=b.map((v,i)=>v-c[i]),[dx2,dy2]=d.map((v,i)=>v-c[i]);
  const [sx,sy]=a.map((v,i)=>v-b[i]+c[i]-d[i]);
  const determinant=dx1*dy2-dx2*dy1;
  if(width<2||height<2||Math.abs(determinant)<1e-8)return {image,toScan:identity};
  const g=(sx*dy2-dx2*sy)/determinant,h=(dx1*sy-sx*dy1)/determinant;
  const [u,v]=[width-1,height-1];
  const toScan=[
    (b[0]*(1+g)-a[0])/u,(d[0]*(1+h)-a[0])/v,a[0],
    (b[1]*(1+g)-a[1])/u,(d[1]*(1+h)-a[1])/v,a[1],
    g/u,h/v,1
  ];
  return {image:remap(image,width,height,toScan),toScan};
}

function turnBox(box,w,h,turn){
  const [a,b,c,d]=box;
  if(turn===1)return [h-1-d,a,h-1-b,c];
  if(turn===2)return [w-1-c,h-1-d,w-1-a,h-1-b];
  if(turn===3)return [b,w-1-c,d,w-1-a];
  return box;
}

function candidates(mask,parts){
  const {w,h,ink}=mask,small=Math.min(w,h),region=w*h;
  const core=[];
  const header=[];
  const close=[];
  for(const part of parts.flatMap(part=>part.queue.length>=small*.72?splitNeighbors(part,mask):[part])){
    const box=part.bounds,u=span(box,0)+1,v=span(box,1)+1,count=part.queue.length;
    if(count>=6&&Math.min(u,v)<=small*.053&&Math.max(u,v)<=small*.34&&
      (Math.max(u,v)<small*.043||count>u*v*.08))header.push(box);
    if(count<small*.36||u<small*.075||v<small*.06||slim(part,w,h))continue;
    if(u*v>region*.49){close.push({box,count,touches:true,evidence:{kind:'review'}});continue;}
    if(u>w*.55&&v>h*.57&&count<u*v*.07)continue;
    // Exclude a neighboring drawing interrupted by an image boundary only
    // when it is substantially narrower than its orthogonal extent.
    const touches=box[0]<=1||box[1]<=1||box[2]>=w-2||box[3]>=h-2;
    if(touches&&Math.min(u/v,v/u)<.44)continue;
    const duplicate=core.some(item=>box[0]>=item.box[0]&&box[1]>=item.box[1]&&box[2]<=item.box[2]&&box[3]<=item.box[3]);
    if(!duplicate)core.push({box,count,touches,separation:part.separation});
    if(core.length>=12)break;
  }
  // One cropped photograph can legitimately contain a single large figure.
  // Keep it reviewable without supplying an automatic view label.
  if(!core.length&&close.length===1)core.push(close[0]);
  if(core.length<2){
    const arcs=parts.filter(part=>part.queue.length>=small*.20&&
      Math.min(span(part.bounds,0),span(part.bounds,1))>=small*.065).slice(0,6);
    const fitted=[];
    for(const [i,a] of arcs.entries())for(const b of arcs.slice(i+1)){
      const box=a.bounds.map((v,k)=>k<2?Math.min(v,b.bounds[k]):Math.max(v,b.bounds[k]));
      if(core.some(item=>overlapRatio(item.box,box)>.72))continue;
      const ratio=Math.min(a.queue.length,b.queue.length)/Math.max(a.queue.length,b.queue.length);
      if(ratio<.22||Math.min(span(box,0),span(box,1))<small*.16)continue;
      const queue=[...a.queue,...b.queue];
      if(circle({bounds:box,queue},w,.075))fitted.push({box,count:queue.length,touches:false,evidence:{kind:'review',basis:'shared-circle'}});
    }
    if(fitted.length===1)core.push(fitted[0]);
  }
  const take=core.slice(0,12).map(item=>{
    const {box}=item;
    const stretch=(axis,reverse)=>{
      const n=span(box,axis)+1,m=span(box,1-axis)+1;
      let max=0;
      for(let i=Math.floor(m*.82);i<m;i++) {
        let longest=0,run=0,holes=0;
        for(let j=0;j<n;j++) {
          const k=reverse?m-1-i:i;
          const [x,y]=axis===0?[box[0]+j,box[1]+k]:[box[0]+k,box[1]+j];
          if(ink[y*w+x]){run+=1+holes;holes=0;}
          else if(++holes>2){longest=Math.max(longest,run);run=holes=0;}
        }
        max=Math.max(max,longest,run);
      }
      return max/n;
    };
    return {...item,bottom:[stretch(0,false),stretch(1,false),stretch(0,true),stretch(1,true)]};
  });
  return {take,header};
}

function align(a,b,axis) {
  const u=span(a,axis),v=span(b,axis);
  return Math.exp(-2.4*(Math.abs(Math.log(u/v))+
    (Math.abs(mid(a,axis)-mid(b,axis))/Math.max(u,v))));
}

function layout(blocks,headers,angle,width,height) {
  const trials=[];
  const gap=(a,b,axis)=>Math.abs(mid(a,axis)-mid(b,axis))-(span(a,axis)+span(b,axis))*.5;
  const near=(a,b,axis)=>gap(a,b,axis)>-Math.min(span(a,axis),span(b,axis))*.08&&
    gap(a,b,axis)<Math.max(span(a,axis),span(b,axis))*.88&&align(a,b,1-axis)>.41;
  for(const [i,front] of blocks.entries()){
    const f=front.box;
    for(const system of angle==='auto'?['first','third']:[angle]){
      const sign=system==='first'?1:-1;
      const tops=blocks.map((region,index)=>({region,index})).filter(({region,index})=>
        i!==index&&near(f,region.box,1)&&sign*(mid(region.box,1)-mid(f,1))>0);
      const sides=blocks.map((region,index)=>({region,index})).filter(({region,index})=>
        i!==index&&near(f,region.box,0)&&sign*(mid(region.box,0)-mid(f,0))>0);
      for(const top of [null,...tops])for(const left of [null,...sides]){
        if(!top&&!left||top?.index===left?.index)continue;
        const roles={front:i};
        let score=0,coverage=0;
        const ceiling=Math.min(f[1],top?.region.box[1]??Infinity,left?.region.box[1]??Infinity);
        const glyphs=headers.filter(h=>mid(h,1)<ceiling-6&&mid(h,1)>ceiling-height*.43&&
          mid(h,0)>f[0]-width*.24&&mid(h,0)<f[2]+width*.38&&span(h,1)<Math.min(width,height)*.056);
        const horizontalText=glyphs.some(h=>span(h,0)>3.25*span(h,1)&&span(h,0)>Math.min(width,height)*.045)||
          glyphs.some((h,j)=>glyphs.filter((p,k)=>k!==j&&Math.abs(mid(h,1)-mid(p,1))<
            Math.max(5,span(h,1)*.62)&&Math.abs(mid(h,0)-mid(p,0))<width*.41).length>=3);
        if(top){
          roles.top=top.index;
          score+=align(f,top.region.box,0);
          coverage+=Math.sqrt(pixels(top.region.box));
          // A long lower horizontal boundary supports an elevation against a
          // plan ending at a diamond vertex. The cue is weaker than alignment.
          score+=.38*(front.bottom-top.region.bottom);
        }
        if(left){
          roles.left=left.index;
          score+=align(f,left.region.box,1)*.92;
          score+=.22*clamp(Math.log(span(f,0)/span(left.region.box,0)),-.6,.6);
          coverage+=Math.sqrt(pixels(left.region.box));
        }
        if(top&&left) {
          const depth=span(top.region.box,1)/span(left.region.box,0);
          if(depth<.58||depth>1.75)continue;
          score+=.85*Math.exp(-2*Math.abs(Math.log(depth)));
        }
        score+=.23*(coverage+Math.sqrt(pixels(f)))/Math.min(width,height);
        if(horizontalText)score+=.47;
        trials.push({roles,system,score,header:horizontalText});
      }
    }
  }
  return trials;
}

export function classifyLayout(options,{projection='auto',orientation='auto'}={}) {
  const trials=[];
  for(const item of options){
    if(orientation!=='auto'&&item.turn!==Number(orientation))continue;
    for(const candidate of layout(item.regions,item.header,projection,item.width,item.height)){
      const uprightBias=item.turn===0?.055:0;
      trials.push({...candidate,turn:item.turn,score:candidate.score+uprightBias});
    }
  }
  trials.sort((a,b)=>b.score-a.score);
  const best=trials[0];
  if(!best)return {best:null,margin:0,certainty:'low'};
  const nearest=trials.find(item=>item.turn!==best.turn||item.system!==best.system||
    Object.keys(best.roles).some(role=>best.roles[role]!==item.roles[role]));
  const margin=nearest?best.score-nearest.score:.7;
  const used=Object.keys(best.roles).length;
  const alignment=best.score>=.7;
  const certainty=!alignment||margin<.035?'low':margin>=.13||used===3&&margin>=.08?'high':'medium';
  return {best,margin,certainty};
}

function pictorialRegions(image,actual,detected,threshold){
  const {width,height}=image;
  const inspect=(item,requireBlue,allowWeakAxis=false)=>{
    const raster=cropPixels(image,cropBounds(item.box,[],width,height));
    const trace=vectorize(raster,{threshold,requireBlue});
    return pictorialEvidence(trace.lines,raster.width,raster.height,{allowWeakAxis});
  };
  const primary=detected.take.map(item=>({...item,evidence:item.evidence??inspect(item,actual.color)}));
  const accepted=primary.filter(item=>!item.evidence),pictorial=primary.filter(item=>item.evidence);
  const header=detected.header.slice();
  if(actual.color){
    const contrast=inkMask(image,threshold,false);
    const secondary=candidates(contrast,components(contrast));
    header.push(...secondary.header.filter(box=>!header.some(other=>overlapRatio(box,other)>.70)));
    for(const item of secondary.take.filter(item=>primary.every(original=>overlapRatio(item.box,original.box)<.16))){
      const evidence=inspect(item,false,true);
      if(evidence)pictorial.push({...item,evidence});
    }
  }
  return {accepted,pictorial,header};
}
function pipeline(image,threshold){
  const mask=inkMask(image,threshold),parts=components(mask);
  const border=pageFrame(mask,parts);
  if(!border.quad)return {image,border,toScan:identity};
  // Keep image axes meaningful when the user corrects a right-angle rotation.
  return {...rectify(image,border.quad),border};
}

export function recognizeSheet(input,{threshold=145,projection='auto',orientation='auto',originalSize=[input.width,input.height]}={}) {
  const page=pipeline(input,threshold);
  const mask=inkMask(page.image,threshold);
  const data=new Uint8ClampedArray(mask.ink.length*4).fill(255);
  for(let i=0;i<mask.ink.length;i++)if(mask.ink[i])data.fill(0,i*4,i*4+3);
  const angle=estimateTilt({width:mask.w,height:mask.h,data});
  let aligned=page.image,alignedToPage=identity;
  if(Math.abs(angle)>=3&&Math.abs(angle)<=9&&!page.border.quad){
    const rad=angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad),cx=(mask.w-1)/2,cy=(mask.h-1)/2;
    alignedToPage=affine(c,s,cx-c*cx-s*cy,-s,c,cy+s*cx-c*cy);
    aligned=remap(aligned,mask.w,mask.h,alignedToPage);
  }
  const actual=inkMask(aligned,threshold),parts=components(actual);
  const {accepted:take,pictorial,header}=pictorialRegions(aligned,actual,candidates(actual,parts),threshold);
  const w=aligned.width,h=aligned.height;
  const options=[0,1,2,3].map(turn=>{
    const width=turn%2?h:w,height=turn%2?w:h;
    const regions=take.map(item=>({...item,box:turnBox(item.box,w,h,turn),bottom:item.bottom[turn]}));
    const headerBoxes=header.map(box=>turnBox(box,w,h,turn));
    return {turn,width,height,header:headerBoxes,regions};
  });
  const choice=classifyLayout(options,{projection,orientation});
  const turn=choice.best?.turn??(orientation==='auto'?0:Number(orientation));
  const {width,height,regions}=options[turn];
  const mapping=originalMapping(input,originalSize,compose(compose(page.toScan,alignedToPage),turnToPrevious(w,h,turn)));
  const roles=Object.entries(choice.best?.roles??{});
  const selected=options[turn];
  const nonViews=pictorial.map(item=>({...item,box:turnBox(item.box,w,h,turn)}));
  const drawings=[...regions,...nonViews];
  const notices=textRegions(selected.header,drawings.map(item=>item.box),width,height).map(box=>({
    box,evidence:{kind:'text'},count:0
  }));
  const image=quarter(aligned,turn);
  const scanMask=turn?inkMask(image,threshold):actual;
  const arrows=dimensionRegions(scanMask,components(scanMask),[...drawings,...notices].map(item=>item.box));
  const all=[...drawings,...notices,...arrows];
  const seedBoxes=all.map(item=>item.box);
  const roleByIndex=new Map(roles.map(([role,index])=>[index,role]));
  const traces=new Map();
  const analyze=crop=>vectorize(cropPixels(image,crop),{threshold,requireBlue:actual.color,measureWidth:true});
  for(const i of roleByIndex.keys()){
    const item=all[i],crop=cropBounds(item.box,seedBoxes,width,height);
    const trace=analyze(crop);
    const recovered=recoverDetachedCorner(scanMask,item.box,crop,trace);
    traces.set(i,{crop,trace});
    if(recovered)all[i]={...item,box:recovered.box,cropRecovery:{seedBox:item.box,corners:recovered.corners}};
  }
  const boxes=all.map(item=>item.box);
  const output=all.map(({box,count,touches,evidence,separation,cropRecovery},i)=>{
    const role=roleByIndex.get(i)??null;
    const crop=cropBounds(box,boxes,width,height);
    const kind=evidence?.kind??(separation?'review':'drawing');
    const confidence=role?(touches||separation)&&choice.certainty==='high'?'medium':choice.certainty:'low';
    const item={id:'region-'+(i+1),box,crop,role,confidence,kind,evidence,separated:Boolean(separation),
      mapping:cropMapping(crop,mapping),touches:Boolean(touches),pixels:count,...(cropRecovery?{cropRecovery}:{})};
    if(!role)return item;
    const previous=traces.get(i);
    const picked=previous.crop.every((value,k)=>value===crop[k])?previous.trace:analyze(crop);
    let result=picked;
    try{result=joinAndClassify(picked,item.crop.slice(0,2));}catch{}
    item.trace={width:picked.width,height:picked.height,lines:result.lines.map(line=>({
      kind:line.kind??({continuous:'edge',dashed:'hidden','centerline-candidate':'center-candidate'}[line.style.type]??'uncertain'),
      from:line.joined?.[0]??line.from,to:line.joined?.[1]??line.to
    }))};
    return item;
  });
  return {image,mapping,turn,tilt:aligned===page.image?0:angle,border:page.border,color:actual.color,
    projection:choice.best?.system??null,margin:choice.margin,regions:output,header:choice.best?.header??false};
}
