import {classifyTrace} from './line-style.mjs';

function raster(image,threshold){
  const {width:w,height:h,data}=image;
  const ink=new Uint8Array(w*h);
  for(let i=0;i<ink.length;i++){
    const p=i*4;
    ink[i]=Number(data[p+3]>100&&data[p]*.299+data[p+1]*.587+data[p+2]*.114<threshold);
  }
  return {w,h,ink};
}
export function components({w,h,ink}){
  const seen=new Uint8Array(ink.length), result=[];
  for(let seed=0;seed<ink.length;seed++){
    if(!ink[seed]||seen[seed])continue;
    const queue=[seed];seen[seed]=1;
    for(let i=0;i<queue.length;i++){
      const p=queue[i], x=p%w;
      for(const next of [x?p-1:-1,x<w-1?p+1:-1,p-w,p+w,x?p-w-1:-1,x<w-1?p-w+1:-1,x?p+w-1:-1,x<w-1?p+w+1:-1]){
        if(ink[next]&&!seen[next]){seen[next]=1;queue.push(next)}
      }
    }
    if(queue.length<18)continue;
    const bounds=[w,h,0,0];
    for(const p of queue){
      const x=p%w,y=Math.floor(p/w);
      bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
      bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
    }
    result.push({queue,bounds});
  }
  return result.sort((a,b)=>b.queue.length-a.queue.length);
}
export function removeOutsideMarks(image,threshold){
  const parsed=raster(image,threshold),parts=components(parsed);
  if(parts.length<2)return image;
  const [l,t,r,b]=parts[0].bounds;
  if(r-l<24||b-t<15||(r-l)*(b-t)<image.width*image.height*.12)return image;
  const gap=Math.max(3,(r-l)*.025);
  const outside=parts.slice(1).filter(part=>{
    const [a,c,d,e]=part.bounds;
    return part.queue.length<parts[0].queue.length*.42&&(d<l-gap||a>r+gap||e<t-gap||c>b+gap);
  });
  if(!outside.length)return image;
  const data=new Uint8ClampedArray(image.data);
  outside.forEach(part=>part.queue.forEach(p=>data.fill(255,p*4,p*4+4)));
  return {width:image.width,height:image.height,data};
}
export function circle(component,w,radialTolerance=.105){
  const {bounds:[l,t,r,b],queue}=component;
  const rx=(r-l)/2,ry=(b-t)/2,bound=(rx+ry)/2,x=(l+r)/2,y=(t+b)/2;
  if(bound<10||Math.abs(rx-ry)>Math.max(2,bound*.10))return null;
  const radii=queue.map(p=>Math.hypot(p%w-x,Math.floor(p/w)-y)).sort((a,b)=>a-b);
  const rad=radii[Math.floor(radii.length/2)];
  const seen=new Set(), error=Math.max(2.5,rad*radialTolerance);
  let outliers=0,squared=0;
  for(const p of queue){
    const dx=p%w-x,dy=Math.floor(p/w)-y;
    const residual=Math.hypot(dx,dy)-rad;
    if(Math.abs(residual)>error)outliers++;
    squared+=residual**2;
    seen.add(Math.floor((Math.atan2(dy,dx)+Math.PI)*24/(2*Math.PI))%24);
  }
  return seen.size>=23&&outliers/queue.length<.12?{x,y,rad,bound,rms:Math.sqrt(squared/queue.length)}:null;
}
function rectangle(component,w){
  const {bounds:[l,t,r,b],queue}=component;
  if(r-l<24||b-t<14)return null;
  const edges=[new Set(),new Set(),new Set(),new Set()];
  const margin=Math.max(3,(r-l)*.026);
  for(const p of queue){
    const x=p%w,y=Math.floor(p/w);
    if(x-l<margin)edges[0].add(y);
    if(r-x<margin)edges[1].add(y);
    if(y-t<margin)edges[2].add(x);
    if(b-y<margin)edges[3].add(x);
  }
  return edges.every((edge,i)=>edge.size>(i<2?b-t:r-l)*.93)?{l,t,r,b}:null;
}
function hiddenLines(image,box,expected){
  const {ink,w}=image,{l,t,r,b}=box,width=r-l;
  const lines=[];
  for(let x=l+Math.ceil(width*.04);x<r-width*.04;x++){
    let count=0;
    for(let y=t+5;y<b-5;y++)count+=ink[y*w+x];
    if(count>Math.max(6,(b-t)*.16))lines.push((x-l)/width);
  }
  if(lines.some(x=>!expected.some(v=>Math.abs(v-x)<.032)))throw Error('主视图内部竖线与俯视图孔径或孔位不符。');
  const matches=expected.map(v=>lines.some(x=>Math.abs(v-x)<.032));
  if(matches.some(Boolean)&&!matches.every(Boolean))throw Error('主视图仅找到一侧孔线，请检查虚线和对齐。');
  if(!matches.every(Boolean))return false;
  return expected.every(value=>{
    const cx=Math.round(l+value*width),left=Math.max(l,cx-Math.ceil(width*.025)),right=Math.min(r,cx+Math.ceil(width*.025));
    let nearBottom=false,nearTop=false;
    for(let x=left;x<=right;x++){
      for(let y=t+5;y<t+(b-t)*.25;y++)nearTop||=Boolean(ink[y*w+x]);
      for(let y=b-Math.floor((b-t)*.25);y<b-5;y++)nearBottom||=Boolean(ink[y*w+x]);
    }
    return nearTop&&nearBottom;
  });
}
function mesh(type,height,depth,cx,cz,radius,blind,halfLength=0){
  const vertices=[],indices=[];
  const triangle=(a,b,c)=>{const i=vertices.length/3;vertices.push(...a,...b,...c);indices.push(i,i+1,i+2)};
  const quad=(a,b,c,d)=>{triangle(a,b,c);triangle(a,c,d)};
  const theta=Array.from({length:64},(_,i)=>i*Math.PI/32);
  if(halfLength){
    const join=Math.atan2(radius,halfLength);
    theta.push(join,Math.PI-join,Math.PI+join,2*Math.PI-join);
  }
  if(depth)for(const [x,z] of [[0,0],[1,0],[1,depth],[0,depth]]){
    const a=Math.atan2(z-cz,x-cx);
    theta.push((a+2*Math.PI)%(2*Math.PI));
  }
  const angles=[...new Set(theta)].sort((a,b)=>a-b);
  const ring=angles.map(a=>{
    const dx=Math.cos(a),dz=Math.sin(a);
    const limit=(component,low,high)=>Math.abs(component)<1e-10?Infinity:(component>0?high:-low)/component;
    const edge=depth?Math.min(limit(dx,cx,1-cx),limit(dz,cz,depth-cz)):radius;
    const flat=radius/Math.abs(dz);
    const inner=halfLength?(Math.abs(dx)*flat<=halfLength?flat:
      halfLength*Math.abs(dx)+Math.sqrt(Math.max(0,radius**2-(halfLength*dz)**2))):radius;
    return {inner:[cx+dx*inner,cz+dz*inner],outer:[cx+dx*edge,cz+dz*edge]};
  });
  const pt=([x,z],y)=>[x,y,z];
  const center=[cx,cz],bottom=blind?height*.45:0;
  ring.forEach((a,i)=>{
    const b=ring[(i+1)%ring.length];
    quad(pt(a.outer,0),pt(a.outer,height),pt(b.outer,height),pt(b.outer,0));
    if(!depth){
      triangle(pt(center,height),pt(b.outer,height),pt(a.outer,height));
      triangle(pt(center,0),pt(a.outer,0),pt(b.outer,0));return;
    }
    quad(pt(a.outer,height),pt(a.inner,height),pt(b.inner,height),pt(b.outer,height));
    quad(pt(a.inner,bottom),pt(b.inner,bottom),pt(b.inner,height),pt(a.inner,height));
    if(blind){
      triangle(pt(center,bottom),pt(b.inner,bottom),pt(a.inner,bottom));
      triangle(pt(center,0),pt(a.outer,0),pt(b.outer,0));
    }else quad(pt(a.outer,0),pt(b.outer,0),pt(b.inner,0),pt(a.inner,0));
  });
  return {type,vertices,indices,misses:[],round:{cx,cz,radius,height,depth,blind}};
}

