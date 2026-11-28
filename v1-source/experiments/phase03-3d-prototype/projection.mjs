import {EPS,add,sub,mul,dot,cross,unit,cross2,lineCuts,regionContains} from './solid.mjs';

const eye=unit([1,-1,1]),right=unit([1,1,0]);
// u, v and the direction toward the observer. v points up in every output.
export const cameras={
  front:[[1,0,0],[0,0,1],[0,-1,0]],
  top:[[1,0,0],[0,1,0],[0,0,1]],
  left:[[0,-1,0],[0,0,1],[-1,0,0]],
  right:[[0,1,0],[0,0,1],[1,0,0]],
  iso:[right,cross(eye,right),eye]
};
const lerp=(a,b,t)=>add(a,mul(sub(b,a),t));
const key=p=>p.map(x=>Math.round(x/EPS)).join(',');
const ringEdges=ring=>ring.map((a,i)=>[a,ring[(i+1)%ring.length]]);
const unique=values=>values.sort((a,b)=>a-b).filter((x,i,a)=>!i||x-a[i-1]>EPS);
const kindRank={hidden:0,edge:1,outline:2};
export const isShapeLine=line=>Object.hasOwn(kindRank,line.kind);

export function loops(lines){
  const graph=new Map(),points=new Map(),visited=new Set(),rings=[];
  for(const {from,to} of lines){
    const a=key(from),b=key(to);
    if(a===b)continue;
    points.set(a,from);points.set(b,to);
    if(!graph.has(a))graph.set(a,new Set());
    if(!graph.has(b))graph.set(b,new Set());
    graph.get(a).add(b);graph.get(b).add(a);
  }
  for(const start of graph.keys()){
    if(visited.has(start))continue;
    const component=new Set(),stack=[start];
    while(stack.length){
      const node=stack.pop();
      if(component.has(node))continue;
      component.add(node);visited.add(node);stack.push(...graph.get(node));
    }
    if([...component].some(p=>graph.get(p).size!==2))continue;
    const ring=[];
    let current=start,previous=null;
    do{
      ring.push(points.get(current));
      const next=[...graph.get(current)].find(p=>p!==previous);
      previous=current;current=next;
    }while(current!==start&&ring.length<=component.size);
    if(current===start&&ring.length===component.size&&ring.length>=3)rings.push(ring);
  }
  return rings;
}

export function project(solid,view,{centerlines=[]}={}){
  const camera=cameras[view];
  if(!camera)throw Error('Unknown view');
  const projected=solid.vertices.map(p=>camera.map(axis=>dot(p,axis)));
  const image=projected.map(p=>p.slice(0,2));
  const depth=projected.map(p=>p[2]);
  const faceInfo=solid.faces.flatMap(({ring,surface})=>{
    const n=camera.map(axis=>dot(surface.normal,axis));
    if(Math.abs(n[2])<=EPS)return [];
    const anchor=image[ring[0]],z=depth[ring[0]];
    const polygon=ring.map(i=>image[i]);
    return [{polygon,edges:ringEdges(polygon),at:p=>z-dot(n.slice(0,2),sub(p,anchor))/n[2]}];
  });
  // Coplanar cell subdivisions are internal seams, not geometric edges.
  const creases=solid.edges.flatMap(({ends:[a,b],uses})=>{
    const [n,m]=uses.map(u=>solid.faces[u.face].surface.normal);
    if(dot(n,m)>1-EPS||Math.hypot(...sub(image[a],image[b]))<=EPS)return [];
    return [{a:image[a],b:image[b],z0:depth[a],z1:depth[b]}];
  });
  const covered=p=>faceInfo.some(f=>regionContains(p,f.polygon));
  const lines=new Map();
  for(const {a,b,z0,z1} of creases){
    const stops=[0,1];
    for(const edge of creases)stops.push(...lineCuts(a,b,edge.a,edge.b));
    for(const face of faceInfo){
      for(const [c,d] of face.edges)stops.push(...lineCuts(a,b,c,d));
      const d0=face.at(a)-z0,d1=face.at(b)-z1;
      if(d0*d1<0)stops.push(d0/(d0-d1));
    }
    const cuts=unique(stops),delta=sub(b,a),normal=unit([-delta[1],delta[0]]);
    for(let i=1;i<cuts.length;i++){
      const low=cuts[i-1],high=cuts[i],t=(low+high)/2;
      const start=lerp(a,b,low),end=lerp(a,b,high),p=lerp(a,b,t);
      if(Math.hypot(...sub(end,start))<EPS)continue;
      const z=z0+(z1-z0)*t;
      const visible=!faceInfo.some(f=>regionContains(p,f.polygon)&&f.at(p)>z+EPS*10);
      const offset=Math.max(EPS*50,Math.hypot(...sub(end,start))*1e-6);
      const silhouette=covered(add(p,mul(normal,offset)))!==covered(add(p,mul(normal,-offset)));
      const kind=visible?(silhouette?'outline':'edge'):'hidden';
      const id=[key(start),key(end)].sort().join('|');
      if(!lines.has(id)||kindRank[kind]>kindRank[lines.get(id).kind])
        lines.set(id,{from:start,to:end,kind});
    }
  }
  const spans=[...lines.values()];
  const rings=loops(spans.filter(s=>s.kind==='outline'));
  // An enclosed opening remains a visible internal line on the drawing.
  // Keep the silhouette role separately even when it looks like a blind rim.
  const openings=new Set(rings.filter(ring=>rings.some(other=>other!==ring&&regionContains(ring[0],other)))
    .flatMap(ring=>ringEdges(ring).map(edge=>edge.map(key).sort().join('|'))));
  for(const [id,line] of lines)if(line.kind==='outline'&&openings.has(id)){
    line.kind='edge';line.role='opening-silhouette';
  }
  return {view,unit:solid.unit,hiddenComplete:true,lines:[...spans,
    ...centerlines.map(line=>({from:line.from.slice(),to:line.to.slice(),kind:'center'}))]};
}

