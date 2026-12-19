/* tests/flow.test.js —— 能力二（录制与复用）的自测。
   运行：node tests/flow.test.js
   覆盖：只记真换位、暂停/清空/删步/退一步、停止生成草稿、保存与限额、
   回放前校验（宽松/严格）、一键回放只多 1 条撤销、单步回放每步 1 条、
   第几步对不上就中止、停止回放、回到起点、导出导入、随数据包往返。 */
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
['util', 'grid', 'storage', 'store', 'rules', 'versions', 'flows', 'shift'].forEach(function (name) {
  const file = path.join(ROOT, 'src', name + '.js');
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(file, 'utf8'));
});

const App = global.App;
const G = App.grid;
const F = App.flows;
const U = App.util;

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

/* ------------------------------ 造班工具 ------------------------------ */
const NAMES = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸', '子', '丑'];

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
  return App.getCls();
}

/** 去掉全部固定位（默认固定位会让左右挪被拦） */
function noFixed(cls) {
  for (let r = 0; r < cls.rows; r++) {
    for (let j = 0; j < cls.cols; j++) {
      if (cls.grid[r][j].fixed) delete cls.grid[r][j].fixed;
    }
  }
  return cls;
}

function seatOf(cls, name) {
  const stu = cls.students.filter(function (s) { return s.name === name; })[0];
  if (!stu) return null;
  return G.findSeat(cls, stu.id);
}
function idOf(cls, name) {
  const stu = cls.students.filter(function (s) { return s.name === name; })[0];
  return stu ? stu.id : null;
}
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

/** 按「第几排 + 第几个座位列」取学生 id 矩阵，用来逐格比对 */
function idGrid(cls) {
  const out = [];
  const cols = G.seatCols(cls);
  for (let r = 0; r < cls.rows; r++) {
    const row = [];
    for (let i = 0; i < cols.length; i++) {
      const cc = G.cellAt(cls, r, cols[i]);
      row.push(cc && cc.studentId ? cc.studentId : null);
    }
    out.push(row);
  }
  return out;
}

/* ------------------------------ 1. 录制：哪些动、哪些不动 ------------------------------ */
let cls = makeClass(2, 4, NAMES.slice(0, 8));     // 2 排 × 4 列，8 人坐满
ok(F.startRecording(), '开始录制');
ok(F.mode() === 'recording', '模式变成 recording');
ok(F.recState().steps.length === 0, '刚开始时 0 步');

// 1) 两个人互换 → 1 步 swap
const p1 = seatOf(cls, '甲'), p2 = seatOf(cls, '乙');
App.store.swapSeats(p1, p2);
ok(F.recState().steps.length === 1, '拖一次互换 → 记 1 步', String(F.recState().steps.length));
eq(F.recState().steps[0].kind, 'swap', '这一步是 swap');
eq(F.recState().steps[0].studentId, idOf(cls, '甲'), 'swap 记下了主动的人（甲）');
eq(F.recState().steps[0].other, idOf(cls, '乙'), 'swap 记下了对方（乙）');

// 2) 移出座位 → 1 步 unassign
cls = App.getCls();
App.store.unassign(idOf(cls, '丙'));
ok(F.recState().steps.length === 2, '把丙移出座位 → 记 1 步（共 2 步）', String(F.recState().steps.length));
eq(F.recState().steps[1].kind, 'unassign', '这一步是 unassign');

// 3) 把名单里的人放回空位 → 1 步 move
const backSeat = G.emptySeats(App.getCls())[0];
App.store.moveStudent(idOf(cls, '丙'), backSeat.r, backSeat.c, '放回');
const last = F.recState().steps[F.recState().steps.length - 1];
ok(F.recState().steps.length === 3, '从名单放回座位也记 1 步（共 3 步）', String(F.recState().steps.length));
eq(last.kind, 'move', '从名单塞回座位记为 move');
eq(last.studentId, idOf(cls, '丙'), 'move 记的是丙');

// 4) 拖回原位 / 改名 / 只改固定位 → 不产生步骤
const nBefore = F.recState().steps.length;
const pp = seatOf(cls, '丁');
App.store.moveStudent(idOf(cls, '丁'), pp.r, pp.c, '拖回原位');
ok(F.recState().steps.length === nBefore, '拖回原位不产生步骤', String(F.recState().steps.length));
App.store.setClassName('改个名字');
ok(F.recState().steps.length === nBefore, '只改班级名不产生步骤', String(F.recState().steps.length));
App.store.toggleFixed(0, G.seatCols(cls)[0]);
ok(F.recState().steps.length === nBefore, '只改固定位标记不产生步骤', String(F.recState().steps.length));

// 5) 撤销 = 退上一步（不是新增一步）；重做 = 放回来
const nNow = F.recState().steps.length;
ok(F.undoStep(), '退一步');
ok(F.recState().steps.length === nNow - 1, '退一步后步数 -1', String(F.recState().steps.length));
ok(F.recState().redo === 1, '退掉的那一步可以被放回');
ok(F.redoStep(), '放回');
ok(F.recState().steps.length === nNow, '放回后步数恢复', String(F.recState().steps.length));

