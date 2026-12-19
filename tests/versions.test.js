/* tests/versions.test.js —— 快照存/列/恢复/删，重点验证「没有桌子的格子」恢复后不会长回桌子。
   运行： node tests/versions.test.js */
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

function freshClass() {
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
function boot(cls) {
  App.store.init({ schema: 1, app: 'class-seat', savedAt: Date.now(), current: cls, versions: [] }, 'test');
  App.store.state.undo.length = 0;
  App.store.state.redo.length = 0;
}
function seatName(r, ord) {
  const cls = App.getCls();
  const cc = G.cellAt(cls, r, G.colOfOrdinal(cls, ord));
  if (!cc || cc.type !== 'seat') return '·无桌';
  return cc.studentId ? G.studentById(cls, cc.studentId).name : null;
}

/* ---------------------------- 1. 快照内容 ---------------------------- */
boot(freshClass());
const snap = App.versions.makeSnapshot(App.getCls());
eq(snap.rows, 7, '快照记住排数');
eq(snap.seatCols, 8, '快照记住座位列数');
eq(snap.aisleAfter, [2, 4, 6], '快照记住过道位置');
eq(snap.roster.length, 48, '快照记住 48 人名单');
eq(snap.fixed.length, 2, '快照记住 2 个固定位');
eq(snap.blocked.length, 6, '快照记住 6 个没有桌子的格子，实际 ' + snap.blocked.length);

/* ---------------------------- 2. 存 + 恢复整班 ---------------------------- */
boot(freshClass());
const v1 = App.versions.save({ name: '原始座位' });
ok(v1 && v1.kind === 'manual', '手动快照 kind=manual');
eq(App.versions.manualCount(), 1, '手动快照 1 份');

/* 改乱：一键调位 + 清掉第7排的桌子 */
App.store.applyRuleNow('full');
App.store.mutate('测试：把第7排的桌子拆了', function (cls) {
  [1, 2, 3, 4, 5, 6, 7, 8].forEach(function (ord) {
    const c = G.colOfOrdinal(cls, ord);
    const cc = G.cellAt(cls, 6, c);
    if (cc && cc.type === 'seat') { cc.type = 'blocked'; cc.studentId = null; }
  });
});
ok(seatName(0, 1) === '小仪', '调位后第1排第1列是 小仪，实际 ' + seatName(0, 1));
eq(G.seatCapacity(App.getCls()), 48, '第7排桌子拆掉后只剩 48 个座位');

App.versions.restore(v1.id);
eq(seatName(0, 1), '小宸', '恢复后第1排回到 小宸');
eq(seatName(0, 3), '小航', '恢复后第1排第3列回到 小航');
eq(seatName(5, 2), '小禾', '恢复后小禾回第6排第2列');
eq(seatName(6, 3), '小麟', '恢复后小麟回第7排第3列');
eq(G.seatCapacity(App.getCls()), 50, '恢复后第7排又变回“只有 2 张桌子”的 50 个座位');
eq(seatName(6, 1), '·无桌', '第7排第1列恢复成没有桌子');
ok(App.versions.list().some(function (v) { return v.kind === 'auto' && /恢复快照前/.test(v.name); }),
  '恢复前自动拍了一张快照');
eq(App.getCls().students.length, 48, '恢复后名单还是 48 人');

/* ---------------------------- 3. 调位不会把无桌格当成空位 ---------------------------- */
const before = G.seatCapacity(App.getCls());
App.store.applyRuleNow('full');
eq(G.seatCapacity(App.getCls()), before, '调位不改动桌子数量');
eq(seatName(6, 1), '·无桌', '调位后第7排第1列依然没有桌子');
eq(G.seatedCount(App.getCls()), 48, '调位后仍是 48 人入座');

/* ---------------------------- 4. 上限：自动 3 份 / 手动 50 份 ---------------------------- */
boot(freshClass());
for (let i = 0; i < 6; i++) App.versions.autoBackup('测试' + i);
const autos = App.versions.list().filter(function (v) { return v.kind === 'auto'; });
ok(autos.length <= App.versions.MAX_AUTO, '自动备份最多 ' + App.versions.MAX_AUTO + ' 份，实际 ' + autos.length);
eq(autos[0].name, '自动备份·测试5', '最新的一份排在最前面');

boot(freshClass());
for (let i = 0; i < 55; i++) App.versions.save({ name: '快照' + i });
ok(App.versions.manualCount() <= App.versions.MAX_MANUAL, '手动快照最多 ' + App.versions.MAX_MANUAL + ' 份，实际 ' + App.versions.manualCount());

/* ---------------------------- 5. 改名 / 删除 / 清空 ---------------------------- */
boot(freshClass());
const a = App.versions.save({ name: '甲' });
const b = App.versions.save({ name: '乙' });
App.versions.autoBackup('调位前');
ok(App.versions.rename(a.id, '甲（改）') === '甲（改）', '改名成功');
eq(App.versions.get(a.id).name, '甲（改）', '改名结果已保存');
ok(App.versions.rename(a.id, '   ') === false, '空名字不改');
App.versions.remove(b.id);
ok(!App.versions.get(b.id), '删除成功');
App.versions.clearAll();
eq(App.versions.manualCount(), 0, '清空后手动快照全没了');
ok(App.versions.list().length >= 1, '清空保留自动备份');

/* ---------------------------- 6. 概要 ---------------------------- */
boot(freshClass());
const v2 = App.versions.save({ name: '概要测试', ruleId: 'full' });
const s = App.versions.summary(v2);
eq([s.people, s.seated, s.rows, s.seatCols, s.fixed], [48, 48, 7, 8, 2], '概要：48 人 / 48 入座 / 7 排 / 8 列 / 2 固定位');
eq(s.rule, '前后 + 左右', '概要里的规则名');

console.log('\n' + (failures ? '✗ 失败 ' + failures + ' 项 / 共 ' + checks + ' 项' : '✓ 全部通过 ' + checks + ' 项检查'));
process.exit(failures ? 1 : 0);
