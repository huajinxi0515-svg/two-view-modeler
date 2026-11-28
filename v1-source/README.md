# 机械制图助手 V1.0

本目录是当前两视图机械制图工作台的浏览器生产入口。照片和手动编辑在浏览器处理，复用现有视图检测、图线识别、候选求解、回投影和 STEP 回读验证。

## 本地预览

使用 Node.js 22 和 npm。在本目录执行 `npm ci` 安装锁定依赖，再运行 `node qa/build-v1.mjs`。产物在 `materials/v1-release/dist`，需要通过普通静态 HTTP 服务器访问。Vite 也可直接预览。

```powershell
npx vite preview --outDir materials/v1-release/dist
```

## GitHub Pages

- 交付分支推送只构建可下载的生产产物。流程不会部署到主站。
- 要在现有 Pages 下审核，先合入源文件，再由管理员把 Pages 的 Source 设置为 GitHub Actions。从 main 手动选择 `preview`。旧入口的 HTML 和资源路径沿用，V1 在 `/two-view-modeler/v1/`。
- 预览验收后再手动选择 `release`。这会把 V1 发布到站点根路径，旧入口保留在 `/two-view-modeler/legacy/`。
- 构建使用相对 Vite 基路径，根路径和子路径采用同一产物。所有依赖包含在站点资源中。

## 使用范围

上传整张题图或独立视图，核对裁框和归属，确认来自同一小题后生成候选。通过实体写读和必要检查的候选提供 STEP。合格闭合网格可导出 STL。结果面板把核对通过的输入、显隐差异和由实体推导的视图区分显示。部分旋转体受输入证据约束。复杂曲面、相贯结构和无法确认的孔深仍需补图或人工复核。
