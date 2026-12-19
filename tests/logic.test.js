/* tests/logic.test.js —— 不依赖任何第三方库的逻辑自测。
   运行： node tests/logic.test.js
   覆盖：前后调换（7/6/5 人）、整组左右轮换、固定位与锁定、示例班级整轮调位、撤销/快照、xlsx 字节头。 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------ 最小 DOM 环境 ------------------------------ */
function fakeNode(tag) {
  return {
    tagName: tag, className: '', textContent: '', innerHTML: '',
    style: {}, dataset: {}, children: [], hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, closest() { return null; },
    parentNode: null, firstChild: null,
    offsetWidth: 120, offsetHeight: 40,
    getBoundingClientRect() { return { left: 0, top: 0, right: 120, bottom: 40, width: 120, height: 40 }; }
  };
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
global.location = { pathname: '/index.html', href: 'file:///D:/school-position/index.html' };
global.localStorage = {
  _s: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
  setItem(k, v) { this._s[k] = String(v); },
  removeItem(k) { delete this._s[k]; }
};
global.indexedDB = { open() { throw new Error('test: no indexedDB'); } };
global.performance = { now: () => Date.now() };
global.addEventListener = () => {};

/* ------------------------------ 载入源码 ------------------------------ */
// 顺序必须和 index.html 一致：grid 要在 store 之前（store 在加载时就取 App.grid）
['util', 'grid', 'storage', 'store', 'rules', 'versions', 'xlsxwrite'].forEach(function (name) {
  const file = path.join(ROOT, 'src', name + '.js');
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(file, 'utf8'));
});

const App = global.App;
const G = App.grid;
const R = App.rules;

/* ------------------------------ 断言工具 ------------------------------ */
let checks = 0, failures = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; console.log('   ✗ ' + msg); }
}
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  checks++;
  if (a !== b) { failures++; console.log('   ✗ ' + msg + '\n     期望 ' + b + '\n     实际 ' + a); }
}
function section(title) { console.log('\n[' + title + ']'); }

/* ------------------------------ 构造数据 ------------------------------ */
function classroom(rows, seatCols, names, opts) {
  const cls = G.makeClassroom({
    name: '测试班',
    rows: rows,
    seatCols: seatCols,
    aisleAfter: opts && opts.aisleAfter != null ? opts.aisleAfter : undefined,
    fixedSeats: []
  });
  cls.students = names.map(function (n, i) {
    return { id: 's' + i, name: n, gender: 'unknown', locked: false, tags: [] };
  });
  const cols = G.seatCols(cls);
  let k = 0;
  for (let r = 0; r < rows && k < names.length; r++) {
    for (let j = 0; j < cols.length && k < names.length; j++) G.placeAt(cls, cls.students[k++].id, r, cols[j]);
  }
  return cls;
}

function seatNames(cls, r) {
  const out = [];
  const cols = G.seatCols(cls);
  for (let j = 0; j < cols.length; j++) {
    const cc = G.cellAt(cls, r, cols[j]);
    const s = cc && cc.studentId ? G.studentById(cls, cc.studentId) : null;
    out.push(s ? s.name : null);
  }
  return out;
}

function columnNames(cls, c) {
  const out = [];
  for (let r = 0; r < cls.rows; r++) {
    const cc = G.cellAt(cls, r, c);
    const s = cc && cc.studentId ? G.studentById(cls, cc.studentId) : null;
    out.push(s ? s.name : null);
  }
  return out;
}

function allSeatedIds(cls) {
  const ids = [];
  for (let r = 0; r < cls.rows; r++) {
    const cols = G.seatCols(cls);
    for (let j = 0; j < cols.length; j++) {
      const cc = G.cellAt(cls, r, cols[j]);
      if (cc && cc.studentId) ids.push(cc.studentId);
    }
  }
  return ids;
}

/* ============================== 1. 前后调换 ============================== */
section('前后调换：与手算一致');
{
  const c7 = classroom(7, 1, ['1', '2', '3', '4', '5', '6', '7']);
  R.apply(c7, 'rows');
  eq(columnNames(c7, 0), ['5', '6', '7', '1', '2', '3', '4'], '7 人：1234567 → 5671234');

  const c6 = classroom(6, 1, ['1', '2', '3', '4', '5', '6']);
  R.apply(c6, 'rows');
  eq(columnNames(c6, 0), ['4', '5', '6', '1', '2', '3'], '6 人：123456 → 456123');

  const c5 = classroom(5, 1, ['1', '2', '3', '4', '5']);
  R.apply(c5, 'rows');
  eq(columnNames(c5, 0), ['4', '5', '1', '2', '3'], '5 人：12345 → 45123');

  const c3 = classroom(5, 1, ['1', '2', '3']);
  R.apply(c3, 'rows');
  eq(columnNames(c3, 0), ['3', '1', '2', null, null], '3 人 / 5 排：只动有人的位置（k=1），空排留在原地');
}

