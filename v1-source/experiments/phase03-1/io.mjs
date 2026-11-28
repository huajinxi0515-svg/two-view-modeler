import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const project=fileURLToPath(new URL('../../',import.meta.url));
export const lab=resolve(project,'materials/phase03-1');
export async function loadKernel(){
  const start=performance.now(),before=process.memoryUsage();
  const base=resolve(lab,'replicad-lab/node_modules');
  const path=id=>pathToFileURL(resolve(base,id)).href;
  const [r,{default:init},{createKernel}]=await Promise.all([
    import(path('replicad/dist/replicad.js')),
    import(path('replicad-opencascadejs/dist/replicad_single.js')),
    import('./replicad-geometry.mjs')
  ]);
  const oc=await init({locateFile:()=>path('replicad-opencascadejs/dist/replicad_single.wasm')});
  const after=process.memoryUsage();
  return {kernel:createKernel(r,oc),metrics:{loadMs:performance.now()-start,rssBefore:before.rss,rssAfter:after.rss,
    externalBefore:before.external,externalAfter:after.external}};
}

export async function json(dir,name,value){
  await mkdir(dir,{recursive:true});
  await writeFile(resolve(dir,name+'.json'),JSON.stringify(value,null,2)+'\n');
}

// Minimal GLB with float32 position/normal attributes and a uint32 triangle index.
export function glb(mesh,{scale=1}={}){
  const yUp=(array,factor)=>{
    const values=new Float32Array(array.length);
    for(let i=0;i<array.length;i+=3){
      values[i]=factor*array[i];values[i+1]=factor*array[i+2];values[i+2]=-factor*array[i+1];
    }
    return values;
  };
  const arrays=[yUp(mesh.vertices??mesh.positions,scale),yUp(mesh.normals,1),new Uint32Array(mesh.triangles)];
  if(arrays[0].length===0||arrays[0].length!==arrays[1].length||arrays[2].length%3)
    throw Error('Invalid GLB tessellation');
  const bounds=[0,1,2].map(i=>arrays[0].filter((_,j)=>j%3===i).reduce(([min,max],p)=>[Math.min(min,p),Math.max(max,p)],[Infinity,-Infinity]));
  let offset=0;
  const bufferViews=arrays.map((a,i)=>{
    const entry={buffer:0,byteOffset:offset,byteLength:a.byteLength,target:i===2?34963:34962};
    offset+=a.byteLength;return entry;
  });
  const description={asset:{version:'2.0'},buffers:[{byteLength:offset}],bufferViews,
    accessors:[{bufferView:0,componentType:5126,count:arrays[0].length/3,type:'VEC3',
      min:bounds.map(b=>b[0]),max:bounds.map(b=>b[1])},
    {bufferView:1,componentType:5126,count:arrays[1].length/3,type:'VEC3'},
    {bufferView:2,componentType:5125,count:arrays[2].length,type:'SCALAR'}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2}]}],
    nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
  const source=Buffer.from(JSON.stringify(description)),size=Math.ceil(source.length/4)*4;
  const header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+size+offset,8);
  header.writeUInt32LE(size,12);header.write('JSON',16);
  binHeader.writeUInt32LE(offset);binHeader.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([header,source,Buffer.alloc(size-source.length,32),binHeader,...arrays.map(a=>Buffer.from(a.buffer))]);
}