// Fit a closed rounded rectangle in plan and measure its blind depth from
// the hidden floor in elevation. All dimensions are normalized by width.
export function reconstructRoundedPocket(images,thresholds){
  const plan=raster(images[1],thresholds[1]),parts=components(plan);
  const top=parts[0]&&rectangle(parts[0],plan.w);
  if(!top||parts.length!==2)return null;
  const {bounds:[l,t,r,b],queue}=parts[1];
  const width=top.r-top.l,rx=(r-l)/2,rz=(b-t)/2,cx=(l+r)/2,cz=(t+b)/2;
  if(Math.min(rx,rz)<12||Math.min(l-top.l,top.r-r,t-top.t,top.b-b)<width*.022)return null;
  const outline=queue.map(p=>[Math.abs(p%plan.w-cx),Math.abs(Math.floor(p/plan.w)-cz)]);
  const distance=(x,z,rad)=>{
    const dx=x-rx+rad,dz=z-rz+rad;
    return Math.hypot(Math.max(0,dx),Math.max(0,dz))+Math.min(0,Math.max(dx,dz))-rad;
  };
  let radius=0,error=Infinity;
  for(let value=Math.max(4,Math.round(width*.015));value<=Math.min(rx,rz)*.82;value++){
    const loss=outline.reduce((sum,[x,z])=>sum+distance(x,z,value)**2,0)/outline.length;
    if(loss<error){error=loss;radius=value}
  }
  if(radius<Math.max(5,Math.min(rx,rz)*.12)||Math.sqrt(error)>Math.max(1.5,width*.006))return null;
  // A rounded rectangle needs measured corners and straight stretches.
  // Reject fragmented loops and sharp rectangular corners.
  if(outline.filter(([x,z])=>x>rx-radius*.55&&z>rz-radius*.55).length<12||
     outline.some(([x,z])=>Math.abs(distance(x,z,radius))>Math.max(3,width*.015)))return null;
  const sectors=new Set(queue.map(p=>Math.floor((Math.atan2((Math.floor(p/plan.w)-cz)/rz,(p%plan.w-cx)/rx)+Math.PI)*32/(2*Math.PI))%32));
  if(sectors.size!==32)return null;

  const elevation=raster(images[0],thresholds[0]),outer=components(elevation)[0];
  const front=outer&&rectangle(outer,elevation.w);
  if(!front)return null;
  const span=front.r-front.l, thickness=front.b-front.t;
  const start=Math.round(front.l+(l-top.l)*span/width),end=Math.round(front.l+(r-top.l)*span/width);
  const {ink,w}=elevation;
  const floors=[];
  for(let y=front.t+Math.max(4,Math.ceil(thickness*.10));y<=front.b-Math.max(5,Math.ceil(thickness*.16));y++){
    const trace=Array.from({length:end-start+1},(_,i)=>({marked:Boolean(ink[y*w+start+i])}));
    const support=trace.filter(mark=>mark.marked).length;
    const first=trace.findIndex(mark=>mark.marked),last=trace.findLastIndex(mark=>mark.marked);
    if(support<trace.length*.38||first>trace.length*.08||last<trace.length*.92)continue;
    const style=classifyTrace(trace,1,span);
    if(style.type==='dashed'&&style.gaps.length>=3)floors.push({y,support});
  }
  if(!floors.length||floors.at(-1).y-floors[0].y>Math.max(3,thickness*.06))return null;
  const floor=floors.sort((a,b)=>b.support-a.support)[0].y;
  const setback=Math.max(2,Math.ceil(span*.013));
  if(![start,end].every(x=>{
    let rows=0;
    for(let y=front.t+2;y<floor-1;y++){
      if(ink.subarray(y*w+x-setback,y*w+x+setback+1).some(Boolean))rows++;
    }
    return rows>=Math.max(1,(floor-front.t-3)*.33);
  }))return null;
  const pocket={cx:(cx-top.l)/width,cz:(cz-top.t)/width,rx:rx/width,rz:rz/width,radius:radius/width,
    height:thickness/span,bottom:(front.b-floor)/span,depth:(top.b-top.t)/width};
  return roundedPocketMesh(pocket);
}

