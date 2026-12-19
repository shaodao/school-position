/* tests/store.test.js —— 拖拽/点击会用到的所有改座操作（拖错了能撤销）。
   运行： node tests/store.test.js */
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
function ok(c, msg) { checks++; if (!c) { failures++; console.log('   ✗ ' + msg); } }
function nameAt(r, c) {
  const cls = App.getCls();
  const cc = G.cellAt(cls, r, c);
  if (!cc || cc.type !== 'seat') return '·无桌';
  if (!cc.studentId) return null;
  return G.studentById(cls, cc.studentId).name;
}
function rebuildClass() {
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
  App.store.state.undo.length = 0;
  App.store.state.redo.length = 0;
}
function colOf(ord) { return G.colOfOrdinal(App.getCls(), ord); }
/** 把班里的固定位全部取消（用来验证「没有固定位时同样的动作可以做」） */
function clearFixed(cls) {
  for (let i = 0; i < cls.rows; i++) {
    for (let j = 0; j < cls.cols; j++) {
      if (cls.grid[i][j].fixed) delete cls.grid[i][j].fixed;
    }
  }
  return cls;
}
/** 某一排的姓名列表（按第1列→最后一列） */
function rowOf(r) {
  const cls = App.getCls();
  return G.seatCols(cls).map(function (c) { return nameAt(r, c); });
}
/** 某一列的姓名列表（按第1排→最后一排；没有桌子的格子写「·无桌」） */
function colOfList(ord) {
  const cls = App.getCls();
  const c = G.colOfOrdinal(cls, ord);
  const out = [];
  for (let r = 0; r < cls.rows; r++) {
    const cc = G.cellAt(cls, r, c);
    if (!cc || cc.type !== 'seat') { out.push('·无桌'); continue; }
    const stu = cc.studentId ? G.studentById(cls, cc.studentId) : null;
    out.push(stu ? stu.name : null);
  }
  return out;
}
let res;

/* ------------------------------ 1. 座位↔座位：互换 ------------------------------ */
rebuildClass();
const a = { r: 0, c: colOf(1) };            // 第1排 第1列 小宸
const b = { r: 0, c: colOf(2) };            // 第1排 第2列 小诗
App.store.swapSeats(a, b);
eq([nameAt(a.r, a.c), nameAt(b.r, b.c)], ['小诗', '小宸'], '拖拽互换两个人');
eq(G.seatedCount(App.getCls()), 48, '互换后人数不变');
App.store.undo();
eq([nameAt(a.r, a.c), nameAt(b.r, b.c)], ['小宸', '小诗'], '撤销互换');

/* ------------------------------ 2. 名单 → 座位：占位与互换 ------------------------------ */
rebuildClass();
const chenId = App.getCls().students.filter(function (s) { return s.name === '小宸'; })[0].id;
App.store.unassign(chenId);                  // 小宸（第1排第1列）回名单
eq(nameAt(0, colOf(1)), null, '移回名单后座位空出来');
eq(G.unseatedStudents(App.getCls()).length, 1, '未安排区里有 1 人');
const un = G.unseatedStudents(App.getCls())[0];
App.store.moveStudent(un.id, 0, colOf(1), '安排');
eq(nameAt(0, colOf(1)), '小宸', '从名单安排回座位');
eq(G.unseatedStudents(App.getCls()).length, 0, '安排后未安排区清空');
App.store.undo();
eq(G.unseatedStudents(App.getCls()).length, 1, '撤销后回到名单');

/* 拖到已经有人坐的位置 → 两人交换 */
rebuildClass();
const src = { r: 1, c: colOf(3) };           // 第2排 第3列 小辰
const dst = { r: 0, c: colOf(3) };           // 第1排 第3列 小航
const srcStu = G.studentAt(App.getCls(), src.r, src.c);
App.store.moveStudent(srcStu.id, dst.r, dst.c, '拖到有人坐的位置');
eq([nameAt(dst.r, dst.c), nameAt(src.r, src.c)], ['小辰', '小航'], '拖到有人坐的位置 → 互换');
App.store.undo();
eq([nameAt(dst.r, dst.c), nameAt(src.r, src.c)], ['小航', '小辰'], '撤销互换');

