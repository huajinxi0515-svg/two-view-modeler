import {components} from './round.mjs';
import {validate} from './engine.mjs';

const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
// Fit the two departing edges outside the thick endpoint stroke.
function pointedEnd(upper,lower,span,right){
  const at=(rows,i)=>rows[right?rows.length-1-i:i];
  const start=Math.max(4,Math.ceil(span*.022)),end=Math.ceil(span*.073);
  if(end-start<5||at(upper,0)<0||at(lower,0)-at(upper,0)>Math.max(8,span*.03))return null;
  const fit=rows=>{
    const points=Array.from({length:end-start+1},(_,i)=>at(rows,start+i));
    if(points.some(y=>y<0))return null;
    const middle=(end+start)/2,mean=points.reduce((sum,y)=>sum+y,0)/points.length;
    const slope=points.reduce((sum,y,i)=>sum+(start+i-middle)*(y-mean),0)/
      points.reduce((sum,_,i)=>sum+(start+i-middle)**2,0);
    const origin=mean-slope*middle;
    if(points.some((y,i)=>Math.abs(y-origin-slope*(start+i))>Math.max(2,span*.008)))return null;
    return {origin,slope};
  };
  const a=fit(upper),b=fit(lower);
  if(!a||!b||b.slope-a.slope<.35||Math.abs(a.origin-b.origin)>Math.max(5,span*.024))return null;
  const tip=(a.origin+b.origin)/2;
  if(tip<at(upper,0)-4||tip>at(lower,0)+4)return null;
  return {tip,slopes:[a.slope,b.slope]};
}

// Flood from a white frame outside the image using 4-connectivity, so a
// diagonal ink boundary remains closed. Return only enclosed background.
function enclosedBackground(ink,w,h,ignoredColumn=-1){
  const width=w+2,height=h+2,seen=new Uint8Array(width*height);
  const queue=new Int32Array(seen.length);
  let head=0,tail=1;
  seen[0]=1;
  const isInk=(x,y)=>x!==ignoredColumn&&x>=0&&x<w&&y>=0&&y<h&&ink[y*w+x];
  while(head<tail){
    const p=queue[head++],x=p%width;
    for(const n of [x?p-1:-1,x+1<width?p+1:-1,p-width,p+width]){
      if(n<0||n>=seen.length||seen[n]||isInk(n%width-1,Math.floor(n/width)-1))continue;
      seen[n]=1;
      queue[tail++]=n;
    }
  }
  const enclosed=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)
    enclosed[y*w+x]=!isInk(x,y)&&!seen[(y+1)*width+x+1];
  return enclosed;
}

