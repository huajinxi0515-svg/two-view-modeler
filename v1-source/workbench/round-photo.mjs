import {circle,components} from '../round.mjs';
import {classifyTrace} from '../line-style.mjs';
import {findCircleCenterlines} from '../centerlines.mjs';
import {originalPoint,preparePhoto,straighten} from '../preprocess.mjs';
import {normalizeProjection} from '../experiments/phase03-5a/projection-lines.mjs';
import {mapPoint} from './sheet-coordinates.mjs';
import {boreReference,singleBoreDepth} from './bore-depth.mjs';

const turn=2*Math.PI;
const axis=[0,0,1];
const boxRing=({l,t,r,b})=>[[l,t],[r,t],[r,b],[l,b]];
const edges=(ring,kind='outline')=>ring.map((from,i)=>({kind,from,to:ring[(i+1)%ring.length]}));
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];

function withoutDraftingAxes(image){
  const {width:w,height:h,data}=image;
  const red=p=>data[p]-data[p+1]>12&&data[p]-data[p+2]>10;
  const dark=p=>data[p+3]>=100&&data[p]*.299+data[p+1]*.587+data[p+2]*.114<145;
  let l=w,t=h,r=-1,b=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=(y*w+x)*4;
    if(red(p)||!dark(p))continue;
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
  }
  if(Math.min(r-l,b-t)<25)return image;
  const band=Math.max(2,Math.round(Math.min(r-l,b-t)*.012));
  let out;
  for(const [axis,middle,start,end,limit] of [[0,(l+r)/2,t,b,h],[1,(t+b)/2,l,r,w]]){
    const offset=(across,along)=>(axis?(across*w+along):(along*w+across))*4;
    for(let cross=Math.ceil(middle-band);cross<=middle+band;cross++){
      const has=(from,to)=>{
        let hits=0;
        for(let along=from;along<to;along++)if(red(offset(cross,along))&&++hits===2)return true;
        return false;
      };
      // A red line centered on the outline and extending past both ends
      // is drafting evidence. Preserve colored part edges elsewhere.
      const quarter=Math.floor((end-start)/4);
      if(!has(Math.max(0,start-band*5),start)||!has(end+1,Math.min(limit,end+1+band*5))||
        !has(start+quarter,start+2*quarter)||!has(end-2*quarter,end-quarter))continue;
      out??=new Uint8ClampedArray(data);
      for(let along=0;along<limit;along++){
        const p=offset(cross,along);
        if(!red(p))continue;
        // Drafting ink can cover a rim at the crossing. Require existing
        // transverse ink on both sides before keeping that short overlap.
        const across=[Math.floor(middle-band)-1,Math.ceil(middle+band)+1];
        const transverse=across.every(col=>{
          const q=offset(col,along);
          return dark(q)&&!red(q);
        });
        out.fill(transverse?0:255,p,p+3);
      }
    }
  }
  return out?{width:w,height:h,data:out}:image;
}

function prepare(view,threshold){
  const prepared=preparePhoto(withoutDraftingAxes(view.image),threshold);
  const fixed=prepared.photographic?straighten(prepared.image):{image:prepared.image,transform:null};
  const {width:w,height:h,data}=fixed.image,ink=new Uint8Array(w*h);
  if(prepared.binary)for(let i=0;i<ink.length;i++)ink[i]=Number(data[i*4]<128);
  const parsed={w,h,ink};
  return {...parsed,parts:components(parsed),transform:fixed.transform,metadata:view.metadata};
}

function measuredCircle(part,view){
  const [l,t,r,b]=part.bounds;
  const guess={x:(l+r)/2,y:(t+b)/2,rad:(r-l+b-t)/4};
  const direct=circle(part,view.w);
  if(direct&&direct.bound-direct.rad<=Math.max(2,direct.rad*.035))return direct;
  // A drafting axis extending outside the rim distorts the component's
  // bounding radius. First measure off-axis ink, then require actual chain
  // lines through the fitted center before excluding anything from evidence.
  const strip=Math.max(2,Math.min(4,guess.rad*.045));
  const queue=part.queue.filter(p=>Math.abs(p%view.w-guess.x)>strip&&
    Math.abs(Math.floor(p/view.w)-guess.y)>strip);
  if(queue.length<18)return direct;
  const bounds=queue.reduce(([l,t,r,b],p)=>{
    const x=p%view.w,y=Math.floor(p/view.w);
    return [Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)];
  },[view.w,view.h,0,0]);
  const fitted=circle({bounds,queue},view.w,.08);
  if(!fitted||Math.hypot(fitted.x-guess.x,fitted.y-guess.y)>Math.max(2,fitted.rad*.055))return direct;
  const axes=findCircleCenterlines(view.ink,view.w,view.h,[fitted]);
  return axes.length?{...fitted,basis:'ring-with-drafting-axes'}:direct;
}

