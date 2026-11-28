const rank={outline:3,edge:3,visible:3,hidden:2,center:1,centerline:1};
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const order=(a,b)=>a[0]-b[0]||a[1]-b[1];
export function lineTolerance(lines){
  if(!lines.length)return 1e-9;
  const points=lines.flatMap(l=>[l.from,l.to]);
  const span=Math.max(...[0,1].map(i=>{
    const values=points.map(p=>p[i]);return Math.max(...values)-Math.min(...values);
  }));
  return Math.max(1e-9,span*1e-7);
}
function intervals(stops,epsilon){
  const clean=[];
  for(const p of stops.sort((a,b)=>a-b)){
    if(!clean.length||p-clean.at(-1)>epsilon)clean.push(p);
  }
  return clean.slice(1).map((b,i)=>[clean[i],b]);
}

// Output is a 2D display representation. Input records and 3D edges remain intact.
export function normalizeProjection(lines,epsilon=lineTolerance(lines)){
  if(!Number.isFinite(epsilon)||epsilon<=0)throw Error('Invalid projection tolerance');
  const groups=[];
  for(const [i,line] of lines.entries()){
    if(!Object.hasOwn(rank,line.kind)||![...line.from,...line.to].every(Number.isFinite))throw Error('Invalid projected segment');
    const [a,b]=[line.from,line.to].sort(order);
    const delta=sub(b,a),length=Math.hypot(...delta);
    if(length<=epsilon)continue;
    const perpendicular=group=>Math.abs(cross(group.axis,delta));
    let group=groups.find(g=>perpendicular(g)<=epsilon&&
      [a,b].every(p=>Math.abs(cross(g.axis,sub(p,g.origin)))<=epsilon));
    if(!group){
      group={origin:a,axis:delta.map(v=>v/length),ranges:[]};
      groups.push(group);
    }
    const [start,end]=[a,b].map(p=>dot(sub(p,group.origin),group.axis)).sort((a,b)=>a-b);
    group.ranges.push({start,end,kind:line.kind,ref:line.id??'input-'+i,
      source:line.source??'projection',edgeIds:[...(line.edgeIds??[])]});
  }
  const pieces=[],strokes=[];
  for(const {origin,axis,ranges} of groups){
    const point=t=>origin.map((value,i)=>value+axis[i]*t);
    let current=null;
    for(const [start,end] of intervals(ranges.flatMap(r=>[r.start,r.end]),epsilon)){
      const middle=(start+end)/2;
      const covering=ranges.filter(r=>r.start<=middle&&r.end>=middle);
      if(!covering.length){current=null;continue}
      const score=Math.max(...covering.map(r=>rank[r.kind]));
      const kind=score===3?'edge':score===2?'hidden':'center';
      const piece={from:point(start),to:point(end),kind,contributors:covering.map(r=>({
        id:r.ref,source:r.source,edgeIds:r.edgeIds,kind:r.kind,drawn:rank[r.kind]===score
      }))};
      pieces.push(piece);
      if(current?.kind===kind){
        current.to=piece.to;current.pieces.push(piece);
      }else{
        current={from:piece.from,to:piece.to,kind,pieces:[piece]};strokes.push(current);
      }
    }
  }
  return {epsilon,pieces,strokes};
}
