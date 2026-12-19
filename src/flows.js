/* flows.js —— 能力二：把老师手动挪座位的过程「录下来」，以后一键重来。

   三条硬规矩（来自需求文档，改代码时别破坏）：
   1) 只记真换位：拖回原位、中途划过、只改固定位都不产生步骤；
   2) 回放前先校验：排数/座位列/过道（严格模式再加人数与名单签名）不一致就拒绝，
      绝不“自动适应”；
   3) 回放中途对不上就中止，并说清是第几步、那个位置上现在是谁。

   录制不拦截画布操作（不换掉 render/store 的函数），只监听 store 的 'frame' 事件，
   所以录制状态下的拖拽手感与平时完全一样。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  const MAX_FLOWS = 60;
  const STEP_ANIM_MS = 520;          // 单步回放时每步停一下，教室里看得清
  const FLOW_APP = 'class-seat-flow';

  /* ------------------------------ 存储 ------------------------------ */
  function list() { return App.store.state.flows || []; }
  function get(id) { return list().filter(function (f) { return f.id === id; })[0] || null; }
  function clone(x) { return U.clone(x); }

  /** 内置规则：rules.js 里那 4 套初始规则，作为「默认规则」摆进流程抽屉。
      它们不是录出来的步骤，所以没有起点快照与规模校验，只能「用这条调位」或「复制成我的流程」。 */
  function builtins() {
    const presets = (App.rules && App.rules.PRESETS) || [];
    return presets.map(function (p) {
      return {
        v: 1,
        id: 'builtin:' + p.id,
        kind: 'builtin',
        builtin: true,
        ruleId: p.id,
        name: p.name,
        note: p.desc || '',
        strictness: 'loose',
        spec: null,
        start: null,
        steps: [{ kind: 'rule', ruleId: p.id, i: 1 }]
      };
    });
  }

  function isBuiltin(id) { return String(id || '').indexOf('builtin:') === 0; }

  /** 通用规则包允许的步骤：4 条预设规则 + 带参数的一步挪（只依赖班级当前座位，不需要录制起点） */
  function isKnownRuleId(id) {
    return !!(App.rules && App.rules.isPresetId && App.rules.isPresetId(id));
  }

  function isShiftOp(op) {
    if (!op || op.t !== 'shift' || !op.params || typeof op.params !== 'object' || Array.isArray(op.params)) return false;
    return ['cols', 'rows', 'snake', 'edges', 'halves'].indexOf(op.params.kind) >= 0;
  }

  function isGenericStep(step) {
    if (!step) return false;
    if (step.kind === 'rule') return isKnownRuleId(step.ruleId);
    if (step.kind === 'op') return isShiftOp(step.op);
    return false;
  }

  function saveFlow(draft) {
    if (!draft || !draft.steps || !draft.steps.length) return null;
    const now = Date.now();
    const hasStart = !!(draft.start && draft.start.grid);
    const genericRule = !hasStart && draft.steps.every(isGenericStep);
    const flow = {
      v: 1,
      id: (draft && draft.id) || U.uid('flow'),
      name: (draft.name || '换位流程').slice(0, 30),
      note: (draft.note || '').slice(0, 60),
      createdAt: draft.createdAt || now,
      updatedAt: now,
      // rule = 通用规则包（无录制起点、不限教室规模，可直接套用到任何班级）
      // recorded = 录制出来的换位动作（必须先校验教室规模，再退回录制起点回放）
      kind: (draft.kind === 'rule' || genericRule) ? 'rule' : 'recorded',
      strictness: draft.strictness === 'strict' ? 'strict' : 'loose',
      spec: draft.spec ? clone(draft.spec) : null,
      start: draft.start ? clone(draft.start) : null,
      steps: draft.steps.map(function (s, i) { return assignNo(s, i + 1); })
    };
    let arr = list().slice();
    const at = arr.findIndex(function (x) { return x.id === flow.id; });
    if (at >= 0) arr[at] = flow; else arr.unshift(flow);
    if (arr.length > MAX_FLOWS) arr = arr.slice(0, MAX_FLOWS);
    App.store.setFlows(arr);
    return flow;
  }

  function assignNo(step, no) {
    const s = clone(step);
    s.i = no;
    return s;
  }

  function remove(id) {
    const f = get(id);
    if (!f) return false;
    App.store.setFlows(list().filter(function (x) { return x.id !== id; }));
    return f;
  }

  function rename(id, name) {
    const clean = String(name || '').trim().slice(0, 30);
    if (!clean) return false;
    const arr = list().map(function (f) {
      return f.id === id ? Object.assign({}, f, { name: clean, updatedAt: Date.now() }) : f;
    });
    App.store.setFlows(arr);
    return clean;
  }

  function duplicate(id) {
    const f = get(id);
    if (!f) return null;
    const copy = clone(f);
    copy.id = U.uid('flow');
    copy.name = (f.name + ' 副本').slice(0, 30);
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    let arr = list().slice();
    arr.unshift(copy);
    if (arr.length > MAX_FLOWS) arr = arr.slice(0, MAX_FLOWS);
    App.store.setFlows(arr);
    return copy;
  }

  /** 名单签名：只用来判「还是不是同一班人」，不记录任何额外信息 */
  function sigOf(cls) {
    if (!cls || !cls.students) return '0';
    const names = cls.students.map(function (s) { return String(s.name || ''); }).sort();
    let h = 2166136261;
    const text = names.join('\u0001');
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return h.toString(16);
  }

  function specOf(cls) {
    return {
      rows: cls.rows,
      seatCols: G.seatCols(cls).length,
      aisleAfter: (cls.aisleAfter || []).slice(),
      groupSize: cls.groupSize || G.inferGroupSize(cls.aisleAfter, G.seatCols(cls).length),
      studentCount: cls.students.length,
      rosterSig: sigOf(cls)
    };
  }

  /* ------------------------------ 模式 ------------------------------ */
  // idle | recording | replaying —— 同一时间只允许一种方式改座位
  let mode = 'idle';
  let rec = null;
  let rep = null;

  function modeName() { return mode; }
  function isRecording() { return mode === 'recording'; }
  function isReplaying() { return mode === 'replaying'; }
  function modeLabel() {
    if (mode === 'recording') return rec && rec.paused ? '录制已暂停' : '录制中';
    if (mode === 'replaying') return '回放中';
    return '正常';
  }
  function setMode(next) {
    mode = next;
    App.store.emit('mode', { mode: mode, label: modeLabel() });
  }

  /* ------------------------------ 录制：把画布变化折成步骤 ------------------------------ */
  function cellsOf(cls) {
    const seatCols = G.seatCols(cls);
    const out = [];
    for (let r = 0; r < cls.rows; r++) {
      for (let i = 0; i < seatCols.length; i++) {
        const c = seatCols[i];
        const cc = G.cellAt(cls, r, c);
        out.push({ r: r, c: c, ord: i + 1, sid: (cc && cc.studentId) ? cc.studentId : null });
      }
    }
    return out;
  }

  function key(r, ord) { return r + '|' + ord; }

  /**
   * 把「改之前 → 改之后」两张座位表折成步骤。
   * 归一规则：
   *   A 环：几个人互相轮换位置（比如整排右移两列）→ 拆成若干步「互换」，每步都合法、中间不留空位
   *   B 平移：X 从 p 到 q，而 q 空着（或原主先离开座位） → 1 步 move（按「目标此刻空着」的顺序排）
   *   C 离开座位：X 从 p 消失，没在别处出现       → 1 步 unassign（先把这类排在最前面腾空位）
   *   D 从名单坐进来：X 原本不在座位上             → 1 步 move（a 为空）
   * 关键：录下来的步骤必须能一步一步走下去 —— 目标位还坐着人就不能先走那一步，
   * 否则回放到一半会停住（旧版把整排轮换记成一串 move，第 1 步就撞上「已经有人了」）。
   * 注意：只比座位格；固定位标记、没有桌子（blocked）、过道、名单增删都不产生步骤。
   */
  function diffToSteps(before, after) {
    if (!before || !after) return [];
    const b = cellsOf(before);
    const a = cellsOf(after);
    const bMap = {};
    b.forEach(function (c) { bMap[key(c.r, c.ord)] = c; });

    const fromBySid = {};
    const toBySid = {};
    b.forEach(function (c) { if (c.sid) fromBySid[c.sid] = c; });
    a.forEach(function (c) { if (c.sid) toBySid[c.sid] = c; });

    const sids = [];
    Object.keys(fromBySid).forEach(function (s) { sids.push(s); });
    Object.keys(toBySid).forEach(function (s) { if (!fromBySid[s]) sids.push(s); });

    const pending = [];
    sids.forEach(function (s) {
      const f = fromBySid[s];
      const t = toBySid[s];
      if (!f && !t) return;
      if (f && t && f.r === t.r && f.ord === t.ord) return;   // 没动
      pending.push(s);
    });
    if (!pending.length) return [];

    // 画布模拟：一开始就是 before 的样子
    const occ = {};
    b.forEach(function (c) { occ[key(c.r, c.ord)] = c.sid || null; });

    const steps = [];
    const done = {};

    // ---- A 环：顺着「坐到别人位置」走一圈，回到起点就是环；用互换拆开（k 人环 → k-1 步互换） ----
    Object.keys(fromBySid).forEach(function (s) {
      if (done[s]) return;
      const walk = [];
      const seen = {};
      let cur = s;
      let closed = false;
      while (cur && !seen[cur]) {
        seen[cur] = true;
        walk.push(cur);
        const f = fromBySid[cur];
        const t = toBySid[cur];
        if (!f || !t || (f.r === t.r && f.ord === t.ord)) break;   // 起点/终点在名单里，或这人没动
        const nextAtTarget = bMap[key(t.r, t.ord)];
        if (!nextAtTarget || !nextAtTarget.sid) break;             // 目标是空位 → 这是链，不是环
        if (nextAtTarget.sid === s) { closed = walk.length > 1; break; }
        cur = nextAtTarget.sid;
      }
      if (!closed) return;
      // 环里按「排 + 第N列」排好，拿第一个人当锚点，依次跟其余人互换
      const order = walk.slice().sort(function (x, y) {
        const fx = fromBySid[x];
        const fy = fromBySid[y];
        return fx.r - fy.r || fx.ord - fy.ord;
      });
      const anchorSid = order[0];
      const anchor = fromBySid[anchorSid];
      order.slice(1).forEach(function (otherSid) {
        const pos = fromBySid[otherSid];
        const s1 = occ[key(anchor.r, anchor.ord)];
        const s2 = occ[key(pos.r, pos.ord)];
        steps.push({
          kind: 'swap',
          a: { r: anchor.r, c: anchor.c, ord: anchor.ord },
          b: { r: pos.r, c: pos.c, ord: pos.ord },
          studentId: s1,
          other: s2
        });
        occ[key(anchor.r, anchor.ord)] = s2;
        occ[key(pos.r, pos.ord)] = s1;
      });
      order.forEach(function (x) { done[x] = true; });
    });

    // ---- B/C/D：剩下的按「目标此刻空着」的顺序一步一步走；先让离开座位的人腾出空位 ----
    let changed = true;
    let guard = 0;
    while (changed && guard++ < pending.length + 8) {
      changed = false;
      pending.slice().forEach(function (s) {
        if (done[s]) return;
        const f = fromBySid[s];
        const t = toBySid[s];
        if (f && !t) {                       // 离开座位（去名单）
          if (occ[key(f.r, f.ord)] !== s) { done[s] = true; return; }
          steps.push({ kind: 'unassign', a: { r: f.r, c: f.c, ord: f.ord }, studentId: s });
          occ[key(f.r, f.ord)] = null;
          done[s] = true;
          changed = true;
          return;
        }
        if (!t) { done[s] = true; return; }
        if (occ[key(t.r, t.ord)]) return;    // 目标还坐着人，等它先挪走
        if (f) {
          if (occ[key(f.r, f.ord)] !== s) { done[s] = true; return; }
          occ[key(f.r, f.ord)] = null;
        }
        steps.push({
          kind: 'move',
          a: f ? { r: f.r, c: f.c, ord: f.ord } : null,
          b: { r: t.r, c: t.c, ord: t.ord },
          studentId: s
        });
        occ[key(t.r, t.ord)] = s;
        done[s] = true;
        changed = true;
      });
    }

    // ---- 兜底：万一还有没排上的（数据不一致），先离开座位再坐过去，保证步骤仍能一步步走 ----
    pending.forEach(function (s) {
      if (done[s]) return;
      const f = fromBySid[s];
      if (f) {
        steps.push({ kind: 'unassign', a: { r: f.r, c: f.c, ord: f.ord }, studentId: s });
        occ[key(f.r, f.ord)] = null;
      }
      const t = toBySid[s];
      if (t) {
        steps.push({ kind: 'move', a: null, b: { r: t.r, c: t.c, ord: t.ord }, studentId: s });
        occ[key(t.r, t.ord)] = s;
      }
      done[s] = true;
    });

    return steps;
  }


  function startRecording() {
    const cls = App.getCls();
    if (!cls) return false;
    if (mode === 'replaying') return false;
    rec = {
      startedAt: Date.now(),
      start: App.versions.makeSnapshot(cls),
      spec: specOf(cls),
      steps: [],
      redoSteps: [],
      paused: false,
      gap: false,          // 暂停过：这段改动不在流程里
      beyondStart: 0,      // 退到起点之前了几次
      draft: null
    };
    setMode('recording');
    return true;
  }

  function recState() {
    if (!rec) return { active: false, paused: false, steps: [], redo: 0, gap: false, beyondStart: 0 };
    return {
      active: mode === 'recording',
      paused: rec.paused,
      steps: rec.steps.slice(),
      redo: rec.redoSteps.length,
      gap: rec.gap,
      beyondStart: rec.beyondStart,
      count: rec.steps.length
    };
  }

  function pushStep(step) {
    step.i = rec.steps.length + 1;
    rec.steps.push(step);
    rec.redoSteps.length = 0;
    App.store.emit('steps', recState());
  }

  function emitSteps() { App.store.emit('steps', recState()); }

  function onFrame(frame) {
    if (mode === 'replaying') return;
    if (!rec || rec.suppress) return;
    if (frame.kind === 'undo') {
      if (rec.steps.length) {
        rec.redoSteps.push(rec.steps.pop());
      } else {
        rec.beyondStart++;
      }
      emitSteps();
      return;
    }
    if (frame.kind === 'redo') {
      if (rec.redoSteps.length) {
        rec.steps.push(rec.redoSteps.pop());
      }
      emitSteps();
      return;
    }
    if (rec.paused) { rec.gap = true; return; }
    if (frame.kind === 'replace') {
      // 整班替换（导入/恢复/重置）不在录制范围内：记下断点，别假装能还原
      rec.gap = true;
      rec.broken = '录制中做了整班替换（导入/恢复），这段没法录成步骤';
      emitSteps();
      return;
    }
    // 一步挪 / 整排顺延这类「本来就是一个动作」的改动，直接记成 1 步 op
    if (frame.op) { pushStep({ kind: 'op', op: frame.op }); return; }
    const steps = diffToSteps(frame.before, frame.after);
    for (let i = 0; i < steps.length; i++) pushStep(steps[i]);
  }

  function pauseRecording(on) {
    if (!rec) return false;
    const next = on == null ? !rec.paused : !!on;
    if (next === rec.paused) return true;
    rec.paused = next;
    if (!next) rec.gap = true;
    emitSteps();
    return true;
  }

  /** 停止录制并生成一份“草稿流程”，由界面填名字后 saveFlow() */
  function stopRecording() {
    if (!rec) return null;
    const flow = {
      name: defaultFlowName(),
      note: '',
      strictness: 'loose',
      spec: clone(rec.spec),
      start: clone(rec.start),
      steps: rec.steps.map(function (s, i) { return assignNo(s, i + 1); })
    };
    rec.draft = flow;
    setMode('idle');
    return flow;
  }

  function defaultFlowName() {
    return ('换位流程 ' + U.fmtDate(Date.now(), 'day')).slice(0, 30);
  }

  /** 放弃本次录制（画布保持现状，不回退） */
  function cancelRecording() {
    rec = null;
    if (mode === 'recording') setMode('idle');
    App.store.emit('steps', recState());
    return true;
  }

  function undoStep() {
    if (!App.store.canUndo()) return false;
    App.store.undo();
    return true;
  }

  function redoStep() {
    if (!App.store.canRedo()) return false;
    App.store.redo();
    return true;
  }

  function removeStep(no) {
    if (!rec) return false;
    const at = rec.steps.findIndex(function (s) { return s.i === no; });
    if (at < 0) return false;
    rec.steps.splice(at, 1);
    rec.steps.forEach(function (s, i) { s.i = i + 1; });
    emitSteps();
    return true;
  }

  /**
   * 清空重录：步骤清零、起点保持不变，同时把画布退回起点 ——
   * 否则新记的步骤会接在一段“已经挪过”的座位上，回放时对不上。
   */
  function clearRecording() {
    if (!rec) return false;
    rec.steps = [];
    rec.redoSteps = [];
    rec.beyondStart = 0;
    rec.suppress = true;                       // 这次画布回退不算“画布变了”
    try {
      App.store.replaceClassroom(
        App.versions.buildFromSnapshot(clone(rec.start), { id: App.getCls().id, name: App.getCls().name }),
        '清空重录：回到起点'
      );
    } finally {
      rec.suppress = false;
    }
    emitSteps();
    return true;
  }

  /* ------------------------------ 回放 ------------------------------ */
  function sameList(a, b) {
    const x = (a || []).slice().sort();
    const y = (b || []).slice().sort();
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  /** 回放前校验：不一致就拒绝（不提供“强行回放”） */
  function precheck(flow, cls) {
    const c = cls || App.getCls();
    if (!c) return { ok: false, code: 'no-class', reason: '还没有班级，先导入名单。' };
    if (!flow || !flow.steps || !flow.steps.length) return { ok: false, code: 'bad-flow', reason: '这份流程数据不完整。' };
    // 通用规则包（内置规则或复制出来的纯规则流程）：不绑录制起点、不查教室规模，
    // 在任何班级、有没有固定学生都能直接用。
    if (!flow.start || !flow.start.grid) {
      if (!flow.steps.every(isGenericStep)) {
        return { ok: false, code: 'bad-flow', reason: '这份流程既没有录制起点，也不是通用规则包。' };
      }
      return { ok: true, generic: true };
    }
    const spec = flow.spec || {};
    const now = specOf(c);
    const diffs = [];
    if (spec.rows !== now.rows) diffs.push('排数从 ' + spec.rows + ' 变成 ' + now.rows);
    if (spec.seatCols !== now.seatCols) diffs.push('座位列从 ' + spec.seatCols + ' 变成 ' + now.seatCols);
    if (!sameList(spec.aisleAfter, now.aisleAfter)) diffs.push('过道位置不一样');
    if (spec.groupSize != null && spec.groupSize !== now.groupSize) {
      diffs.push('分组从每 ' + spec.groupSize + ' 列一组变成每 ' + now.groupSize + ' 列一组');
    }
    if (diffs.length) {
      return {
        ok: false, code: 'spec',
        reason: '教室规格和录制时不一致（' + diffs.join('；') + '）。流程只能用在同样规模的教室里。'
      };
    }
    if (flow.strictness === 'strict') {
      if (spec.studentCount !== now.studentCount) {
        diffs.push('人数从 ' + spec.studentCount + ' 变成 ' + now.studentCount);
      }
      if (spec.rosterSig && spec.rosterSig !== now.rosterSig) diffs.push('名单不一样（有人来了或走了）');
      if (diffs.length) {
        return { ok: false, code: 'roster', reason: '严格模式下名单必须一致：' + diffs.join('；') };
      }
    }
    return { ok: true, spec: spec, now: now };
  }

  function nameOf(cls, sid) {
    const s = G.studentById(cls, sid);
    return s ? s.name : '（已不在名单里的人）';
  }

  function labelOf(cls, r, c) { return G.seatLabel(cls, r, c); }

  /** 把一步「动作」（一步挪的参数 / 整排顺延）灌进班级 */
  function applyOpChecked(cls, op, tag) {
    if (!op) return { ok: false, reason: tag + '这一步没有记录动作参数。' };
    if (op.t === 'shift') {
      const p = U.clone(op.params) || {};
      const res = App.shift.opShift(cls, p);
      if (!res || res.ok === false) {
        return { ok: false, reason: tag + '现在挪不动（' + ((res && res.note) || '座位已经和录制时不一样') + '）。' };
      }
      return { ok: true, moved: res.moved };
    }
    if (op.t === 'grid') {
      const fn = G[op.name];
      if (typeof fn !== 'function') return { ok: false, reason: tag + '不认识的挪动动作「' + op.name + '」。' };
      const moved = fn.apply(G, [cls].concat(op.args || []));
      if (!moved) return { ok: false, reason: tag + '这一步在现在的座位上挪不动（座位已经和录制时不一样了）。' };
      return { ok: true, moved: moved };
    }
    return { ok: false, reason: tag + '不认识的挪动动作。' };
  }

  /** 走一步，并检查“这一步该发生的事”是否真的会发生；返回 {ok, reason} */
  function applyStepChecked(cls, step, no) {
    const tag = '第 ' + no + ' 步：';
    if (!step) return { ok: false, reason: tag + '步骤数据不完整。' };
    if (step.kind === 'op') return applyOpChecked(cls, step.op, tag);
    if (step.kind === 'rule') {
      const res = App.rules.apply(cls, step.ruleId);
      if (!res || !res.moved) return { ok: false, reason: tag + '这条规则在现在的座位上没有可挪动的人。' };
      return { ok: true, moved: res.moved };
    }
    if (!step.studentId) return { ok: false, reason: tag + '步骤数据不完整。' };
    if (step.kind === 'unassign') {
      const cf = G.cellAt(cls, step.a.r, step.a.c);
      if (!cf || cf.type !== 'seat') return { ok: false, reason: tag + labelOf(cls, step.a.r, step.a.c) + ' 已经不是座位了。' };
      if (!cf.studentId || cf.studentId !== step.studentId) {
        const who = cf.studentId ? nameOf(cls, cf.studentId) : '空位';
        return { ok: false, reason: tag + labelOf(cls, step.a.r, step.a.c) + ' 上现在是「' + who + '」，录制时是「' + nameOf(cls, step.studentId) + '」。' };
      }
      G.clearSeatOf(cls, step.studentId);
      return { ok: true };
    }
    const to = step.b;
    const ct = to ? G.cellAt(cls, to.r, to.c) : null;
    if (!to || !ct || ct.type !== 'seat') return { ok: false, reason: tag + '目标位置不是座位。' };
    if (!step.a) {
      // 批量兜底里“凭空坐到某处”的步骤：目标必须空着
      if (ct.studentId) return { ok: false, reason: tag + labelOf(cls, to.r, to.c) + ' 已经有人了。' };
      const found = G.findSeat(cls, step.studentId);
      if (found) G.clearSeatOf(cls, step.studentId);
      G.placeAt(cls, step.studentId, to.r, to.c);
      return { ok: true };
    }
    const cf = G.cellAt(cls, step.a.r, step.a.c);
    if (!cf || cf.type !== 'seat') return { ok: false, reason: tag + labelOf(cls, step.a.r, step.a.c) + ' 已经不是座位了。' };
    if (!cf.studentId || cf.studentId !== step.studentId) {
      const who = cf.studentId ? nameOf(cls, cf.studentId) : '空位';
      return { ok: false, reason: tag + labelOf(cls, step.a.r, step.a.c) + ' 上现在是「' + who + '」，录制时是「' + nameOf(cls, step.studentId) + '」。' };
    }
    if (step.kind === 'swap') {
      if (ct.studentId !== step.other) {
        const who = ct.studentId ? nameOf(cls, ct.studentId) : '空位';
        return { ok: false, reason: tag + labelOf(cls, to.r, to.c) + ' 上现在是「' + who + '」，录制时是「' + (step.other ? nameOf(cls, step.other) : '空位') + '」。' };
      }
      G.swapCells(cls, { r: step.a.r, c: step.a.c }, { r: to.r, c: to.c });
      return { ok: true };
    }
    if (ct.studentId) return { ok: false, reason: tag + labelOf(cls, to.r, to.c) + ' 已经有人了，录制时那里是空的。' };
    G.placeAt(cls, step.studentId, to.r, to.c);
    return { ok: true };
  }

  function sleep(ms) {
    return new Promise(function (res) { global.setTimeout(res, ms); });
  }

  function flashStep(step) {
    if (!step || !step.a || !global.document) return;
    const sel = '.seat[data-r="' + step.a.r + '"][data-c="' + step.a.c + '"], .seat[data-r="' + (step.b ? step.b.r : -1) + '"][data-c="' + (step.b ? step.b.c : -1) + '"]';
    const nodes = global.document.querySelectorAll(sel);
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].classList.add('is-swapped');
      (function (n) { global.setTimeout(function () { n.classList.remove('is-swapped'); }, 700); })(nodes[i]);
    }
  }

  function abortReplay() {
    if (rep) rep.cancel = true;
    return true;
  }

  function replayProgress(k, total) {
    if (global.App && App.ui && App.ui.renderModeBar) App.ui.renderModeBar();
    App.store.emit('replay', { step: k, total: total });
  }

  /**
   * 回放。mode: 'all' 一次到位（只多 1 条撤销）/ 'step' 单步演示（每步 1 条撤销）。
   * from: 从第几步开始演示（'all' 模式忽略）。animate: 是否要停一下。
   * 返回 Promise<{ok, canceled?, aborted?:{stepNo, reason}, moved}>；失败时不改动画布。
   */
  function replay(flow, opts) {
    const o = opts || {};
    const cls = App.getCls();
    if (mode === 'recording') return Promise.resolve({ ok: false, code: 'recording', reason: '正在录制，先停止录制再回放。' });
    // 内置规则没有起点快照，也不是「同样规模才能放」的流程：直接在现在的座位上按规则调一次
    if (flow && flow.builtin) {
      const res = App.rules.apply(U.clone(cls), flow.ruleId);
      if (!res || !res.moved) return Promise.resolve({ ok: false, code: 'empty', reason: '这条规则在现在的座位上没有可挪动的人。' });
      App.versions.autoBackup('调位前');
      App.store.mutate('默认规则 · ' + flow.name, function (c) { App.rules.apply(c, flow.ruleId); });
      return Promise.resolve({ ok: true, moved: res.moved, via: 'rule' });
    }
    // 没有起点快照的流程（比如「复制内置规则」得到的纯规则流程）：不做规模校验，
    // 直接在现在的座位上按规则跑；有快照的流程照旧先 precheck、再退回起点。
    const hasStart = !!(flow.start && flow.start.grid && flow.start.rows);
    if (hasStart) {
      const chk = precheck(flow, cls);
      if (!chk.ok) return Promise.resolve({ ok: false, code: chk.code, reason: chk.reason });
    }
    const total = flow.steps.length;
    if (!total) return Promise.resolve({ ok: false, code: 'empty', reason: '这份流程里还没有步骤。' });
    const from = Math.max(1, Math.min(total, o.from || 1));

    // 干跑：先在副本上把整套走一遍，任何一步对不上就整体拒绝（动画布都不动）
    // keepCurrent=true 或没有起点快照时直接在“现在的座位”上试，所以中途对不上会当场中止并说清第几步
    const shadow = (o.keepCurrent || !hasStart)
      ? clone(cls)
      : App.versions.buildFromSnapshot(clone(flow.start), { id: cls.id, name: cls.name });
    for (let i = 1; i <= total; i++) {
      const r = applyStepChecked(shadow, flow.steps[i - 1], i);
      if (!r.ok) return Promise.resolve({ ok: false, code: 'step', aborted: { stepNo: i, reason: r.reason } });
    }

    App.versions.autoBackup('回放流程前');
    const animate = o.animate !== false && o.mode === 'step';

    if (o.mode !== 'step') {
      App.store.replaceClassroom(shadow, '回放流程 · ' + (flow.name || '未命名'));
      return Promise.resolve({ ok: true, moved: total, via: 'all' });
    }

    setMode('replaying');
    rep = { cancel: false };
    return (function loop() {
      let p = Promise.resolve();
      let stopped = null;
      for (let i = 1; i <= total; i++) {
        (function (i) {
          p = p.then(function () {
            if (stopped) return;
            if (rep && rep.cancel) { stopped = { ok: false, code: 'canceled', canceled: true, moved: i - 1 }; return; }
            const step = flow.steps[i - 1];
            // 先在副本上验这一步，失败就中止、不写入画布（不要留一条失败的空撤销）
            const probe = clone(App.getCls());
            if (i === 1 && !o.keepCurrent && hasStart) App.versions.applyInto(probe, clone(flow.start));
            const check = applyStepChecked(probe, step, i);
            if (!check.ok) {
              stopped = { ok: false, code: 'step', aborted: { stepNo: i, reason: check.reason }, moved: i - 1 };
              return;
            }
            App.store.mutate('回放第 ' + i + ' 步 · ' + (flow.name || '流程'), function (c) {
              if (i === 1 && !o.keepCurrent && hasStart) App.versions.applyInto(c, clone(flow.start));
              applyStepChecked(c, step, i);
            });
            flashStep(step);
            replayProgress(i, total);
            if (animate && i < total) return sleep(STEP_ANIM_MS);
            return null;
          });
        })(i);
      }
      return p.then(function () {
        setMode('idle');
        const wasCanceled = !!(rep && rep.cancel);
        rep = null;
        if (stopped) return stopped;
        return { ok: true, moved: total, via: 'step', canceled: wasCanceled };
      });
    })();
  }

  /** 回到录制起点（不是“回到当前画布”）；先自动备份 */
  function resetToStart(flow) {
    if (!flow || !flow.start) return false;
    App.versions.autoBackup('回到流程起点前');
    const cls = App.versions.buildFromSnapshot(clone(flow.start), { id: App.getCls().id, name: App.getCls().name });
    App.store.replaceClassroom(cls, '流程「' + (flow.name || '未命名') + '」回到起点');
    return true;
  }

  /** 步骤文案：名字取自流程自带的名单，所以列表里显示的是“录制当时”的人 */
  /** 一步挪 / 整排顺延这类整片动作的说明文字 */
  function describeOp(op) {
    if (!op) return '（动作缺参数）';
    if (op.t === 'shift') return '一步挪 · ' + App.shift.describe(op.params || {});
    if (op.t === 'grid') {
      const a = op.args || [];
      if (op.name === 'insertShiftRows' || op.name === 'swapRows') {
        return (op.name === 'swapRows' ? '整排互换' : '整排顺延') + '：第 ' + (a[0] + 1) + ' 排 → 第 ' + (a[1] + 1) + ' 排';
      }
      if (op.name === 'insertShiftCols' || op.name === 'swapCols') {
        return (op.name === 'swapCols' ? '整列互换' : '整列顺延') + '：第 ' + a[0] + ' 列 → 第 ' + a[1] + ' 列';
      }
      if (op.name === 'insertShiftRow') return '顺延：第 ' + (a[0] + 1) + ' 排 第 ' + a[1] + ' 列 → 第 ' + a[2] + ' 列';
      if (op.name === 'insertShiftCol') return '顺延：第 ' + a[0] + ' 列 第 ' + (a[1] + 1) + ' 排 → 第 ' + (a[2] + 1) + ' 排';
      return op.name;
    }
    return '（' + (op.t || '未知动作') + '）';
  }

  function describeStep(flow, step) {
    const roster = (flow && flow.start && flow.start.roster) || [];
    const name = function (sid) {
      const s = roster.filter(function (x) { return x.id === sid; })[0];
      return s ? s.name : '（已不在名单里的人）';
    };
    const pos = function (p) { return p ? ('第' + (p.r + 1) + '排·第' + p.ord + '列') : '名单'; };
    if (!step) return '';
    if (step.kind === 'op') return describeOp(step.op);
    if (step.kind === 'rule') {
      const p = App.rules.preset(step.ruleId);
      return '通用规则 · ' + (p ? p.name : step.ruleId);
    }
    if (step.kind === 'swap') return name(step.studentId) + ' ⇄ ' + name(step.other) + '（' + pos(step.a) + ' ↔ ' + pos(step.b) + '）';
    if (step.kind === 'move') return name(step.studentId) + '：' + pos(step.a) + ' → ' + pos(step.b);
    if (step.kind === 'unassign') return name(step.studentId) + '：从 ' + pos(step.a) + ' 回到名单';
    return '（' + step.kind + '）';
  }

  /* ------------------------------ 导出 / 导入 ------------------------------ */
  function toFilePayload(flow) {
    return { v: 1, app: FLOW_APP, savedAt: Date.now(), flow: clone(flow) };
  }

  function exportFlow(flow) {
    if (!flow) return Promise.resolve({ saved: false, canceled: true });
    const name = U.safeFileName('换位流程-' + flow.name, '换位流程') + '.json';
    return App.util.saveFile(JSON.stringify(toFilePayload(flow), null, 2), name, 'application/json');
  }

  function exportAll() {
    const data = { v: 1, app: FLOW_APP, savedAt: Date.now(), flows: list().map(clone) };
    const name = U.safeFileName('换位流程-全部-' + U.isoDay(), '换位流程') + '.json';
    return App.util.saveFile(JSON.stringify(data, null, 2), name, 'application/json');
  }

  function normalizeFlow(raw, seenIds) {
    if (!raw || typeof raw !== 'object') return null;
    if (!raw.steps || !raw.steps.length) return null;
    const snap = raw.start;
    const hasStart = !!(snap && snap.grid && snap.rows);
    let id = String(raw.id || U.uid('flow'));
    if (seenIds && seenIds[id]) id = U.uid('flow');
    const steps = raw.steps.filter(function (s) {
      if (!s) return false;
      if (s.kind === 'rule') return isKnownRuleId(s.ruleId);
      if (s.kind === 'op') return !!(isShiftOp(s.op) || (s.op && s.op.t === 'grid'));
      return s.studentId && (s.kind === 'move' || s.kind === 'swap' || s.kind === 'unassign');
    }).map(function (s, i) { return assignNo(s, i + 1); });
    if (!steps.length) return null;
    // 没有录制起点的流程只能是通用规则包：预设规则步骤或带参数的一步挪步骤。
    // 学生换位/整排整列网格步骤依赖录制时的座位，仍必须带 start。
    if (!hasStart && !steps.every(isGenericStep)) return null;
    return {
      v: 1,
      id: id,
      name: String(raw.name || '导入的流程').slice(0, 30),
      note: String(raw.note || '').slice(0, 60),
      createdAt: raw.createdAt || Date.now(),
      updatedAt: Date.now(),
      kind: hasStart ? 'recorded' : 'rule',
      strictness: raw.strictness === 'strict' ? 'strict' : 'loose',
      spec: hasStart ? (raw.spec || { rows: snap.rows, seatCols: snap.seatCols, aisleAfter: snap.aisleAfter || [], studentCount: (snap.roster || []).length, rosterSig: '' }) : null,
      start: hasStart ? snap : null,
      steps: steps
    };
  }

  /** 读一个 .json（单份流程或全部流程），返回 {added, skipped} */
  function importFromText(text) {
    let data = null;
    try { data = JSON.parse(text); } catch (e) { return { added: [], skipped: 0, error: '不是有效的 JSON 文件。' }; }
    const incoming = data && data.app === FLOW_APP
      ? (Array.isArray(data.flows) ? data.flows : (data.flow ? [data.flow] : []))
      : [];
    if (!incoming.length) return { added: [], skipped: 0, error: '这个文件里没有换位流程（应该是由本产品导出的流程 json）。' };
    const existing = list().slice();
    const ids = {};
    existing.forEach(function (f) { ids[f.id] = true; });
    const added = [];
    let skipped = 0;
    incoming.forEach(function (raw) {
      const f = normalizeFlow(raw, ids);
      if (!f) { skipped++; return; }
      ids[f.id] = true;
      f.name = uniqueName(f.name, existing.concat(added));
      added.push(f);
    });
    if (!added.length) return { added: [], skipped: skipped, error: '没有能导入的流程。' };
    let arr = existing.concat(added);
    if (arr.length > MAX_FLOWS) arr = arr.slice(0, MAX_FLOWS);
    App.store.setFlows(arr);
    return { added: added, skipped: skipped };
  }

  function uniqueName(name, arr) {
    const taken = arr.map(function (f) { return f.name; });
    if (taken.indexOf(name) < 0) return name;
    for (let n = 2; n < 100; n++) {
      const cand = (name + ' (' + n + ')').slice(0, 30);
      if (taken.indexOf(cand) < 0) return cand;
    }
    return name;
  }

  /* ------------------------------ 接线 ------------------------------ */
  App.store.on('frame', function (frame) {
    try { onFrame(frame); } catch (e) { U.reportError('录制引擎出错', e); }
  });

  App.flows = {
    MAX_FLOWS: MAX_FLOWS,
    STEP_ANIM_MS: STEP_ANIM_MS,
    list: list,
    get: get,
    saveFlow: saveFlow,
    remove: remove,
    rename: rename,
    duplicate: duplicate,
    sigOf: sigOf,
    specOf: specOf,
    mode: modeName,
    modeLabel: modeLabel,
    isRecording: isRecording,
    isReplaying: isReplaying,
    startRecording: startRecording,
    stopRecording: stopRecording,
    cancelRecording: cancelRecording,
    pauseRecording: pauseRecording,
    recState: recState,
    undoStep: undoStep,
    redoStep: redoStep,
    removeStep: removeStep,
    clearRecording: clearRecording,
    diffToSteps: diffToSteps,
    precheck: precheck,
    replay: replay,
    abortReplay: abortReplay,
    resetToStart: resetToStart,
    describeStep: describeStep,
    applyStepChecked: applyStepChecked,
    exportFlow: exportFlow,
    builtins: builtins,
    isBuiltin: isBuiltin,
    exportAll: exportAll,
    importFromText: importFromText,
    normalizeFlow: normalizeFlow
  };
})(window);