function centeredRing(part,view,ring){
  const strokes=edges(ring).map(({from,to})=>{
    const axis=from[0]===to[0]?0:1;
    const edge=from[axis],low=Math.min(from[1-axis],to[1-axis]),high=Math.max(from[1-axis],to[1-axis]);
    const cross=high-low,range=Math.max(3,Math.ceil(cross*.03));
    const votes=new Map();
    for(const p of part.queue){
      const point=[p%view.w,Math.floor(p/view.w)];
      if(Math.abs(point[axis]-edge)>range||point[1-axis]<low+cross*.15||
        point[1-axis]>high-cross*.15)continue;
      votes.set(point[axis],(votes.get(point[axis])??0)+1);
    }
    // Use the center of the supported stroke columns, excluding antialiased
    // corner pixels and any isolated component extrema.
    const strong=[...votes].filter(([,count])=>count>=cross*.36);
    const weight=strong.reduce((sum,[,count])=>sum+count,0);
    return {axis,center:weight?strong.reduce((sum,[value,count])=>sum+count*value,0)/weight:edge};
  });
  return strokes.map((next,i)=>{
    const previous=strokes[(i+strokes.length-1)%strokes.length];
    return next.axis===0?[next.center,previous.center]:[previous.center,next.center];
  });
}

function measuredRectangle(part,view){
  const [a,c,d,e]=part.bounds;
  if(d-a<24||e-c<14)return null;
  const ring=centeredRing(part,view,boxRing({l:a,t:c,r:d,b:e}));
  if(!edges(ring).every(line=>strokeSupport(view,line)))return null;
  const [[l,t],,[r,b]]=ring;
  return {l,t,r,b};
}

function visiblePlan(view){
  const [outer,...inner]=view.parts;
  if(!outer)return null;
  const disk=measuredCircle(outer,view);
  if(disk){
    const rims=inner.map(part=>measuredCircle(part,view)).filter(Boolean).filter(({x,y,rad})=>
      Math.hypot(x-disk.x,y-disk.y)+rad+Math.max(2,disk.rad*.05)<disk.rad);
    return {circles:rims.length?rims:[disk],width:disk.rad*2,box:{l:disk.x-disk.rad,t:disk.y-disk.rad,
      r:disk.x+disk.rad,b:disk.y+disk.rad},disk:true,outerCircle:disk,roundStock:rims.length>0};
  }
  const box=measuredRectangle(outer,view);
  if(!box)return null;
  const width=box.r-box.l;
  const circles=inner.map(part=>measuredCircle(part,view)).filter(Boolean).filter(({x,y,rad})=>
    Math.min(x-box.l,box.r-x,y-box.t,box.b-y)>rad+Math.max(2,width*.025));
  return circles.length?{circles,width,box,disk:false}:null;
}

function elevation(view){
  const [part]=view.parts;
  if(!part)return null;
  const rect=measuredRectangle(part,view);
  if(rect)return {box:rect,ring:boxRing(rect),seams:[]};
  // A vertical cylinder on a flat rectangular stock has two shoulders at
  // one elevation and a single flat crown. Measure both without the plan.
  const [l,t,r,b]=part.bounds;
  const width=r-l,height=b-t;
  if(width<24||height<20)return null;
  const crown=part.queue.filter(p=>Math.floor(p/view.w)<=t+Math.max(2,height*.04)).map(p=>p%view.w);
  const left=Math.min(...crown),right=Math.max(...crown);
  if(Math.min(left-l,r-right,right-left)<width*.10)return null;
  const shoulders=part.queue.filter(p=>p%view.w<left-width*.05||p%view.w>right+width*.05);
  const high=new Map();
  for(const p of shoulders){
    const x=p%view.w,y=Math.floor(p/view.w);
    high.set(x,Math.min(high.get(x)??Infinity,y));
  }
  const before=[...high].filter(([x])=>l+3<x&&x<left-width*.05).map(([,y])=>y);
  const after=[...high].filter(([x])=>right+width*.05<x&&x<r-3).map(([,y])=>y);
  if(!before.length||!after.length)return null;
  const a=median(before),c=median(after);
  if(Math.abs(a-c)>Math.max(2,width*.009))return null;
  const shoulder=(a+c)/2;
  if(Math.min(shoulder-t,b-shoulder)<height*.14)return null;
  const ring=centeredRing(part,view,
    [[l,shoulder],[left,shoulder],[left,t],[right,t],[right,shoulder],[r,shoulder],[r,b],[l,b]]);
  const [a0,a1,a2,a3,a4, ,a6]=ring;
  if(Math.abs(a1[1]-a4[1])>Math.max(2,width*.009))return null;
  return {ring,box:{l:a0[0],t:a2[1],r:a6[0],b:a6[1]},boss:{
    left:a2[0],right:a3[0],shoulder:(a1[1]+a4[1])/2
  },seams:[{kind:'edge',from:a1,to:a4}]};
}

