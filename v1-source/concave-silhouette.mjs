import {ShapeUtils,Vector2} from 'three';
import {fitEnvelope} from './contour.mjs';
import {auditMesh,conformSlabEdges} from './mesh-audit.mjs';

function silhouette(image,view,diagnosis){
  const {width:w,height:h,data}=image;
  const exterior=new Uint8Array(w*h);
  const queue=[0];
  exterior[0]=1;
  for(let i=0;i<queue.length;i++){
    const p=queue[i],x=p%w;
    for(const n of [x?p-1:-1,x<w-1?p+1:-1,p-w,p+w]){
      if(n<0||n>=exterior.length||exterior[n]||data[n*4]<128)continue;
      exterior[n]=1;
      queue.push(n);
    }
  }
  const edges=new Map(),stride=w+1;
  let interior=0;
  for(let y=view.t;y<=view.b;y++)for(let x=view.l;x<=view.r;x++){
    const p=y*w+x;
    if(exterior[p])continue;
    if(data[p*4]>=128)interior++;
    const v=y*stride+x;
    if(exterior[p-w])edges.set(v,v+1);
    if(exterior[p+1])edges.set(v+1,v+1+stride);
    if(exterior[p+w])edges.set(v+1+stride,v+stride);
    if(exterior[p-1])edges.set(v+stride,v);
  }
  diagnosis.enclosedPixels=interior;
  if(interior<(view.r-view.l)*(view.b-view.t)*.08){
    diagnosis.reason='主视图封闭区域不足';
    return null;
  }
  let perimeter=[];
  while(edges.size){
    const start=edges.keys().next().value,path=[];
    let cursor=start;
    while(edges.has(cursor)){
      path.push([cursor%stride,Math.floor(cursor/stride)]);
      const next=edges.get(cursor);
      edges.delete(cursor);
      cursor=next;
    }
    if(cursor===start&&path.length>perimeter.length)perimeter=path;
  }
  if(perimeter.length<20){
    diagnosis.reason='主视图未提取到足够长的闭合边界';
    return null;
  }
  const tolerance=Math.max(1.8,(view.r-view.l)*.009);
  function simplify(path){
    const [ax,ay]=path[0],[bx,by]=path.at(-1);
    let max=tolerance,split=0;
    for(let i=1;i<path.length-1;i++){
      const [x,y]=path[i];
      const distance=Math.abs((bx-ax)*(y-ay)-(by-ay)*(x-ax))/Math.hypot(bx-ax,by-ay);
      if(distance>max){max=distance;split=i}
    }
    return split?[...simplify(path.slice(0,split+1)).slice(0,-1),...simplify(path.slice(split))]:[path[0],path.at(-1)];
  }
  const left=perimeter.reduce((best,p,i)=>p[0]<perimeter[best][0]?i:best,0);
  const right=perimeter.reduce((best,p,i)=>p[0]>perimeter[best][0]?i:best,0);
  const ring=perimeter.slice(left).concat(perimeter.slice(0,left));
  const split=(right-left+perimeter.length)%perimeter.length;
  const points=[...simplify(ring.slice(0,split+1)).slice(0,-1),...simplify([...ring.slice(split),ring[0]]).slice(0,-1)];
  const min=perimeter[left][0],max=perimeter[right][0];
  return points.map(([x,y])=>[(x-min)/(max-min),(view.b-y)/(view.r-view.l)]);
}

function clip(polygon,limit,direction){
  const result=[];
  for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length];
    const inside=p=>direction*(p[0]-limit)>=0;
    if(inside(a))result.push(a);
    if(inside(a)!==inside(b)&&a[0]!==limit&&b[0]!==limit)
      result.push([limit,a[1]+(b[1]-a[1])*(limit-a[0])/(b[0]-a[0])]);
  }
  return result;
}

