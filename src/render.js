/* render.js —— 把数据画到屏幕上。只读 store，不改数据。
   老师视角 = 180° 旋转，只改渲染顺序（toDisplay），不动 grid 里的真实坐标。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  function toDisplay(r, c, view, rows, cols) {
    if (view === 'teacher') return { r: rows - 1 - r, c: cols - 1 - c };
    return { r: r, c: c };
  }

  function seatNode(cls, r, c, view, numbers) {
    const cc = G.cellAt(cls, r, c);
    if (!cc) return null;

    if (cc.type === 'aisle') {
      const node = U.el('div', 'aisle');
      node.setAttribute('data-c', String(c));
      node.setAttribute('aria-hidden', 'true');
      return node;
    }
    if (cc.type !== 'seat') {
      const node = U.el('div', 'blocked', cc.label || '');
      node.setAttribute('data-r', String(r));
      node.setAttribute('data-c', String(c));
      node.title = G.seatLabel(cls, r, c) + ' · 这里没有桌子';
      return node;
    }

    const stu = G.studentById(cls, cc.studentId);
    const blocked = cc.fixed || (stu && stu.locked);
    const classes = ['seat'];
    if (!stu) classes.push('is-empty');
    if (cc.fixed) classes.push('is-fixed');
    if (stu && stu.locked) classes.push('is-locked');

    const sel = App.store.state.selection;
    if (sel && ((sel.studentId && stu && sel.studentId === stu.id) || (sel.r === r && sel.c === c))) {
      classes.push('is-selected');
    }

    const node = U.el('div', classes.join(' '));
    node.setAttribute('data-r', String(r));
    node.setAttribute('data-c', String(c));
    node.setAttribute('data-sid', cc.studentId || '');   // 给变化动画认人用
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.title = G.seatLabel(cls, r, c) + (stu ? ' · ' + stu.name : ' · 空位') +
      (cc.fixed ? ' · 已固定' : '') + (stu && stu.locked ? ' · 已锁定' : '');

    node.appendChild(U.el('span', 'seat-name', stu ? stu.name : '空'));
    if (cc.fixed || (stu && stu.locked)) {
      node.appendChild(U.el('span', 'seat-flag', cc.fixed ? '📌' : '🔒'));
    }
    return node;
  }

  // 组号 + 列号标尺：与网格共用列宽模板，老师视角自动镜像
  function renderRulers(cls, view, template, displayCols) {
    const wrap = U.el('div', 'grid-ruler');
    const groupRow = U.el('div', 'ruler-row is-groups');
    const colRow = U.el('div', 'ruler-row is-cols');
    groupRow.style.gridTemplateColumns = template.join(' ');
    colRow.style.gridTemplateColumns = template.join(' ');

    const cellOf = function (j) {
      const realC = displayCols[j];
      const first = cls.grid[0] && cls.grid[0][realC];
      if (!first || first.type !== 'seat') return null;
      return { c: realC, ord: G.ordinalOf(cls, realC), group: G.groupIndexOf(cls, realC) };
    };

    let run = { gi: null, start: 0, len: 0 };
    const flushRun = function () {
      if (!run.len) return;
      const node = U.el('div', 'ruler-cell' + (run.gi === null ? ' is-aisle' : ''));
      node.style.gridColumn = (run.start + 1) + ' / span ' + run.len;
      if (run.gi !== null) node.textContent = '第' + (run.gi + 1) + '组';
      groupRow.appendChild(node);
      run = { gi: null, start: run.start + run.len, len: 0 };
    };

    for (let j = 0; j < displayCols.length; j++) {
      const info = cellOf(j);
      const gi = info === null ? null : info.group;
      if (run.len && run.gi === gi) {
        run.len++;
      } else {
        flushRun();
        run.gi = gi;
        run.start = j;
        run.len = 1;
      }
    }
    flushRun();

    for (let j = 0; j < displayCols.length; j++) {
      const info = cellOf(j);
      const node = U.el('div', 'ruler-cell' + (info === null ? ' is-aisle' : ''));
      node.style.gridColumn = String(j + 1);
      node.textContent = info === null ? '' : '第' + info.ord + '列';
      colRow.appendChild(node);
    }

    wrap.appendChild(groupRow);
    wrap.appendChild(colRow);
    return wrap;
  }
  function renderStage() {
    const cls = App.getCls();
    const state = App.store.state;
    const view = state.view;
    const host = U.qs('#gridHost');
    const stage = U.qs('#stage');
    if (!host || !stage) return;

    stage.setAttribute('data-view', view);
    U.clear(host);

    // 大屏展示：整张表铺满屏幕、字号跟着窗口放大，教室里后排也看得清
    const present = !!state.present;
    const app = U.qs('#app');
    if (app) app.classList.toggle('is-present', present);
    // 顶部提示条在 #app 外面，所以 body 也要打标记
    if (document.body) document.body.classList.toggle('is-present', present);
    if (present) {
      // 字号：先按「一排的高度 / 一个座位的宽度」各算一个上限，取小的那个，
      // 再夹在 12–30px 之间 —— 大屏是给人看整张表，字不必铺满格子（会显得笨）
      const rowH = (global.innerHeight - 150) / Math.max(1, cls ? cls.rows : 1);
      const colW = (global.innerWidth - 40) / Math.max(1, cls ? cls.cols : 1);
      const size = Math.max(12, Math.min(rowH * 0.30, colW * 0.26, 30));
      document.documentElement.style.setProperty('--seat-font', size.toFixed(1) + 'px');
    } else {
      document.documentElement.style.removeProperty('--seat-font');
    }

    if (!cls || !cls.rows) return;

    if (!cls.students.length) {
      const box = U.el('div', 'empty-stage');
      box.appendChild(U.el('div', 'es-title', '还没有学生名单'));
      box.appendChild(U.el('div', null, '导入学校现用的 Excel，或先添加几个学生试试。'));
      const actions = U.el('div', 'es-actions');
      const b1 = U.el('button', 'btn btn-accent', '导入 Excel');
      b1.id = 'emptyImport';
      b1.type = 'button';
      const b2 = U.el('button', 'btn', '载入示例班级');
      b2.id = 'emptySeed';
      b2.type = 'button';
      actions.appendChild(b1);
      actions.appendChild(b2);
      box.appendChild(actions);
      host.appendChild(box);
      return;
    }

    const grid = U.el('div', 'grid');
    const cols = cls.cols;
    const rows = cls.rows;

    // 列宽：座位列宽、过道列窄；大屏展示时过道略宽一点，四组之间才看得出缝
    const template = [];
    const displayCols = [];
    const seatW = present ? 'minmax(56px, 1fr)' : 'minmax(52px, 1fr)';
    const aisleW = present ? 'minmax(12px, 0.34fr)' : 'minmax(10px, 0.22fr)';
    for (let j = 0; j < cols; j++) {
      const realC = view === 'teacher' ? cols - 1 - j : j;
      displayCols.push(realC);
      const first = cls.grid[0] && cls.grid[0][realC];
      template.push(first && first.type === 'seat' ? seatW : aisleW);
    }
    grid.style.gridTemplateColumns = template.join(' ');
    // 普通模式：每排最少 46px 高，窗口太矮时让 .grid-host 上下滚动，不把座位挤扁
    // 大屏展示：整表缩放到一屏（不滚动），字号已经按窗口算过
    grid.style.gridTemplateRows = present
      ? 'repeat(' + rows + ', minmax(0, 1fr))'
      : 'repeat(' + rows + ', minmax(46px, 1fr))';

    const numbers = G.seatNumbers(cls);

    for (let d = 0; d < rows; d++) {
      const realR = view === 'teacher' ? rows - 1 - d : d;
      for (let j = 0; j < cols; j++) {
        const realC = displayCols[j];
        const node = seatNode(cls, realR, realC, view, numbers);
        if (node) {
          node.style.gridRow = String(d + 1);
          node.style.gridColumn = String(j + 1);
          grid.appendChild(node);
        }
      }
    }
    host.appendChild(renderRulers(cls, view, template, displayCols));
    host.appendChild(grid);
    applyShiftPreview();
  }

  /* ============================ 一步挪的实时预演 ============================ */
  /* 只往现有座位上「叠」一层提示，不动数据：
   * 会变动的格子加一圈虚线，并在名字下面显示「会换成谁」。
   * 数据变动后 renderStage() 会重画网格，末尾再调一次 applyShiftPreview() 把提示叠回去。 */
  let shiftPreview = null;   // [{ r, c, toName, tip }]
  function setShiftPreview(list) {
    shiftPreview = list && list.length ? list : null;
    applyShiftPreview();
  }
  function applyShiftPreview() {
    const stage = U.qs('#stage');
    if (!stage) return;
    const nodes = stage.querySelectorAll('.seat');
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      node.classList.remove('is-shift-target');
      const old = node.querySelector('.seat-ghost');
      if (old && old.parentNode) old.parentNode.removeChild(old);
    }
    if (!shiftPreview) return;
    for (let i = 0; i < shiftPreview.length; i++) {
      const it = shiftPreview[i];
      const node = stage.querySelector('.seat[data-r="' + it.r + '"][data-c="' + it.c + '"]');
      if (!node) continue;
      node.classList.add('is-shift-target');
      const ghost = U.el('span', 'seat-ghost', it.toName);
      // 只是给人看的「会换成谁」：别让它进无障碍名字，读屏时只念当前那个学生
      ghost.setAttribute('aria-hidden', 'true');
      if (it.tip) ghost.title = it.tip;
      node.appendChild(ghost);
    }
  }

  function renderBoard() {
    const stage = U.qs('#stage');
    const board = U.qs('#board');
    if (!stage || !board) return;
    const view = App.store.state.view;
    const cls = App.getCls();
    const label = U.qs('.board-text', board);
    if (label) label.textContent = view === 'teacher' ? '讲 台 ／ 黑 板（老师在下方）' : '讲 台 ／ 黑 板';
    board.title = view === 'teacher' ? '老师视角：学生看到的左右被翻转' : '学生视角';
  }

  function renderRoster() {
    const cls = App.getCls();
    const state = App.store.state;
    const query = (U.qs('#search') ? U.qs('#search').value : '').trim();
    const seatedBox = U.qs('#rosterSeated');
    const unseatedBox = U.qs('#rosterUnseated');
    if (!seatedBox || !unseatedBox) return;
    U.clear(seatedBox);
    U.clear(unseatedBox);

    const seatMap = {};
    for (let r = 0; r < cls.rows; r++) {
      for (let c = 0; c < cls.cols; c++) {
        const cc = G.cellAt(cls, r, c);
        if (cc && cc.type === 'seat' && cc.studentId) seatMap[cc.studentId] = { r: r, c: c, fixed: cc.fixed };
      }
    }

    const matches = function (s) { return !query || s.name.indexOf(query) >= 0; };
    const seated = cls.students.filter(function (s) { return seatMap[s.id] && matches(s); });
    const unseated = cls.students.filter(function (s) { return !seatMap[s.id] && matches(s); });

    seated.sort(function (a, b) {
      const pa = seatMap[a.id], pb = seatMap[b.id];
      return (pa.r - pb.r) || (G.ordinalOf(cls, pa.c) - G.ordinalOf(cls, pb.c));
    });

    const total = cls.students.length;
    const cnt = U.qs('#rosterCount');
    if (cnt) cnt.textContent = total + ' 人';

    function group(title, list) {
      const box = U.el('div');
      const head = U.el('div', 'roster-head');
      head.appendChild(U.el('span', null, title + ' ' + list.length));
      box.appendChild(head);
      return box;
    }

    const g1 = group('已入座', seated);
    seated.forEach(function (s) {
      const seat = seatMap[s.id];
      g1.appendChild(rosterItem(cls, s, seat));
    });

    if (unseated.length || seated.length) {
      const g2 = group('未安排', unseated);
      unseated.forEach(function (s) { g2.appendChild(rosterItem(cls, s, null)); });
      unseatedBox.appendChild(g2);
    }
    seatedBox.appendChild(g1);

    if (!seated.length && !unseated.length) {
      const box = U.el('div', 'roster-empty', query ? '没有找到「' + query + '」' : '名单是空的，点下面「添加学生」或导入 Excel');
      seatedBox.appendChild(box);
    }
  }

  function rosterItem(cls, stu, seat) {
    const node = U.el('div', 'roster-item' + (seat ? '' : ' is-unseated'));
    node.setAttribute('data-id', stu.id);
    node.setAttribute('role', 'listitem');
    node.title = seat ? '拖动可以换座；点一下看更多' : '还没安排座位，拖到座位上即可';
    const sel = App.store.state.selection;
    if (sel && sel.studentId === stu.id) node.classList.add('is-selected');

    node.appendChild(U.el('span', 'ri-name', stu.name));
    if (stu.locked) node.appendChild(U.el('span', 'ri-flag', '🔒'));
    if (seat && seat.fixed) node.appendChild(U.el('span', 'ri-flag', '📌'));
    node.appendChild(U.el('span', 'ri-seat', seat
      ? ('第' + (seat.r + 1) + '排·第' + G.ordinalOf(cls, seat.c) + '列')
      : '未安排'));
    return node;
  }

  function renderBadges() {
    const cls = App.getCls();
    const state = App.store.state;
    const nameNode = U.qs('#className');
    if (nameNode) nameNode.textContent = cls.name;

    const meta = U.qs('#metaLine');
    if (meta) {
      const seated = G.seatedCount(cls);
      const cap = G.seatCapacity(cls);
      meta.textContent = cls.rows + ' 排 × ' + G.seatCols(cls).length + ' 列 · '
        + G.groups(cls).length + ' 组 · ' + cls.students.length + ' 人';
      const stat = U.qs('#seatStat');
      if (stat) stat.textContent = seated + '/' + cap + ' 已入座';
    }

    const ruleLabel = U.qs('#ruleLabel');
    if (ruleLabel) {
      const pick = App.store.currentPick ? App.store.currentPick() : null;
      if (pick && pick.kind === 'flow') {
        const name = pick.flow.name || '流程';
        ruleLabel.textContent = '流程 · ' + (name.length > 12 ? name.slice(0, 11) + '…' : name);
        ruleLabel.title = '一键调位用这份流程：' + name + '（' + (pick.flow.steps ? pick.flow.steps.length : 0) + ' 步）';
      } else {
        const p = App.rules.preset(state.ruleId);
        ruleLabel.textContent = '规则 · ' + (p ? p.short : '前后+左右');
        ruleLabel.title = '一键调位用默认规则：' + (p ? p.name : '前后 + 左右');
      }
    }

    const viewLabel = U.qs('#viewLabel');
    if (viewLabel) viewLabel.textContent = state.view === 'teacher' ? '老师视角' : '学生视角';

    const sw = U.qs('#viewSwitch');
    if (sw) {
      U.qsa('button', sw).forEach(function (b) {
        b.setAttribute('aria-selected', b.getAttribute('data-view') === state.view ? 'true' : 'false');
      });
    }

    const undoBtn = U.qs('#btnUndo');
    const redoBtn = U.qs('#btnRedo');
    if (undoBtn) {
      undoBtn.disabled = !App.store.canUndo();
      undoBtn.title = App.store.canUndo() ? '撤销：' + App.store.undoLabel() : '没有可撤销的操作';
    }
    if (redoBtn) {
      redoBtn.disabled = !App.store.canRedo();
      redoBtn.title = App.store.canRedo() ? '重做：' + App.store.redoLabel() : '没有可重做的操作';
    }

    const footer = U.qs('#footerInfo');
    if (footer) {
      const info = App.storage.describe();
      const mode = info.mode === 'dir'
        ? '数据文件夹：' + info.dirName
        : (info.hasHandle ? '数据文件夹需要重新连接' : '本机缓存（未绑定文件夹）');
      footer.textContent = '本地保存 · ' + mode + ' · 最后保存 ' + (info.lastWriteAt ? U.fmtRelative(info.lastWriteAt) : '—');
    }
  }

  function renderVersions() {
    const box = U.qs('#versionsList');
    const badge = U.qs('#historyBadge');
    const list = App.versions.list();
    // 抽屉顶上的份数提示由 App.ui.syncDrawerHint() 统一管（两个页签共用同一个位置）
    if (App.ui && App.ui.syncDrawerHint) App.ui.syncDrawerHint();
    if (badge) {
      badge.textContent = String(list.length);
      badge.hidden = !list.length;
    }
    if (!box) return;
    U.clear(box);
    if (!list.length) {
      box.appendChild(U.el('div', 'versions-empty', '还没有快照。点「存快照」把当前座位存下来，调位前也能一键后悔。'));
      return;
    }
    list.slice(0, 12).forEach(function (v) {
      const s = App.versions.summary(v);
      const card = U.el('button', 'version-card');
      card.type = 'button';
      card.setAttribute('data-id', v.id);
      card.title = '点击查看并恢复';
      const top = U.el('div', 'vc-top');
      top.appendChild(U.el('span', 'vc-name', v.name));
      if (v.kind === 'auto') top.appendChild(U.el('span', 'vc-tag is-auto', '自动'));
      card.appendChild(top);
      card.appendChild(U.el('span', 'vc-meta',
        U.fmtDate(v.createdAt) + ' · ' + s.seated + ' 人 · ' + s.rule));
      box.appendChild(card);
    });
  }

  /** 流程列表（抽屉「流程」页签里那些卡片） */
  function renderFlows() {
    const box = U.qs('#flowsList');
    const empty = U.qs('#flowsEmpty');
    const badge = U.qs('#flowsBadge');
    const list = App.flows.list();
    if (badge) {
      badge.textContent = String(list.length);
      badge.hidden = !list.length;
    }
    if (empty) empty.hidden = list.length > 0;
    if (App.ui && App.ui.syncDrawerHint) App.ui.syncDrawerHint();
    if (!box) return;
    U.clear(box);

    // 默认规则（4 套初始规则）单独一段：可复制、不可删改
    const builtins = (App.flows.builtins && App.flows.builtins()) || [];
    if (builtins.length) {
      box.appendChild(U.el('div', 'flows-section', '默认规则（可复制成自己的通用规则包）'));
      builtins.forEach(function (f) {
        const card = U.el('button', 'flow-card is-builtin');
        card.type = 'button';
        card.setAttribute('data-id', f.id);
        card.setAttribute('data-builtin', '1');
        card.title = '默认规则：任何教室规模都能用，可以复制成自己的流程，不能改名或删除';
        const name = U.el('span', 'fc-name', f.name || '默认规则');
        name.appendChild(U.el('span', 'fc-tag', '默认'));
        card.appendChild(name);
        card.appendChild(U.el('span', 'fc-meta', f.note || ''));
        box.appendChild(card);
      });
      if (list.length) box.appendChild(U.el('div', 'flows-section', '我录的流程'));
    }

    list.slice(0, 20).forEach(function (f) {
      const card = U.el('button', 'flow-card');
      card.type = 'button';
      card.setAttribute('data-id', f.id);
      card.title = '点开可以回放、改名、复制、删除、导出';
      const name = U.el('span', 'fc-name', f.name || '未命名流程');
      if (f.kind === 'rule' || !f.spec) name.appendChild(U.el('span', 'fc-tag', '通用'));
      if (f.strictness === 'strict') name.appendChild(U.el('span', 'fc-tag', '严格'));
      card.appendChild(name);
      const meta = f.spec
        ? (f.steps.length + ' 步 · ' + f.spec.rows + ' 排 × ' + f.spec.seatCols + ' 列 · ' + f.spec.studentCount + ' 人 · ' + U.fmtDate(f.createdAt))
        : (f.steps.length + ' 步 · 通用规则 · 不限教室规模 · ' + U.fmtDate(f.createdAt));
      card.appendChild(U.el('span', 'fc-meta', meta));
      if (f.note) card.appendChild(U.el('span', 'fc-meta', f.note));
      box.appendChild(card);
    });
  }

  function all() {
    renderStage();
    renderBoard();
    renderRoster();
    renderBadges();
    renderVersions();
    renderFlows();
    if (App.ui && App.ui.renderModeBar) App.ui.renderModeBar();
    if (App.dnd && App.dnd.refresh) App.dnd.refresh();
  }

  App.render = {
    toDisplay: toDisplay,
    all: all,
    stage: renderStage,
    roster: renderRoster,
    badges: renderBadges,
    versions: renderVersions,
    flows: renderFlows,
    board: renderBoard,
    setShiftPreview: setShiftPreview,
    applyShiftPreview: applyShiftPreview
  };

  App.store.on('change', function () {
    // 先记下现在每个人在屏幕上的位置，重渲染后再让换了位置的名字飞过去
    const before = App.anim && App.anim.enabled() ? App.anim.capture() : null;
    all();
    if (before && App.anim) App.anim.run(before);
    if (App.ui && App.ui.afterChange) App.ui.afterChange();
  });
  App.store.on('selection', function () { renderStage(); renderRoster(); });
  App.store.on('versions', function () { renderVersions(); renderBadges(); });
  App.store.on('flows', function () { renderFlows(); });
  App.store.on('steps', function () { renderFlows(); if (App.ui && App.ui.renderModeBar) App.ui.renderModeBar(); });
  App.store.on('mode', function () { if (App.ui && App.ui.renderModeBar) App.ui.renderModeBar(); });
  App.store.on('save', function (e) {
    const node = U.qs('#saveState');
    if (!node) return;
    if (e.state === 'saved') {
      node.textContent = e.kind === 'dir' ? '已保存到文件夹' : '已保存到本机';
      node.classList.remove('is-dirty', 'is-error');
    } else if (e.state === 'dirty' || e.state === 'saving') {
      node.textContent = '保存中…';
      node.classList.add('is-dirty');
      node.classList.remove('is-error');
    } else if (e.state === 'error') {
      node.textContent = '保存失败，请导出备份';
      node.classList.add('is-error');
    }
    renderBadges();
  });
})(window);