function taperedElevation(view,tolerance){
  const [part]=view.parts;
  if(!part)return null;
  const [l,t,r,b]=part.bounds,span=r-l;
  if(span<40||b-t<24)return null;
  const rows=new Map();
  for(const p of part.queue){
    const x=p%view.w,y=Math.floor(p/view.w);
    const row=rows.get(y)??{l:x,r:x,count:0};
    row.l=Math.min(row.l,x);
    row.r=Math.max(row.r,x);
    row.count++;
    rows.set(y,row);
  }
  const horizontal=[...rows].filter(([,row])=>row.count>span*.20).map(([y])=>y);
  const midpoint=(t+b)/2;
  const upper=horizontal.filter(y=>y<midpoint),lower=horizontal.filter(y=>y>midpoint);
  if(!upper.length||!lower.length)return null;
  const crown=median(upper),base=median(lower),height=base-crown;
  if(height<20)return null;
  const sideAt=fraction=>{
    const interval=Math.max(2,Math.floor(height*.06));
    const y=Math.round(crown+height*fraction);
    const samples=Array.from({length:interval*2+1},(_,i)=>rows.get(y+i-interval)).filter(Boolean);
    return samples.length>=interval?[median(samples.map(row=>row.l)),median(samples.map(row=>row.r))]:null;
  };
  const upperSide=sideAt(.25),lowerSide=sideAt(.75);
  if(!upperSide||!lowerSide)return null;
  const ends=upperSide.map((x,i)=>{
    const difference=(lowerSide[i]-x)/2;
    return [x-difference,lowerSide[i]+difference];
  });
  const [[topL,baseL],[topR,baseR]]=ends;
  const width=baseR-baseL,topWidth=topR-topL;
  if(topWidth<width*.15||topWidth>width*.92||
    Math.abs(topL+topR-baseL-baseR)>(width*tolerance*2))return null;
  const ring=[[topL,crown],[topR,crown],[baseR,base],[baseL,base]];
  if(!ring.every(([x,y])=>x>=1&&x<view.w-1&&y>=1&&y<view.h-1))return null;
  if(!edges(ring).every(line=>strokeSupport(view,line)))return null;
  return {ring,span:width,ratio:topWidth/width,height:height/width,baseL,base};
}

function distance(point,{from,to}){
  const [dx,dy]=to.map((value,i)=>value-from[i]);
  const [x,y]=point.map((value,i)=>value-from[i]);
  const s=Math.max(0,Math.min(1,(x*dx+y*dy)/(dx*dx+dy*dy)));
  return Math.hypot(x-s*dx,y-s*dy);
}

function strokeSupport(view,{from,to}){
  let hits=0;
  const steps=Math.max(2,Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])));
  for(let step=0;step<=steps;step++){
    const x=Math.round(from[0]+(to[0]-from[0])*step/steps),y=Math.round(from[1]+(to[1]-from[1])*step/steps);
    hits+=Number([-1,0,1].some(dx=>[-1,0,1].some(dy=>
      x+dx>=0&&x+dx<view.w&&y+dy>=0&&y+dy<view.h&&view.ink[(y+dy)*view.w+x+dx])));
  }
  return hits/(steps+1)>=.90;
}

