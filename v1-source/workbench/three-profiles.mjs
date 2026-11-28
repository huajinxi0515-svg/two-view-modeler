// Normalize measured outlines in shared X, Y, Z before intersecting the
// three silhouette sweeps, following the phase 03.1 reconstruction approach.
const bounds=ring=>[0,1].map(axis=>[
  Math.min(...ring.map(point=>point[axis])),Math.max(...ring.map(point=>point[axis]))
]);
const extent=([a,b])=>b-a;
const gap=(a,b)=>Math.abs(a-b)/Math.max(a,b);

function measuredRing(drawing) {
  const {ring,ids}=drawing.outer;
  return ring.filter((_,i)=>ids[i]!==ids[(i+ids.length-1)%ids.length]);
}

function snapAxes(ring){
  const axes=bounds(ring);
  const coordinates=axes.map((range,axis)=>{
    const parent=ring.map((_,i)=>i);
    const root=i=>parent[i]===i?i:root(parent[i]);
    for(let i=0;i<ring.length;i++){
      const j=(i+1)%ring.length;
      if(Math.abs(ring[i][axis]-ring[j][axis])<=extent(range)*.019)
        parent[root(i)]=root(j);
    }
    const groups=new Map();
    for(let i=0;i<ring.length;i++){
      const key=root(i),point=ring[i][axis];
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(point);
    }
    return parent.map((_,i)=>{
      const values=groups.get(root(i));
      return values.reduce((a,b)=>a+b,0)/values.length;
    });
  });
  return ring.map((_,i)=>coordinates.map(axis=>axis[i]));
}

export function orthographicProfiles(observed,{sharedPaper=true}={}){
  if(!observed.filter(Boolean).every(view=>view.closed))throw Error('参与实体构造的视图须有受支持的闭合轮廓');
  const rings=observed.map(view=>view?snapAxes(measuredRing(view)):null);
  const [f,t,l]=rings.map(ring=>ring?bounds(ring).map(extent):[]);
  if(!sharedPaper){
    const scale=(pair,factor)=>pair.forEach((v,i)=>{pair[i]=v*factor;});
    if(f.length&&t.length)scale(t,f[0]/t[0]);
    if(l.length)scale(l,f.length?f[1]/l[1]:t[1]/l[0]);
  }
  const size=values=>{
    const given=values.filter(v=>v!==undefined);
    if(!given.length||given.some(v=>!(v>15))||given.length===2&&gap(...given)>.16)
      throw Error('共用轴的投影尺寸不一致');
    return given.reduce((a,b)=>a+b,0)/given.length;
  };
  const width=size([f[0],t[0]]),depth=size([t[1],l[0]])/width,height=size([f[1],l[1]])/width;
  const ranges=rings.map(ring=>ring?bounds(ring):null);
  const dimensions=[[1,height],[1,depth],[depth,height]];
  const frame=(i,[x,y])=>{
    const [[a,b],[c,d]]=ranges[i];
    const [w,h]=dimensions[i];
    return [(x-a)/(b-a)*w-(i===2?depth/2:0),(d-y)/(d-c)*h-(i===1?depth/2:0)];
  };
  const normalized=rings.map((ring,i)=>ring?.map(point=>frame(i,point)));
  const source=observed.map((drawing,i)=>{
    if(!drawing)return null;
    const ring=normalized[i];
    const edges=drawing.lines.filter(l=>['edge','hidden'].includes(l.kind))
      .map(l=>({kind:l.kind,from:frame(i,l.joined[0]),to:frame(i,l.joined[1])}));
    return {view:['front','top','left'][i],unit:'normalized',
      hiddenComplete:drawing.lines.every(l=>l.kind!=='uncertain'),
      lines:[...ring.map((from,j)=>({kind:'outline',from,to:ring[(j+1)%ring.length]})),...edges]};
  }).filter(Boolean);
  return {source,plans:[
    {axis:'y',profile:normalized[0],min:-depth/2,max:depth/2},
    {axis:'z',profile:normalized[1],min:0,max:height},
    {axis:'x',profile:normalized[2]?.map(([u,v])=>[-u,v]),min:0,max:1}
  ].filter(plan=>plan.profile)};
}

export function intersectProfiles(kernel,plans){
  const sweep=p=>kernel.extrude(p.profile,p.axis,p.min,p.max);
  let result=sweep(plans[0]);
  try{
    for(const plan of plans.slice(1)){
      const tool=sweep(plan);
      try{
        const next=result.intersect(tool);
        result.delete();
        result=next;
      }finally{tool.delete();}
    }
    return result;
  }catch(error){result.delete();throw error;}
}