export function extractContour(image,{provisional=false}={}){
  const {width:w,height:h,data}=image,ink=new Uint8Array(w*h);
  for(let i=0;i<ink.length;i++)ink[i]=Number(data[i*4]<128);
  const parts=components({w,h,ink});
  if(!parts.length)throw Error('未检测到足够的图线');
  let [l,t,r,b]=parts[0].bounds;
  let span=r-l;
  if(parts.slice(1).some(part=>{
    const [a,c,d,e]=part.bounds;
    return part.queue.length>parts[0].queue.length*.3&&(a<l-4||d>r+4||c<t-4||e>b+4)&&(d-a)*(e-c)>span*(b-t)*.15;
  }))throw Error('主体存在大缺口或两个分离轮廓，不能只取其中一部分生成');
  if(span<24||b-t<15)throw Error('主体轮廓尺寸不足');
  if(l<1||t<1||r>=w-1||b>=h-1)throw Error('图线在图像边界被截断，无法补出缺失部分');
  const upper=[],lower=[];
  for(let x=l;x<=r;x++){
    let a=-1,z=-1;
    for(let y=t;y<=b;y++)if(ink[y*w+x]){if(a<0)a=y;z=y}
    upper.push(a);lower.push(z);
  }
  const repairs=[];
  for(const side of [0,1]){
    if(pointedEnd(upper,lower,span,Boolean(side)))continue;
    const column=distance=>side?r-distance:l+distance;
    const slot=distance=>column(distance)-l;
    const limit=Math.min(16,Math.floor(span*.08));
    for(let distance=1;distance<=limit;distance++){
      const x=column(distance),index=slot(distance),from=upper[index],to=lower[index];
      const height=to-from;
      if(height<15)continue;
      let coverage=0;
      for(let y=from;y<=to;y++)coverage+=ink[y*w+x];
      if(coverage<(height+1)*.85)continue;
      const inward=slot(distance+Math.max(3,Math.ceil(span*.015)));
      if(Math.abs(upper[inward]-from)>4||Math.abs(lower[inward]-to)>4)continue;
      // A single stroke may project beyond the side wall. Check all its ink
      // near one wall endpoint, allowing the adjacent column of the wall's stroke.
      const excess=Array.from({length:distance},(_,i)=>slot(i));
      const nearEnd=(indices,y)=>indices.every(i=>upper[i]>=0&&Math.abs(upper[i]-y)<=4&&Math.abs(lower[i]-y)<=4);
      const stroke=excess.filter(i=>Math.abs(i-index)>1);
      const end=[from,to].find(y=>stroke.length>=2&&nearEnd(stroke,y));
      if(end===undefined)continue;
      repairs.push({kind:'uncertain',reason:'外壁外的单线笔迹',from:[column(0),end],to:[x,end]});
      if(side){r=x;upper.length=index+1;lower.length=index+1}
      else{l=x;upper.splice(0,index);lower.splice(0,index)}
      span=r-l;
      break;
    }
  }
  for(const side of [0,1]){
    const edge=side?upper.length-1:0,inner=edge+(side?-1:1);
    const x=side?r:l,y=upper[edge],end=lower[edge];
    if(y<0||end-y>=3||lower[inner]-upper[inner]<3||
       pointedEnd(upper,lower,span,Boolean(side)))continue;
    if(y<upper[inner]-1||end>lower[inner]+1)continue;
    const before=enclosedBackground(ink,w,h),after=enclosedBackground(ink,w,h,x);
    const area=before.reduce((sum,value)=>sum+value,0);
    if(area<span*(b-t)*.08||!before.every((value,i)=>value===after[i]))continue;
    const nextX=x+(side?-1:1);
    repairs.push({kind:'uncertain',reason:'极端列的笔迹可排除，原图封闭区域相同',
      from:[x,y],to:[nextX,y],enclosedPixels:area});
    if(side){r--;upper.pop();lower.pop()}
    else{l++;upper.shift();lower.shift()}
    span=r-l;
  }
  const ends=[pointedEnd(upper,lower,span,false),pointedEnd(upper,lower,span,true)];
  let filled=0;
  for(let x=0;x<upper.length;x++){
    if(upper[x]>=0&&lower[x]-upper[x]>=3)continue;
    const start=x;while(x<upper.length&&(upper[x]<0||lower[x]-upper[x]<3))x++;
    const count=x-start;
    // In provisional mode a bounded missing interval can be interpolated for
    // a visual-hull candidate. Its missing evidence is retained in `filled`;
    // the candidate must still be projected against the untouched scan.
    const rejectGap=message=>{
      const left=Math.max(0,start-1),right=Math.min(x,upper.length-1);
      const error=Error(message);
      error.contourRepairs=[...repairs,...[upper,lower].map(line=>({
        kind:'uncertain',reason:message,from:[l+left,line[left]],to:[l+right,line[right]],columns:[l+start,l+x-1]
      }))];
      throw error;
    };
    if(start===0&&ends[0]||x===upper.length&&ends[1]){
      const side=start===0?0:1,end=ends[side];
      for(let j=start;j<x;j++){
        const distance=side?span-j:j;
        upper[j]=end.tip+end.slopes[0]*distance;
        lower[j]=end.tip+end.slopes[1]*distance;
      }
      continue;
    }
    if(count>Math.max(3,span*(provisional?.18:.015)))rejectGap('轮廓缺口超过可自动连接的范围');
    if(start===0||x===upper.length)rejectGap('轮廓端点缺少可确认的连接');
    const supported=line=>{
      const before=Math.max(0,start-4),after=Math.min(upper.length-1,x+3);
      if([line[before],line[start-1],line[x],line[after]].some(y=>y<0))return false;
      const delta=line[x]-line[start-1];
      const left=(line[start-1]-line[before])/Math.max(1,start-1-before);
      const right=(line[after]-line[x])/Math.max(1,after-x);
      const tolerance=3+(count+1)*.35;
      return Math.abs(delta-left*(count+1))<=tolerance&&Math.abs(delta-right*(count+1))<=tolerance;
    };
    if(![upper,lower].every(supported))rejectGap('断线两端走向不一致');
    for(const line of [upper,lower]){
      if(Array.from({length:count},(_,offset)=>{
        const j=start+offset,y=line[start-1]+(line[x]-line[start-1])*(offset+1)/(count+1);
        return line[j]<0||Math.abs(line[j]-y)>2;
      }).some(Boolean))repairs.push({kind:'repaired',reason:'两端走向一致',from:[l+start-1,line[start-1]],to:[l+x,line[x]],columns:[l+start,l+x-1]});
    }
    for(let j=start;j<x;j++)for(const line of [upper,lower])line[j]=start===0?line[x]:x===upper.length?line[start-1]:line[start-1]+(line[x]-line[start-1])*(j-start+1)/(count+1);
    filled+=count;
  }
  // Ignore extreme side-wall pixels when reading the top/bottom envelopes.
  const band=Math.max(2,Math.round(span*.012));
  for(const [axis,line] of [upper,lower].entries()){
    for(const [side,end] of ends.entries()){
      const flat=median(side?line.slice(-band-3,-band):line.slice(band,band+3));
      for(let i=0;i<band;i++)line[side?line.length-1-i:i]=end?end.tip+end.slopes[axis]*i:flat;
    }
  }
  const smooth=line=>line.map((_,i)=>median(line.slice(Math.max(0,i-1),i+2)));
  const u=smooth(upper),v=smooth(lower);
  ends.forEach((end,side)=>{if(end)u[side?span:0]=v[side?span:0]=end.tip});
  // Require evidence for BOTH boundaries; a stray dimension line is not an envelope.
  let hits=0;
  for(let i=0;i<u.length;i++){
    for(const y of [u[i],v[i]]){
      let found=false;
      for(let d=-2;d<=2;d++)found||=Boolean(ink[Math.round(y+d)*w+l+i]);
      if(found)hits++;
    }
  }
  if(hits/(u.length*2)<(provisional?.72:.94))throw Error('外轮廓支持不足');
  return {l,t,r,b,upper:u,lower:v,transverse:[],filled,tips:ends.map(end=>end?.tip??null),boundarySupport:hits/(u.length*2),contourRepairs:repairs};
}

