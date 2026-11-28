// Analytic vertices, line edges and oriented planar polygon faces.
export const EPS=1e-8;
export const add=(a,b)=>a.map((x,i)=>x+b[i]);
export const sub=(a,b)=>a.map((x,i)=>x-b[i]);
export const mul=(a,s)=>a.map(x=>x*s);
export const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const unit=a=>mul(a,1/Math.hypot(...a));
export const cross2=(a,b)=>a[0]*b[1]-a[1]*b[0];
const units=['mm','normalized'];

function polygonNormal(points){
  const origin=points[0];
  return points.slice(1,-1).reduce((n,p,i)=>add(n,cross(sub(p,origin),sub(points[i+2],origin))),[0,0,0]);
}

export function lineCuts(a,b,c,d){
  const u=sub(b,a),v=sub(d,c),g=sub(c,a),det=cross2(u,v);
  const span=Math.hypot(...u), other=Math.hypot(...v);
  if(span<=EPS||other<=EPS)return [];
  if(Math.abs(det)>EPS*span*other){
    const t=cross2(g,v)/det,s=cross2(g,u)/det;
    return t>=-EPS&&t<=1+EPS&&s>=-EPS&&s<=1+EPS?[Math.max(0,Math.min(1,t))]:[];
  }
  if(Math.abs(cross2(g,u))/span>EPS)return [];
  const ends=[c,d].map(p=>dot(sub(p,a),u)/dot(u,u)).sort((x,y)=>x-y);
  const low=Math.max(0,ends[0]),high=Math.min(1,ends[1]);
  return low<=high?[low,high]:[];
}

export function regionContains(point,polygon){
  let inside=false;
  for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length];
    const edge=sub(b,a),relative=sub(point,a);
    if(Math.abs(cross2(edge,relative))<=EPS*Math.hypot(...edge)&&
      dot(relative,edge)>=-EPS&&dot(sub(point,b),edge)<=EPS)return true;
    if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<a[0]+(point[1]-a[1])*(b[0]-a[0])/(b[1]-a[1]))
      inside=!inside;
  }
  return inside;
}

function profileRing(points){
  if(!Array.isArray(points)||points.length<3||points.length>48||
    points.some(p=>p.length!==2||!p.every(Number.isFinite)))throw Error('Invalid profile');
  if(new Set(points.map(p=>p.join(','))).size!==points.length)throw Error('Repeated profile vertex');
  const edge=(i)=>[points[i],points[(i+1)%points.length]];
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
    const shared=j===i+1||i===0&&j===points.length-1;
    const hits=lineCuts(...edge(i),...edge(j));
    if(hits.length&&!shared||shared&&hits.length===2&&hits[1]-hits[0]>EPS)throw Error('Self-intersecting profile');
  }
  const area=points.reduce((sum,p,i)=>sum+cross2(sub(p,points[0]),sub(points[(i+1)%points.length],points[0])),0);
  if(Math.abs(area)<EPS)throw Error('Degenerate profile');
  return area>0?points:points.slice().reverse();
}

function boundary(polygons,unitName,construction,features){
  if(!units.includes(unitName))throw Error('Unknown units');
  const vertices=[],index=new Map(),edges=new Map();
  const faces=polygons.map(polygon=>{
    const ring=polygon.map(p=>{
      const key=p.join(',');
      if(!index.has(key)){index.set(key,vertices.length);vertices.push(p.slice())}
      return index.get(key);
    });
    const normal=unit(polygonNormal(polygon));
    return {ring,surface:{type:'plane',normal,origin:polygon[0].slice()}};
  });
  for(const [face,{ring}] of faces.entries())ring.forEach((a,i)=>{
    const b=ring[(i+1)%ring.length], ends=[Math.min(a,b),Math.max(a,b)],key=ends.join(',');
    if(!edges.has(key))edges.set(key,{ends,curve:{type:'line'},uses:[]});
    edges.get(key).uses.push({face,forward:a===ends[0]});
  });
  const solid={type:'polyhedral-brep',unit:unitName,vertices,faces,edges:[...edges.values()],construction,features};
  const result=auditSolid(solid);
  if(!result.valid)throw Error('Invalid solid: '+result.issues.join(', '));
  return solid;
}

export const extent=solid=>[0,1,2].map(i=>[Math.min(...solid.vertices.map(p=>p[i])),Math.max(...solid.vertices.map(p=>p[i]))]);

