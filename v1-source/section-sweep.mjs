import {conformSlabEdges} from './mesh-audit.mjs';

export function sweepSections(cuts,section){
  const vertices=[],indices=[];
  const face=(points,reverse=false)=>{
    const k=vertices.length/3;
    vertices.push(...(reverse?points.slice().reverse():points).flat());
    indices.push(k,k+1,k+2,k,k+2,k+3);
  };
  const join=(x,left,right)=>{
    const ys=[...new Set([...left,...right].flatMap(box=>box.slice(0,2)))].sort((a,b)=>a-b);
    const zs=[...new Set([...left,...right].flatMap(box=>box.slice(2,4)))].sort((a,b)=>a-b);
    const includes=(boxes,y,z)=>boxes.some(([a,b,c,d])=>a<y&&y<b&&c<z&&z<d);
    for(let i=1;i<ys.length;i++)for(let j=1;j<zs.length;j++){
      const a=ys[i-1],b=ys[i],c=zs[j-1],d=zs[j],y=(a+b)/2,z=(c+d)/2;
      if(b-a<1e-8||d-c<1e-8)continue;
      const l=includes(left,y,z),r=includes(right,y,z);
      if(l!==r)face([[x,a,c],[x,b,c],[x,b,d],[x,a,d]],r);
    }
  };
  let previous=[];
  for(let i=1;i<cuts.length;i++){
    const x=cuts[i-1],next=cuts[i];
    const a=section(x,1),b=section(next,-1);
    if(a.boxes.concat(b.boxes).some(([y0,y1,z0,z1])=>y1<=y0||z1<=z0))return null;
    join(x,previous,a.boxes);
    for(let j=0;j<a.outline.length;j++){
      const k=(j+1)%a.outline.length;
      face([a.outline[j],a.outline[k],b.outline[k],b.outline[j]]);
    }
    previous=b.boxes;
  }
  join(1,previous,[]);
  return conformSlabEdges(vertices,indices);
}
