import {cameras} from '../phase03-3d-prototype/projection.mjs';

function projectedCircle(oc,edge){
  const owned=[];
  const keep=value=>{owned.push(value);return value;};
  try{
    const curve=keep(new oc.BRepAdaptor_Curve(edge.wrapped));
    const circle=keep(curve.Circle()),location=keep(circle.Location());
    const axis=keep(circle.Axis()),direction=keep(axis.Direction());
    const first=curve.FirstParameter(),last=curve.LastParameter();
    const point=keep(curve.Value(direction.Z()>0?first:last));
    return {center:[location.X(),location.Y()],radius:circle.Radius(),
      startAngle:Math.atan2(point.Y()-location.Y(),point.X()-location.X()),
      sweepAngle:last-first};
  }finally{owned.reverse().forEach(value=>value.delete());}
}
export function createKernel(r,oc){
  r.setOC(oc);
  function extrude(ring,axis,min,max){
    const [origin,u,normal]={
      x:[[min,0,0],[0,1,0],[1,0,0]],
      y:[[0,max,0],[1,0,0],[0,-1,0]],
      z:[[0,0,min],[1,0,0],[0,0,1]]
    }[axis];
    const plane=new r.Plane(origin,u,normal);
    const pen=r.draw(ring[0]);
    for(const point of ring.slice(1))pen.lineTo(point);
    try{return pen.close().sketchOnPlane(plane).extrude(max-min)}
    finally{plane.delete()}
  }
  const box=bounds=>r.makeBox(bounds.map(a=>a[0]),bounds.map(a=>a[1]));
  function makeFrustum(bottom,top,height,origin){
    const profile=r.draw([0,0]).lineTo([bottom,0]).lineTo([top,height]).lineTo([0,height]).close();
    return profile.sketchOnPlane('XZ',origin).revolve([0,0,1],{origin});
  }
  function fromPlanar(item){
    const c=item.construction;
    if(c.type==='extrusion')return extrude(c.profile,c.axis,c.min,c.max);
    let shape=box(c.outer);
    for(const bounds of c.cuts){
      const tool=box(bounds);
      try{
        const next=shape.cut(tool);
        shape.delete();shape=next;
      }finally{tool.delete()}
    }
    return shape;
  }
  function check(shape){
    const analyzer=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true);
    const explorer=new oc.TopExp_Explorer(shape.wrapped,oc.TopAbs_ShapeEnum.TopAbs_SOLID,oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    try{
      let solids=0;
      while(explorer.More()){solids++;explorer.Next()}
      const volume=r.measureVolume(shape);
      const box=shape.boundingBox;
      let bounds;
      try{bounds=box.bounds.map(p=>p.slice())}finally{box.delete()}
      return {valid:analyzer.IsValid()&&solids===1&&Number.isFinite(volume)&&volume>1e-10,solids,volume,bounds};
    }finally{analyzer.delete();explorer.delete()}
  }
  function projection(shape,view,unit='normalized',{analyticCurves=false}={}){
    const [u,,toward]=cameras[view],camera=new r.ProjectionCamera([0,0,0],toward,u);
    const projected=r.makeProjectedEdges(shape,camera,true);
    try{
      const lines=[],curves=[];
      for(const [kind,edges] of [['edge',projected.visible],['hidden',projected.hidden]])for(const edge of edges){
        const a=edge.startPoint,b=edge.endPoint;
        try{
          const [from,to]=[a,b].map(p=>p.toTuple().slice(0,2));
          const geometry=edge.geomType;
          if(geometry==='LINE')lines.push({kind,from,to});
          else{
            const count=64;
            const points=Array.from({length:count+1},(_,i)=>{
              const v=edge.pointAt(i/count);
              try{return v.toTuple().slice(0,2)}finally{v.delete()}
            });
            curves.push({kind,geometry,points,...(analyticCurves&&geometry==='CIRCLE'?projectedCircle(oc,edge):{})});
          }
        }finally{a.delete();b.delete()}
      }
      return {view,unit,hiddenComplete:true,lines,curves};
    }finally{
      for(const edge of [...projected.visible,...projected.hidden])edge.delete();
      camera.delete();
    }
  }
  return {extrude,box,fromPlanar,check,projection,
    importSTEP:r.importSTEP,makeCylinder:r.makeCylinder,makeFrustum};
}