export function bounds(drawing){
  const points=drawing.lines.filter(line=>line.kind==='outline').flatMap(line=>[line.from,line.to]);
  if(!points.length)throw Error('An outer outline is required');
  return [0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
}

function differs(a,b,tol){return Math.abs(a-b)>tol}
function spanReport(source,target,tolerance,{hiddenUnknown=false}={}){
  const missing=[],mismatched=[];
  for(const line of source.filter(isShapeLine)){
    const vector=sub(line.to,line.from),length=Math.hypot(...vector);
    if(length<=tolerance)continue;
    const u=mul(vector,1/length);
    const intervals=target.filter(isShapeLine).flatMap(other=>{
      if([other.from,other.to].some(p=>Math.abs(cross2(u,sub(p,line.from)))>tolerance))return [];
      const [p,q]=[other.from,other.to].map(p=>dot(u,sub(p,line.from))).sort((a,b)=>a-b);
      if(q<0||p>length)return [];
      return [{p:Math.max(0,p),q:Math.min(length,q),kind:other.kind}];
    });
    const cuts=unique([0,length,...intervals.flatMap(i=>[i.p,i.q])]);
    for(let i=1;i<cuts.length;i++){
      const a=cuts[i-1],b=cuts[i],mid=(a+b)/2;
      if(b-a<=tolerance)continue;
      const cover=intervals.filter(p=>mid>=p.p-tolerance&&mid<=p.q+tolerance);
      if(cover.some(other=>other.kind===line.kind))continue;
      if(line.kind==='hidden'&&hiddenUnknown&&!cover.length)continue;
      const span={from:add(line.from,mul(u,a)),to:add(line.from,mul(u,b)),kind:line.kind};
      if(cover.length)mismatched.push({...span,other:cover.map(x=>x.kind)});
      else missing.push(span);
    }
  }
  return {missing,mismatched};
}

export function compareProjection(expected,actual,tolerance=1e-6){
  if(expected.view!==actual.view||expected.unit!==actual.unit)throw Error('Projection coordinates or units differ');
  const hiddenComplete=expected.hiddenComplete!==false;
  const missing=spanReport(expected.lines,actual.lines,tolerance);
  const extra=spanReport(actual.lines,expected.lines,tolerance,{hiddenUnknown:!hiddenComplete});
  const a=bounds(expected),b=bounds(actual);
  const scaleMismatch=a.some(([lo,hi],i)=>differs(hi-lo,b[i][1]-b[i][0],tolerance));
  const outlineOffset=Math.max(...a.flatMap((range,i)=>range.map((x,j)=>Math.abs(x-b[i][j]))));
  const hiddenErrors=missing.mismatched.filter(s=>s.kind==='hidden'||s.other.includes('hidden'));
  const roleErrors=missing.mismatched.filter(s=>s.kind!=='hidden'&&!s.other.includes('hidden'));
  const contourDifferences=[...missing.missing,...extra.missing,...roleErrors].filter(s=>s.kind==='outline'||s.other?.includes('outline'));
  return {view:expected.view,passed:!scaleMismatch&&outlineOffset<=tolerance&&!missing.missing.length&&
    !extra.missing.length&&!missing.mismatched.length&&!extra.mismatched.length,
    missing:missing.missing,extra:extra.missing,hiddenErrors,roleErrors,outlineOffset,contourDifferences,scaleMismatch,
    conflicts:extra.mismatched,annotationCount:expected.lines.filter(l=>l.kind==='center'||l.kind==='tangent').length};
}
