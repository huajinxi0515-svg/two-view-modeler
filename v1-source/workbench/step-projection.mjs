import {normalizeProjection} from '../experiments/phase03-5a/projection-lines.mjs';
import {compareProjection,displayCurves} from './curve-projection.mjs';

export const directions=['front','top','left'];

function drawing(kernel,shape,view){
  const raw=kernel.projection(shape,view,'normalized',{analyticCurves:true});
  return {...raw,lines:normalizeProjection(raw.lines).strokes};
}

export async function verifyStep(kernel,shape){
  const built=kernel.check(shape);
  if(!built.valid)throw Error('三维实体未通过有效性检查');
  const step=await shape.blobSTEP();
  const readback=await kernel.importSTEP(step);
  try {
    const audit=kernel.check(readback);
    if(!audit.valid||Math.abs(audit.volume-built.volume)>1e-8)throw Error('STEP 回读改变了实体');
    const projections={};
    const roundTripChecks=[];
    for(const view of directions){
      const projected=drawing(kernel,readback,view);
      const check=compareProjection(drawing(kernel,shape,view),projected,1e-6);
      if(!check.passed||!(projected.lines.length||projected.curves.length))
        throw Error('STEP 回读改变了'+({front:'主视图',top:'俯视图',left:'左视图'}[view])+'的投影图线');
      roundTripChecks.push(check);
      // The raw curves remain available for evidence comparison. Only the
      // drawing layer suppresses hidden strokes covered by a visible stroke.
      projections[view]={...projected,displayCurves:displayCurves(projected.curves)};
    }
    return {audit,step,readback,projections,roundTripChecks};
  }catch(error){readback.delete();throw error;}
}