export function auditSolid(solid){
  const {vertices,faces,edges}=solid,issues=[],origin=vertices[0]??[0,0,0];
  const edgeUses=new Map(),neighbors=faces.map(()=>new Set());
  const incident=vertices.map(()=>new Set()),links=vertices.map(()=>[]);
  let volume=0;
  if(!faces.length||vertices.some(p=>p.length!==3||!p.every(Number.isFinite)))issues.push('empty-or-invalid-vertices');
  for(const [f,{ring,surface}] of faces.entries()){
    if(ring.length<3||new Set(ring).size!==ring.length||ring.some(id=>!vertices[id])){
      issues.push('invalid-face-ring');continue;
    }
    const points=ring.map(id=>vertices[id]),normal=polygonNormal(points);
    if(!surface?.normal?.every(Number.isFinite)||Math.hypot(...normal)<=EPS||
      dot(unit(normal),surface.normal)<1-EPS||
      points.some(p=>Math.abs(dot(sub(p,points[0]),unit(normal)))>EPS))issues.push('invalid-plane');
    for(let i=1;i<points.length-1;i++)volume+=dot(sub(points[0],origin),cross(sub(points[i],origin),sub(points[i+1],origin)))/6;
    ring.forEach((a,i)=>{
      incident[a].add(f);
      const b=ring[(i+1)%ring.length],key=[Math.min(a,b),Math.max(a,b)].join(',');
      if(!edgeUses.has(key))edgeUses.set(key,[]);
      edgeUses.get(key).push({face:f,forward:a<b});
    });
  }
  for(const [key,uses] of edgeUses){
    if(uses.length!==2||uses[0].forward===uses[1].forward){issues.push('open-or-nonmanifold-edge');continue}
    const [a,b]=uses.map(u=>u.face);
    neighbors[a].add(b);neighbors[b].add(a);
    key.split(',').map(Number).forEach(v=>links[v].push([a,b]));
  }
  if(edges.length!==edgeUses.size||new Set(edges.map(e=>e.ends.join(','))).size!==edges.length||
      edges.some(e=>JSON.stringify(e.uses)!==JSON.stringify(edgeUses.get(e.ends.join(',')))))issues.push('edge-index-mismatch');
  const linked=(ids,near)=>{
    const first=[...ids][0];
    if(first===undefined)return false;
    const seen=new Set([first]),stack=[first];
    while(stack.length)for(const id of near(stack.pop()))if(!seen.has(id)){seen.add(id);stack.push(id)}
    return seen.size===ids.size;
  };
  if(!linked(new Set(faces.map((_,i)=>i)),f=>neighbors[f]))issues.push('disconnected-shell');
  if(incident.some((ids,v)=>!linked(ids,f=>links[v].flatMap(([a,b])=>a===f?[b]:b===f?[a]:[]))))
    issues.push('nonmanifold-vertex');
  if(!Number.isFinite(volume)||volume<=EPS)issues.push('nonpositive-volume');
  return {valid:!issues.length,issues:[...new Set(issues)],volume,extent:vertices.length?extent(solid):[]};
}

export function extrude(points,{axis='y',min=0,max,unit='normalized',features=[]}={}){
  if(!['x','y','z'].includes(axis)||![min,max].every(Number.isFinite)||max-min<=EPS)throw Error('Invalid extrusion');
  const map=([a,b],t)=>axis==='x'?[t,a,b]:axis==='y'?[a,t,b]:[a,b,t];
  const ring=profileRing(points),lower=ring.map(p=>map(p,min)),upper=ring.map(p=>map(p,max));
  const faces=[lower.slice().reverse(),upper,...lower.map((p,i)=>{
    const j=(i+1)%ring.length;
    return [p,lower[j],upper[j],upper[i]];
  })];
  if(axis==='y')faces.forEach(face=>face.reverse());
  return boundary(faces,unit,{type:'extrusion',axis,min,max,profile:ring.map(p=>p.slice())},features);
}

// A regularized difference of axis-aligned boxes. Cells are exact intervals
// defined by the cut planes; the cells themselves are not the public B-rep.
export function cutBoxes(outer,cuts=[],{unit='normalized',features=[]}={}){
  const valid=b=>Array.isArray(b)&&b.length===3&&b.every(a=>a.length===2&&a.every(Number.isFinite)&&a[1]-a[0]>EPS);
  if(!valid(outer)||cuts.length>8||cuts.some(b=>!valid(b)))throw Error('Invalid box bounds');
  const axes=outer.map(([lo,hi],axis)=>[...new Set([lo,hi,...cuts.flatMap(c=>c[axis]).filter(x=>lo<x&&x<hi)])].sort((a,b)=>a-b));
  const sizes=axes.map(a=>a.length-1),occupied=new Set(),polygons=[];
  const key=q=>q.join(',');
  for(let x=0;x<sizes[0];x++)for(let y=0;y<sizes[1];y++)for(let z=0;z<sizes[2];z++){
    const q=[x,y,z],p=q.map((v,i)=>(axes[i][v]+axes[i][v+1])/2);
    if(!cuts.some(box=>box.every(([a,b],i)=>a<p[i]&&p[i]<b)))occupied.add(key(q));
  }
  for(const id of occupied){
    const q=id.split(',').map(Number);
    for(let axis=0;axis<3;axis++)for(const step of [-1,1]){
      const next=q.slice();next[axis]+=step;
      if(occupied.has(key(next)))continue;
      const b=(axis+1)%3,c=(axis+2)%3;
      const face=[[0,0],[1,0],[1,1],[0,1]].map(([s,t])=>{
        const at=q.slice();at[axis]+=Number(step===1);at[b]+=s;at[c]+=t;
        return at.map((value,i)=>axes[i][value]);
      });
      polygons.push(step===1?face:face.reverse());
    }
  }
  return boundary(polygons,unit,{type:'box-difference',outer,cuts},features);
}