/* ============================== 2. 整组左右轮换 ============================== */
section('左右轮换：两列一组整体右移两列');
{
  const cls = classroom(2, 8, ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2',
                                'E1', 'E2', 'F1', 'F2', 'G1', 'G2', 'H1', 'H2']);
  R.apply(cls, 'groups');
  eq(seatNames(cls, 0), ['D1', 'D2', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
    '第 1 排：第7/8列 → 第1/2列，其余右移');
  eq(seatNames(cls, 1), ['H1', 'H2', 'E1', 'E2', 'F1', 'F2', 'G1', 'G2'], '第 2 排同样整组轮换');
}

section('左右轮换：整排只要有固定位 → 整排留位');
{
  const cls = classroom(1, 8, ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2']);
  const cols = G.seatCols(cls);
  G.cellAt(cls, 0, cols[1]).fixed = true; // 第 2 列
  G.cellAt(cls, 0, cols[7]).fixed = true; // 第 8 列
  R.apply(cls, 'groups');
  eq(seatNames(cls, 0), ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'],
    '整排有固定位 → 全排原地不动（不拆同桌、不留空位）');
}

section('左右轮换：固定的那排不动，没有固定位的排照旧轮换');
{
  const cls = classroom(2, 8, ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2',
                                'E1', 'E2', 'F1', 'F2', 'G1', 'G2', 'H1', 'H2']);
  const cols = G.seatCols(cls);
  G.cellAt(cls, 0, cols[1]).fixed = true; // 第 1 排第 2 列
  R.apply(cls, 'groups');
  eq(seatNames(cls, 0), ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2'], '有固定位的那排不动');
  eq(seatNames(cls, 1), ['H1', 'H2', 'E1', 'E2', 'F1', 'F2', 'G1', 'G2'], '另一排照常整组右移');
}

/* ============================== 3. 锁定学生 ============================== */
section('锁定：学生不动，别人绕开');
{
  const cls = classroom(7, 1, ['1', '2', '3', '4', '5', '6', '7']);
  cls.students[3].locked = true; // 第 4 个
  R.apply(cls, 'rows');
  const got = columnNames(cls, 0);
  eq(got[3], '4', '锁定的那位留在第 4 排');
  const others = got.filter(function (x) { return x !== '4'; });
  eq(others.slice().sort(), ['1', '2', '3', '5', '6', '7'], '其余 6 人仍在（无丢失/重复）');
}

/* ============================== 4. 示例班级 ============================== */
section('示例班级（四（6）班 48 人 / 7 排 / 8 列 / 3 过道）');
{
  (0, eval)(fs.readFileSync(path.join(ROOT, 'samples', 'seed.js'), 'utf8'));
  const seed = global.SEAT_SEED;

  function buildFromSeed() {
    const cls = G.makeClassroom({ name: seed.name, rows: seed.rows, seatCols: seed.seatCols, aisleAfter: seed.aisleAfter, fixedSeats: [] });
    cls.students = seed.students.map(function (s, i) {
      return { id: 'seed-' + i, name: s.name, gender: 'unknown', locked: false, tags: [] };
    });
    seed.cells.forEach(function (cell) {
      const c = G.colOfOrdinal(cls, cell.ord);
      const cc = G.cellAt(cls, cell.r, c);
      if (cc && cc.type === 'seat') cc.studentId = cls.students[cell.i].id;
    });
    seed.fixed.forEach(function (f) {
      const c = G.colOfOrdinal(cls, f.ord);
      const cc = G.cellAt(cls, f.r, c);
      if (cc && cc.type === 'seat') cc.fixed = true;
    });
    G.normalize(cls);
    return cls;
  }

  const cls = buildFromSeed();
  ok(seed.students.length === 48, '示例 48 人');
  ok(G.seatedCount(cls) === 48, '示例班 48 人都已入座，实际 ' + G.seatedCount(cls));
  ok(G.groups(cls).length === 4, '4 组');
  eq(G.groups(cls).map(function (g) { return g.length; }), [2, 2, 2, 2], '每组 2 座');

  const anchorIds = [
    G.cellAt(cls, 5, G.colOfOrdinal(cls, 8)).studentId,
    G.cellAt(cls, 5, G.colOfOrdinal(cls, 2)).studentId
  ];
  const anchorNames = anchorIds.map(function (id) { return G.studentById(cls, id).name; });
  eq(anchorNames, ['小睿', '小禾'], '固定位就是小睿（第8列）与小禾（第2列）');

  R.apply(cls, 'full');

  eq([
    G.cellAt(cls, 5, G.colOfOrdinal(cls, 8)).studentId,
    G.cellAt(cls, 5, G.colOfOrdinal(cls, 2)).studentId
  ], anchorIds, '整轮调位后两位固定学生一格未动');

  const ids = allSeatedIds(cls);
  eq(ids.length, 48, '调位后仍 48 人入座');
  eq(new Set(ids).size, 48, '没有重复的人');
  const missing = cls.students.filter(function (s) { return ids.indexOf(s.id) < 0; });
  eq(missing.length, 0, '没有学生被挤掉');

  // 后排（第 7 排，只有第 3/4 列有人）的两组：调完仍在第 3/4 列（前后移了 3 排后的位置由人数决定）
  const backRow = seatNames(cls, 6).filter(Boolean);
  eq(backRow.length, 2, '第 7 排仍是 2 人');

  // 再跑一轮，仍不丢人
  R.apply(cls, 'full');
  ok(G.seatedCount(cls) === 48, '连续两轮调位后仍 48 人');
  eq(new Set(allSeatedIds(cls)).size, 48, '连续两轮后无重复');
}

/* ============================== 5. 撤销 / 快照 ============================== */
section('撤销与快照');
{
  const cls = classroom(2, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'], { aisleAfter: [2] });
  const payload = {
    schema: 1, app: 'class-seat', savedAt: Date.now(), current: cls, versions: []
  };
  App.store.init(payload, 'test');
  App.store.mutate('改名', function (c) {
    c.students[0].name = '甲甲';
  });
  eq(G.studentById(App.getCls(), 's0').name, '甲甲', '改名生效');
  eq(App.store.canUndo(), true, '改名可以撤销');
  App.store.undo();
  eq(G.studentById(App.getCls(), 's0').name, '甲', '撤销后改回原名');

  const v = App.versions.save({ name: '第一轮' });
  ok(!!v.id, '快照存下来了');
  const snapName = App.versions.summary(v).people;
  eq(snapName, 8, '快照记住 8 个人');

  App.store.mutate('调位', function (c) {
    R.apply(c, 'rows');
  });
  ok(seatNames(App.getCls(), 0).join() !== seatNames(cls, 0).join(), '调位改变了座位');
  App.versions.restore(v.id);
  eq(seatNames(App.getCls(), 0), ['甲', '乙', '丙', '丁'], '恢复快照后座位回到原样');
  ok(App.versions.list().some(function (x) { return x.kind === 'auto'; }), '恢复前自动备份了一份');
}

/* ============================== 6. 网格一致性 ============================== */
section('网格：编号、列号、过道、重建');
{
  const cls = classroom(3, 8, [], {});
  eq(G.seatNumbers(cls)['0,' + G.seatCols(cls)[0]], 1, '第 1 排第 1 列是 1 号');
  eq(G.seatNumbers(cls)['0,' + G.seatCols(cls)[7]], 8, '第 1 排第 8 列是 8 号');
  eq(G.seatNumbers(cls)['1,' + G.seatCols(cls)[0]], 9, '第 2 排第 1 列是 9 号');
  eq(G.ordinalOf(cls, G.seatCols(cls)[7]), 8, '第 8 列的列号');
  eq(G.aisleCols(cls).length, 3, '3 条过道');
  eq(G.cols === undefined, true, '(占位)');
  eq(cls.cols, 11, '8 座位 + 3 过道 = 11 列');

  // 重复引用应被清掉
  const dup = classroom(1, 2, ['A', 'B']);
  G.cellAt(dup, 0, G.seatCols(dup)[1]).studentId = 's0';
  G.normalize(dup);
  eq([G.cellAt(dup, 0, G.seatCols(dup)[0]).studentId, G.cellAt(dup, 0, G.seatCols(dup)[1]).studentId],
    ['s0', null], '同一人占两格 → 只保留第一个');

  // 重建：7×8 → 6×8，保留的人留在原排原列
  const re = classroom(7, 8, ['A', 'B']);
  const before = G.findSeat(re, 's0');
  G.rebuild(re, { rows: 6, seatCols: 8, aisleAfter: [2, 4, 6] });
  const after = G.findSeat(re, 's0');
  eq([after.r, after.c], [before.r, before.c], '改排数后 A 还在原来的位置');
}

/* ============================== 7. xlsx 写出 ============================== */
section('xlsx 写出（存储式 zip）');
{
  const bytes = App.xlsxwrite.build({
    name: '测试',
    sheets: [{
      name: '座位表',
      cols: [11, 11, 3, 11],
      rows: [
        { h: 30, cells: [{ v: '标题', s: 'title' }, null, null, null] },
        { h: 26, cells: [{ v: '甲', s: 'seat' }, { v: '乙', s: 'fixed' }, null, { v: '丙', s: 'empty' }] },
        { h: 22, cells: [{ v: '第1列', s: 'label' }, { v: '第2列', s: 'label' }] }
      ],
      merges: ['A1:D1'],
      landscape: true
    }]
  });
  eq([bytes[0], bytes[1], bytes[2], bytes[3]], [0x50, 0x4b, 0x03, 0x04], '是 zip 头（PK\\x03\\x04）');
  fs.writeFileSync(path.join(require('os').tmpdir(), 'seat-logic-test.xlsx'), Buffer.from(bytes));
  ok(bytes.length > 1000, '字节数看起来正常：' + bytes.length);
}

/* ------------------------------ 汇总 ------------------------------ */
console.log('\n' + (failures ? '✗ 失败 ' + failures + ' / ' : '✓ 全部通过 ') + checks + ' 项检查');
process.exit(failures ? 1 : 0);
