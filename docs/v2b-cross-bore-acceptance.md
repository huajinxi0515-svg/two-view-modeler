# V2.0-B 第 55 页双孔回转体验收

在 V2.0-A 提交 `f5a7170` 上建立本地开发分支 `codex/mechanical-drawing-v2b`。使用用户原始照片第 55 页第 5-20 题。照片为 810 × 1440 的 JPEG，SHA-256 为 `4519c74bdaf94cc93a76fd19fb0ec19906ff40c957e5738b8b8333da1c7aefbf`。正式网站、本机原工作区的未提交文件和第 54 页的交付文件均保留。 [原始照片](../v1-source/materials/v2b/page55-original.jpg)

## 题形与证据

- **外部**采用等径圆柱。原题题干明确标注圆柱，主视外框是矩形，外圆与底径相符。表单可以分别修改上、下底半径，用户可据此构造外部圆台候选。
- **倒圆台孔**在主视有两条贯穿整个高度的斜虚线，俯视的内侧两圆分别印证大口、小口，轴向与主体同轴。大口在顶面，小口在底面。在真实解析圆柱上对倒圆台刀具做布尔差集。
- **方孔**主视为近似正方形的可见四边，题干指明前后贯通。方孔沿主视观察轴贯通，使用方形截面的长方体刀具二次切除。
- **图像与标定**整页低分辨率首扫时，部分贴近的笔画相连，导致俯视与页边被框在一起。高置信归位不足两张时，重新从较高分辨率的原图扫描一次，择取高置信归位更多的结果。内小圆在照片中的表观圆心偏移约 0.0224 个底径。借同图独立检测的中心线交点和外圆估算投影偏移，校正后小圆中心残差约 0.0030，保留原始像素与校正坐标。投影容差保持 0.018。 [自动裁图](../v1-source/materials/v2b/edge/1440-detected.png) · [识别证据](../v1-source/materials/v2b/edge/1440-observations.json)

底径为 100 时，自动识别值为主体高度 98.30，上、下底半径均为 50.00。内孔顶、底半径分别为 40.73 和 18.09，深 98.30。方孔宽 48.51、高 48.38，底面高 42.78，横向中心 49.08，贯通方向为前后。浏览器实测把方孔改成左右贯通后，模型与投影重新生成，界面提示主视差异，恢复照片识别值后再次通过核对。 [手动方向对照](../v1-source/materials/v2b/edge/1440-manual.png)

## 三视图与导出

- **主视图**核对了外框、方孔四条实线和内孔两条斜虚线。缺线 0、多线 0、显隐冲突 0，归一化轮廓误差约 0.0047。
- **俯视图**给定的三个同心圆全部核对通过。原图需补的两侧方孔交线由实体生成，合计 12 段，包括可见和隐藏直线及圆弧。
- **左视图**由同一实体生成，展示圆柱侧向边界的开口变化和孔内隐藏边。题图侧视处只有辅助基线和中心线，完整左视答案暂缺。需要完成图才能独立核验俯视补线和左视。
- **STEP**回读为 1 个有效闭合实体，体积约 0.40852。导出前后三个投影一致，归一化容差为 `1e-6`，原有体积差上限为 `1e-8`。STL 结构检查通过，包含 1846 个三角面。 [模型截图](../v1-source/materials/v2b/edge/1440-model-only.png) · [原图裁片与三视图对照](../v1-source/materials/v2b/edge/1440-model.png) · [STEP](../v1-source/materials/v2b/edge/1440-model.step) · [STL](../v1-source/materials/v2b/edge/1440-model.stl)

## 实际测试

- `npm.cmd test` 共 198 项通过，包含原有 161 项回归、V2.0-A 专项和本轮 2 项。新增测试验证双孔布尔、显隐、STEP 回读和缺失图线拦截。 [测试日志](../v1-source/materials/v2b/unit.log)
- Edge 使用本地生产预览，Chrome 使用离线单页。两者在 1440 和 390 px 实测第 55 页照片、自动归位、调整裁图、触控或鼠标旋转、缩放、三视图与双格式导出。桌面另测手动更改方向和恢复。 [Edge 记录](../v1-source/materials/v2b/edge/results.json) · [Chrome 记录](../v1-source/materials/v2b/chrome/results.json)
- 第 54 页真实原图回归使用 Edge 复测，在 1440 和 390 px 通过。V1.0 真实 4-18 题图在 1440、1024、390、375 px 通过候选切换、投影联动和导出。 [V2.0-A 回归](../v1-source/materials/v2a/v2a-regression/results.json) · [V1.0 回归](../v1-source/materials/v1-release/qa/browser-results.json)

## 修改文件

- `v1-source/workbench/cross-bore.mjs` 双孔参数检查和两次布尔切除。
- `v1-source/workbench/cross-bore-photo.mjs` 检测轮廓与隐藏边，测量圆口，比较输入投影。
- `v1-source/workbench/photo-rims.mjs` 复用第 54 页圆线拟合和来源映射。 `v1-source/workbench/frustum-slot-photo.mjs` 改为调用共享函数。
- `v1-source/workbench/sheet-ui.mjs` 在低归位率下从较高分辨率的原始照片重试一次。
- `v1-source/workbench/reconstruct.mjs` 接入现有产模、三视图和 STEP 回读。 `v1-source/workbench/app.mjs` 与 `v1-source/workbench/template.html` 接入参数调整和证据导出。 `v1-source/workbench/product-markup.mjs` 更新验收版本提示。
- `v1-source/workbench/round-photo.test.mjs` 和 `v1-source/qa/v2a-browser.mjs` 自动测试与两道真实题的浏览器复测。

用 Chrome 或 Edge 打开离线单页，上传第 55 页照片并确认自动归位的主、俯视。实拍范围限这张照片，其他拍摄条件的鲁棒性与补完图的人工对照待验收。 [离线工作台](../v1-source/materials/v2b/机械制图助手-V2.0-B离线验收.html)
