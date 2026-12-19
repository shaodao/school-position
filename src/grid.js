/* grid.js —— 座位网格的“几何”与“数据一致性”逻辑。纯函数，不碰 DOM，方便单测。
   坐标约定：grid[r][c]，r=0 是最靠黑板的一排（第1排），c 从左到右按学生视角递增；
   “第N列”只数座位列，过道列不占列号；老师视角只在渲染时做 180° 映射。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;

  const DEFAULTS = {
    rows: 7,
    seatCols: 8,
    aisleAfter: [2, 4, 6],   // 每 2 座一条过道 → 4 组
    groupSize: 2              // 默认每 2 列一组（兼容改成每 1 列一组）
  };

  function cell(type, extra) {
    const c = { type: type, studentId: null };
    if (extra && extra.fixed) c.fixed = true;
    return c;
  }

  /** 由行数/座位列数/过道位置生成空白 grid */
  function buildGrid(rows, seatCols, aisleAfter) {
    const grid = [];
    const aisles = (aisleAfter || []).slice().sort(function (a, b) { return a - b; });
    for (let r = 0; r < rows; r++) {
      const row = [];
      let seatNo = 0;
      for (let s = 0; s < seatCols; s++) {
        seatNo += 1;
        row.push(cell('seat'));
        if (aisles.indexOf(seatNo) >= 0 && seatNo < seatCols) row.push(cell('aisle'));
      }
      grid.push(row);
    }
    return grid;
  }

  function defaultAisles(seatCols) { return defaultAislesCustom(seatCols, 2); }

  function defaultAislesCustom(seatCols, every) {
    const step = Math.max(1, every || 2);
    const out = [];
    for (let n = step; n < seatCols; n += step) out.push(n);
    return out;
  }

  /** 从过道位置反推「每组几列」：没有过道就是整班一组 */
  function inferGroupSize(aisleAfter, seatCols) {
    const n = Math.max(1, seatCols || 1);
    const aisles = (aisleAfter || []).slice().sort(function (a, b) { return a - b; });
    if (!aisles.length) return n;
    return Math.max(1, Math.min(n, aisles[0]));
  }

  function makeClassroom(opts) {
    const o = opts || {};
    const rows = Math.max(1, o.rows || DEFAULTS.rows);
    const seatCols = Math.max(1, o.seatCols || DEFAULTS.seatCols);
    const hasAisles = o.aisleAfter != null;
    let groupSize = parseInt(o.groupSize, 10);
    if (!(groupSize >= 1)) {
      groupSize = hasAisles ? inferGroupSize(o.aisleAfter, seatCols) : DEFAULTS.groupSize;
    }
    groupSize = Math.max(1, Math.min(seatCols, groupSize));
    const aisleAfter = hasAisles ? o.aisleAfter.slice() : defaultAislesCustom(seatCols, groupSize);
    const grid = buildGrid(rows, seatCols, aisleAfter);
    const cls = {
      id: o.id || U.uid('cls'),
      name: o.name || '我的班级',
      rows: rows,
      cols: grid[0].length,
      seatCols: seatCols,
      aisleAfter: aisleAfter.slice(),
      groupSize: groupSize,
      grid: grid,
      students: o.students ? o.students.slice() : [],
      updatedAt: o.updatedAt || Date.now()
    };
    applyDefaultFixed(cls, o.fixedSeats);
    return cls;
  }

  /** 默认固定位：倒数第二排的第 2 列与最后一列（用户样例：小睿、小禾） */
  function applyDefaultFixed(cls, seats) {
    const list = seats || defaultFixedSeats(cls);
    list.forEach(function (s) {
      const c = cellAt(cls, s.r, s.c);
      if (c && c.type === 'seat') c.fixed = true;
    });
  }

  function defaultFixedSeats(cls) {
    const r = Math.max(0, cls.rows - 2);
    const ords = seatOrdinals(cls);
    if (!ords.length) return [];
    const picked = [];
    if (ords.length >= 2) picked.push(ords[1]);
    picked.push(ords[ords.length - 1]);
    return picked.map(function (c) { return { r: r, c: c }; });
  }

  function cellAt(cls, r, c) {
    if (r < 0 || c < 0) return null;
    const row = cls.grid[r];
    if (!row) return null;
    return row[c] || null;
  }

  function seatOrdinals(cls) { return seatColsImpl(cls); }

  function aisleCols(cls) {
    const row = cls.grid[0] || [];
    const out = [];
    for (let c = 0; c < row.length; c++) if (row[c] && row[c].type === 'aisle') out.push(c);
    return out;
  }

  function ordinalOf(cls, c) {
    const cols = seatCols(cls);
    const i = cols.indexOf(c);
    return i < 0 ? 0 : i + 1;
  }

  function colOfOrdinal(cls, ord) {
    const cols = seatCols(cls);
    return cols[ord - 1] == null ? -1 : cols[ord - 1];
  }

  function groups(cls) {
    const cols = seatCols(cls);
    const size = Math.max(1, Math.min(cols.length, parseInt(cls.groupSize, 10) || inferGroupSize(cls.aisleAfter, cols.length)));
    const out = [];
    for (let i = 0; i < cols.length; i += size) out.push(cols.slice(i, i + size));
    return out;
  }

  function groupIndexOf(cls, c) {
    const gs = groups(cls);
    for (let i = 0; i < gs.length; i++) if (gs[i].indexOf(c) >= 0) return i;
    return -1;
  }

  function seatOrder(cls) {
    const out = [];
    const cols = seatCols(cls);
    for (let r = 0; r < cls.rows; r++) {
      for (let i = 0; i < cols.length; i++) out.push({ r: r, c: cols[i] });
    }
    return out;
  }

  /** 座位号（学生视角阅读顺序） */
  function seatNumbers(cls) {
    const map = {};
    let n = 0;
    seatOrder(cls).forEach(function (p) {
      const c = cellAt(cls, p.r, p.c);
      if (!c || c.type !== 'seat') return;
      n += 1;
      map[p.r + ',' + p.c] = n;
    });
    return map;
  }

  function studentById(cls, id) {
    if (!id) return null;
    for (let i = 0; i < cls.students.length; i++) if (cls.students[i].id === id) return cls.students[i];
    return null;
  }

  function findSeat(cls, studentId) {
    if (!studentId) return null;
    for (let r = 0; r < cls.grid.length; r++) {
      const row = cls.grid[r];
      for (let c = 0; c < row.length; c++) {
        const cc = row[c];
        if (cc && cc.type === 'seat' && cc.studentId === studentId) return { r: r, c: c };
      }
    }
    return null;
  }

  function studentAt(cls, r, c) {
    const cc = cellAt(cls, r, c);
    if (!cc || cc.type !== 'seat') return null;
    return studentById(cls, cc.studentId);
  }

  function isBlocked(cls, r, c) {
    const cc = cellAt(cls, r, c);
    if (!cc || cc.type !== 'seat') return true;
    if (cc.fixed) return true;
    const s = studentById(cls, cc.studentId);
    if (s && s.locked) return true;
    return false;
  }

  /**
   * 这一排里有没有「不参与挪动」的人：固定位（📌）或锁定的学生。
   * 按排方向顺延时这种排要整体跳过（固定的人原地不动，剩下的人照常转圈）。
   */
  function rowHasFixed(cls, r) {
    const cols = seatCols(cls);
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const cc = cellAt(cls, r, c);
      if (!cc || cc.type !== 'seat') continue;          // 过道 / 没有桌子的格子不算
      if (cc.fixed) return true;
      const s = studentById(cls, cc.studentId);
      if (s && s.locked) return true;
    }
    return false;
  }

  /** 这一列里有没有固定位或锁定的人（左右顺延时用来判断「这一排能不能转」） */
  function colHasFixed(cls, c) {
    for (let r = 0; r < cls.rows; r++) {
      const cc = cellAt(cls, r, c);
      if (!cc || cc.type !== 'seat') continue;
      if (cc.fixed) return true;
      const s = studentById(cls, cc.studentId);
      if (s && s.locked) return true;
    }
    return false;
  }

  function clearSeatOf(cls, studentId) {
    const p = findSeat(cls, studentId);
    if (p) cellAt(cls, p.r, p.c).studentId = null;
    return p;
  }

  /** 把学生放到某座位；若目标有人则两人互换（源座位被腾出时对方去源座位） */
  function placeAt(cls, studentId, r, c) {
    const target = cellAt(cls, r, c);
    if (!target || target.type !== 'seat') return false;
    if (target.studentId === studentId) return true;
    const from = findSeat(cls, studentId);
    const occupant = target.studentId;
    if (from) cellAt(cls, from.r, from.c).studentId = null;
    target.studentId = studentId;
    if (occupant && from) cellAt(cls, from.r, from.c).studentId = occupant;
    // occupant 且 from 为空 → occupant 变成未安排（留在名单里）
    return true;
  }

  function swapCells(cls, a, b) {
    const ca = cellAt(cls, a.r, a.c);
    const cb = cellAt(cls, b.r, b.c);
    if (!ca || !cb || ca.type !== 'seat' || cb.type !== 'seat') return false;
    const tmp = ca.studentId;
    ca.studentId = cb.studentId;
    cb.studentId = tmp;
    return true;
  }

  /**
   * 「顺延」用的下标置换表：整条线（这一排/这一列）按拖动距离和方向整体转一圈。
   * 用于整排/整列/整块一起拖：整段按拖动距离错位，空位不参与。
   *
   * 返回 { 目标下标: 来源下标 }。
   */
  function cycleIndices(n, ia, ib) {
    const map = {};
    if (n < 2 || ia === ib || ia < 0 || ib < 0 || ia >= n || ib >= n) return map;
    let d = (ib - ia) % n;
    if (d < 0) d += n;
    for (let k = 0; k < n; k++) map[k] = (k - d + n) % n;   // 目标 k 拿来源 (k-d)
    return map;
  }

  /** 按置换表重排一串位置上的学生，返回真正挪动的人数 */
  function applyCycle(cells, map) {
    const old = cells.map(function (cc) { return cc.studentId || null; });
    const next = old.slice();
    Object.keys(map).forEach(function (to) { next[Number(to)] = old[map[to]]; });
    let moved = 0;
    for (let i = 0; i < cells.length; i++) {
      if (next[i] !== old[i]) moved++;
      cells[i].studentId = next[i];
    }
    return moved;
  }

  /** 同一排内顺延：fromC 的人拖到 toC，整条有人的座位线按拖动距离整体转一圈；空位原地不动 */
  function insertShiftRow(cls, r, fromC, toC) {
    if (rowHasFixed(cls, r)) return 0;
    const cols = seatCols(cls).filter(function (c) {
      const cc = cellAt(cls, r, c);
      return cc && cc.type === 'seat' && cc.studentId;   // 空位不参与轮转
    });
    const dir = toC > fromC ? 1 : -1;
    const ia = cols.indexOf(fromC);
    const ib = pickShiftIndex(cols, toC, dir);
    if (ia < 0 || ib < 0 || ia === ib) return 0;
    const cells = cols.map(function (c) { return cellAt(cls, r, c); });
    return applyCycle(cells, cycleIndices(cols.length, ia, ib));
  }

  /**
   * 拖到哪一排（列）就在可动列表里找对应位置。
   * 目标那排含固定位时它不在列表里 —— 取沿拖动方向上最近的一个可动排，
   * 也就是「跳过固定排、落到它前面」：A 想换到固定的 D，结果 A 落到 C（B C A D）。
   */
  function pickShiftIndex(list, target, dir) {
    const direct = list.indexOf(target);
    if (direct >= 0) return direct;
    if (dir > 0) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i] < target) return i;
      return -1;
    }
    for (let i = 0; i < list.length; i++) if (list[i] > target) return i;
    return -1;
  }

  /** 同一列内顺延（上下拖）：整条有人的座位线按拖动距离整体转一圈；含固定位/锁定人的列整列不动，空位原地不动 */
  function insertShiftCol(cls, c, fromR, toR) {
    if (colHasFixed(cls, c)) return 0;
    const rows = [];
    for (let r = 0; r < cls.rows; r++) {
      const cc = cellAt(cls, r, c);
      if (!cc || cc.type !== 'seat') continue;
      if (!cc.studentId) continue;                // 空位不参与轮转
      rows.push(r);
    }
    if (rows.length < 2) return 0;
    const dir = toR > fromR ? 1 : -1;
    const ia = rows.indexOf(fromR);
    const ib = pickShiftIndex(rows, toR, dir);
    if (ia < 0 || ib < 0 || ia === ib) return 0;
    const cells = rows.map(function (r) { return cellAt(cls, r, c); });
    return applyCycle(cells, cycleIndices(rows.length, ia, ib));
  }

  /** 整排顺延：第 r1 排转到第 r2 排（逐列做；含固定位/锁定人的排原地不动，空位原地不动） */
  function insertShiftRows(cls, r1, r2) {
    if (r1 === r2) return 0;
    const dir = r2 > r1 ? 1 : -1;
    let moved = 0;
    seatCols(cls).forEach(function (c) {
      const rows = [];
      for (let r = 0; r < cls.rows; r++) {
        const cc = cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') continue;
        if (rowHasFixed(cls, r)) continue;
        if (!cc.studentId) continue;              // 空位不参与轮转
        rows.push(r);
      }
      if (rows.length < 2) return;
      const ia = rows.indexOf(r1);
      const ib = pickShiftIndex(rows, r2, dir);
      if (ia < 0 || ib < 0 || ia === ib) return;
      const cells = rows.map(function (r) { return cellAt(cls, r, c); });
      moved += applyCycle(cells, cycleIndices(rows.length, ia, ib));
    });
    return moved;
  }

  /** 整列顺延：第 c1 列插到第 c2 列（逐排做，过道里的列不参与；空位原地不动） */
  function insertShiftCols(cls, c1, c2) {
    if (c1 === c2) return 0;
    let moved = 0;
    for (let r = 0; r < cls.rows; r++) {
      const cols = seatCols(cls).filter(function (c) {
        const cc = cellAt(cls, r, c);
        return cc && cc.type === 'seat' && cc.studentId;   // 空位不参与轮转
      });
      const dir = c2 > c1 ? 1 : -1;
      const ia = cols.indexOf(c1);
      const ib = pickShiftIndex(cols, c2, dir);
      if (ia < 0 || ib < 0 || ia === ib) continue;
      const cells = cols.map(function (c) { return cellAt(cls, r, c); });
      moved += applyCycle(cells, cycleIndices(cols.length, ia, ib));
    }
    return moved;
  }

  /** 两排整排互换（Shift 模式）：只有两边都摆着桌子的列才换 */
  function swapRows(cls, r1, r2) {
    if (r1 === r2) return 0;
    let moved = 0;
    seatCols(cls).forEach(function (c) {
      const a = cellAt(cls, r1, c);
      const b = cellAt(cls, r2, c);
      if (!a || !b || a.type !== 'seat' || b.type !== 'seat') return;
      if (a.studentId !== b.studentId) moved++;
      const t = a.studentId;
      a.studentId = b.studentId;
      b.studentId = t;
    });
    return moved;
  }

  /** 两列整列互换（Shift 模式） */
  function swapCols(cls, c1, c2) {
    if (c1 === c2) return 0;
    let moved = 0;
    for (let r = 0; r < cls.rows; r++) {
      const a = cellAt(cls, r, c1);
      const b = cellAt(cls, r, c2);
      if (!a || !b || a.type !== 'seat' || b.type !== 'seat') continue;
      if (a.studentId !== b.studentId) moved++;
      const t = a.studentId;
      a.studentId = b.studentId;
      b.studentId = t;
    }
    return moved;
  }

  /**
   * 一块座位（拉框选出来的矩形）一起动：
   * - 拖动时按主方向在窗口内整圈旋转（和单格顺延同一条规则，只是窗口横跨整块）
   * - 按住 Shift 时两块整体对调
   * 这里的 points 都是 {r, c}（c 是网格列下标），过道/无桌格一律不算。
   */
  function pointsOf(cells) {
    return cells.map(function (cc) { return { r: cc.r, c: cc.c }; });
  }

  /** 取一组点对应的格子；有任何一个不是座位就返回 null（调用方据此拒绝） */
  function seatCells(cls, points) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const cc = cellAt(cls, points[i].r, points[i].c);
      if (!cc || cc.type !== 'seat') return null;
      out.push(cc);
    }
    return out;
  }

  /** 某排/某列在窗口里实际有桌子的格子（按序号顺序） */
  function lineCells(cls, r, o1, o2) {
    return seatCols(cls)
      .filter(function (c) {
        const ord = ordinalOf(cls, c);
        if (ord < o1 || ord > o2) return false;
        const cc = cellAt(cls, r, c);
        return cc && cc.type === 'seat';
      })
      .map(function (c) { return cellAt(cls, r, c); });
  }

  function columnCells(cls, c, r1, r2) {
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const cc = cellAt(cls, r, c);
      if (cc && cc.type === 'seat') out.push(cc);
    }
    return out;
  }

  /** 把一串格子按 d 整体转一圈（d 就是拖动距离，单位是这个方向上的格子数） */
  function rotateBy(cells, d) {
    const n = cells.length;
    if (n < 2 || !d) return 0;
    let dd = d % n;
    if (dd < 0) dd += n;
    if (!dd) return 0;
    const map = {};
    for (let k = 0; k < n; k++) map[k] = (k - dd + n) % n;
    return applyCycle(cells, map);
  }

  /** 这块座位的主方向与跨度 */
  function blockSpan(cls, points) {
    let r1 = Infinity, r2 = -Infinity, o1 = Infinity, o2 = -Infinity;
    points.forEach(function (p) {
      r1 = Math.min(r1, p.r); r2 = Math.max(r2, p.r);
      const ord = ordinalOf(cls, p.c);
      o1 = Math.min(o1, ord); o2 = Math.max(o2, ord);
    });
    return { r1: r1, r2: r2, o1: o1, o2: o2, rows: r2 - r1 + 1, cols: o2 - o1 + 1 };
  }

  /** 整块顺延时会被转到的所有格子（用来校验固定位） */
  function blockWindow(cls, points, dr, dc) {
    const span = blockSpan(cls, points);
    const out = [];
    if (Math.abs(dc) >= Math.abs(dr)) {
      const w1 = Math.min(span.o1, span.o1 + dc);
      const w2 = Math.max(span.o2, span.o2 + dc);
      for (let r = span.r1; r <= span.r2; r++) {
        lineCells(cls, r, w1, w2).forEach(function (cc) { out.push(cc); });
      }
    } else {
      const w1 = Math.max(0, Math.min(span.r1, span.r1 + dr));
      const w2 = Math.min(cls.rows - 1, Math.max(span.r2, span.r2 + dr));
      for (let o = span.o1; o <= span.o2; o++) {
        const c = colOfOrdinal(cls, o);
        if (c < 0) continue;
        columnCells(cls, c, w1, w2).forEach(function (cc) { out.push(cc); });
      }
    }
    return out;
  }

  /** 整块搬到目标位置后落在哪几个格子（用来高亮；超出边界返回 null） */
  function blockTarget(cls, points, dr, dc) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const r = points[i].r + dr;
      const ord = ordinalOf(cls, points[i].c) + dc;
      const c = colOfOrdinal(cls, ord);
      if (r < 0 || r >= cls.rows || c < 0) return null;
      const cc = cellAt(cls, r, c);
      if (!cc || cc.type !== 'seat') return null;
      out.push({ r: r, c: c });
    }
    return out;
  }

  /** 整块整体平移（默认拖拽）：每一条线在自己的窗口里转一圈 */
  function rotateBlockCells(cls, points, dr, dc) {
    if (!points || !points.length) return 0;
    if (!dr && !dc) return 0;
    const span = blockSpan(cls, points);
    let moved = 0;
    if (Math.abs(dc) >= Math.abs(dr)) {
      const w1 = Math.min(span.o1, span.o1 + dc);
      const w2 = Math.max(span.o2, span.o2 + dc);
      for (let r = span.r1; r <= span.r2; r++) {
        const cells = lineCells(cls, r, w1, w2).filter(function (cc) { return cc.studentId; });
        moved += rotateBy(cells, dc);
      }
    } else {
      const w1 = Math.max(0, Math.min(span.r1, span.r1 + dr));
      const w2 = Math.min(cls.rows - 1, Math.max(span.r2, span.r2 + dr));
      for (let o = span.o1; o <= span.o2; o++) {
        const c = colOfOrdinal(cls, o);
        if (c < 0) continue;
        const cells = columnCells(cls, c, w1, w2).filter(function (cc) { return cc.studentId; });
        moved += rotateBy(cells, dr);
      }
    }
    return moved;
  }

  /** 两块整体对调（Shift 拖整块）：两边格数必须一样、都落在座位上 */
  function swapBlockCells(cls, pointsA, pointsB) {
    if (!pointsA || !pointsB || pointsA.length !== pointsB.length) return 0;
    const A = seatCells(cls, pointsA);
    const B = seatCells(cls, pointsB);
    if (!A || !B) return 0;
    let moved = 0;
    for (let i = 0; i < A.length; i++) {
      if (A[i] === B[i]) continue;
      const a = A[i].studentId || null;
      const b = B[i].studentId || null;
      if (a !== b) moved++;
      A[i].studentId = b;
      B[i].studentId = a;
    }
    return moved;
  }

  function seatedCount(cls) {
    let n = 0;
    for (let r = 0; r < cls.grid.length; r++) {
      const row = cls.grid[r];
      for (let c = 0; c < row.length; c++) {
        const cc = row[c];
        if (cc && cc.type === 'seat' && cc.studentId) n += 1;
      }
    }
    return n;
  }

  function seatCapacity(cls) {
    let n = 0;
    for (let r = 0; r < cls.grid.length; r++) {
      const row = cls.grid[r];
      for (let c = 0; c < row.length; c++) if (row[c] && row[c].type === 'seat') n += 1;
    }
    return n;
  }

  function unseatedStudents(cls) {
    return cls.students.filter(function (s) { return !findSeat(cls, s.id); });
  }

  function emptySeats(cls) {
    const out = [];
    seatOrder(cls).forEach(function (p) {
      const cc = cellAt(cls, p.r, p.c);
      if (cc && cc.type === 'seat' && !cc.studentId) out.push(p);
    });
    return out;
  }

  /** 修复引用：座位里指向不存在学生的指针清空；同一学生出现在多个座位只保留第一个 */
  function normalize(cls) {
    // 旧数据没有 groupSize 时，按过道反推（无过道 = 整班一组；每 2 座一条 = 2 列一组）
    const nSeat = seatColsImpl(cls).length || 1;
    let gs = parseInt(cls.groupSize, 10);
    if (!(gs >= 1)) gs = inferGroupSize(cls.aisleAfter, nSeat);
    cls.groupSize = Math.max(1, Math.min(nSeat, gs));

    const ids = {};
    cls.students.forEach(function (s) { ids[s.id] = true; });
    const seen = {};
    for (let r = 0; r < cls.grid.length; r++) {
      const row = cls.grid[r];
      for (let c = 0; c < row.length; c++) {
        const cc = row[c];
        if (!cc) continue;
        if (cc.type !== 'seat') { cc.studentId = null; cc.fixed = false; continue; }
        if (!cc.studentId || !ids[cc.studentId]) { cc.studentId = null; continue; }
        if (seen[cc.studentId]) { cc.studentId = null; continue; }
        seen[cc.studentId] = true;
      }
      // 行长度补齐
      while (row.length < cls.cols) row.push(cell('seat'));
    }
    return cls;
  }

  /** 重设网格尺寸/过道/分组；按“排 + 第N列”尽量保留学生原座位 */
  function rebuild(cls, next) {
    const rows = Math.max(1, next.rows || cls.rows);
    const nSeat = Math.max(1, next.seatCols || cls.seatCols || seatColsImpl(cls).length);
    let groupSize = parseInt(next.groupSize, 10);
    if (!(groupSize >= 1)) {
      groupSize = next.aisleAfter != null
        ? inferGroupSize(next.aisleAfter, nSeat)
        : (parseInt(cls.groupSize, 10) || DEFAULTS.groupSize);
    }
    groupSize = Math.max(1, Math.min(nSeat, groupSize));
    const aisleAfter = next.aisleAfter != null ? next.aisleAfter : defaultAislesCustom(nSeat, groupSize);

    const oldMap = {}; // "r,ord" -> studentId
    const oldFixed = {};
    const oldCols = seatColsImpl(cls);
    for (let r = 0; r < cls.rows; r++) {
      for (let i = 0; i < oldCols.length; i++) {
        const cc = cellAt(cls, r, oldCols[i]);
        if (!cc) continue;
        if (cc.studentId) oldMap[r + ',' + (i + 1)] = cc.studentId;
        if (cc.fixed) oldFixed[r + ',' + (i + 1)] = true;
      }
    }

    const grid = buildGrid(rows, nSeat, aisleAfter);
    cls.rows = rows;
    cls.cols = grid[0].length;
    cls.seatCols = nSeat;
    cls.aisleAfter = aisleAfter.slice();
    cls.groupSize = groupSize;
    cls.grid = grid;

    const newCols = seatColsImpl(cls);
    for (let r = 0; r < rows; r++) {
      for (let i = 0; i < newCols.length; i++) {
        const cc = cellAt(cls, r, newCols[i]);
        if (!cc) continue;
        const key = r + ',' + (i + 1);
        if (oldMap[key]) cc.studentId = oldMap[key];
        if (oldFixed[key]) cc.fixed = true;
      }
    }
    return normalize(cls);
  }

  function seatColsImpl(cls) {
    const row = cls.grid[0] || [];
    const out = [];
    for (let c = 0; c < row.length; c++) if (row[c] && row[c].type === 'seat') out.push(c);
    return out;
  }

  /** 对外统一入口：座位列（去掉过道列后的列号列表） */
  function seatCols(cls) { return seatColsImpl(cls); }

  function seatLabel(cls, r, c) {
    const ord = ordinalOf(cls, c);
    if (!ord) return '';
    return '第' + (r + 1) + '排 · 第' + ord + '列';
  }

  App.grid = {
    DEFAULTS: DEFAULTS,
    buildGrid: buildGrid,
    defaultAisles: defaultAisles,
    defaultAislesCustom: defaultAislesCustom,
    inferGroupSize: inferGroupSize,
    makeClassroom: makeClassroom,
    applyDefaultFixed: applyDefaultFixed,
    defaultFixedSeats: defaultFixedSeats,
    cellAt: cellAt,
    seatCols: seatColsImpl,
    seatOrdinals: seatColsImpl,
    aisleCols: aisleCols,
    ordinalOf: ordinalOf,
    colOfOrdinal: colOfOrdinal,
    groups: groups,
    groupIndexOf: groupIndexOf,
    seatOrder: seatOrder,
    seatNumbers: seatNumbers,
    studentById: studentById,
    studentAt: studentAt,
    findSeat: findSeat,
    isBlocked: isBlocked,
    rowHasFixed: rowHasFixed,
    colHasFixed: colHasFixed,
    clearSeatOf: clearSeatOf,
    placeAt: placeAt,
    swapCells: swapCells,
    cycleIndices: cycleIndices,
    insertShiftRow: insertShiftRow,
    insertShiftCol: insertShiftCol,
    insertShiftRows: insertShiftRows,
    insertShiftCols: insertShiftCols,
    swapRows: swapRows,
    swapCols: swapCols,
    rotateBlockCells: rotateBlockCells,
    swapBlockCells: swapBlockCells,
    blockSpan: blockSpan,
    blockWindow: blockWindow,
    blockTarget: blockTarget,
    pointsOf: pointsOf,
    seatedCount: seatedCount,
    seatCapacity: seatCapacity,
    unseatedStudents: unseatedStudents,
    emptySeats: emptySeats,
    normalize: normalize,
    rebuild: rebuild,
    seatLabel: seatLabel
  };
})(window);
