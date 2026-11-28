const span=(box,axis)=>box[axis+2]-box[axis];
const middle=(box,axis)=>(box[axis+2]+box[axis])/2;
const overlap=(a,b,axis)=>Math.min(a[axis+2],b[axis+2])+1-Math.max(a[axis],b[axis]);
const axisCoordinate=(pixel,w,axis)=>axis===0?pixel%w:Math.floor(pixel/w);
const area=box=>(span(box,0)+1)*(span(box,1)+1);

function bound(queue,w,h){
  const box=[w,h,0,0];
  for(const pixel of queue){
    const x=pixel%w,y=Math.floor(pixel/w);
    box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);
    box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);
  }
  return box;
}

// Two long, independently supported sides facing a sparse corridor can bound
// two neighboring drawings joined by a faint pen stroke or page artifact.
export function splitNeighbors(part,{w,h},remaining=2){
  const {bounds,queue}=part;
  if(!remaining)return [part];
  const options=[];
  for(const axis of [0,1]){
    const other=1-axis,start=bounds[axis],length=span(bounds,axis)+1,across=span(bounds,other)+1;
    if(length<across*1.29||across<36)continue;
    const counts=new Uint16Array(length);
    for(const pixel of queue)counts[axisCoordinate(pixel,w,axis)-start]++;
    const low=Math.max(3,Math.floor(across*.04)),first=Math.ceil(length*.18),last=Math.floor(length*.82);
    for(let i=first;i<last;i++){
      if(counts[i]>low)continue;
      const from=i;
      while(i+1<last&&counts[i+1]<=low)i++;
      const to=i;
      if(to-from+1<Math.max(3,Math.ceil(across*.035)))continue;
      const seam=[start+from,start+to];
      const pieces=[
        queue.filter(k=>axisCoordinate(k,w,axis)<seam[0]),
        queue.filter(k=>axisCoordinate(k,w,axis)>seam[1])
      ].map(ink=>({queue:ink,bounds:bound(ink,w,h)}));
      if(pieces.some(p=>p.queue.length<queue.length*.19||span(p.bounds,axis)<across*.32||
        span(p.bounds,other)<across*.61))continue;
      const [a,b]=pieces;
      if(overlap(a.bounds,b.bounds,other)<across*.56)continue;
      const support=pieces.map(({queue:ink,bounds:box},index)=>{
        const edge=box[axis+(index===0?2:0)],band=Math.max(3,Math.round(across*.06));
        return new Set(ink.filter(k=>Math.abs(axisCoordinate(k,w,axis)-edge)<=band)
          .map(k=>axisCoordinate(k,w,other))).size/across;
      });
      if(support.some(value=>value<.60))continue;
      options.push({pieces,axis,seam,score:Math.min(...support)+(to-from)/length});
    }
  }
  const best=options.sort((a,b)=>b.score-a.score)[0];
  if(!best)return [part];
  const separation={axis:best.axis,band:best.seam,parentBox:part.bounds};
  return best.pieces.flatMap(piece=>splitNeighbors({...piece,separation}, {w,h},remaining-1));
}

export function cropBounds(box,neighbors,width,height){
  const pad=Math.max(6,Math.round(Math.max(span(box,0),span(box,1))*.062));
  const crop=[Math.max(0,box[0]-pad),Math.max(0,box[1]-pad),Math.min(width,box[2]+pad+1),Math.min(height,box[3]+pad+1)];
  for(const other of neighbors){
    if(other===box)continue;
    const gaps=[0,1].map(axis=>Math.max(other[axis]-box[axis+2],box[axis]-other[axis+2])-1);
    // For a diagonal neighbor choose one separator consistently for both crops.
    const axis=gaps[1]>gaps[0]?1:0;
    if(gaps[axis]<0)continue;
    if(other[axis]>box[axis+2]){
      const limit=Math.floor((box[axis+2]+1+other[axis])/2);
      crop[axis+2]=Math.min(crop[axis+2],limit);
    }else{
      const limit=Math.floor((other[axis+2]+1+box[axis])/2);
      crop[axis]=Math.max(crop[axis],limit);
    }
  }
  return crop;
}

