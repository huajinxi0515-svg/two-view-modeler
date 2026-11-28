import {grooveProfile,slopeCombination} from './grooves.mjs';

export function detect({width:w,height:h,data},threshold=145){
  const ink=new Uint8Array(w*h);
  const rows=new Uint32Array(h), cols=new Uint32Array(w);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=y*w+x,p=i*4;
    if(data[p+3]>100 && (data[p]*.299+data[p+1]*.587+data[p+2]*.114)<threshold){ink[i]=1;rows[y]++;cols[x]++}
  }
  const bounds=(counts,min)=>{const a=counts.findIndex(v=>v>=min);return [a,counts.findLastIndex(v=>v>=min)]};
  const [l,r]=bounds(cols,3),[t,b]=bounds(rows,3);
  if(r-l<24||b-t<15) throw Error('轮廓过小或线条太淡。请缩紧裁剪框，或调高识别阈值。');
  if(l<1||t<1||r>=w-1||b>=h-1) throw Error('轮廓贴到裁剪边缘。请在四周留少量空白。');
  const upper=[],lower=[];
  for(let x=l;x<=r;x++){
    let first=-1,last=-1;
    for(let y=t;y<=b;y++) if(ink[y*w+x]){if(first<0)first=y;last=y}
    if(last-first<3) throw Error('轮廓存在断线或混入了尺寸标注。请调整裁剪、校正或重拍。');
    upper.push(first);lower.push(last);
  }
  const internal=[];
  const margin=Math.max(5,Math.ceil((r-l)*.023));
  for(let y=t+margin;y<=b-margin;y++){
    let run=0;
    for(let x=l+margin;x<=r-margin;x++){
      run=(y>=upper[x-l]+margin&&y<=lower[x-l]-margin&&ink[y*w+x])?run+1:0;
      if(run>Math.max(12,(r-l)*.12)) {internal.push(y);break}
    }
  }
  if(internal.length) throw Error('内部存在长横线。当前仅支持能从外轮廓确定参数的形状。');
  const transverse=[];
  for(let i=margin;i<upper.length-margin;i++){
    let count=0;
    const start=Math.max(...upper.slice(i-margin,i+margin+1))+margin;
    const end=Math.min(...lower.slice(i-margin,i+margin+1))-margin;
    for(let y=start;y<=end;y++)count+=ink[y*w+l+i];
    if(count>4)transverse.push(i/(r-l));
  }
  return {l,r,t,b,upper,lower,transverse};
}
const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
function profile(values,tol,allowSlope){
  const n=values.length, base=median(values);
  if(values.every(v=>Math.abs(v-base)<=tol))return [[0,base,base]];
  if(allowSlope){
    const a=median(values.slice(0,5)), b=median(values.slice(-5));
    const xbar=(n-1)/2, ybar=values.reduce((s,v)=>s+v,0)/n;
    let sum=0,weight=0;
    values.forEach((v,i)=>{sum+=(i-xbar)*(v-ybar);weight+=(i-xbar)**2});
    const slope=sum/weight, first=ybar-slope*xbar, last=first+slope*(n-1);
    if(Math.abs(a-b)>tol*2&&values.every((v,i)=>Math.abs(v-first-slope*i)<=tol))return [[0,first,last]];
  }
  const jumps=[];
  for(let i=4;i<n-4;i++){
    const left=median(values.slice(i-4,i)),right=median(values.slice(i,i+4));
    if(Math.abs(left-right)>tol*1.6) {
      if(jumps.length&&i-jumps.at(-1).end<6)jumps.at(-1).end=i;
      else jumps.push({start:i,end:i});
    }
  }
  if(!jumps.length||jumps.length>2)throw Error('轮廓不符合矩形、单阶、简单凸台／缺口或单斜面的规则。');
  const cuts=[0,...jumps.map(j=>Math.round((j.start+j.end)/2)),n];
  const parts=cuts.slice(0,-1).map((start,i)=>{
    const end=cuts[i+1];
    if(end-start<9)throw Error('局部结构太窄，无法可靠分辨。');
    const v=median(values.slice(start+3,end-3));
    if(values.slice(start+3,end-3).some(p=>Math.abs(p-v)>tol))throw Error('轮廓无法拟合。请检查倾斜、阴影和标注。');
    return [start/n,v,v];
  });
  if(parts.some((part,i)=>i>0&&Math.abs(part[1]-parts[i-1][1])<tol*1.5))throw Error('局部结构太窄，无法可靠分辨。');
  return parts;
}
function sample(parts,x,side=1){
  const i=parts.findLastIndex(([start])=>start<x||start===x&&side>0);
  const [start,a,b]=parts[Math.max(0,i)],end=parts[i+1]?.[0]??1;
  return a+(b-a)*(x-start)/(end-start);
}

