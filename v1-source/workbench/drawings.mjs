import {Vector3} from 'three';
import {ModelViewer,directions} from '../viewer.mjs';

export const labels={front:'主视图',top:'俯视图',left:'左视图'};
const exact={
  主视:['front',([x,z])=>[x,z,0]],
  俯视:['top',([x,y])=>[x,0,-y]],
  左视:['left',([y,z])=>[0,z,y]]
};
const ns='http://www.w3.org/2000/svg';

function strokes(drawing,point) {
  const groups=['hidden','edge'].map(kind=>{
    const group=document.createElementNS(ns,'g');
    group.setAttribute('class',kind);
    const lines=drawing.lines.filter(line=>(line.kind==='hidden')===(kind==='hidden'))
      .map(line=>[line.from,line.to]);
    const curves=(drawing.displayCurves??drawing.curves??[]).filter(line=>(line.kind==='hidden')===(kind==='hidden')).map(line=>line.points);
    for(const segment of [...lines,...curves]) {
      const path=document.createElementNS(ns,'polyline');
      path.setAttribute('points',segment.map(p=>point(p).join(',')).join(' '));
      group.append(path);
    }
    return group;
  });
  return groups;
}

export function showDrawing(diagram,drawing) {
  diagram.replaceChildren();
  if(!drawing)return;
  const points=[...drawing.lines.flatMap(({from,to})=>[from,to]),...(drawing.displayCurves??drawing.curves??[]).flatMap(c=>c.points)];
  const [[x0,x1],[y0,y1]]=[0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
  const scale=Math.min(220/Math.max(x1-x0,.01),130/Math.max(y1-y0,.01));
  diagram.setAttribute('viewBox','0 0 250 154');
  diagram.append(...strokes(drawing,([x,y])=>[125+(x-(x0+x1)/2)*scale,77-(y-(y0+y1)/2)*scale]));
}

export class WorkbenchViewer extends ModelViewer {
  direction(name) {
    this.exact=exact[name];
    this.eye=new Vector3(...directions[name]).normalize();
    super.direction(name);
  }

  reset() {
    this.camera.zoom=1;
    this.direction('等轴测');
    this.camera.position.set(.95,1.35,2.8).normalize().multiplyScalar(4);
    this.camera.lookAt(0,0,0);
    this.controls.update();
    this.draw();
  }

  show(candidate) {
    this.drawings=candidate?.projections;
    this.wire=true;
    this.setModel(candidate?.mesh??null);
  }

  draw() {
    const layer=document.getElementById('model-projection');
    const current=this.exact&&this.drawings?.[this.exact[0]];
    const looking=this.camera.position.clone().sub(this.controls.target).normalize();
    const aligned=Boolean(this.mesh&&current&&looking.dot(this.eye)>1-1e-10);
    const {standardView,wire}=this;
    this.standardView=false;
    if(aligned)this.wire=false;
    super.draw();
    this.standardView=standardView;
    this.wire=wire;
    layer.toggleAttribute('hidden',!aligned);
    if(!aligned)return;
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight;
    const point=p=>{
      const q=new Vector3(...this.exact[1](p)).sub(this.center).project(this.camera);
      return [(1+q.x)*width/2,(1-q.y)*height/2];
    };
    layer.setAttribute('viewBox','0 0 '+width+' '+height);
    layer.replaceChildren(...strokes(current,point));
  }
}
