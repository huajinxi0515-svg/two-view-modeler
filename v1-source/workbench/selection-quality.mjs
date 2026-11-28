import {extractContour} from '../contour.mjs';
import {photoQuality,estimateTilt} from '../photo.mjs';
import {circle,components} from '../round.mjs';
import {joinAndClassify,vectorize} from '../experiments/phase03-8/vectorize.mjs';
import {inkMask} from './sheet-recognition.mjs';
import {cropBounds} from './sheet-regions.mjs';

const span=(box,i)=>box[i+2]-box[i]+1;
const within=(a,b)=>a[0]>=b[0]&&a[1]>=b[1]&&a[2]<=b[2]&&a[3]<=b[3];
const colors={continuous:'edge',dashed:'hidden','centerline-candidate':'center-candidate'};

export function inspectSelection(image,threshold,{trace=false,detailed=false}={}){
  const mask=inkMask(image,threshold);
  const {w,h,ink}=mask;
  const [main,...rest]=components(mask);
  const result={messages:[],boundary:[],circles:0,arcFragments:0,otherContours:0,closed:null,recommended:null,color:mask.color};
  if(!main){
    result.messages.push('当前选区未找到可用图线。请检查范围和对比度。');
    return result;
  }
  const {bounds}=main;
  const edgeCounts=[0,0,0,0];
  const right=w-1,bottom=h-1;
  for(const p of main.queue){
    const x=p%w,y=Math.floor(p/w);
    edgeCounts[0]+=Number(x<=1);edgeCounts[1]+=Number(y<=1);
    edgeCounts[2]+=Number(x>=right-1);edgeCounts[3]+=Number(y>=bottom-1);
  }
  result.boundary=['左','上','右','下'].filter((_,i)=>edgeCounts[i]>=3);
  if(result.boundary.length)result.messages.push(result.boundary.join('、')+'侧图线靠近选区边界。请扩大范围并核对原图。');
  const substantial=rest.filter(part=>part.queue.length>=Math.max(22,main.queue.length*.06));
  const independent=substantial.filter(part=>!within(part.bounds,bounds)&&
    Math.min(span(part.bounds,0),span(part.bounds,1))>=Math.min(w,h)*.06);
  result.otherContours=independent.length;
  if(independent.length)result.messages.push('有 '+independent.length+' 处分离轮廓或笔迹。请核对是否属于同一视图。');
  const inner=substantial.filter(part=>within(part.bounds,bounds));
  result.circles=inner.filter(part=>circle(part,w)).length;
  result.arcFragments=inner.filter(part=>Math.min(span(part.bounds,0),span(part.bounds,1))>=9).length-result.circles;
  if(result.circles||result.arcFragments)result.messages.push('内部有独立圆线或弧段、孔口待核。请保留原有线型。');
  const marks=rest.filter(({bounds:box})=>!within(box,bounds)&&Math.min(span(box,0),span(box,1))<Math.min(w,h)*.035);
  if(marks.length>=2)result.messages.push('周围可能有文字、尺寸线或其他细笔画。');
  if(detailed){
    const data=new Uint8ClampedArray(w*h*4).fill(255);
    for(let i=0;i<ink.length;i++)if(ink[i])data.fill(0,i*4,i*4+3);
    const binary={width:w,height:h,data};
    try{extractContour(binary);result.closed=true;}
    catch(error){result.closed=false;result.contourReason=error.message;}
    if(result.closed===false&&/缺口|闭合|分离/.test(result.contourReason))
      result.messages.push('外轮廓连续性待核，可能存在断线。');
    const tilt=estimateTilt(binary);
    result.tilt=tilt;
    if(Math.abs(tilt)>=3)result.messages.push('检测到约 '+tilt+'° 的倾斜。请检查拍摄和方向。');
    const light=photoQuality(image);
    if(light)result.messages.push(light);
  }
  // Thin or competing components make a cropped recommendation unsafe. Keep
  // the full photo editable when there is insufficient supporting evidence.
  if(!independent.length&&Math.min(span(bounds,0),span(bounds,1))>=16)
    result.recommended=cropBounds(bounds,[],w,h);
  if(trace){
    const raw=vectorize(image,{threshold,requireBlue:mask.color,measureWidth:true});
    let selected=raw;
    try{selected=joinAndClassify(raw,[0,0]);}catch{}
    result.trace={width:w,height:h,lines:selected.lines.map(line=>({
      kind:line.kind??colors[line.style.type]??'uncertain',
      from:line.joined?.[0]??line.from,to:line.joined?.[1]??line.to
    }))};
  }
  return result;
}
