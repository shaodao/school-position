/* util.js —— 通用小工具、弹窗与菜单。
   全局命名空间 App（file:// 下不能用 ES Module，所有模块共享 window.App）。 */
(function (global) {
  'use strict';
  const App = global.App = global.App || {};

  /* ------------------------------ DOM ------------------------------ */
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function html(tag, cls, markup) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.innerHTML = markup;
    return node;
  }

  function on(node, type, fn, opts) {
    if (!node) return function () {};
    node.addEventListener(type, fn, opts);
    return function () { node.removeEventListener(type, fn, opts); };
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  /* ------------------------------ 数据 ------------------------------ */
  function clone(v) {
    if (v == null) return v;
    return JSON.parse(JSON.stringify(v));
  }

  let seq = 0;
  function uid(prefix) {
    seq += 1;
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + seq.toString(36);
  }

  function debounce(fn, wait) {
    let timer = null;
    const wrapped = function () {
      const args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { timer = null; fn.apply(self, args); }, wait);
    };
    wrapped.cancel = function () { clearTimeout(timer); timer = null; };
    wrapped.flush = function () { if (timer) { clearTimeout(timer); timer = null; fn.call(null); } };
    return wrapped;
  }

  /* ------------------------------ 文本/时间 ------------------------------ */
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDate(ts, mode) {
    if (!ts) return '—';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    const y = d.getFullYear(), mo = pad2(d.getMonth() + 1), da = pad2(d.getDate());
    const h = pad2(d.getHours()), mi = pad2(d.getMinutes());
    if (mode === 'time') return h + ':' + mi;
    if (mode === 'full') return y + '-' + mo + '-' + da + ' ' + h + ':' + mi;
    if (mode === 'day') return y + '-' + mo + '-' + da;
    // 默认：同年只显示月日
    const now = new Date();
    if (y === now.getFullYear()) return mo + '-' + da + ' ' + h + ':' + mi;
    return y + '-' + mo + '-' + da + ' ' + h + ':' + mi;
  }

  function fmtRelative(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 24 * 3600 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 7 * 24 * 3600 * 1000) return Math.floor(diff / 86400000) + ' 天前';
    return fmtDate(ts, 'day');
  }

  function isoDay(ts) {
    const d = new Date(ts || Date.now());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function safeFileName(name, fallback) {
    const s = String(name || '').replace(/[\\/:*?"<>|\r\n\t]/g, '').replace(/\s+/g, ' ').trim();
    return s || (fallback || '座位表');
  }

  /* ---------------------------- 出错上报 ---------------------------- */
  /* 把异常写到页面左下角的红框里。事件总线为避免一处出错拖垮整页，
     会吞掉监听器异常；这里保证吞掉的同时还能看见它。 */
  function reportError(context, err) {
    let text;
    if (err && err.stack) text = String(err.stack);
    else if (err && err.message) text = String(err.message);
    else text = String(err);
    const line = '【' + (context || '出错') + '】' + text;
    try {
      const box = qs('#crashLog');
      if (box) {
        box.hidden = false;
        box.textContent = (box.textContent ? box.textContent + '\n' : '') + line;
        box.scrollTop = box.scrollHeight;
      }
    } catch (e) { /* ignore */ }
    reportError.last = line;
    return line;
  }

  /* ------------------------------ Toast ------------------------------ */
  function toast(message, type, ms) {
    const host = qs('#toasts');
    if (!host) return;
    const node = el('div', 'toast' + (type ? ' is-' + type : ''), message);
    host.appendChild(node);
    const ttl = ms || (type === 'error' ? 4200 : 2200);
    setTimeout(function () {
      node.style.transition = 'opacity .2s, transform .2s';
      node.style.opacity = '0';
      node.style.transform = 'translateY(6px)';
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 220);
    }, ttl);
    return node;
  }

  /* ------------------------------ 模态框 ------------------------------ */
  let modalStack = [];

  function openModal(opts) {
    const backdrop = el('div', 'modal-backdrop');
    const box = el('div', 'modal' + (opts.wide ? ' is-wide' : ''));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const head = el('div', 'modal-head');
    const titleWrap = el('div');
    const h2 = el('h2', null, opts.title || '');
    titleWrap.appendChild(h2);
    if (opts.sub) titleWrap.appendChild(el('p', 'modal-sub', opts.sub));
    head.appendChild(titleWrap);
    const x = el('button', 'modal-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', '关闭');
    head.appendChild(x);

    const body = el('div', 'modal-body');
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);

    box.appendChild(head);
    box.appendChild(body);

    let foot = null;
    if (opts.foot) {
      foot = el('div', 'modal-foot');
      foot.appendChild(opts.foot);
      box.appendChild(foot);
    }

    backdrop.appendChild(box);

    const handle = {
      el: box,
      body: body,
      foot: foot,
      close: function (result) { closeModal(handle, result); }
    };

    const entry = { handle: handle, prevFocus: document.activeElement, resolve: opts.onClose };
    modalStack.push(entry);

    function onKey(e) {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === entry) {
        e.preventDefault();
        e.stopPropagation();
        handle.close(null);
      }
    }
    entry.onKey = onKey;
    document.addEventListener('keydown', onKey, true);

    x.addEventListener('click', function () { handle.close(null); });
    backdrop.addEventListener('mousedown', function (e) {
      if (e.target === backdrop && opts.dismissible !== false) handle.close(null);
    });

    document.body.appendChild(backdrop);
    // 打开后聚焦第一个可交互控件或正文
    setTimeout(function () {
      if (modalStack[modalStack.length - 1] !== entry) return;
      const first = box.querySelector('input:not([type=hidden]), select, textarea');
      if (first) first.focus();
      else if (opts.focusEl) opts.focusEl.focus();
    }, 30);
    return handle;
  }

  function closeModal(handle, result) {
    for (let i = modalStack.length - 1; i >= 0; i--) {
      if (modalStack[i].handle === handle) {
        const entry = modalStack[i];
        modalStack.splice(i, 1);
        document.removeEventListener('keydown', entry.onKey, true);
        const backdrop = handle.el.parentNode;
        if (backdrop && backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        if (entry.prevFocus && entry.prevFocus.focus) {
          try { entry.prevFocus.focus(); } catch (err) { /* ignore */ }
        }
        if (typeof entry.resolve === 'function') entry.resolve(result == null ? null : result);
        return;
      }
    }
  }

  function closeAllModals() {
    while (modalStack.length) {
      const entry = modalStack[modalStack.length - 1];
      closeModal(entry.handle, null);
    }
  }

  function hasOpenModal() { return modalStack.length > 0; }

  /** 通用确认框，返回 Promise<boolean> */
  function confirm(opts) {
    return new Promise(function (resolve) {
      let settled = false;
      const okBtn = el('button', 'btn ' + (opts.danger ? 'btn-danger' : 'btn-accent'), opts.okText || '确定');
      okBtn.type = 'button';
      const cancelBtn = el('button', 'btn', opts.cancelText || '取消');
      cancelBtn.type = 'button';
      const foot = el('div');
      foot.appendChild(cancelBtn);
      foot.appendChild(okBtn);
      const handle = openModal({
        title: opts.title || '确认',
        sub: opts.sub,
        body: opts.message ? html('div', null, opts.message) : null,
        foot: foot,
        wide: opts.wide,
        onClose: function (res) {
          if (!settled) { settled = true; resolve(false); }
          return res;
        }
      });
      cancelBtn.addEventListener('click', function () { settled = true; handle.close(false); resolve(false); });
      okBtn.addEventListener('click', function () { settled = true; handle.close(true); resolve(true); });
      setTimeout(function () { okBtn.focus(); }, 40);
    });
  }

  /** 文本输入框，返回 Promise<string|null> */
  function promptText(opts) {
    return new Promise(function (resolve) {
      let settled = false;
      const input = el('input');
      input.type = 'text';
      input.value = opts.value || '';
      input.placeholder = opts.placeholder || '';
      input.maxLength = 40;
      const field = el('div', 'field');
      const label = el('label', null, opts.label || '');
      field.appendChild(label);
      field.appendChild(input);
      const body = el('div');
      body.appendChild(field);
      if (opts.hint) body.appendChild(html('div', 'notice', escapeHtml(opts.hint)));

      const okBtn = el('button', 'btn btn-accent', opts.okText || '确定');
      const cancelBtn = el('button', 'btn', '取消');
      okBtn.type = 'button';
      cancelBtn.type = 'button';
      const foot = el('div');
      foot.appendChild(cancelBtn);
      foot.appendChild(okBtn);

      const handle = openModal({
        title: opts.title || '输入',
        sub: opts.sub,
        body: body,
        foot: foot,
        onClose: function (res) { if (!settled) { settled = true; resolve(null); } return res; }
      });

      function submit() {
        const v = input.value.trim();
        if (!v) { input.focus(); input.select(); return; }
        settled = true;
        handle.close(v);
        resolve(v);
      }
      okBtn.addEventListener('click', submit);
      cancelBtn.addEventListener('click', function () { settled = true; handle.close(null); resolve(null); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      setTimeout(function () { input.focus(); input.select(); }, 40);
    });
  }

  /* ------------------------------ 浮出菜单 ------------------------------ */
  let menuNode = null;
  let menuCleanup = null;

  function closeMenu() {
    if (menuCleanup) { menuCleanup(); menuCleanup = null; }
    if (menuNode && menuNode.parentNode) menuNode.parentNode.removeChild(menuNode);
    menuNode = null;
  }

  /**
   * items: [{label, icon, key, sub, active, danger, onClick} | {sep:true} | {label:'分组标题'}]
   */
  function openMenu(anchor, items, opts) {
    closeMenu();
    const node = el('div', 'popover');
    node.setAttribute('role', 'menu');
    items.forEach(function (item) {
      if (!item) return;
      if (item.sep) { node.appendChild(el('div', 'menu-sep')); return; }
      if (item.heading) { node.appendChild(el('div', 'menu-label', item.heading)); return; }
      const btn = el('button', 'menu-item' + (item.active ? ' is-active' : '') + (item.danger ? ' is-danger' : ''));
      btn.type = 'button';
      const icon = el('span', 'mi-icon', item.icon || '');
      const text = el('span', 'mi-text');
      text.appendChild(el('span', 'mi-title', item.label));
      if (item.sub) text.appendChild(el('span', 'mi-sub', item.sub));
      btn.appendChild(icon);
      btn.appendChild(text);
      if (item.key) btn.appendChild(el('span', 'mi-key', item.key));
      if (item.active) btn.appendChild(el('span', 'mi-icon', '✓'));
      btn.addEventListener('click', function () {
        closeMenu();
        if (item.onClick) item.onClick();
      });
      node.appendChild(btn);
    });

    node.style.visibility = 'hidden';
    document.body.appendChild(node);
    menuNode = node;

    // 定位：优先显示在锚点下方，空间不足则上方
    const rect = anchor.getBoundingClientRect();
    const w = node.offsetWidth, h = node.offsetHeight;
    let left = opts && opts.alignRight ? rect.right - w : rect.left;
    let top = rect.bottom + 6;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (left < 8) left = 8;
    if (top + h > window.innerHeight - 8) {
      top = rect.top - h - 6;
      if (top < 8) top = Math.min(8, window.innerHeight - h - 8);
    }
    node.style.left = Math.round(left) + 'px';
    node.style.top = Math.round(top) + 'px';
    node.style.visibility = '';

    function onDocDown(e) {
      if (node.contains(e.target)) return;
      closeMenu();
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }
    function onResize() { closeMenu(); }
    setTimeout(function () {
      document.addEventListener('mousedown', onDocDown, true);
      document.addEventListener('touchstart', onDocDown, true);
    }, 0);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    menuCleanup = function () {
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('touchstart', onDocDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
    return node;
  }

  /* ------------------------------ 文件下载 / 另存为 ------------------------------ */
  function download(blobOrText, filename, mime) {
    const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 400);
  }

  /** 按扩展名给出「另存为」对话框要用的文件类型 */
  function pickerType(filename) {
    const ext = (/\.([0-9a-z]+)$/i.exec(filename || '') || [])[1];
    if (!ext) return null;
    const map = {
      xlsx: ['Excel 工作簿', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      json: ['JSON 备份', 'application/json'],
      csv: ['CSV 表格', 'text/csv'],
      txt: ['文本', 'text/plain']
    };
    const hit = map[ext.toLowerCase()];
    if (!hit) return null;
    const accept = {};
    accept[hit[1]] = ['.' + ext.toLowerCase()];
    return { description: hit[0], accept: accept };
  }

  /** 把文件写进已绑定的数据文件夹（exports/ 子目录）。没有绑定或没授权就返回 null。 */
  function writeToDir(blob, filename) {
    const st = App.storage;
    if (!st || typeof st.dirHandle !== 'function') return Promise.resolve(null);
    const handle = st.dirHandle();
    if (!handle) return Promise.resolve(null);
    return Promise.resolve()
      .then(function () { return handle.queryPermission({ mode: 'readwrite' }); })
      .then(function (perm) {
        if (perm !== 'granted') return null;
        return handle.getDirectoryHandle('exports', { create: true })
          .then(function (dir) { return dir.getFileHandle(filename, { create: true }); })
          .then(function (fh) { return fh.createWritable(); })
          .then(function (writable) {
            return Promise.resolve(writable.write(blob))
              .then(function () { return writable.close(); })
              .then(function () { return 'exports'; });
          });
      })
      .catch(function () { return null; });
  }

  /** 系统对话框不可用时的退路：先写进数据文件夹，再退回浏览器下载。 */
  function saveFallback(blob, filename, err) {
    return writeToDir(blob, filename).then(function (dirName) {
      if (dirName) {
        return { saved: true, via: 'dir', name: dirName + '/' + filename, fallbackReason: err && err.name };
      }
      download(blob, filename);
      return { saved: true, via: 'download', name: filename, fallbackReason: err && err.name };
    });
  }

  /** 系统「另存为 / 打开」对话框能不能用：只在 http(s) 下才试。
      file:// 下 Edge 会弹出原生框（有时卡住、有时存到意想不到的地方），
      而浏览器下载与 <input type=file> 在两种浏览器、两种协议下都稳。 */
  function nativePickerAllowed() {
    try {
      const proto = global.location && global.location.protocol;
      if (!(proto === 'http:' || proto === 'https:')) return false;
      return typeof global.showSaveFilePicker === 'function' || typeof global.showOpenFilePicker === 'function';
    } catch (err) { return false; }
  }

  /** 保存文件：优先写进已绑定的数据文件夹（用户能看见），否则浏览器下载。
      只用 http(s) 下才尝试系统「另存为」对话框，避免 file:// 下的兼容问题。
      返回 { saved, via:'picker'|'dir'|'download', name, canceled } */
  function saveFile(blobOrText, filename, mime) {
    const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mime || 'text/plain;charset=utf-8' });
    const picker = nativePickerAllowed() ? global.showSaveFilePicker : null;
    if (typeof picker !== 'function') return saveFallback(blob, filename);
    const types = [];
    const t = pickerType(filename);
    if (t) types.push(t);
    return Promise.resolve()
      .then(function () {
        return picker.call(global, { suggestedName: filename, types: types, excludeAcceptAllOption: false });
      })
      .then(function (handle) {
        return handle.createWritable().then(function (writable) {
          return Promise.resolve(writable.write(blob))
            .then(function () { return writable.close(); })
            .then(function () { return { saved: true, via: 'picker', name: handle.name || filename }; });
        });
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') {
          return { saved: false, via: 'picker', canceled: true };    // 用户按了对话框里的「取消」
        }
        // file:// 之类环境里对话框会被权限策略拒掉（NotAllowedError/SecurityError）→ 走退路
        return saveFallback(blob, filename, err);
      });
  }

  /** 选一个文件：http(s) 下优先 showOpenFilePicker（能记住上次目录），
      其余情况一律用 <input type=file>（Edge / Chrome、file:// 都稳）。 */
  function openPickFile(accept, options) {
    const opts = options || {};
    const picker = nativePickerAllowed() ? global.showOpenFilePicker : null;
    const acceptList = accept || ['.xlsx', '.xls', '.csv', '.json'];
    if (typeof picker === 'function') {
      const types = [];
      if (acceptList.indexOf('.xlsx') >= 0 || acceptList.indexOf('.xls') >= 0) {
        types.push({
          description: 'Excel 表格',
          accept: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
            'application/vnd.ms-excel': ['.xls']
          }
        });
      }
      if (acceptList.indexOf('.json') >= 0) types.push({ description: 'JSON 备份', accept: { 'application/json': ['.json'] } });
      if (acceptList.indexOf('.csv') >= 0) types.push({ description: 'CSV', accept: { 'text/csv': ['.csv'] } });
      return Promise.resolve()
        .then(function () {
          return picker.call(global, {
            multiple: false, types: types, excludeAcceptAllOption: acceptList.length === 0
          });
        })
        .then(function (handles) {
          const handle = handles && handles[0];
          if (!handle) return null;
          return handle.getFile();
        })
        .catch(function (err) {
          // 只有用户按「取消」才算取消；权限策略拒掉（NotAllowedError/SecurityError）要退回 input
          if (err && err.name === 'AbortError') return null;
          return pickViaInput(acceptList); // 某些环境（file:// 等）系统选择器被策略禁用
        });
    }
    return pickViaInput(acceptList);
  }

  function pickViaInput(acceptList) {
    return new Promise(function (resolve) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = (acceptList || []).join(',');
      input.style.position = 'fixed';
      input.style.left = '-9999px';
      document.body.appendChild(input);
      let done = false;
      function finish(file) {
        if (done) return;
        done = true;
        if (input.parentNode) input.parentNode.removeChild(input);
        resolve(file || null);
      }
      input.addEventListener('change', function () {
        finish(input.files && input.files[0]);
      });
      input.addEventListener('cancel', function () { finish(null); });
      global.addEventListener('focus', function () {
        setTimeout(function () { if (!done && !(input.files && input.files.length)) finish(null); }, 800);
      }, { once: true });
      input.click();
    });
  }

  function isPlainObject(v) {
    return v != null && typeof v === 'object' && !Array.isArray(v);
  }

  // 打包成 exe 后，程序会在 127.0.0.1 起一个小服务；用这个地址探一下就知道
  // 「我是不是在桌面版里跑」，从而显示「退出程序」这种只有桌面版才有的菜单项
  function desktopPing() {
    if (!global.fetch || (global.location && global.location.protocol === 'file:')) {
      return Promise.resolve(false);
    }
    return global.fetch('__seat_ping', { cache: 'no-store' })
      .then(function (r) { return r.text(); })
      .then(function (t) { return String(t).indexOf('seat-app') >= 0; })
      .catch(function () { return false; });
  }

  function desktopQuit() {
    if (!global.fetch) return Promise.resolve(false);
    return global.fetch('__seat_quit', { cache: 'no-store' })
      .then(function () { return true; })
      .catch(function () { return false; });
  }

  App.util = {
    qs: qs, qsa: qsa, el: el, html: html, on: on, clear: clear,
    clone: clone, uid: uid, debounce: debounce,
    escapeHtml: escapeHtml, fmtDate: fmtDate, fmtRelative: fmtRelative, isoDay: isoDay,
    safeFileName: safeFileName, isPlainObject: isPlainObject,
    reportError: reportError,
    toast: toast,
    openModal: openModal, closeModal: closeModal, closeAllModals: closeAllModals, hasOpenModal: hasOpenModal,
    confirm: confirm, promptText: promptText,
    openMenu: openMenu, closeMenu: closeMenu,
  menuOpen: function () { return !!menuNode; },
    download: download, saveFile: saveFile, openPickFile: openPickFile, pickViaInput: pickViaInput,
    pickerType: pickerType, writeToDir: writeToDir,
    supportsSavePicker: function () { return typeof global.showSaveFilePicker === 'function'; },
    supportsOpenPicker: function () { return typeof global.showOpenFilePicker === 'function'; },
    nativePickerAllowed: nativePickerAllowed,
    desktopPing: desktopPing, desktopQuit: desktopQuit
  };
})(window);
