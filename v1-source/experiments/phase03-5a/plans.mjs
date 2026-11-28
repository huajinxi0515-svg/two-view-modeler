import {hasAxis,limits,physical,tolerance} from './constraints.mjs';

const span=(ring,i)=>limits(ring.map(p=>p[i]));
const lines=(view,kind)=>view.lines.filter(l=>l.kind===kind);
const horizontal=(view,kind)=>lines(view,kind).filter(l=>hasAxis(l,1));
const vertical=(view,kind)=>lines(view,kind).filter(l=>hasAxis(l,0));
const diagonal=l=>!hasAxis(l,0)&&!hasAxis(l,1);
const sorted=values=>[...new Set(values)].sort((a,b)=>a-b);
const rectangle=(lo,hi,floor,roof)=>[[lo,floor],[hi,floor],[hi,roof],[lo,roof]];
const prism=(profile,axis,min,max)=>({profile,axis,min,max});
const sortedLine=(l,i)=>[l.from,l.to].sort((a,b)=>a[i]-b[i]);

function steps(front,side){
  const level=horizontal(front,'edge').sort((a,b)=>a.from[1]-b.from[1])[0];
  if(!level||!side.ring.some((p,i)=>diagonal({from:p,to:side.ring[(i+1)%side.ring.length]})))return [];
  const [x0,x1]=span(front.ring,0),[z0]=span(front.ring,1),[a,b]=sortedLine(level,0);
  if(!(x0<a[0]&&a[0]<b[0]&&b[0]<x1))return [];
  const profile=side.ring.map(p=>physical(side.view,p));
  const [y0,y1]=span(profile,0);
  const cross=vertical(side,'edge')[0];
  const low=horizontal(side,'edge').find(l=>Math.abs(l.from[1]-a[1])<tolerance);
  const mid=horizontal(front,'edge').find(l=>Math.abs(l.from[0]-b[0])<1e-8&&l.to[0]===x1);
  if(!cross||!low||!mid)return [];
  const y=physical(side.view,cross.from)[0], zHigh=Math.max(...[cross.from,cross.to].map(p=>p[1]));
  const layouts=[[y0,y,y1],[y1,y,y0]];
  return [mid.from[1],(mid.from[1]+zHigh)/2,zHigh].flatMap(roof=>layouts.map(([near,split,far])=>{
    const nearBand=limits([near,split]),farBand=limits([split,far]);
    return {kind:'shared-level-steps',label:'分带台阶，接续高度 '+roof.toFixed(3)+'，短带靠 '+near.toFixed(2),
      add:[prism(profile,'x',b[0],x1),prism(rectangle(x0,b[0],z0,roof),'y',...farBand),
        prism(rectangle(a[0],b[0],z0,a[1]),'y',...nearBand)]};
  }));
}

function notch(front,side){
  const hidden=horizontal(front,'hidden')[0];
  if(!hidden)return [];
  const [x0,x1]=span(front.ring,0),[z0,zTop]=span(front.ring,1);
  const [y0,y1]=span(side.ring.map(p=>physical(side.view,p)),0), notchDepth=hidden.from[1];
  const index=side.ring.findIndex((p,i)=>p[1]===z0 && side.ring[(i+1)%side.ring.length][1]===notchDepth);
  if(index<0)return [];
  const notch=Array.from({length:4},(_,i)=>physical(side.view,side.ring[(index+i)%side.ring.length]));
  if(notch[1][1]!==notchDepth||notch[2][1]!==notchDepth||notch[3][1]!==z0)return [];
  const shoulder=horizontal(front,'edge').find(l=>l.from[1]>notchDepth);
  const depthSplit=vertical(side,'edge')[0];
  if(!shoulder||!depthSplit)return [];
  const [inner,wing]=sortedLine(shoulder,0), baseZ=inner[1];
  const split=physical(side.view,depthSplit.from)[0];
  const upper=front.ring.filter(p=>p[1]>baseZ).concat([inner,[x1,baseZ]]);
  if(upper.length<4||split<=y0||split>=y1)return [];
  return [[y0,split,y1],[y1,split,y0]].flatMap(([near,middle,far])=>
    [[x0,x1],[x0,wing[0]],[wing[0],x1]].map(([a,b])=>({
      kind:'dovetail-and-ramp',label:'燕尾 '+a+'…'+b+'，翼台靠 '+near,
      add:[prism(rectangle(x0,x1,z0,baseZ),'y',y0,y1),prism(upper,'y',...limits([middle,far])),
        prism(rectangle(wing[0],x1,baseZ,zTop),'y',...limits([near,middle]))],
      cut:[prism(notch,'x',a,b)]
    })));
}

