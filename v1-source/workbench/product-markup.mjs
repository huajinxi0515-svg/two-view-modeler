export function productMarkup(html,runtime='<script type="module" src="./product-entry.mjs"></script>'){
  return html.replace('<title>两视图机械制图工作台</title>',
    '<title>机械制图助手</title><meta name="description" content="上传机械制图题图，确认正投影视图，生成并核对三维模型。">')
    .replace('<body>','<body class="cad-product" data-v1-step="1">')
    .replace('<header><h1>两视图机械制图工作台</h1><!-- WORKBENCH_NAV --></header>',`
      <header class="product-bar">
        <a class="brand" href="#v1-top" aria-label="回到工作台顶部">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="m16 4 11 6.5v11L16 28 5 21.5v-11L16 4Zm0 12L5 10.5M16 16l11-5.5M16 16v12"/><path d="m11 8 11 6"/></svg>
          <span>机械制图助手</span>
        </a>
        <div class="product-links"><a href="#product-help">使用帮助</a><span>V2.0-B</span></div>
      </header>
      <nav class="product-steps" aria-label="建模流程">
        <ol>
          <li><button type="button" data-v1-step="1" aria-current="step"><span>1</span>上传题目</button></li>
          <li><button type="button" data-v1-step="2" disabled><span>2</span>视图分类</button></li>
          <li><button type="button" data-v1-step="3" disabled><span>3</span>三维建模</button></li>
          <li><button type="button" data-v1-step="4" disabled><span>4</span>检查导出</button></li>
        </ol>
      </nav>
      <div class="product-heading">
        <h1 tabindex="-1">上传题目</h1>
        <p id="v1-description">选择题图后，自动检测其中的机械图形与辅助区域。</p>
      </div>
      <div class="intake-modes" aria-label="上传方式">
        <button type="button" id="v1-sheet" aria-pressed="true">整张题图</button>
        <button type="button" id="v1-separate" aria-pressed="false">独立视图</button>
      </div>
    `)
    .replace('<main>','<main id="v1-top">')
    .replace('<div class="sheet-controls">',`
      <div class="upload-zone" id="v1-drop">
        <div class="upload-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17H5a4 4 0 0 1 0-8h1a6 6 0 0 1 11.6-1.4A4.8 4.8 0 0 1 19 17h-2M12 20v-9m-3.5 3.5L12 11l3.5 3.5"/></svg></div>
        <h3>拖入或选择题目照片</h3><p>JPEG、PNG 等浏览器支持的图片</p>
      <div class="sheet-controls">
    `)
    .replace('<label>投影布置',`</div></div><div class="sheet-controls scan-options"><label>投影布置`)
    .replace('<div class="workspace">',`
      <aside class="capture-guide" aria-labelledby="capture-guide-title">
        <div class="guide-plate" aria-hidden="true">
          <svg viewBox="0 0 250 130"><path d="m48 91 52-31 53 31-53 30-52-30Z M48 91V55l52-31 26 15v18l27 16v18 M100 121V86 M48 55l52 31 53-31 M126 57l-26 15v14 M126 39l-26 15-26-15 M100 54v18"/><path class="guide-axis" d="M40 105h128M100 12v115M155 21h53v40h-53 M168 21v21h18V21 M181 80l22 11-22 11-22-11 22-11Z"/></svg>
        </div>
        <h2 id="capture-guide-title">拍好一张题图</h2>
        <ul><li>让题图正对镜头，减少倾斜和阴影。</li><li>保留图形边界、实线和虚线。</li><li>一页有多题时，只选择同一小题的视图。</li></ul>
      </aside>
      <div class="workspace">
    `)
    .replace('<section class="panel" aria-labelledby="model-title">','<section class="panel model-panel" aria-labelledby="model-title">')
    .replace('<p id="candidate-status" role="status"></p>','<p id="candidate-status" role="status"></p><p id="v1-projection-result" hidden></p>')
    .replace('id="selection-overlay" aria-label="可编辑选区"','id="selection-overlay" tabindex="0" aria-label="可编辑选区。方向键移动，Shift 加方向键缩放，Alt 加快调整"')
    .replace('<section class="panel toolbar"',`
      <div class="v1-nextbar" id="v1-nextbar">
        <div><strong>核对已选视图</strong><ul id="v1-view-checklist" aria-label="已准备的视图"></ul>
          <p id="v1-confirm-help" role="status">请先准备至少两个视图。</p></div>
        <label><input id="v1-confirmation" type="checkbox" aria-describedby="v1-confirm-help" disabled>这些视图属于同一小题</label>
      </div>
      <div class="v1-forward"><button id="v1-back" type="button">上一步</button><button id="v1-next" class="primary" type="button" disabled>下一步</button></div>
      <section class="panel toolbar"`)
    .replace('<details class="notice"><summary>第三方许可证',`
      <section class="product-help" id="product-help">
        <details><summary>使用帮助与支持范围</summary>
          <p>尽量正拍单个小题并保留完整边界。识别后核对每个选区，独立上传时可直接指定视图。</p>
          <p>适用于常见棱柱、阶梯、槽和部分旋转体。相贯线、复杂曲面及证据不足的孔深可能无法重建。缺少的输入视图会明确标为由实体推导。</p>
        </details>
        <span>照片在当前浏览器处理</span>
      </section>
      <details class="notice licenses"><summary>第三方许可证`)
    .replace('<!-- WORKBENCH_RUNTIME -->',()=>runtime);
}