// Intersect the full front silhouette with a depth interval that varies
// linearly between the measured breakpoints in plan.
export function concaveSilhouetteCandidate(image,front,top,diagnosis={}){
  const reject=reason=>{diagnosis.reason=reason;return null};
  const polygon=silhouette(image,front,diagnosis);
  if(!polygon)return null;
  if(polygon.length<3||polygon.length>50)return reject('主视图轮廓顶点数量超出备用路径范围');
  const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const onSegment=(a,b,p)=>Math.abs(orient(a,b,p))<1e-10&&
    p.every((v,i)=>v>=Math.min(a[i],b[i])-1e-10&&v<=Math.max(a[i],b[i])+1e-10);
  for(const [i,a] of polygon.entries()){
    const b=polygon[(i+1)%polygon.length];
    for(let j=i+2;j<polygon.length;j++){
      if(i===0&&j===polygon.length-1)continue;
      const c=polygon[j],d=polygon[(j+1)%polygon.length];
      const crosses=orient(a,b,c)*orient(a,b,d)<0&&orient(c,d,a)*orient(c,d,b)<0;
      if(crosses||onSegment(a,b,c)||onSegment(a,b,d)||onSegment(c,d,a)||onSegment(c,d,b))
        return reject('主视图轮廓出现自相交或自接触');
    }
  }
  const width=top.r-top.l,tolerance=Math.max(2.2/width,.006);
  const profiles=[top.upper,top.lower].map(rows=>fitEnvelope(rows.map(y=>(y-top.t)/width),tolerance));
  top.tips?.forEach((tip,side)=>{
    if(tip===null)return;
    for(const parts of profiles){
      if(side)parts.at(-1)[3]=(tip-top.t)/width;
      else parts[0][2]=(tip-top.t)/width;
    }
  });
  const cuts=[...new Set(profiles.flatMap(parts=>parts.flatMap(part=>part.slice(0,2))))].sort((a,b)=>a-b);
  if(cuts.length>24)return reject('俯视图分段过多');
  const depths=profiles.map(parts=>cuts.map(x=>{
    const [a,b,u,v]=parts.find(part=>x<=part[1]);
    return u+(v-u)*(x-a)/(b-a);
  }));
  // Vertical discontinuities need a separate transition surface.
  if(profiles.some(parts=>parts.some((part,i)=>i&&Math.abs(part[2]-parts[i-1][3])>1e-7)))
    return reject('俯视图存在深度跳变，备用路径缺少相应过渡面');
  if(cuts.some((x,i)=>depths[1][i]-depths[0][i]<=1e-8&&
    !((x===0?top.tips?.[0]:x===1?top.tips?.[1]:null)!=null&&depths[1][i]===depths[0][i])))
    return reject('俯视图两条边界交叉或在非尖端重合');
  const faces=ShapeUtils.triangulateShape(polygon.map(([x,y])=>new Vector2(x,y)),[]);
  if(!faces.length)return reject('主视图闭合轮廓无法三角化');
  const vertices=[],indices=[];
  const add=(a,b,c)=>{
    const [ux,uy,uz]=b.map((x,i)=>x-a[i]),[vx,vy,vz]=c.map((x,i)=>x-a[i]);
    if(Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)<1e-10)return;
    const i=vertices.length/3;
    vertices.push(...a,...b,...c);indices.push(i,i+1,i+2);
  };
  for(let i=0;i<cuts.length-1;i++){
    const left=cuts[i],right=cuts[i+1];
    const point=([x,y],side)=>[x,y,depths[side][i]+(depths[side][i+1]-depths[side][i])*(x-left)/(right-left)];
    for(const face of faces){
      const piece=clip(clip(face.map(j=>polygon[j]),left,1),right,-1);
      for(let j=1;j<piece.length-1;j++){
        const [a,b,c]=[piece[0],piece[j],piece[j+1]];
        add(point(a,1),point(b,1),point(c,1));add(point(a,0),point(c,0),point(b,0));
      }
    }
  }
  const area=polygon.reduce((sum,[x,y],i)=>{
    const [xx,yy]=polygon[(i+1)%polygon.length];
    return sum+x*yy-y*xx;
  },0);
  for(const [i,a] of polygon.entries()){
    const b=polygon[(i+1)%polygon.length],ascending=b[0]>a[0];
    const breaks=cuts.filter(x=>x>Math.min(a[0],b[0])&&x<Math.max(a[0],b[0]));
    if(!ascending)breaks.reverse();
    const path=[a,...breaks.map(x=>[x,a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0])]),b];
    const on=(p,side)=>{
      const i=Math.min(cuts.length-2,Math.max(0,cuts.findIndex(x=>x>=p[0])-1));
      const x=cuts[i],f=(p[0]-x)/(cuts[i+1]-x);
      return [...p,depths[side][i]+(depths[side][i+1]-depths[side][i])*f];
    };
    for(let j=0;j<path.length-1;j++){
      const [p,q]=area>0?[path[j],path[j+1]]:[path[j+1],path[j]];
      add(on(p,0),on(q,0),on(q,1));add(on(p,0),on(q,1),on(p,1));
    }
  }
  let model={type:'凹形轮廓候选',approximate:true,vertices,indices};
  const initial=auditMesh(model);
  diagnosis.meshAudit=initial;
  if(initial.boundaryEdges){
    const conformed={...model,...conformSlabEdges(vertices,indices)};
    const audit=auditMesh(conformed);
    if(audit.closedOrientedTriangles&&Math.abs(initial.signedVolume-audit.signedVolume)<1e-8){
      model=conformed;
      diagnosis.meshAudit=audit;
    }
  }
  return diagnosis.meshAudit.closedOrientedTriangles?model:reject('备用三角网格未通过闭合和定向检查');
}