function straightInkBand(view,{from,to},slack,span){
  const dx=to[0]-from[0],dy=to[1]-from[1],length=Math.hypot(dx,dy);
  const reach=Math.ceil(span*.035);
  if(length<16||reach<=slack)return slack;
  const radii=[];
  for(let i=3;i<=17;i++){
    const x=from[0]+i*dx/20,y=from[1]+i*dy/20;
    const marked=s=>{
      const u=Math.round(x-s*dy/length),v=Math.round(y+s*dx/length);
      return u>=0&&v>=0&&u<view.w&&v<view.h&&view.ink[v*view.w+u];
    };
    if(!marked(0))continue;
    const extents=[-1,1].map(sign=>{
      let s=1;
      while(s<=reach&&marked(sign*s))s++;
      return s;
    });
    if(extents.every(s=>s<=reach))radii.push(Math.max(...extents));
  }
  return radii.length>=9?Math.max(slack,median(radii)):slack;
}

function inspectInk(view,lines,circles,span,extraAxes=[]){
  // Permit the raster stroke thickness, but compare metric dimensions with
  // the unchanged projection tolerance later.
  const slack=Math.max(2.25,span*.012);
  const drafting=new Set([...findCircleCenterlines(view.ink,view.w,view.h,circles),...extraAxes].flatMap(line=>line.pixels));
  const lineBands=lines.map(line=>line.kind==='hidden'?slack:straightInkBand(view,line,slack,span));
  const bands=circles.map(({x,y,rad})=>{
    const cap=Math.max(slack,Math.min(rad*.05,span*.023)),samples=[];
    for(let p=0;p<view.ink.length;p++)if(view.ink[p]&&!drafting.has(p)){
      const delta=Math.abs(Math.hypot(p%view.w-x,Math.floor(p/view.w)-y)-rad);
      if(delta<=cap)samples.push(delta);
    }
    for(let i=0;i<samples.length;i++)samples[i]=Math.ceil(samples[i]*2)/2;
    samples.sort((a,b)=>a-b);
    return Math.max(slack,Math.min(cap,samples[Math.floor(samples.length*.97)]??0));
  });
  const remainder=new Uint8Array(view.ink.length);
  let count=0,total=0;
  for(let p=0;p<view.ink.length;p++){
    if(!view.ink[p]||drafting.has(p))continue;
    total++;
    const point=[p%view.w,Math.floor(p/view.w)];
    if(lines.some((line,i)=>distance(point,line)<=lineBands[i])||
      circles.some(({x,y,rad},i)=>Math.abs(Math.hypot(point[0]-x,point[1]-y)-rad)<=bands[i]))continue;
    remainder[p]=1;
    count++;
  }
  const lineSupport=lines.filter(line=>line.kind!=='hidden').every(line=>strokeSupport(view,line));
  const longest=components({w:view.w,h:view.h,ink:remainder})[0];
  return {count,total,lineSupport,circleInkBands:bands,passed:lineSupport&&count<=Math.max(12,total*.045)&&
    (!longest||longest.queue.length<Math.max(18,span*.21))};
}

function dashedTrack(view,box,x,span,tolerance){
  const {t,b}=box,height=b-t;
  const margin=Math.max(2,Math.ceil(height*.027));
  const start=Math.ceil(t+margin),end=Math.floor(b-margin);
  if(end-start<14)return null;
  const band=Math.max(1,Math.floor(span*tolerance));
  const options=[];
  for(let column=Math.ceil(x-band);column<=x+band;column++){
    const trace=[],widths=[];
    for(let row=start;row<=end;row++){
      const p=row*view.w+column,marked=Boolean(view.ink[p]);
      trace.push({marked});
      if(!marked)continue;
      let thickness=1;
      for(const sign of [-1,1])
        for(let side=1;side<=band+2&&view.ink[p+sign*side];side++)thickness++;
      widths.push(thickness);
    }
    if(!widths.length)continue;
    const style=classifyTrace(trace,median(widths),span);
    if(style.type!=='dashed'||style.strokes.length<3||style.gaps.length<2)continue;
    const first=start+trace.findIndex(s=>s.marked),last=start+trace.findLastIndex(s=>s.marked);
    const inkExtent=[(first-t)/height,(last-t)/height];
    // Full-depth evidence uses resolved dash periods near both boundaries.
    const full=inkExtent[0]<=.17&&inkExtent[1]>=.83;
    options.push({column,first,last,inkExtent,full,strokes:style.strokes.length,
      gapLength:Math.max(...style.gaps)*style.strokeWidth,offset:Math.abs(x-column)});
  }
  return options.sort((a,b)=>Number(b.full)-Number(a.full)||a.offset-b.offset||b.strokes-a.strokes)[0]??null;
}

