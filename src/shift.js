/* shift.js —— 「一步挪」批量平移：按列挪、按排挪、蛇形错开、首尾互换、上下两半互换。

   两条与人协作的约定（改算法时保持）：
   1) 一次挪动只要会碰到固定位（📌）或锁定的人，整次拒绝并提示，绝不跳过或静默挪走 ——
      和拖拽顺延、整排整列互换同一条规则（老师确认「要拒绝」）；
   2) 越界处理由老师在面板里选：wrap 循环补位 / stop 碰到边界就停。 */
(function (global) {
  'use strict';
  const App = global.App;
  const G = App.grid;
  const U = App.util;

  function seatColsOf(cls) { return G.seatCols(cls); }

  /** 这一排是否有固定位或锁定的人（有就不动） */
  function rowFrozen(cls, r) {
    const cols = seatColsOf(cls);
    for (let i = 0; i < cols.length; i++) {
      const cc = G.cellAt(cls, r, cols[i]);
      if (!cc || cc.type !== 'seat') continue;
      if (cc.fixed) return true;
      const stu = cc.studentId ? G.studentById(cls, cc.studentId) : null;
      if (stu && stu.locked) return true;
    }
    return false;
  }

  function frozenRows(cls) {
    const out = [];
    for (let r = 0; r < cls.rows; r++) if (rowFrozen(cls, r)) out.push(r);
    return out;
  }

  /** 一排里可用的座位（含空位；没有桌子的格子不算） */
  function rowCells(cls, r) {
    const cols = seatColsOf(cls);
    const out = [];
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const cc = G.cellAt(cls, r, c);
      if (cc && cc.type === 'seat') out.push({ r: r, c: c, ord: i + 1, cc: cc });
    }
    return out;
  }

  function rowSelection(cls, p) {
    const rowsAll = [];
    for (let r = 0; r < cls.rows; r++) rowsAll.push(r);
    let picked = rowsAll.slice();
    let note = '';
    if (p.rows === 'front' || p.rows === 'back') {
      let n = Math.max(1, Math.floor(p.n || 1));
      if (n > cls.rows) { note = '只排了 ' + cls.rows + ' 排，已按 ' + cls.rows + ' 排算。'; n = cls.rows; }
      picked = p.rows === 'front' ? rowsAll.slice(0, n) : rowsAll.slice(cls.rows - n);
    } else if (p.rows === 'list') {
      picked = (p.list || []).filter(function (r) { return r >= 0 && r < cls.rows; });
      if (picked.length === 0) return { ok: false, note: '没有选中要挪的排。' };
    }
    return { ok: true, rows: picked, note: note };
  }

  /* ------------------------------ 列方向 ------------------------------ */
  /**
   * 一排的人整体沿列方向挪 dist 格。
   * wrap：循环补位（挪出去的人从另一头回来）；
   * stop：只要有一个人会越界，这一排就整个不动（“碰边界停住”，不留空洞也不踩人）。
   */
  function shiftRow(cls, r, dist, overflow) {
    const cells = rowCells(cls, r);
    const n = cells.length;
    if (!n) return 0;
    const occ = cells.map(function (x) { return x.cc.studentId || null; });
    const next = occ.slice();
    let blocked = false;
    for (let i = 0; i < n; i++) {
      const to = overflow === 'wrap' ? ((i + dist) % n + n) % n : i + dist;
      if (to < 0 || to >= n) { blocked = true; break; }
      next[to] = occ[i];
    }
    if (blocked) return 0;                 // stop 模式：整排留位
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (next[i] !== occ[i]) moved++;
      cells[i].cc.studentId = next[i];
    }
    return moved;
  }

  function opCols(cls, p) {
    const sel = rowSelection(cls, p);
    if (!sel.ok) return { ok: false, note: sel.note };
    const blockedSide = blockColsSide(cls, sel.rows);
    if (blockedSide) return blockedSide;
    const dist = Math.round(p.dist || 0);
    if (!dist) return { ok: false, note: '距离填 0，没有可挪的。' };
    const frozen = frozenRows(cls);
    let moved = 0;
    let skipped = 0;
    sel.rows.forEach(function (r) {
      if (frozen.indexOf(r) >= 0) { skipped++; return; }
      moved += shiftRow(cls, r, dist, p.overflow === 'stop' ? 'stop' : 'wrap');
    });
    return withNote({ ok: moved > 0, moved: moved, skipped: skipped }, sel.note, frozen, skipped);
  }

  /** 奇偶蛇形：单数排往一个方向、双数排往另一个方向 */
  function opSnake(cls, p) {
    const sel = rowSelection(cls, p);
    if (!sel.ok) return { ok: false, note: sel.note };
    const blockedSide = blockColsSide(cls, sel.rows);
    if (blockedSide) return blockedSide;
    const dist = Math.round(p.dist || 0);
    if (!dist) return { ok: false, note: '距离填 0，没有可挪的。' };
    const frozen = frozenRows(cls);
    let moved = 0;
    let skipped = 0;
    sel.rows.forEach(function (r) {
      if (frozen.indexOf(r) >= 0) { skipped++; return; }
      const d = r % 2 === 0 ? dist : -dist;      // 第1、3、5…排向一个方向，第2、4、6…排反向
      moved += shiftRow(cls, r, d, p.overflow === 'stop' ? 'stop' : 'wrap');
    });
    return withNote({ ok: moved > 0, moved: moved, skipped: skipped }, sel.note, frozen, skipped);
  }

  /** 首尾两列互换：每排第 1 列 ↔ 最后一列 */
  function opEdges(cls, p) {
    const opts = p || {};
    const sel = rowSelection(cls, opts);
    if (!sel.ok) return { ok: false, note: sel.note };
    const blockedEdges = blockColsSide(cls, sel.rows);
    if (blockedEdges) return blockedEdges;
    const frozen = frozenRows(cls);
    let moved = 0;
    let skipped = 0;
    sel.rows.forEach(function (r) {
      if (frozen.indexOf(r) >= 0) { skipped++; return; }
      const cells = rowCells(cls, r);
      if (cells.length < 2) return;
      const first = cells[0];
      const last = cells[cells.length - 1];
      const a = first.cc.studentId;
      const b = last.cc.studentId;
      if (a || b) moved++;
      first.cc.studentId = b;
      last.cc.studentId = a;
    });
    return withNote({ ok: moved > 0, moved: moved, skipped: skipped }, sel.note, frozen, skipped);
  }

  /** 上下两半互换：上半排 ↔ 下半排；奇数排时中间那排不动 */
  function opHalves(cls) {
    const half = Math.floor(cls.rows / 2);

    const halfRows = [];
    for (let i = 0; i < half; i++) { halfRows.push(i); halfRows.push(cls.rows - 1 - i); }
    const blockedHalves = blockColsSide(cls, halfRows);
    const frozen = frozenRows(cls);
    if (blockedHalves) return blockedHalves;
    let moved = 0;
    let skipped = 0;
    for (let i = 0; i < half; i++) {
      const top = i;
      const bottom = cls.rows - 1 - i;
      const topFrozen = frozen.indexOf(top) >= 0;
      const bottomFrozen = frozen.indexOf(bottom) >= 0;
      if (topFrozen || bottomFrozen) {
        if (topFrozen && bottomFrozen) continue;      // 上下都冻着：这组不动
        skipped++;                                     // 一侧冻着：整组留位（不许拆人）
        continue;
      }
      const cols = seatColsOf(cls);
      for (let k = 0; k < cols.length; k++) {
        const c = cols[k];
        const ct = G.cellAt(cls, top, c);
        const cb = G.cellAt(cls, bottom, c);
        if (!ct || !cb || ct.type !== 'seat' || cb.type !== 'seat') continue;
        const a = ct.studentId;
        const b = cb.studentId;
        if (a || b) moved++;
        ct.studentId = b;
        cb.studentId = a;
      }
    }
    return withNote({ ok: moved > 0, moved: moved, skipped: skipped }, '', frozen, skipped);
  }

  /* ------------------------------ 排方向 ------------------------------ */
  /**
   * 每个人沿着自己那一列上下挪 dist 排（排内有人的顺序不变；有越界就整列不动）。
   * win（可选）{from, to}：只在这几排之内滚动 —— 「前 2 排往后挪 1 排」就是
   * 把第 1..3 排圈起来转一格，被挤到的第 3 排转回第 1 排。
   */
  function shiftRowsBy(cls, dist, overflow, win) {
    const cols = seatColsOf(cls);
    const from = win ? Math.max(0, win.from) : 0;
    const to = win ? Math.min(cls.rows - 1, win.to) : cls.rows - 1;
    let moved = 0;
    for (let k = 0; k < cols.length; k++) {
      const c = cols[k];
      const rowsAt = [];
      for (let r = from; r <= to; r++) {
        const cc = G.cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') continue;
        if (G.rowHasFixed(cls, r)) continue;      // 固定的人那一排原地不动，其余排照常转
        rowsAt.push(r);
      }
      if (rowsAt.length < 2) continue;
      const occ = rowsAt.map(function (r) { return G.cellAt(cls, r, c).studentId || null; });
      const n = rowsAt.length;
      const next = occ.slice();
      let blocked = false;
      for (let i = 0; i < n; i++) {
        const to = overflow === 'wrap' ? ((i + dist) % n + n) % n : i + dist;
        if (to < 0 || to >= n) { blocked = true; break; }
        next[to] = occ[i];
      }
      if (blocked) continue;
      for (let i = 0; i < n; i++) {
        const cc = G.cellAt(cls, rowsAt[i], c);
        if (next[i] !== occ[i]) moved++;
        cc.studentId = next[i];
      }
    }
    return moved;
  }

  /**
   * 空位不留档：只把有学生的座位往黑板方向排，学生之间的前后顺序不变，空位统一留到每列最后。
   * 没桌子的格子不算空位；含固定位/锁定人的排作为分隔，不让学生跨过固定位。
   */
  function compactRowsBy(cls, from, to) {
    const cols = seatColsOf(cls);
    let moved = 0;
    const compactSegment = function (rows, c) {
      if (rows.length < 2) return;
      const cells = rows.map(function (r) { return G.cellAt(cls, r, c); });
      const occ = cells.map(function (cc) { return cc.studentId || null; });
      const next = occ.filter(Boolean).concat(occ.filter(function (id) { return !id; }));
      for (let i = 0; i < cells.length; i++) {
        if (next[i] !== occ[i]) moved++;
        cells[i].studentId = next[i];
      }
    };
    for (let k = 0; k < cols.length; k++) {
      const c = cols[k];
      let segment = [];
      for (let r = from; r <= to; r++) {
        const cc = G.cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') continue;      // 没桌子的格子既不是座位，也不是空位
        if (G.rowHasFixed(cls, r)) { compactSegment(segment, c); segment = []; continue; }
        segment.push(r);
      }
      compactSegment(segment, c);
    }
    return moved;
  }

  function opRows(cls, p) {
    const dist = Math.round(p.dist || 0);
    const frozen = frozenRows(cls);
    const frozenIn = function (from, to) {
      return frozen.filter(function (r) { return r >= from && r <= to; });
    };
    const rejectFrozen = function (rows) {
      if (!rows.length) return null;
      return { ok: false, moved: 0, note: '第 ' + rows.map(function (r) { return r + 1; }).join('、') +
        ' 排有固定位或锁定的人，这次挪动会把他挪走，所以整次不动。先去座位菜单取消固定位/解锁，再挪。' };
    };
    if (p.where === 'scroll') {
      if (!dist) return { ok: false, note: '滚动距离填 0，没有可挪的。' };
      const blocked = rejectFrozen(frozen);
      if (blocked) return blocked;
      let moved = shiftRowsBy(cls, dist, 'wrap');
      if (p.compact) moved += compactRowsBy(cls, 0, cls.rows - 1);
      return withNote({ ok: moved > 0, moved: moved }, '', frozen, 0);
    }
    if (p.where === 'frontEnd' || p.where === 'backFront') {
      let n = Math.max(1, Math.floor(p.n || 1));
      if (n >= cls.rows) return { ok: false, note: '整班只有 ' + cls.rows + ' 排，没法这样挪。' };
      const blocked = rejectFrozen(frozen);
      if (blocked) return blocked;
      // 前 n 排转到末尾 = 整体往上滚动 n 排；后 n 排转到最前 = 整体往下滚动 n 排
      let moved = shiftRowsBy(cls, p.where === 'frontEnd' ? -n : n, 'wrap');
      if (p.compact) moved += compactRowsBy(cls, 0, cls.rows - 1);
      return withNote({ ok: moved > 0, moved: moved }, '', frozen, 0);
    }
    if (!dist) return { ok: false, note: '距离填 0，没有可挪的。' };
    const sel = rowSelection(cls, p);
    if (!sel.ok) return { ok: false, note: sel.note };
    // 「前 n 排往后挪 m 排」：把这 n 排和它们要挤进去的 m 排圈成一个窗口，在窗口里循环转一格
    const first = sel.rows[0];
    const last = sel.rows[sel.rows.length - 1];
    let from = dist > 0 ? first : Math.max(0, first + dist);
    let to = dist > 0 ? Math.min(cls.rows - 1, last + dist) : last;
    const out = (dist > 0 && last + dist > cls.rows - 1) || (dist < 0 && first + dist < 0);
    if (out && p.overflow === 'stop') {
      return { ok: false, note: '碰边界停住：' + describe(p) + ' 会超出这 ' + cls.rows + ' 排，所以这次不动。想让人从另一头补回来，把「越界怎么办」改成「循环补位」。' };
    }
    if (out) { from = 0; to = cls.rows - 1; }   // 循环补位：整班转一圈，被挤出去的人从另一头回来
    const hit = frozenIn(from, to);
    if (hit.length) return rejectFrozen(hit);
    // 窗口内部一定是「循环补位」：窗口里被挤到边的那几排只能从窗口另一头回来，
    // 越界与否已经在上面按整班边界判过了（out 且 stop 会直接拒绝）。
    let moved = shiftRowsBy(cls, dist, 'wrap', { from: from, to: to });
    if (p.compact) moved += compactRowsBy(cls, from, to);
    return withNote({ ok: moved > 0, moved: moved }, sel.note, [], 0);
  }

  function withNote(res, extraNote, frozen, skipped, skippedNote) {
    const notes = [];
    if (extraNote) notes.push(extraNote);
    if (skipped) notes.push(skippedNote || ('含固定位/锁定人的 ' + skipped + ' 排保持不动。'));
    if (!res.ok && !notes.length) notes.push('没有可挪的人（这一片可能都是空位）。');
    res.note = notes.join(' ');
    if (skipped) res.skipped = skipped;
    return res;
  }

  /** 左右方向（转的是每一排）：这一排有固定位就整次不做 —— 一排里跳过某一格会把同桌拆开 */
  function blockColsSide(cls, rows) {
    const frozen = rows.filter(function (r) { return G.rowHasFixed(cls, r); });
    if (!frozen.length) return null;
    return {
      ok: false,
      moved: 0,
      note: '第 ' + frozen.map(function (r) { return r + 1; }).join('、') +
        ' 排有固定位或锁定的人，这次挪动会把他转走，所以整次不动。先去座位菜单取消固定位/解锁，再挪。'
    };
  }

  /* ------------------------------ 入口 ------------------------------ */
   /**
    * opShift(cls, p) —— p 必须带 kind：
    *   {kind:'cols', rows:'all'|'front'|'back'|'list', n, list, dist, overflow:'wrap'|'stop'}
    *   {kind:'snake', ...同上}
    *   {kind:'edges', rows...}
    *   {kind:'halves'}
    *   {kind:'rows', where:'shift'|'scroll'|'frontEnd'|'backFront', dist, n, rows, overflow}
    * 返回 {ok, moved, skipped, note}；不改班级时 ok=false。
    */
  function opShift(cls, p) {
    const o = p || {};
    if (!cls) return { ok: false, moved: 0, note: '还没有班级。' };
    const before = snapshotOf(cls);
    let res;
    switch (o.kind) {
      case 'cols': res = opCols(cls, o); break;
      case 'snake': res = opSnake(cls, o); break;
      case 'edges': res = opEdges(cls, o); break;
      case 'halves': res = opHalves(cls); break;
      case 'rows': res = opRows(cls, o); break;
      default: res = { ok: false, note: '不认识的挪法：' + o.kind };
    }
    const after = snapshotOf(cls);
    const changed = countDiff(before, after);
    if (res.ok && changed === 0) { res.ok = false; res.note = res.note || '算了一下，挪完和现在一样。'; }
    if (res.ok) res.moved = changed;
    G.normalize(cls);
    return res;
  }

  function snapshotOf(cls) {
    const out = {};
    const cols = seatColsOf(cls);
    for (let r = 0; r < cls.rows; r++) {
      for (let i = 0; i < cols.length; i++) {
        const cc = G.cellAt(cls, r, cols[i]);
        out[r + '|' + (i + 1)] = (cc && cc.studentId) ? cc.studentId : null;
      }
    }
    return out;
  }

  function countDiff(before, after) {
    let n = 0;
    Object.keys(before).forEach(function (k) { if (before[k] !== after[k]) n++; });
    return n;
  }

  /** 给界面用的参数说明（面板上显示“这次会怎么挪”） */
  function describe(params) {
    const p = params || {};
    const dist = Math.round(p.dist || 0);
    const rowsText = p.rows === 'front' ? ('前 ' + (p.n || 1) + ' 排')
      : p.rows === 'back' ? ('后 ' + (p.n || 1) + ' 排')
        : p.rows === 'list' ? (('第 ' + (p.list || []).map(function (r) { return r + 1; }).join('、') + ' 排'))
          : '全部排';
    if (p.kind === 'cols') return rowsText + ' 整体向' + (dist > 0 ? '右' : '左') + '挪 ' + Math.abs(dist) + ' 列（' + (p.overflow === 'stop' ? '碰边界停住' : '循环补位') + '）';
    if (p.kind === 'snake') return rowsText + ' 奇偶错开：单数排向右、双数排向左各 ' + Math.abs(dist) + ' 列';
    if (p.kind === 'edges') return rowsText + ' 把最左列和最右列互换';
    if (p.kind === 'halves') return '上半排与下半排互换（奇数排时中间那排不动）';
    if (p.kind === 'rows') {
      const tail = p.compact ? '（空位统一留在每列最后）' : '';
      if (p.where === 'scroll') return '全部排整体向' + (dist > 0 ? '后' : '前') + '滚动 ' + Math.abs(dist) + ' 排' + tail;
      if (p.where === 'frontEnd') return '前 ' + (p.n || 1) + ' 排移到末尾' + tail;
      if (p.where === 'backFront') return '后 ' + (p.n || 1) + ' 排移到最前' + tail;
      if (p.rows === 'all') return '全部排整体向' + (dist > 0 ? '后' : '前') + '挪 ' + Math.abs(dist) + ' 排（' + (p.overflow === 'stop' ? '碰边界停住' : '循环补位') + '）' + tail;
      return rowsText + '向' + (dist > 0 ? '后' : '前') + '挪 ' + Math.abs(dist) + ' 排（' + (p.overflow === 'stop' ? '碰边界停住' : '循环补位') + '）' + tail;
    }
    return '（未选挪法）';
  }

  App.shift = {
    opShift: opShift,
    describe: describe,
    frozenRows: frozenRows,
    rowFrozen: rowFrozen
  };
})(window);
