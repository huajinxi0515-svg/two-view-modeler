import assert from 'node:assert/strict';

export const geometryDriver=/[\\/]experiments[\\/]phase03-(?:7a[\\/]geometry|8[\\/]reconstruct)\.mjs$/;

// The original experiment drivers are frozen. Bundle only their browser-safe
// construction functions, leaving the Node loaders and textbook data in QA.
export function browserGeometry(file,source){
  if(!geometryDriver.test(file))return null;
  const pyramid=file.includes('phase03-7a');
  const start=source.indexOf(pyramid?'export function sectionSupport(':'export function buildGroove(');
  const end=pyramid?source.length:source.indexOf('export function controlledDrawing(');
  assert.ok(start>=0&&end>start,'Expected the frozen experiment exports');
  const functions=source.slice(start,end);
  const exports=[...functions.matchAll(/^export function (\w+)\(/gm)].map(match=>match[1]);
  assert.deepEqual(exports,pyramid?['sectionSupport','cutPyramid']:['buildGroove']);
  assert.ok(!/^(import|await )/m.test(functions));
  return functions;
}
