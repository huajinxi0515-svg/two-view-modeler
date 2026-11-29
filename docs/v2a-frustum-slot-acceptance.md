# V2.0-A 第 54 页带切口圆台验收

本轮基于 V1.0 提交 `bcbe8fd`，在本地 `codex/mechanical-drawing-v2a` 独立工作树实施。原工作区 `codex/phase2-round1-bore-evidence` 中的 11 个已修改文件和 292 个未跟踪文件保留。本轮在本机验收，等待人工确认第 54 页后再开展第 55 页。

## 输入与建模依据

使用用户此前上传的第 54 页原始相机 JPEG，分辨率 810 × 1440，SHA-256 为 `6b162b65cd5475e8ca8596632cffe979fab8c4c19d23e30309f6a56ca1bbcebc`。检测主视图和俯视图后，原有分类确认和裁框编辑仍可使用。浏览器验证了直接采用自动裁框，以及调整裁框后重新识别两种操作。 [原图](../v1-source/materials/v2a/page54-original.jpg) · [自动识别](../v1-source/materials/v2a/edge/1440-detected.png) · [选区调整](../v1-source/materials/v2a/edge/1440-crop.png)

- 主视从八条连通的轮廓边获取底径、顶径、高度、槽壁和槽底。依据底边和槽壁建立局部坐标，记录原始像素和转换后的位置。断续中心线归为辅助观测。
- 俯视从角度分布充分的像素测量同心圆。内圆线较淡，局部对比增强的测量仍须有彩色印刷线支持。照片中主俯视测得底径像素差约 4.54%，各自用底径归一化，并以两视图各自测得的顶圆直径核对轮廓。
- 保持圆台轴向竖直，用 Replicad 1.2.1 和 Open CASCADE 构造解析圆台。主视图的 U 形外轮廓表明从顶部到槽底，在槽宽范围内沿前后方向没有挡住投影的实体，因此采用贯通平底槽。矩形刀具沿这个方向切除材料。
- 底径取 100 时，最终浏览器实测取圆台高度 84.24、顶径 47.89、槽中心位置 50.76、槽宽 25.94、槽深 46.18。手调这五项会重新生成几何与三视图。原图投影有差异时，界面标出差异，可以恢复识别值。 [手调对照](../v1-source/materials/v2a/edge/1440-manual.png) · [坐标和证据](../v1-source/materials/v2a/edge/1440-observations.json)

## 三视图和 STEP

- **主视图**给定轮廓通过，缺线 0、多线 0、显隐冲突 0，归一化边界误差 0.0030。
- **俯视图**口径外圆和内圆保留弧核对通过，保留弧采样点 49/49。实体补全 4 段可见线，包括 2 条槽壁线和 2 段槽底弧。图中原本用于补图的顶圆在切掉区域内不作为成品轮廓。
- **左视图**由同一个实体计算，包括槽底隐藏线。原题未提供完成的侧视图，对照教材答案仍待人工确认。
- **STEP**由模型导出，浏览器下载后独立回读得到 1 个有效闭合实体，归一化体积约 0.30454。导出前后的三视图均在 `1e-6` 容差内一致。STL 下载和文件结构检查通过。 [原图裁图、三维和三视图对照](../v1-source/materials/v2a/edge/1440-model.png) · [手机宽度效果](../v1-source/materials/v2a/chrome/390-model.png) · [STEP](../v1-source/materials/v2a/edge/1440-model.step) · [STL](../v1-source/materials/v2a/edge/1440-model.stl)

窄槽合成例最初在布尔构造后通过实体检查，STEP 回读却判为无效。对照试验确认，刀具的远端位置会影响交换结果。将远端移到圆台之外的更远处，保持实际切口边界和全部验收容差，复测通过。

## 测试

- `npm.cmd test` 196/196，其中原有 193 项包含 161 项原回归和既有专项。本轮新增 3 项，分别覆盖 U 形圆台实体、内圆缺失拦截、手动参数和几何检查。正方体和长方体沿用原有回归。 [自动测试日志](../v1-source/materials/v2a/unit.log)
- Edge 158 使用 Vite 生产构建。Chrome 156 使用离线 HTML。两者均在 1440 和 390 px 实测真实照片上传、选区调整、视图确认、模型旋转、缩放、三视图和双格式导出。桌面另外实测自动裁框直接建模及手调后恢复。 [Edge 数据](../v1-source/materials/v2a/edge/results.json) · [Chrome 数据](../v1-source/materials/v2a/chrome/results.json)
- V1.0 的真实 4-18 题图流程在 1440、1024、390、375 px 通过。覆盖分类、鼠标和触摸裁框、旋转、缩放、两候选与三视图联动、STEP 回读和 STL。 [工作台回归](../v1-source/materials/v1-release/qa/browser-results.json)

## 修改文件

- `v1-source/workbench/frustum-slot-photo.mjs` 测量 U 形轮廓、双圆、配准和证据核对。
- `v1-source/workbench/frustum-slot.mjs` 参数检查、解析圆台和布尔差集。
- `v1-source/workbench/reconstruct.mjs` 接入候选生成、精确实体检查和三视图。
- `v1-source/workbench/app.mjs` 与 `v1-source/workbench/template.html` 参数表单、重新生成、恢复、证据导出和部分投影标记。
- `v1-source/viewer.mjs` 支持可选的几何边和法线，用于显示圆台的真实结构边。
- `v1-source/workbench/product-markup.mjs` 独立验收版本标识。
- `v1-source/workbench/round-photo.test.mjs` 和 `v1-source/qa/v2a-browser.mjs` 自动几何与真实照片浏览器测试。
- `docs/v2a-frustum-slot-acceptance.md` 验收记录。

## 本地试用与待验收

用 Chrome 或 Edge 打开离线验收页，上传原图并确认主视和俯视即可生成。切口前后贯通的假设来自现有主视轮廓。正式验收还需教材已完成俯视、侧视答案的独立比对。实拍验证范围为这张原图，对其他拍摄角度和其它槽型的识别能力仍待核实。 [离线验收页](../v1-source/materials/v2a/机械制图助手-V2.0-A离线验收.html)
