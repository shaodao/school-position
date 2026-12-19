/* tests/shift.test.js —— 「一步挪」批量平移的自测。
   运行：node tests/shift.test.js
   覆盖：按列挪（循环补位/碰边界停住）、只挪前几排/后几排、含固定位的排留位、
   奇偶蛇形、首尾两列互换、上下两半互换、按排挪（滚动/前几排到末尾/有固定位时拒做）、参数防呆。 */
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

/* ------------------------------ 载入源码 ------------------------------ */
// 顺序与 index.html 一致（grid 必须在 store 之前）
['util', 'grid', 'storage', 'store', 'rules', 'versions', 'flows', 'shift'].forEach(function (name) {
  const file = path.join(ROOT, 'src', name + '.js');
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(file, 'utf8'));
});

const App = global.App;
const G = App.grid;
const S = App.shift;

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; return true; }
  fail++; failures.push(label + (extra ? '  → ' + extra : ''));
  return false;
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  return ok(a === e, label, 'got ' + a + ' want ' + e);
}

/** 造一个干净的班：rows 排 × seatCols 座，2 座一条过道；names 按排、列顺序坐满 */
function makeClass(rows, seatCols, names) {
  const cls = G.makeClassroom({ name: '测试班', rows: rows, seatCols: seatCols });
  cls.students = names.map(function (n, i) { return { id: 's' + i, name: n, locked: false, gender: 'unknown', tags: [] }; });
  const cols = G.seatCols(cls);
  let k = 0;
  for (let r = 0; r < cls.rows; r++) {
    for (let i = 0; i < cols.length; i++) {
      if (k >= cls.students.length) break;
      G.cellAt(cls, r, cols[i]).studentId = cls.students[k].id;
      k++;
    }
  }
  App.store.replaceClassroom(cls, '造班');
  // 默认固定位会落在倒数第二排，测试里先清掉，按需再加
  clearFixed(App.getCls());
  return App.getCls();
}

function clearFixed(cls) {
  for (let r = 0; r < cls.rows; r++) {
    for (let c = 0; c < cls.cols; c++) {
      const cc = G.cellAt(cls, r, c);
      if (cc && cc.type === 'seat') cc.fixed = false;
    }
  }
}

/** 某排的姓名列表（按第1列→最后一列） */
function rowNames(cls, r) {
  const cols = G.seatCols(cls);
  return cols.map(function (c) {
    const cc = G.cellAt(cls, r, c);
    const stu = cc && cc.studentId ? G.studentById(cls, cc.studentId) : null;
    return stu ? stu.name : null;
  });
}

function allNames(cls) {
  const out = [];
  for (let r = 0; r < cls.rows; r++) out.push(rowNames(cls, r));
  return out;
}

const A = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'];
const Bn = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'];