/* ------------------------------ 3. 固定位 / 锁定位不能被拖 ------------------------------ */
rebuildClass();
/* 直接把固定位上的学生拖走（界面上会被 dnd 拦住，store 层也要能兜住） */
const fixedCell = { r: 5, c: colOf(8) };      // 第6排 第8列 小睿（固定）
ok(G.isBlocked(App.getCls(), fixedCell.r, fixedCell.c), '小睿所在的固定位被标记为不可动');
App.store.toggleFixed(fixedCell.r, fixedCell.c);
ok(!G.cellAt(App.getCls(), fixedCell.r, fixedCell.c).fixed, '再点一次取消固定');
App.store.undo();
ok(G.cellAt(App.getCls(), fixedCell.r, fixedCell.c).fixed, '撤销后固定回来了');

rebuildClass();
const lockStu = App.getCls().students.filter(function (s) { return s.name === '小兴'; })[0]; // 第6排第3列，不是固定位
ok(!G.cellAt(App.getCls(), 5, colOf(3)).fixed, '小兴的座位本来不是固定位');
App.store.toggleLock(lockStu.id);
ok(G.isBlocked(App.getCls(), 5, colOf(3)), '锁定后这个座位不参与调位');
App.store.toggleLock(lockStu.id);
ok(!G.isBlocked(App.getCls(), 5, colOf(3)), '解锁后恢复可动');

/* ------------------------------ 4. 无桌的格子不能坐人 ------------------------------ */
rebuildClass();
const blockedCol = colOf(1);
ok(G.cellAt(App.getCls(), 6, blockedCol).type === 'blocked', '第7排第1列是“没有桌子”');
App.store.moveStudent('s0', 6, blockedCol, '往无桌位置拖');
ok(nameAt(6, blockedCol) === '·无桌', '拖到无桌位置不会把人放上去');
eq(G.seatedCount(App.getCls()), 48, '人数不变');

/* ------------------------------ 5. 清空 / 名单增删 ------------------------------ */
rebuildClass();
App.store.clearAllSeats();
eq(G.seatedCount(App.getCls()), 0, '清空座位后 0 人入座');
eq(G.unseatedStudents(App.getCls()).length, 48, '48 人全部回到未安排区');
App.store.undo();
eq(G.seatedCount(App.getCls()), 48, '撤销清空');

rebuildClass();
const added = App.store.addStudent('新同学');
ok(added && added.name === '新同学', '添加学生成功');
ok(G.seatedCount(App.getCls()) === 49, '新人自动坐到第一个空位（50 个座位）');
const dup = App.store.addStudent('新同学');
ok(dup && dup.name === '新同学(1)', '重名自动加后缀，实际 ' + (dup && dup.name));
App.store.removeStudent(dup.id);
eq(App.getCls().students.length, 49, '删除后剩 49 人');

/* ------------------------------ 4b. 顺延（拖拽默认动作）与整排/整列 ------------------------------ */
/** 单格顺延：整条线（这一排/列）按拖动距离和方向整体转一圈，A B C D 把 B 拖到 C 得 D A B C */
function shiftList(list, ia, ib) {
  const out = list.slice();
  const n = list.length;
  if (n < 2 || ia === ib) return out;
  let d = (ib - ia) % n;
  if (d < 0) d += n;
  for (let k = 0; k < n; k++) out[k] = list[(k - d + n) % n];
  return out;
}

rebuildClass();
// 一排 A B C D，把 B 往 C 的方向拖一格 → D A B C（整条线一起转一圈，D 从另一头绕回）
(function () {
  const cls = G.makeClassroom({ name: '顺延例子', rows: 1, seatCols: 4, aisleAfter: [], fixedSeats: [], students: [] });
  const names = ['甲', '乙', '丙', '丁'];
  names.forEach(function (nm) {
    const stu = { id: 'e' + nm, name: nm, gender: '', locked: false, tags: [] };
    cls.students.push(stu);
  });
  const cols = G.seatCols(cls);
  names.forEach(function (nm, i) { cls.grid[0][cols[i]].studentId = 'e' + nm; });
  G.normalize(cls);
  // 乙（第2列）拖向 丙（第3列）
  G.insertShiftRow(cls, 0, cols[1], cols[2]);
  const got = cols.map(function (c) { return (G.cellAt(cls, 0, c) || {}).studentId; })
    .map(function (id) { return (G.studentById(cls, id) || {}).name; });
  eq(got, ['丁', '甲', '乙', '丙'], 'A B C D 里把 B 往 C 拖一格 → D A B C（整条线按拖动距离转一圈）');
}());