const merge=(a,b)=>a.map((v,i)=>i<2?Math.min(v,b[i]):Math.max(v,b[i]));
export const overlapRatio=(a,b)=>Math.max(0,overlap(a,b,0))*Math.max(0,overlap(a,b,1))/Math.min(area(a),area(b));

export function textRegions(headers,drawingBoxes,width,height){
  const limit=Math.min(width,height)*.065;
  const glyphs=headers.filter(box=>Math.max(span(box,0),span(box,1))<=limit&&
    drawingBoxes.every(drawing=>overlapRatio(box,drawing)<.5));
  const seen=new Set(),groups=[];
  for(const box of glyphs){
    if(seen.has(box))continue;
    const row=[box];
    seen.add(box);
    for(const item of row)for(const other of glyphs){
      if(seen.has(other))continue;
      const h=Math.max(span(item,1),span(other,1),5);
      if(Math.abs(middle(item,1)-middle(other,1))>h*.55||
        Math.abs(middle(item,0)-middle(other,0))>h*3.2)continue;
      seen.add(other);
      row.push(other);
    }
    const bounds=row.reduce(merge);
    if(row.length>=3&&span(bounds,0)>=2*span(bounds,1))groups.push(bounds);
  }
  return groups.slice(0,8);
}

// Detached arrowed dimension lines stay outside role assignment. Faint or
// connected dimensions are retained with the parent figure for human review.
export function dimensionRegions({w,h},parts,occupied){
  const small=Math.min(w,h);
  return parts.flatMap(({bounds:box,queue})=>{
    if(box[0]<=2||box[1]<=2||box[2]>=w-3||box[3]>=h-3||
      occupied.some(other=>overlapRatio(other,box)>.22))return [];
    const axis=span(box,0)>=span(box,1)?0:1;
    const length=span(box,axis),across=span(box,1-axis);
    if(length<small*.20||across<4||across>length*.16)return [];
    const bins=[new Set(),new Set(),new Set()];
    const center=middle(box,1-axis),along=new Set();
    for(const p of queue){
      const a=axisCoordinate(p,w,axis),b=axisCoordinate(p,w,1-axis),fraction=(a-box[axis])/length;
      bins[fraction<.18?0:fraction>.82?2:1].add(b);
      if(Math.abs(b-center)<=across*.34+1)along.add(a);
    }
    const extent=points=>points.size?Math.max(...points)-Math.min(...points):0;
    if(along.size<length*.82||extent(bins[1])>across*.48||Math.min(extent(bins[0]),extent(bins[2]))<across*.70)return [];
    return [{box,count:queue.length,evidence:{kind:'dimension'}}];
  }).slice(0,6);
}

export function pictorialEvidence(lines,width,height,{allowWeakAxis=false}={}){
  const extent=Math.min(width,height);
  const usable=lines.filter(line=>line.max-line.min>extent*.23&&
    (line.style.type==='continuous'||allowWeakAxis&&line.style.type==='uncertain'));
  for(const swap of [false,true]){
    const groups=[[],[],[]];
    for(const line of usable){
      const [a,b]=swap?line.axis.slice().reverse():line.axis;
      const angle=Math.atan2(b,a)*180/Math.PI;
      const wrapped=(angle+270)%180-90;
      if(Math.abs(wrapped)>78)groups[0].push(line);
      else if(line.style.type!=='continuous')continue;
      else if(wrapped>=17&&wrapped<=49)groups[1].push(line);
      else if(wrapped<=-17&&wrapped>=-49)groups[2].push(line);
    }
    if(groups.some(group=>!group.length))continue;
    const candidates=groups.flatMap(group=>group.flatMap(line=>[line.from,line.to]));
    const hasCorner=candidates.some(([x,y])=>groups.every(group=>group.some(line=>{
      const dx=x-line.center[0],dy=y-line.center[1];
      const along=dx*line.axis[0]+dy*line.axis[1];
      const distance=Math.abs(dx*line.normal[0]+dy*line.normal[1]),tol=Math.max(4,extent*.032);
      return distance<=tol&&along>=line.min-tol&&along<=line.max+tol;
    })));
    if(!hasCorner)continue;
    const multiple=groups.every(group=>group.filter(line=>line.style.type==='continuous').length>=2);
    const comparable=groups.map(group=>group.reduce((total,line)=>total+line.max-line.min,0));
    const horizontal=usable.filter(line=>Math.abs(line.axis[swap?0:1])<.16)
      .reduce((total,line)=>total+line.max-line.min,0);
    if(horizontal>Math.min(...comparable)*.45)continue;
    return {kind:multiple?'axonometric':'auxiliary',axes:groups.map(group=>group.length)};
  }
  return null;
}