/* ------------------------------ 1. 按列挪 ------------------------------ */
let cls = makeClass(2, 8, A.concat(Bn));
let before = allNames(cls);
let res = S.opShift(cls, { kind: 'cols', rows: 'all', dist: 1, overflow: 'wrap' });
ok(res.ok, '全部排向右挪 1 列：可以执行', res.note);
eq(rowNames(cls, 0), ['a8', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'], '第 1 排循环补位（a8 从左边回来）');
eq(rowNames(cls, 1), ['b8', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'], '第 2 排也自己滚动');

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'cols', rows: 'all', dist: -1, overflow: 'wrap' });
ok(res.ok, '全部排向左挪 1 列：可以执行', res.note);
eq(rowNames(cls, 0), ['a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a1'], '向左挪：a1 转到最后');

cls = makeClass(2, 8, A.concat(Bn));
before = allNames(cls);
res = S.opShift(cls, { kind: 'cols', rows: 'all', dist: 1, overflow: 'stop' });
ok(res.ok === false, '碰边界停住：会越界的一排整体不动', res.note);
eq(allNames(cls), before, '停住模式下座位一个人都没动');

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'cols', rows: 'front', n: 1, dist: 1, overflow: 'wrap' });
ok(res.ok, '只挪前 1 排', res.note);
eq(rowNames(cls, 0), ['a8', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'], '前 1 排挪了');
eq(rowNames(cls, 1), Bn, '第 2 排没被动过');

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'cols', rows: 'back', n: 1, dist: 2, overflow: 'wrap' });
ok(res.ok, '只挪后 1 排', res.note);
eq(rowNames(cls, 1), ['b7', 'b8', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6'], '后 1 排向右 2 列');
eq(rowNames(cls, 0), A, '第 1 排没被动过');

/* 左右挪（转的是每一排）：只要选中的排里有固定位，整次不做（老师定的规则） */
cls = makeClass(2, 8, A.concat(Bn));
G.cellAt(cls, 0, G.seatCols(cls)[1]).fixed = true;
before = allNames(cls);
res = S.opShift(cls, { kind: 'cols', rows: 'all', dist: 1, overflow: 'wrap' });
ok(res.ok === false, '左右挪遇到含固定位的排：整次不做', res.note);
ok(res.note.indexOf('第 1 排') >= 0, '提示里点明是哪一排', res.note);
eq(allNames(cls), before, '被拦下时座位一个都没动');

/* 固定位在没被选中的排上（只选后 1 排）→ 照常挪 */
cls = makeClass(2, 8, A.concat(Bn));
G.cellAt(cls, 0, G.seatCols(cls)[1]).fixed = true;
res = S.opShift(cls, { kind: 'cols', rows: 'back', n: 1, dist: 1, overflow: 'wrap' });
ok(res.ok, '固定位不在选中的排里 → 照常挪', res.note);
eq(rowNames(cls, 1), ['b8', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'], '选中的那排照常转一圈');
eq(rowNames(cls, 0), A, '没选中的第 1 排没被动过');

/* ------------------------------ 2. 蛇形 / 首尾 / 上下 ------------------------------ */
cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'snake', rows: 'all', dist: 1, overflow: 'wrap' });
ok(res.ok, '奇偶蛇形错开可以执行', res.note);
eq(rowNames(cls, 0), ['a8', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'], '单数排（第1排）向右 1 列');
eq(rowNames(cls, 1), ['b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b1'], '双数排（第2排）向左 1 列');

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'edges', rows: 'all' });
ok(res.ok, '首尾两列互换可以执行', res.note);
eq(rowNames(cls, 0), ['a8', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a1'], '第 1 排首尾互换');
eq(rowNames(cls, 1), ['b8', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b1'], '第 2 排首尾互换');

/* 上下两半互换：3 排时中间那排不动 */
cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'halves' });
ok(res.ok, '上下两半互换可以执行', res.note);
eq(rowNames(cls, 0), ['c1', 'c2', 'c3', 'c4'], '上半第 1 排换成下半的人');
eq(rowNames(cls, 2), ['a1', 'a2', 'a3', 'a4'], '下半最后一排换成上半的人');
eq(rowNames(cls, 1), ['b1', 'b2', 'b3', 'b4'], '奇数排的中间那排不动');

/* 上下两半互换：一侧有固定位 → 整次拒绝，谁也不动 */
cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
G.cellAt(cls, 0, G.seatCols(cls)[0]).fixed = true;
before = allNames(cls);
res = S.opShift(cls, { kind: 'halves' });
ok(res.ok === false, '上下两半互换碰到固定位：整次拒绝', res.note);
eq(allNames(cls), before, '被拦下时上半、下半都没动');
ok(res.note.indexOf('第 1 排') >= 0, '提示里说明哪一排有固定位', res.note);

/* ------------------------------ 3. 按排挪 ------------------------------ */
cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'rows', where: 'scroll', dist: 1 });
ok(res.ok, '全部排滚动一轮可以执行', res.note);
eq(rowNames(cls, 0), ['c1', 'c2', 'c3', 'c4'], '滚动 1 排：最后一排转到最前面');
eq(rowNames(cls, 1), ['a1', 'a2', 'a3', 'a4'], '原来的第 1 排到第 2 排');

cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'rows', where: 'frontEnd', n: 1 });
ok(res.ok, '前 1 排移到末尾', res.note);
eq(rowNames(cls, 2), ['a1', 'a2', 'a3', 'a4'], '前 1 排到了末尾');

cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'rows', where: 'backFront', n: 1 });
ok(res.ok, '后 1 排移到最前', res.note);
eq(rowNames(cls, 0), ['c1', 'c2', 'c3', 'c4'], '后 1 排到了最前');

/* 短列（有学生的座位少于排数）：默认转动会把空位转到中间；compact 让空位留到最后 */
cls = makeClass(7, 2, ['a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2', 'e1', 'e2']);
res = S.opShift(cls, { kind: 'rows', where: 'frontEnd', n: 3 });
ok(res.ok, '短列前 3 排移到末尾（默认）', res.note);
eq(rowNames(cls, 2), [null, null], '默认：短列中间会出现空位');
cls = makeClass(7, 2, ['a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2', 'e1', 'e2']);
res = S.opShift(cls, { kind: 'rows', where: 'frontEnd', n: 3, compact: true });
ok(res.ok, '短列前 3 排移到末尾（空位留后）', res.note);
eq(rowNames(cls, 0), ['d1', 'd2'], '空位留后：原第 4 排补到最前');
eq(rowNames(cls, 1), ['e1', 'e2'], '空位留后：原第 5 排补到第 2 排');
eq(rowNames(cls, 2), ['a1', 'a2'], '空位留后：原前 3 排接着排，不留空档');
eq(rowNames(cls, 4), ['c1', 'c2'], '空位留后：原第 3 排在最后 3 个有人的座位上');
eq(rowNames(cls, 5), [null, null], '空位留后：空位统一到最后');
ok(S.describe({ kind: 'rows', where: 'frontEnd', n: 3, compact: true }).indexOf('空位统一留在每列最后') >= 0,
  'describe：说清空位留后');

