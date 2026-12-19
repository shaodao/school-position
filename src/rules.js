/* rules.js —— 换位规则引擎。纯逻辑，不改 DOM。
   两条真实规则（来自班主任 11.10 版说明）：
   ① 前后调换：每一列的学生整体向黑板方向移动 floor(n/2) 排
      7 人：1234567 → 5671234；6 人：123456 → 456123；5 人：12345 → 45123
   ② 左右轮换：两列为一组，整组向“更大的列号”挪 2 列（第1列→第3列…第7列→第1列）
      某组里只要有固定/锁定的座位，该组整体留在原地，其余可动组按组序循环。
   固定位 = 座位级 fixed（默认倒数第二排的第 2 列与最后一列）+ 学生级 locked。
   空座位（没有人、也不是固定位）不参与任何轮换：它原地不动，别人绕开它走。
   这样即使某列后排没有桌子（比如中间两组多出来的学生），也不会凭空把空位搬到中间。 */
(function (global) {
  'use strict';
  const App = global.App;
  const G = App.grid;

  const PRESETS = [
    {
      id: 'full',
      name: '前后 + 左右',
      short: '前后+左右',
      desc: '每周调位：先每列向黑板方向移半列，再把两列一组整体右移一组（第 7 列回到第 1 列）。',
      ops: ['rows', 'groups']
    },
    {
      id: 'rows',
      name: '只做前后调换',
      short: '前后',
      desc: '每列学生向黑板方向移动 floor(人数/2) 排，固定位不动。',
      ops: ['rows']
    },
    {
      id: 'groups',
      name: '只做左右轮换',
      short: '左右',
      desc: '两列一组，整组向更大的列号挪 2 列，第 7、8 列回到第 1、2 列。',
      ops: ['groups']
    },
    {
      id: 'snake',
      name: '蛇形走位',
      short: '蛇形',
      desc: '按蛇形顺序把所有座位串起来，整体后移 3 个座位（换同桌、换排）。',
      ops: ['snake']
    }
  ];

  function isPresetId(id) {
    for (let i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return true;
    return false;
  }

  function preset(id) {
    for (let i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return PRESETS[0];
  }

  function isBlockedCell(cls, r, c) { return G.isBlocked(cls, r, c); }

  /* ---------------- 前后调换 ---------------- */
  function opRows(cls) {
    const cols = G.seatCols(cls);
    let moved = 0;
    cols.forEach(function (c) {
      const cells = [];
      for (let r = 0; r < cls.rows; r++) {
        const cc = G.cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') continue;
        if (isBlockedCell(cls, r, c)) continue;   // 固定位不参与
        if (!cc.studentId) continue;              // 空座位原地不动，免得“空”被搬到中间
        cells.push(cc);
      }
      const m = cells.length;
      if (m < 2) return;
      const k = Math.floor(m / 2);
      const ids = cells.map(function (x) { return x.studentId; });
      cells.forEach(function (cc, i) {
        const src = ids[(i - k + m) % m];
        if (cc.studentId !== src) moved += 1;
        cc.studentId = src;
      });
    });
    return moved;
  }

  /* ---------------- 左右轮换（整组） ---------------- */
  function opGroups(cls, step) {
    const st = step == null ? 1 : step;
    const groupDefs = G.groups(cls);       // [[列号...], ...]
    let moved = 0;

    for (let r = 0; r < cls.rows; r++) {
      // 整排冻结：这一排只要有固定位（📌）或锁定的人，整排的左右轮换都不做
      // （老师的说法是「要移动的同学和固定位置冲突就不移动、保留其位置」，
      //  按组为单位的轮换一旦撞车就会把同桌拆开，所以整排留位最稳）
      let rowFrozen = false;
      const seatCols = G.seatCols(cls);
      for (let i = 0; i < seatCols.length; i++) {
        const c = seatCols[i];
        const cc = G.cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') continue;      // 过道 / 没有桌子的格子不算
        if (isBlockedCell(cls, r, c)) { rowFrozen = true; break; }
      }
      if (rowFrozen) continue;

      // 本行可动的组：整组坐满、组内没有固定/锁定，且至少有一个座位
      const movable = [];
      groupDefs.forEach(function (gcols, gi) {
        const cells = [];
        let blocked = false;
        let filled = true;
        gcols.forEach(function (c) {
          const cc = G.cellAt(cls, r, c);
          if (!cc || cc.type !== 'seat') return;
          cells.push(cc);
          if (isBlockedCell(cls, r, c)) blocked = true;
          if (!cc.studentId) filled = false;
        });
        if (!cells.length || blocked || !filled) return;
        movable.push({ gi: gi, cells: cells });
      });
      if (movable.length < 2) continue;

      const verdicts = movable.map(function (g) {
        return g.cells.map(function (cc) { return cc.studentId; });
      });
      const n = movable.length;
      movable.forEach(function (g, i) {
        const srcIds = verdicts[(i - st + n * 4) % n];
        g.cells.forEach(function (cc, j) {
          const next = srcIds[j] == null ? null : srcIds[j];
          if (cc.studentId !== next) moved += 1;
          cc.studentId = next;
        });
      });
    }
    return moved;
  }

  /* ---------------- 蛇形 ---------------- */
  function opSnake(cls, step) {
    const st = step == null ? 3 : step;
    const order = [];
    for (let r = 0; r < cls.rows; r++) {
      const cols = G.seatCols(cls);
      const seq = r % 2 === 0 ? cols : cols.slice().reverse();
      seq.forEach(function (c) {
        const cc = G.cellAt(cls, r, c);
        if (!cc || cc.type !== 'seat') return;
        if (isBlockedCell(cls, r, c)) return;
        if (!cc.studentId) return;         // 空座位不参与串联
        order.push(cc);
      });
    }
    const m = order.length;
    if (m < 2) return 0;
    const ids = order.map(function (cc) { return cc.studentId; });
    let moved = 0;
    order.forEach(function (cc, i) {
      const src = ids[(i - st + m * 4) % m];
      if (cc.studentId !== src) moved += 1;
      cc.studentId = src;
    });
    return moved;
  }

  /**
   * 执行规则：直接改写 cls.grid（由 store 负责历史/持久化）。
   * @returns {{ruleId:string, label:string, moved:number}}
   */
  function apply(cls, ruleId) {
    const p = preset(ruleId);
    let moved = 0;
    p.ops.forEach(function (op) {
      if (op === 'rows') moved += opRows(cls);
      else if (op === 'groups') moved += opGroups(cls, 1);
      else if (op === 'snake') moved += opSnake(cls, 3);
    });
    G.normalize(cls);
    return { ruleId: p.id, label: p.name, moved: moved, short: p.short };
  }

  /** 给界面用的一句话说明（含固定位数量） */
  function describe(cls, ruleId) {
    const p = preset(ruleId);
    let fixed = 0;
    for (let r = 0; r < cls.grid.length; r++) {
      const row = cls.grid[r];
      for (let c = 0; c < row.length; c++) {
        const cc = row[c];
        if (cc && cc.type === 'seat' && cc.fixed) fixed += 1;
      }
    }
    return {
      id: p.id,
      name: p.name,
      desc: p.desc,
      fixedCount: fixed
    };
  }

  App.rules = {
    PRESETS: PRESETS,
    preset: preset,
    isPresetId: isPresetId,
    apply: apply,
    describe: describe,
    opRows: opRows,
    opGroups: opGroups,
    opSnake: opSnake
  };
})(window);