function alignStepCuts(parts,lines,pixelWidth){
  if(parts.length<2||parts.some(([,a,b])=>a!==b))return;
  const tracks=[];
  for(const x of lines){
    const last=tracks.at(-1);
    if(last&&x-last.end<=1.5/pixelWidth)last.end=x;
    else tracks.push({start:x,end:x});
  }
  const centers=tracks.filter(({start,end})=>end-start<=.025).map(({start,end})=>(start+end)/2);
  const matched=parts.slice(1).map(([x])=>centers.filter(center=>Math.abs(center-x)<.035));
  // A transverse stroke in the other view fixes the shared-width coordinate.
  // Require one distinct track per step before replacing the envelope estimate.
  if(matched.some(track=>track.length!==1))return;
  const cuts=matched.map(([x])=>x);
  if(cuts.some((x,i)=>i>0&&x<=cuts[i-1]))return;
  parts.slice(1).forEach((part,i)=>{part[0]=cuts[i]});
}
export function validate(vertices,cuts,observations,tolerances,indices){
  const edges=indices?indices.map((id,i)=>[id*3,indices[i-i%3+(i+1)%3]*3]):
    Array.from({length:vertices.length/3},(_,i)=>[i*3,(i-i%4+(i+1)%4)*3]);
  function section(x){
    const bounds=[-Infinity,Infinity,Infinity,-Infinity];
    for(const [a,b] of edges){
        const left=vertices[a],right=vertices[b];
        if(left===right||x<Math.min(left,right)||x>Math.max(left,right))continue;
        const f=(x-left)/(right-left);
        const y=vertices[a+1]+f*(vertices[b+1]-vertices[a+1]);
        const z=vertices[a+2]+f*(vertices[b+2]-vertices[a+2]);
        bounds[0]=Math.max(bounds[0],y);bounds[1]=Math.min(bounds[1],y);
        bounds[2]=Math.min(bounds[2],z);bounds[3]=Math.max(bounds[3],z);
    }
    return bounds;
  }
  return observations.map((values,k)=>{
    const n=values.length;
    let misses=0,sum=0,max=0,count=0;
    values.forEach((v,i)=>{
      const x=i/(n-1);
      if(cuts.slice(1,-1).some(s=>Math.abs(s-x)<5/n))return;
      const distance=Math.abs(section(x)[k]-v);
      if(distance>tolerances[k])misses++;
      sum+=distance**2;max=Math.max(max,distance);count++;
    });
    if(misses/n>.025){
      const place=k<2?'主视图'+(k?'下缘':'上缘'):'俯视图'+(k===2?'后缘':'前缘');
      throw Error(place+'回投影轮廓不一致，请重新对齐和裁剪。');
    }
    return {misses,max,rms:Math.sqrt(sum/Math.max(1,count))};
  });
}
export class ReconstructionEngine{
  reconstruct(front,top,alignment={scale:1,offset:0}){
    const fw=front.r-front.l, tw=top.r-top.l;
    const {scale,offset}=alignment;
    const shift=x=>(x-.5)*scale+.5+offset;
    if(Math.max(Math.abs(shift(0)),Math.abs(shift(1)-1))>.035)throw Error('两视图左右端点偏离过大，请重置对齐微调或重新裁剪。');
    const registered=points=>points.map((_,i)=>{
      const u=Math.max(0,Math.min(tw,((i/tw-.5-offset)/scale+.5)*tw));
      const a=Math.floor(u),b=Math.min(tw,a+1);
      return (points[a]+(points[b]-points[a])*(u-a)-top.t)/tw*scale;
    });
    const values=[front.upper.map(y=>(front.b-y)/fw),front.lower.map(y=>(front.b-y)/fw),registered(top.upper),registered(top.lower)];
    const topEdges=top.transverse.map(shift);
    const tol=[Math.max(3/fw,.009),Math.max(3/fw,.009),Math.max(3/tw,.009),Math.max(3/tw,.009)];
    let groove;
    const profiles=values.map((v,i)=>{
      try{return profile(v,tol[i],i===0)}catch(error){
        if(i!==0)throw error;
        groove=grooveProfile(v,tol[i])??slopeCombination(v,tol[i]);
        if(!groove)throw error;
        return groove.parts;
      }
    });
    const activeAxes=profiles.map((p,i)=>p.length>1||Math.abs(p[0][1]-p[0][2])>tol[i]?i:-1).filter(i=>i>=0);
    const active=activeAxes.length;
    if(active===1&&!groove){
      const axis=activeAxes[0];
      alignStepCuts(profiles[axis],axis<2?topEdges:front.transverse,axis<2?tw:fw);
    }
    const aligned=(a,b,tolerance=.035)=>Math.abs(a-b)<tolerance;
    const other=activeAxes[1], primary=profiles[0];
    const supportedStack=active===2&&activeAxes[0]===0&&other>=2&&!groove&&primary.length>1&&
      primary.length===profiles[other].length&&primary.every(([x],i)=>aligned(x,profiles[other][i][0],.012));
    if(supportedStack)profiles[other].forEach((part,i)=>{part[0]=primary[i][0]});
    const cuts=[...new Set([0,...profiles.flatMap(p=>p.map(([s])=>s)),1])].sort((a,b)=>a-b);
    const changes=cuts.slice(1,-1);
    const supportedBracket=active===2&&activeAxes[0]===0&&activeAxes[1]===1&&changes.length<=4&&
      changes.every(c=>topEdges.some(line=>aligned(line,c)));
    if(active>1&&!supportedBracket&&!supportedStack)throw Error('多个轮廓边同时变化，两个视图不足以确定当前题目的结构。');
    const edges=groove?groove.edges:cuts.slice(1,-1);
    for(const lines of [front.transverse,topEdges])if(lines.some(x=>!edges.some(c=>Math.abs(c-x)<.035)))throw Error('内部竖线无法对应到轮廓台阶或槽口，结构存在歧义。');
    const {vertices,indices}=buildSweep(profiles,cuts);
    const projection=validate(vertices,cuts,values,tol);
    const slot=cuts.length===4&&profiles[0].length===3&&profiles[0][0][1]>profiles[0][1][1]&&
      profiles[0][2][1]>profiles[0][1][1]&&changes.every(c=>topEdges.some(line=>aligned(line,c)));
    const stackType=cuts.length===3?'双向阶梯体':primary[1]?.[1]>primary[0][1]?'叠加体':'组合切割体';
    const type=supportedBracket?'阶梯支架':supportedStack?stackType:groove?.type??(slot?'贯通矩形槽':cuts.length===4?'简单凸台或缺口':cuts.length===3?'阶梯体':active?'单斜面体':'长方体');
    return {vertices,indices,type,projection,profiles};
  }
}