function roundedPocketMesh(pocket){
  const {cx,cz,rx,rz,radius,height,bottom,depth}=pocket;
  const vertices=[],indices=[];
  const triangle=(a,b,c)=>{const i=vertices.length/3;vertices.push(...a,...b,...c);indices.push(i,i+1,i+2)};
  const quad=(a,b,c,d)=>{triangle(a,b,c);triangle(a,c,d)};
  const angle=(x,z)=>(Math.atan2(z-cz,x-cx)+2*Math.PI)%(2*Math.PI);
  const outline=[];
  for(let corner=0;corner<4;corner++){
    const start=corner*Math.PI/2;
    const dx=Math.sign(Math.cos(start+Math.PI/4)),dz=Math.sign(Math.sin(start+Math.PI/4));
    const x=cx+dx*(rx-radius),z=cz+dz*(rz-radius);
    for(let i=0;i<=12;i++){
      const a=start+i*Math.PI/24;
      outline.push(angle(x+radius*Math.cos(a),z+radius*Math.sin(a)));
    }
  }
  for(const x of [0,1])for(const z of [0,depth])outline.push(angle(x,z));
  const angles=outline.sort((a,b)=>a-b).filter((value,i,all)=>i===0||value-all[i-1]>1e-7);
  const ring=angles.map(a=>{
    const dx=Math.cos(a),dz=Math.sin(a);
    const limit=(v,low,high)=>Math.abs(v)<1e-10?Infinity:(v>0?high:-low)/v;
    const outer=Math.min(limit(dx,cx,1-cx),limit(dz,cz,depth-cz));
    let low=0,high=Math.min(limit(dx,rx,rx),limit(dz,rz,rz));
    for(let i=0;i<26;i++){
      const mid=(low+high)/2;
      const x=Math.max(0,Math.abs(dx*mid)-rx+radius),z=Math.max(0,Math.abs(dz*mid)-rz+radius);
      if(Math.hypot(x,z)<=radius)low=mid;else high=mid;
    }
    return {inner:[cx+dx*low,cz+dz*low],outer:[cx+dx*outer,cz+dz*outer]};
  });
  const pt=([x,z],y)=>[x,y,z];
  ring.forEach((a,i)=>{
    const b=ring[(i+1)%ring.length];
    quad(pt(a.outer,0),pt(a.outer,height),pt(b.outer,height),pt(b.outer,0));
    quad(pt(a.outer,height),pt(a.inner,height),pt(b.inner,height),pt(b.outer,height));
    quad(pt(a.inner,bottom),pt(b.inner,bottom),pt(b.inner,height),pt(a.inner,height));
    triangle([cx,bottom,cz],pt(b.inner,bottom),pt(a.inner,bottom));
    triangle([cx,0,cz],pt(a.outer,0),pt(b.outer,0));
  });
  return {type:'圆角盲槽',vertices,indices,pocket};
}

