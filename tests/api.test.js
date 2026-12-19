/* tests/api.test.js —— 接口完整性检查：源码里用到的每一个 App.<模块>.<名字> 都必须真的存在。
   这类「导漏了」的 bug 在浏览器里才炸（Uncaught TypeError: G.xxx is not a function），
   而且往往藏在低频菜单里，所以用一个静态扫描把它们钉住。

   运行： node tests/api.test.js */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------ 最小 DOM 环境 ------------------------------ */
function fakeNode(tag) {
  const node = {
    tagName: tag, className: '', textContent: '', innerHTML: '',
    style: {}, dataset: {}, children: [], hidden: false, value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, blur() {}, closest() { return null; },
    parentNode: null, firstChild: null, lastChild: null,
    offsetWidth: 120, offsetHeight: 40,
    getBoundingClientRect() { return { left: 0, top: 0, right: 120, bottom: 40, width: 120, height: 40 }; }
  };
  return node;
}

global.window = global;
global.document = {
  readyState: 'complete',
  createElement: fakeNode,
  createTextNode: (t) => ({ textContent: t }),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {},
  body: fakeNode('body'),
  documentElement: fakeNode('html'),
  activeElement: null,
  title: 'test'
};
global.location = { pathname: '/index.html', href: 'http://127.0.0.1:8787/index.html', search: '' };
try { Object.defineProperty(global, 'navigator', { value: { userAgent: 'node' }, configurable: true }); } catch (e) { /* Node 24 自带 navigator */ }
global.localStorage = {
  _s: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
  setItem(k, v) { this._s[k] = String(v); },
  removeItem(k) { delete this._s[k]; }
};
global.indexedDB = { open() { throw new Error('test: no indexedDB'); } };
global.performance = { now: () => Date.now() };
global.addEventListener = () => {};
global.setTimeout = global.setTimeout;
global.requestAnimationFrame = (fn) => setTimeout(fn, 16);
global.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
global.XLSX = { read: () => ({ SheetNames: [], Sheets: {} }) };
global.SEAT_SEED = undefined;

/* ------------------------------ 载入源码（与 index.html 同序） ------------------------------ */
const ORDER = ['util', 'grid', 'storage', 'store', 'rules', 'versions', 'flows', 'shift', 'xlsxwrite', 'excel', 'render', 'dnd', 'anim','tour', 'ui'];
const loaded = [];
ORDER.forEach(function (name) {
  const file = path.join(ROOT, 'src', name + '.js');
  try {
    // eslint-disable-next-line no-eval
    (0, eval)(fs.readFileSync(file, 'utf8'));
    loaded.push(name);
  } catch (err) {
    console.log('✗ 载入 ' + name + '.js 失败：' + err.message);
    process.exitCode = 1;
  }
});

const App = global.App;
let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('✓ ' + name + (extra ? '  · ' + extra : '')); }
  else { fail++; console.log('✗ ' + name + (extra ? '  · ' + extra : '')); }
}

ok('全部模块都载入成功', loaded.length === ORDER.length, loaded.join(','));
ok('App 命名空间存在', !!App);

/* ------------------------------ 扫描源码里的调用 ------------------------------ */
const files = [];
fs.readdirSync(path.join(ROOT, 'src')).forEach(function (f) {
  if (f.slice(-3) === '.js') files.push(path.join(ROOT, 'src', f));
});
files.push(path.join(ROOT, 'index.html'));
files.push(path.join(ROOT, 'tests', 'ui.smoke.html'));

const refs = new Map(); // "mod.name" -> 出现位置
files.forEach(function (file) {
  const text = fs.readFileSync(file, 'utf8');
  const re = /App\s*\.\s*([a-z]+)\s*\.\s*([A-Za-z_$][0-9A-Za-z_$]*)/g;
  let m;
  while ((m = re.exec(text))) {
    const key = m[1] + '.' + m[2];
    if (!refs.has(key)) refs.set(key, path.basename(file));
  }
});

ok('扫到了调用点', refs.size > 30, refs.size + ' 处');

const missing = [];
refs.forEach(function (where, key) {
  const parts = key.split('.');
  const mod = App[parts[0]];
  if (!mod) { missing.push(key + '（模块 ' + parts[0] + ' 不存在，见 ' + where + '）'); return; }
  if (typeof mod[parts[1]] === 'undefined') missing.push(key + '（见 ' + where + '）');
});

ok('源码里调用的接口都存在', missing.length === 0, missing.join(' / '));

/* ------------------------------ 反向检查：App 的每个模块都导出了东西 ------------------------------ */
ORDER.forEach(function (name) {
  const mod = App[name];
  if (!mod) { ok('App.' + name + ' 已导出', false); return; }
  const keys = Object.keys(mod);
  ok('App.' + name + ' 有导出（' + keys.length + ' 个）', keys.length > 0, keys.slice(0, 8).join(','));
});

/* ------------------------------ 关键接口签名抽查 ------------------------------ */
ok('App.store.mutate 是函数', typeof App.store.mutate === 'function');
ok('App.store.emptyPayload 是函数', typeof App.store.emptyPayload === 'function');
ok('App.grid.defaultAislesCustom 是函数', typeof App.grid.defaultAislesCustom === 'function');
ok('App.ui.showAbout 是函数', typeof App.ui.showAbout === 'function');
ok('App.ui.openExportDialog 是函数', typeof App.ui.openExportDialog === 'function');
ok('App.ui.openImportDialog 是函数', typeof App.ui.openImportDialog === 'function');
ok('App.storage.FILES 有 main/backup', !!(App.storage.FILES && App.storage.FILES.main && App.storage.FILES.backup));

console.log('');
console.log(fail ? ('共 ' + fail + ' 项失败 / ' + pass + ' 项通过') : ('全部通过 · ' + pass + ' 项'));
process.exitCode = fail ? 1 : 0;
