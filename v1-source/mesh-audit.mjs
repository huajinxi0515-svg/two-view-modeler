const key=point=>point.map(value=>Math.round(value*1e7)).join(',');

// This detects open edges, inconsistent winding and coincident triangles in
// the triangulation. Intersections between separate faces need a separate test.
export function auditMesh({vertices,indices}) {
  const points=Array.from({length:vertices.length/3},(_,i)=>vertices.slice(i*3,i*3+3));
  const keys=points.map(key);
  const edges=new Map(),faces=new Set();
  let invalidFaces=0,duplicateFaces=0,signedVolume=0;
  for(let i=0;i<indices.length;i+=3){
    const triangle=indices.slice(i,i+3);
    const [a,b,c]=triangle.map(index=>points[index]??[]);
    const corners=triangle.map(index=>keys[index]);
    const u=b.map((value,axis)=>value-a[axis]),v=c.map((value,axis)=>value-a[axis]);
    const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    if(corners.length!==3||corners.some(value=>value===undefined)||
        ![...a,...b,...c].every(Number.isFinite)||new Set(corners).size<3||
        Math.hypot(...normal)<1e-12){
      invalidFaces++;
      continue;
    }
    signedVolume+=(a[0]*normal[0]+a[1]*normal[1]+a[2]*normal[2])/6;
    const face=corners.slice().sort().join('|');
    if(faces.has(face))duplicateFaces++;
    faces.add(face);
    for(let k=0;k<3;k++){
      const from=corners[k],to=corners[(k+1)%3];
      const forward=from<to;
      const edge=forward?from+'|'+to:to+'|'+from;
      const count=edges.get(edge)??{uses:0,balance:0};
      count.uses++;
      count.balance+=forward?1:-1;
      edges.set(edge,count);
    }
  }
  let boundaryEdges=0,nonManifoldEdges=0,windingConflicts=0;
  for(const {uses,balance} of edges.values()){
    if(uses===1)boundaryEdges++;
    if(uses>2)nonManifoldEdges++;
    if(uses===2&&balance!==0)windingConflicts++;
  }
  return {invalidFaces,duplicateFaces,boundaryEdges,nonManifoldEdges,windingConflicts,signedVolume,
    closedOrientedTriangles:edges.size>0&&!invalidFaces&&!duplicateFaces&&!boundaryEdges&&!nonManifoldEdges&&!windingConflicts&&signedVolume>0};
}

// Adjacent slabs can subdivide a shared vertical edge differently. Split
// each incident triangle at the same edge vertices before exporting the mesh.
export function conformSlabEdges(vertices,indices){
  const planes=new Map();
  const point=index=>vertices.slice(index*3,index*3+3);
  for(let i=0;i<vertices.length/3;i++){
    const p=point(i);
    const points=planes.get(p[0])??new Map();
    points.set(p.slice(1).map(value=>Math.round(value*1e8)).join(','),p);
    planes.set(p[0],points);
  }
  const out=[],faces=[];
  function add(a,b,c){
    const u=b.map((value,axis)=>value-a[axis]),v=c.map((value,axis)=>value-a[axis]);
    const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    if(Math.hypot(...cross)<1e-12)return;
    const i=out.length/3;
    out.push(...a,...b,...c);faces.push(i,i+1,i+2);
  }
  for(let i=0;i<indices.length;i+=3){
    const triangle=indices.slice(i,i+3).map(point);
    const outline=[];
    for(let j=0;j<3;j++){
      const a=triangle[j],b=triangle[(j+1)%3];
      outline.push(a);
      if(a[0]!==b[0])continue;
      const dy=b[1]-a[1],dz=b[2]-a[2],lengthSquared=dy*dy+dz*dz;
      if(lengthSquared<1e-16)continue;
      const cuts=[];
      for(const p of planes.get(a[0]).values()){
        const t=((p[1]-a[1])*dy+(p[2]-a[2])*dz)/lengthSquared;
        if(t>1e-7&&t<1-1e-7&&Math.hypot(p[1]-a[1]-t*dy,p[2]-a[2]-t*dz)<1e-8)
          cuts.push({t,p});
      }
      cuts.sort((left,right)=>left.t-right.t);
      outline.push(...cuts.map(cut=>cut.p));
    }
    if(outline.length===3){add(...triangle);continue}
    const center=triangle[0].map((_,axis)=>triangle.reduce((sum,p)=>sum+p[axis],0)/3);
    outline.forEach((p,j)=>add(center,p,outline[(j+1)%outline.length]));
  }
  return {vertices:out,indices:faces};
}

