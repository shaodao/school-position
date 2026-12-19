/* tests/import.test.js —— 用真实样例 xlsx 验证导入识别。
   运行： node tests/import.test.js
   样例： tests/sample.xlsx（从学校现用文件拷贝，见 README）*/
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* 最小 DOM/localStorage 环境（storage/store 需要） */
global.window = global;
global.document = {
  readyState: 'complete',
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, getContext: () => null }),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener() {}, body: { appendChild() {} }
};
global.location = { pathname: '/index.html', href: 'file:///D:/workArea/school-position/index.html' };
global.localStorage = { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
global.indexedDB = { open() { throw new Error('no idb'); } };
global.addEventListener = () => {};
global.Uint8Array = Uint8Array;

['util', 'grid', 'storage', 'store', 'rules', 'versions', 'xlsxwrite', 'excel'].forEach(function (n) {
  (0, eval)(fs.readFileSync(path.join(ROOT, 'src', n + '.js'), 'utf8'));
});

/* SheetJS（导入用），加载后挂在 global.XLSX 上 */
(0, eval)(fs.readFileSync(path.join(ROOT, 'vendor', 'xlsx.full.min.js'), 'utf8'));
if (!global.XLSX) throw new Error('SheetJS 没加载成功');

const App = global.App;
const G = App.grid;
const E = App.excel;

let checks = 0, failures = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; console.log('   ✗ ' + msg); }
}
function eq(a, b, msg) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  checks++;
  if (x !== y) { failures++; console.log('   ✗ ' + msg + '\n     期望 ' + y + '\n     实际 ' + x); }
}
function section(t) { console.log('\n[' + t + ']'); }

const samplePath = path.join(__dirname, 'sample.xlsx');
if (!fs.existsSync(samplePath)) {
  console.log('缺少 tests/sample.xlsx，跳过导入测试');
  process.exit(0);
}

/* ------------------------------ 1. 解析真实样例 ------------------------------ */
section('解析学校现用样例（四（6）班座位11.11.xlsx）');
const buf = new Uint8Array(fs.readFileSync(samplePath));
const parsed = E.parseWorkbook(buf);
console.log('   标题：' + parsed.title);
console.log('   年级班级：' + (parsed.className || '—'));
console.log('   识别：' + parsed.rows + ' 排 × ' + parsed.seatCols + ' 列，' + parsed.students.length + ' 人');
if (parsed.warnings && parsed.warnings.length) console.log('   提示：' + parsed.warnings.join(' / '));

ok(parsed.students.length === 48, '识别出 48 个学生，实际 ' + parsed.students.length);
ok(parsed.rows === 7, '识别出 7 排，实际 ' + parsed.rows);
ok(parsed.seatCols === 8, '识别出 8 列座位，实际 ' + parsed.seatCols);
ok(parsed.hasLabels === true, '识别到「第N列」标签行');
ok(/四（6）班|四(6)班/.test(parsed.title || parsed.className || ''), '标题里带班级名：' + parsed.title);

/* 样例的固定位：小睿在第8列、小禾在第2列（都是最后一个有人的位置） */
const bySeat = parsed.cells.map(function (c) {
  return { r: c.r, ord: c.ord, name: c.name };
});
const rui = bySeat.filter(function (c) { return c.name === '小睿'; })[0];
const he = bySeat.filter(function (c) { return c.name === '小禾'; })[0];
ok(rui && rui.ord === 8, '小睿在第8列，实际 ' + (rui ? rui.ord : '找不到'));
ok(he && he.ord === 2, '小禾在第2列，实际 ' + (he ? he.ord : '找不到'));

/* 第7排只有 第3、4列 有人 */
const row7 = bySeat.filter(function (c) { return c.r === 6; });
eq(row7.map(function (c) { return c.ord; }).sort(), [3, 4], '最后一排（第7排）只有第3、4列有人');

/* ------------------------------ 2. 导入后与 seed.js 一致 ------------------------------ */
section('导入结果与示例班级一致');
(0, eval)(fs.readFileSync(path.join(ROOT, 'samples', 'seed.js'), 'utf8'));
const seed = global.SEAT_SEED;

App.store.init(App.store.emptyPayload(), 'test');
/* 导入默认不打固定位（老师自己的安排），这里先按默认导入 */
E.applyImport(parsed, 'replace', {});
const cls = App.getCls();
console.log('   ' + JSON.stringify(App.store.state.versions.map(function (v) { return v.name; })));
ok(cls.students.length === 48, '导入后 48 人');
ok(G.seatedCount(cls) === 48, '导入后 48 人全部入座，实际 ' + G.seatedCount(cls));

/* 逐个座位对照 seed.cells（重名会带 (1)(2) 后缀，比较时只看本名） */
const base = function (n) { return String(n || '').replace(/[（(]\d+[)）]$/, ''); };
let mismatch = 0;
seed.cells.forEach(function (cell) {
  const c = G.colOfOrdinal(cls, cell.ord);
  const cc = G.cellAt(cls, cell.r, c);
  const name = cc && cc.studentId ? G.studentById(cls, cc.studentId).name : null;
  const expect = seed.students[cell.i].name;
  if (base(name) !== base(expect)) {
    mismatch++;
    if (mismatch <= 5) console.log('   ✗ 第' + (cell.r + 1) + '排 第' + cell.ord + '列：期望 ' + expect + '，实际 ' + name);
  }
});
ok(mismatch === 0, '48 个座位与样例逐格一致（不一致 ' + mismatch + ' 处）');

/* 默认导入不应该自己打固定位 */
const fixedInCls = function (c) {
  let n = 0;
  for (let r = 0; r < c.rows; r++) {
    for (let col = 0; col < c.cols; col++) {
      const cc = G.cellAt(c, r, col);
      if (cc && cc.type === 'seat' && cc.fixed) n += 1;
    }
  }
  return n;
};
ok(fixedInCls(cls) === 0, '默认导入不带固定位，实际 ' + fixedInCls(cls));
ok(G.isBlocked(cls, 5, G.colOfOrdinal(cls, 8)) === false, '第6排第8列（小睿）是普通座位，不是固定位');

/* 显式要求时才按默认位置打固定位（保留能力，界面上已不再默认勾选） */
E.applyImport(parsed, 'replace', { defaultFixed: true });
const clsF = App.getCls();
ok(fixedInCls(clsF) === 2, '显式 defaultFixed:true 时固定位是 2 个，实际 ' + fixedInCls(clsF));
ok(G.cellAt(clsF, 5, G.colOfOrdinal(clsF, 8)).fixed === true, '第6排第8列（小睿）是固定位');
ok(G.cellAt(clsF, 5, G.colOfOrdinal(clsF, 2)).fixed === true, '第6排第2列（小禾）是固定位');

console.log('\n' + (failures ? '✗ 失败 ' + failures + ' 项 / 共 ' + checks + ' 项' : '✓ 全部通过 ' + checks + ' 项检查'));
process.exit(failures ? 1 : 0);
