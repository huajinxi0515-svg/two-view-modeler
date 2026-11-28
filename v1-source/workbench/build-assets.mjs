import {readFile} from 'node:fs/promises';

export const kernelAsset=new URL(import.meta.resolve('replicad-opencascadejs/wasm'));

export async function licenses(){
  const packages=[['three','Three.js'],['replicad','Replicad'],
    ['replicad-opencascadejs','Replicad Open CASCADE']];
  const notices=await Promise.all(packages.map(async ([id,label])=>{
    const root=new URL('../',import.meta.resolve(id));
    const version=JSON.parse(await readFile(new URL('package.json',root),'utf8')).version;
    const notice=await readFile(new URL('LICENSE',root),'utf8');
    return label+' '+version+'\n\n'+notice;
  }));
  return notices.join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
