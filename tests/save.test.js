/* tests/save.test.js —— 导出/导入的退路链自测（不依赖第三方库）
   运行：node tests/save.test.js
   覆盖：另存为对话框可用 / 被权限策略拒掉 / 用户取消 / 直接下载 / 写进数据文件夹，
        以及「打开文件」对话框被拒时退回 <input>。 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------ 最小 DOM 环境 ------------------------------ */
const listeners = [];
function fakeNode(tag) {
  const node = {
    tagName: String(tag).toUpperCase(), className: '', textContent: '', innerHTML: '',
    style: {}, dataset: {}, children: [], hidden: false, files: null, value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    insertBefore(c) { this.children.unshift(c); c.parentNode = this; return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener(type, fn) { listeners.push({ node: this, type, fn }); },
    removeEventListener() {},
    dispatch(type) { listeners.filter((l) => l.node === this && l.type === type).forEach((l) => l.fn({ type })); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, closest() { return null; }, click() {},
    parentNode: null, firstChild: null,
    offsetWidth: 120, offsetHeight: 40,
    getBoundingClientRect() { return { left: 0, top: 0, right: 120, bottom: 40, width: 120, height: 40 }; }
  };
  return node;
}

global.window = global;
global.document = {
  readyState: 'complete',
  createElement: fakeNode,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {},
  body: fakeNode('body'),
  activeElement: null
};
global.location = { pathname: '/index.html', href: 'http://127.0.0.1:8787/index.html', protocol: 'http:' };
global.localStorage = {
  _s: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
  setItem(k, v) { this._s[k] = String(v); },
  removeItem(k) { delete this._s[k]; }
};
global.indexedDB = { open() { throw new Error('test: no indexedDB'); } };
global.performance = { now: () => Date.now() };
global.addEventListener = () => {};
global.Blob = global.Blob || function Blob(parts, opts) { this.parts = parts; this.type = (opts || {}).type || ''; };

let downloads = [];
global.URL = {
  createObjectURL() { return 'blob:fake'; },
  revokeObjectURL() {}
};

/* 让 download() 里的 a.click() 可观测 */
const realCreate = global.document.createElement;
global.document.createElement = function (tag) {
  const node = realCreate(tag);
  if (String(tag).toLowerCase() === 'a') {
    node.click = function () { downloads.push(node.download); };
  }
  return node;
};

/* ------------------------------ 载入源码 ------------------------------ */
['util', 'grid', 'storage'].forEach(function (name) {
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(path.join(ROOT, 'src', name + '.js'), 'utf8'));
});

const App = global.App;
const U = App.util;

/* ------------------------------ 断言工具 ------------------------------ */
let checks = 0, failures = 0;
function ok(cond, msg, extra) {
  checks++;
  if (!cond) { failures++; console.log('   ✗ ' + msg + (extra ? '  ' + extra : '')); }
}
function eq(actual, expected, msg) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), msg,
    '期望 ' + JSON.stringify(expected) + ' 实际 ' + JSON.stringify(actual));
}
function noThrow(promise, msg) {
  return promise.then(function (v) { ok(true, msg); return v; },
    function (err) { ok(false, msg + '：抛出了 ' + (err && err.name)); return null; });
}

/* 假目录 handle：可以让它授权/不授权 */
function fakeDirHandle(permitted) {
  const files = {};
  const dir = {
    name: 'data',
    queryPermission() { return Promise.resolve(permitted ? 'granted' : 'prompt'); },
    getDirectoryHandle() {
      return Promise.resolve({
        getFileHandle(name) {
          files[name] = files[name] || {
            name,
            createWritable() { return Promise.resolve({ write() { return Promise.resolve(); }, close() { return Promise.resolve(); } }); }
          };
          return Promise.resolve(files[name]);
        }
      });
    }
  };
  return dir;
}

function errNamed(name) {
  const e = new Error('test: ' + name);
  e.name = name;
  return e;
}

