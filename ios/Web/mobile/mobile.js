/* =============================================================================
   豆剧手机版 · L2 移动增强层（JS）
   由网关在手机 UA 访问时注入。桌面访问不注入，原程序完全不受影响。
   设计原则：
     1. 只"补充"不"接管"——尽量复用原程序的 DOM 与事件，不硬编码路由
     2. 任何模块失败都不能影响其他模块（每个模块独立 try/catch）
     3. 不引入任何第三方库（零依赖，首屏快）
   ========================================================================== */
(function () {
  'use strict';

  if (window.__DJ_MOBILE__) return;
  window.__DJ_MOBILE__ = true;

  var VERSION = '1.1.0';
  var API = '/api/v1';
  var isCanvasPage = function () { return /\/canvas(\/|$|\?)/.test(location.pathname); };

  /* ADR-005：当前页主操作的语义选择器映射表。
     选择器优先，文案只在选择器全部落空时兜底（不再用 findClickable 当首选）。
     前端改文案不影响命中；改结构时只改这张表。 */
  var ACTION_MAP = [
    {
      when: /^\/film\//,
      sels: ['.script-sub-block .row.gap .el-button--primary', '.script-sub-block .el-button--primary'],
      fallback: ['生成剧本', '一键成片'],
    },
    {
      when: /^\/free-create/,
      sels: ['.free-create-page .generate-btn', '.free-create-page .input-panel .el-button--primary'],
      fallback: ['生成图片', '生成视频'],
    },
    {
      when: /^\/$|^\/drama\//,
      sels: ['.page-toolbar .list-bar-right .el-button--primary', '.empty-actions .el-button--primary'],
      fallback: ['新建项目', '新建短剧项目'],
    },
  ];

  // 一键停用（出问题时在控制台执行 localStorage.dj_mobile_off=1 并刷新）
  if (localStorage.getItem('dj_mobile_off') === '1') {
    console.warn('[豆剧手机版] 已按 localStorage 开关停用');
    return;
  }

  var dj = {
    version: VERSION,
    toast: toast,
    api: api,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
  };
  window.dj = dj;

  /* ---------------------------------------------------------------- 工具 */
  function api(path, opt) {
    opt = opt || {};
    return fetch(API + path, {
      method: opt.method || 'GET',
      headers: Object.assign({ 'Content-Type': 'application/json' }, opt.headers || {}),
      body: opt.body ? JSON.stringify(opt.body) : undefined,
      credentials: 'same-origin',
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok || (j && j.success === false)) {
          var msg = (j && j.error && j.error.message) || ('请求失败 (' + r.status + ')');
          var err = new Error(msg);
          err.code = j && j.error && j.error.code;
          throw err;
        }
        return j ? j.data : null;
      });
    });
  }

  var toastEl = null;
  var toastTimer = null;
  function toast(msg, ms) {
    try {
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.className = 'dj-toast';
        document.body.appendChild(toastEl);
      }
      toastEl.textContent = String(msg);
      toastEl.classList.add('is-show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { toastEl.classList.remove('is-show'); }, ms || 2200);
    } catch (e) { console.warn(e); }
  }

  /** 在页面里按文字找「真正可点」的元素并点击（不硬编码路由，路由变了也能命中）
   *  修复：旧版命中顺序第 1 个是侧栏分组标题 <div class="sb-section">素材库</div>，
   *  它不是链接，点它毫无反应，还挡住了后面的 <a href="/media-library">媒体素材库</a>。
   *  现在：排除纯标题、过滤不可见元素，并按「精确匹配 > 更靠前的别名 > 有 href > 在屏内」打分取最优。
   */
  function findClickable(labels) {
    var all = document.querySelectorAll('a[href], button, li, [role="menuitem"], .el-menu-item');
    var best = null, bestScore = -1;
    var vw = window.innerWidth, vh = window.innerHeight;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      // 侧栏分组标题 / 页面小标题不是入口，点了没用
      if (el.closest && el.closest('.sb-section, .section-title, .el-menu-item-group__title')) continue;
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (!t || t.length > 20) continue;
      var match = -1, exact = false;
      for (var k = 0; k < labels.length; k++) {
        var want = labels[k].replace(/\s+/g, '');
        if (t === want) { match = k; exact = true; break; }
        if (match < 0 && t.indexOf(want) === 0) match = k;
      }
      if (match < 0) continue;
      var b = el.getBoundingClientRect();
      var cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || b.width <= 0 || b.height <= 0) continue;
      var score = 0;
      if (exact) score += 100;
      score += (labels.length - match) * 10;
      if (el.tagName === 'A' && el.getAttribute('href')) score += 40;
      if (b.right > 0 && b.left < vw && b.bottom > 0 && b.top < vh) score += 20;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  function clickByText(labels) {
    var el = findClickable(labels);
    if (el) { el.click(); return true; }
    return false;
  }

  /* ---------------------------------------------------------------- M1 视口 */
  function fixViewport() {
    try {
      var meta = document.querySelector('meta[name="viewport"]');
      if (meta) {
        var c = meta.getAttribute('content') || '';
        if (!/viewport-fit/.test(c)) meta.setAttribute('content', c + ', viewport-fit=cover');
      } else {
        var m = document.createElement('meta');
        m.name = 'viewport';
        m.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
        document.head.appendChild(m);
      }
      // 100vh 在 iOS 不准，改用 --dj-vh
      var setVh = function () {
        document.documentElement.style.setProperty('--dj-vh', (window.innerHeight * 0.01) + 'px');
      };
      setVh();
      window.addEventListener('resize', setVh, { passive: true });
      if (window.visualViewport) window.visualViewport.addEventListener('resize', setVh, { passive: true });
    } catch (e) { console.warn('[dj] viewport', e); }
  }

  /* ---------------------------------------------------------------- M1b 窄屏布局修正 */
  function injectMobileCss() {
    try {
      if (document.getElementById('dj-mobile-css')) return;
      var st = document.createElement('style');
      st.id = 'dj-mobile-css';
      st.textContent = [
        '@media (max-width: 900px) {',
        /* 顶栏：允许换行，分集选择器缩窄，避免按钮互相叠压 */
        '  .app-header-inner { flex-wrap: wrap !important; height: auto !important; min-height: var(--toolbar-height); padding: 8px 12px !important; row-gap: 8px; }',
        '  .app-header-spacer { display: none !important; }',
        '  .app-header-nav { min-width: 0; flex: 1 1 auto; }',
        '  .app-header-actions { flex-wrap: wrap; }',
        '  .header-episode-select { width: 120px !important; }',
        '  .crumb-link, .crumb-current { max-width: 110px; }',
        /* 分镜卡：桌面横排多列在手机上挤爆，改纵向堆叠 */
        '  .storyboard-row { flex-direction: column !important; }',
        '  .sb-panel { width: 100%; padding-bottom: 10px !important; border-right: none !important; border-bottom: 1px solid rgba(255,255,255,.06); }',
        '  .sb-panel:last-child { border-bottom: none; }',
        /* 按钮组/下拉组：放不下就换行，不许文字叠字 */
        '  .sb-image-actions, .sb-video-actions, .sb-fl-slot-actions, .sb-narration-actions, .sb-empty-actions, .sb-ctrl-bar { flex-wrap: wrap !important; }',
        '  .sb-script-row.sb-script-selects { flex-wrap: wrap !important; }',
        '  .sb-select { min-width: 132px; flex: 1 1 132px; }',
        '  .sb-fl-dual { flex-direction: column !important; }',
        '  .sb-image-actions .el-button, .sb-video-actions .el-button { margin-left: 0 !important; }',
        /* ── 触控舒适度微调（Material 48dp 目标 / Nielsen 反馈与容错）── */
        '  .el-button { min-height: 46px; }',
        '  .el-button--small { min-height: 44px; padding: 10px 12px; }',
        '  .el-button.is-circle, .el-button.is-text, .el-button.is-link, .el-button-group .el-button, .sb-ctrl-delete { min-width: 44px; }',
        '  .view-toggle button, .project-more, .bar-btn { min-width: 44px; min-height: 44px; }',
        '  .el-input-number__increase, .el-input-number__decrease { width: 44px; }',
        '  .el-switch { padding: 10px 4px; }',
        '  .el-checkbox { padding: 8px 2px; }',
        '  .el-checkbox__inner { width: 18px; height: 18px; }',
        '  .el-select-dropdown__item { min-height: 44px; line-height: 44px; }',
        '  .el-dropdown-menu__item { min-height: 44px; line-height: 44px; }',
        '  .list-bar-right { padding-right: 10px; }',
        '  .el-message-box__btns .el-button { min-width: 96px; min-height: 46px; }',
        '  .el-button:active { transform: scale(.985); opacity: .9; }',
        '  .dj-fab-menu, .dj-canvas-fab { width: 52px; height: 52px; }',
        /* 中台自由创作：380px 固定输入面板 + 28px 边距超出 392dp 屏宽 → 单列全宽 */
        '  .free-create-page > .create-layout { flex-direction: column !important; padding: 14px 12px 48px !important; gap: 14px !important; }',
        '  .free-create-page .input-panel { width: 100% !important; flex-shrink: 1 !important; box-sizing: border-box !important; }',
        '  .free-create-page .result-panel { width: 100% !important; min-height: 240px !important; box-sizing: border-box !important; }',
        '  .free-create-page .form-row { flex-wrap: wrap !important; }',
        '  .free-create-page .result-grid { grid-template-columns: 1fr 1fr !important; gap: 14px !important; }',
        '}'
      ].join('\n');
      document.head.appendChild(st);
    } catch (e) { console.warn('[dj] mobile css', e); }
  }

  /* ---------------------------------------------------------------- M2 媒体地址兜底 */
  function fixMediaUrls() {
    try {
      var re = /https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/g;
      var origin = location.origin;
      var fix = function (el, attr) {
        var v = el.getAttribute(attr);
        if (v && re.test(v)) { re.lastIndex = 0; el.setAttribute(attr, v.replace(re, origin)); }
        re.lastIndex = 0;
      };
      var scan = function (root) {
        (root.querySelectorAll ? root.querySelectorAll('img[src],video[src],source[src],img[srcset],video[poster]') : [])
          .forEach(function (el) {
            fix(el, 'src'); fix(el, 'srcset'); fix(el, 'poster');
          });
        if (root.querySelectorAll) {
          // 旧版只处理 5679（旧豆剧后端端口）；最优版中台端口会避让，改为任意本地端口
          root.querySelectorAll('[style*="localhost:"],[style*="127.0.0.1:"]').forEach(function (el) {
            el.setAttribute('style', (el.getAttribute('style') || '').replace(re, origin));
            re.lastIndex = 0;
          });
        }
      };
      scan(document);
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          if (muts[i].type === 'attributes') fix(muts[i].target, muts[i].attributeName);
          else muts[i].addedNodes.forEach(function (n) { if (n.nodeType === 1) scan(n); });
        }
      });
      mo.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['src', 'srcset', 'poster', 'style'],
      });
      // 全局给 fetch 兜底：万一有接口返回绝对 localhost 地址
      var rawFetch = window.fetch;
      window.fetch = function () {
        return rawFetch.apply(this, arguments).then(function (res) {
          var ct = res.headers.get('content-type') || '';
          if (!/json/.test(ct)) return res;
          var clone = res.clone();
          return clone.json().then(function (j) {
            if (!j || typeof j !== 'object') return res;
            var changed = false;
            var walk = function (o) {
              if (!o || typeof o !== 'object') return;
              Object.keys(o).forEach(function (k) {
                var v = o[k];
                if (typeof v === 'string' && re.test(v)) { re.lastIndex = 0; o[k] = v.replace(re, origin); changed = true; }
                else if (v && typeof v === 'object') walk(v);
                re.lastIndex = 0;
              });
            };
            walk(j);
            if (!changed) return res;
            return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: res.headers });
          }).catch(function () { return res; });
        });
      };
    } catch (e) { console.warn('[dj] media', e); }
  }

  /* ---------------------------------------------------------------- M3 底部导航 */
  var TABS = [
    {
      key: 'projects', label: '项目',
      icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      labels: ['我的项目', '项目'],
    },
    {
      key: 'assets', label: '素材',
      icon: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
      labels: ['媒体素材库', '素材库'],
    },
    {
      key: 'canvas', label: '画布',
      icon: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 21l3-3h7a2 2 0 0 0 2-2"/><path d="M8 12l3-3 2.5 2.5L17 8"/>',
      labels: [],
    },
    {
      key: 'hub', label: '中台',
      icon: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
      labels: [],
    },
    {
      key: 'config', label: '配置',
      icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      labels: ['AI 配置', 'AI配置', '配置'],
    },
    {
      key: 'more', label: '更多',
      icon: '<circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/><circle cx="5" cy="12" r="1.6"/>',
      labels: [],
    },
  ];

  var tabbarEl = null;

  function activeKey() {
    var p = location.pathname;
    if (/^\/tools\/mbhb/.test(p)) return 'canvas';
    if (/^\/free-create/.test(p)) return 'hub';
    if (/^\/(media-library|media)/.test(p)) return 'assets';
    if (/^\/ai-config/.test(p)) return 'config';
    if (p === '/' || /^\/drama\//.test(p)) return 'projects';
    return '';
  }

  function buildTabbar() {
    try {
      if (tabbarEl) return;
      tabbarEl = document.createElement('nav');
      tabbarEl.className = 'dj-tabbar';
      TABS.forEach(function (t) {
        var b = document.createElement('button');
        b.className = 'dj-tabbar__item';
        b.type = 'button';
        b.dataset.key = t.key;
        b.setAttribute('aria-label', t.label);
        b.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' +
          t.icon + '</svg><span>' + t.label + '</span>';
        b.addEventListener('click', function () { onTab(t); }, { passive: true });
        tabbarEl.appendChild(b);
      });
      document.body.appendChild(tabbarEl);
      updateTabbarState();
    } catch (e) { console.warn('[dj] tabbar', e); }
  }

  function updateTabbarState() {
    if (!tabbarEl) return;
    var k = activeKey();
    Array.prototype.forEach.call(tabbarEl.children, function (b) {
      b.classList.toggle('is-active', b.dataset.key === k);
    });
    // 画布页隐藏
    document.body.classList.toggle('dj-canvas', isCanvasPage());
  }

  function routeFor(key) {
    return key === 'assets' ? '/media-library'
      : key === 'config' ? '/ai-config'
      : key === 'hub' ? '/free-create'
      : key === 'canvas' ? '/'
      : '/';
  }

  function onTab(t) { if(t.key==='canvas') return window.openDoujuCanvas();
    closeDrawer();
    if (t.key === 'more') { openDrawer(); return; }
    if (t.key === activeKey()) {
      // 已在当前页：回到顶部
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    var before = location.pathname;
    var clicked = clickByText(t.labels);
    if (!clicked) {
      // 找不到入口：直接跳路由
      location.assign(routeFor(t.key));
    } else {
      // ★ 双保险：点到「看起来能点其实没反应」的标题时，仍要保证导航真的发生
      setTimeout(function () {
        if (location.pathname === before) location.assign(routeFor(t.key));
      }, 320);
    }
    setTimeout(updateTabbarState, 400);
  }

  /* ---------------------------------------------------------------- 抽屉 */
  var scrimEl = null;
  function ensureScrim() {
    if (scrimEl) return;
    scrimEl = document.createElement('div');
    scrimEl.className = 'dj-scrim';
    scrimEl.addEventListener('click', closeDrawer, { passive: true });
    document.body.appendChild(scrimEl);
  }
  function openDrawer() {
    ensureScrim();
    document.body.classList.add('dj-drawer');
  }
  function closeDrawer() {
    document.body.classList.remove('dj-drawer');
  }

  /* ---------------------------------------------------------------- M4 表格 → 卡片 */
  function enhanceTables() {
    try {
      var run = function () {
        document.querySelectorAll('.el-table').forEach(function (tb) {
          var ths = tb.querySelectorAll('.el-table__header-wrapper th');
          if (!ths.length) return;
          var labels = Array.prototype.map.call(ths, function (th) {
            return (th.textContent || '').replace(/\s+/g, '').slice(0, 8);
          });
          tb.querySelectorAll('.el-table__body tr').forEach(function (tr) {
            Array.prototype.forEach.call(tr.children, function (td, i) {
              if (labels[i] && !td.getAttribute('data-dj-label')) td.setAttribute('data-dj-label', labels[i]);
            });
          });
        });
      };
      run();
      var timer = null;
      new MutationObserver(function () {
        clearTimeout(timer);
        timer = setTimeout(run, 300);
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) { console.warn('[dj] table', e); }
  }

  /* ---------------------------------------------------------------- M5 iOS 补丁 */
  function iosPatches() {
    try {
      var apply = function (root) {
        (root.querySelectorAll ? root.querySelectorAll('video') : []).forEach(function (v) {
          v.setAttribute('playsinline', '');
          v.setAttribute('webkit-playsinline', '');
          v.setAttribute('preload', 'metadata');
          if (!v.hasAttribute('controls')) v.setAttribute('controls', '');
        });
      };
      apply(document);
      new MutationObserver(function (muts) {
        muts.forEach(function (m) {
          m.addedNodes.forEach(function (n) { if (n.nodeType === 1) apply(n); });
        });
      }).observe(document.body, { childList: true, subtree: true });
    } catch (e) { console.warn('[dj] ios', e); }
  }

  /* ---------------------------------------------------------------- M7 画布容器修正 */
  function canvasPatch() {
    if (!isCanvasPage()) return;
    try {
      document.body.classList.add('dj-canvas');

      // ★ 画布页的 .canvas-sidebar（240px）会把画布挤成 150px，
      //   CSS 已把它改成抽屉；这里补一个唤出按钮 + 遮罩。
      if (!document.querySelector('.dj-canvas-fab')) {
        var scrim = document.createElement('div');
        scrim.className = 'dj-canvas-scrim';
        scrim.addEventListener('click', function () { document.body.classList.remove('dj-canvas-panel'); }, { passive: true });
        document.body.appendChild(scrim);

        var fab = document.createElement('button');
        fab.className = 'dj-canvas-fab';
        fab.setAttribute('aria-label', '素材面板');
        fab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
          '<rect x="3" y="3" width="7" height="18" rx="1.5"/><path d="M14 8h7M14 12h7M14 16h5"/></svg>';
        fab.addEventListener('click', function () {
          document.body.classList.toggle('dj-canvas-panel');
        }, { passive: true });
        document.body.appendChild(fab);
      }

      var fix = function () {
        var vf = document.querySelector('.vue-flow, .dj-canvas-stage');
        if (vf) {
          vf.style.touchAction = 'none';
          document.documentElement.style.setProperty('--vf-line', '2px');
        }
        // 兜底：万一 CSS 没生效，直接内联把宽度拉满
        var main = document.querySelector('.canvas-main');
        if (main) { main.style.width = '100vw'; main.style.height = '100dvh'; }
      };
      fix();
      setTimeout(fix, 500);
      setTimeout(fix, 1500);

      // ★ 画布是 SPA 异步渲染的，boot 时可能还没有 .vue-flow。
      //   这里轮询等待它就绪再绑手势（最多 10 秒），否则手势永远绑不上。
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        if (bindCanvasGestures() || tries > 20) clearInterval(timer);
      }, 500);
      bindCanvasGestures();
    } catch (e) { console.warn('[dj] canvas', e); }
  }

  /**
   * ★ 画布手势接管（B1 先测后改的实测结论）
   *
   * 实测发现（Playwright + CDP，见 logs/canvas-test.json）：
   *   - 桌面画布 .vue-flow__pane 带 .selection 类 → 空白拖动是「框选」，panOnDrag 关闭
   *   - 但「滚轮」能平移（panOnScroll=true）、「ctrl+滚轮」能缩放、「节点长按拖动」原生可用
   *   - 手机没有滚轮/右键 → 单指平移与双指缩放天然缺失（FR-31/32 会失败）
   *
   * 解法：不重写引擎，而是把手势「翻译」成 wheel 事件，
   *       完全走 Vue Flow 自己的逻辑 → viewport 状态永远同步，不会被覆盖。
   *       单指拖动 → wheel(deltaX/deltaY)
   *       双指捏合 → ctrl+wheel（Vue Flow 的缩放通道）
   */
  function bindCanvasGestures() {
    var stage = document.querySelector('.vue-flow');
    var pane = document.querySelector('.vue-flow__pane');
    if (!stage || !pane) return false;               // 还没渲染好，调用方继续重试
    if (stage.dataset.djGesture === '1') return true;  // 已绑定
    stage.dataset.djGesture = '1';

    var INTERACTIVE = '.vue-flow__node, .vue-flow__handle, .vue-flow__controls, .vue-flow__minimap, .vue-flow__panel';

    function isInteractive(target) {
      return !!(target && target.closest && target.closest(INTERACTIVE));
    }
    function pt(t) { return { x: t.clientX, y: t.clientY }; }
    function dist(touches) {
      var dx = touches[0].clientX - touches[1].clientX;
      var dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    }
    function center(touches) {
      return { x: (touches[0].clientX + touches[1].clientX) / 2, y: (touches[0].clientY + touches[1].clientY) / 2 };
    }
    function emitWheel(deltaX, deltaY, withCtrl, pos) {
      try {
        pane.dispatchEvent(new WheelEvent('wheel', {
          deltaX: deltaX, deltaY: deltaY, ctrlKey: !!withCtrl,
          bubbles: true, cancelable: true,
          clientX: (pos && pos.x) || 195, clientY: (pos && pos.y) || 420,
        }));
      } catch (e) { /* 老浏览器忽略 */ }
    }

    var mode = null;      // 'pan' | 'pinch'
    var last = null;
    var lastDist = 0;
    var pinchCenter = null;
    // 实测换算系数：wheel deltaX=-40 → 画布 x 增 20，故需 ×2 才跟手
    var PAN_K = 2;
    var PINCH_K = 95;   // 实测每 120 单位 ≈ ×1.35，95 更接近手指实际开合幅度

    // ★ 必须用捕获阶段 + 挂 document：
    //   Vue Flow 会在 pane 上处理 touch 并阻止冒泡，挂在 .vue-flow 上的冒泡监听收不到。
    function inCanvas(target) {
      return !!(target && target.closest && target.closest('.vue-flow'));
    }

    document.addEventListener('touchstart', function (e) {
      if (!isCanvasPage()) { mode = null; return; }
      if (!inCanvas(e.target)) return;
      // ★ 双指捏合无条件接管：即使两指落在节点上也应缩放（符合直觉，FR-32）。
      //   单指才需要排除节点，否则会把「拖节点」抢成「拖画布」（FR-33）。
      if (e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        mode = 'pinch';
        lastDist = dist(e.touches);
        pinchCenter = center(e.touches);   // 固定中心，避免每次围绕新点缩放导致画面漂移
        return;
      }
      if (isInteractive(e.target)) { mode = null; return; }
      // ★ 关键：空白区手势由我们独占。
      //   实测发现「触摸手势进行中，Vue Flow 会忽略合成的 wheel」，
      //   所以必须先阻止 Vue Flow 收到 touchstart（否则它进入自己的手势状态，
      //   我们随后派发的 wheel 就无效）。节点/控件不受影响，仍走原生拖动。
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (e.touches.length === 1) { mode = 'pan'; last = pt(e.touches[0]); }
      else { mode = null; }
    }, { passive: false, capture: true });

    document.addEventListener('touchmove', function (e) {
      if (!isCanvasPage()) { mode = null; return; }
      if (!mode) return;
      if (!inCanvas(e.target) && mode !== 'pinch') return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (mode === 'pan' && e.touches.length === 1) {
        var p = pt(e.touches[0]);
        var dx = p.x - last.x;
        var dy = p.y - last.y;
        if (Math.abs(dx) < 0.8 && Math.abs(dy) < 0.8) return;
        if (e.cancelable) e.preventDefault();
        emitWheel(-dx * PAN_K, -dy * PAN_K, false, p);
        last = p;
      } else if (mode === 'pinch' && e.touches.length === 2) {
        var d = dist(e.touches);
        if (lastDist > 0 && d > 0) {
          var ratio = d / lastDist;
          if (Math.abs(ratio - 1) > 0.008) {
            if (e.cancelable) e.preventDefault();
            emitWheel(0, -(ratio - 1) * PINCH_K, true, pinchCenter || center(e.touches));
            lastDist = d;
          }
        }
      }
    }, { passive: false, capture: true });

    document.addEventListener('touchend', function (e) {
      if (!inCanvas(e.target)) return;
      if (e.touches.length === 0) { mode = null; last = null; pinchCenter = null; }
      else if (e.touches.length === 1) { mode = 'pan'; last = pt(e.touches[0]); }
      else if (e.touches.length === 2) { mode = 'pinch'; lastDist = dist(e.touches); }
    }, { passive: true, capture: true });

    document.addEventListener('touchcancel', function (e) {
      if (inCanvas(e.target)) mode = null;
    }, { passive: true, capture: true });

    // ★ 触摸会派生 pointer 事件：只拦 touch 不够，Vue Flow 仍会通过 pointer 进入拖拽态，
    //   从而忽略我们派发的 wheel。空白区把 pointer 也一并拦下。
    ['pointerdown', 'pointermove'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        if (!isCanvasPage() || !inCanvas(e.target)) return;
        if (isInteractive(e.target)) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
      }, { passive: false, capture: true });
    });

    console.log('[豆剧手机版] 画布手势已接管（wheel 翻译模式）');
    return true;
  }

  /* ---------------------------------------------------------------- M9 断网提示 */
  var offlineEl = null;
  function networkWatch() {
    try {
      offlineEl = document.createElement('div');
      offlineEl.className = 'dj-offline';
      offlineEl.textContent = '⚠️ 服务无响应，正在重试…';
      document.body.appendChild(offlineEl);

      var wasOffline = false;
      var checkedOnce = false;
      var setState = function (online) {
        if (!checkedOnce) { checkedOnce = true; wasOffline = !online; }
        if (online === !wasOffline) return;
        wasOffline = !online;
        offlineEl.classList.toggle('is-show', !online);
        // 恢复只说服务已响应，不再误报"与电脑连接已恢复"
        if (online) toast('服务已恢复');
      };

      var check = function () {
        fetch('/health', { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) { setState(!!(j && j.status === 'ok')); })
          .catch(function () { setState(false); });
      };
      window.addEventListener('online', check, { passive: true });
      window.addEventListener('offline', function () { setState(false); }, { passive: true });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
      setInterval(check, 15000);
      setTimeout(check, 3000);
    } catch (e) { console.warn('[dj] net', e); }
  }

  /* ---------------------------------------------------------------- M10 主操作随行键 */
  /**
   * 主按钮滚出视野时才浮出右下 48dp 陶土胶囊；点一下等于点原按钮。
   * 定位走 ACTION_MAP 的语义选择器，文案只做最后兜底（ADR-005）。
   * 不隐藏、不搬动原按钮，页面布局零变化。
   */
  var followEl = null;
  var followTarget = null;
  var followSpec = null;

  function resolveAction() {
    var path = location.pathname;
    var spec = null;
    for (var i = 0; i < ACTION_MAP.length; i++) {
      if (ACTION_MAP[i].when.test(path)) { spec = ACTION_MAP[i]; break; }
    }
    if (!spec) return null;
    // 选择器优先：取第一个可见且未被禁用的
    for (var s = 0; s < spec.sels.length; s++) {
      var nodes = document.querySelectorAll(spec.sels[s]);
      for (var n = 0; n < nodes.length; n++) {
        var el = nodes[n];
        var r = el.getBoundingClientRect();
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || r.width <= 0 || r.height <= 0) continue;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true' || cs.pointerEvents === 'none') continue;
        return el;
      }
    }
    // 最后兜底：文案（前端改字则失效，但不影响选择器路径）
    var byText = findClickable(spec.fallback);
    return byText || null;
  }

  function ensureFollow() {
    if (followEl) return;
    followEl = document.createElement('button');
    followEl.className = 'dj-follow-action';
    followEl.type = 'button';
    followEl.setAttribute('aria-label', '主操作');
    followEl.addEventListener('click', function () {
      if (!followTarget) return;
      var label = (followTarget.textContent || '').replace(/\s+/g, '');
      followTarget.click();
      if (label) toast(label + ' · 已提交');
    }, { passive: true });
    document.body.appendChild(followEl);
  }

  function updateFollow() {
    try {
      if (isCanvasPage()) {
        document.body.classList.remove('dj-follow-show');
        return;
      }
      followTarget = resolveAction();
      if (!followTarget) {
        document.body.classList.remove('dj-follow-show');
        return;
      }
      var r = followTarget.getBoundingClientRect();
      var vh = window.innerHeight || document.documentElement.clientHeight;
      // 原按钮完全滚出视野（含底栏遮挡区）才浮出；回到视野自动收起
      var offscreen = r.bottom <= 0 || r.top >= vh - 58;
      document.body.classList.toggle('dj-follow-show', offscreen);
      if (offscreen) {
        var label = (followTarget.textContent || '').replace(/\s+/g, '');
        if (label && label !== followEl.textContent) followEl.textContent = label;
      }
    } catch (e) { console.warn('[dj] follow', e); }
  }

  function followAction() {
    try {
      ensureFollow();
      updateFollow();
      window.addEventListener('scroll', updateFollow, { passive: true });
      window.addEventListener('resize', updateFollow, { passive: true });
      // SPA 异步渲染：轮询兜底，命中后前 10 秒每 400ms 刷新，之后降频到 1.2s
      var ticks = 0;
      setInterval(function () {
        updateFollow();
        ticks++;
      }, ticks < 25 ? 400 : 1200);
    } catch (e) { console.warn('[dj] follow boot', e); }
  }

  /* ---------------------------------------------------------------- M8 保存到相册 */
  /**
   * iOS 局域网 HTTP 不是安全上下文 → navigator.share 不可用。
   * 唯一可行路径：新页打开视频 → 长按 → 存储到照片。
   * 首次使用时给一次性引导，之后不再打扰。
   */
  function saveToAlbum(url, name) {
    var KEY = 'dj_album_coach_shown';
    var open = function () {
      window.open(url, '_blank');
    };
    if (localStorage.getItem(KEY) === '1') {
      open();
      toast('长按画面 → 存储到照片', 3000);
      return;
    }
    var coach = document.createElement('div');
    coach.className = 'dj-coach';
    coach.innerHTML =
      '<div class="dj-coach__title">保存到手机相册</div>' +
      '<div class="dj-coach__body">受 iOS 限制（局域网 HTTP 无法一键保存）：<br><br>' +
      '1. 点下面按钮打开视频<br>2. <b>长按画面</b><br>3. 选择「存储到照片」</div>' +
      '<button class="dj-coach__ok">知道了，打开视频</button>';
    coach.querySelector('.dj-coach__ok').addEventListener('click', function () {
      localStorage.setItem(KEY, '1');
      coach.remove();
      open();
      setTimeout(function () { toast('长按画面 → 存储到照片', 3500); }, 900);
    }, { passive: true });
    document.body.appendChild(coach);
  }
  dj.saveToAlbum = saveToAlbum;

  /* ---------------------------------------------------------------- 路由变化感知 */
  function watchRoute() {
    var last = location.href;
    var tick = function () {
      if (location.href !== last) {
        last = location.href;
        closeDrawer();
        setTimeout(function () {
          updateTabbarState();
          if (isCanvasPage()) {
            canvasPatch();
          } else {
            // SPA 离开画布时必须解除整页滚动锁；否则配置/项目页会像滑不动。
            document.body.classList.remove('dj-canvas', 'dj-canvas-panel');
          }
        }, 200);
      }
    };
    setInterval(tick, 300);
    window.addEventListener('popstate', tick, { passive: true });
  }

  /* ---------------------------------------------------------------- 启动 */
  function boot() {
    fixViewport();
    injectMobileCss();
    fixMediaUrls();
    buildTabbar();
    enhanceTables();
    iosPatches();
    canvasPatch();
    networkWatch();
    followAction();
    watchRoute();
    // 悬浮「打开菜单」按钮：只在滚离顶部后出现，避免遮挡正文
    var onScroll = function () {
      var y = window.scrollY || document.documentElement.scrollTop || 0;
      document.body.classList.toggle('dj-scrolled', y > 240);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    // 有侧栏 → 允许"更多"抽屉；页面深处也留一个 FAB 入口
    setTimeout(function () {
      if (document.querySelector('.sidebar')) document.body.classList.add('dj-has-fab');
      var fas = document.createElement('button');
      fas.className = 'dj-fab-menu';
      fas.setAttribute('aria-label', '打开菜单');
      fas.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
      fas.addEventListener('click', openDrawer, { passive: true });
      document.body.appendChild(fas);
    }, 700);
    console.log('[豆剧手机版] L2 移动层已加载 v' + VERSION);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

