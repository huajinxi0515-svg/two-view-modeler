const origin=z=>[.5,-.5,z];
const at=(bottom,top,z,height)=>bottom+(top-bottom)*z/height;

export function validateCrossBore(p){
  const {height,outerBottom,outerTop,innerBottom,innerTop,depth,width,boreHeight,center,bottom,direction}=p;
  if(![height,outerBottom,outerTop,innerBottom,innerTop,depth,width,boreHeight,center,bottom].every(Number.isFinite)||
    height<=0||Math.min(outerBottom,outerTop)<=0||innerBottom<=0||innerBottom>=innerTop||
    depth<=0||depth>height||innerTop>=outerTop||innerBottom>=at(outerBottom,outerTop,height-depth,height))
    throw Error('回转体参数不成立。内孔上下端半径须位于外壁以内，深度须大于零且不超过主体高度。');
  if(!['y','x'].includes(direction)||width<=0||boreHeight<=0||bottom<=0||bottom+boreHeight>=height||
    Math.abs(center-.5)+width/2>=Math.min(at(outerBottom,outerTop,bottom,height),at(outerBottom,outerTop,bottom+boreHeight,height)))
    throw Error('方孔必须在上下端面之间，两个侧壁须落在外轮廓以内。');
}

export function buildCrossBore(kernel,p){
  validateCrossBore(p);
  const {height,outerBottom,outerTop,innerBottom,innerTop,depth,width,boreHeight,center,bottom,direction}=p;
  const stock=outerBottom===outerTop?
    kernel.makeCylinder(outerBottom,height,origin(0),[0,0,1]):kernel.makeFrustum(outerBottom,outerTop,height,origin(0));
  const slope=(innerTop-innerBottom)/depth;
  const overrun=Math.min(depth/4,innerBottom/(4*slope),height/8);
  const low=depth===height?overrun:0;
  const toolBottom=height-depth-low;
  const half=width/2,reach=Math.max(outerBottom,outerTop)+1;
  const bounds=direction==='y'?[[center-half,center+half],[-.5-reach,-.5+reach]]:
    [[.5-reach,.5+reach],[-center-half,-center+half]];
  let cone,hollow,box,solid;
  const removed=(before,after)=>{
    const a=kernel.check(after),b=kernel.check(before);
    return a.valid&&b.volume-a.volume>1e-10;
  };
  try{
    // Extend the analytic cutting surface along the same slope. Only the tool
    // ends move past the stock. The opening radii at its faces remain exact.
    cone=kernel.makeFrustum(innerBottom-slope*low,innerTop+slope*overrun,depth+low+overrun,origin(toolBottom));
    hollow=stock.cut(cone);
    if(!removed(stock,hollow))throw Error('倒圆台孔切除后无法保留有效单实体。');
    box=kernel.box([...bounds,[bottom,bottom+boreHeight]]);
    solid=hollow.cut(box);
    if(!removed(hollow,solid))throw Error('方孔切除后无法保留有效单实体。');
    return solid;
  }catch(error){solid?.delete();throw error;}
  finally{box?.delete();hollow?.delete();cone?.delete();stock.delete();}
}