function intersection(a,b){
  const [u,v]=a.axis,[s,t]=b.axis;
  const determinant=u*t-v*s;
  if(Math.abs(determinant)<.28)return null;
  const offset=((b.center[0]-a.center[0])*t-(b.center[1]-a.center[1])*s)/determinant;
  return [a.center[0]+offset*u,a.center[1]+offset*v];
}

function strokeBeyond(mask,line,axis,peak,edge,band){
  const {w,h,ink}=mask,across=1-axis,sign=Math.sign(edge-peak[axis]);
  const intervals=Math.floor(Math.abs(edge-peak[axis]));
  let support=0,nearCorner=0;
  for(let step=0;step<intervals;step++){
    const q=Math.round(peak[axis]+sign*step);
    const cross=Math.round(peak[across]+(q-peak[axis])*line.axis[across]/line.axis[axis]);
    for(let offset=-band;offset<=band;offset++){
      const [x,y]=axis===0?[q,cross+offset]:[cross+offset,q];
      if(x<0||x>=w||y<0||y>=h||!ink[y*w+x])continue;
      support++;
      if(step<Math.max(3,intervals*.14))nearCorner++;
      break;
    }
  }
  return intervals>0&&support>=intervals*.30&&nearCorner>=2;
}

// Connected components omit disconnected strokes. Extend a frame only where
// two measured oblique traces converge on ink present outside the frame.
export function recoverDetachedCorner(mask,box,crop,trace){
  const extent=Math.min(span(box,0),span(box,1));
  const band=Math.max(2,Math.round(extent*.016));
  const lines=trace.lines.filter(line=>line.max-line.min>=extent*.16&&
    Math.min(...line.axis.map(Math.abs))>.22)
    .map(line=>({...line,center:line.center.map((v,i)=>v+crop[i])}));
  const expanded=box.slice(),corners=[];
  for(const [i,a] of lines.entries())for(const b of lines.slice(i+1)){
    const point=intersection(a,b);
    if(!point||point[0]<band||point[0]>=mask.w-band||point[1]<band||point[1]>=mask.h-band)continue;
    for(const axis of [0,1]){
      const cross=1-axis,size=span(box,axis),width=span(box,cross);
      if(point[cross]<box[cross]+width*.12||point[cross]>box[cross+2]-width*.12)continue;
      const side=point[axis]<box[axis]?axis:axis+2;
      const edge=box[side],distance=(side<2?-1:1)*(point[axis]-edge);
      if(distance<Math.max(4,size*.04)||distance>size*.42)continue;
      const crosses=[a,b].map(l=>point[cross]+(edge-point[axis])*l.axis[cross]/l.axis[axis]);
      if(crosses.some(u=>u<box[cross]-band||u>box[cross+2]+band)||
        Math.abs(crosses[0]-crosses[1])<band*3)continue;
      if(![a,b].every(l=>strokeBeyond(mask,l,axis,point,edge,band)))continue;
      const limit=side<2?Math.floor(point[axis]):Math.ceil(point[axis]);
      if((side<2&&limit>=expanded[side])||(side>=2&&limit<=expanded[side]))continue;
      expanded[side]=limit;
      corners.push(point);
    }
  }
  return corners.length?{box:expanded,corners}:null;
}
