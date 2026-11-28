import {affine,compose,cropMapping,identity,inverse,mapPoint} from './sheet-coordinates.mjs';

const clamp=(value,low,high)=>Math.max(low,Math.min(high,value));
const stops=(a,b)=>[Math.min(a,b),Math.max(a,b)];
const bounds=(points)=>[0,1,0,1].map((axis,i)=>Math[i<2?'min':'max'](...points.map(p=>p[axis])));
const corners=([x,y,r,b])=>[[x,y],[r,y],[r,b],[x,b]];

export const sourceFrame=(width,height)=>({
  originalSize:[width,height],scanSize:[width,height],toOriginal:identity,toWorking:identity
});

export function pointerCrop(box,handle,start,point,size){
  const min=size.map(n=>Math.min(16,n));
  const delta=point.map((v,i)=>Math.round(v-start[i]));
  if(handle==='move'){
    const x=clamp(delta[0],-box[0],size[0]-box[2]),y=clamp(delta[1],-box[1],size[1]-box[3]);
    return box.map((v,i)=>v+(i%2?y:x));
  }
  if(handle==='new'){
    const [x,r]=stops(...[start[0],point[0]].map(v=>clamp(Math.round(v),0,size[0])));
    const [y,b]=stops(...[start[1],point[1]].map(v=>clamp(Math.round(v),0,size[1])));
    return [x,y,r,b];
  }
  const [x,y,r,b]=box;
  return [
    handle.includes('w')?clamp(x+delta[0],0,r-min[0]):x,
    handle.includes('n')?clamp(y+delta[1],0,b-min[1]):y,
    handle.includes('e')?clamp(r+delta[0],x+min[0],size[0]):r,
    handle.includes('s')?clamp(b+delta[1],y+min[1],size[1]):b
  ];
}

export function rotateSelection(state,direction,rotateImage){
  const {image,mapping,regions}=state;
  const previous=direction===1?affine(0,1,0,-1,0,image.height):affine(0,-1,image.width,1,0,0);
  const next=inverse(previous),toOriginal=compose(mapping.toOriginal,previous);
  const rotate=box=>bounds(corners(box).map(point=>mapPoint(next,point))).map(Math.round);
  return {...state,image:rotateImage(image,direction),turn:((state.turn??0)+direction+4)%4,
    mapping:{...mapping,toOriginal,toWorking:inverse(toOriginal)},
    regions:regions.map(region=>({...region,crop:rotate(region.crop),
      ...(region.recommended?{recommended:rotate(region.recommended)}:{}),
      ...(region.box?{box:rotate([region.box[0],region.box[1],region.box[2]+1,region.box[3]+1])
        .map((value,i)=>i<2?value:value-1)}:{})}))};
}

export function rasterMapping(box,mapping,width,height){
  const crop=cropMapping(box,mapping);
  const [w,h]=crop.cropSize;
  const toOriginal=compose(crop.cropToOriginal,affine(w/width,0,0,0,h/height,0));
  return {...crop,rasterSize:[width,height],rasterToOriginal:toOriginal,originalToRaster:inverse(toOriginal)};
}

export function transferEdits(edits,from,to){
  if(!edits?.length||from===to)return edits??[];
  const mapping=compose(to.toWorking,from.toOriginal);
  return edits.map(edit=>{
    const points=edit.points.map(point=>mapPoint(mapping,point));
    const edge=mapPoint(mapping,[edit.points[0][0]+edit.radius,edit.points[0][1]]);
    return {...edit,points,radius:Math.hypot(edge[0]-points[0][0],edge[1]-points[0][1])};
  });
}
