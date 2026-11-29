export function validateFrustumSlot({height,topRadius,left,right,floor}){
  if(![height,topRadius,left,right,floor].every(Number.isFinite)||height<=0||
    topRadius<=0||topRadius>=.5||floor<=0||floor>=height||
    !(.5-topRadius<left&&left<right&&right<.5+topRadius))
    throw Error('圆台高度和顶径须为正，槽底须在底面与顶面之间，槽的两侧壁须落在顶圆以内。');
}

export function buildFrustumSlot(kernel,parameters){
  validateFrustumSlot(parameters);
  const {height,topRadius,left,right,floor}=parameters;
  const stock=kernel.makeFrustum(.5,topRadius,height,[.5,-.5,0]);
  let tool,solid;
  try{
    // Keep the remote end of the tool well outside the cone. A closer
    // tool cap can fail STEP readback even when the Boolean cut is valid.
    const cap=3*Math.max(1,height);
    tool=kernel.box([[left,right],[-2,1],[floor,cap]]);
    solid=stock.cut(tool);
    const after=kernel.check(solid);
    if(!after.valid||after.volume>=kernel.check(stock).volume-1e-10)
      throw Error('槽口布尔切除未得到体积减小的有效单实体。');
    return solid;
  }catch(error){solid?.delete();throw error;}
  finally{tool?.delete();stock.delete();}
}
