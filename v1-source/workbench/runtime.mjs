let previewRuntime;
let embeddedKernel;

export function configurePreviewRuntime(runtime){
  previewRuntime=runtime;
}

export function openWorker(){
  if(previewRuntime){
    const worker=previewRuntime.createWorker();
    return {worker,close:()=>worker.terminate()};
  }
  const source=document.getElementById('worker-code').textContent;
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  try{
    const worker=new Worker(url);
    return {worker,close:()=>{
      worker.terminate();
      URL.revokeObjectURL(url);
    }};
  }catch(error){
    URL.revokeObjectURL(url);
    throw error;
  }
}

export function kernelRequest(){
  if(previewRuntime)return {kernelUrl:previewRuntime.kernelUrl};
  embeddedKernel??=Uint8Array.from(
    atob(document.getElementById('kernel-binary').textContent.trim()),ch=>ch.charCodeAt(0)
  );
  return {compressedKernel:embeddedKernel.slice()};
}
