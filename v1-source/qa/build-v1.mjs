import {readFile,writeFile} from 'node:fs/promises';
import {build} from 'vite';

await build({configFile:'vite.workbench.config.mjs',mode:'product'});
const output=new URL('../materials/v1-release/dist/',import.meta.url);
const html=await readFile(new URL('workbench/template.html',output),'utf8');
// Vite emits the shared workbench template in its source-relative directory.
// The Pages entry at the bundle root must resolve the same emitted assets.
await writeFile(new URL('index.html',output),html.replaceAll('../assets/','./assets/'));
await writeFile(new URL('.nojekyll',output),'');
