import kernelUrl from 'replicad-opencascadejs/wasm?url';
import {configurePreviewRuntime} from './runtime.mjs';
import './app.mjs';

configurePreviewRuntime({
  kernelUrl:new URL(kernelUrl,document.baseURI).href,
  createWorker:()=>new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'})
});