export function reconstructRoundedSlot(images,thresholds){
  const plan=raster(images[1],thresholds[1]);
  const parts=components(plan);
  if(parts.length!==2)return null;
  const top=rectangle(parts[0],plan.w);
  if(!top)return null;
  const {bounds:[l,t,r,b],queue}=parts[1];
  const width=top.r-top.l,halfLength=(r-l-b+t)/2;
  if(b-t<12||halfLength<Math.max(5,(b-t)*.23))return null;
  const cx=(l+r)/2,cz=(t+b)/2;
  const radial=queue.map(p=>{
    const dx=p%plan.w-cx,dz=Math.floor(p/plan.w)-cz;
    return [Math.max(0,Math.abs(dx)-halfLength),dz,Math.sign(dx)];
  });
  const radii=radial.map(([x,z])=>Math.hypot(x,z)).sort((a,b)=>a-b);
  const radius=radii[Math.floor(radii.length/2)],error=Math.max(2.2,radius*.10);
  if(radii.filter(distance=>Math.abs(distance-radius)>error).length>radii.length*.10)return null;
  const sectors=new Set(radial.map(([x,z,side])=>Math.floor((Math.atan2(z,side*x)+Math.PI)*16/(2*Math.PI))%16));
  if(sectors.size<15||Math.min(l-top.l,top.r-r,t-top.t,top.b-b)<width*.022)return null;

  const elevation=raster(images[0],thresholds[0]);
  const outer=components(elevation)[0];
  const front=outer&&rectangle(outer,elevation.w);
  if(!front)return null;
  const height=(front.b-front.t)/(front.r-front.l),depth=(top.b-top.t)/width;
  const x=(cx-top.l)/width,z=(cz-top.t)/width,rad=radius/width,half=halfLength/width;
  const {vertices,indices}=mesh('圆头贯通槽',height,depth,x,z,rad,false,half);
  return {type:'圆头贯通槽',vertices,indices,slot:{x,z,rad,half,height,depth}};
}