rebuildClass();
// 第1排：把第1列的人拖到第5列 → 整排按 4 格距离旋转，第2~4列的人也一起同向转
const row1 = rowOf(0);
const ia1 = 0, ib1 = 4;
res = App.store.insertShift({ r: 0, c: colOf(1) }, { r: 0, c: colOf(5) });
ok(res.ok, '同一排内顺延可以执行', res.reason);
eq(res.moved, 8, '顺延 4 格：整排 8 个有人的位置全部换了人');
eq(rowOf(0), shiftList(row1, ia1, ib1), '第1列的人落到第5列，整排按拖动距离转一圈（第2~4列也一起转）');
eq(rowOf(0)[ib1], row1[ia1], '拖的人确实落在目标列');
ok(rowOf(0)[1] !== row1[1], 'A 与 B 之间的人也跟着整体转，不是只让 B..末尾退一格');
ok(App.store.undoLabel().indexOf('顺延') >= 0, '撤销标题里带「顺延」');
App.store.undo();
eq(rowOf(0), row1, '撤销后整排回到原样');

// 上下拖 → 走列方向；第1列本身没有固定位，空位不参与轮转；这一列 5 个有人座位整列转一圈
rebuildClass();
const col1 = colOfList(1);
res = App.store.insertShift({ r: 0, c: colOf(1) }, { r: 2, c: colOf(1) });
ok(res.ok, '同一列内顺延可以执行', res.reason);
eq(res.moved, 5, '顺延 2 格：这一列 5 个有人的位置全部换了人');
eq(colOfList(1), shiftList(col1.slice(0, 5), 0, 2).concat([col1[5], '·无桌']),
  '上下顺延：第1排的人落到第3排，整列按拖动距离转一圈，空位和无桌格原地不动');
eq(colOfList(1)[2], col1[0], '拖的人确实落到第3排');

// 上下拖到的这一列里有固定位（第2列第6排小禾）→ 整次拒绝
rebuildClass();
const beforeCol2 = colOfList(2);
res = App.store.insertShift({ r: 0, c: colOf(2) }, { r: 2, c: colOf(2) });
ok(res.ok === false, '上下顺延时这一列里有固定位 → 整次拒绝');
ok(res.reason.indexOf('固定位') >= 0, '提示说清是这一列的固定位', res.reason);
eq(colOfList(2), beforeCol2, '被拒绝时这一列一个人都没动');

// 撞上固定位：整条线都不动，并提示换一种方式（不再默默跳过）
rebuildClass();
const frozenRow = 5;                        // 第6排有 小禾/小睿 两个固定位
const beforeShift = rowOf(frozenRow);
res = App.store.insertShift({ r: frozenRow, c: colOf(3) }, { r: frozenRow, c: colOf(7) });
ok(res.ok === false, '含固定位的那一排不顺延');
ok(res.reason.indexOf('固定位') >= 0, '提示说清是因为固定位', res.reason);
ok(res.reason.indexOf('Shift') >= 0 && res.reason.indexOf('一步挪') >= 0, '提示里给出别的做法（Shift 互换 / 一步挪）', res.reason);
eq(rowOf(frozenRow), beforeShift, '这一排一个人都没动');

// 整排顺延（多选一排拖到另一排）：班里有固定位（第6排小禾/小睿）→ 整次拒绝
rebuildClass();
res = App.store.insertShiftRows(1, 3);
ok(res.ok === false, '整排顺延遇到班里的固定位 → 整次拒绝');
ok(res.reason.indexOf('固定位') >= 0, '提示说清是固定位', res.reason);

