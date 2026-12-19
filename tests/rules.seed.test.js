/* tests/rules.seed.test.js —— 把老师口述的换位规则变成断言（黄金用例）。
   口述规则（m00052）：两列一组整体向高数列挪两列；第8列/第2列最后一个位置固定；
   换列之前先做前后调换：1234567→5671234、123456→456123、12345→45123。
   运行： node tests/rules.seed.test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

global.window = global;
global.document = { readyState: 'complete', createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {}, getContext: () => null }), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { appendChild() {} } };
global.location = { pathname: '/index.html' };
global.localStorage = { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
global.indexedDB = { open() { throw new Error('no idb'); } };
global.addEventListener = () => {};

['util', 'grid', 'storage', 'store', 'rules', 'versions', 'xlsxwrite', 'excel'].forEach(function (n) {
  (0, eval)(fs.readFileSync(path.join(ROOT, 'src', n + '.js'), 'utf8'));
});
(0, eval)(fs.readFileSync(path.join(ROOT, 'samples', 'seed.js'), 'utf8'));
const App = global.App;
const G = App.grid;
const seed = global.SEAT_SEED;

let checks = 0, failures = 0;
function eq(a, b, msg) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  checks++;
  if (x !== y) { failures++; console.log('   ✗ ' + msg + '\n     期望 ' + y + '\n     实际 ' + x); }
}

function buildClass() {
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
  return cls;
}

/** 取某一排（1 起）从第1列到第8列的名字，空格记作 null */
function rowNames(cls, rank1) {
  const out = [];
  G.seatOrdinals(cls).forEach(function (c) {
    const cc = G.cellAt(cls, rank1 - 1, c);
    out.push(cc && cc.studentId ? G.studentById(cls, cc.studentId).name : null);
  });
  return out;
}
/** 取某一列（第N列）从第1排到第N排的名字 */
function colNames(cls, ord) {
  const out = [];
  const c = G.colOfOrdinal(cls, ord);
  for (let r = 0; r < cls.rows; r++) {
    const cc = G.cellAt(cls, r, c);
    out.push(cc && cc.studentId ? G.studentById(cls, cc.studentId).name : (cc && cc.type === 'blocked' ? '·无桌' : null));
  }
  return out;
}

/* ------------------------------ 0. 基线 ------------------------------ */
const base = buildClass();
eq(G.seatedCount(base), 48, '示例班级 48 人入座');
eq(rowNames(base, 1), ['小宸', '小诗', '小航', '大睿', '小廷', '小淇', '小桐', '小昕'], '基线：第1排');
eq(rowNames(base, 7), [null, null, '小麟', '小阳', null, null, null, null], '基线：第7排只有第3、4列（其余无桌）');
eq(colNames(base, 2), ['小诗', '小宇', '小露', '小达', '小嘉', '小禾', '·无桌'], '基线：第2列');
eq(colNames(base, 1), ['小宸', '小澄', '小轩(2)', '小苛', '小瑾', null, '·无桌'], '基线：第1列');

/* ------------------------------ 1. 只做前后调换 ------------------------------ */
const rowsOnly = buildClass();
App.rules.opRows(rowsOnly);

/* 第2列 5 个可动人（第6排小禾固定被摘出）：12345 → 45123 */
eq(colNames(rowsOnly, 2), ['小达', '小嘉', '小诗', '小宇', '小露', '小禾', '·无桌'],
  '第2列 5 人：12345 → 45123，小禾不动');
/* 第1列 5 个可动人（第6排空、第7排无桌）：12345 → 45123 */
eq(colNames(rowsOnly, 1), ['小苛', '小瑾', '小宸', '小澄', '小轩(2)', null, '·无桌'],
  '第1列 5 人：12345 → 45123');
/* 第3列 7 人：1234567 → 5671234 */
eq(colNames(rowsOnly, 3), ['小彤', '小兴', '小麟', '小航', '小辰', '小乐', '大然'],
  '第3列 7 人：1234567 → 5671234');

/* 固定位在前后调换里也不许动 */
eq(colNames(rowsOnly, 8)[5], '小睿', '前后调换后小睿仍在第6排第8列');
eq(colNames(rowsOnly, 2)[5], '小禾', '前后调换后小禾仍在第6排第2列');

/* ------------------------------ 2. 前后 + 左右 ------------------------------ */
const full = buildClass();
App.rules.opRows(full);
App.rules.opGroups(full);

/* 第1排：每组（两列）整体向高列挪两列，第7/8列回到第1/2列 */
eq(rowNames(full, 1), ['小仪', '小枫', '小苛', '小达', '小彤', '小轩', '小薇', '小杰'],
  '第1排：组4→组1、组1→组2、组2→组3、组3→组4');

/* 第6排有固定位：整排留位（老师要求「撞到固定位就不动、保留其位置」） */
eq(rowNames(full, 6), [null, '小禾', '小乐', '小粤', '小霖', '大桐', null, '小睿'],
  '第6排：整排有固定位 → 左右轮换整排留位');

/* 第7排只有组2有人：单组不动 */
eq(rowNames(full, 7), [null, null, '大然', '小欣', null, null, null, null],
  '第7排只有一组可动 → 原地不动');

/* 固定位始终不动 */
eq(colNames(full, 8)[5], '小睿', '前后+左右之后小睿不动');
eq(colNames(full, 2)[5], '小禾', '前后+左右之后小禾不动');
eq(G.seatedCount(full), 48, '调位不会丢人');

/* 空座位不会被填：第6排第1列、第7列仍然空着 */
eq(rowNames(full, 6)[0], null, '第6排第1列仍是空位');
eq(rowNames(full, 6)[6], null, '第6排第7列仍是空位');

/* 幂等性：再调一次仍是 48 人，且固定位不动 */
const twice = buildClass();
App.rules.apply(twice, 'full');
App.rules.apply(twice, 'full');
eq(G.seatedCount(twice), 48, '连续两次调位仍是 48 人');
eq(colNames(twice, 8)[5], '小睿', '连续两次调位小睿仍固定');
eq(colNames(twice, 2)[5], '小禾', '连续两次调位小禾仍固定');

console.log('\n' + (failures ? '✗ 失败 ' + failures + ' 项 / 共 ' + checks + ' 项' : '✓ 全部通过 ' + checks + ' 项检查'));
process.exit(failures ? 1 : 0);