// A visual hull is the largest solid compatible with two silhouette envelopes.
// It does NOT certify hidden edges or cavities. Keep this distinct from solved rule models.
export function fitEnvelope(values,tolerance,{keepEndSamples=false}={}){
  const n=values.length,jumps=[];
  for(let i=1;i<n;i++)if(Math.abs(values[i]-values[i-1])>tolerance*5){
    if(jumps.length&&i-jumps.at(-1).end<4)jumps.at(-1).end=i;
    else jumps.push({start:i,end:i});
  }
  const cuts=[0,...jumps.map(j=>Math.round((j.start+j.end)/2)),n-1];
  const parts=[];
  function simplify(points){
    const a=points[0],b=points.at(-1);let error=0,index=0;
    for(let i=1;i<points.length-1;i++){
      const [x,y]=points[i],expected=a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
      if(Math.abs(y-expected)>error){error=Math.abs(y-expected);index=i}
    }
    if(error<=tolerance)return [a,b];
    return [...simplify(points.slice(0,index+1)).slice(0,-1),...simplify(points.slice(index))];
  }
  for(let j=0;j<cuts.length-1;j++){
    const start=cuts[j],end=cuts[j+1];
    if(end-start<3)throw Error('局部轮廓过窄，无法稳定拟合');
    const pad=Math.min(3,Math.floor((end-start)/4));
    const firstSample=start+(keepEndSamples&&start===0?0:pad);
    const lastSample=end-(keepEndSamples&&end===n-1?0:pad);
    const points=values.slice(firstSample,lastSample+1).map((y,i)=>[firstSample+i,y]);
    let fit=simplify(points);
    const range=Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]));
    const middle=median(points.map(p=>p[1]));
    const endpointDeviation=Math.max(Math.abs(points[0][1]-middle),Math.abs(points.at(-1)[1]-middle));
    if(range<=tolerance*2.5&&(!keepEndSamples||endpointDeviation<=tolerance)){
      fit=[[start,middle],[end,middle]];
    }
    else {
      const first=fit[0],second=fit[1],last=fit.at(-1),before=fit.at(-2);
      fit[0]=[start,first[1]+(second[1]-first[1])*(start-first[0])/(second[0]-first[0])];
      fit[fit.length-1]=[end,last[1]+(last[1]-before[1])*(end-last[0])/(last[0]-before[0])];
    }
    for(let i=0;i<fit.length-1;i++)parts.push([fit[i][0]/(n-1),fit[i+1][0]/(n-1),fit[i][1],fit[i+1][1]]);
  }
  return parts;
}
export function contourCandidate(front,top,{keepEndSamples=false}={}){
  const fw=front.r-front.l,tw=top.r-top.l;
  const observations=[front.upper.map(y=>(front.b-y)/fw),front.lower.map(y=>(front.b-y)/fw),top.upper.map(y=>(y-top.t)/tw),top.lower.map(y=>(y-top.t)/tw)];
  const tolerances=[fw,fw,tw,tw].map(w=>Math.max(2.2/w,.006));
  const profiles=observations.map((v,i)=>fitEnvelope(v,tolerances[i],{keepEndSamples}));
  for(const [i,view] of [front,top].entries()){
    view.tips?.forEach((tip,side)=>{
      if(tip===null)return;
      const normalized=i?(tip-view.t)/tw:(view.b-tip)/fw;
      for(const parts of profiles.slice(2*i,2*i+2)){
        if(side)parts.at(-1)[3]=normalized;
        else parts[0][2]=normalized;
      }
    });
  }
  const sample=(parts,x,side)=>{
    const part=parts.find(([a,b])=>x>=a-1e-9&&x<=b+1e-9&&(side<0?x>a+1e-9||a===0:x<b-1e-9||b===1))??parts.at(-1);
    const [a,b,y,z]=part;return y+(z-y)*(x-a)/(b-a);
  };
  const cuts=[...new Set([0,1,...profiles.flatMap(p=>p.flatMap(([a,b])=>[a,b]))])].sort((a,b)=>a-b);
  if(cuts.length>80)throw Error('轮廓过于碎片化，未生成不稳定实体');
  const vertices=[],indices=[];
  const face=(...p)=>{
    if(new Set(p.map(point=>point.join(','))).size===4){
      const i=vertices.length/3;vertices.push(...p.flat());indices.push(i,i+1,i+2,i,i+2,i+3);
      return;
    }
    for(const [a,b,c] of [[p[0],p[1],p[2]],[p[0],p[2],p[3]]]){
      if(new Set([a,b,c].map(point=>point.join(','))).size<3)continue;
      const i=vertices.length/3;vertices.push(...a,...b,...c);indices.push(i,i+1,i+2);
    }
  };
  const minimumSections=[null,null];
  const ring=(x,side)=>{
    const [b,a,c,d]=profiles.map(p=>sample(p,x,side));
    const end=x===0?0:x===1?1:-1;
    for(const [i,[low,high,view]] of [[a,b,front],[c,d,top]].entries()){
      const thickness=high-low;
      const supportedTip=view.tips?.[end]!=null&&thickness===0;
      const pixelX=view.l+x*(view.r-view.l);
      const repaired=view.contourRepairs?.some(line=>line.kind==='repaired'&&
        pixelX>=line.from[0]&&pixelX<=line.to[0]);
      const section={view:i?'俯视图':'主视图',x,pixelX,side,thickness,limit:.012,
        evidence:supportedTip?'有轮廓证据的尖端':repaired?'补线附近':thickness===0?'无尖端证据的零厚度':'轮廓拟合'};
      if(!minimumSections[i]||thickness<minimumSections[i].thickness)minimumSections[i]=section;
      if(thickness>=.012||supportedTip)continue;
      const error=Error('候选存在退化截面');
      error.section=section;
      throw error;
    }
    return [[x,a,c],[x,b,c],[x,b,d],[x,a,d]];
  };
  const join=(a,b)=>{
    const x=a[0][0],rect=r=>[r[0][1],r[1][1],r[0][2],r[3][2]],left=rect(a),right=rect(b);
    const common=[Math.max(left[0],right[0]),Math.min(left[1],right[1]),Math.max(left[2],right[2]),Math.min(left[3],right[3])];
    if(common[0]>=common[1]||common[2]>=common[3])throw Error('相邻区段不连通，无法确定单个实体');
    const strip=(y0,y1,z0,z1,reverse)=>{
      if(y1-y0<1e-8||z1-z0<1e-8)return;
      const q=[[x,y0,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1]];face(...(reverse?q.reverse():q));
    };
    for(const [i,[y0,y1,z0,z1]] of [left,right].entries()){
      strip(y0,common[0],z0,z1,i===1);strip(common[1],y1,z0,z1,i===1);
      strip(common[0],common[1],z0,common[2],i===1);strip(common[0],common[1],common[3],z1,i===1);
    }
  };
  for(let i=0;i<cuts.length-1;i++){
    const a=ring(cuts[i],1),b=ring(cuts[i+1],-1);
    for(let j=0;j<4;j++)face(a[j],a[(j+1)%4],b[(j+1)%4],b[j]);
    if(i===0)face(a[3],a[2],a[1],a[0]);
    if(i===cuts.length-2)face(b[0],b[1],b[2],b[3]);else join(b,ring(cuts[i+1],1));
  }
  // Independently intersect the generated mesh with width sections and compare with input pixels.
  let projection;
  try{projection=validate(vertices,cuts,observations,tolerances.map(t=>t*1.8),indices)}
  catch(error){
    const hasClosedFringe=[front,top].some(view=>view.contourRepairs?.some(mark=>mark.enclosedPixels>0));
    if(keepEndSamples||!hasClosedFringe||!/回投影轮廓不一致/.test(error.message))throw error;
    return contourCandidate(front,top,{keepEndSamples:true});
  }
  return {vertices,indices,type:'组合轮廓候选 · 内部结构待核对',projection,approximate:true,
    uncertainty:'仅匹配主视和俯视外轮廓。内部实线、虚线、孔深及遮挡关系尚未求解；不能作为标准答案。',
    evidence:{boundarySupport:[front.boundarySupport,top.boundarySupport],filledColumns:[front.filled,top.filled],
      minimumSections,validation:'silhouette-only'}};
}
