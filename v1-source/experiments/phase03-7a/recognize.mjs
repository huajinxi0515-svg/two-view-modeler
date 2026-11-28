// This recognizer accepts blue-ink drawings of the supported cut-pyramid
// family. Below, image-plane Y points down and target units are top width.
function ink({width,height,data}){
  const points=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    if(data[i+2]-data[i]>=30&&data[i+1]-data[i]>=12)points.push([x,y]);
  }
  return points;
}

function fit(points,min,max,bin,minSpan){
  let best;
  for(let slope=min;slope<=max+1e-12;slope+=.01){
    const votes=new Map();
    for(const [x,y] of points){
      const key=Math.round((y-slope*x)/bin);
      votes.set(key,(votes.get(key)??0)+1);
    }
    for(const [index,score] of votes)if(!best||score>best.score)
      best={slope,intercept:index*bin,score};
  }
  if(!best)throw Error('No saturated stroke supports a line');
  const inliers=points.filter(([x,y])=>Math.abs(y-best.slope*x-best.intercept)<=bin);
  const xs=inliers.map(([x])=>x);
  const span=Math.max(...xs)-Math.min(...xs);
  const bins=new Set(xs.map(x=>Math.floor(x/bin)));
  if(!(span>=minSpan)||bins.size<.6*(span/bin))throw Error('Line support is too short or discontinuous');
  const n=inliers.length;
  const [sx,sy,sxx,sxy]=inliers.reduce(([a,b,c,d],[x,y])=>[a+x,b+y,c+x*x,d+x*y],[0,0,0,0]);
  const slope=(sxy-sx*sy/n)/(sxx-sx*sx/n);
  return {slope,intercept:(sy-slope*sx)/n,inliers:n,span};
}

function cross(a,b){
  if(Math.abs(a.slope-b.slope)<1e-8)throw Error('Cannot intersect parallel strokes');
  const x=(b.intercept-a.intercept)/(a.slope-b.slope);
  return [x,a.slope*x+a.intercept];
}

function homography(source,target){
  const a=source.flatMap(([x,y],i)=>{
    const [u,v]=target[i];
    return [[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]];
  });
  for(let k=0;k<8;k++){
    let row=k;
    for(let i=k+1;i<8;i++)if(Math.abs(a[i][k])>Math.abs(a[row][k]))row=i;
    [a[row],a[k]]=[a[k],a[row]];
    const pivot=a[k][k];
    if(Math.abs(pivot)<1e-10)throw Error('Diamond calibration has no invertible projective transform');
    a[k]=a[k].map(x=>x/pivot);
    for(let i=0;i<8;i++)if(i!==k){
      const scale=a[i][k];
      a[i]=a[i].map((x,j)=>x-scale*a[k][j]);
    }
  }
  const [a0,b,c,d,e,f,g,h]=a.map(row=>row[8]);
  return {matrix:[a0,b,c,d,e,f,g,h,1],map:([x,y])=>{
    const w=g*x+h*y+1;
    if(Math.abs(w)<1e-6)throw Error('Image position falls on the calibration horizon');
    return [(a0*x+b*y+c)/w,(d*x+e*y+f)/w];
  }};
}

export function recognize(front,top,{frontOffset,topOffset}){
  const topInk=ink(top);
  const sides=[
    [-1,-1,-1],[1,-1,1],[1,1,-1],[-1,1,1]
  ].map(([sx,sy,sign])=>fit(topInk.filter(([x,y])=>sx*(x-top.width/2)>=0&&sy*(y-top.height/2)>=0),
    sign===1?.55:-1.45,sign===1?1.45:-.55,2,.28*top.width));
  const diamond=[cross(sides[3],sides[0]),cross(sides[0],sides[1]),cross(sides[1],sides[2]),cross(sides[2],sides[3])];
  const [left,back,right,near]=diamond;
  if(left[0]>=back[0]||near[0]>=right[0]||back[1]>=left[1]||right[1]>=near[1]||
    diamond.some(([x,y])=>x<0||x>=top.width||y<0||y>=top.height))
    throw Error('Plan does not support a four-corner diamond');
  const initialRatio=(near[1]-back[1])/(right[0]-left[0]);
  if(initialRatio<.75||initialRatio>1.25)throw Error('Plan diagonals do not support the square-base prior');
  const add=([x,y],[u,v])=>[x+u,y+v];
  const calibration=homography(diamond.map(p=>add(p,topOffset)),[[0,0],[.5,-.5],[1,0],[.5,.5]]);
  const points=ink(front).map(p=>calibration.map(add(p,frontOffset)));
  const ys=points.map(p=>p[1]);
  const minY=Math.min(...ys),maxY=Math.max(...ys),height=maxY-minY;
  const base=fit(points.filter(([,y])=>y>maxY-height*.22),-.17,.17,.004,.62);
  // Use the two leaning walls and the supported horizontal/vertical cut,
  // rather than taking the end of a broken construction line as a vertex.
  const rightWall=fit(points.filter(([x,y])=>x>.54&&y<maxY-height*.035),.55,3.25,.006,.19);
  const leftWall=fit(points.filter(([x,y])=>x<.30&&y<maxY-height*.035),-3.25,-.55,.006,.045);
  const floor=fit(points.filter(([,y])=>y<maxY-height*.15&&y>maxY-height*.66),-.17,.17,.004,.30);
  const wall=fit(points.filter(([x,y])=>x>.54&&x<.83&&y<maxY-height*.12).map(([x,y])=>[y,x]),
    -.17,.17,.004,.24);
  const [x0]=cross(base,leftWall),[x1]=cross(base,rightWall),width=x1-x0;
  if(width<.75||width>1.25)throw Error('The two views disagree on base width');
  const cutY=(floor.slope*wall.intercept+floor.intercept)/(1-floor.slope*wall.slope);
  const atCut=wall.intercept+wall.slope*cutY;
  const cutPoint=[atCut,cutY];
  const cut=(atCut-x0)/width;
  const zFloor=(base.slope*atCut+base.intercept-cutPoint[1])/width;
  const heightRight=((base.slope-rightWall.slope)*(x0+.5*width)+base.intercept-rightWall.intercept)/width;
  const heightLeft=((base.slope-leftWall.slope)*(x0+.5*width)+base.intercept-leftWall.intercept)/width;
  const [shoulderX]=cross(leftWall,floor);
  const shoulder=(shoulderX-x0)/width;
  const shoulderResidual=Math.abs(shoulder-zFloor/(2*heightRight));
  const evidence={diamond,sides,initialRatio,base,leftWall,rightWall,floor,wall,cutPoint,
    x0,x1,calibratedWidth:width,heightLeft,heightRight,shoulder,shoulderResidual,matrix:calibration.matrix};
  // The short left stub has a high extrapolation error. Validate where it
  // meets the cutting floor and extrapolate the much longer right wall.
  if(![cut,zFloor,heightRight,shoulderResidual].every(Number.isFinite)||shoulderResidual>.018)
    throw Object.assign(Error('The left shoulder does not support the estimated pyramid slope'),{evidence});
  return {width:1,depth:1,cut,zFloor,zApex:heightRight,evidence};
}
