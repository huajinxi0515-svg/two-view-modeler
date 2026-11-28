import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import {licenses} from './workbench/build-assets.mjs';
import {browserGeometry} from './workbench/browser-geometry.mjs';
import {productMarkup} from './workbench/product-markup.mjs';

const workbench='/workbench/template.html';
const licensesText=await licenses();
const path=file=>fileURLToPath(new URL(file,import.meta.url));
const geometryPlugin=()=>({name:'browser-geometry',enforce:'pre',transform:(source,file)=>browserGeometry(file,source)});
const previewEntry=server=>{
  server.middlewares.use((request,response,next)=>{
    if(!['/','/workbench','/workbench/'].includes(request.url?.split('?')[0]))return next();
    response.writeHead(302,{Location:workbench});
    response.end();
  });
};

export default defineConfig(({mode})=>{
  const product=mode==='product';
  return {
  base:'./',
  appType:'mpa',
  server:{host:'127.0.0.1'},
  preview:{host:'127.0.0.1'},
  worker:{format:'es',plugins:()=>[geometryPlugin()]},
  cacheDir:'node_modules/.vite-workbench',
  optimizeDeps:{
    include:['replicad','replicad-opencascadejs','three','three/addons/controls/OrbitControls.js']
  },
  plugins:[geometryPlugin(),{
    name:'workbench-local-preview',
    configureServer:previewEntry,
    configurePreviewServer:previewEntry,
    transformIndexHtml:{
      order:'pre',
      handler(html){
        if(!html.includes('<!-- WORKBENCH_RUNTIME -->'))return html;
        const page=product?productMarkup(html):
          html.replace('<!-- WORKBENCH_RUNTIME -->','<script type="module" src="./preview.mjs"></script>')
            .replace('<!-- WORKBENCH_NAV -->','<a href="../index.html">打开旧版两视图入口</a>');
        return page.replace('THIRD_PARTY_NOTICE',()=>licensesText);
      }
    }
  }],
  build:{
    outDir:product?'materials/v1-release/dist':'materials/workbench-vite-preview/dist',
    rollupOptions:{input:{workbench:path('./workbench/template.html'),...(!product&&{legacy:path('./index.html')})}}
  }
  };
});
