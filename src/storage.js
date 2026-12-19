/* storage.js —— 本地缓存（localStorage）+ 可选绑定 data/ 目录（File System Access API）。
   原则：永远先写 localStorage（不会丢），绑定了目录再额外双写一份 JSON，方便拷走/接手。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;

  const KEY = 'seat.v1.data';
  const IDB_NAME = 'seat-engine';
  const IDB_STORE = 'handles';
  const IDB_KEY = 'data-dir';
  const FILES = { main: 'seats-data.json', backup: 'seats-data.bak.json', archive: 'archive' };

  const state = {
    mode: 'local',          // 'local' | 'dir'
    dirName: null,
    hasHandle: false,
    permission: 'none',     // 'none' | 'prompt' | 'granted' | 'denied'
    lastWriteAt: 0,
    lastError: null,
    writeKind: 'local'      // 最近一次成功写入到哪
  };

  /* ------------------------------ IndexedDB ------------------------------ */
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      let req;
      try { req = indexedDB.open(IDB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbSet(key, value) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const r = tx.objectStore(IDB_STORE).get(key);
        r.onsuccess = function () { db.close(); resolve(r.result == null ? null : r.result); };
        r.onerror = function () { db.close(); reject(r.error); };
      });
    });
  }

  function idbDel(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }

  /* ------------------------------ 能力探测 ------------------------------ */
  function supportsDir() {
    return typeof global.showDirectoryPicker === 'function' && !!global.isSecureContext;
  }

  function dirHandle() { return state._handle || null; }

  /* ------------------------------ localStorage ------------------------------ */
  function readLocal() {
    try {
      const raw = global.localStorage.getItem(KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.app !== 'class-seat') return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function writeLocal(payload) {
    try {
      global.localStorage.setItem(KEY, JSON.stringify(payload));
      return true;
    } catch (e) {
      state.lastError = e;
      return false;
    }
  }

  function clearLocal() {
    try { global.localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }

  /* ------------------------------ 目录绑定 ------------------------------ */
  /* 有的环境里 IndexedDB / 权限查询会一直不回调（隐私模式、企业策略、某些无痕浏览器）。
     卡住不能让界面停在“白屏”，所以统一加时间上限，超时就按“没有记录”继续。 */
  function withTimeout(promise, ms, fallback) {
    return new Promise(function (resolve) {
      let settled = false;
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve(fallback);
      }, ms);
      promise.then(function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }, function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      });
    });
  }

  async function initDir() {
    if (!supportsDir()) { state.mode = 'local'; return; }
    const handle = await withTimeout(idbGet(IDB_KEY), 1200, null);
    if (!handle) return;
    state._handle = handle;
    state.hasHandle = true;
    state.dirName = handle.name || 'data';
    try {
      const perm = await withTimeout(handle.queryPermission({ mode: 'readwrite' }), 1200, 'prompt');
      state.permission = perm;
      if (perm === 'granted') state.mode = 'dir';
    } catch (e) {
      state.permission = 'prompt';
    }
  }

  async function verifyPermission(handle, interactive) {
    const opts = { mode: 'readwrite' };
    try {
      if ((await handle.queryPermission(opts)) === 'granted') {
        state.permission = 'granted';
        return true;
      }
      if (!interactive) { state.permission = 'prompt'; return false; }
      if ((await handle.requestPermission(opts)) === 'granted') {
        state.permission = 'granted';
        return true;
      }
      state.permission = 'denied';
      return false;
    } catch (e) {
      state.permission = 'denied';
      state.lastError = e;
      return false;
    }
  }

  /** 让用户挑一个文件夹（默认建议选项目的 data 目录） */
  async function bindDir(opts) {
    if (!supportsDir()) {
      throw new Error('当前浏览器不支持直接读写文件夹，请用「导出 JSON」备份。');
    }
    let handle;
    try {
      handle = await global.showDirectoryPicker({
        id: 'seat-data',
        mode: 'readwrite',
        startIn: 'documents'
      });
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return false;
      throw e;
    }
    if (!handle) return false;
    const ok = await verifyPermission(handle, true);
    if (!ok) {
      U.toast('没有拿到文件夹写入权限', 'error');
      return false;
    }
    state._handle = handle;
    state.hasHandle = true;
    state.dirName = handle.name || 'data';
    state.mode = 'dir';
    try { await withTimeout(idbSet(IDB_KEY, handle), 1500, false); } catch (e) { /* 记不住就记不住，下次再选 */ }

    // 绑定后如果目录里已有数据，交给调用方决定是否读取
    if (!opts || opts.resume !== true) { /* noop */ }
    return true;
  }

  async function reconnect() {
    const handle = state._handle;
    if (!handle) return false;
    const ok = await verifyPermission(handle, true);
    if (!ok) {
      U.toast('仍未获得目录权限', 'error');
      return false;
    }
    state.mode = 'dir';
    return true;
  }

  async function unbindDir() {
    state._handle = null;
    state.hasHandle = false;
    state.dirName = null;
    state.mode = 'local';
    state.permission = 'none';
    try { await withTimeout(idbDel(IDB_KEY), 1500, false); } catch (e) { /* ignore */ }
  }

  /* ------------------------------ 目录读写 ------------------------------ */
  async function readDirPayload() {
    const dir = dirHandle();
    if (!dir) return null;
    const candidates = [FILES.main, FILES.backup];
    for (let i = 0; i < candidates.length; i++) {
      try {
        const fh = await dir.getFileHandle(candidates[i], { create: false });
        const file = await fh.getFile();
        if (!file || !file.size) continue;
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed && parsed.app === 'class-seat') return parsed;
      } catch (e) {
        if (e && e.name === 'NotFoundError') continue;
      }
    }
    return null;
  }

  async function writeDir(payload) {
    const dir = dirHandle();
    if (!dir) throw new Error('未绑定目录');
    const ok = await verifyPermission(dir, false);
    if (!ok) throw new Error('目录权限已失效');

    const mainHandle = await dir.getFileHandle(FILES.main, { create: true });

    // 先滚动备份：把当前主文件内容写进 bak
    try {
      const file = await mainHandle.getFile();
      if (file && file.size) {
        const text = await file.text();
        const bakHandle = await dir.getFileHandle(FILES.backup, { create: true });
        const bw = await bakHandle.createWritable();
        await bw.write(text);
        await bw.close();
      }
    } catch (e) { /* 备份失败不影响主写入 */ }

    const w = await mainHandle.createWritable();
    await w.write(JSON.stringify(payload, null, 2));
    await w.close();
    return true;
  }

  async function writeArchive(name, payload) {
    const dir = dirHandle();
    if (!dir || state.mode !== 'dir') return false;
    try {
      const ok = await verifyPermission(dir, false);
      if (!ok) return false;
      let ad = null;
      try { ad = await dir.getDirectoryHandle(FILES.archive, { create: true }); } catch (e) { return false; }
      const fname = U.safeFileName(name, 'snapshot') + '-' + U.isoDay(payload.savedAt || Date.now()) + '.json';
      const fh = await ad.getFileHandle(fname, { create: true });
      const w = await fh.createWritable();
      await w.write(JSON.stringify(payload, null, 2));
      await w.close();
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ------------------------------ 统一写入 ------------------------------ */
  /**
   * @param payload 完整数据包
   * @returns {Promise<'dir'|'local'|'none'>}
   */
  async function save(payload) {
    payload.savedAt = payload.savedAt || Date.now();
    const localOk = writeLocal(payload);
    state.lastWriteAt = Date.now();
    if (state.mode === 'dir' && dirHandle()) {
      try {
        await writeDir(payload);
        state.writeKind = 'dir';
        state.lastError = null;
        return 'dir';
      } catch (e) {
        state.lastError = e;
        // 目录写失败 → 降级本地，并把状态设为 prompt，让界面提示重新连接
        watchDirFailure(e);
        return localOk ? 'local' : 'none';
      }
    }
    state.writeKind = 'local';
    return localOk ? 'local' : 'none';
  }

  /** 目录写失败时：降级为本地模式，权限标记为 prompt，界面据此弹出“重新连接” */
  function watchDirFailure(err) {
    state.mode = 'local';
    if (err && (err.name === 'NotAllowedError' || /权限/.test(String(err.message)))) {
      state.permission = 'prompt';
    }
  }

  function statusText() {
    if (state.mode === 'dir') return '已保存到文件夹 ' + (state.dirName || 'data');
    if (state.hasHandle && state.permission !== 'granted') return '需要重新连接文件夹';
    return '已保存到本机（浏览器缓存）';
  }

  function describe() {
    return {
      supportsDir: supportsDir(),
      mode: state.mode,
      dirName: state.dirName,
      hasHandle: state.hasHandle,
      permission: state.permission,
      writeKind: state.writeKind,
      lastWriteAt: state.lastWriteAt,
      lastError: state.lastError ? String(state.lastError.message || state.lastError) : null
    };
  }

  App.storage = {
    KEY: KEY, FILES: FILES,
    state: state,
    supportsDir: supportsDir,
    initDir: initDir,
    bindDir: bindDir,
    reconnect: reconnect,
    unbindDir: unbindDir,
    readLocal: readLocal,
    writeLocal: writeLocal,
    clearLocal: clearLocal,
    readDirPayload: readDirPayload,
    writeDir: writeDir,
    writeArchive: writeArchive,
    save: save,
    statusText: statusText,
    describe: describe,
    dirHandle: dirHandle
  };
})(window);
