export function stlBlob(model){
  const {vertices,indices}=model;
  const buffer=new ArrayBuffer(84+indices.length/3*50),view=new DataView(buffer);
  view.setUint32(80,indices.length/3,true);
  for(let i=0;i<indices.length;i+=3){
    const [a,b,c]=indices.slice(i,i+3).map(index=>vertices.slice(index*3,index*3+3));
    const u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const length=Math.hypot(...n)||1,offset=84+i/3*50;
    [...n.map(x=>x/length),...a,...b,...c].forEach((x,j)=>view.setFloat32(offset+j*4,x,true));
  }
  return new Blob([buffer],{type:'model/stl'});
}
export function download(blob,name){
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
