const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

function simplify(points,tolerance){
  const [start,end]=[points[0],points.at(-1)];
  let error=0,index=0;
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i],expected=start[1]+(end[1]-start[1])*(x-start[0])/(end[0]-start[0]);
    if(Math.abs(expected-y)>error){index=i;error=Math.abs(expected-y)}
  }
  if(error<=tolerance)return [start,end];
  return [...simplify(points.slice(0,index+1),tolerance).slice(0,-1),...simplify(points.slice(index),tolerance)];
}

export function grooveProfile(values,tolerance){
  const n=values.length,shoulder=Math.max(6,Math.round(n*.12));
  const left=median(values.slice(0,shoulder)),right=median(values.slice(-shoulder));
  if(Math.abs(left-right)>tolerance||left-Math.min(...values)<5*tolerance)return null;
  const smooth=values.map((_,i)=>median(values.slice(Math.max(0,i-2),i+3)));
  const roof=(left+right)/2;
  const below=smooth.map(value=>roof-value>tolerance*1.25);
  const begin=below.indexOf(true),end=below.lastIndexOf(true);
  if(begin<shoulder||end>=n-shoulder||end-begin<n*.15||below.slice(begin,end).some(value=>!value))return null;
  const bottom=smooth.indexOf(Math.min(...smooth));
  if(bottom<begin+(end-begin)*.22||bottom>end-(end-begin)*.18)return null;
  if(smooth.slice(begin,bottom).some((v,i)=>v+2*tolerance<smooth[begin+i+1])||
     smooth.slice(bottom,end).some((v,i)=>v-2*tolerance>smooth[bottom+i+1]))return null;
  const points=simplify(smooth.map((y,i)=>[i/(n-1),y]),tolerance*.90);
  if(points.length<5||points.length>28)return null;
  const depth=roof-smooth[bottom], half=Math.min(bottom-begin,end-bottom);
  const middleOffset=Math.max(1,Math.round(half*.5));
  const midDepth=roof-(smooth[bottom-middleOffset]+smooth[bottom+middleOffset])/2;
  const flat=smooth.filter(y=>y-smooth[bottom]<tolerance*.66).length;
  const type=flat>(end-begin)*.27?'贯通矩形槽':points.length<=7&&midDepth/depth<.73?'V 形贯通槽':'U 形贯通槽';
  return {
    type,
    edges:[begin/(n-1),end/(n-1),...(type.startsWith('V 形')?[bottom/(n-1)]:[])],
    parts:points.slice(0,-1).map(([x,y],i)=>[x,y,points[i+1][1]])
  };
}

export function slopeCombination(values,tolerance){
  const n=values.length;
  const smooth=values.map((_,i)=>median(values.slice(Math.max(0,i-2),i+3)));
  const points=simplify(smooth.map((y,i)=>[i/(n-1),y]),tolerance*.72);
  if(points.length<3||points.length>6)return null;
  const deltas=points.slice(0,-1).map(([x,y],i)=>[points[i+1][0]-x,points[i+1][1]-y]);
  if(deltas.some(([dx,dy])=>dx<.09||Math.abs(dy/dx)>3))return null;
  const slopes=deltas.map(([,dy])=>dy).filter(dy=>Math.abs(dy)>tolerance*2);
  if(!slopes.length||slopes.some(dy=>Math.sign(dy)!==Math.sign(slopes[0])))return null;
  return {type:'组合斜面体',edges:points.slice(1,-1).map(([x])=>x),parts:points.slice(0,-1).map(([x,y],i)=>[x,y,points[i+1][1]])};
}