function evidenceDrawing(view,outline,lines,map,scale,circles=[],hiddenComplete=true){
  const ringLines=outline?edges(outline):[];
  return {view,unit:'normalized',hiddenComplete,
    lines:[...ringLines,...lines].map(line=>({...line,from:map(line.from),to:map(line.to)})),
    curves:circles.map(c=>({kind:'edge',geometry:'CIRCLE',center:map([c.x,c.y]),radius:c.rad/scale,startAngle:0,sweepAngle:turn}))};
}

function boreEvidence(view,frame,holes,pixelAt,tolerance){
  const {box}=frame,span=box.r-box.l;
  const tracks=holes.map(({center,radius})=>[-1,1].map(sign=>dashedTrack(view,box,pixelAt(center,sign*radius),span,tolerance)));
  const hidden=tracks.flat().filter(item=>item?.full).map(({column})=>({kind:'hidden',from:[column,box.t],to:[column,box.b]}));
  return {tracks,hidden};
}

function sourceLine(role,raster,id,type,points){
  const matrix=raster.metadata.mapping?.rasterToOriginal;
  const inputPixels=points.map(point=>originalPoint(point,raster.transform));
  const originalPixels=matrix?inputPixels.map(point=>mapPoint(matrix,point.map(value=>value+.5))):null;
  return {id:role+':'+id,view:role,type,pixels:points,inputPixels,originalPixels,
    source:raster.metadata.filename??null,sha256:raster.metadata.sha256??null};
}

function roundFeatures(params,top,plan,observations,depthProof){
  return params.circles.map((circle,i)=>{
    const fit=plan.circles[i],hole=params.type==='through-bores'||params.type==='blind-bore';
    const origin=sourceLine('top',top,'circle-'+(i+1),'circle',[[fit.x,fit.y],[fit.x+fit.rad,fit.y]]);
    const lines=[origin];
    if(hole&&plan.roundStock){
      const {x,y,rad}=plan.outerCircle;
      lines.push(sourceLine('top',top,'stock-rim','circle',[[x,y],[x+rad,y]]));
    }
    for(const {role,raster,frame,bores,floor} of observations){
      if(!hole){
        lines.push(sourceLine(role,raster,'elevation','outline',frame.ring));
        continue;
      }
      for(const [side,track] of (bores?.tracks[i]??[]).entries())if(track)
        lines.push(sourceLine(role,raster,'hole-'+(i+1)+'-track-'+(side+1),'hidden',[[track.column,track.first],[track.column,track.last]]));
      if(floor)lines.push(sourceLine(role,raster,'hole-floor','hidden',[floor.from,floor.to]));
    }
    const unresolved=hole&&depthProof?.state==='unresolved';
    const type=unresolved?'round-hole':params.type==='through-bores'?'through-bore':params.type;
    return {id:'round-'+(i+1),type,parameters:{...circle,axis:params.axis,
      ...(!hole?{height:params.cylinder.height}:unresolved?{}:{depth:depthProof?.depth??params.stock.height})},
      views:[...new Set(lines.map(line=>line.view))],lineIds:lines.map(line=>line.id),lines,
      basis:{radialRmsPixels:fit.rms,circle:fit.basis??'supported-rim',
        depth:hole?(depthProof?.source??(unresolved?'unknown':'through-tracks')):undefined},
      confidence:unresolved?'pending':depthProof?.source==='user'?'user-confirmed':'supported',
      unresolved:unresolved?['depth','through']:[],operation:hole?'cut':params.type==='cylinder-boss'?'fuse':'primitive',
      validation:unresolved?'pending':'unverified'};
  });
}

