/* main.js —— 启动：找数据 → 装好界面 → 绑事件。
   顺序刻意简单：先读本机缓存，再探数据文件夹，两者冲突时让用户选。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;

  function pickInitialPayload() {
    const cache = App.storage.readLocal();
    return App.storage.initDir().then(function () {
      const st = App.storage.state;
      if (!st.hasHandle) return cache;
      if (st.permission !== 'granted') return cache;   // 有 handle 但没授权 → 先用缓存，黄条提示重连

      return App.storage.readDirPayload().then(function (dir) {
        if (!dir) return cache;
        if (!cache) return dir;
        // 两边都有：只有时间明显不同才打扰用户
        const a = dir.savedAt || 0, b = cache.savedAt || 0;
        if (Math.abs(a - b) > 2000) {
          U.openDataSourceDialog(cache, dir);
          return null;    // 等用户在对话框里选
        }
        return a >= b ? dir : cache;
      });
    });
  }

  let started = false;

  function start(payload) {
    if (started) return;          // 兜底的定时器可能和正常流程撞车，只认第一次
    started = true;
    if (!payload) {
      // 对话框在等用户选择，先用缓存撑住界面，避免出现空白
      payload = App.storage.readLocal();
      if (payload == null) {
        // 真·首次打开：直接用一份空白班级，用户可以马上导入
        App.store.init(null, 'new');
        renderAndBind();
        return;
      }
    }
    App.store.init(payload, 'load');
    if (payload.savedAt) App.storage.state.lastWriteAt = payload.savedAt;
    renderAndBind();
  }

  function step(name, fn) {
    try {
      fn();
    } catch (err) {
      console.error('[' + name + ']', err);
      U.reportError(name, err);
    }
  }

  function renderAndBind() {
    // 每一步单独兜住：渲染失败也别拖着工具栏一起不工作
    step('渲染座位表', function () { App.render.all(); });
    step('绑定工具栏', function () { App.ui.bindToolbar(); });
    step('绑定快捷键', function () { App.ui.bindKeys(); });
    step('刷新顶部提示', function () { App.ui.refreshBanner(); });
    step('准备拖拽', function () { if (App.dnd && App.dnd.refresh) App.dnd.refresh(); });
    const app = U.qs('#app');
    if (app) app.setAttribute('data-ready', '1');
  }

  function boot() {
    try {
      if (!global.App || !App.store) {
        document.body.insertAdjacentHTML('afterbegin',
          '<div style="padding:16px;font:14px sans-serif;color:#a83b32">脚本没有加载完整，请确认 src/ 目录下的文件都在。</div>');
        return;
      }
      pickInitialPayload().then(start).catch(function (err) {
        console.error(err);
        U.reportError('读取数据', err);
        U.toast('读取数据出错：' + (err && err.message ? err.message : err), 'error', 6000);
        start(null);
      });

      // 兜底：万一某个底层接口（文件夹/IndexedDB）一直不回调，也不能让页面停在空白
      setTimeout(function () {
        if (started) return;
        U.reportError('启动超时', '读取数据超过 3 秒没有响应，已先用本机缓存打开。');
        start(null);
      }, 3000);

      // 关页前把还没落盘的那一次改动写掉（saveNow 会取消 550ms 的防抖并立刻写 localStorage）
      global.addEventListener('beforeunload', function () {
        try { if (App.store.state.dirty) App.store.saveNow(); } catch (e) { /* ignore */ }
      });

      // 拖拽时别让浏览器把整页当成可选中文本
      document.addEventListener('dragstart', function (e) { e.preventDefault(); });
    } catch (err) {
      console.error(err);
      U.reportError('启动', err);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
