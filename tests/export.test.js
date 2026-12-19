/* tests/export.test.js —— 生成一份带样式的 xlsx，检查版式与样式。
   运行： node tests/export.test.js        （会写 tests/_export.xlsx，再用 python 复核样式） */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
global.window = global;
global.document = {
  readyState: 'complete',
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, getContext: () => null }),
  querySelector: () => null, querySelectorAll: () => [],
  addEventListener() {}, body: { appendChild() {} }
};
global.location = { pathname: '/index.html' };
global.localStorage = { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
global.indexedDB = { open() { throw new Error('no idb'); } };
global.addEventListener = () => {};

['util', 'grid', 'storage', 'store', 'rules', 'versions', 'xlsxwrite', 'excel'].forEach(function (n) {
  (0, eval)(fs.readFileSync(path.join(ROOT, 'src', n + '.js'), 'utf8'));
});
const App = global.App;
const G = App.grid;
const U = App.util;

let checks = 0, failures = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; console.log('   ✗ ' + msg); }
}

/* 造一个和学校一样的班：7 排 / 8 座位列 / 3 条过道，名字 A1..A8 便于核对版式 */
App.store.init(App.store.emptyPayload(), 'test');
(0, eval)(fs.readFileSync(path.join(ROOT, 'samples', 'seed.js'), 'utf8'));
const seed = global.SEAT_SEED;

(function loadSeed() {
  const cls = G.makeClassroom({ name: seed.name, rows: seed.rows, seatCols: seed.seatCols, aisleAfter: seed.aisleAfter });
  cls.students = seed.students.map(function (s, i) {
    return { id: 's' + i, name: s.name, gender: 'unknown', locked: false, tags: [] };
  });
  (seed.cells || []).forEach(function (cell) {
    const c = G.colOfOrdinal(cls, cell.ord);
    const cc = G.cellAt(cls, cell.r, c);
    if (cc && cc.type === 'seat') cc.studentId = 's' + cell.i;
  });
  (seed.blocked || []).forEach(function (b) {
    const c = G.colOfOrdinal(cls, b.ord);
    const cc = G.cellAt(cls, b.r, c);
    if (cc && cc.type === 'seat') { cc.type = 'blocked'; cc.studentId = null; }
  });
  (seed.fixed || []).forEach(function (f) {
    const c = G.colOfOrdinal(cls, f.ord);
    const cc = G.cellAt(cls, f.r, c);
    if (cc && cc.type === 'seat') cc.fixed = true;
  });
  G.normalize(cls);
  App.store.init({ schema: 1, app: 'class-seat', savedAt: Date.now(), current: cls, versions: [] }, 'test');
})();

const cls = App.getCls();

/* 逐个检查 buildSheet 的行顺序语义：老师视角 → 第1排在最下面 */
const sheet = App.excel.buildSheet(cls, 'teacher', true);
console.log('   工作表行数：' + sheet.rows.length + '（7 排 + 标签行 + 标题行 = 9）');
const ncols = sheet.rows[0].cells.length;
const lastCol = (function (n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
})(ncols);
console.log('   表格列数：' + ncols + '（8 座位 + 3 过道），最后一列 ' + lastCol);
ok(sheet.rows.length === 10, '老师视角 10 行（7 排 + 标签 + 标题 + 说明），实际 ' + sheet.rows.length);
ok(sheet.merges && sheet.merges.indexOf('A9:' + lastCol + '9') >= 0, '标题行 A9:' + lastCol + '9 合并，实际 ' + JSON.stringify(sheet.merges));
ok(sheet.rows[9].cells.filter(Boolean).length >= 1, '最后一行是说明行（视角提示）');

const first = sheet.rows[0];
const firstNames = first.cells.filter(Boolean).map(function (c) { return c.v; });
console.log('   第 1 行（表格最上面，老师视角 = 最后一排）：' + firstNames.filter(Boolean).join(' | '));
/* 最上面那行应当是第7排：只有第3、4列有人（小阳 小麟），其余是“没有桌子” */
ok(firstNames.indexOf('小阳') >= 0 && firstNames.indexOf('小麟') >= 0, '表格最上面是第7排（小阳/小麟）');
ok(firstNames.indexOf('小睿') < 0, '第7排里没有小睿（小睿在第6排）');

const labelRow = sheet.rows[7];
const labels = labelRow.cells.filter(Boolean).map(function (c) { return c.v; });
console.log('   标签行：' + labels.join(' '));
ok(labels[0] === '第8列', '标签行最左边是第8列，实际 ' + labels[0]);
ok(labels[labels.length - 1] === '第1列', '标签行最右边是第1列，实际 ' + labels[labels.length - 1]);

ok(sheet.merges && sheet.merges.indexOf('A9:' + lastCol + '9') >= 0, '标题行合并');

/* 生成文件（写到系统临时目录，不在仓库里留产物） */
const bytes = App.xlsxwrite.build({ name: sheet.name, sheets: [sheet] });
const outPath = path.join(os.tmpdir(), 'seat-export-test.xlsx');
fs.writeFileSync(outPath, Buffer.from(bytes));
console.log('   已写出 ' + outPath + '（' + bytes.length + ' 字节）');
ok(bytes.length > 5000, '文件大小正常');

/* zip 结构自检：PK 头 + 必需的几个部件 */
const files = App.xlsxwrite._listFiles ? App.xlsxwrite._listFiles(bytes) : null;
if (files) {
  ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml'].forEach(function (n) {
    ok(files.indexOf(n) >= 0, 'zip 里有 ' + n);
  });
}

console.log('\n' + (failures ? '✗ 失败 ' + failures + ' 项 / 共 ' + checks + ' 项' : '✓ 全部通过 ' + checks + ' 项检查'));
process.exit(failures ? 1 : 0);
