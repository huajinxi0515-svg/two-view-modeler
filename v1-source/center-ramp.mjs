import {fitEnvelope} from './contour.mjs';
import {straightTracks} from './orthogonal.mjs';
import {sweepSections} from './section-sweep.mjs';

// A raised strip across the center of a plate joins a full-depth end block.
// Each view must independently locate the ramp and the end block.
export function centerRamp(images,views,levels){
  const [front,plan]=views;
  if(!front?.upper||!plan?.upper)return null;
  const fw=front.r-front.l,pw=plan.r-plan.l;
  const near=(a,b)=>Math.abs(a-b)<.045;
  const flat=(a,b,span)=>Math.abs(a-b)<Math.max(3,span*.02);
  const roof=fitEnvelope(front.upper,Math.max(2.2,fw*.008));
  if(roof.length!==3)return null;
  const [[,start,lowA,lowB],[,end,slopeA,slopeB],[,,highA,highB]]=roof;
  if(start<.13||end-start<.2||end>.88||!flat(lowA,lowB,fw)||!flat(highA,highB,fw)||
    !flat(slopeA,lowB,fw)||!flat(slopeB,highA,fw)||slopeA-slopeB<fw*.12)return null;
  if([front.lower,plan.upper,plan.lower].some(rows=>!flat(Math.min(...rows),Math.max(...rows),fw)))return null;

  const tracks=views.map((view,i)=>straightTracks(images[i],view,levels[i]).filter(line=>line.type==='continuous'));
  const [frontLines,planLines]=tracks;
  const x=(pixel,view)=>(pixel-view.l)/(view.r-view.l);
  const reachesEnd=(line,view)=>x(line.start,view)<.05&&near(x(line.end,view),end);
  const base=frontLines.find(line=>!line.vertical&&reachesEnd(line,front)&&
    line.fixed>lowB+fw*.07&&line.fixed<front.b-fw*.06);
  if(!base||!frontLines.some(line=>line.vertical&&near(x(line.fixed,front),end)&&
    Math.abs(line.start-highA)<fw*.045&&Math.abs(line.end-base.fixed)<fw*.045))return null;
  const dividers=planLines.filter(line=>!line.vertical&&reachesEnd(line,plan)&&
    line.fixed>plan.t+pw*.07&&line.fixed<plan.b-pw*.07).sort((a,b)=>a.fixed-b.fixed);
  if(dividers.length!==2)return null;
  const [back,nearSide]=dividers;
  if(!planLines.some(line=>line.vertical&&near(x(line.fixed,plan),end)&&line.start<plan.t+pw*.04&&line.end>plan.b-pw*.04)||
    !planLines.some(line=>line.vertical&&near(x(line.fixed,plan),start)&&
      Math.abs(line.start-back.fixed)<pw*.04&&Math.abs(line.end-nearSide.fixed)<pw*.04))return null;

  const baseHeight=(front.b-base.fixed)/fw;
  const plateau=(front.b-(lowA+lowB)/2)/fw;
  const height=(front.b-(highA+highB)/2)/fw;
  const rim=planLines.filter(line=>!line.vertical&&line.end-line.start>pw*.88);
  const farRim=rim.find(line=>line.fixed<plan.t+pw*.035);
  const nearRim=rim.find(line=>line.fixed>plan.b-pw*.035);
  if(!farRim||!nearRim)return null;
  const zFar=(farRim.fixed-plan.t)/pw,zNear=(nearRim.fixed-plan.t)/pw;
  const z0=(back.fixed-plan.t)/pw,z1=(nearSide.fixed-plan.t)/pw;
  const mesh=sweepSections([0,start,end,1],(x,side)=>{
    if(x>end||x===end&&side>0)return {
      outline:[[x,0,zFar],[x,height,zFar],[x,height,zNear],[x,0,zNear]],boxes:[[0,height,zFar,zNear]]
    };
    const upper=plateau+(height-plateau)*Math.max(0,(x-start)/(end-start));
    return {outline:[[x,0,zFar],[x,baseHeight,zFar],[x,baseHeight,z0],[x,upper,z0],
      [x,upper,z1],[x,baseHeight,z1],[x,baseHeight,zNear],[x,0,zNear]],
      boxes:[[0,baseHeight,zFar,zNear],[baseHeight,upper,z0,z1]]};
  });
  return mesh&&{...mesh,type:'中部斜台与端部台阶组合体',rampParameters:{start,end,baseHeight,plateau,height,z0,z1,zFar,zNear}};
}