// 取消固定位后同样的整排顺延就能做
rebuildClass();
clearFixed(App.getCls());
res = App.store.insertShiftRows(1, 3);
ok(res.ok, '没有固定位时整排顺延可以执行', res.reason);
ok(res.moved > 0, '整排顺延确实动了人');
ok(App.store.undoLabel().indexOf('整排顺延') >= 0, '撤销标题里带「整排顺延」');
App.store.undo();

// 整列顺延（左右方向转的是每一排）：只要有固定位/锁定人的排就整次不做
rebuildClass();
res = App.store.insertShiftCols(colOf(3), colOf(5));
ok(res.ok === false, '整列顺延（左右方向）遇到固定位就整次不做', res.reason);
ok(res.reason.indexOf('固定位') >= 0 && res.reason.indexOf('一步挪') >= 0, '提示说清原因并给出替代做法', res.reason);

// 把固定位都取消掉 → 同样的整列顺延就能做
rebuildClass();
clearFixed(App.getCls());
res = App.store.insertShiftCols(colOf(3), colOf(5));
ok(res.ok, '没有固定位时整列顺延可以执行', res.reason);
ok(res.moved > 0, '整列顺延确实动了人');

// 含固定位的整列顺延会被拒绝
rebuildClass();
res = App.store.insertShiftCols(colOf(1), colOf(3));
ok(res.ok === false, '这一段含固定位的整列顺延被拒绝', res.reason);
ok(res.reason.indexOf('固定位') >= 0, '拒绝原因说清是固定位', res.reason);

// 整排互换（按住 Shift）
rebuildClass();
const r2a = rowOf(1);
const r2b = rowOf(3);
res = App.store.swapRowsAt(1, 3);
ok(res.ok, '两排整排互换可以执行', res.reason);
eq(rowOf(1), r2b, '第2排拿到第4排的人');
eq(rowOf(3), r2a, '第4排拿到第2排的人');
App.store.undo();
eq(rowOf(1), r2a, '撤销后换回来');

// 整列互换：第2列里坐着固定位（小禾在第6排第2列）→ 拦下
rebuildClass();
res = App.store.swapColsAt(colOf(2), colOf(4));
ok(res.ok === false, '两列整列互换遇到固定位就拦下', res.reason);
ok(res.reason.indexOf('固定位') >= 0, '拒绝原因说清是固定位', res.reason);

// 取消固定位后同样的整列互换可以做（只比前 6 排：第7排有好几格没有桌子）
rebuildClass();
clearFixed(App.getCls());
const c2 = colOfList(2).slice(0, 6);
const c4 = colOfList(4).slice(0, 6);
res = App.store.swapColsAt(colOf(2), colOf(4));
ok(res.ok, '没有固定位时两列整列互换可以执行', res.reason);
eq(colOfList(2).slice(0, 6), c4, '第2列拿到第4列的人');
eq(colOfList(4).slice(0, 6), c2, '第4列拿到第2列的人');

/* ------------------------------ 5b. 拉框整块挪动 ------------------------------ */
/** 建一个干净的 rows × cols 班（每人名字就是 p+排+列），方便看整块怎么走 */
function buildSimple(rows, cols) {
  const cls = G.makeClassroom({ name: '块测试', rows: rows, seatCols: cols, aisleAfter: [], fixedSeats: [] });
  cls.students = [];
  for (let r = 0; r < rows; r++) {
    for (let o = 1; o <= cols; o++) {
      const id = 'p' + r + o;
      cls.students.push({ id: id, name: id, gender: 'unknown', locked: false, tags: [] });
      cls.grid[r][G.colOfOrdinal(cls, o)].studentId = id;
    }
  }
  G.normalize(cls);
  App.store.init({ schema: 1, app: 'class-seat', savedAt: Date.now(), current: cls, versions: [] }, 'test');
  App.store.state.undo.length = 0;
  App.store.state.redo.length = 0;
  return cls;
}
/** 一排的姓名（第1列 → 最后一列） */
function simpleRow(r, cols) {
  const cls = App.getCls();
  const out = [];
  for (let o = 1; o <= cols; o++) {
    const cc = G.cellAt(cls, r, G.colOfOrdinal(cls, o));
    out.push(cc ? cc.studentId : null);
  }
  return out;
}
/** 一块格子（排 r1..r2、第 o1..o2 列） */
function blockCells(r1, r2, o1, o2) {
  const cls = App.getCls();
  const out = [];
  for (let r = r1; r <= r2; r++) {
    for (let o = o1; o <= o2; o++) out.push({ r: r, c: G.colOfOrdinal(cls, o) });
  }
  return out;
}

