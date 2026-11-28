import {loadKernel,lab} from '../phase03-1/io.mjs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

export async function loadGeometry(){
  const {kernel}=await loadKernel();
  const r=await import(pathToFileURL(resolve(lab,'replicad-lab/node_modules/replicad/dist/replicad.js')));
  return {kernel,r};
}

export function sectionSupport(width,depth,height,cut,floor){
  const peak=height*2*(1-cut/width);
  if(![width,depth,height,cut,floor,peak].every(Number.isFinite)||width<=0||depth<=0||height<=0||
    cut<=width/2||cut>=width||floor<=0||floor>=peak)
    throw Error('Cut has no supported, positive-area interior on both planes');
  const fraction=1-floor/height;
  const floorArea=width*depth*fraction**2/2-(width*(1-floor/height/2)-cut)**2*depth/width;
  const cutArea=(peak-floor)**2*depth/(2*height);
  if(floorArea<=0||cutArea<=0)throw Error('A cutting face has zero or negative area');
  return {peak,floorArea,cutArea,endpoint:{
    height:peak,area:0,kind:'supported terminal point',
    evidence:'two nonzero side faces converge at the point; no cap is built'
  }};
}

export function cutPyramid({width,depth,zApex,cut,zFloor},r){
  const sections=sectionSupport(width,depth,zApex,cut,zFloor);
  const apex=[width/2,0,zApex];
  const ring=[[0,0,0],[width/2,-depth/2,0],[width,0,0],[width/2,depth/2,0]];
  const faces=[];
  let pyramid,tool;
  try{
    faces.push(r.makePolygon(ring.slice().reverse()));
    for(const [i,p] of ring.entries())faces.push(r.makePolygon([p,ring[(i+1)%ring.length],apex]));
    pyramid=r.makeSolid(faces);
    const margin=Math.max(width,depth,zApex);
    tool=r.makeBox([-margin,-depth/2-margin,zFloor],[cut,depth/2+margin,zApex+margin]);
    const solid=pyramid.cut(tool);
    return {solid,sections,operations:[{type:'sew-faces',ring,apex},
      {type:'boolean-difference',planes:[{axis:'z',at:zFloor},{axis:'x',at:cut}]}]};
  }finally{
    tool?.delete();
    pyramid?.delete();
    faces.forEach(f=>f.delete());
  }
}