export function recognizeRoundPhotos(input,tolerance){
  const find=role=>input.views.find(view=>view.metadata.view===role);
  const frontSource=find('front'),topSource=find('top'),leftSource=find('left');
  if(!frontSource||!topSource)return null;
  const top=prepare(topSource,input.threshold),plan=visiblePlan(top);
  if(!plan)return null;
  const front=prepare(frontSource,input.threshold),profile=elevation(front);
  const diagnostics={parameters:null,views:{top:{...plan,transform:top.transform,source:top.metadata},
    front:{source:front.metadata,transform:front.transform}},checks:[]};
  const reject=reason=>({diagnostics:{...diagnostics,reason}});
  if(plan.roundStock&&plan.circles.length===1){
    const tapered=taperedElevation(front,tolerance);
    if(tapered){
      const outer=plan.outerCircle,inner=plan.circles[0];
      const span=plan.width,ratio=inner.rad/outer.rad;
      const {l,t,r,b}=plan.box;
      if(l<1||t<1||r>=top.w-1||b>=top.h-1)return reject('圆台俯视轮廓靠近裁图边界。请扩大裁框。');
      if(Math.hypot(inner.x-outer.x,inner.y-outer.y)>span*tolerance||
        Math.abs(tapered.ratio-ratio)>tolerance||
        input.sharedPaper&&Math.abs(tapered.span/span-1)>tolerance)
        return reject('主视梯形与俯视双圆的中心、直径比例或共有宽度不一致。');
      const topMap=([x,y])=>[(x-plan.box.l)/span,(plan.box.t-y)/span];
      const rims=[outer,inner];
      if(rims.some(c=>c.rms>Math.max(1.5,span*tolerance))||!inspectInk(top,[],rims,span).passed)
        return reject('圆台俯视存在未核实的额外线条。请核对中心线、点位标注和裁框。');
      const references=[evidenceDrawing('top',null,[],topMap,span,rims,false)];
      const checkElevation=(image,profile,role)=>{
        const center=(profile.ring[2][0]+profile.ring[3][0])/2;
        const axisEvidence={x:center,y:profile.base-profile.height*profile.span/2,rad:profile.height*profile.span/2};
        const ink=inspectInk(image,edges(profile.ring),[],profile.span,
          findCircleCenterlines(image.ink,image.w,image.h,[axisEvidence]));
        if(!ink.passed)return false;
        const convert=([x,y])=>[(x-profile.baseL)/profile.span,(profile.base-y)/profile.span];
        references.push(evidenceDrawing(role,profile.ring,[],convert,profile.span,[],false));
        return true;
      };
      if(!checkElevation(front,tapered,'front'))return reject('圆台主视存在未核实的额外线条。请核对点位标注和裁框。');
      if(leftSource){
        const left=prepare(leftSource,input.threshold),side=taperedElevation(left,tolerance);
        if(!side||Math.abs(side.ratio-ratio)>tolerance||Math.abs(side.height-tapered.height)>tolerance||
          input.sharedPaper&&Math.abs(side.span/span-1)>tolerance||!checkElevation(left,side,'left'))
          return reject('左视图的圆台轮廓、直径比例或高度未能与主俯视核对。');
      }
      const params={type:'frustum',axis,stock:{height:tapered.height},circles:rims.map(c=>
        ({center:topMap([c.x,c.y]),radius:c.rad/span}))};
      const features=[{id:'frustum',type:'frustum',views:references.map(r=>r.view),
        basis:{meridianRatio:tapered.ratio,diameterRatio:ratio},validation:'unverified'}];
      return {params,references,diagnostics:{...diagnostics,parameters:params,features,references}};
    }
  }
  if(!profile)return reject('主视图缺少可核对的矩形侧面或单凸台轮廓。');
  const {box,boss}=profile,span=box.r-box.l;
  const height=(box.b-box.t)/span;
  const topScale=input.sharedPaper?span:plan.width;
  const topMap=([x,y])=>[(x-plan.box.l)/topScale,(plan.box.t-y)/topScale];
  const frontMap=([x,y])=>[(x-box.l)/span,(box.b-y)/span];
  const depth=(plan.box.b-plan.box.t)/topScale;
  const circles=plan.circles.map(c=>({center:topMap([c.x,c.y]),radius:c.rad/topScale}));
  diagnostics.views.front.profile=profile;
  if(input.sharedPaper&&Math.abs(plan.width/span-1)>tolerance)return reject('同一纸面的主、俯视共有宽度超差。');
  const clipped=(view,box)=>{
    const [l,t,r,b]=view.parts[0].bounds;
    return l<1||t<1||r>=view.w-1||b>=view.h-1||box.l<1||box.t<1||box.r>=view.w-1||box.b>=view.h-1;
  };
  if(clipped(front,box)||clipped(top,plan.box))return reject('圆形零件图线触及裁图边界，需重新裁剪。');
  const planRims=plan.roundStock?[plan.outerCircle,...plan.circles]:plan.circles;
  if(planRims.some(c=>c.rms>Math.max(1.5,topScale*tolerance)))return reject('圆线径向偏差超出可用范围。');
  const topRing=plan.disk?null:boxRing(plan.box);
  diagnostics.views.top.ink=inspectInk(top,topRing?edges(topRing):[],planRims,topScale);
  if(!diagnostics.views.top.ink.passed)return reject('俯视存在未解释的线条或外框断线。');
  const type=plan.disk&&!plan.roundStock?'cylinder':boss?'cylinder-boss':'through-bores';
  if(plan.disk&&boss||boss&&circles.length!==1)return reject('圆线和立面凸台无法一一对应。');
  if(plan.roundStock&&circles.length!==1)return reject('圆形基体目前仅支持一个可独立核对的圆孔。');
  const stock={depth,height};
  if(plan.roundStock)stock.round={center:[.5,-.5],radius:.5};
  const params={type,axis,units:'normalized',stock,circles};
  if(type==='cylinder'){
    // Constrain the common projected diameter. Keep the measured plan
    // dimension separate for comparison in a shared-paper calibration.
    params.cylinder={center:[.5,-.5],radius:.5,height};
  }else if(boss){
    const [feature]=circles;
    const [left,right]=[boss.left,boss.right].map(x=>frontMap([x,0])[0]);
    if(Math.abs(left-feature.center[0]+feature.radius)>tolerance||
      Math.abs(right-feature.center[0]-feature.radius)>tolerance)
      return reject('圆柱凸台的切线位置与俯视圆不一致。');
    stock.height=(box.b-boss.shoulder)/span;
    params.cylinder={...feature,height:height-stock.height};
  }
  const observations=[{role:'front',raster:front,frame:profile,box,scale:span,map:frontMap,coordinate:0}];
  if(leftSource){
    const left=prepare(leftSource,input.threshold),side=elevation(left);
    diagnostics.views.left={source:left.metadata,transform:left.transform,profile:side};
    if(!side||clipped(left,side.box))return reject('输入的左视图外轮廓不足以验证圆形实体。');
    const sideWidth=side.box.r-side.box.l,sideHeight=side.box.b-side.box.t;
    const sideScale=input.sharedPaper?span:sideHeight/height;
    const leftMap=([x,y])=>[(x-side.box.l)/sideScale,(side.box.b-y)/sideScale];
    if(!(sideWidth>0))return reject('左视图未得到有效宽度。');
    observations.push({role:'left',raster:left,frame:side,box:side.box,scale:sideScale,map:leftMap,coordinate:1});
  }
  if(type==='through-bores'){
    for(const item of observations)item.bores=boreEvidence(item.raster,item.frame,circles,
      (center,offset)=>item.box.l+((item.coordinate?-center[1]:center[0])+offset)*item.scale,tolerance);
  }
  let depthProof;
  if(type==='through-bores'&&circles.length===1){
    depthProof=singleBoreDepth(observations.map(item=>({...item,tracks:item.bores.tracks[0]})),
      height,input.boreDepthFraction,tolerance);
    diagnostics.depth={state:depthProof.state,depth:depthProof.depth,source:depthProof.source,views:depthProof.views};
    if(depthProof.state==='conflict')return reject(depthProof.reason);
    if(depthProof.state==='blind'){
      params.type='blind-bore';
      params.depth=depthProof.depth;
      params.depthSource=depthProof.source;
    }
    for(const [i,item] of observations.entries()){
      const measured=depthProof.observations[i];
      item.floor=measured.floor;
      item.bores.hidden=boreReference(measured,depthProof.state);
    }
  }
  const references=[evidenceDrawing('top',topRing,[],topMap,topScale,planRims,false)];
  for(const item of observations){
    const {role,raster,frame,box,bores,scale,map,floor}=item;
    const lines=[...frame.seams,...(bores?.hidden??[])];
    const measured=diagnostics.views[role];
    measured.tracks=bores?.tracks??[];
    measured.floor=floor??null;
    measured.ink=inspectInk(raster,[...edges(frame.ring),...lines],[],box.r-box.l);
    if(!measured.ink.passed)return reject(role==='front'?'主视存在未解释的线条，可能含孔底、错位虚线或额外结构。':
      '左视存在未解释的线条或显隐冲突。');
    const complete=Boolean(floor)||depthProof?.state==='through'&&bores.tracks[0].every(track=>track?.full)||
      !depthProof&&Boolean(bores?.hidden.length);
    references.push(evidenceDrawing(role,frame.ring,lines,map,scale,[],complete));
  }
  if(depthProof?.state==='unresolved'){
    diagnostics.features=roundFeatures(params,top,plan,observations,depthProof);
    diagnostics.hypotheses=[
      {type:'through-bore',required:'需在一个立面确认两条对应的长隐藏切线。'},
      {type:'blind-bore',required:'需确认孔底线，或输入有依据的孔深。'}
    ];
    return reject(depthProof.reason);
  }
  if(type==='through-bores'&&!depthProof){
    const [frontBores,leftBores]=observations.map(item=>item.bores);
    const overlap=circles.some((a,i)=>circles.slice(i+1).some(b=>
      Math.hypot(a.center[0]-b.center[0],a.center[1]-b.center[1])<=a.radius+b.radius+tolerance));
    const known=circles.map((_,i)=>[frontBores,leftBores].some(result=>result?.tracks[i].every(track=>track?.full)));
    // The same two dashed strikes can be shared by coincident hole
    // tangencies. Require at least one elevation to distinguish each pair.
    const distinguishable=circles.every((circle,i)=>[
      [frontBores,0],[leftBores,1]
    ].some(([result,coordinate])=>result?.tracks[i].every(track=>track?.full)&&circles.every((other,j)=>
      i===j||[-1,1].every(s=>[-1,1].every(t=>Math.abs(
        circle.center[coordinate]+s*circle.radius-other.center[coordinate]-t*other.radius)>tolerance)))));
    diagnostics.through=known;
    if(overlap||!known.every(Boolean)||!distinguishable)
      return reject('圆孔深度待确认。每个孔需有可区分的两条隐藏切线跨越一整段高度。');
  }
  references.sort((a,b)=>['front','top','left'].indexOf(a.view)-['front','top','left'].indexOf(b.view));
  const features=roundFeatures(params,top,plan,observations,depthProof);
  return {params,references,diagnostics:{...diagnostics,parameters:params,references,features}};
}

