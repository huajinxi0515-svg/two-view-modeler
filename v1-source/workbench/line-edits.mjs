import {manualPixels} from '../manual-lines.mjs';

export function mapLineEdits(edits,box,width,height,toSource=false){
  const scale=[(box[2]-box[0])/width,(box[3]-box[1])/height];
  const brushScale=Math.min(...scale);
  return edits.map(edit=>({...edit,
    radius:toSource?edit.radius*brushScale:edit.radius/brushScale,
    points:edit.points.map(point=>point.map((value,i)=>toSource?
      box[i]+(value+.5)*scale[i]:(value-box[i])/scale[i]-.5))
  }));
}

function marks(edit){
  if(edit.points.length===1)return [edit.points[0].map(Math.round)];
  return edit.points.slice(1).flatMap((to,i)=>manualPixels({
    from:edit.points[i].map(Math.round),to:to.map(Math.round),
    lineType:edit.kind==='add'&&edit.style==='hidden'?'dashed':'continuous'
  }));
}

export function applyLineEdits(image,edits,{preview=false}={}){
  if(!edits.length)return image;
  const {width,height}=image,data=new Uint8ClampedArray(image.data);
  for(const edit of edits){
    const radius=Math.max(.6,edit.radius), reach=Math.ceil(radius);
    const color=edit.kind==='erase'?[255,255,255,255]:
      preview?(edit.kind==='auto'?[0,152,144,255]:[126,38,155,255]):[0,54,105,255];
    for(const [x,y] of marks(edit)){
      for(let v=Math.max(0,y-reach);v<=Math.min(height-1,y+reach);v++){
        for(let u=Math.max(0,x-reach);u<=Math.min(width-1,x+reach);u++){
          if((u-x)**2+(v-y)**2<=radius**2)data.set(color,(v*width+u)*4);
        }
      }
    }
  }
  return {width,height,data};
}
