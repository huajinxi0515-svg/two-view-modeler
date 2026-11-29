# 机械制图助手 V1.0

本目录是 two-view-modeler 的 V1.0 工作台。照片识别和几何计算在浏览器 Worker 中运行，复用 Replicad、Open CASCADE、正投影和 STEP 回读模块。

## 运行

在本目录使用 Node.js 22，执行 `npm ci`、`npm test` 和 `npm run build`。生产构建输出到 `materials/v1-release/dist`。

```powershell
npm run preview -- --port 4193 --strictPort --base /two-view-modeler/v1/
```

浏览器打开 [本机预览](http://127.0.0.1:4193/two-view-modeler/v1/)。运行 `npm run build:offline` 可生成同一工作台的独立 HTML，Chrome 或 Edge 双击打开即可。

## 使用

1. 上传整张题图，或分别上传主、俯、左视图。
2. 核对裁框和分类。用触摸、鼠标或键盘调整选区，至少确认同题的两个视图。
3. 生成模型，转动查看，切换候选和虚线。
4. 核对输入投影及差异，导出可用的 STEP 或 STL。系统明确标注由模型推导的视图和待复核的结果。

设备上未能支持的照片或零件会给出原因和返回调整入口。参见 [验收报告](ACCEPTANCE.md) 和 [Pages 工作流](../.github/workflows/mechanical-drawing-v1.yml)。
