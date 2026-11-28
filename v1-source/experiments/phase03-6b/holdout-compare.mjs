import { compareEvidence } from '../phase03-1/evidence.mjs';
import { project } from '../phase03-3d-prototype/projection.mjs';
import { auditSolid, cross, sub, unit } from '../phase03-3d-prototype/solid.mjs';
import { normalizeProjection } from '../phase03-5a/projection-lines.mjs';
import { normalize } from '../phase03-6/reference-specs.mjs';

const specifications = {
  front: {
    box:[126,332,554,741],
    ring:[[126,741],[554,741],[554,332],[442,332],[442,495],[235,495],[235,332],[126,332]],
    visible:[[[340,495],[340,741]]]
  },
  top: {
    box:[126,830,554,1258],
    ring:[[126,1044],[340,830],[554,1044],[340,1258]],
    visible:[[[235,935],[235,1153]],[[442,932],[442,1156]]]
  }
};

// Adapt the frozen display mesh to the existing planar projector. This does
// not change the candidate or upgrade a display mesh to an accepted STEP.
export function meshDrawings(mesh){
  const vertices=[], faces=[], edges=new Map(), ids=new Map();
  function vertex(index){
    const [x,height,depth] = mesh.vertices.slice(3*index,3*index+3);
    const point = [x,-depth,height];
    const key = point.map(value=>Math.round(value*1e8)).join(',');
    if(!ids.has(key)){ids.set(key,vertices.length);vertices.push(point)}
    return ids.get(key);
  }
  for(let i=0;i<mesh.indices.length;i+=3){
    const ring = mesh.indices.slice(i,i+3).map(vertex);
    const [a,b,c]=ring.map(index=>vertices[index]);
    faces.push({ring,surface:{type:'plane',normal:unit(cross(sub(b,a),sub(c,a)))}});
    ring.forEach((from,j)=>{
      const to=ring[(j+1)%3], ends=[Math.min(from,to),Math.max(from,to)], key=ends.join(',');
      if(!edges.has(key))edges.set(key,{ends,uses:[]});
      edges.get(key).uses.push({face:i/3,forward:from===ends[0]});
    });
  }
  const boundary={vertices,faces,edges:[...edges.values()],unit:'normalized'};
  const audit=auditSolid(boundary);
  if(!audit.valid)throw Error(audit.issues.join(', '));
  const views=Object.fromEntries(['front','top','left'].map(view=>{
    const output=project(boundary,view);
    return [view,{...output,lines:normalizeProjection(output.lines).strokes}];
  }));
  return {views,audit};
}

const visible = line => line.kind==='edge'||line.kind==='outline';
export function scoreTextbook(views,tolerance){
  return Object.entries(specifications).map(([name,{box,ring,visible:edges}])=>{
    const drawing=views[name];
    const [x0,y0,x1,y1]=box;
    const scale=x1-x0;
    const ref=normalize({name,ring,visible:edges,hidden:[],center:[],
      frame:{pixel:box,normalized:[0,0,1,(y1-y0)/scale]}});
    const points=drawing.lines.filter(visible).flatMap(line=>[line.from,line.to]);
    const xmin=Math.min(...points.map(p=>p[0])),ymin=Math.min(...points.map(p=>p[1]));
    const width=Math.max(...points.map(p=>p[0]))-xmin;
    if(!(width>0))throw Error('Projection has no measurable width');
    const align=([x,y])=>[(x-xmin)/width,(y-ymin)/width];
    const aligned={...drawing,lines:drawing.lines.map(line=>({...line,from:align(line.from),to:align(line.to)}))};
    return {ref,projection:aligned,alignment:{origin:[xmin,ymin],width},comparison:compareEvidence(ref,aligned,tolerance)};
  });
}