export function roundDrawing(drawing){
  const lines=drawing.lines.slice(),curves=[],converted=new Set();
  // HLR may return an edge-on circular rim as a spline travelling on a
  // straight segment. Keep true arcs, and apply normal stroke precedence to
  // the degenerate 2D spans against straight lines from the rest of the solid.
  for(const curve of drawing.curves){
    if(curve.geometry!=='BSPLINE_CURVE'){curves.push(curve);continue;}
    const points=curve.points;
    const span=axis=>Math.max(...points.map(p=>p[axis]))-Math.min(...points.map(p=>p[axis]));
    const axis=span(0)>=span(1)?0:1;
    const from=points.reduce((a,b)=>a[axis]<b[axis]?a:b),to=points.reduce((a,b)=>a[axis]>b[axis]?a:b);
    const line={kind:curve.kind,from,to};
    if(span(axis)>1e-9&&points.every(point=>distance(point,line)<=1e-9)){
      lines.push(line);
      converted.add(curve);
    }else curves.push(curve);
  }
  if(!converted.size)return drawing;
  return {...drawing,lines:normalizeProjection(lines).strokes,curves,
    displayCurves:drawing.displayCurves?.filter(curve=>!converted.has(curve))};
}

export function buildRoundPhoto(kernel,{type,axis,stock,cylinder,circles,depth}){
  const make=(feature,z,height)=>kernel.makeCylinder(feature.radius,height,[...feature.center,z],axis);
  if(type==='cylinder')return make(cylinder,0,cylinder.height);
  if(type==='frustum')return kernel.makeFrustum(.5,circles[1].radius,stock.height,[.5,-.5,0]);
  if(type==='blind-bore'&&(!(depth>0&&depth<stock.height)||circles.length!==1))
    throw Error('盲孔需要有效深度及单一孔口。');
  let body=stock.round?make(stock.round,0,stock.height):kernel.box([[0,1],[-stock.depth,0],[0,stock.height]]);
  try{
    const features=cylinder?[cylinder]:circles;
    for(const feature of features){
      // A blind cutter ends at the measured floor and starts above the stock.
      const tool=cylinder?make(feature,stock.height,feature.height):type==='blind-bore'?
        make(feature,stock.height-depth,stock.height+depth):make(feature,-stock.height,3*stock.height);
      try{
        const result=cylinder?body.fuse(tool):body.cut(tool);
        body.delete();
        body=result;
        if(!kernel.check(body).valid)throw Error('圆形特征运算未得到有效单实体。');
      }finally{tool.delete();}
    }
    return body;
  }catch(error){body.delete();throw error;}
}
