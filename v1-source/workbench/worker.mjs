import * as r from 'replicad';
import init from 'replicad-opencascadejs';
import {createKernel} from '../experiments/phase03-1/replicad-geometry.mjs';
import {reconstruct} from './reconstruct.mjs';
import {verifyStep} from './step-projection.mjs';
import {inkMask,recognizeSheet} from './sheet-recognition.mjs';
import {inspectSelection} from './selection-quality.mjs';

async function loadOCCT(kernelUrl,compressedKernel){
  if(kernelUrl)return init({locateFile:()=>kernelUrl});
  const stream=new Blob([compressedKernel]).stream().pipeThrough(new DecompressionStream('gzip'));
  const wasm=await new Response(stream,{headers:{'Content-Type':'application/wasm'}}).blob();
  const url=URL.createObjectURL(wasm);
  try{return await init({locateFile:()=>url});}
  finally{URL.revokeObjectURL(url);}
}

self.onmessage=async ({data:{id,input,kernelUrl,compressedKernel,operation}})=>{
  const progress=update=>self.postMessage({id,...update});
  let ready;
  const kernel=()=>ready??=(async()=>{
    progress({stage:'geometry',text:'正在加载本地几何内核。'});
    return {r,kernel:createKernel(r,await loadOCCT(kernelUrl,compressedKernel))};
  })();
  try {
    if(operation==='sheet'){
      const result=recognizeSheet(input.image,input.options);
      self.postMessage({id,result},[result.image.data.buffer]);
      return;
    }
    if(operation==='step-projections'){
      const dependency=await kernel();
      const shape=await dependency.kernel.importSTEP(input.step);
      try{
        const {audit,projections,roundTripChecks,readback}=await verifyStep(dependency.kernel,shape);
        readback.delete();
        self.postMessage({id,result:{audit,projections,roundTripChecks}});
      }finally{shape.delete();}
      return;
    }
    const selectionQuality=input.inspectSelections?input.views.map(({image,metadata})=>({
      view:metadata.view,metadata,info:inspectSelection(image,input.threshold,{detailed:true,trace:true})
    })):null;
    for(const [i,{image,metadata}] of input.views.entries()){
      if(metadata.color==null)metadata.color=selectionQuality?.[i].info.color??inkMask(image,input.threshold).color;
    }
    if(operation==='selection-only'){
      self.postMessage({id,result:{selectionOnly:true,selectionQuality}});
      return;
    }
    self.postMessage({id,result:{...await reconstruct(input,kernel,progress),selectionQuality}});
  }
  catch(error) {self.postMessage({id,error:error.message});}
};
