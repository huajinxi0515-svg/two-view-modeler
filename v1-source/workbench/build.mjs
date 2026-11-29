import {build} from 'esbuild';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
import {gzipSync} from 'node:zlib';
import {kernelAsset,licenses} from './build-assets.mjs';
import {browserGeometry,geometryDriver} from './browser-geometry.mjs';
import {productMarkup} from './product-markup.mjs';

const path=rel=>fileURLToPath(new URL(rel,import.meta.url));
const read=rel=>readFile(path(rel));
const product=process.argv.includes('--product')||process.env.WORKBENCH_PRODUCT==='1';
const out=process.env.WORKBENCH_OUTPUT??(product?
  '../materials/v1-release/机械制图助手-V1.0-离线版.html':
  '../materials/workbench-vite-preview/offline-workbench.html');
const geometryPlugin={
  name:'browser-geometry',
  setup(plugin){
    plugin.onLoad({filter:geometryDriver},async ({path:file})=>({
      contents:browserGeometry(file,await readFile(file,'utf8')),loader:'js',resolveDir:dirname(file)
    }));
  }
};

const [worker,client,wasm,template,notice,stylesheet]=await Promise.all([
  build({entryPoints:[path('worker.mjs')],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',
    minify:true,define:{'import.meta.url':'globalThis.location.href'},external:['node:module'],plugins:[geometryPlugin]}),
  build({...product?{stdin:{contents:"import './app.mjs'; import './product-ui.mjs';",resolveDir:path('./')}}:
    {entryPoints:[path('app.mjs')]},bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',minify:true}),
  readFile(kernelAsset),read('template.html'),licenses(),product?read('product.css'):null
]);
const escapeScript=source=>source.replace(/<\/script/gi,'<\\/script');
const packed=gzipSync(wasm,{level:9});
const runtime=[
  '<script id="worker-code" type="text/plain">'+escapeScript(worker.outputFiles[0].text)+'</script>',
  '<script id="kernel-binary" type="application/octet-stream">'+packed.toString('base64')+'</script>',
  '<script>'+escapeScript(client.outputFiles[0].text)+'</script>'
].join('\n');
const source=template.toString('utf8');
const page=product?productMarkup(source,runtime)
  .replace('</head>',()=>'<style>'+stylesheet.toString('utf8')+'</style>\n</head>'):
  source.replace('<!-- WORKBENCH_RUNTIME -->',()=>runtime).replace('<!-- WORKBENCH_NAV -->','');
const html=page.replace('THIRD_PARTY_NOTICE',()=>notice);
await mkdir(dirname(path(out)),{recursive:true});
await writeFile(path(out),html);
console.log(JSON.stringify({file:path(out),bytes:Buffer.byteLength(html),wasm:wasm.length,gzip:packed.length}));