export function buildSweep(profiles,cuts){
  const vertices=[], indices=[];
  const face=(a,b,c,d)=>{const i=vertices.length/3;vertices.push(...a,...b,...c,...d);indices.push(i,i+1,i+2,i,i+2,i+3)};
  function ring(x,side){
    const y1=sample(profiles[0],x,side),y0=sample(profiles[1],x,side);
    const z0=sample(profiles[2],x,side),z1=sample(profiles[3],x,side);
    if(y1<=y0||z1<=z0)throw Error('上下边界交叉，无法生成连通实体。');
    return [[x,y0,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1]];
  }
  function join(a,b){
    const x=a[0][0];
    const rect=r=>[r[0][1],r[1][1],r[0][2],r[3][2]];
    const left=rect(a),right=rect(b);
    const common=[Math.max(left[0],right[0]),Math.min(left[1],right[1]),Math.max(left[2],right[2]),Math.min(left[3],right[3])];
    if(common[0]>=common[1]||common[2]>=common[3])throw Error('相邻区段没有连通面积，无法确定单个实体。');
    const strip=(y0,y1,z0,z1,reverse)=>{
      if(y1-y0<1e-8||z1-z0<1e-8)return;
      const quad=[[x,y0,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1]];
      face(...(reverse?quad.reverse():quad));
    };
    for(const [i,[y0,y1,z0,z1]] of [left,right].entries()){
      strip(y0,common[0],z0,z1,i===1);
      strip(common[1],y1,z0,z1,i===1);
      strip(common[0],common[1],z0,common[2],i===1);
      strip(common[0],common[1],common[3],z1,i===1);
    }
  }
  for(let i=0;i<cuts.length-1;i++){
    const a=ring(cuts[i],1),b=ring(cuts[i+1],-1);
    for(let j=0;j<4;j++){
      const k=(j+1)%4;
      face(a[j],a[k],b[k],b[j]);
    }
    if(i===0)face(a[3],a[2],a[1],a[0]);
    if(i===cuts.length-2)face(b[0],b[1],b[2],b[3]);
    else join(b,ring(cuts[i+1],1));
  }
  return {vertices,indices};
}
