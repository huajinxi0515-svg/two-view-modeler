// These are projection evidence summaries, not calibrated probabilities that
// a uniquely correct three-dimensional solid has been recovered.
export function confidenceLabel(model){
  const checks=model.viewChecks??[];
  const percent=value=>Number.isFinite(value)?`${Math.round(value*100)}%`:'未测得';
  const details=checks.map(view=>`${view.view}原图图线覆盖 ${percent(view.observedCoverage)}、模型可见棱线吻合 ${percent(view.visibleCoverage)}`);
  const closed=model.meshAudit?.closedOrientedTriangles;
  let level='低';
  if(closed&&model.assessment==='projection-matched')level='较高';
  else if(closed&&['ambiguous','outline-only','structure-uncertain'].includes(model.assessment))level='有限';
  const reason=level==='较高'?'两张投影已通过核对，隐藏结构仍可能有多解':
    model.assessment==='outline-only'?'仅外轮廓有证据，内部结构未确定':
    model.assessment==='ambiguous'?'存在多个符合两张投影的实体':
    '候选尚未通过两张投影的完整核对';
  return `可信度：${level}（${reason}）。${details.join('；')}${details.length?'。':''}图线覆盖率不是三维答案正确概率。`;
}