async function run() {
  /* ---------- A. 完全没有「另存为」对话框 → 直接下载 ---------- */
  global.showSaveFilePicker = undefined;
  downloads = [];
  const a1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '没有对话框时不报错');
  eq([a1.saved, a1.via], [true, 'download'], 'A 没有对话框 → 走下载');
  eq(downloads, ['座位表.xlsx'], 'A 真的触发了下载');

  /* ---------- B. 对话框被权限策略拒掉（file:// 的典型情形）→ 不能当成「取消」 ---------- */
  global.showSaveFilePicker = function () { return Promise.reject(errNamed('NotAllowedError')); };
  App.storage.state._handle = null;
  downloads = [];
  const b1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '对话框被拒时不报错');
  eq([b1.saved, !!b1.canceled, b1.via], [true, false, 'download'], 'B 被拒 → 不当成取消，退回下载');
  eq(downloads, ['座位表.xlsx'], 'B 下载落地了');

  /* ---------- C. 有绑定的数据文件夹 → 优先写进 exports/ ---------- */
  App.storage.state._handle = fakeDirHandle(true);
  downloads = [];
  const c1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '写数据文件夹不报错');
  eq([c1.saved, c1.via], [true, 'dir'], 'C 写了数据文件夹');
  eq(c1.name, 'exports/座位表.xlsx', 'C 落在 exports/ 子目录');
  eq(downloads, [], 'C 没有多余下载');

  /* ---------- D. 文件夹没授权 → 不硬写，退回下载 ---------- */
  App.storage.state._handle = fakeDirHandle(false);
  downloads = [];
  const d1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '未授权时也不报错');
  eq([d1.saved, d1.via], [true, 'download'], 'D 未授权 → 下载');

  /* ---------- E. 用户在对话框里按「取消」→ canceled，不该悄悄下载 ---------- */
  App.storage.state._handle = null;
  global.showSaveFilePicker = function () { return Promise.reject(errNamed('AbortError')); };
  downloads = [];
  const e1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '用户取消不报错');
  eq([e1.saved, e1.via, e1.canceled], [false, 'picker', true], 'E 用户取消 → canceled');
  eq(downloads, [], 'E 取消时不偷偷下载');

  /* ---------- F. 对话框可用 → 走 picker ---------- */
  const written = [];
  global.showSaveFilePicker = function (opts) {
    ok(opts && opts.suggestedName === '座位表.xlsx', 'F 对话框带默认文件名');
    return Promise.resolve({
      name: '我的座位表.xlsx',
      createWritable() {
        return Promise.resolve({
          write(b) { written.push(b); return Promise.resolve(); },
          close() { return Promise.resolve(); }
        });
      }
    });
  };
  downloads = [];
  const f1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '对话框可用时不报错');
  eq([f1.saved, f1.via, f1.name], [true, 'picker', '我的座位表.xlsx'], 'F 走 picker 并回报文件名');
  eq(written.length, 1, 'F 内容写进了用户选的文件');
  eq(downloads, [], 'F 没有再下载一份');

  /* ---------- G. 保存失败（比如磁盘满）→ 退回下载，不能什么都不留 ---------- */
  global.showSaveFilePicker = function () {
    return Promise.resolve({
      name: 'x.xlsx',
      createWritable() { return Promise.resolve({ write() { return Promise.reject(errNamed('QuotaExceededError')); }, close() { return Promise.resolve(); } }); }
    });
  };
  downloads = [];
  const g1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), '写盘失败不报错');
  eq([g1.saved, g1.via], [true, 'download'], 'G 写盘失败 → 退回下载');

  /* ---------- H. 打开文件：对话框被拒 → 退回 <input> ---------- */
  global.showOpenFilePicker = function () { return Promise.reject(errNamed('NotAllowedError')); };
  global.showSaveFilePicker = undefined;
  const fakeFile = { name: '四（6）班座位.xlsx', size: 1234 };
  const inputPromise = U.openPickFile(['.xlsx']);
  // 等 pickViaInput 把 input 挂到 body 上并 click()
  await new Promise(function (r) { setTimeout(r, 0); });
  const input = global.document.body.children.filter(function (n) { return n.tagName === 'INPUT'; })[0];
  ok(!!input, 'H 退路创建了 <input type=file>', 'children=' + global.document.body.children.length);
  if (input) {
    input.files = [fakeFile];
    input.dispatch('change');
  }
  const h1 = await noThrow(inputPromise, '打开文件退路不报错');
  eq(h1 && h1.name, fakeFile.name, 'H 退路拿到了用户选的文件');

  /* ---------- I. 打开文件：用户取消 → null ---------- */
  global.showOpenFilePicker = function () { return Promise.reject(errNamed('AbortError')); };
  const i1 = await noThrow(U.openPickFile(['.xlsx']), '取消不报错');
  eq(i1, null, 'I 取消 → null');

  /* ---------- J. 打开文件：对话框可用 → 直接用 handle 读文件 ---------- */
  global.showOpenFilePicker = function () {
    return Promise.resolve([{ getFile() { return Promise.resolve(fakeFile); } }]);
  };
  const j1 = await noThrow(U.openPickFile(['.xlsx']), '对话框可用时不报错');
  eq(j1 && j1.name, fakeFile.name, 'J 走 picker 拿到文件');

  /* ---------- K. 对话框本身不存在（老浏览器）→ 直接走 <input> ---------- */
  global.showOpenFilePicker = undefined;
  const kPromise = U.openPickFile(['.xlsx']);
  await new Promise(function (r) { setTimeout(r, 0); });
  const kInput = global.document.body.children.filter(function (n) { return n.tagName === 'INPUT'; })[0];
  ok(!!kInput, 'K 没有对话框时也创建了 <input>');
  if (kInput) { kInput.files = [fakeFile]; kInput.dispatch('change'); }
  const k1 = await noThrow(kPromise, '没有对话框时也不报错');
  eq(k1 && k1.name, fakeFile.name, 'K 退路可用');

  /* ---------- L. 类型表：xlsx / json / csv / 未知 ---------- */
  eq(U.pickerType('座位表.xlsx') && U.pickerType('座位表.xlsx').description, 'Excel 工作簿', 'L xlsx 类型');
  eq(U.pickerType('备份.json') && U.pickerType('备份.json').description, 'JSON 备份', 'L json 类型');
  eq(U.pickerType('a.csv') && U.pickerType('a.csv').description, 'CSV 表格', 'L csv 类型');
  eq(U.pickerType('a.png'), null, 'L 未知扩展名 → null');

  /* ---------- M. file:// 下不碰系统对话框（Edge 兼容性修复） ---------- */
  global.location.protocol = 'file:';
  global.showSaveFilePicker = function () { throw errNamed('SecurityError'); };
  global.showOpenFilePicker = function () { throw errNamed('SecurityError'); };
  App.storage.state._handle = null;
  downloads = [];
  const m1 = await noThrow(U.saveFile('hi', '座位表.xlsx'), 'file:// 保存不报错');
  eq([m1.saved, m1.via], [true, 'download'], 'M file:// → 直接下载，不试系统对话框');
  eq(downloads, ['座位表.xlsx'], 'M file:// 真的下载了');
  ok(U.nativePickerAllowed() === false, 'M file:// 判定为不使用系统对话框');

  App.storage.state._handle = fakeDirHandle(true);
  downloads = [];
  const m2 = await noThrow(U.saveFile('hi', '座位表.xlsx'), 'file:// + 已绑定目录');
  eq([m2.saved, m2.via], [true, 'dir'], 'M file:// 且已绑目录 → 写 exports/，不弹对话框');
  App.storage.state._handle = null;

  const mInput = U.openPickFile(['.xlsx']);
  await new Promise(function (r) { setTimeout(r, 0); });
  const mInputEl = global.document.body.children.filter(function (n) { return n.tagName === 'INPUT'; })[0];
  ok(!!mInputEl, 'M file:// 导入直接给 <input type=file>，不弹系统对话框');
  if (mInputEl) { mInputEl.files = [fakeFile]; mInputEl.dispatch('change'); }
  const m3 = await noThrow(mInput, 'file:// 导入退路可用');
  eq(m3 && m3.name, fakeFile.name, 'M file:// 导入拿到文件');

  global.location.protocol = 'http:';
  ok(U.nativePickerAllowed() === true, 'M http(s) 下仍允许系统对话框');

  console.log('\n' + (failures ? '✗ ' + failures + ' / ' + checks + ' 项失败' : '✓ 全部 ' + checks + ' 项通过'));
  if (failures) process.exitCode = 1;
}

run();
