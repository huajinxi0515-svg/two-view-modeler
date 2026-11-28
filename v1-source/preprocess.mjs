// Local illumination normalization. Never infer missing geometry here.
import {components} from './round.mjs';

// A detached straight stroke is not a second silhouette. Test its perpendicular
// thickness, not its axis-aligned box (which is large for a diagonal page edge).
export function removeDetachedStrokes(image){
  const {width:w,height:h,data}=image,ink=new Uint8Array(w*h);
  for(let k=0;k<ink.length;k++)ink[k]=Number(data[k*4]<128);
  const parts=components({w,h,ink});
  const linear=part=>{
    const n=part.queue.length;let x=0,y=0;
    for(const p of part.queue){x+=p%w;y+=Math.floor(p/w)}x/=n;y/=n;
    let xx=0,yy=0,xy=0;
    for(const p of part.queue){const a=p%w-x,b=Math.floor(p/w)-y;xx+=a*a;yy+=b*b;xy+=a*b}
    const small=(xx+yy-Math.hypot(xx-yy,2*xy))/(2*n);
    const large=(xx+yy+Math.hypot(xx-yy,2*xy))/(2*n);
    return large>100&&small<2.25&&small/large<.003;
  };
  const main=parts.find(p=>!linear(p)&&p.bounds[2]-p.bounds[0]>24&&p.bounds[3]-p.bounds[1]>15);
  if(!main)return {image,removed:0};
  const [l,t,r,b]=main.bounds,gap=Math.max(8,(r-l)*.08);
  const outside=parts.filter(p=>p!==main&&linear(p)&&
    (p.bounds[2]<l-gap||p.bounds[0]>r+gap||p.bounds[3]<t-gap||p.bounds[1]>b+gap));
  if(!outside.length)return {image,removed:0};
  const out=new Uint8ClampedArray(data);
  for(const p of outside)for(const k of p.queue)out.fill(255,k*4,k*4+4);
  return {image:{width:w,height:h,data:out},removed:outside.length};
}

export function preparePhoto(image,threshold=145){
  const {width:w,height:h,data}=image,n=w*h,gray=new Float32Array(n);
  const integral=new Float64Array((w+1)*(h+1));
  let blue=0,nonwhite=0;
  const isBlue=p=>data[p+2]-data[p]>7&&data[p+2]-data[p+1]>0&&data[p+1]-data[p]>1;
  for(let y=0;y<h;y++){
    let row=0;
    for(let x=0;x<w;x++){
      const k=y*w+x,p=k*4;
      gray[k]=data[p+3]<100?255:data[p]*.299+data[p+1]*.587+data[p+2]*.114;
      row+=gray[k];integral[(y+1)*(w+1)+x+1]=integral[y*(w+1)+x+1]+row;
      if(gray[k]<235)nonwhite++;
      if(isBlue(p)&&gray[k]<210)blue++;
    }
  }
  // Keep the exact path for clean diagrams; photographs use contrast, not paper brightness.
  const photographic=nonwhite/n>.18, useBlue=blue>Math.max(25,n*.0015)&&photographic;
  const ink=new Uint8Array(n),radius=Math.max(7,Math.round(Math.min(w,h)*.06));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=y*w+x,p=k*4;
    if(data[p+3]<100)continue;
    const x0=Math.max(0,x-radius),x1=Math.min(w,x+radius+1),y0=Math.max(0,y-radius),y1=Math.min(h,y+radius+1);
    const mean=(integral[y1*(w+1)+x1]-integral[y0*(w+1)+x1]-integral[y1*(w+1)+x0]+integral[y0*(w+1)+x0])/((x1-x0)*(y1-y0));
    const contrast=mean-gray[k],delta=Math.max(5,15-(threshold-145)*.11);
    const green=data[p+1]-data[p]>20&&data[p+1]-data[p+2]>12;
    ink[k]=Number(useBlue?!green&&(isBlue(p)&&contrast>3||contrast>delta):photographic?contrast>delta:gray[k]<threshold);
  }
  const parts=components({w,h,ink});
  if(!parts.length)return {image,notes:[],photographic:false};
  const main=parts[0], [l,t,r,b]=main.bounds;
  // Preserve disconnected hidden lines and holes inside the principal outline.
  // Remove isolated text only outside it. No closing of large breaks.
  if(photographic&&(r-l)*(b-t)>n*.12){
    const keep=new Uint8Array(n);
    for(const part of parts){
      const [a,c,d,e]=part.bounds;
      if(part===main||part.queue.length>main.queue.length*.3||a>=l-3&&d<=r+3&&c>=t-3&&e<=b+3)for(const k of part.queue)keep[k]=1;
    }
    ink.set(keep);
  }
  const out=new Uint8ClampedArray(n*4).fill(255);
  for(let k=0;k<n;k++)if(ink[k])out.fill(0,k*4,k*4+3);
  return {image:{width:w,height:h,data:out},binary:true,photographic,notes:photographic?[useBlue?'已分离蓝色图线并抑制纸张阴影':'已按局部对比度消除纸张底色和阴影']:[]};
}

// Affine deskew from two independent line families, bounded to avoid mistaking slopes for axes.
export function straighten(image){
  const {width:w,height:h,data}=image,points=[];
  for(let k=0;k<w*h;k++)if(data[k*4]<128)points.push([k%w,Math.floor(k/w)]);
  const score=(slope,axis)=>{
    const bins=new Uint32Array(w+h+100);
    for(const [x,y] of points){const pos=Math.round((axis?x:y)-slope*(axis?y:x))+50;bins[pos]++}
    return bins.reduce((sum,n)=>sum+n*n,0);
  };
  const slopes=[0,0];
  for(let axis=0;axis<2;axis++){
    const baseline=score(0,axis);let best=baseline;
    for(let step=-28;step<=28;step++){
      const slope=step*.005, next=score(slope,axis);
      if(next>best*1.002){best=next;slopes[axis]=slope}
    }
    if(best<baseline*1.035)slopes[axis]=0;
  }
  const [sy,sx]=slopes,det=1-sx*sy,cx=w/2,cy=h/2;
  const out=new Uint8ClampedArray(w*h*4).fill(255);
  // Inverse sampling: same dimensions; map retained for overlays on the original photograph.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const ox=Math.round(((x-cx)+sx*(y-cy))/det+cx),oy=Math.round(((y-cy)+sy*(x-cx))/det+cy);
    if(ox>=0&&ox<w&&oy>=0&&oy<h&&data[(oy*w+ox)*4]<128)out.fill(0,(y*w+x)*4,(y*w+x)*4+3);
  }
  return {image:{width:w,height:h,data:out},transform:{sx,sy,cx,cy,det}};
}

export function originalPoint([x,y],transform){
  if(!transform)return [x,y];
  const {sx,sy,cx,cy,det}=transform;
  return [((x-cx)+sx*(y-cy))/det+cx,((y-cy)+sy*(x-cx))/det+cy];
}
