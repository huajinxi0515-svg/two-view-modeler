import {originalPoint} from './preprocess.mjs';

export function rasterPoint(x,y,box,width,height){
  return [x,y].map((value,i)=>{
    const origin=i?box.top:box.left,extent=i?box.height:box.width;
    const size=i?height:width;
    return Math.max(0,Math.min(size-1,Math.floor((value-origin)*size/extent)));
  });
}

// Coordinates use decoded image pixels (after browser EXIF orientation).
export function sourcePoint(point, mapping, deskew) {
  const [x,y]=originalPoint(point,deskew);
  const {width,height,angle,perspective,centerX,centerY,drawWidth,drawHeight}=mapping;
  const cosine=Math.cos(angle),sine=Math.sin(angle);
  const dx=x-centerX,dy=y-centerY;
  const localX=dx*cosine+dy*sine;
  const localY=-dx*sine+dy*cosine;
  const v=localY/drawHeight+.5;
  const stretch=1+perspective*(2*v-1);
  return [width*(localX/(drawWidth*stretch)+.5),height*v];
}

export function analysisPoint([x,y], mapping, deskew) {
  const {width,height,angle,perspective,centerX,centerY,drawWidth,drawHeight}=mapping;
  const v=y/height;
  const localX=(x/width-.5)*drawWidth*(1+perspective*(2*v-1));
  const localY=(v-.5)*drawHeight;
  const cosine=Math.cos(angle),sine=Math.sin(angle);
  const px=centerX+localX*cosine-localY*sine;
  const py=centerY+localX*sine+localY*cosine;
  if(!deskew)return [px,py];
  const {sx,sy,cx,cy}=deskew;
  return [px-sx*(py-cy),py-sy*(px-cx)];
}
