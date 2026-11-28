import * as replicad from 'replicad';
import init from 'replicad-opencascadejs';
import {createKernel} from '../experiments/phase03-1/replicad-geometry.mjs';
import {kernelAsset} from './build-assets.mjs';

export async function loadKernel(){
  return createKernel(replicad,await init({locateFile:()=>kernelAsset.href}));
}
