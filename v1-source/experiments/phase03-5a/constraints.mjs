const coordinates={front:['x','z'],top:['x','y'],left:['y','z'],right:['y','z']};
export const tolerance=.018;
export const axes=view=>coordinates[view];
export const physical=(view,point)=>view==='left'?[-point[0],point[1]]:point.slice();
export const limits=values=>[Math.min(...values),Math.max(...values)];
export const hasAxis=(line,i)=>Math.abs(line.from[i]-line.to[i])<1e-8;

export function correspondence(drawings){
  const [a,b]=drawings;
  const shared=axes(a.view).find(axis=>axes(b.view).includes(axis));
  const axisIndex=d=>axes(d.view).indexOf(shared);
  const pointRecords=d=>d.lines.flatMap((line,i)=>[line.from,line.to].map((p,end)=>({
    id:d.view+'-'+i+'-'+end,kind:line.kind,point:Object.fromEntries(axes(d.view).map((axis,j)=>[axis,physical(d.view,p)[j]]))
  })));
  const first=pointRecords(a),second=pointRecords(b);
  const pairs=first.flatMap(p=>second.filter(q=>Math.abs(p.point[shared]-q.point[shared])<=tolerance).map(q=>({
    from:p.id,to:q.id,kinds:[p.kind,q.kind],delta:Math.abs(p.point[shared]-q.point[shared]),
    point:{...p.point,...q.point,[shared]:(p.point[shared]+q.point[shared])/2}
  })));
  const boundaries=drawings.flatMap(d=>d.lines.map((l,i)=>({
    id:d.view+'-'+i,kind:l.kind,axes:axes(d.view),from:physical(d.view,l.from),to:physical(d.view,l.to),
    freeAxis:['x','y','z'].find(axis=>!axes(d.view).includes(axis))
  })));
  const extent=d=>limits(d.ring.map(p=>physical(d.view,p)[axisIndex(d)]));
  return {shared,pairs,boundaries,extents:[extent(a),extent(b)]};
}