/* 空位留后也适用于「前 n 排往前/往后挪 m 排」的窗口 */
cls = makeClass(7, 2, ['a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2', 'e1', 'e2']);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 2, dist: 4, overflow: 'wrap', compact: true });
ok(res.ok, '窗口内前 2 排往后挪 4 排（空位留后）', res.note);
eq(rowNames(cls, 0), ['c1', 'c2'], '窗口挪动后：原第 3 排补到最前');
eq(rowNames(cls, 2), ['e1', 'e2'], '窗口挪动后：原第 5 排到第 3 排');
eq(rowNames(cls, 3), ['a1', 'a2'], '窗口内空位留后：原第 1 排紧接着排');
eq(rowNames(cls, 4), ['b1', 'b2'], '窗口内空位留后：原第 2 排紧接着排');
eq(rowNames(cls, 5), [null, null], '窗口内空位留后：空位不在窗口中间');
eq(rowNames(cls, 6), [null, null], '窗口外的空位不受影响');

/* 按排方向：碰到固定位/锁定学生 → 整次拒绝，不再跳过固定排 */
cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
G.cellAt(cls, 1, G.seatCols(cls)[0]).fixed = true;      // 第 2 排固定
before = allNames(cls);
res = S.opShift(cls, { kind: 'rows', where: 'scroll', dist: 1 });
ok(res.ok === false, '有固定位的班按排滚动：整次拒绝', res.note);
eq(allNames(cls), before, '被拦下时所有排都没动');
ok(res.note.indexOf('第 2 排') >= 0 && res.note.indexOf('整次不动') >= 0, '提示里说明第 2 排固定', res.note);

/* ------------------------------ 3b. 只挪前/后 n 排，往前/往后 m 排 ------------------------------ */
cls = makeClass(4, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4',
  'c1', 'c2', 'c3', 'c4', 'd1', 'd2', 'd3', 'd4']);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 2, dist: 1, overflow: 'wrap' });
ok(res.ok, '前 2 排往后挪 1 排：可以执行', res.note);
eq(rowNames(cls, 0), ['c1', 'c2', 'c3', 'c4'], '被挤的第 3 排补到最前');
eq(rowNames(cls, 1), ['a1', 'a2', 'a3', 'a4'], '原来的第 1 排退到第 2 排');
eq(rowNames(cls, 2), ['b1', 'b2', 'b3', 'b4'], '原来的第 2 排退到第 3 排');
eq(rowNames(cls, 3), ['d1', 'd2', 'd3', 'd4'], '不在窗口里的第 4 排不动');

cls = makeClass(4, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4',
  'c1', 'c2', 'c3', 'c4', 'd1', 'd2', 'd3', 'd4']);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'back', n: 2, dist: -1, overflow: 'wrap' });
ok(res.ok, '后 2 排往前挪 1 排：可以执行', res.note);
eq(rowNames(cls, 0), ['a1', 'a2', 'a3', 'a4'], '第 1 排不在窗口里，不动');
eq(rowNames(cls, 1), ['c1', 'c2', 'c3', 'c4'], '原来的第 3 排往前挪到第 2 排');
eq(rowNames(cls, 2), ['d1', 'd2', 'd3', 'd4'], '原来的第 4 排往前挪到第 3 排');
eq(rowNames(cls, 3), ['b1', 'b2', 'b3', 'b4'], '被挤的第 2 排从另一头补回到最后一排');

cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 1, dist: 2, overflow: 'wrap' });
ok(res.ok, '前 1 排往后挪 2 排（循环补位）', res.note);
eq(rowNames(cls, 2), ['a1', 'a2', 'a3', 'a4'], '前 1 排停在最后一排');
eq(rowNames(cls, 0), ['b1', 'b2', 'b3', 'b4'], '第 2 排补到最前');

cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
before = allNames(cls);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 1, dist: -1, overflow: 'stop' });
ok(res.ok === false, '碰边界停住：前 1 排往前挪会越界 → 这次不动', res.note);
eq(allNames(cls), before, '停住模式下座位一个人都没动');

cls = makeClass(3, 4, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 1, dist: -1, overflow: 'wrap' });
ok(res.ok, '同样是越界，选「循环补位」就能挪', res.note);
eq(rowNames(cls, 0), ['b1', 'b2', 'b3', 'b4'], '第 2 排补到最前');
eq(rowNames(cls, 2), ['a1', 'a2', 'a3', 'a4'], '第 1 排转到最后一排');

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'list', list: [0], dist: 1, overflow: 'wrap' });
ok(res.ok, '指定某一排也能挪', res.note);
eq(rowNames(cls, 1), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'], '第 1 排挪到了第 2 排');
eq(rowNames(cls, 0), ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'], '第 2 排补到第 1 排');

ok(S.describe({ kind: 'rows', where: 'shift', rows: 'front', n: 2, dist: 1, overflow: 'wrap' })
  .indexOf('前 2 排向后挪 1 排') >= 0, 'describe：前 2 排向后挪 1 排');
ok(S.describe({ kind: 'rows', where: 'shift', rows: 'back', n: 2, dist: -1, overflow: 'stop' })
  .indexOf('碰边界停住') >= 0, 'describe：说清越界处理方式');

/* 固定位只在「这次挪动的窗口」里才拒绝；窗口不碰固定排就照常挪 */
cls = makeClass(4, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸', '子', '丑', '寅', '卯', '辰', '巳']);
cls.grid[2][0].fixed = true;   // 第 3 排第 1 列固定
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 1, dist: 1, overflow: 'stop' });
ok(res.ok, '前 1 排往后挪 1 排：窗口没碰到第 3 排的固定位，可以挪', res.note);
cls = makeClass(4, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸', '子', '丑', '寅', '卯', '辰', '巳']);
cls.grid[2][0].fixed = true;
before = allNames(cls);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'all', n: 1, dist: 1, overflow: 'wrap' });
ok(res.ok === false, '全部排往后挪：整班会转到第 3 排固定位 → 整次拒绝', res.note);
eq(allNames(cls), before, '被拦下时所有排都没动');
ok(res.note.indexOf('第 3 排') >= 0 && res.note.indexOf('整次不动') >= 0, '提示里说明第 3 排固定', res.note);
cls = makeClass(4, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸', '子', '丑', '寅', '卯', '辰', '巳']);
cls.grid[2][0].fixed = true;
before = allNames(cls);
res = S.opShift(cls, { kind: 'rows', where: 'shift', rows: 'front', n: 2, dist: 1, overflow: 'stop' });
ok(res.ok === false, '前 2 排往后挪：窗口盖到第 3 排固定位 → 整次拒绝', res.note);
eq(allNames(cls), before, '窗口含固定排时前两排也没动');

/* ------------------------------ 4. 参数防呆 ------------------------------ */
cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'cols', rows: 'all', dist: 0, overflow: 'wrap' });
ok(res.ok === false, '距离填 0 → 不让执行', res.note);

cls = makeClass(2, 8, A.concat(Bn));
res = S.opShift(cls, { kind: 'cols', rows: 'front', n: 99, dist: 1, overflow: 'wrap' });
ok(res.ok, '排数超范围会自动修正', res.note);
ok(res.note.indexOf('已按') >= 0, '并提示已修正', res.note);

res = S.opShift(null, { kind: 'cols', dist: 1 });
ok(res.ok === false, '没有班级时直接否掉', res.note);

/* 描述文案（界面上“这次会怎么挪”的说明） */
ok(S.describe({ kind: 'cols', rows: 'all', dist: 2, overflow: 'wrap' }).indexOf('向后') < 0
  && S.describe({ kind: 'cols', rows: 'all', dist: 2 }).indexOf('向右') >= 0, 'describe：按列挪说“向右”');
ok(S.describe({ kind: 'cols', rows: 'all', dist: -2 }).indexOf('向左') >= 0, 'describe：负数说“向左”');
ok(S.describe({ kind: 'halves' }).indexOf('中间那排不动') >= 0, 'describe：上下互换说明中间排不动');
ok(S.describe({ kind: 'rows', where: 'scroll', dist: 1 }).indexOf('滚动') >= 0, 'describe：按排滚动');

/* ------------------------------ 输出 ------------------------------ */
console.log('\nshift.test.js  ok=' + pass + '  fail=' + fail);
if (fail) {
  failures.forEach(function (f) { console.log('  ✗ ' + f); });
  process.exit(1);
}
console.log('全部通过');
