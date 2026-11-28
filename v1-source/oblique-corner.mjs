function diagonal(image,view,threshold,axis){
  if(!view)return null;
  const {width,data}=image;
  const span=view.r-view.l, margin=Math.ceil(span*.025);
  const crossSpan=view.b-view.t;
  if(span<40||crossSpan<25||!view.upper||!view.lower)return null;
  if(view.upper.slice(margin,-margin).some(y=>Math.abs(y-view.t)>margin)||
    view.lower.slice(margin,-margin).some(y=>Math.abs(y-view.b)>margin))return null;
  const points=[];
  for(let x=view.l+margin;x<=view.r-margin;x++){
    const rows=[];
    for(let y=view.t+margin;y<=view.b-margin;y++){
      const i=(y*width+x)*4;
      if(data[i+3]>100&&data[i]*.299+data[i+1]*.587+data[i+2]*.114<threshold)rows.push(y);
    }
    if(!rows.length)continue;
    if(rows.at(-1)-rows[0]>margin)return null;
    points.push([(x-view.l)/span,(axis?rows[Math.floor(rows.length/2)]-view.t:view.b-rows[Math.floor(rows.length/2)])/span]);
  }
  if(points.length<span*.11||points.length<(points.at(-1)[0]-points[0][0])*span*.86)return null;
  const [mx,my]=points.reduce(([sx,sy],[x,y])=>[sx+x/points.length,sy+y/points.length],[0,0]);
  const slope=points.reduce((sum,[x,y])=>sum+(x-mx)*(y-my),0)/
    points.reduce((sum,[x])=>sum+(x-mx)**2,0);
  if(Math.abs(slope)<.16||Math.abs(slope)>5)return null;
  const at=x=>my+slope*(x-mx);
  if(points.some(([x,y])=>Math.abs(y-at(x))>.018))return null;
  const side=slope<0?1:0,limit=crossSpan/span;
  const start=mx+(limit-my)/slope;
  const tip=at(side);
  const nearestObserved=side?points.at(-1)[0]:points[0][0];
  const furthestObserved=side?points[0][0]:points.at(-1)[0];
  if(start<.10||start>.90||tip<.06||limit-tip<.08||
    Math.abs(nearestObserved-side)>.06||Math.abs(furthestObserved-start)>.09)return null;
  return {start,side,tip,limit};
}

// The two observed diagonals lie on adjacent faces of the original box.
// They meet on its upper front edge. Their other endpoints on the same
// side face determine a single clipping plane with that shared point.
export function obliqueCorner(images,views,levels){
  const [front,top]=views.map((view,i)=>diagonal(images[i],view,levels[i],i));
  if(!front||!top||front.side!==top.side||Math.abs(front.start-top.start)>.035)return null;
  const {side}=front, start=(front.start+top.start)/2, height=front.limit, depth=top.limit;
  const cut=[[start,height,depth],[side,front.tip,depth],[side,height,top.tip]];
  const distance=([x,y,z])=>(side?1-x:x)/Math.abs(side-start)+(height-y)/(height-front.tip)+(depth-z)/(depth-top.tip)-1;
  const faces=[
    [[0,0,0],[0,0,depth],[0,height,depth],[0,height,0]],
    [[1,0,0],[1,height,0],[1,height,depth],[1,0,depth]],
    [[0,0,0],[1,0,0],[1,0,depth],[0,0,depth]],
    [[0,height,0],[0,height,depth],[1,height,depth],[1,height,0]],
    [[0,0,0],[0,height,0],[1,height,0],[1,0,0]],
    [[0,0,depth],[1,0,depth],[1,height,depth],[0,height,depth]]
  ];
  const vertices=[],indices=[];
  const polygon=points=>{
    if(points.length<3)return;
    const index=vertices.length/3;
    vertices.push(...points.flat());
    for(let i=1;i+1<points.length;i++)indices.push(index,index+i,index+i+1);
  };
  for(const face of faces){
    const clipped=[];
    for(let i=0;i<face.length;i++){
      const a=face[i],b=face[(i+1)%face.length];
      const da=distance(a),db=distance(b);
      if(da>=0)clipped.push(a);
      if((da<0)!==(db<0))clipped.push(cut.find(point=>point.every((value,j)=>
        value>=Math.min(a[j],b[j])-1e-8&&value<=Math.max(a[j],b[j])+1e-8)));
    }
    polygon(clipped);
  }
  // The cut surface faces the removed corner.
  polygon(side===1?cut:[cut[0],cut[2],cut[1]]);
  return {vertices,indices,type:'双视图斜切角'};
}