function twoBands(front,side){
  const h=horizontal(side,'hidden')[0], f=lines(front,'edge').find(diagonal);
  if(!h||!f)return [];
  const [x0,x1]=span(front.ring,0),[z0,zTop]=span(front.ring,1);
  const [y0,y1]=span(side.ring.map(p=>physical(side.view,p)),0);
  const split=physical(side.view,h.from)[0];
  if(!(split>y0&&split<y1))return [];
  const [left,end]=sortedLine(f,0);
  if(!(end[1]<left[1]&&left[1]<zTop))return [];
  const lower=[[x0,z0],[x1,z0],[x1,end[1]],end,left,[x0,left[1]]];
  return [[y0,split,y1],[y1,split,y0]].map(([near,mid,far])=>({
    kind:'oblique-depth-bands',label:'斜降低层起于 Y='+near,
    add:[prism(lower,'y',...limits([near,mid])),prism(front.ring,'y',...limits([mid,far]))]
  }));
}

function hiddenPocket(front,top){
  const across=horizontal(top,'hidden').sort((a,b)=>b.to[0]-a.to[0])[0];
  const floor=horizontal(front,'hidden')[0];
  if(!across||!floor)return [];
  const [a,b]=sortedLine(across,0),[y0,y1]=span(top.ring,1);
  const [z0,z1]=span(front.ring,1),[x0,x1]=span(front.ring,0);
  const z=floor.from[1], x=floor.from[0], rampEnd=floor.to[0];
  if(!(x0<x&&x<a[0]&&a[0]<b[0]&&b[0]<x1&&y0<a[1]&&a[1]<y1&&z0<z&&z<z1))return [];
  const base=[prism(front.ring,'y',y0,y1),prism(top.ring,'z',z0,z1)];
  const runs=[[x,b[0]],[a[0],b[0]],[rampEnd,b[0]]];
  const single=runs.flatMap(([l,r])=>[[y0,a[1]],[a[1],y1]].flatMap(([bottom,top])=>
    [[z0,z],[z,z1],[z0,(z+z1)/2]].map(([floor,roof])=>({
      kind:'hidden-pocket',label:'隐藏台阶 '+[l,r,bottom,top,floor,roof].join('/'),
      intersect:base,cut:[prism(rectangle(l,r,floor,roof),'y',bottom,top)]
    }))));
  const stepped=[x,a[0]].flatMap(l=>[1/3,1/2,2/3].map(fraction=>{
    const roof=z+(z1-z)*fraction;
    return {kind:'hidden-pocket-stepped',label:'斜面后方的分段隐槽 '+[l,rampEnd,b[0],roof].join('/'),
      intersect:base,cut:[prism(rectangle(l,rampEnd,z0,z),'y',a[1],y1),
        prism(rectangle(rampEnd,b[0],z0,roof),'y',a[1],y1)]};
  }));
  const turned=top.hiddenStops?[1/3,1/2,2/3].map(fraction=>{
    const roof=z+(z1-z)*fraction;
    const [toward,away]=Math.abs(a[1]-y0)<Math.abs(y1-a[1])?[y0,y1]:[y1,y0];
    return {kind:'hidden-pocket-stopped',label:'隐槽在拐点折向，附加高度 '+roof,
      intersect:base,cut:[prism(rectangle(a[0],x1,z0,z),'y',...limits([a[1],away])),
        prism(rectangle(rampEnd,b[0],z0,roof),'y',...limits([toward,a[1]]))]};
  }):[];
  const coincident=top.hiddenStops?.filter(stop=>stop.single).map(stop=>{
    // Two independently traced X positions can describe one physical break.
    const common=(rampEnd+stop.x)/2;
    const sharedFront=front.ring.map(([x,h])=>x===rampEnd&&h===z?[common,h]:[x,h]);
    const [,away]=Math.abs(a[1]-y0)<Math.abs(y1-a[1])?[y0,y1]:[y1,y0];
    return {kind:'coincident-hidden-leg',label:'斜坡终点与隐线共享 X='+common.toFixed(3),
      intersect:[prism(sharedFront,'y',y0,y1),base[1]],
      cut:[prism(rectangle(a[0],x1,z0,z),'y',...limits([a[1],away]))]};
  })??[];
  return [...single,...stepped,...turned,...coincident];
}

export function hypotheses([front,complement],evidence){
  if(front.view!=='front')return [];
  if(!evidence.pairs.length||evidence.extents[0].some((v,i)=>Math.abs(v-evidence.extents[1][i])>tolerance))return [];
  if(complement.view==='top')return hiddenPocket(front,complement);
  if(!['left','right'].includes(complement.view))return [];
  return [...steps(front,complement),...notch(front,complement),...twoBands(front,complement)];
}