// 2 排 × 2 座的一块往右挪 1 列：每排在自己的窗口（第1列..第3列）里转一圈
buildSimple(4, 4);
let blockRes = App.store.shiftBlock(blockCells(0, 1, 1, 2), 0, 1, '整块顺延');
ok(blockRes && blockRes.ok !== false, '整块向右挪 1 列可以执行', blockRes && blockRes.reason);
eq(simpleRow(0, 4), ['p03', 'p01', 'p02', 'p04'], '第1排：第1列拿到原来第3列的人（整块右挪一格）');
eq(simpleRow(1, 4), ['p13', 'p11', 'p12', 'p14'], '第2排同样跟着转');
eq(simpleRow(2, 4), ['p21', 'p22', 'p23', 'p24'], '没框到的第3排原地不动');
ok(App.store.undoLabel().indexOf('整块顺延') >= 0, '撤销标题写着这是整块顺延：' + App.store.undoLabel());
App.store.undo();
eq(simpleRow(0, 4), ['p01', 'p02', 'p03', 'p04'], '撤销后整块回原位');

// 往下挪 1 排：每列在自己的窗口（第1排..第3排）里转一圈
buildSimple(4, 4);
blockRes = App.store.shiftBlock(blockCells(0, 1, 1, 2), 1, 0, '整块顺延');
ok(blockRes && blockRes.ok !== false, '整块向下挪 1 排可以执行', blockRes && blockRes.reason);
eq(simpleRow(0, 4), ['p21', 'p22', 'p03', 'p04'], '第1排第1、2列换成原来第3排的人');
eq(simpleRow(1, 4), ['p01', 'p02', 'p13', 'p14'], '第2排第1、2列换成原来第1排的人');
eq(simpleRow(2, 4), ['p11', 'p12', 'p23', 'p24'], '第3排第1、2列换成原来第2排的人');
App.store.undo();

// 斜向拖整块不拒绝：按位移大的方向判主方向（这里横向 1 格 ≥ 纵向 1 排 → 整块右挪 1 列）
buildSimple(4, 4);
blockRes = App.store.shiftBlock(blockCells(0, 1, 1, 2), 1, 1, '整块顺延');
ok(blockRes && blockRes.ok !== false, '斜向拖整块不拒绝，按主方向执行', blockRes && blockRes.reason);
eq(simpleRow(0, 4), ['p03', 'p01', 'p02', 'p04'], '斜向（横向为主）时按整块右挪 1 列落地');
eq(simpleRow(1, 4), ['p13', 'p11', 'p12', 'p14'], '斜向（横向为主）时第2排同样右挪');
App.store.undo();

// 整块互换：两块内容对调
buildSimple(4, 4);
const beforeA = simpleRow(0, 4).slice(0, 2).concat(simpleRow(1, 4).slice(0, 2));
const beforeB = simpleRow(2, 4).slice(0, 2).concat(simpleRow(3, 4).slice(0, 2));
blockRes = App.store.swapBlock(blockCells(0, 1, 1, 2), blockCells(2, 3, 1, 2), '整块互换');
ok(blockRes && blockRes.ok !== false, '两块一样大时可以整块互换', blockRes && blockRes.reason);
eq(simpleRow(0, 4).slice(0, 2).concat(simpleRow(1, 4).slice(0, 2)), beforeB, '上面的块换成了下面那块的人');
eq(simpleRow(2, 4).slice(0, 2).concat(simpleRow(3, 4).slice(0, 2)), beforeA, '下面的块换成了上面那块的人');
ok(App.store.undoLabel().indexOf('整块互换') >= 0, '撤销标题写着整块互换：' + App.store.undoLabel());
App.store.undo();