// 6) 暂停录制 → 之后的改动不进流程；恢复后标记 gap
ok(F.pauseRecording(true), '暂停录制');
ok(F.recState().paused === true, '状态显示已暂停');
const nPaused = F.recState().steps.length;
const q1 = seatOf(cls, '戊'), q2 = seatOf(cls, '己');
App.store.swapSeats(q1, q2);
ok(F.recState().steps.length === nPaused, '暂停期间换座位不记录', String(F.recState().steps.length));
ok(F.pauseRecording(false), '恢复录制');
ok(F.recState().gap === true, '恢复后标记“中途暂停过”');

// 7) 清空重录：步骤清 0，起点不变
ok(F.clearRecording(), '清空已记的步骤');
ok(F.recState().steps.length === 0, '清空后 0 步');

// 8) 删掉中间一步 → 后面自动重新编号
cls = App.getCls();
App.store.swapSeats(seatOf(cls, '甲'), seatOf(cls, '丙'));
App.store.swapSeats(seatOf(cls, '乙'), seatOf(cls, '丁'));
App.store.swapSeats(seatOf(cls, '戊'), seatOf(cls, '己'));
ok(F.recState().steps.length === 3, '连换三次 → 3 步');
ok(F.removeStep(2), '删掉第 2 步');
eq(F.recState().steps.map(function (s) { return s.i; }), [1, 2], '删完重新编号为 1、2');

/* ------------------------------ 2. 停止 + 保存 ------------------------------ */
const draft = F.stopRecording();
ok(!!draft, '停止录制拿到草稿');
ok(F.mode() === 'idle', '停止后回到 idle');
ok(draft.steps.length === 2, '草稿里是录下的 2 步');
ok(!!draft.start && !!draft.start.grid, '草稿带着起始座位快照');
eq(draft.spec.rows, 2, '草稿记了排数');
eq(draft.spec.seatCols, 4, '草稿记了座位列数');
eq(draft.spec.studentCount, 8, '草稿记了人数');
ok(!!draft.spec.rosterSig, '草稿记了名单签名');
ok(draft.strictness === 'loose', '默认宽松模式');

draft.name = '甲班互换';
draft.note = '每次考完这样换';
const saved = F.saveFlow(draft);
ok(!!saved && !!saved.id, '保存成功');
ok(F.list().length === 1, '流程列表里有 1 份');
eq(F.list()[0].name, '甲班互换', '名字存住了');
eq(F.list()[0].strictness, 'loose', '严格度存住了');

// 步骤文案（用流程自带的名单，不依赖当前班级）
ok(F.describeStep(saved, saved.steps[0]).indexOf('⇄') >= 0, 'swap 的文案带 ⇄');
ok(F.describeStep(saved, saved.steps[0]).indexOf('第1排') >= 0, '文案里带位置');
ok(F.describeStep(saved, saved.steps[0]).indexOf('甲') >= 0, '文案里带人名');

/* 上限：超过 MAX_FLOWS 时丢最老的 */
for (let i = 0; i < F.MAX_FLOWS + 5; i++) {
  F.saveFlow({ name: '批量 ' + i, spec: saved.spec, start: saved.start, steps: saved.steps.slice(0, 1) });
}
ok(F.list().length === F.MAX_FLOWS, '流程数量被裁到上限 ' + F.MAX_FLOWS, String(F.list().length));

/* ------------------------------ 3. 回放前校验 ------------------------------ */
cls = makeClass(2, 4, NAMES.slice(0, 8));
let chk = F.precheck(saved, cls);
ok(chk.ok, '同规格 + 宽松 → 校验通过', chk.reason);

cls = makeClass(3, 4, NAMES.slice(0, 8));
chk = F.precheck(saved, cls);
ok(!chk.ok, '排数变了 → 拒绝回放');
ok(chk.reason.indexOf('排数') >= 0, '说明了是排数不一致', chk.reason);
ok(chk.reason.indexOf('只能用在同样规模') >= 0, '说明了没有“自动适应”', chk.reason);

cls = makeClass(2, 5, NAMES.slice(0, 8));
chk = F.precheck(saved, cls);
ok(!chk.ok && chk.reason.indexOf('座位列') >= 0, '座位列变了 → 拒绝并说明');

/* 宽松模式下人数变了仍然放行；严格模式拒绝 */
saved.strictness = 'loose';
F.saveFlow(saved);
chk = F.precheck(saved, makeClass(2, 4, NAMES.slice(0, 7)));
ok(chk.ok, '宽松模式：人数变了也允许（只查教室规格）', chk.reason);

saved.strictness = 'strict';
F.saveFlow(saved);
chk = F.precheck(saved, makeClass(2, 4, NAMES.slice(0, 7)));
ok(!chk.ok, '严格模式：人数变了 → 拒绝');
ok(chk.reason.indexOf('人数') >= 0, '严格模式拒绝时说明了人数', chk.reason);

