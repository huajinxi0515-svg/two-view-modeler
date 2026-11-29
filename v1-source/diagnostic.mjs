import {readManualLines} from './manual-lines.mjs';
export const diagnosticSchema = 'two-view-modeler/diagnostic@1';
const maxPackageBytes = 96 * 1024 * 1024;

export function encodePhoto(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

function inRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export async function readDiagnostic(file) {
  if (file.size > maxPackageBytes) throw new Error('诊断包超过 96 MB。');
  const data = JSON.parse(await file.text());
  if (data?.schema !== diagnosticSchema || data.inputs?.length !== 2)
    throw new Error('请选择本网站导出的双视图诊断包。');
  const {alignment} = data;
  if (!inRange(alignment?.scale, .94, 1.06) || !inRange(alignment?.offset, -.04, .04))
    throw new Error('对齐参数超出支持范围。');
  const inputs = ['front', 'top'].map((view, index) => {
    const item = data.inputs[index];
    const {crop, rotation, settings, photo} = item ?? {};
    if (item?.view !== view || ![0, 90, 180, 270].includes(rotation) ||
        !inRange(crop?.x, 0, 1) || !inRange(crop?.y, 0, 1) ||
        !inRange(crop?.w, .07, 1 - crop.x + 1e-8) ||
        !inRange(crop?.h, .07, 1 - crop.y + 1e-8) ||
        !inRange(settings?.tilt, -20, 20) || !inRange(settings?.perspective, -25, 25) ||
        !inRange(settings?.threshold, 60, 225))
      throw new Error('视图参数无效。');
    if (typeof photo?.base64 !== 'string' || !photo.base64 ||
        typeof photo.type !== 'string' || !/^image\/[a-z0-9.+-]+$/i.test(photo.type))
      throw new Error('诊断包缺少有效图片。');
    const bytes = Uint8Array.from(atob(photo.base64), char => char.charCodeAt(0));
    return {
      crop, rotation, settings, sharedCrop:item.sharedCrop===true,
      photo: new Blob([bytes], {type: photo.type}),
      name: typeof photo.name === 'string' ? photo.name : '',
      provenance: photo.provenance === 'uploaded-bytes' ? photo.provenance : 'derived-or-unknown'
    };
  });
  const manualLines=readManualLines(data.manualLines);
  return {inputs, alignment,...(manualLines.length?{manualLines}:{})};
}
