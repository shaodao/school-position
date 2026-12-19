/* tests/anim.test.js —— 座位变化动画的计算层自测（不碰真实 DOM 布局）。
   运行： node tests/anim.test.js
   覆盖：开关持久化、布局变化时不飞、没动不飞、互换两边都飞、名单↔座位两个方向都飞、超量不飞。 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------ 最小 DOM 环境 ------------------------------ */
function fakeNode(tag) {
  return {
    tagName: tag, className: '', textContent: '',
    style: {}, dataset: {}, children: [], hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; },
    removeChild() {}, remove() { this.parentNode = null; },
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    focus() {}, closest() { return null; },
    parentNode: null,
    offsetWidth: 100,
    getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }; }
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
['util', 'grid', 'storage', 'store', 'anim'].forEach(function (name) {
  const file = path.join(ROOT, 'src', name + '.js');
  // eslint-disable-next-line no-eval
  (0, eval)(fs.readFileSync(file, 'utf8'));
});

const App = global.App;
const A = App.anim;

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

/* ------------------------------ 造两帧画面 ------------------------------ */
// 位置按「排 × 座位列」摆成网格，方便肉眼核对位移
function frame(opts) {
  const seats = {};
  const roster = {};
  const seatList = opts.seats || [];
  seatList.forEach(function (s) {
    seats[s.sid] = {
      x: 100 + s.col * 110, y: 60 + s.row * 60, w: 100, h: 44,
      cx: 150 + s.col * 110, cy: 82 + s.row * 60, name: s.name
    };
  });
  (opts.roster || []).forEach(function (s) {
    roster[s.sid] = { x: 10, y: 400 + s.i * 30, w: 120, h: 24, cx: 70, cy: 412 + s.i * 30, name: s.name };
  });
  return { view: opts.view || 'teacher', rows: opts.rows || 7, cols: opts.cols || 11, seats: seats, roster: roster };
}

/* ------------------------------ 1. 开关 ------------------------------ */
section('1. 开关：默认跟随系统、可以手动关掉、关掉会记住');
ok(A.enabled() === true, '默认是开着的（当前环境没有「减少动效」偏好）');
A.setEnabled(false);
ok(A.enabled() === false, '手动关掉之后 enabled() 为 false');
ok(global.localStorage.getItem('seat.v1.anim') === '0', '关掉的状态写进了 localStorage');
A.setEnabled(true);
ok(A.enabled() === true, '再打开又回到 true');
ok(global.localStorage.getItem('seat.v1.anim') === '1', '打开的状态写进了 localStorage');
A.setEnabled(false);
ok(A.enabled() === false, '测试收尾时恢复成关（免得后面的断言被动画干扰）');
ok(A.MAX_FLYERS === 48 && A.TOLERANCE === 6, '常量没被误改（48 人上限、6px 容差）');

/* ------------------------------ 2. plan：不该飞的情况 ------------------------------ */
section('2. plan：没动 / 换视角 / 换排布 / 空帧，都不飞');
const p1 = frame({ seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }, { sid: 's1', name: '乙', row: 0, col: 1 }] });
eq(A.plan(p1, p1).flyers.length, 0, '同一帧对比 → 0 个飞行');
ok(A.plan(p1, p1).skip === null, '同一帧不算跳过，只是没人动');

const p2 = frame({ view: 'student', seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }] });
ok(A.plan(p1, p2).skip === 'layout', '换了视角 → skip=layout（坐标基准变了，宁可不飞）');

const p3 = frame({ rows: 6, seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }] });
ok(A.plan(p1, p3).skip === 'layout', '换了排数 → skip=layout');

ok(A.plan(null, p1).skip === 'empty', '没有上一帧 → skip=empty');
ok(A.plan(p1, null).skip === 'empty', '没有这一帧 → skip=empty');

/* ------------------------------ 3. plan：互换 ------------------------------ */
section('3. plan：两个人互换位置 → 两个名字交叉飞');
const before = frame({
  seats: [
    { sid: 's0', name: '甲', row: 0, col: 0 },
    { sid: 's1', name: '乙', row: 0, col: 1 },
    { sid: 's2', name: '丙', row: 1, col: 0 }
  ]
});
const afterSwap = frame({
  seats: [
    { sid: 's1', name: '乙', row: 0, col: 0 },
    { sid: 's0', name: '甲', row: 0, col: 1 },
    { sid: 's2', name: '丙', row: 1, col: 0 }
  ]
});
const swap = A.plan(before, afterSwap);
eq(swap.flyers.length, 2, '互换 → 正好两个飞行（丙没动所以不飞）');
eq(swap.flyers.map(function (f) { return f.sid; }).sort(), ['s0', 's1'], '飞的是甲和乙');
const jia = swap.flyers.filter(function (f) { return f.sid === 's0'; })[0];
eq(Math.round(jia.to.cx - jia.from.cx), 110, '甲横向位移 +110px');
eq(Math.round(jia.to.cy - jia.from.cy), 0, '甲纵向没动');
eq(jia.name, '甲', '飞行元素带名字（用来显示）');