export function confirmsRoundedSlot(view,observation){
  const height=observation.b-observation.t;
  return [-1,1].every(side=>view.lineEvidence.some(line=>line.slotLine==='tangent'&&line.slotSide===side&&
    line.occluded&&line.type==='dashed'&&line.inkExtent[0]<=.17&&line.inkExtent[1]>=.83&&
    Math.abs(line.from[1]-line.to[1])>=height*.88));
}
function validateMesh(model,expectedRoundError){
  const {vertices,round:{cx,cz,radius,height,depth,blind}}=model;
  const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  function hitTop(x,z){
    let highest=-Infinity;
    for(let i=0;i<vertices.length;i+=9){
      const [ax,ay,az,bx,by,bz,cx,cy,cz]=vertices.slice(i,i+9);
      const u=bx-ax,v=bz-az,p=cx-ax,q=cz-az,det=u*q-v*p;
      if(Math.abs(det)<1e-9)continue;
      const a=((x-ax)*q-(z-az)*p)/det,b=(u*(z-az)-v*(x-ax))/det;
      if(a>=-1e-8&&b>=-1e-8&&a+b<=1+1e-8)highest=Math.max(highest,ay+a*(by-ay)+b*(cy-ay));
    }
    return highest;
  }
  for(let i=0;i<vertices.length;i++){
    const k=i%3;
    bounds[k]=Math.min(bounds[k],vertices[i]);bounds[k+3]=Math.max(bounds[k+3],vertices[i]);
  }
  const expected=[0,0,0,1,height,depth||1];
  if(bounds.some((x,i)=>!Number.isFinite(x)||Math.abs(x-expected[i])>1e-6))throw Error('圆形实体的外轮廓与输入视图不一致。');
  const center=hitTop(cx,cz),target=depth?(blind?height*.45:-Infinity):height;
  if(center!==target&&Math.abs(center-target)>1e-6)throw Error('俯视图圆心的孔底投影不一致。');
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6,offset=radius*(depth?1.025:.975);
    if(Math.abs(hitTop(cx+Math.cos(a)*offset,cz+Math.sin(a)*offset)-height)>1e-6)throw Error('俯视图圆周的可见边界不一致。');
  }
  return {...model,projection:[{rms:expectedRoundError}]};
}
export function reconstructRound(images,thresholds){
  const topImage=raster(images[1],thresholds[1]),topParts=components(topImage);
  if(!topParts.length)return null;
  const disk=circle(topParts[0],topImage.w), hole=topParts[1]&&circle(topParts[1],topImage.w);
  const frontImage=raster(images[0],thresholds[0]);
  if(!disk&&!hole)return null;
  const frontParts=components(frontImage),front=frontParts[0]&&rectangle(frontParts[0],frontImage.w);
  if(!front)throw Error('俯视图检测到圆，主视图需为闭合矩形。');
  const height=(front.b-front.t)/(front.r-front.l);
  if(disk){
    if(topParts.length!==1||frontParts.length!==1)throw Error('圆柱投影含有额外线条，无法确定结构。');
    const model=validateMesh(mesh('圆柱',height,0,.5,.5,.5,false),disk.rms/(disk.rad*2));
    return [{...model,roundObservation:[front,{circle:disk}]}];
  }
  const top=rectangle(topParts[0],topImage.w);
  if(!top||topParts.length!==2)throw Error('圆孔需要一条独立闭合圆线和闭合矩形外轮廓。');
  const width=top.r-top.l,depth=(top.b-top.t)/width,cx=(hole.x-top.l)/width,cz=(hole.y-top.t)/width,radius=hole.rad/width;
  if(Math.min(cx,1-cx,cz,depth-cz)<hole.bound/width+.025)throw Error('俯视图圆孔距离外边缘过近。');
  const hidden=hiddenLines(frontImage,front,[cx-radius,cx+radius]);
  const build=(name,blind)=>({...validateMesh(mesh(name,height,depth,cx,cz,radius,blind),hole.rms/width),roundObservation:[front,{...top,circle:hole}]});
  const through=build('圆孔块体 · 通孔候选',false);
  return hidden?[through]:[through,build('圆孔块体 · 盲孔候选',true)];
}