chk = F.precheck(saved, makeClass(2, 4, NAMES.slice(0, 7).concat(['新同学'])));
ok(!chk.ok && chk.reason.indexOf('名单') >= 0, '严格模式：名单不一样 → 拒绝并说明');

chk = F.precheck(saved, makeClass(2, 4, NAMES.slice(0, 8)));
ok(chk.ok, '严格模式：完全一致 → 通过');

/* ------------------------------ 4. 一键回放 ------------------------------ */
(async function () {
  cls = makeClass(2, 4, NAMES.slice(0, 8));
  // 打乱一下当前画布，回放应该无视它、回到起点再走
  App.store.swapSeats(seatOf(cls, '甲'), seatOf(cls, '庚'));
  const before = allNames(App.getCls());
  ok(before[0][0] === '庚', '（准备）当前画布已被打乱');

  const undoBefore = App.store.state.undo.length;
  const r1 = await F.replay(saved, { mode: 'all' });
  ok(r1.ok, '一键回放成功', JSON.stringify(r1));
  ok(r1.moved === saved.steps.length, '回放的步数等于流程步数', String(r1.moved));
  ok(App.store.undoLabel().indexOf('回放流程') >= 0, '一键回放只留 1 条撤销（撤销条目标题是“回放流程”）',
    App.store.undoLabel());
  // 回放结果 = 从起点按步骤走一遍（甲、丙 互换，戊、己 互换）
  const after1 = allNames(App.getCls());
  eq(after1[0], ['丙', '乙', '甲', '丁'], '一键回放后第 1 排是丙乙甲丁');
  eq(after1[1], ['己', '戊', '庚', '辛'], '第 2 排是己戊庚辛');

  // 再来一次：结果必须一模一样（可复现）
  await F.replay(saved, { mode: 'all' });
  eq(allNames(App.getCls()), after1, '再回放一次结果完全相同（可复现）');

  /* ------------------------------ 5. 单步回放 ------------------------------ */
  cls = makeClass(2, 4, NAMES.slice(0, 8));
  const undoBefore2 = App.store.state.undo.length;
  const variant = F.saveFlow({
    name: '三步流程', strictness: 'loose', spec: saved.spec, start: saved.start,
    steps: [
      { kind: 'swap', a: { r: 0, c: G.colOfOrdinal(cls, 1), ord: 1 }, b: { r: 0, c: G.colOfOrdinal(cls, 2), ord: 2 }, studentId: idOf(cls, '甲'), other: idOf(cls, '乙') },
      { kind: 'swap', a: { r: 0, c: G.colOfOrdinal(cls, 3), ord: 3 }, b: { r: 0, c: G.colOfOrdinal(cls, 4), ord: 4 }, studentId: idOf(cls, '丙'), other: idOf(cls, '丁') },
      { kind: 'swap', a: { r: 1, c: G.colOfOrdinal(cls, 1), ord: 1 }, b: { r: 1, c: G.colOfOrdinal(cls, 2), ord: 2 }, studentId: idOf(cls, '戊'), other: idOf(cls, '己') }
    ]
  });
  const r2 = await F.replay(variant, { mode: 'step', animate: false });
  ok(r2.ok, '单步回放成功', JSON.stringify(r2));
  ok(App.store.undoLabel().indexOf('回放第 3 步') >= 0, '单步回放每步 1 条撤销（最后一条是“回放第 3 步”）',
    App.store.undoLabel());
  ok(App.store.canUndo(), '单步回放后可以一步一步退回去');

  /* ------------------------------ 6. 对不上就中止 ------------------------------ */
  // keepCurrent：直接在现在的座位上试 —— 先把起点那个人换掉，第 1 步必然对不上
  cls = makeClass(2, 4, NAMES.slice(0, 8));
  App.store.swapSeats(seatOf(cls, '甲'), seatOf(cls, '辛'));
  const snapshot = allNames(App.getCls());
  const r3 = await F.replay(variant, { mode: 'all', keepCurrent: true });
  ok(!r3.ok, '第 1 步对不上 → 回放被拒绝', JSON.stringify(r3));
  ok(!!r3.aborted && r3.aborted.stepNo === 1, '说清了是第 1 步出的问题', JSON.stringify(r3.aborted));
  ok(r3.aborted.reason.indexOf('第 1 步') >= 0, '原因里带“第 1 步”', r3.aborted.reason);
  ok(r3.aborted.reason.indexOf('甲') >= 0 || r3.aborted.reason.indexOf('辛') >= 0, '原因里说清了位置上现在是谁', r3.aborted.reason);
  eq(allNames(App.getCls()), snapshot, '中止后一个座位都没动');

  /* ------------------------------ 7. 停止回放 ------------------------------ */
  cls = makeClass(2, 4, NAMES.slice(0, 8));
  const slow = F.saveFlow({
    name: '慢流程', strictness: 'loose', spec: saved.spec, start: saved.start,
    steps: [
      { kind: 'swap', a: { r: 0, c: G.colOfOrdinal(cls, 1), ord: 1 }, b: { r: 0, c: G.colOfOrdinal(cls, 2), ord: 2 }, studentId: idOf(cls, '甲'), other: idOf(cls, '乙') },
      { kind: 'swap', a: { r: 0, c: G.colOfOrdinal(cls, 3), ord: 3 }, b: { r: 0, c: G.colOfOrdinal(cls, 4), ord: 4 }, studentId: idOf(cls, '丙'), other: idOf(cls, '丁') }
    ]
  });
  const running = F.replay(slow, { mode: 'step', animate: true });
  setTimeout(function () { F.abortReplay(); }, 120);
  const r4 = await running;
  ok(r4.ok === false || r4.canceled === true, '停止回放返回 canceled', JSON.stringify(r4));
  ok(F.mode() === 'idle', '停止后模式回到 idle');

  /* ------------------------------ 8. 回到起点 ------------------------------ */
  const versionsBefore = F.list().length;
  ok(F.resetToStart(saved), '回到录制起点');
  eq(allNames(App.getCls())[0], ['甲', '乙', '丙', '丁'], '回到起点：第 1 排是甲乙丙丁');
  ok(App.store.state.versions.length > 0, '回到起点前自动备份了一张快照');
  ok(App.store.state.versions[0].name.indexOf('自动备份') >= 0, '那张快照是自动备份',
    App.store.state.versions[0].name);

  /* ------------------------------ 9. 导出 / 导入 ------------------------------ */
  const payload = F.toFilePayload ? F.toFilePayload(saved) : null;
  const text = JSON.stringify({ v: 1, app: 'class-seat-flow', savedAt: Date.now(), flow: saved });
  const imp = F.importFromText(text);
  ok(imp.added.length === 1, '导入 1 份流程', JSON.stringify(imp));
  ok(imp.added[0].steps.length === saved.steps.length, '导入的步骤数一致');
  const dupImport = F.importFromText(text);
  ok(dupImport.added.length === 1, '同一份再导入一次：仍然进得来（id 会换新的）');
  ok(dupImport.added[0].name.indexOf('(2)') >= 0 || dupImport.added[0].name !== saved.name, '重名自动加序号',
    dupImport.added[0].name);

  const bad = F.importFromText('{不是 json');
  ok(!bad.added.length && !!bad.error, '坏文件给明确错误', bad.error);
  const alien = F.importFromText(JSON.stringify({ app: 'class-seat', current: {} }));
  ok(!alien.added.length && !!alien.error, '不是流程文件时说明了原因', alien.error);

  /* ------------------------------ 9.5 整排轮换：步骤要能一步一步走通 ------------------------------ */
  // 全排轮换（比如「一步挪」整排右移两列）是最容易记坏的动作：
  // 旧实现记成一串 move，回放第 1 步就撞上「目标位还坐着人」而中止。
  {
    const rowCls = makeClass(2, 4, NAMES.slice(0, 8));
    const before = App.versions.makeSnapshot(rowCls);
    App.store.mutate('整排右移两列', function (c) {
      const cols = G.seatCols(c);
      for (let r = 0; r < c.rows; r++) {
        const ids = cols.map(function (cc) {
          const cell = G.cellAt(c, r, cc);
          return cell && cell.studentId ? cell.studentId : null;
        });
        const shift = 2 % cols.length;
        for (let i = 0; i < cols.length; i++) {
          const target = (i + shift) % cols.length;
          G.cellAt(c, r + 0, cols[target]).studentId = ids[i];   // 原位在别处，这里直接赋
        }
      }
      return true;
    });
    const after = App.versions.makeSnapshot(App.getCls());
    const steps = F.diffToSteps(App.versions.buildFromSnapshot(before), App.util.clone(App.getCls()));
    ok(steps.length > 0, '整排轮换记录出了步骤', String(steps.length));
    ok(steps.every(function (s) { return s.kind === 'swap'; }), '整排轮换全部记成互换（不留空位）',
      steps.map(function (s) { return s.kind; }).join(','));

    // 从起点快照开始，一步一步真的走一遍；每一步都必须成功
    const walk = App.versions.buildFromSnapshot(before);
    let bad = null;
    steps.forEach(function (s, i) {
      const res = F.applyStepChecked(walk, s, i + 1);
      if (!res.ok && !bad) bad = res.reason;
    });
    ok(!bad, '这些步骤能一步一步走通（不会中途报「已经有人了」）', bad);
    ok(G.seatCapacity(walk) === G.seatCapacity(rowCls) && !G.emptySeats(walk).length, '走完之后没有留下空位',
      String(G.emptySeats(walk).length));
    const wantCls = App.versions.buildFromSnapshot(after);
    eq(JSON.stringify(idGrid(walk)), JSON.stringify(idGrid(wantCls)), '走完之后每一格都和目标一致');
  }

  /* ------------------------------ 9.6 链式平移 + 有人离开座位 ------------------------------ */
  {
    const chainCls = makeClass(2, 4, NAMES.slice(0, 8));
    const before = App.versions.makeSnapshot(chainCls);
    App.store.mutate('链式平移', function (c) {
      const cols = G.seatCols(c);
      // 第 1 排：甲去第2格、乙去第3格、丙离开座位（第4格空出来）
      const row = 0;
      const a = G.cellAt(c, row, cols[0]);
      const b = G.cellAt(c, row, cols[1]);
      const cc = G.cellAt(c, row, cols[2]);
      const d = G.cellAt(c, row, cols[3]);
      const ida = a.studentId, idb = b.studentId, idc = cc.studentId, idd = d.studentId;
      a.studentId = null; b.studentId = null; cc.studentId = null; d.studentId = null;
      b.studentId = ida;
      cc.studentId = idb;
      // idc 去了名单：清掉座位的引用，学生还在名单里
      return true;
    });
    const after = App.versions.makeSnapshot(App.getCls());
    const steps = F.diffToSteps(App.versions.buildFromSnapshot(before), App.util.clone(App.getCls()));
    ok(steps.length > 0, '链式平移记录出了步骤', String(steps.length));
    const walk = App.versions.buildFromSnapshot(before);
    let bad = null;
    steps.forEach(function (s, i) {
      const res = F.applyStepChecked(walk, s, i + 1);
      if (!res.ok && !bad) bad = res.reason;
    });
    ok(!bad, '链式平移的步骤也能一步步走通', bad);
    ok(steps.some(function (s) { return s.kind === 'unassign'; }), '有人离开座位时记了 unassign',
      steps.map(function (s) { return s.kind; }).join(','));
    eq(JSON.stringify(idGrid(walk)), JSON.stringify(idGrid(App.versions.buildFromSnapshot(after))),
      '链式平移走完当前位置一致');
  }

  /* ------------------------------ 9.7 录这些动作：整排轮换能被回放出来 ------------------------------ */
  {
    const repCls = makeClass(2, 4, NAMES.slice(0, 8));
    ok(F.startRecording(), '开始录制整排轮换');
    const snapBefore = App.versions.makeSnapshot(repCls);
    App.store.mutate('整排右移一列', function (c) {
      const cols = G.seatCols(c);
      for (let r = 0; r < c.rows; r++) {
        const ids = cols.map(function (col) {
          const cell = G.cellAt(c, r, col);
          return cell && cell.studentId ? cell.studentId : null;
        });
        for (let i = 0; i < cols.length; i++) G.cellAt(c, r, cols[(i + 1) % cols.length]).studentId = ids[i];
      }
      return true;
    });
    const draft = F.stopRecording();
    ok(draft && draft.steps.length > 0, '整排轮换录下了步骤', String(draft && draft.steps.length));
    const savedFlow = F.saveFlow({ name: '整排轮换流程', steps: draft.steps, start: snapBefore, spec: F.specOf(repCls) });
    ok(!!savedFlow, '流程保存成功');
    // 把座位改成别处，再从流程起点回放
    App.store.mutate('随便挪一下', function (c) {
      const cols = G.seatCols(c);
      const x = G.cellAt(c, 0, cols[0]).studentId;
      const y = G.cellAt(c, 1, cols[3]).studentId;
      G.cellAt(c, 0, cols[0]).studentId = y;
      G.cellAt(c, 1, cols[3]).studentId = x;
      return true;
    });
    const r5 = await F.replay(savedFlow, { mode: 'all' });
    ok(r5.ok === true, '整排轮换流程一键回放成功（旧实现会在这里中止）', JSON.stringify(r5.error || r5.reason || ''));
    ok(App.store.undoLabel().indexOf('回放流程') >= 0, '回放整体只算 1 步撤销',
      App.store.undoLabel());
  }

  /* ------------------------------ 9.8 一步挪 / 整排顺延记成 1 步 op ------------------------------ */
  {
    const c = makeClass(4, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛']);
    noFixed(c);   // 这一段验的是「动作记成 1 步」，先把默认固定位去掉，免得左右挪被拦
    ok(F.startRecording(), '（9.8）开始录制');
    // 一步挪：全部排整体右移 1 列（循环补位）
    const p = { kind: 'cols', rows: 'all', dist: 1, overflow: 'wrap' };
    App.store.mutate('一步挪 · 全部排整体向右挪 1 列', function (cc) {
      const r = App.shift.opShift(cc, p);
      if (!r.ok) throw new Error(r.note || '挪不动');
      return r;
    }, { op: { t: 'shift', params: p } });
    const steps = F.recState().steps;
    ok(steps.length === 1, '一步挪只记 1 步（不再拆成几十步互换）', String(steps.length));
    ok(steps[0] && steps[0].kind === 'op' && steps[0].op.t === 'shift', '这一步是 op 动作',
      JSON.stringify(steps[0] && steps[0].op && steps[0].op.t));
    const draft = F.stopRecording();
    const flow = F.saveFlow(Object.assign({}, draft, { name: '整排右移一列' }));
    ok(!!flow, '带 op 步骤的流程能保存');

    // 打乱后一键回放：op 步骤直接重放这一步
    App.store.mutate('弄乱', function (cc) {
      const cols = G.seatCols(cc);
      const a = G.cellAt(cc, 0, cols[0]).studentId;
      const b = G.cellAt(cc, 2, cols[cols.length - 1]).studentId;
      G.cellAt(cc, 0, cols[0]).studentId = b;
      G.cellAt(cc, 2, cols[cols.length - 1]).studentId = a;
      return true;
    });
    const res = await F.replay(F.get(flow.id), { mode: 'all' });
    ok(res.ok === true, '含 op 步骤的流程能回放', JSON.stringify(res.reason || res.error || ''));
    ok(App.store.undoLabel().indexOf('回放流程') >= 0, 'op 回放也只算 1 步撤销', App.store.undoLabel());
    const desc = F.describeStep(F.get(flow.id), F.get(flow.id).steps[0]);
    ok(/一步挪/.test(desc), '步骤说明写得出「一步挪 · …」', desc);

    // 整排顺延（拖拽产生的动作）也记成 1 步
    ok(F.startRecording(), '（9.8）再录一段');
    const cls2 = App.getCls();
    const gridBefore = JSON.stringify(allNames(cls2));
    App.store.insertShiftRows(0, 1, '整排顺延');
    const steps2 = F.recState().steps;
    ok(steps2.length === 1 && steps2[0].kind === 'op', '整排顺延也只记 1 步',
      String(steps2.length) + ' · ' + (steps2[0] && steps2[0].op && steps2[0].op.name));
    ok(JSON.stringify(allNames(cls2)) !== gridBefore, '整排顺延确实改了座位', allNames(cls2).map(function (x) { return x.join(''); }).join(' / '));

    F.cancelRecording();
  }

  /* ------------------------------ 9.9 内置规则当默认规则用 ------------------------------ */
  {
    const b = F.builtins();
    ok(b.length === 4, '内置规则有 4 套（前后 + 左右 / 只前后 / 组间轮换 / 蛇形）', String(b.length));
    ok(b.every(function (x) { return x.builtin && x.steps[0].kind === 'rule'; }),
      '内置规则都是「规则步骤」而不是录出来的动作');
    ok(F.isBuiltin(b[0].id) === true && F.isBuiltin('flow-1') === false, 'isBuiltin 认得出内置 id');

    const c = makeClass(4, 4, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛']);
    const before = JSON.stringify(allNames(c));
    const res = await F.replay(F.builtins()[0], { mode: 'all' });
    ok(res.ok === true, '内置规则可以一键调位', JSON.stringify(res.reason || ''));
    ok(JSON.stringify(allNames(App.getCls())) !== before, '内置规则确实改了座位');
    ok(App.store.undoLabel().indexOf('默认规则') >= 0, '默认规则调位算 1 步撤销', App.store.undoLabel());
    const dup = F.saveFlow({
      name: '我的规则', note: '', strictness: 'loose', spec: null, start: null,
      steps: [{ kind: 'rule', ruleId: F.builtins()[0].ruleId, i: 1 }]
    });
    ok(!!dup && F.list().length > 0, '内置规则可以复制成自己的流程');
    const back = await F.replay(dup, { mode: 'all' });
    ok(back.ok === true, '复制出来的规则流程也能回放', JSON.stringify(back.reason || ''));
  }

  /* ------------------------------ 9.10 通用规则包：不限规模、无固定学生也能用 ------------------------------ */
  {
    const b = F.builtins()[0];
    const dup = F.saveFlow({
      name: '我的通用规则', note: '不绑定教室', strictness: 'loose', spec: null, start: null,
      steps: [{ kind: 'rule', ruleId: b.ruleId, i: 1 }]
    });
    ok(dup && dup.kind === 'rule' && dup.spec === null && dup.start === null,
      '复制内置规则 → 通用规则包（没有起点快照，也没有规模限制）',
      JSON.stringify({ kind: dup && dup.kind, spec: dup && dup.spec, start: dup && dup.start }));
    ok(F.describeStep(dup, dup.steps[0]).indexOf('通用规则') >= 0, '通用规则的步骤说明写得出「通用规则 · …」',
      F.describeStep(dup, dup.steps[0]));

    // 换一个完全不同的教室（3 排 × 6 列），并且一个固定学生都没有
    const c = makeClass(3, 6, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']);
    noFixed(c);
    const chk = F.precheck(dup, c);
    ok(chk.ok === true && chk.generic === true, '通用规则包在无固定学生、不同规模的班上 precheck 通过', JSON.stringify(chk));
    const before = JSON.stringify(allNames(App.getCls()));
    const r1 = await F.replay(dup, { mode: 'all' });
    ok(r1.ok === true, '通用规则包在无固定学生的班上可以一键调位', JSON.stringify(r1.reason || r1.error || ''));
    ok(JSON.stringify(allNames(App.getCls())) !== before, '通用规则包确实改了座位');
    ok(App.store.undoLabel().indexOf('回放流程') >= 0, '通用规则包一键调位算 1 步撤销', App.store.undoLabel());

    // 单步演示也不能依赖 flow.start
    const r2 = await F.replay(dup, { mode: 'step', animate: false });
    ok(r2.ok === true, '通用规则包可以单步演示', JSON.stringify(r2.reason || r2.error || ''));
    ok(App.store.undoLabel().indexOf('回放第 1 步') >= 0, '通用规则包单步演示记 1 步撤销', App.store.undoLabel());
    ok(F.mode() === 'idle', '通用规则包回放后回到正常状态', F.mode());

    // 导出 / 导入（没有 start 的规则包也要能往返）
    const text = JSON.stringify({ v: 1, app: 'class-seat-flow', savedAt: Date.now(), flow: dup });
    const imp = F.importFromText(text);
    ok(imp.added && imp.added.length === 1 && imp.added[0].kind === 'rule',
      '通用规则包能通过流程文件导入', JSON.stringify({ added: imp.added && imp.added.length, err: imp.error }));
    ok(imp.added && imp.added[0].start === null && imp.added[0].spec === null,
      '导入后的通用规则包仍然不带录制起点');
  }

  /* ------------------------------ 9.11 拖拽 / 多选 / 一步挪 全都能录成流程并复现 ------------------------------ */
  {
    async function recordOne(label, act) {
      const c0 = makeClass(4, 4, NAMES.slice(0, 10));
      noFixed(c0);
      if (!F.startRecording()) { ok(false, label + '：开始录制失败'); return null; }
      const res = act(App.getCls());
      if (!res || res.ok === false) { ok(false, label + '：动作本身失败', JSON.stringify(res)); F.cancelRecording(); return null; }
      const steps = F.recState().steps;
      const draft = F.stopRecording();
      const flow = F.saveFlow(Object.assign({}, draft, { name: label }));
      const expected = JSON.stringify(idGrid(App.getCls()));
      ok(steps.length === 1 && steps[0].kind === 'op', label + '：只记成 1 步 op 动作',
        String(steps.length) + ' · ' + JSON.stringify(steps[0] && steps[0].op && steps[0].op.name));
      ok(!!flow, label + '：能保存成流程');
      if (!flow) return null;
      // 弄乱座位，再一键回放，结果必须和录制时一致
      const cols = G.seatCols(App.getCls());
      App.store.swapSeats({ r: 0, c: cols[0] }, { r: 3, c: cols[cols.length - 1] });
      const back = await F.replay(flow, { mode: 'all' });
      ok(back.ok === true, label + '：能一键回放', JSON.stringify(back.reason || back.error || ''));
      ok(JSON.stringify(idGrid(App.getCls())) === expected, label + '：回放结果与录制时一致');
      const stepDesc = F.describeStep(flow, flow.steps[0]);
      ok(!!stepDesc && stepDesc.indexOf('（') !== 0, label + '：步骤有可读说明', stepDesc);
      return flow;
    }

    let c, cols;
    c = makeClass(4, 4, NAMES.slice(0, 10)); noFixed(c); cols = G.seatCols(App.getCls());
    await recordOne('单格顺延（拖拽）', function (cls) {
      return App.store.insertShift({ r: 0, c: cols[0] }, { r: 0, c: cols[2] }, '单格顺延');
    });
    await recordOne('整排顺延', function () { return App.store.insertShiftRows(0, 2, '整排顺延'); });
    await recordOne('整列顺延', function () { return App.store.insertShiftCols(cols[0], cols[2], '整列顺延'); });
    await recordOne('整排互换', function () { return App.store.swapRowsAt(0, 2, '整排互换'); });
    await recordOne('整列互换', function () { return App.store.swapColsAt(cols[0], cols[1], '整列互换'); });
    await recordOne('矩阵/多选整块顺延', function () {
      return App.store.shiftBlock([{ r: 0, c: cols[0] }, { r: 0, c: cols[1] }], 0, 1, '整块顺延');
    });
    await recordOne('矩阵/多选整块互换', function () {
      return App.store.swapBlock(
        [{ r: 0, c: cols[0] }, { r: 1, c: cols[0] }],
        [{ r: 0, c: cols[2] }, { r: 1, c: cols[2] }],
        '整块互换'
      );
    });
  }

  /* ------------------------------ 9.12 通用规则包：带参数的一步挪（无录制起点） ------------------------------ */
  {
    function importOne(name, steps) {
      return F.importFromText(JSON.stringify({
        v: 1,
        app: 'class-seat-flow',
        flow: { name: name, kind: 'rule', strictness: 'loose', spec: null, start: null, steps: steps }
      }));
    }

    // 4 排 × 4 列，第 1 排是 甲 乙 丙 丁；每排循环左移 2 列。
    makeClass(4, 4, NAMES);
    noFixed(App.getCls());
    let imp = importOne('所有排左移 2 列', [
      { kind: 'op', op: { t: 'shift', params: { kind: 'cols', rows: 'all', dist: -2, overflow: 'wrap' } } }
    ]);
    ok(imp.added && imp.added.length === 1 && imp.added[0].kind === 'rule' && imp.added[0].start === null,
      '带参数的一步挪可以作为无起点的通用规则包导入', JSON.stringify({ added: imp.added && imp.added.length, err: imp.error }));
    let r = await F.replay(imp.added[0], { mode: 'all' });
    ok(r.ok === true, '带参数的一步挪通用规则包可以回放', JSON.stringify(r.reason || r.error || ''));
    eq(rowNames(App.getCls(), 0), ['丙', '丁', '甲', '乙'], '每一列向左移动 2 列：每排循环左移 2 格');

    // 2 排 × 8 列；整排右移 3 列 = 后 3 列移到前 3 列。
    makeClass(2, 8, NAMES);
    noFixed(App.getCls());
    imp = importOne('后三列移到前三列', [
      { kind: 'op', op: { t: 'shift', params: { kind: 'cols', rows: 'all', dist: 3, overflow: 'wrap' } } }
    ]);
    ok(imp.added && imp.added.length === 1, '后三列移到前三列可以导入');
    r = await F.replay(imp.added[0], { mode: 'all' });
    ok(r.ok === true, '后三列移到前三列可以回放', JSON.stringify(r.reason || r.error || ''));
    eq(rowNames(App.getCls(), 0), ['己', '庚', '辛', '甲', '乙', '丙', '丁', '戊'],
      '后三列移到前三列：整排右移 3 格，末尾三列循环到最前');

    // 多步混合通用规则包：先横挪，再整班排方向滚动。没有录制起点也必须能通过 precheck。
    makeClass(4, 4, NAMES);
    noFixed(App.getCls());
    imp = importOne('每组左移两列，前三排移到末尾', [
      { kind: 'op', op: { t: 'shift', params: { kind: 'cols', rows: 'all', dist: -2, overflow: 'wrap' } } },
      { kind: 'op', op: { t: 'shift', params: { kind: 'rows', where: 'frontEnd', n: 3 } } }
    ]);
    ok(imp.added && imp.added.length === 1, '多步通用规则包可以导入', JSON.stringify({ added: imp.added && imp.added.length, err: imp.error }));
    if (imp.added && imp.added.length === 1) {
      const chk = F.precheck(imp.added[0], App.getCls());
      ok(chk.ok === true && chk.generic === true, '多步带参数通用规则包 precheck 通过', JSON.stringify(chk));
      r = await F.replay(imp.added[0], { mode: 'all' });
      ok(r.ok === true, '多步带参数通用规则包可以回放', JSON.stringify(r.reason || r.error || r.aborted || ''));
    }

    // 短列：前三排移到末尾时，compact 让空位留在列尾，不在中间留空档。
    makeClass(7, 2, ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']);
    noFixed(App.getCls());
    imp = importOne('短列前三排移到末尾，空位留后', [
      { kind: 'op', op: { t: 'shift', params: { kind: 'rows', where: 'frontEnd', n: 3, compact: true } } }
    ]);
    ok(imp.added && imp.added.length === 1, '带 compact 的通用规则包可以导入');
    r = await F.replay(imp.added[0], { mode: 'all' });
    ok(r.ok === true, '带 compact 的通用规则包可以回放', JSON.stringify(r.reason || r.error || r.aborted || ''));
    eq(rowNames(App.getCls(), 0), ['七', '八'], '短列规则：原第 4 排补到最前');
    eq(rowNames(App.getCls(), 2), ['一', '二'], '短列规则：原前 3 排紧接在后面');
    eq(rowNames(App.getCls(), 5), [null, null], '短列规则：空位统一留到最后');

    imp = importOne('不存在的规则', [{ kind: 'rule', ruleId: 'not-a-rule' }]);
    ok(imp.added.length === 0 && !!imp.error, '未知 ruleId 不再静默回退成默认规则', JSON.stringify(imp));

    imp = importOne('无起点的整排顺延', [{ kind: 'op', op: { t: 'grid', name: 'insertShiftCols', args: [0, 2] } }]);
    ok(imp.added.length === 0, '无起点的 grid 动作仍被拒绝（它依赖录制时的座位）');
  }

  /* ------------------------------ 10. 随数据包往返 ------------------------------ */
  const p = App.store.payload();
  ok(Array.isArray(p.flows) && p.flows.length > 0, '数据包里带上了流程', String(p.flows && p.flows.length));
  const p2 = JSON.parse(JSON.stringify(p));
  App.store.init(p2, 'file');
  ok(App.store.state.flows.length === p.flows.length, '重新载入后流程还在',
    String(App.store.state.flows.length));
  ok(App.store.state.flows[0].steps.length > 0, '重新载入后步骤还在');

  /* ------------------------------ 输出 ------------------------------ */
  console.log('\nflow.test.js  ok=' + pass + '  fail=' + fail);
  if (fail) {
    failures.forEach(function (f) { console.log('  ✗ ' + f); });
    process.exit(1);
  }
  console.log('全部通过');
})();
