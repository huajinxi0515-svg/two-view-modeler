import {cameras} from '../phase03-3d-prototype/projection.mjs';
import {regionContains} from '../phase03-3d-prototype/solid.mjs';

const eps=1e-7;
export const sub=(a,b)=>a.map((v,i)=>v-b[i]);
export const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const nudge=(a,b,t)=>a.map((v,i)=>v+t*b[i]);
export const distance=(a,b)=>Math.hypot(...sub(a,b));
export const length=line=>distance(line.from,line.to);
const det=([a,b],[c,d])=>a*d-b*c;
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1]||(a[2]??0)-(b[2]??0);
const key=p=>p.map(v=>Math.round(v/eps)).join(',');
const toArray=point=>{try{return point.toTuple()}finally{point.delete()}};
function endpoints(edge){return [toArray(edge.startPoint),toArray(edge.endPoint)].sort(cmp)}
function ringFrom(edges){
  const remaining=edges.map(endpoints);
  const [first,next]=remaining.shift();
  const ring=[first,next];
  while(remaining.length){
    const last=key(ring.at(-1));
    const index=remaining.findIndex(edge=>edge.some(p=>key(p)===last));
    if(index<0)throw Error('STEP face wire not connected');
    const edge=remaining.splice(index,1)[0];
    ring.push(edge.find(p=>key(p)!==last));
  }
  if(key(ring[0])!==key(ring.at(-1)))throw Error('STEP face wire not closed');
  return ring.slice(0,-1);
}

export function readTopology(shape){
  const sourceEdges=shape.edges,sourceFaces=shape.faces;
  try{
    const edges=sourceEdges.map(edge=>({points:endpoints(edge),curve:edge.geomType,faces:[]}))
      .sort((a,b)=>cmp(a.points[0],b.points[0])||cmp(a.points[1],b.points[1]));
    edges.forEach((edge,i)=>{edge.id='E'+String(i+1).padStart(2,'0')});
    const lookup=new Map(edges.map(edge=>[edge.points.map(key).join('/'),edge]));
    if(lookup.size!==edges.length||edges.some(e=>e.curve!=='LINE'||distance(...e.points)<=eps))
      throw Error('4-3 provenance expects distinct straight, positive-length STEP edges');
    const faces=sourceFaces.map(face=>{
      if(face.geomType!=='PLANE')throw Error('4-3 provenance expects planar faces');
      // Replicad's outerWire() consumes its Face wrapper.
      const wire=face.clone().outerWire(), members=wire.edges;
      try{
        const ring=ringFrom(members);
        const normal=toArray(face.normalAt());
        const ids=members.map(edge=>lookup.get(endpoints(edge).map(key).join('/'))?.id);
        if(ids.some(id=>!id))throw Error('Face wire references an untracked STEP edge');
        return {ring,normal,edges:ids.sort()};
      }finally{
        members.forEach(edge=>edge.delete());wire.delete();
      }
    }).sort((a,b)=>a.edges.join(',').localeCompare(b.edges.join(',')));
    const byId=new Map(edges.map(edge=>[edge.id,edge]));
    faces.forEach((face,i)=>{
      face.id='F'+String(i+1).padStart(2,'0');
      for(const edge of face.edges)byId.get(edge).faces.push(face.id);
    });
    return {edges,faces};
  }finally{
    sourceFaces.forEach(face=>face.delete());
    sourceEdges.forEach(edge=>edge.delete());
  }
}

export function overlap(a,b,tolerance,angular=.09){
  const l=length(a),m=length(b);
  if(l<eps||m<eps)return null;
  const axis=sub(a.to,a.from).map(v=>v/l);
  const direction=sub(b.to,b.from).map(v=>v/m);
  if(Math.abs(det(axis,direction))>angular)return null;
  const p=sub(b.from,a.from),q=sub(b.to,a.from);
  if(Math.max(Math.abs(det(axis,p)),Math.abs(det(axis,q)))>tolerance)return null;
  const ends=[dot(p,axis),dot(q,axis)].sort((x,y)=>x-y);
  const start=Math.max(0,ends[0]),end=Math.min(l,ends[1]);
  if(end-start<=eps)return null;
  return {start,end,midpoint:nudge(a.from,axis,(start+end)/2)};
}

export function traceProjection(projection,topology){
  const axes=cameras[projection.view];
  const flatten=p=>axes.map(axis=>dot(p,axis));
  const facePlanes=topology.faces.map(face=>{
    const ring=face.ring.map(flatten);
    const normal=flatten(face.normal);
    return {id:face.id,ring:ring.map(p=>p.slice(0,2)),
      depth:(p)=>ring[0][2]-(normal[0]*(p[0]-ring[0][0])+normal[1]*(p[1]-ring[0][1]))/normal[2],
      edgeOn:Math.abs(normal[2])<eps};
  }).filter(face=>!face.edgeOn);
  const edges=topology.edges.map(edge=>{
    const [a,b]=edge.points.map(flatten);
    return {...edge,from:a.slice(0,2),to:b.slice(0,2),a,b};
  });
  const ink=p=>facePlanes.some(face=>regionContains(p,face.ring));
  const view=projection.view;
  const lines=projection.lines.map((line,i)=>{
    const contributors=edges.flatMap(edge=>{
      const span=overlap(line,edge,eps,eps);
      if(!span)return [];
      const v=sub(edge.to,edge.from);
      const t=dot(sub(span.midpoint,edge.from),v)/dot(v,v);
      const depth=edge.a[2]+t*(edge.b[2]-edge.a[2]);
      const blockers=facePlanes.filter(face=>regionContains(span.midpoint,face.ring)&&face.depth(span.midpoint)>depth+eps);
      return [{edgeId:edge.id,faces:edge.faces,blockedBy:blockers.map(face=>face.id),
        start:span.start,end:span.end,depth,visibility:blockers.length?'hidden':'visible'}];
    });
    const active=contributors.filter(c=>c.visibility===(line.kind==='hidden'?'hidden':'visible'));
    const mid=line.from.map((a,i)=>(a+line.to[i])/2);
    const [x,y]=sub(line.to,line.from).map(v=>v/length(line));
    const silhouette=ink(nudge(mid,[-y,x],1e-5))!==ink(nudge(mid,[-y,x],-1e-5));
    const multi=contributors.some((a,i)=>contributors.slice(i+1).some(b=>Math.min(a.end,b.end)-Math.max(a.start,b.start)>eps));
    const duplicate=active.some((a,i)=>active.slice(i+1).some(b=>Math.min(a.end,b.end)-Math.max(a.start,b.start)>eps));
    const kind=line.kind==='hidden'?'hidden':silhouette?'outline':'edge';
    return {...line,id:view+'-M'+String(i+1).padStart(2,'0'),kind,contributors,
      edgeIds:active.map(c=>c.edgeId),coincident:multi,duplicates:duplicate};
  });
  if(lines.some(line=>!line.edgeIds.length))throw Error('A projected 4-3 segment has no traced source with the same visibility');
  return {...projection,lines};
}