/* ------------------------------ 4. plan：整片平移 ------------------------------ */
section('4. plan：整排往前挪一排 → 一排人都飞');
const rowBefore = frame({
  seats: [0, 1, 2].map(function (i) { return { sid: 's' + i, name: ['甲', '乙', '丙'][i], row: 0, col: i }; })
});
const rowAfter = frame({
  seats: [0, 1, 2].map(function (i) { return { sid: 's' + i, name: ['甲', '乙', '丙'][i], row: 1, col: i }; })
});
const slide = A.plan(rowBefore, rowAfter);
eq(slide.flyers.length, 3, '三个人都换排了 → 三个飞行');
slide.flyers.forEach(function (f) {
  eq(Math.round(f.to.cy - f.from.cy), 60, f.name + ' 纵向位移 +60px（往下挪一排）');
  eq(Math.round(f.to.cx - f.from.cx), 0, f.name + ' 横向没动');
});

/* ------------------------------ 5. plan：座位与名单之间 ------------------------------ */
section('5. plan：从名单坐进来 / 被拖回名单，也飞一段');
const withRoster = frame({
  seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }],
  roster: [{ sid: 's1', name: '乙', i: 0 }, { sid: 's2', name: '丙', i: 1 }]
});
const intoSeat = frame({
  seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }, { sid: 's1', name: '乙', row: 0, col: 1 }],
  roster: [{ sid: 's2', name: '丙', i: 0 }]
});
const inFly = A.plan(withRoster, intoSeat);
eq(inFly.flyers.length, 1, '乙从名单坐上座位 → 一个飞行');
eq(inFly.flyers[0].sid, 's1', '飞的是乙');
ok(inFly.flyers[0].from.y >= 400, '起点是名单那边（y≥400）');
ok(inFly.flyers[0].to.y < 200, '终点是座位那边（y<200）');

const backToList = A.plan(intoSeat, withRoster);
eq(backToList.flyers.length, 1, '乙被拖回名单 → 一个飞行');
ok(backToList.flyers[0].to.y >= 400, '终点回到名单那边');

/* ------------------------------ 6. plan：容差与上限 ------------------------------ */
section('6. plan：小位移不飞、人太多不飞');
const tiny = frame({ seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }] });
const tinyShift = frame({ seats: [{ sid: 's0', name: '甲', row: 0, col: 0 }] });
tinyShift.seats.s0.cx += 3;
tinyShift.seats.s0.cy += 2;
eq(A.plan(tiny, tinyShift).flyers.length, 0, '位移 5px（小于 6px 容差）→ 不飞');
tinyShift.seats.s0.cx += 4;
eq(A.plan(tiny, tinyShift).flyers.length, 1, '位移 9px → 飞');

function massFrame(seed) {
  const seats = [];
  for (let i = 0; i < 60; i++) {
    seats.push({ sid: 's' + i, name: 'N' + i, row: seed ? 1 : 0, col: i % 10 });
  }
  return frame({ rows: 7, cols: 11, seats: seats });
}
const mass = A.plan(massFrame(0), massFrame(1));
ok(mass.skip === 'many', '60 个人一起换位置 → skip=many（不飞，避免糊成一团）');
eq(mass.flyers.length, 0, 'skip=many 时不返回飞行列表');

/* ------------------------------ 7. run 的短路 ------------------------------ */
section('7. run：动画关掉时不动手');
const runOff = A.run(before);
eq(runOff.skipped, 'off', '关掉动画 → run 直接返回 skipped=off');
eq(runOff.count, 0, '关掉动画 → 不飞任何人');
eq(A.run(null).skipped, 'empty', '没有上一帧 → skipped=empty');

/* ------------------------------ 收尾 ------------------------------ */
console.log('');
if (failures) {
  console.log('✗ 共 ' + checks + ' 项，失败 ' + failures + ' 项');
  process.exit(1);
} else {
  console.log('✓ 全部 ' + checks + ' 项通过');
}
