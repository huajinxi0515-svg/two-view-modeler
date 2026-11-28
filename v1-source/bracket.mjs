import {ExtrudeGeometry, Path, Shape, ShapeGeometry} from 'three';
import {circle,components} from './round.mjs';

const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
function describe({width:w,height:h,data},contrast,threshold){
  const ink=Uint8Array.from({length:w*h},(_,i)=>{
    const p=i*4;
    if(data[p+3]<=100)return 0;
    if(contrast===null)return Number(data[p]*.299+data[p+1]*.587+data[p+2]*.114<threshold);
    return Number(data[p+2]-data[p]>contrast&&data[p+2]-data[p+1]>3&&data[p+1]-data[p]>7);
  });
  const [outline,...inner]=components({w,h,ink});
  if(!outline)return null;
  const [l,t,r,b]=outline.bounds, width=r-l;
  if(width<55||l<1||t<1||r>=w-1||b>=h-1)return null;
  const circles=inner.map(part=>circle(part,w,.16)).filter(Boolean).sort((a,b)=>a.x-b.x);
  const rows=Array.from({length:h},()=>[]);
  outline.queue.forEach(pixel=>rows[Math.floor(pixel/w)].push(pixel%w));
  function horizontal(a,c,left,right,coverage){
    const band=Math.max(2,Math.round(width*.011));
    let bestCount=0,best=[];
    for(let y=Math.ceil(a);y<=Math.floor(c);y++){
      const hit=new Set(rows.slice(y-band,y+band+1).flat().filter(x=>x>=left&&x<=right));
      if(hit.size>bestCount){bestCount=hit.size;best=[y]}
      else if(hit.size===bestCount)best.push(y);
    }
    return bestCount>=(right-left)*coverage?median(best):null;
  }
  return {l,t,r,b,width,circles,rows,horizontal};
}
function fit(front,plan){
  if(front?.circles.length!==1||plan?.circles.length!==2)return null;
  const [eye]=front.circles, [hole1,hole2]=plan.circles;
  const {l,t,r,b,width:w}=front, h=b-t;
  const {l:pl,t:pt,r:pr,b:pb,width:pw}=plan, d=pb-pt;
  if(h/w<.52||h/w>1.5||d/pw<.3||d/pw>.85)return null;
  const join=front.horizontal(t+h*.58,t+h*.90,l,r,.78);
  if(!join||join-eye.y<eye.rad*1.18)return null;
  const edges=front.rows.slice(Math.ceil(eye.y+eye.rad*.35),join-Math.ceil(w*.018))
    .filter(row=>row.length>1).map(row=>[Math.min(...row),Math.max(...row)]);
  if(edges.length<h*.18)return null;
  const left=median(edges.map(edge=>edge[0])),right=median(edges.map(edge=>edge[1]));
  if(edges.filter(([a,c])=>Math.abs(a-left)+Math.abs(c-right)<w*.043).length/edges.length<.85)return null;
  const span=right-left, center=(left+right)/2, radius=span/2;
  if(span/w<.40||span/w>.82||Math.abs(eye.x-center)>w*.06||Math.abs(eye.y-(t+radius))>w*.055||eye.rad/radius>.72)return null;
  let crown=0;
  for(let i=1;i<12;i++){
    const theta=Math.PI*i/12,x=center+radius*Math.cos(theta),y=t+radius-radius*Math.sin(theta);
    const margin=Math.ceil(w*.022);
    if(front.rows.slice(Math.max(0,Math.round(y)-margin),Math.round(y)+margin+1).some(row=>row.some(p=>Math.abs(p-x)<margin)))crown++;
  }
  if(crown<9)return null;
  const start=pl+(left-l)/w*pw,end=pl+(right-l)/w*pw;
  const seam=plan.horizontal(pt+d*.16,pt+d*.49,start,end,.84);
  if(!seam||Math.abs(hole1.y-hole2.y)>d*.11||Math.abs(hole1.rad-hole2.rad)>pw*.025||
    hole1.x>pl+pw*.35||hole2.x<pr-pw*.35||[hole1,hole2].some(p=>p.y-p.rad<seam||p.x-p.rad<pl||p.x+p.rad>pr||p.y+p.rad>pb))return null;
  const band=(x)=>plan.rows.slice(pt+Math.ceil(pw*.025),seam).filter(row=>row.some(p=>Math.abs(p-x)<pw*.025)).length;
  if(Math.min(band(start),band(end))<(seam-pt)*.70)return null;
  const widthAt=[];
  for(let y=pb-Math.floor(pw*.15);y<pb-pw*.025;y++){
    const row=plan.rows[y];
    if(row.length<2)continue;
    widthAt.push([(y-pt)/pw,((Math.min(...row)-pl)+(pr-Math.max(...row)))/(2*pw)]);
  }
  if(widthAt.length<8)return null;
  const depth=d/pw;
  let best={error:Infinity};
  for(let fillet=.045;fillet<.24;fillet+=.0025){
    const mean=widthAt.reduce((sum,[z,x])=>{
      const v=Math.max(0,z-(depth-fillet)), predicted=fillet-Math.sqrt(Math.max(0,fillet*fillet-v*v));
      return sum+(predicted-x)**2;
    },0)/widthAt.length;
    if(mean<best.error)best={fillet,error:mean};
  }
  if(Math.sqrt(best.error)>.023)return null;
  return {left:(left-l)/w,right:(right-l)/w,depth,fillet:best.fillet,
    baseHeight:(b-join)/w,earHeight:(b-t)/w,thickness:(seam-pt)/pw,
    eye:{x:(eye.x-l)/w,y:(b-eye.y)/w,rad:eye.rad/w},
    feet:plan.circles.map(p=>({x:(p.x-pl)/pw,z:(p.y-pt)/pw,rad:p.rad/pw})),
    error:Math.sqrt(best.error)};
}
function hole(shape,x,y,radius){
  const path=new Path();
  path.absarc(x,y,radius,0,Math.PI*2,false);
  shape.holes.push(path);
}
function makeMesh(p){
  const {depth,fillet:r,left,right,baseHeight,earHeight,thickness,eye,feet}=p;
  function baseShape(excludeEar){
    const base=new Shape();
    base.moveTo(0,0);
    if(excludeEar){
      base.lineTo(left,0);base.lineTo(left,-thickness);
      base.lineTo(right,-thickness);base.lineTo(right,0);
    }
    base.lineTo(1,0);base.lineTo(1,r-depth);
    base.absarc(1-r,r-depth,r,0,-Math.PI/2,true);base.lineTo(r,-depth);
    base.absarc(r,r-depth,r,-Math.PI/2,-Math.PI,true);base.closePath();
    feet.forEach(({x,z,rad})=>hole(base,x,-z,rad));
    return base;
  }
  const ear=new Shape(), radius=(right-left)/2, shoulder=earHeight-radius;
  const bottom=baseHeight;
  ear.moveTo(left,bottom);ear.lineTo(right,bottom);ear.lineTo(right,shoulder);
  ear.absarc((left+right)/2,shoulder,radius,0,Math.PI,false);ear.closePath();
  hole(ear,eye.x,eye.y,eye.rad);
  const settings={bevelEnabled:false,curveSegments:32};
  const vertices=[];
  const plane=(triangle,axis,value)=>triangle.every(point=>Math.abs(point[axis]-value)<1e-7);
  function append(geometry,omit){
    const positions=geometry.getAttribute('position');
    const index=geometry.getIndex();
    const count=index?.count??positions.count;
    for(let i=0;i<count;i+=3){
      const triangle=[i,i+1,i+2].map(j=>{
        const k=index?index.getX(j):j;
        return [positions.getX(k),positions.getY(k),positions.getZ(k)];
      });
      // An arc endpoint can coincide with the preceding line endpoint after
      // conversion to Float32 coordinates.
      const repeated=triangle.some((point,j)=>triangle.slice(0,j).some(other=>
        Math.hypot(...point.map((value,axis)=>value-other[axis]))<1e-7));
      if(!repeated&&!omit(triangle))vertices.push(...triangle.flat());
    }
    geometry.dispose();
  }
  // The footprint is open on the base top and on the ear bottom. Subdivide
  // the base's back wall at the same corners so all boundary edges meet.
  append(new ExtrudeGeometry(baseShape(false),{...settings,depth:baseHeight}).rotateX(-Math.PI/2),
    triangle=>plane(triangle,1,baseHeight)||plane(triangle,2,0));
  append(new ShapeGeometry(baseShape(true),settings.curveSegments).rotateX(-Math.PI/2).translate(0,baseHeight,0),()=>false);
  append(new ExtrudeGeometry(ear,{...settings,depth:thickness}),triangle=>plane(triangle,1,baseHeight));
  const backTop=[0,left,right,1].map(x=>[Math.fround(x),Math.fround(baseHeight),0]);
  const backBottom=[0,0,0];
  for(let i=1;i<backTop.length;i++)vertices.push(...backBottom,...backTop[i-1],...backTop[i]);
  vertices.push(...backBottom,...backTop.at(-1),1,0,0);
  const indices=Array.from({length:vertices.length/3},(_,i)=>i);
  const bores=[
    ...feet.map(({x,z,rad})=>({axis:'y',center:[x,0,z],radius:rad,from:0,to:baseHeight})),
    {axis:'z',center:[eye.x,eye.y,0],radius:eye.rad,from:0,to:thickness}
  ];
  return {type:'圆弧耳板支架 · 通孔候选',vertices,indices,bracket:true,bores,earFootprint:{left,right,baseHeight,thickness},projection:[{rms:p.error}]};
}
export function reconstructBracket(images,thresholds=[145,145]){
  // Blue can separate an outline from pencil marks. The same geometric fit
  // also applies to a monochrome scan without that colour cue.
  for(const contrast of [20,24,17,29,null]){
    const [front,plan]=images.map((image,i)=>describe(image,contrast,thresholds[i]));
    const parameters=fit(front,plan);
    if(!parameters)continue;
    const overlays=[front,plan].map(({l,t,r,b,circles})=>({l,t,r,b,circles}));
    return {overlays,candidates:[makeMesh(parameters)]};
  }
  return null;
}

