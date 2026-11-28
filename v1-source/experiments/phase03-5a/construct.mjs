export function construct(kernel,plan){
  const prism=({profile,axis,min,max})=>kernel.extrude(profile,axis,min,max);
  const [first,...rest]=plan.add??plan.intersect;
  let shape=prism(first);
  const apply=(operation,list)=>{
    for(const part of list){
      const tool=prism(part);
      try{const next=shape[operation](tool);shape.delete();shape=next}
      finally{tool.delete()}
    }
  };
  try{
    apply(plan.add?'fuse':'intersect',rest);
    apply('cut',plan.cut??[]);
    return shape;
  }catch(error){shape.delete();throw error}
}
