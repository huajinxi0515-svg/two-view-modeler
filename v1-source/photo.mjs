export function darkPixels({width,height,data},threshold=145){
  const points=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    if(data[i+3]>100&&data[i]*.299+data[i+1]*.587+data[i+2]*.114<threshold)points.push([x,y]);
  }
  return points;
}
export function splitViews(image){
  const {width,height,data}=image;
  const colored=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const p=(y*width+x)*4;
    if(data[p+3]>100&&data[p+2]-data[p]>18&&data[p+2]-data[p+1]>3&&data[p+1]-data[p]>7)colored.push([x,y]);
  }
  const useColor=colored.length>width*height*.007;
  const points=useColor?colored:darkPixels(image);
  const histogram=[new Uint32Array(width),new Uint32Array(height)];
  points.forEach(p=>p.forEach((x,i)=>histogram[i][x]++));
  let best=null;
  histogram.forEach((bins,axis)=>{
    let before=0;
    const half=Math.max(2,Math.round(bins.length*.025));
    for(let i=0;i<bins.length;i++){
      before+=bins[i];
      const t=i/bins.length, balance=Math.min(before,points.length-before)/Math.max(1,points.length);
      if(t<.25||t>.75||balance<.16)continue;
      const ink=bins.slice(i-half,i+half+1).reduce((a,b)=>a+b,0);
      const score=balance*2-Math.abs(t-.5)*.8-ink/Math.max(1,points.length)*28;
      const limit=useColor?.006:.012;
      if(ink<points.length*limit&&(!best||score>best.score))best={axis,t,score};
    }
  });
  const {axis,t}=best??{axis:1,t:.5};
  const a={x:.01,y:.01,w:.98,h:.98},b={...a};
  if(axis===0){a.w=t-.01;b.x=t;b.w=.99-t}
  else {a.h=t-.01;b.y=t;b.h=.99-t}
  return {crops:[a,b],axis,automatic:Boolean(best)};
}
export function estimateTilt(image){
  const {width,height}=image;
  const points=darkPixels(image);
  if(points.length<50||points.length>width*height*.3)return 0;
  const score=degrees=>{
    const rad=degrees*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
    const bins=new Uint32Array(height+width*2);
    for(const [x,y] of points)bins[Math.round(s*x+c*y)+width]++;
    return bins.reduce((sum,value)=>sum+value*value,0);
  };
  const zero=score(0);
  let best=zero,angle=0;
  for(let degrees=-12;degrees<=12;degrees++){
    const next=score(degrees);
    if(next>best){best=next;angle=degrees}
  }
  return best>zero*1.12?angle:0;
}
export function estimateKeystone(image){
  const {width,height}=image,rows=Array.from({length:height},()=>[]);
  darkPixels(image).forEach(([x,y])=>rows[y].push(x));
  const spans=rows.map((row,y)=>[y,row.at(-1)-row[0],(row.at(-1)+row[0])/2])
    .filter(([,span])=>span>width*.45);
  if(spans.length<height*.38)return 0;
  const start=spans[0][0],end=spans.at(-1)[0];
  if(end-start<height*.38)return 0;
  const band=Math.max(4,Math.floor(spans.length*.18));
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const a=median(spans.slice(band,band*2).map(([,span])=>span));
  const b=median(spans.slice(-band*2,-band).map(([,span])=>span));
  const average=(a+b)/2;
  if(spans.some(([,span])=>Math.abs(span-average)>average*.2))return 0;
  const slope=(b-a)*height/(Math.max(1,end-start)*.55);
  const correction=Math.round(-50*slope/average);
  return Math.abs(correction)<3||Math.abs(correction)>20?0:correction;
}
export function photoQuality(image){
  const {width,height,data}=image;
  let dark=0,middle=0;
  for(let p=0;p<data.length;p+=4){
    const value=(data[p]+data[p+1]+data[p+2])/3;
    if(value<105)dark++;
    else if(value<195)middle++;
  }
  const pixels=width*height;
  if(dark/pixels>.32)return '画面较暗，请避开阴影。';
  if(dark/pixels<.004)return '线条偏淡或画面太空，请靠近图纸拍摄。';
  if(middle>dark*2.5&&middle/pixels>.09)return '线条边缘过渡较宽，请检查对焦和光线。';
  return '';
}
