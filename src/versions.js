/* versions.js —— 座位快照：存、列、恢复、删除。快照是“整班照一张相”，
   恢复时会替换名单与座位（恢复前自动先拍一张 auto 快照，后悔还来得及）。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  const MAX_MANUAL = 50;
  const MAX_AUTO = 3;

  function list() { return App.store.state.versions || []; }

  function manualCount() {
    return list().filter(function (v) { return v.kind !== 'auto'; }).length;
  }

  function makeSnapshot(cls) {
    const seatCols = G.seatCols(cls);
    const grid = [];
    const fixed = [];
    const blocked = [];            // 没有桌子的格子也要记下来，不然恢复后就长出一排桌子
    for (let r = 0; r < cls.rows; r++) {
      const row = [];
      for (let i = 0; i < seatCols.length; i++) {
        const cc = G.cellAt(cls, r, seatCols[i]);
        row.push(cc && cc.studentId ? cc.studentId : null);
        if (cc && cc.fixed) fixed.push([r, i + 1]);
        if (cc && cc.type === 'blocked') blocked.push([r, i + 1]);
      }
      grid.push(row);
    }
    return {
      rows: cls.rows,
      cols: cls.cols,
      seatCols: seatCols.length,
      aisleAfter: (cls.aisleAfter || []).slice(),
      groupSize: cls.groupSize || G.inferGroupSize(cls.aisleAfter, seatCols.length),
      grid: grid,
      fixed: fixed,
      blocked: blocked,
      roster: cls.students.map(function (s) {
        return { id: s.id, name: s.name, locked: !!s.locked };
      })
    };
  }

  function defaultName(ruleId) {
    return U.fmtDate(Date.now());
  }

  function save(opts) {
    const o = opts || {};
    const cls = App.store.cls();
    if (!cls) return null;            // 还没载入班级，拍不了快照
    const now = Date.now();
    const kind = o.kind === 'auto' ? 'auto' : 'manual';
    const v = {
      id: U.uid('ver'),
      name: (o.name || (kind === 'auto' ? (o.reason || '自动备份') : defaultName(o.ruleId))).slice(0, 40),
      kind: kind,
      createdAt: now,
      ruleId: o.ruleId || App.store.state.ruleId,
      snapshot: makeSnapshot(cls)
    };

    let arr = list().slice();
    arr.unshift(v);

    // 限额：手动最多 50 份；自动最多 3 份
    const autos = arr.filter(function (x) { return x.kind === 'auto'; });
    if (autos.length > MAX_AUTO) {
      const drop = autos.slice(MAX_AUTO).map(function (x) { return x.id; });
      arr = arr.filter(function (x) { return drop.indexOf(x.id) < 0; });
    }
    let manuals = arr.filter(function (x) { return x.kind !== 'auto'; });
    if (manuals.length > MAX_MANUAL) {
      const drop = manuals.slice(MAX_MANUAL).map(function (x) { return x.id; });
      arr = arr.filter(function (x) { return drop.indexOf(x.id) < 0; });
    }

    App.store.setVersions(arr);
    App.storage.writeArchive(v.name, {
      schema: 1, app: 'class-seat', savedAt: now,
      current: App.getCls(), versions: []
    }).catch(function () { /* 目录没绑定就跳过 */ });
    return v;
  }

  function autoBackup(reason) {
    return save({ kind: 'auto', name: '自动备份·' + (reason || '调位前'), reason: reason });
  }

  function get(id) {
    return list().filter(function (v) { return v.id === id; })[0] || null;
  }

  /** 用快照造一个新班级对象（恢复快照、回放流程都走这里，保证两边算法一致） */
  function buildFromSnapshot(snap, opts) {
    const o = opts || {};
    const cls = G.makeClassroom({
      name: o.name || '我的班级',
      rows: snap.rows,
      seatCols: snap.seatCols,
      aisleAfter: snap.aisleAfter ? snap.aisleAfter : G.defaultAisles(snap.seatCols),
      groupSize: snap.groupSize
    });
    cls.id = o.id || cls.id;
    cls.students = (snap.roster || []).map(function (s) {
      return { id: s.id, name: s.name, locked: !!s.locked, gender: 'unknown', tags: [] };
    });
    const seatCols = G.seatCols(cls);
    // 清掉默认固定位，按快照重设
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        const cc = G.cellAt(cls, r, c);
        if (cc && cc.type === 'seat') cc.fixed = false;
      }
    }
    for (let r = 0; r < snap.grid.length && r < cls.rows; r++) {
      for (let i = 0; i < seatCols.length; i++) {
        const sid = snap.grid[r][i];
        if (!sid) continue;
        const exists = cls.students.some(function (s) { return s.id === sid; });
        if (!exists) continue;
        const cc = G.cellAt(cls, r, seatCols[i]);
        if (cc && cc.type === 'seat') cc.studentId = sid;
      }
    }
    (snap.blocked || []).forEach(function (b) {      // 没有桌子的格子还原成 blocked
      const c = G.colOfOrdinal(cls, b[1]);
      const cc = G.cellAt(cls, b[0], c);
      if (cc && cc.type === 'seat') { cc.type = 'blocked'; cc.studentId = null; cc.fixed = false; }
    });
    (snap.fixed || []).forEach(function (f) {
      const c = G.colOfOrdinal(cls, f[1]);
      const cc = G.cellAt(cls, f[0], c);
      if (cc && cc.type === 'seat') cc.fixed = true;
    });
    G.normalize(cls);
    return cls;
  }

  /** 把快照内容“原地”灌进已有班级对象（回放单步时要用：mutate 只能改原对象） */
  function applyInto(cls, snap) {
    const tpl = buildFromSnapshot(snap, { id: cls.id, name: cls.name });
    cls.rows = tpl.rows;
    cls.cols = tpl.cols;
    cls.seatCols = tpl.seatCols;
    cls.aisleAfter = tpl.aisleAfter;
    cls.groupSize = tpl.groupSize;
    cls.grid = tpl.grid;
    cls.students = tpl.students;
    G.normalize(cls);
    return cls;
  }

  /** 恢复快照（会替换名单与座位） */
  function restore(id) {
    const v = get(id);
    if (!v) return false;
    autoBackup('恢复快照前');
    const snap = U.clone(v.snapshot);
    const cls = buildFromSnapshot(snap, { id: App.getCls().id, name: App.getCls().name });
    App.store.replaceClassroom(cls, '恢复快照 ' + v.name);
    return v;
  }

  function remove(id) {
    const v = get(id);
    if (!v) return false;
    App.store.setVersions(list().filter(function (x) { return x.id !== id; }));
    return v;
  }

  function rename(id, name) {
    const v = get(id);
    if (!v) return false;
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return false;
    const arr = list().map(function (x) { return x.id === id ? Object.assign({}, x, { name: clean }) : x; });
    App.store.setVersions(arr);
    return clean;
  }

  function clearAll() {
    const arr = list().filter(function (x) { return x.kind === 'auto'; });
    App.store.setVersions(arr);
    return true;
  }

  /** 快照概要：人数、排数、固定位、规则 */
  function summary(v) {
    const snap = v.snapshot || {};
    const seated = (snap.grid || []).reduce(function (n, row) {
      return n + row.filter(function (x) { return !!x; }).length;
    }, 0);
    return {
      people: (snap.roster || []).length,
      seated: seated,
      rows: snap.rows,
      seatCols: snap.seatCols,
      fixed: (snap.fixed || []).length,
      rule: App.rules.preset(v.ruleId) ? App.rules.preset(v.ruleId).name : '—'
    };
  }

  App.versions = {
    MAX_MANUAL: MAX_MANUAL,
    MAX_AUTO: MAX_AUTO,
    list: list,
    manualCount: manualCount,
    save: save,
    autoBackup: autoBackup,
    get: get,
    restore: restore,
    remove: remove,
    rename: rename,
    clearAll: clearAll,
    summary: summary,
    makeSnapshot: makeSnapshot,
    buildFromSnapshot: buildFromSnapshot,
    applyInto: applyInto,
    defaultName: defaultName
  };
})(window);
