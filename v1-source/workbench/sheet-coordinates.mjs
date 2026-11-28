export const identity=[1,0,0,0,1,0,0,0,1];
export const affine=(a,b,c,d,e,f)=>[a,b,c,d,e,f,0,0,1];
export const translation=(x,y)=>affine(1,0,x,0,1,y);

export function compose(a,b){
  return a.map((_,i)=>{
    const row=Math.floor(i/3)*3,column=i%3;
    return a[row]*b[column]+a[row+1]*b[column+3]+a[row+2]*b[column+6];
  });
}

export function mapPoint([a,b,c,d,e,f,g,h,i],[x,y]){
  const divisor=g*x+h*y+i;
  return [(a*x+b*y+c)/divisor,(d*x+e*y+f)/divisor];
}

export function inverse([a,b,c,d,e,f,g,h,i]){
  // A homography is unchanged by a common nonzero scale.
  return [e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d];
}

export function turnToPrevious(width,height,turn){
  return [
    identity,
    affine(0,1,0,-1,0,height-1),
    affine(-1,0,width-1,0,-1,height-1),
    affine(0,-1,width-1,1,0,0)
  ][turn];
}

export function originalMapping(scan,original,toScan){
  const [width,height]=original;
  const xScale=width/scan.width,yScale=height/scan.height;
  // Raster sampling uses integer centers. Public coordinates use pixel edges,
  // so a crop [x,y,right,bottom] has its exact width and height by subtraction.
  const toOriginal=compose(affine(xScale,0,xScale/2,0,yScale,yScale/2),
    compose(toScan,translation(-.5,-.5)));
  return {originalSize:original,scanSize:[scan.width,scan.height],toOriginal,toWorking:inverse(toOriginal)};
}

export function cropMapping([x,y,right,bottom],mapping){
  const width=right-x,height=bottom-y;
  const cropToOriginal=compose(mapping.toOriginal,translation(x,y));
  const originalQuad=[[0,0],[width,0],[width,height],[0,height]].map(point=>mapPoint(cropToOriginal,point));
  const extent=(axis,upper)=>{
    const values=originalQuad.map(point=>point[axis]);
    const value=upper?Math.ceil(Math.max(...values)):Math.floor(Math.min(...values));
    return Math.max(0,Math.min(mapping.originalSize[axis],value));
  };
  return {cropSize:[width,height],cropToOriginal,originalToCrop:inverse(cropToOriginal),originalQuad,
    originalBox:[extent(0,false),extent(1,false),extent(0,true),extent(1,true)]};
}
