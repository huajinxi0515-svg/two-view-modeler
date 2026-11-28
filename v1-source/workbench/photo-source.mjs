import {sourceFrame} from './selection-state.mjs';

export async function decodePhoto(file){
  const bitmap=createImageBitmap(file,{imageOrientation:'from-image'});
  try{
    const [image,digest]=await Promise.all([bitmap,file.arrayBuffer().then(bytes=>crypto.subtle.digest('SHA-256',bytes))]);
    const signature=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    return {image,signature,name:file.name,file,mapping:sourceFrame(image.width,image.height)};
  }catch(error){void bitmap.then(image=>image.close(),()=>{});throw error;}
}

export function canvasCrop(image,box,max=Infinity,sharedScale){
  const [x,y,right,bottom]=box,w=right-x,h=bottom-y;
  const scale=sharedScale??Math.min(1,max/Math.max(w,h));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(w*scale));
  canvas.height=Math.max(1,Math.round(h*scale));
  const context=canvas.getContext('2d',{willReadFrequently:true});
  context.fillStyle='#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(image,x,y,w,h,0,0,canvas.width,canvas.height);
  return {canvas,context,scale};
}
