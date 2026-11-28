import {fitEnvelope} from './contour.mjs';
import {buildSweep} from './engine.mjs';

export function chamferedPrism([front,top]){
  if(!front?.upper||!top?.upper)return null;
  const width=front.r-front.l,planWidth=top.r-top.l;
  const height=(front.b-front.t)/width;
  const tolerance=Math.max(2.2/planWidth,.006);
  const frontTolerance=Math.max(2.2/width,.006);
  if(front.upper.some(y=>Math.abs(y-front.t)>frontTolerance*width)||
    front.lower.some(y=>Math.abs(y-front.b)>frontTolerance*width))return null;
  const parts=[top.upper,top.lower].map(envelope=>
    fitEnvelope(envelope.map(y=>(y-top.t)/planWidth),tolerance));
  if(parts.some(side=>side.length!==3))return null;

  // A prism cut at the four vertical corners has three spans on each side.
  // Only pair corners whose horizontal breakpoints agree across the plan.
  const [back,near]=parts;
  const cuts=[0,...[1,2].map(i=>(back[i][0]+near[i][0])/2),1];
  if([1,2].some(i=>Math.abs(back[i][0]-near[i][0])>2*tolerance)||
    cuts.slice(1).some((cut,i)=>cut-cuts[i]<4*tolerance))return null;
  const profiles=parts.map((side,index)=>{
    const [left,middle,right]=side;
    const flat=(middle[2]+middle[3])/2;
    const direction=index===0?1:-1;
    if(Math.abs(middle[2]-middle[3])>tolerance||
      Math.abs(left[3]-middle[2])>tolerance||Math.abs(right[2]-middle[3])>tolerance||
      direction*(left[2]-flat)<3*tolerance||direction*(right[3]-flat)<3*tolerance)return null;
    return [[0,left[2],flat],[cuts[1],flat,flat],[cuts[2],flat,right[3]]];
  });
  if(profiles.some(side=>!side)||
    near[0][2]-back[0][2]<3*tolerance||near[2][3]-back[2][3]<3*tolerance)return null;
  return {...buildSweep([[[0,height,height]],[[0,0,0]],...profiles],cuts),
    type:'竖棱倒角体',chamferCreases:cuts.slice(1,-1).map(x=>front.l+x*width)};
}

export function confirmsChamferCreases(model,frontCheck,front){
  const radius=Math.max(3,(front.r-front.l)*.017);
  const height=front.b-front.t;
  return model.chamferCreases.every(x=>frontCheck.lineEvidence.some(edge=>
    !edge.occluded&&edge.type==='continuous'&&edge.inkCoverage>=.9&&
    Math.abs(edge.from[0]-x)<=radius&&Math.abs(edge.to[0]-x)<=radius&&
    Math.abs(edge.from[1]-edge.to[1])>=height*.9));
}
