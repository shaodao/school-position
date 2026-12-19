/* store.js —— 单一数据源：班级状态、撤销栈、持久化调度、事件总线。
   所有改动都走 mutate()，保证「改数据 → 记历史 → 标脏 → 定时存盘」四件事不遗漏。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  const HISTORY_LIMIT = 20;

  const state = {
    classroom: null,
    versions: [],
    flows: [],                 // 录制好的换位流程（见 src/flows.js）
    view: 'teacher',
    present: false,
    ruleId: 'full',
    /* 一键调位用哪条：空字符串 = 用上面的内置规则；否则是某份流程（内置规则或自录）的 id */
    flowId: '',
    selection: { studentId: null, r: null, c: null },
    undo: [],
    redo: [],
    dirty: false,
    source: 'new',
    loadedAt: 0,
    lastSaveKind: null,
    saveError: null
  };

  /* ------------------------------ 事件总线 ------------------------------ */
  const listeners = {};
  function on(evt, fn) {
    (listeners[evt] = listeners[evt] || []).push(fn);
    return function () {
      const arr = listeners[evt] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    };
  }
  function emit(evt, data) {
    (listeners[evt] || []).forEach(function (fn, i) {
      try {
        fn(data);
      } catch (e) {
        /* 一个监听器出错不牵连其他监听器，但必须留痕：否则界面白屏且看不到原因 */
        console.error('[bus]', evt, e);
        if (U && U.reportError) U.reportError('刷新出错（' + evt + ' #' + i + '）', e);
      }
    });
  }

  /* ------------------------------ 初始化 ------------------------------ */
  function emptyPayload() {
    // 空白新班也不预置固定位：固定位是老师自己的安排
    const cls = G.makeClassroom({ name: '我的班级', rows: 7, seatCols: 8, fixedSeats: [] });
    return {
      schema: 1,
      app: 'class-seat',
      savedAt: Date.now(),
      current: cls,
      versions: [],
      flows: []
    };
  }

  function normalizePayload(payload) {
    if (!payload || !payload.current) throw new Error('数据包不完整');
    const cls = payload.current;
    cls.students = (cls.students || []).filter(function (s) { return s && s.id && s.name; });
    cls.students.forEach(function (s) { if (s.locked == null) s.locked = false; });
    if (!cls.rows || !cls.grid) throw new Error('缺少座位网格');
    cls.cols = cls.grid[0] ? cls.grid[0].length : cls.cols;
    G.normalize(cls);
    return payload;
  }

  function init(payload, source) {
    if (payload) {
      normalizePayload(payload);
      state.classroom = payload.current;
      state.versions = (payload.versions || []).slice();
      state.flows = (payload.flows || []).slice();
      state.source = source || 'file';
    } else {
      const p = emptyPayload();
      state.classroom = p.current;
      state.versions = [];
      state.flows = [];
      state.source = 'new';
    }
    state.undo = [];
    state.redo = [];
    state.dirty = false;
    state.loadedAt = Date.now();
    if (!state.ruleId) state.ruleId = 'full';
    emit('change', { reason: 'init' });
    return state.classroom;
  }

  function payload(saveKind) {
    return {
      schema: 1,
      app: 'class-seat',
      savedAt: Date.now(),
      path: (global.location && global.location.pathname) || '',
      current: state.classroom,
      versions: state.versions,
      flows: state.flows
    };
  }

  /* ------------------------------ 改动 + 历史 ------------------------------ */
  function snapshot() {
    return {
      classroom: U.clone(state.classroom),
      selection: U.clone(state.selection)
    };
  }

  function restore(snap) {
    state.classroom = snap.classroom;
    state.selection = snap.selection;
  }

  /**
   * @param label 历史条目名称（撤销菜单里显示）
   * @param fn    接收 classroom，直接改
   * @param opts  {silent:true 不触发重渲染}
   */
  function mutate(label, fn, opts) {
    const before = snapshot();
    fn(state.classroom);
    G.normalize(state.classroom);
    state.classroom.updatedAt = Date.now();
    state.undo.push({ label: label, at: Date.now(), before: before, after: snapshot() });
    if (state.undo.length > HISTORY_LIMIT) state.undo.shift();
    state.redo.length = 0;
    state.dirty = true;
    if (!opts || !opts.silent) emit('change', { reason: label });
    // 给录制器一个「画布刚发生了什么事」的信号（见 src/flows.js）
    // opts.op 是「这一步本来是什么动作」（一步挪 / 整排顺延）——录制时直接记成 1 步，
    // 而不是把整片平移拆成几十步互换
    emitFrame('mutate', label, before.classroom, state.classroom, opts && opts.op);
    scheduleSave();
    return state.classroom;
  }

  /** 统一的 frame 事件：录制/回放靠它知道画布变了什么，不再各自猜 */
  function emitFrame(kind, label, beforeCls, afterCls, op) {
    emit('frame', {
      kind: kind,
      label: label,
      op: op || null,
      before: beforeCls ? U.clone(beforeCls) : null,
      after: afterCls ? U.clone(afterCls) : null
    });
  }

  function undo() {
    const entry = state.undo.pop();
    if (!entry) return false;
    state.redo.push(entry);
    restore(entry.before);
    state.classroom.updatedAt = Date.now();
    state.dirty = true;
    emit('change', { reason: 'undo', label: entry.label });
    emitFrame('undo', entry.label, entry.after.classroom, entry.before.classroom);
    scheduleSave();
    return entry.label;
  }

  function redo() {
    const entry = state.redo.pop();
    if (!entry) return false;
    state.undo.push(entry);
    restore(entry.after);
    state.classroom.updatedAt = Date.now();
    state.dirty = true;
    emit('change', { reason: 'redo', label: entry.label });
    emitFrame('redo', entry.label, entry.before.classroom, entry.after.classroom);
    scheduleSave();
    return entry.label;
  }

  function canUndo() { return state.undo.length > 0; }
  function canRedo() { return state.redo.length > 0; }
  function undoLabel() { const e = state.undo[state.undo.length - 1]; return e ? e.label : ''; }
  function redoLabel() { const e = state.redo[state.redo.length - 1]; return e ? e.label : ''; }

  /* ------------------------------ 存盘调度 ------------------------------ */
  const flushSave = U.debounce(function () {
    doSave();
  }, 550);

  function doSave() {
    const p = payload();
    emit('save', { state: 'saving' });
    App.storage.save(p).then(function (kind) {
      state.lastSaveKind = kind;
      state.dirty = false;
      state.saveError = null;
      emit('save', { state: 'saved', kind: kind });
    }).catch(function (err) {
      state.saveError = err;
      emit('save', { state: 'error', error: err });
      console.error('[save]', err);
    });
  }

  function scheduleSave() {
    state.dirty = true;
    emit('save', { state: 'dirty' });
    flushSave();
  }

  function saveNow() {
    flushSave.cancel();
    doSave();
  }

  /* ------------------------------ 学生操作 ------------------------------ */
  function findStudentByName(name) {
    return state.classroom.students.filter(function (s) { return s.name === name; })[0] || null;
  }

  function uniqueName(name) {
    const base = String(name || '').trim();
    if (!base) return '';
    if (!findStudentByName(base)) return base;
    let i = 1;
    while (findStudentByName(base + '(' + i + ')')) i += 1;
    return base + '(' + i + ')';
  }

  function addStudent(name, opts) {
    const o = opts || {};
    const clean = String(name || '').trim();
    if (!clean) return null;
    const student = {
      id: U.uid('stu'),
      name: o.allowDuplicate ? clean : uniqueName(clean),
      gender: o.gender || 'unknown',
      locked: !!o.locked,
      tags: []
    };
    mutate('添加学生 ' + student.name, function (cls) {
      cls.students.push(student);
      // 自动坐进第一个空位（批量添加时按阅读顺序）
      if (o.seat !== false) {
        const empties = G.emptySeats(cls);
        if (empties.length) G.placeAt(cls, student.id, empties[0].r, empties[0].c);
      }
    });
    return student;
  }

  function addStudents(names) {
    const list = names.map(function (n) { return String(n || '').trim(); }).filter(Boolean);
    if (!list.length) return 0;
    mutate('批量添加 ' + list.length + ' 人', function (cls) {
      let cursor = 0;
      list.forEach(function (name) {
        const student = {
          id: U.uid('stu'),
          name: uniqueName(name),
          gender: 'unknown',
          locked: false,
          tags: []
        };
        cls.students.push(student);
        const empties = G.emptySeats(cls);
        for (let i = cursor; i < empties.length; i++) {
          const p = empties[i];
          const cc = G.cellAt(cls, p.r, p.c);
          if (cc && cc.type === 'seat' && !cc.studentId) {
            cc.studentId = student.id;
            cursor = i + 1;
            break;
          }
        }
      });
    });
    return list.length;
  }

  function renameStudent(id, name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    const target = G.studentById(state.classroom, id);
    if (!target) return false;
    const finalName = uniqueName(clean);
    mutate('重命名 ' + target.name + ' → ' + finalName, function (cls) {
      const s = G.studentById(cls, id);
      if (s) s.name = finalName;
    });
    return finalName;
  }

  function removeStudent(id) {
    const target = G.studentById(state.classroom, id);
    if (!target) return false;
    mutate('移出名单 ' + target.name, function (cls) {
      G.clearSeatOf(cls, id);
      cls.students = cls.students.filter(function (s) { return s.id !== id; });
    });
    return true;
  }

  function toggleLock(id) {
    const target = G.studentById(state.classroom, id);
    if (!target) return null;
    const next = !target.locked;
    mutate((next ? '锁定 ' : '解锁 ') + target.name, function (cls) {
      const s = G.studentById(cls, id);
      if (s) s.locked = next;
    });
    return next;
  }

  function toggleFixed(r, c) {
    const cc = G.cellAt(state.classroom, r, c);
    if (!cc || cc.type !== 'seat') return null;
    const next = !cc.fixed;
    const s = G.studentById(state.classroom, cc.studentId);
    mutate((next ? '固定座位 ' : '取消固定 ') + (s ? s.name : '空位'), function (cls) {
      const cellRef = G.cellAt(cls, r, c);
      if (cellRef) cellRef.fixed = next;
    });
    return next;
  }

  function unassign(id) {
    const target = G.studentById(state.classroom, id);
    if (!target) return false;
    const seat = G.findSeat(state.classroom, id);
    if (!seat) return false;
    mutate('移回名单 ' + target.name, function (cls) {
      G.clearSeatOf(cls, id);
    });
    return true;
  }

  function moveStudent(studentId, r, c, label) {
    const cls = state.classroom;
    const targetCell = G.cellAt(cls, r, c);
    if (!targetCell || targetCell.type !== 'seat') return false;
    const occupant = targetCell.studentId;
    const from = G.findSeat(cls, studentId);
    if (from && from.r === r && from.c === c) return false;
    const text = label || ('移动 ' + (G.studentById(cls, studentId) ? G.studentById(cls, studentId).name : '学生'));
    mutate(text, function (c2) {
      G.placeAt(c2, studentId, r, c);
    });
    state.selection = { studentId: null, r: r, c: c };
    return true;
  }

  function swapSeats(a, b) {
    const cls = state.classroom;
    const ca = G.cellAt(cls, a.r, a.c), cb = G.cellAt(cls, b.r, b.c);
    if (!ca || !cb || ca.type !== 'seat' || cb.type !== 'seat') return false;
    const sa = G.studentById(cls, ca.studentId), sb = G.studentById(cls, cb.studentId);
    if (!sa && !sb) return false;
    const label = (sa ? sa.name : '空位') + ' ⇄ ' + (sb ? sb.name : '空位');
    mutate('交换 ' + label, function (c2) {
      G.swapCells(c2, a, b);
    });
    return true;
  }

  /** 顺延撞上固定位时给老师的建议（不必自己猜下一步怎么办） */
  const SUGGEST_OTHER = '可以改用 Shift 拖拽（两人互换），或点「一步挪」整片平移；想在这里顺延，先取消固定位（点那个座位 →「取消固定位」）。';

  /** 这一排有没有固定位（📌）或锁定的人 */
  function rowHasFixed(cls, r) {
    return G.rowHasFixed(cls, r);
  }

  /** 这一列（上下方向）有没有固定位或锁定的人 */
  function colHasFixed(cls, c) {
    return G.colHasFixed(cls, c);
  }

  /**
   * 顺延（拖拽默认动作）：a 上的人拖到 b，b 以及拖动方向后续的人各让一格，
   * 最边上的那个人绕回 a 原来的位置（循环补位）；a 与 b 之间的人不动。
   * 同一排 → 排方向；同一列 → 列方向；斜着拖 → 按位移大的那个方向。
   * 遇到固定位或锁定学生时整次拒绝，并说明是哪一排/哪一列。
   */
  function insertShift(a, b, label) {
    const cls = state.classroom;
    if (!cls) return { ok: false, moved: 0, reason: '还没有班级' };
    const ca = G.cellAt(cls, a.r, a.c);
    const cb = G.cellAt(cls, b.r, b.c);
    if (!ca || !cb || ca.type !== 'seat' || cb.type !== 'seat') {
      return { ok: false, moved: 0, reason: '目标不是座位' };
    }
    if (a.r === b.r && a.c === b.c) return { ok: false, moved: 0, reason: '还在原地' };
    const dr = Math.abs(b.r - a.r);
    // 列方向用「第几列」比较，不把过道算成位移
    const dc = Math.abs(G.ordinalOf(cls, b.c) - G.ordinalOf(cls, a.c));
    const byRow = dr > dc;                       // 上下拖得更远 → 走列方向
    if (byRow && colHasFixed(cls, a.c)) {
      return { ok: false, moved: 0, reason: '这一列（第 ' + G.ordinalOf(cls, a.c) + ' 列）里有固定位或锁定的人，上下顺延会把他挪走。' + SUGGEST_OTHER };
    }
    if (!byRow && rowHasFixed(cls, a.r)) {
      return { ok: false, moved: 0, reason: '这一排（第 ' + (a.r + 1) + ' 排）里有固定位或锁定的人，左右顺延会把他挪走。' + SUGGEST_OTHER };
    }
    let moved = 0;
    const text = label || '顺延 ' + (ca.studentId ? (G.studentById(cls, ca.studentId) || {}).name || '学生' : '空位');
    mutate(text, function (c2) {
      moved = byRow ? G.insertShiftCol(c2, a.c, a.r, b.r) : G.insertShiftRow(c2, a.r, a.c, b.c);
    }, {
      op: { t: 'grid', name: byRow ? 'insertShiftCol' : 'insertShiftRow', args: byRow ? [a.c, a.r, b.r] : [a.r, a.c, b.c] }
    });
    if (moved) return { ok: true, moved: moved };
    return { ok: false, moved: 0, reason: '这样挪不会改变任何座位（目标位置可能是空的，或列表里没有可顺延的人）' };
  }

  /** 整排顺延：第 r1 排转到第 r2 排；遇到固定位或锁定学生时整次拒绝 */
  function insertShiftRows(r1, r2, label) {
    const cls = state.classroom;
    if (!cls || r1 === r2) return { ok: false, moved: 0, reason: '还在原地' };
    for (let r = 0; r < cls.rows; r++) {
      if (!rowHasFixed(cls, r)) continue;
      return { ok: false, moved: 0, reason: '第 ' + (r + 1) + ' 排有固定位或锁定的人，整排顺延会把他挪走。' + SUGGEST_OTHER };
    }
    let moved = 0;
    mutate(label || ('整排顺延 第 ' + (r1 + 1) + ' 排 → 第 ' + (r2 + 1) + ' 排'), function (c2) {
      moved = G.insertShiftRows(c2, r1, r2);
    }, { op: { t: 'grid', name: 'insertShiftRows', args: [r1, r2] } });
    if (moved) return { ok: true, moved: moved };
    return { ok: false, moved: 0, reason: '这样挪不会改变任何座位' };
  }

  /** 整列顺延：第 c1 列转到第 c2 列；含固定位的排整次不做（左右挪会把固定的人转走） */
  function insertShiftCols(c1, c2, label) {
    const cls = state.classroom;
    if (!cls || c1 === c2) return { ok: false, moved: 0, reason: '还在原地' };
    const from = Math.min(c1, c2), to = Math.max(c1, c2);
    for (let r = 0; r < cls.rows; r++) {
      if (!rowHasFixed(cls, r)) continue;
      return { ok: false, moved: 0, reason: '这一趟要转过第 ' + (r + 1) + ' 排（有固定位或锁定的人），左右挪会把他转走。' + SUGGEST_OTHER };
    }
    let moved = 0;
    mutate(label || ('整列顺延 第 ' + G.ordinalOf(cls, c1) + ' 列 → 第 ' + G.ordinalOf(cls, c2) + ' 列'), function (cls2) {
      moved = G.insertShiftCols(cls2, c1, c2);
    }, { op: { t: 'grid', name: 'insertShiftCols', args: [c1, c2] } });
    return moved ? { ok: true, moved: moved } : { ok: false, moved: 0, reason: '这样挪不会改变任何座位' };
  }

  /** 两排整排互换（按住 Shift 拖） */
  function swapRowsAt(r1, r2, label) {
    const cls = state.classroom;
    if (!cls || r1 === r2) return { ok: false, moved: 0, reason: '还在原地' };
    if (rowHasFixed(cls, r1) || rowHasFixed(cls, r2)) {
      const bad = rowHasFixed(cls, r1) ? r1 : r2;
      return { ok: false, moved: 0, reason: '这两排里第 ' + (bad + 1) + ' 排有固定位或锁定的人，互换会把他挪走。' + SUGGEST_OTHER };
    }
    let moved = 0;
    mutate(label || ('整排互换 第 ' + (r1 + 1) + ' 排 ⇄ 第 ' + (r2 + 1) + ' 排'), function (c2) {
      moved = G.swapRows(c2, r1, r2);
    }, { op: { t: 'grid', name: 'swapRows', args: [r1, r2] } });
    return moved ? { ok: true, moved: moved } : { ok: false, moved: 0, reason: '这样挪不会改变任何座位' };
  }

  /** 两列整列互换（按住 Shift 拖） */
  function swapColsAt(c1, c2, label) {
    const cls = state.classroom;
    if (!cls || c1 === c2) return { ok: false, moved: 0, reason: '还在原地' };
    for (let r = 0; r < cls.rows; r++) {
      if (!rowHasFixed(cls, r)) continue;
      return { ok: false, moved: 0, reason: '第 ' + (r + 1) + ' 排有固定位或锁定的人，整列互换会把他挪走。' + SUGGEST_OTHER };
    }
    let moved = 0;
    mutate(label || ('整列互换 第 ' + G.ordinalOf(cls, c1) + ' 列 ⇄ 第 ' + G.ordinalOf(cls, c2) + ' 列'), function (cls2) {
      moved = G.swapCols(cls2, c1, c2);
    }, { op: { t: 'grid', name: 'swapCols', args: [c1, c2] } });
    return moved ? { ok: true, moved: moved } : { ok: false, moved: 0, reason: '这样挪不会改变任何座位' };
  }

  /** 这组格子里第一个「固定位或锁定的人」；没有就返回 null */
  function fixedCellIn(cls, cells) {
    for (let i = 0; i < cells.length; i++) {
      const cc = cells[i];
      if (!cc) continue;
      if (cc.fixed) return cc;
      const s = G.studentById(cls, cc.studentId);
      if (s && s.locked) return cc;
    }
    return null;
  }

  /** 这个格子在网格里的坐标（按对象找回去，只在报错时用，慢一点没关系） */
  function atOf(cls, cc) {
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        if (cls.grid[r][c] === cc) return { r: r, c: c };
      }
    }
    return null;
  }

  function frozenReason(cls, cc) {
    const at = atOf(cls, cc);
    const where = at ? G.seatLabel(cls, at.r, at.c) + ' ' : '';
    return where + '是固定位（或锁定的人），整块挪动会把他挪走。' + SUGGEST_OTHER;
  }

  /** 一组点是不是都在座位上（过道 / 没有桌子的格子不算） */
  function allSeats(cls, points) {
    if (!points || !points.length) return false;
    for (let i = 0; i < points.length; i++) {
      const cc = G.cellAt(cls, points[i].r, points[i].c);
      if (!cc || cc.type !== 'seat') return false;
    }
    return true;
  }

  /**
   * 整块平移（拉框选的座位一起拖）：默认动作。
   * 按主方向在「原来那几格 + 目标那几格」的窗口里整圈旋转，和单格顺延同一条规则。
   */
  function shiftBlock(points, dr, dc, label) {
    const cls = state.classroom;
    if (!cls || !points || !points.length) return { ok: false, moved: 0, reason: '没有选中座位' };
    if (!dr && !dc) return { ok: false, moved: 0, reason: '还在原地' };
    if (!allSeats(cls, points)) return { ok: false, moved: 0, reason: '选中的区域里有过道或没有桌子的位置。' };
    // 斜向拖不拒绝：按位移大的方向走，忽略较小的那个方向的偏移，保证和整块顺延的落点一致
    const snap = function (a, b) {
      if (!a && !b) return { dr: 0, dc: 0 };
      return Math.abs(b) >= Math.abs(a) ? { dr: 0, dc: b } : { dr: a, dc: 0 };
    };
    const eff = snap(dr, dc);
    const target = G.blockTarget(cls, points, eff.dr, eff.dc);
    if (!target) return { ok: false, moved: 0, reason: '目标位置超出了座位表，或者那里没有桌子。' };
    const window = G.blockWindow(cls, points, eff.dr, eff.dc);
    const bad = fixedCellIn(cls, window);
    if (bad) return { ok: false, moved: 0, reason: frozenReason(cls, bad) };
    const span = G.blockSpan(cls, points);
    let moved = 0;
    mutate(label || ('整块顺延 ' + span.rows + ' 排 × ' + span.cols + ' 座'), function (cls2) {
      moved = G.rotateBlockCells(cls2, points, eff.dr, eff.dc);
    }, { op: { t: 'grid', name: 'rotateBlockCells', args: [points, eff.dr, eff.dc] } });
    return moved ? { ok: true, moved: moved } : { ok: false, moved: 0, reason: '这样挪不会改变任何座位' };
  }

  /** 两块整体对调（按住 Shift 拖整块）；两块格数必须一样 */
  function swapBlock(pointsA, pointsB, label) {
    const cls = state.classroom;
    if (!cls || !pointsA || !pointsB) return { ok: false, moved: 0, reason: '还在原地' };
    if (pointsA.length !== pointsB.length) return { ok: false, moved: 0, reason: '两块大小不一样，没法互换。' };
    if (!allSeats(cls, pointsA) || !allSeats(cls, pointsB)) {
      return { ok: false, moved: 0, reason: '选中的区域里（或目标位置）有过道或没有桌子的位置。' };
    }
    const badA = fixedCellIn(cls, pointsA.map(function (p) { return G.cellAt(cls, p.r, p.c); }));
    if (badA) return { ok: false, moved: 0, reason: frozenReason(cls, badA) };
    const badB = fixedCellIn(cls, pointsB.map(function (p) { return G.cellAt(cls, p.r, p.c); }));
    if (badB) return { ok: false, moved: 0, reason: frozenReason(cls, badB) };
    const span = G.blockSpan(cls, pointsA);
    let moved = 0;
    mutate(label || ('整块互换 ' + span.rows + ' 排 × ' + span.cols + ' 座'), function (cls2) {
      moved = G.swapBlockCells(cls2, pointsA, pointsB);
    }, { op: { t: 'grid', name: 'swapBlockCells', args: [pointsA, pointsB] } });
    return moved ? { ok: true, moved: moved } : { ok: false, moved: 0, reason: '这样换不会改变任何座位' };
  }

  function clearAllSeats() {
    const n = G.seatedCount(state.classroom);
    if (!n) return false;
    mutate('清空座位（' + n + ' 人回到名单）', function (cls) {
      for (let r = 0; r < cls.grid.length; r++) {
        for (let c = 0; c < cls.grid[r].length; c++) {
          const cc = cls.grid[r][c];
          if (cc && cc.type === 'seat') cc.studentId = null;
        }
      }
    });
    return n;
  }

  function clearRoster() {
    mutate('清空名单', function (cls) {
      cls.students = [];
      for (let r = 0; r < cls.grid.length; r++) {
        for (let c = 0; c < cls.grid[r].length; c++) {
          const cc = cls.grid[r][c];
          if (cc && cc.type === 'seat') { cc.studentId = null; cc.fixed = false; }
        }
      }
    });
  }

  function setClassName(name) {
    const clean = String(name || '').trim() || '我的班级';
    mutate('班级改名 ' + clean, function (cls) { cls.name = clean; });
    return clean;
  }

  function setView(view) {
    if (view !== 'student' && view !== 'teacher') return;
    if (state.view === view) return;
    state.view = view;
    emit('change', { reason: 'view' });
  }

  // 大屏展示：只是界面状态，不进撤销栈、不存盘
  function setPresent(on) {
    const next = !!on;
    if (state.present === next) return;
    state.present = next;
    emit('change', { reason: 'present' });
  }

  function setRule(ruleId) {
    state.ruleId = ruleId;
    state.flowId = '';
    emit('change', { reason: 'rule' });
  }

  /* 把「一键调位」指向某份流程（内置规则流程或老师自己录的流程）；传空 = 回到内置规则 */
  function setFlow(flowId) {
    state.flowId = flowId || '';
    emit('change', { reason: 'rule' });
  }

  /* 当前「一键调位」到底按哪条走 */
  function currentPick() {
    const id = state.flowId;
    if (id) {
      let flow = null;
      if (App.flows && App.flows.get) flow = App.flows.get(id);
      if (!flow) flow = (state.flows || []).filter(function (f) { return f.id === id; })[0] || null;
      if (flow) return { kind: 'flow', id: id, flow: flow };
      state.flowId = '';
    }
    return { kind: 'rule', id: state.ruleId, preset: App.rules.preset(state.ruleId) };
  }

  function selectCell(r, c) {
    state.selection = { studentId: null, r: r, c: c };
    emit('selection', state.selection);
  }

  function selectStudent(id) {
    const seat = G.findSeat(state.classroom, id);
    state.selection = { studentId: id, r: seat ? seat.r : null, c: seat ? seat.c : null };
    emit('selection', state.selection);
  }

  function clearSelection() {
    state.selection = { studentId: null, r: null, c: null };
    emit('selection', state.selection);
  }

  /* ------------------------------ 整体替换 ------------------------------ */
  function replaceClassroom(nextCls, label) {
    const before = snapshot();
    state.classroom = nextCls;
    G.normalize(state.classroom);
    state.classroom.updatedAt = Date.now();
    state.undo.push({ label: label, at: Date.now(), before: before, after: snapshot() });
    if (state.undo.length > HISTORY_LIMIT) state.undo.shift();
    state.redo.length = 0;
    state.dirty = true;
    state.selection = { studentId: null, r: null, c: null };
    emit('change', { reason: label });
    emitFrame('replace', label, before.classroom, state.classroom);
    scheduleSave();
  }

  function setFlows(list) {
    state.flows = (list || []).slice();
    state.dirty = true;
    emit('flows', state.flows);
    emit('change', { reason: 'flows' });
    scheduleSave();
  }

  function setVersions(list) {
    state.versions = list.slice();
    state.dirty = true;
    emit('versions', state.versions);
    emit('change', { reason: 'versions' });
    scheduleSave();
  }

  function applyRuleNow(ruleId) {
    const p = App.rules.preset(ruleId);
    const result = { moved: 0 };
    mutate('一键调位 · ' + p.name, function (cls) {
      const r = App.rules.apply(cls, ruleId);
      result.moved = r.moved;
    });
    return result;
  }

  App.store = {
    HISTORY_LIMIT: HISTORY_LIMIT,
    state: state,
    on: on,
    emit: emit,
    init: init,
    payload: payload,
    emptyPayload: emptyPayload,
    mutate: mutate,
    undo: undo, redo: redo, canUndo: canUndo, canRedo: canRedo,
    undoLabel: undoLabel, redoLabel: redoLabel,
    findStudentByName: findStudentByName,
    uniqueName: uniqueName,
    addStudent: addStudent, addStudents: addStudents,
    renameStudent: renameStudent, removeStudent: removeStudent,
    toggleLock: toggleLock, toggleFixed: toggleFixed, unassign: unassign,
    moveStudent: moveStudent, swapSeats: swapSeats,
    insertShift: insertShift, insertShiftRows: insertShiftRows, insertShiftCols: insertShiftCols,
    swapRowsAt: swapRowsAt, swapColsAt: swapColsAt,
    shiftBlock: shiftBlock, swapBlock: swapBlock,
    rowHasFixed: rowHasFixed, colHasFixed: colHasFixed,
    clearAllSeats: clearAllSeats, clearRoster: clearRoster,
    setClassName: setClassName, setView: setView, setRule: setRule, setFlow: setFlow,
    currentPick: currentPick, setPresent: setPresent,
    selectCell: selectCell, selectStudent: selectStudent, clearSelection: clearSelection,
    replaceClassroom: replaceClassroom,
    setVersions: setVersions,
    setFlows: setFlows,
    emitFrame: emitFrame,
    applyRuleNow: applyRuleNow,
    saveNow: saveNow,
    scheduleSave: scheduleSave,
    cls: function () { return state.classroom; }
  };

  // 供渲染/界面直接读
  App.getCls = function () { return state.classroom; };
})(window);
