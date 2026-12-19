/* excel.js —— Excel 读写。
   读：用 vendor 里的 SheetJS 解析（任意行列、有无标题行都能认）。
   写：用自带的 xlsxwrite（带底色/边框/合并，和老师现在用的表长得一样）。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  /* ============================ 识别关键字 ============================ */
  const KEYWORDS = {
    aisle: ['过道', '走道', '走廊', '中间过道', '通道'],
    blocked: ['讲台', '黑板', '门', '门口', '窗', '空调', '柜', '书柜', '卫生角', '饮水机', '柱子', '空']
  };

  function normText(v) {
    return String(v == null ? '' : v)
      .replace(/[\u3000\u00a0\u200b\ufeff]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isAisleWord(t) { return KEYWORDS.aisle.indexOf(t) >= 0; }
  function isBlockedWord(t) { return KEYWORDS.blocked.indexOf(t) >= 0; }

  function parseOrdinal(t) {
    const m = String(t).match(/^第\s*([0-9一二三四五六七八九十]{1,3})\s*[列纵]/);
    if (!m) return 0;
    const raw = m[1];
    if (/^[0-9]+$/.test(raw)) return parseInt(raw, 10);
    const cn = '零一二三四五六七八九十';
    if (raw === '十') return 10;
    if (raw.length === 2 && raw[1] === '十') return cn.indexOf(raw[0]) * 10;
    if (raw.length === 3 && raw[1] === '十') return cn.indexOf(raw[0]) * 10 + cn.indexOf(raw[2]);
    const n = cn.indexOf(raw);
    return n > 0 ? n : 0;
  }

  /* ============================ 解析工作簿 ============================ */
  function parseWorkbook(buf) {
    if (!global.XLSX) throw new Error('缺少 Excel 解析库（vendor/xlsx.full.min.js）');
    const wb = global.XLSX.read(buf, { type: 'array', cellDates: false });
    const names = wb.SheetNames || [];
    if (!names.length) throw new Error('工作簿里没有工作表');

    let best = null;
    for (let i = 0; i < names.length; i++) {
      const ws = wb.Sheets[names[i]];
      const rows = global.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true });
      const parsed = parseSheet(rows, names[i]);
      if (!parsed) continue;
      const score = parsed.students.length;
      if (!best || score > best.students.length) best = parsed;
    }
    if (!best) throw new Error('没认出任何姓名，请确认表格里有学生名字');
    return best;
  }

  function parseSheet(rawRows, sheetName) {
    // 1. 规整成二维字符串
    const rows = rawRows.map(function (r) {
      return (r || []).map(normText);
    });
    if (!rows.length) return null;

    // 2. 找“第N列”标签行
    let labelRowIdx = -1;
    let labelRowOrdinals = null;
    rows.forEach(function (row, ri) {
      const ords = [];
      let hits = 0;
      row.forEach(function (t, ci) {
        const ord = parseOrdinal(t);
        if (ord) { ords.push({ c: ci, ord: ord }); hits += 1; }
      });
      if (hits >= 2 && (!labelRowOrdinals || hits > labelRowOrdinals.length)) {
        labelRowIdx = ri;
        labelRowOrdinals = ords;
      }
    });

    // 3. 判断数据行在标签行的上方还是下方
    function nameishCount(row) {
      let n = 0;
      row.forEach(function (t) {
        if (!t) return;
        if (parseOrdinal(t)) return;
        if (isAisleWord(t) || isBlockedWord(t)) return;
        n += 1;
      });
      return n;
    }
    function titleish(row) {
      const filled = row.filter(function (t) { return !!t; });
      if (filled.length > 2) return false;
      const joined = filled.join(' ');
      if (!joined) return false;
      if (joined.length < 5) return false;
      return /座\s*位|座\s*次|教\s*室|年\s*级|班|课程表|名单/.test(joined) || filled.length === 1;
    }

    /* gridAbove：座位网格在标签行上方（学校的表就是这么画的，标签在网格下面）。
       语义：贴着标签行那一侧是第1排 —— 网格在上方时，最后一行是第1排。 */
    let dataRows = [];
    let gridAbove = true;
    let hasLabels = labelRowIdx >= 0;
    if (hasLabels) {
      const above = rows.slice(0, labelRowIdx).filter(function (r) { return nameishCount(r) >= 1 && !titleish(r); });
      const after = rows.slice(labelRowIdx + 1).filter(function (r) { return nameishCount(r) >= 1 && !titleish(r); });
      gridAbove = above.length >= after.length;
      dataRows = gridAbove ? rows.slice(0, labelRowIdx) : rows.slice(labelRowIdx + 1);
    } else {
      dataRows = rows.filter(function (r) { return nameishCount(r) >= 1 && !titleish(r); });
      gridAbove = false;
    }
    dataRows = dataRows.filter(function (r) { return nameishCount(r) >= 1 && !titleish(r); });
    if (!dataRows.length) return null;
    // 需要翻转排号：有标签且网格在标签上方 → 最后一行才是第1排
    const invertRows = hasLabels && gridAbove;

    // 4. 列 → 第N列 映射
    let colMap = null; // {colIndex: ordinal}
    if (labelRowOrdinals) {
      colMap = labelRowOrdinals;
    }
    const maxCols = dataRows.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    let seatCols = maxCols;
    if (colMap) {
      const ords = colMap.map(function (x) { return x.ord; });
      seatCols = Math.max.apply(null, ords);
    }
    if (seatCols <= 0 || seatCols > 20) seatCols = Math.min(Math.max(maxCols, 1), 12);

    // 5. 生成学生 + 座位矩阵（按“排”对齐）
    const rowCount = dataRows.length;
    const students = [];
    const cells = []; // {r, ord, name}
    const nameIndex = {};

    dataRows.forEach(function (row, i) {
      // 数据行 → 真实排号：贴标签行的一侧是第1排
      const r = invertRows ? (rowCount - 1 - i) : i;
      for (let ci = 0; ci < row.length; ci++) {
        const t = row[ci];
        if (!t) continue;
        if (parseOrdinal(t)) continue;
        if (isAisleWord(t) || isBlockedWord(t)) continue;
        let ordinal = 0;
        if (colMap) {
          for (let k = 0; k < colMap.length; k++) if (colMap[k].c === ci) ordinal = colMap[k].ord;
        } else {
          ordinal = ci + 1;
        }
        if (!ordinal) continue;

        let name = t.replace(/[（(]\s*\d+\s*[)）]$/, '').trim() || t;
        let unique = name;
        if (nameIndex[unique]) {
          let n = 1;
          while (nameIndex[name + '(' + n + ')']) n += 1;
          unique = name + '(' + n + ')';
        }
        nameIndex[unique] = true;
        const stu = {
          id: U.uid('stu'),
          name: unique,
          gender: 'unknown',
          locked: false,
          tags: []
        };
        students.push(stu);
        cells.push({ r: r, ord: ordinal, id: stu.id, name: unique });
      }
    });

    if (!students.length) return null;

    // 6. 标题（班级名）
    let title = '';
    rows.forEach(function (row) {
      if (title) return;
      row.forEach(function (t) {
        if (title) return;
        if (/班/.test(t) && t.length >= 4) title = t;
      });
    });

    const warnings = [];
    const seatedOrds = {};
    cells.forEach(function (c) { seatedOrds[c.ord] = true; });
    const usedCols = Object.keys(seatedOrds).map(Number);
    const missing = [];
    for (let o = 1; o <= seatCols; o++) if (!seatedOrds[o]) missing.push(o);
    if (missing.length) warnings.push('第 ' + missing.join('、') + ' 列没有学生（如果本来就有空列，忽略即可）');

    return {
      sheetName: sheetName,
      title: title,
      className: guessClassName(title, ''),
      rows: rowCount,
      seatCols: seatCols,
      cells: cells,
      students: students,
      warnings: warnings,
      hasLabels: hasLabels,
      gridAbove: gridAbove,
      orientation: invertRows ? 'bottom' : 'top' // 'bottom'：最后一行是第1排
    };
  }

  /* ============================ 导入落地 ============================ */
  /**
   * @param parsed parseWorkbook 的结果
   * @param mode 'replace' | 'roster'
   */
  function applyImport(parsed, mode, opts) {
    const o = opts || {};
    const current = App.getCls();

    if (mode === 'roster') {
      App.versions.autoBackup('导入名单前');
      const added = [];
      let skipped = 0;
      App.store.mutate('导入名单（只更新名单）', function (cls) {
        parsed.students.forEach(function (s) {
          const exists = cls.students.some(function (x) { return x.name === s.name; });
          if (exists) { skipped += 1; return; }
          const stu = { id: U.uid('stu'), name: s.name, gender: 'unknown', locked: false, tags: [] };
          cls.students.push(stu);
          added.push(stu.name);
          // 新来的人优先坐空位，多出来的留在未安排区
          const empties = G.emptySeats(cls);
          if (empties.length) G.placeAt(cls, stu.id, empties[0].r, empties[0].c);
        });
      });
      return { mode: mode, added: added.length, skipped: skipped, students: parsed.students.length };
    }

    // 整班替换
    App.versions.autoBackup('导入整班座位前');
    const seatCols = parsed.seatCols;
    const flip = !!o.flip;
    const rowOf = function (r) { return flip ? parsed.rows - 1 - r : r; };
    // 导入时的分组列数：默认每 2 列一组；老师可选每 1 列一组等（兼容单列一组）
    const groupSize = Math.max(1, Math.min(seatCols, parseInt(o.groupSize, 10) || 2));
    const aisleAfter = groupSize < seatCols ? G.defaultAislesCustom(seatCols, groupSize) : [];

    const cls = G.makeClassroom({
      name: o.name || guessClassName(parsed.title, current.name),
      rows: parsed.rows,
      seatCols: seatCols,
      aisleAfter: aisleAfter,
      groupSize: groupSize
    });
    cls.id = current.id;
    cls.students = parsed.students.map(function (s) {
      return { id: s.id, name: s.name, gender: 'unknown', locked: false, tags: [] };
    });

    // 清掉默认固定位，再按选项决定
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        const cc = G.cellAt(cls, r, c);
        if (cc && cc.type === 'seat') cc.fixed = false;
      }
    }
    parsed.cells.forEach(function (cell) {
      const c = G.colOfOrdinal(cls, cell.ord);
      if (c < 0) return;
      const cc = G.cellAt(cls, rowOf(cell.r), c);
      if (cc && cc.type === 'seat') cc.studentId = cell.id;
    });

    /* 有的排只有个别位置有人（学校最后一排只有中间几张桌子）：
       把这些排里空着的位置标成“没有桌子”，免得看起来像有 8 张空桌。 */
    if (o.sparseTrim !== false) {
      const counts = [];
      for (let r = 0; r < cls.rows; r++) {
        let n = 0;
        G.seatOrdinals(cls).forEach(function (c) {
          const cc = G.cellAt(cls, r, c);
          if (cc && cc.type === 'seat' && cc.studentId) n += 1;
        });
        counts.push(n);
      }
      const full = Math.max.apply(null, counts.concat([0]));
      for (let r = 0; r < cls.rows; r++) {
        if (!counts[r] || counts[r] > 3 || seatCols < 6) continue;
        if (counts[r] >= full) continue;
        G.seatOrdinals(cls).forEach(function (c) {
          const cc = G.cellAt(cls, r, c);
          if (cc && cc.type === 'seat' && !cc.studentId) {
            cc.type = 'blocked';
            cc.fixed = false;
          }
        });
      }
    }
    // 导入默认不留固定位（老师自己的固定安排，导完再手动点「固定在此」）；
    // 只有明确传 defaultFixed: true 时才按默认位置打上
    if (o.defaultFixed === true) {
      G.defaultFixedSeats(cls).forEach(function (p) {
        const cc = G.cellAt(cls, p.r, p.c);
        if (cc && cc.type === 'seat') cc.fixed = true;
      });
    }
    G.normalize(cls);

    App.store.replaceClassroom(cls, '导入 Excel（' + parsed.students.length + ' 人）');
    let fixedCount = 0;
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        const cc = G.cellAt(cls, r, c);
        if (cc && cc.type === 'seat' && cc.fixed) fixedCount += 1;
      }
    }
    return {
      mode: mode,
      students: parsed.students.length,
      rows: cls.rows,
      seatCols: seatCols,
      fixed: fixedCount
    };
  }

  function guessClassName(title, fallback) {
    if (!title) return fallback;
    const clean = title.replace(/\s+/g, '');
    // 先认「X（N）班」「X班」这种班名（班级名里本身就带括号，不能先砍括号）
    const m = clean.match(/[\u4e00-\u9fa5]{1,6}[（(][0-9一二三四五六七八九十]{1,4}[)）]班|[\u4e00-\u9fa5]{1,6}班/);
    if (m && m[0].length <= 14) return m[0];
    // 退一步：去掉「座位表」「（门口在这）」之类的修饰词
    const stripped = clean.replace(/座位表?.*$/, '').replace(/[（(].*$/, '');
    return stripped && stripped.length <= 12 ? stripped : fallback;
  }

  /* ============================ 导出 Excel ============================ */
  function buildSheet(cls, view, includeBoard) {
    const seatCols = G.seatCols(cls);
    const cols = cls.cols;
    const displayRowReal = [];
    const displayColReal = [];
    for (let d = 0; d < cls.rows; d++) displayRowReal.push(view === 'teacher' ? cls.rows - 1 - d : d);
    for (let j = 0; j < cols; j++) displayColReal.push(view === 'teacher' ? cols - 1 - j : j);

    const widths = displayColReal.map(function (rc) {
      return cls.grid[0] && cls.grid[0][rc] && cls.grid[0][rc].type === 'seat' ? 15 : 2.8;
    });

    const gridRows = displayRowReal.map(function (r) {
      return {
        h: 44,
        cells: displayColReal.map(function (c) {
          const cc = G.cellAt(cls, r, c);
          if (!cc) return null;
          if (cc.type === 'aisle') return { v: '', s: 'aisle' };
          if (cc.type !== 'seat') return { v: '', s: 'aisle' };
          const stu = G.studentById(cls, cc.studentId);
          const blocked = cc.fixed || (stu && stu.locked);
          if (!stu) return { v: '', s: 'empty' };
          return { v: stu.name, s: blocked ? 'fixed' : 'seat' };
        })
      };
    });

    const labelCells = displayColReal.map(function (c) {
      const cc = G.cellAt(cls, 0, c);
      if (!cc || cc.type !== 'seat') return { v: '', s: 'aisle' };
      return { v: '第' + G.ordinalOf(cls, c) + '列', s: 'label' };
    });
    const labelRow = { h: 30, cells: labelCells };

    const titles = [];
    const dateText = U.fmtDate(Date.now(), 'day');
    const titleText = cls.name + ' 座位表　' + dateText;
    const titleRow = {
      h: 44,
      cells: new Array(cols).fill(null).map(function (_, i) {
        return i === 0 ? { v: titleText, s: 'title' } : null;
      })
    };
    const span = 'A1:' + App.xlsxwrite.colName(cols) + '1';

    let rows;
    let merges;
    if (view === 'teacher') {
      rows = gridRows.concat([labelRow, titleRow]);
      merges = [(App.xlsxwrite.colName(1) + (rows.length)) + ':' +
        App.xlsxwrite.colName(cols) + (rows.length)];
    } else {
      rows = [titleRow, labelRow].concat(gridRows);
      merges = ['A1:' + App.xlsxwrite.colName(cols) + '1'];
    }

    const noteRow = {
      h: 26,
      cells: [{ v: (view === 'teacher' ? '（本表为老师视角，讲台在下方）' : '（本表为学生视角，讲台在上方）'), s: 'note' }]
    };
    rows = rows.concat([noteRow]);

    return {
      name: view === 'teacher' ? '座位表(老师视角)' : '座位表(学生视角)',
      cols: widths,
      rows: rows,
      merges: merges,
      landscape: true
    };
  }

  function buildRosterSheet(cls) {
    const seatMap = {};
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        const cc = G.cellAt(cls, r, c);
        if (cc && cc.type === 'seat' && cc.studentId) seatMap[cc.studentId] = { r: r, c: c, fixed: cc.fixed };
      }
    }
    const head = { h: 24, cells: ['姓名', '座位', '固定', '锁定'].map(function (t) { return { v: t, s: 'label' }; }) };
    const rows = [head];
    cls.students.forEach(function (s) {
      const seat = seatMap[s.id];
      rows.push({
        h: 26,
        cells: [
          { v: s.name, s: 'seat' },
          { v: seat ? ('第' + (seat.r + 1) + '排 第' + G.ordinalOf(cls, seat.c) + '列') : '未安排', s: seat ? 'seat' : 'empty' },
          { v: seat && seat.fixed ? '固定' : '', s: 'seat' },
          { v: s.locked ? '锁定' : '', s: 'seat' }
        ]
      });
    });
    return { name: '名单', cols: [10, 16, 7, 7], rows: rows, landscape: false };
  }

  /** 导出 Excel。优先走系统「另存为」对话框（用户能看到文件落在哪），失败或取消都有明确结果。 */
  function exportXlsx(opts) {
    const o = opts || {};
    const view = o.view === 'student' ? 'student' : 'teacher';
    const cls = App.getCls();
    const sheets = [buildSheet(cls, view, true)];
    if (o.includeRoster) sheets.push(buildRosterSheet(cls));
    const bytes = App.xlsxwrite.build({
      name: sheets[0].name,
      sheets: sheets
    });
    const file = U.safeFileName(cls.name + '座位表-' + (view === 'teacher' ? '老师视角' : '学生视角') + '-' + U.isoDay()) + '.xlsx';
    return App.util.saveFile(App.xlsxwrite.toBlob(bytes), file).then(function (res) {
      return { bytes: bytes, filename: file, saved: res.saved, via: res.via, canceled: !!res.canceled, name: res.name };
    });
  }

  /* ============================ JSON 备份 ============================ */
  function exportJson() {
    const cls = App.getCls();
    const payload = App.store.payload();
    const file = U.safeFileName(cls.name + '-座位备份-' + U.isoDay()) + '.json';
    return App.util.saveFile(JSON.stringify(payload, null, 2), file, 'application/json;charset=utf-8')
      .then(function (res) {
        return { filename: file, saved: res.saved, via: res.via, canceled: !!res.canceled, name: res.name };
      });
  }

  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error('读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  }

  function readFileAsArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      const fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error('读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  }

  function isJsonFile(file) { return /\.json$/i.test(file.name || ''); }
  function isExcelFile(file) { return /\.(xlsx|xls|csv)$/i.test(file.name || ''); }

  function parseFile(file) {
    if (isJsonFile(file)) {
      return readFileAsArrayBuffer(file).then(function (buf) {
        const text = new TextDecoder('utf-8').decode(new Uint8Array(buf));
        let data;
        try { data = JSON.parse(text); } catch (e) { throw new Error('JSON 格式不对：' + e.message); }
        if (!data || data.app !== 'class-seat' || !data.current) {
          throw new Error('这不是本工具的备份文件（缺少 app:class-seat）');
        }
        return { kind: 'json', payload: data };
      });
    }
    if (!isExcelFile(file)) throw new Error('只支持 .xlsx / .xls / .csv / .json');
    return readFileAsArrayBuffer(file).then(function (buf) {
      const parsed = parseWorkbook(buf);
      parsed.kind = 'excel';
      return parsed;
    });
  }

  App.excel = {
    parseWorkbook: parseWorkbook,
    parseSheet: parseSheet,
    applyImport: applyImport,
    exportXlsx: exportXlsx,
    exportJson: exportJson,
    parseFile: parseFile,
    buildSheet: buildSheet,
    buildRosterSheet: buildRosterSheet
  };
})(window);