// 块里有固定位 → 整次拦下，并说清是哪一格
buildSimple(4, 4);
App.getCls().grid[0][G.colOfOrdinal(App.getCls(), 2)].fixed = true;
blockRes = App.store.shiftBlock(blockCells(0, 1, 1, 2), 0, 1, '整块顺延');
ok(blockRes.ok === false, '块里有人被固定住时整块顺延被拦下', blockRes.reason);
ok(blockRes.reason.indexOf('固定位') >= 0, '拒绝原因提到固定位', blockRes.reason);
ok(blockRes.reason.indexOf('第1排') >= 0, '拒绝原因说清是哪一格：' + blockRes.reason);
eq(simpleRow(0, 4), ['p01', 'p02', 'p03', 'p04'], '被拦下时一个座位都没动');

// 固定位在窗口里（块外）也拦：2 排 × 2 座的一块往右挪 1 列，第2排会转到第3列
buildSimple(4, 4);
App.getCls().grid[1][G.colOfOrdinal(App.getCls(), 3)].fixed = true;
blockRes = App.store.shiftBlock(blockCells(0, 1, 1, 2), 0, 1, '整块顺延');
ok(blockRes.ok === false, '顺延会转到的那一格有固定位时也拦下', blockRes.reason);
ok(blockRes.reason.indexOf('第2排') >= 0, '原因里带排号：' + blockRes.reason);

// 整块互换：只要有一块里有固定位就拦下
buildSimple(4, 4);
App.getCls().grid[2][G.colOfOrdinal(App.getCls(), 1)].fixed = true;
blockRes = App.store.swapBlock(blockCells(0, 1, 1, 2), blockCells(2, 3, 1, 2), '整块互换');
ok(blockRes.ok === false, '参与互换的块里有固定位时拦下', blockRes.reason);

// 目标位置里有「没有桌子」的格子时也不能挪
buildSimple(4, 4);
App.getCls().grid[2][G.colOfOrdinal(App.getCls(), 3)].type = 'blocked';
blockRes = App.store.shiftBlock(blockCells(1, 2, 1, 2), 0, 1, '整块顺延');
ok(blockRes.ok === false, '目标位置没有桌子时拦下', blockRes.reason);

/* ------------------------------ 6. 撤销栈上限 ------------------------------ */
rebuildClass();
for (let i = 0; i < 30; i++) App.store.setClassName('班级' + i);
ok(App.store.state.undo.length <= App.store.HISTORY_LIMIT, '撤销栈不超过 ' + App.store.HISTORY_LIMIT + '，实际 ' + App.store.state.undo.length);
eq(App.getCls().name, '班级29', '最后一次改名生效');

/* ------------------------------ 7. 一键调位能指向流程 ------------------------------ */
(function () {
  const fakeFlow = { id: 'f1', name: '测试流程', steps: [{ kind: 'rule', ruleId: 'full', i: 1 }] };
  ok(App.store.currentPick().kind === 'rule', '默认「一键调位」用内置规则');
  eq(App.store.currentPick().id, 'full', '默认规则是前后+左右');
  App.store.setFlow(fakeFlow.id);
  // 流程列表里还没有这份，currentPick 会退回内置规则（避免选中一个已删的流程）
  ok(App.store.currentPick().kind === 'rule', '流程列表里没有时退回内置规则');
  ok(App.store.state.flowId === '', '退回时顺手清掉 flowId');
  App.store.setFlows([fakeFlow]);
  App.store.setFlow(fakeFlow.id);
  const pick = App.store.currentPick();
  ok(pick.kind === 'flow' && pick.flow.name === '测试流程', 'setFlow 之后一键调位指向这份流程',
    pick.kind === 'flow' ? pick.flow.name : pick.kind);
  App.store.setRule('rows');
  ok(App.store.currentPick().kind === 'rule' && App.store.state.flowId === '',
    'setRule 会把流程选择清掉，回到内置规则');
})();

console.log('\n' + (failures ? '✗ 失败 ' + failures + ' 项 / 共 ' + checks + ' 项' : '✓ 全部通过 ' + checks + ' 项检查'));
process.exit(failures ? 1 : 0);
