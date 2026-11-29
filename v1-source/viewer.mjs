import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const unit=v=>{const n=Math.hypot(...v)||1;return v.map(x=>x/n)};
export const directions={'等轴测':[1,1,1],'主视':[0,0,1],'俯视':[0,1,0],'左视':[-1,0,0],'右视':[1,0,0],'后视':[0,0,-1],'仰视':[0,-1,0]};
export function cameraBasis(eye){
  const forward=unit(eye);
  const up=Math.abs(forward[1])>.9999?[0,0,-Math.sign(forward[1])]:[0,1,0];
  const right=unit(cross(up,forward));
  return [right,cross(forward,right),forward];
}
export class ModelViewer{
  constructor(canvas){
    this.canvas=canvas;
    try{this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true})}
    catch{throw Error('无法初始化 WebGL 2。请使用支持 WebGL 2 的浏览器并重新加载。')}
    this.renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
    this.renderer.localClippingEnabled=true;
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#e6f0ef');
    this.camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,100);
    this.camera.position.set(2,2,2);
    this.scene.add(new THREE.HemisphereLight(0xf1fffa,0x607878,2.1));
    const light=new THREE.DirectionalLight(0xffffff,2.2);light.position.set(1,2,3);this.scene.add(light);
    this.wire=false;this.standardView=false;this.radius=1;
    this.ray=new THREE.Raycaster();
    this.plane=new THREE.Plane(new THREE.Vector3(-1,0,0),1);
    this.reset();
    new ResizeObserver(()=>this.draw()).observe(canvas);
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();canvas.dispatchEvent(new Event('viewererror'))});
    canvas.addEventListener('webglcontextrestored',()=>this.draw());
    let start;
    canvas.addEventListener('pointerdown',e=>{if(e.isPrimary)start=[e.clientX,e.clientY]});
    canvas.addEventListener('pointerup',e=>{
      if(start&&e.isPrimary&&Math.hypot(e.clientX-start[0],e.clientY-start[1])<5)this.pick(e.clientX,e.clientY);
      start=null;
    });
  }
  connectOrbit(){
    this.controls?.dispose();
    this.controls=new OrbitControls(this.camera,this.canvas);
    this.controls.enablePan=false;this.controls.minZoom=.35;this.controls.maxZoom=8;
    this.controls.touches.TWO=THREE.TOUCH.DOLLY_PAN;
    this.controls.addEventListener('change',()=>this.draw());
  }
  cut(percent){
    if(!this.mesh)return;
    this.plane.constant=(percent/100-.5)*this.width;
    this.mesh.material.clippingPlanes=percent>=100?[]:[this.plane];
    this.edges.material.clippingPlanes=this.mesh.material.clippingPlanes;
    this.hiddenEdges.material.clippingPlanes=this.mesh.material.clippingPlanes;
    this.draw();
  }
  pick(clientX,clientY){
    if(!this.mesh)return;
    const rect=this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((clientX-rect.left)/rect.width*2-1,1-(clientY-rect.top)/rect.height*2),this.camera);
    const hit=this.ray.intersectObject(this.mesh,false).find(item=>!this.mesh.material.clippingPlanes?.length||this.plane.distanceToPoint(item.point)>=0);
    if(!hit)return;
    const geometry=this.mesh.geometry,positions=geometry.getAttribute('position');
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(hit.face.normal,hit.point);
    const edges=new Map();
    const key=p=>p.toArray().map(x=>x.toFixed(6)).join(',');
    const indices=geometry.index.array;
    for(let i=0;i<indices.length;i+=3){
      const points=[indices[i],indices[i+1],indices[i+2]].map(j=>new THREE.Vector3().fromBufferAttribute(positions,j));
      if(points.some(p=>Math.abs(plane.distanceToPoint(p))>1e-6))continue;
      points.forEach((a,j)=>{
        const b=points[(j+1)%3],id=[key(a),key(b)].sort().join('|');
        if(edges.has(id))edges.delete(id);else edges.set(id,[a,b]);
      });
    }
    this.onPick?.([...edges.values()].map(edge=>edge.map(p=>p.clone().add(this.center).toArray())));
  }
  reset(){this.camera.zoom=1;this.direction('等轴测')}
  direction(name){
    const eye=directions[name];
    this.standardView=name!=='等轴测';
    const up=new THREE.Vector3(...cameraBasis(eye)[1]);
    // OrbitControls sets its reference axis at construction. At an exact
    // top/bottom view use screen-up so the first drag can leave either side.
    if(!this.controls||!this.camera.up.equals(up)){
      this.camera.up.copy(up);
      this.connectOrbit();
    }
    this.camera.position.set(...unit(eye)).multiplyScalar(4);
    this.controls.target.set(0,0,0);
    this.camera.lookAt(0,0,0);
    this.draw();
  }
  setModel(model){
    if(this.mesh){
      this.scene.remove(this.mesh);this.edges.geometry.dispose();this.edges.material.dispose();
      this.hiddenEdges.material.dispose();this.hiddenEdges=null;this.edges=null;
      this.mesh.geometry.dispose();this.mesh.material.dispose();this.mesh=null;
    }
    if(!model){this.draw();return}
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(model.vertices,3));
    geometry.setIndex(model.indices);
    if(model.normals)geometry.setAttribute('normal',new THREE.Float32BufferAttribute(model.normals,3));
    else geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    this.center=geometry.boundingBox.getCenter(new THREE.Vector3());
    this.width=geometry.boundingBox.max.x-geometry.boundingBox.min.x;
    geometry.center();
    geometry.computeBoundingSphere();
    this.radius=Math.max(geometry.boundingSphere.radius,.01);
    this.mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:0x28a48e,roughness:.72,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1}));
    const edges=model.edgePositions?new THREE.BufferGeometry()
      .setAttribute('position',new THREE.Float32BufferAttribute(model.edgePositions,3))
      .translate(-this.center.x,-this.center.y,-this.center.z):new THREE.EdgesGeometry(geometry);
    this.edges=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:0x214b4b}));
    this.hiddenEdges=new THREE.LineSegments(this.edges.geometry,
      new THREE.LineDashedMaterial({color:0x81569b,dashSize:.035,gapSize:.022,depthFunc:THREE.GreaterDepth,depthWrite:false}));
    this.hiddenEdges.computeLineDistances();
    this.hiddenEdges.renderOrder=1;this.edges.renderOrder=2;
    this.mesh.add(this.hiddenEdges,this.edges);this.scene.add(this.mesh);this.reset();
  }
  draw(){
    const w=Math.max(1,this.canvas.clientWidth),h=Math.max(1,this.canvas.clientHeight),aspect=w/h;
    const span=this.radius/.79;
    this.camera.left=-span*Math.max(1,aspect);this.camera.right=-this.camera.left;
    this.camera.top=span*Math.max(1,1/aspect);this.camera.bottom=-this.camera.top;
    this.camera.updateProjectionMatrix();
    if(this.edges){
      this.edges.visible=this.wire||this.standardView;
      this.hiddenEdges.visible=this.standardView;
    }
    const size=this.renderer.getSize(new THREE.Vector2());
    if(size.x!==w||size.y!==h)this.renderer.setSize(w,h,false);
    this.renderer.render(this.scene,this.camera);
  }
}
