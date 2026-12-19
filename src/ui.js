/* ui.js —— 所有看得见的交互：菜单、对话框、导入导出流程、快捷键。
   数据改动一律调 App.store；这里只负责“问、展示、提示”。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  /* ============================== 顶部黄条 ============================== */
  function showBanner(text, actionLabel, actionFn) {
    const banner = U.qs('#banner');
    if (!banner) return;
    U.qs('#bannerText').textContent = text;
    const btn = U.qs('#bannerAction');
    if (actionLabel && actionFn) {
      btn.hidden = false;
      btn.textContent = actionLabel;
      btn.onclick = function () { actionFn(); };
    } else {
      btn.hidden = true;
    }
    banner.hidden = false;
  }

  function hideBanner() {
    const banner = U.qs('#banner');
    if (banner) banner.hidden = true;
  }

  function refreshBanner() {
    const info = App.storage.describe();
    if (info.hasHandle && info.permission !== 'granted') {
      showBanner('数据文件夹「' + (info.dirName || 'data') + '」需要重新授权，否则只保存到本机缓存。',
        '重新连接', reconnectDir);
      return;
    }
    if (!info.supportsDir) {
      showBanner('当前浏览器不支持直接写文件夹（建议用 Edge/Chrome 双击打开，或运行 start.bat）。数据仍会保存在本机缓存里。',
        '导出备份', function () { App.excel.exportJson().then(function (r) { reportSaved(r, '备份'); }, reportSaveFailed); });
      return;
    }
    if (!info.hasHandle) {
      showBanner('还没绑定数据文件夹：座位只存在本机浏览器缓存里。绑定到项目的 data 目录后会自动双写 JSON，换电脑也能带走。',
        '绑定文件夹', bindDirFlow);
      return;
    }
    hideBanner();
  }

  /* ============================== 座位菜单 ============================== */
  function openSeatMenu(r, c, anchor) {
    const cls = App.getCls();
    const cc = G.cellAt(cls, r, c);
    if (!cc || cc.type !== 'seat') return;
    const stu = G.studentById(cls, cc.studentId);
    if (!stu) { openEmptySeatMenu(r, c, anchor); return; }

    U.openMenu(anchor, [
      { heading: stu.name + ' · ' + G.seatLabel(cls, r, c) },
      {
        label: cc.fixed ? '取消固定（参与调位）' : '固定在此（不参与调位）',
        icon: '📌',
        onClick: function () {
          const next = App.store.toggleFixed(r, c);
          U.toast(next ? '已固定 ' + stu.name : '已取消固定', next ? 'ok' : null);
        }
      },
      {
        label: stu.locked ? '解锁（允许调位）' : '锁定这一位',
        icon: '🔒',
        onClick: function () {
          const next = App.store.toggleLock(stu.id);
          U.toast(next ? '已锁定 ' + stu.name : '已解锁 ' + stu.name, next ? 'ok' : null);
        }
      },
      {
        label: '移回名单（空出座位）',
        icon: '↩',
        onClick: function () { App.store.unassign(stu.id); }
      },
      { sep: true },
      {
        label: '改名字',
        icon: '✎',
        onClick: function () { renameStudentUi(stu.id); }
      },
      {
        label: '移出名单',
        icon: '✕',
        danger: true,
        onClick: function () { removeStudentUi(stu.id); }
      },
      { sep: true },
      {
        label: '选整排（Shift + 点也行）',
        icon: '⇅',
        onClick: function () { selRow(r); }
      },
      {
        label: '选整列（Alt + 点也行）',
        icon: '⇄',
        onClick: function () { selCol(c); }
      }
    ], { alignRight: false });
  }

  function openEmptySeatMenu(r, c, anchor) {
    const cls = App.getCls();
    const unseated = G.unseatedStudents(cls);
    U.openMenu(anchor, [
      { heading: '空位 · ' + G.seatLabel(cls, r, c) },
      {
        label: unseated.length ? '从名单安排（' + unseated.length + ' 人未安排）' : '名单里没有未安排的学生',
        icon: '👤',
        onClick: function () {
          if (!unseated.length) { U.toast('名单里的人都已入座，可以先添加学生'); return; }
          pickStudentForSeat(r, c, unseated);
        }
      },
      {
        label: '新加一个学生坐这里',
        icon: '＋',
        onClick: function () { addStudentToSeat(r, c); }
      },
      { sep: true },
      {
        label: '设为固定位',
        icon: '📌',
        onClick: function () {
          App.store.toggleFixed(r, c);
          U.toast('已设为固定位', 'ok');
        }
      },
      {
        label: '这里不放座位（没有桌子）',
        icon: '🚫',
        onClick: function () { setCellType(r, c, 'blocked'); }
      }
    ]);
  }

  /** 点“没有桌子”的格子：可以改成座位 */
  function openNoDeskMenu(r, c, anchor) {
    const cls = App.getCls();
    U.openMenu(anchor, [
      { heading: '没有桌子 · ' + G.seatLabel(cls, r, c) },
      {
        label: '这里改回座位（摆一张桌子）',
        icon: '🪑',
        onClick: function () { setCellType(r, c, 'seat'); }
      },
      {
        label: '整排都恢复成座位',
        icon: '↔',
        onClick: function () {
          App.store.mutate('整排恢复座位', function (c2) {
            for (let i = 0; i < c2.cols; i++) {
              const cc = G.cellAt(c2, r, i);
              if (cc && cc.type === 'blocked') { cc.type = 'seat'; cc.label = null; }
            }
          });
          U.toast('这一排都改回座位了', 'ok');
        }
      }
    ]);
  }

  /** 把格子改成“没有桌子”，或改回座位 */
  function setCellType(r, c, type) {
    App.store.mutate(type === 'blocked' ? '设为没有桌子' : '改成座位', function (cls) {
      const cc = G.cellAt(cls, r, c);
      if (!cc) return;
      if (cc.type === 'blocked') {
        cc.type = 'blocked';
        cc.studentId = null;
        cc.fixed = false;
      } else if (cc.type === 'blocked') {
        cc.type = 'seat';
        cc.studentId = null;
        cc.fixed = false;
      }
    });
    U.toast(type === 'blocked' ? '这个位置不再摆桌子' : '已改回座位', 'ok');
  }

  function pickStudentForSeat(r, c, list) {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice', '点一个名字，就把他安排到这个空位。'));
    const listBox = U.el('div');
    listBox.style.display = 'grid';
    listBox.style.gridTemplateColumns = 'repeat(auto-fill, minmax(96px, 1fr))';
    listBox.style.gap = '6px';
    const handle = U.openModal({
      title: '安排学生',
      sub: G.seatLabel(App.getCls(), r, c),
      body: body
    });
    list.forEach(function (s) {
      const btn = U.el('button', 'btn', s.name);
      btn.type = 'button';
      btn.style.padding = '8px 6px';
      btn.addEventListener('click', function () {
        handle.close();
        App.store.moveStudent(s.id, r, c, '安排 ' + s.name + ' 到 ' + G.seatLabel(App.getCls(), r, c));
        U.toast('已安排 ' + s.name, 'ok');
      });
      listBox.appendChild(btn);
    });
    body.appendChild(listBox);
  }

  function addStudentToSeat(r, c) {
    U.promptText({ title: '添加学生', label: '姓名（可用逗号一次加多个）', placeholder: '例如：张小明, 李小红' })
      .then(function (value) {
        if (!value) return;
        const names = value.split(/[,，、\s]+/).filter(Boolean);
        if (names.length === 1) {
          const s = App.store.addStudent(names[0], { seat: false });
          if (s) {
            App.store.moveStudent(s.id, r, c, '安排 ' + s.name);
            U.toast('已添加并安排 ' + s.name, 'ok');
          }
        } else {
          App.store.addStudents(names);
          U.toast('已添加 ' + names.length + ' 人', 'ok');
        }
      });
  }

  /* ============================== 名单菜单 ============================== */
  function openStudentMenu(id, anchor) {
    const cls = App.getCls();
    const stu = G.studentById(cls, id);
    if (!stu) return;
    const seat = G.findSeat(cls, id);

    U.openMenu(anchor, [
      { heading: stu.name + (seat ? ' · ' + G.seatLabel(cls, seat.r, seat.c) : ' · 未安排') },
      {
        label: seat ? '换个座位…' : '安排座位',
        icon: '🪑',
        onClick: function () {
          if (seat) {
            U.toast('直接把这个名字拖到座位上就行');
            return;
          }
          const empties = G.emptySeats(cls);
          if (!empties.length) { U.toast('没有空位了', 'error'); return; }
          App.store.moveStudent(id, empties[0].r, empties[0].c, '安排 ' + stu.name);
          U.toast('已安排到 ' + G.seatLabel(App.getCls(), empties[0].r, empties[0].c), 'ok');
        }
      },
      {
        label: stu.locked ? '解锁' : '锁定（不参与调位）',
        icon: '🔒',
        onClick: function () { App.store.toggleLock(id); }
      },
      seat ? {
        label: '移回名单',
        icon: '↩',
        onClick: function () { App.store.unassign(id); }
      } : null,
      { sep: true },
      { label: '改名字', icon: '✎', onClick: function () { renameFlow(id); } },
      { label: '移出名单', icon: '✕', danger: true, onClick: function () { removeFlow(id); } }
    ]);
  }

  function renameStudentUi(id) {
    const stu = G.studentById(App.getCls(), id);
    if (!stu) return;
    U.promptText({ title: '改名字', label: '姓名', value: stu.name })
      .then(function (value) {
        if (!value) return;
        const finalName = App.store.renameStudent(id, value);
        if (finalName && finalName !== value) U.toast('重名了，已改为 ' + finalName);
      });
  }

  function removeStudentUi(id) {
    const stu = G.studentById(App.getCls(), id);
    if (!stu) return;
    U.confirm({
      title: '把「' + stu.name + '」移出名单？',
      message: '座位会空出来。之后可以用 Ctrl+Z 撤销。',
      okText: '移出名单',
      danger: true
    }).then(function (ok) {
      if (ok) { App.store.removeStudent(id); U.toast('已移出名单'); }
    });
  }

  /* ============================== 多选：整排 / 整列 / 拉框 ============================== */
  /* 选中之后拖这一排（列/一块）里的任意一格，就是整排（列/整块）一起走；松手后自动取消选中。 */
  let multiSel = null;              // {kind:'row', r} / {kind:'col', c} / {kind:'rect', cells:[{r,c}]}

  function multiSelState() { return multiSel; }

  function paintMultiSel() {
    const host = U.qs('#gridHost');
    if (!host) return;
    U.qsa('#gridHost .seat').forEach(function (el) {
      el.classList.remove('is-rowsel');
      el.classList.remove('is-colsel');
      el.classList.remove('is-cellsel');
    });
    if (!multiSel) return;
    if (multiSel.kind === 'rect') {
      const keys = {};
      (multiSel.cells || []).forEach(function (p) { keys[p.r + ':' + p.c] = 1; });
      U.qsa('#gridHost .seat').forEach(function (el) {
        if (keys[el.getAttribute('data-r') + ':' + el.getAttribute('data-c')]) el.classList.add('is-cellsel');
      });
      return;
    }
    const key = multiSel.kind === 'row' ? 'data-r' : 'data-c';
    const want = String(multiSel.kind === 'row' ? multiSel.r : multiSel.c);
    U.qsa('#gridHost .seat').forEach(function (el) {
      if (el.getAttribute(key) !== want) return;
      el.classList.add(multiSel.kind === 'row' ? 'is-rowsel' : 'is-colsel');
    });
  }

  function setMultiSel(next) { multiSel = next || null; paintMultiSel(); }

  function clearMultiSel() { if (multiSel) setMultiSel(null); }

  /** 拉框选中一块（cells 是 [{r,c}]，只要座位格）；selected 为 0 时直接清空 */
  function setRectSel(cells, opts) {
    const n = (cells || []).length;
    if (!n) { clearMultiSel(); return 0; }
    setMultiSel({ kind: 'rect', cells: cells.slice(), anchor: (opts && opts.anchor) || cells[0] });
    if (!(opts && opts.silent)) {
      U.toast('已选中 ' + n + ' 个座位：拖其中任意一格就是整块一起走（按住 Shift 拖是两块互换）', 'ok');
    }
    return n;
  }

  function selRow(r) {
    const cls = App.getCls();
    if (!cls) return;
    const count = G.seatCols(cls).filter(function (c) {
      const cc = G.cellAt(cls, r, c);
      return cc && cc.type === 'seat' && cc.studentId;
    }).length;
    setMultiSel({ kind: 'row', r: r });
    U.toast('已选中第 ' + (r + 1) + ' 排（' + count + ' 人）：拖这一排里的任意一格就是整排一起走', 'ok');
  }

  function selCol(c) {
    const cls = App.getCls();
    if (!cls) return;
    let count = 0;
    for (let r = 0; r < cls.rows; r++) {
      const cc = G.cellAt(cls, r, c);
      if (cc && cc.type === 'seat' && cc.studentId) count++;
    }
    setMultiSel({ kind: 'col', c: c });
    U.toast('已选中第 ' + G.ordinalOf(cls, c) + ' 列（' + count + ' 人）：拖这一列里的任意一格就是整列一起走', 'ok');
  }

  /* ============================== 规则 ============================== */
  function applyRule(ruleId, opts) {
    const cls = App.getCls();
    const p = App.rules.preset(ruleId);
    const total = G.seatedCount(cls);
    if (!total) { U.toast('座位还是空的，先安排学生', 'error'); return; }

    App.versions.autoBackup('调位前');
    const res = App.store.applyRuleNow(ruleId);
    App.store.setRule(ruleId);
    U.toast(p.name + ' 完成 · ' + (res.moved || 0) + ' 人次移动（可 Ctrl+Z 撤销）', 'ok');
  }

  /* 用一份流程（内置规则流程 or 老师自己录的）做「一键调位」 */
  function applyFlowPick(flow) {
    const cls = App.getCls();
    if (!G.seatedCount(cls)) { U.toast('座位还是空的，先安排学生', 'error'); return; }
    const pre = App.flows.precheck ? App.flows.precheck(flow, cls) : { ok: true };
    if (!pre.ok) {
      U.openModal({
        title: '这条流程现在放不了',
        sub: flow.name,
        body: U.html('div', 'notice is-danger', '现在放不了：' + (pre.reason || '') +
          '<br><br>流程只能在「录制时一样的教室规模」上用；规模变了就用默认规则，或者重新录一份。'),
        foot: (function () {
          const f = U.el('div');
          const b = U.el('button', 'btn btn-accent', '知道了');
          b.type = 'button';
          b.addEventListener('click', function () { U.closeAllModals(); });
          f.appendChild(b);
          return f;
        })()
      });
      return;
    }
    App.flows.replay(flow, { mode: 'all' }).then(function (res) {
      if (res && res.ok) {
        U.toast('流程「' + flow.name + '」完成 · ' + (res.moved || 0) + ' 人换位（可 Ctrl+Z 撤销）', 'ok');
      } else if (res && res.canceled) {
        U.toast('已取消', 'ok');
      } else {
        showFlowAbort(res);
      }
    }, function (err) {
      U.toast('这条流程没放完：' + (err && err.message ? err.message : '未知问题'), 'error');
    });
  }

  /* 工具栏「一键调位」：按当前选中项走（内置规则 or 某份流程） */
  function applyCurrent() {
    const pick = App.store.currentPick();
    if (pick.kind === 'flow') {
      applyFlowPick(pick.flow);
      return;
    }
    applyRule(pick.id);
  }

  function openRuleMenu(anchor) {
    const state = App.store.state;
    const pick = App.store.currentPick();
    const cls = App.getCls();
    const items = [{ heading: '一键调位用哪条' }];
    items.push({ label: '默认规则', icon: '', sub: '四个初始固定套路，任何教室规模都能用' });

    App.rules.PRESETS.forEach(function (p) {
      const on = pick.kind === 'rule' && state.ruleId === p.id;
      items.push({
        label: p.name,
        sub: p.desc,
        icon: on ? '●' : '○',
        active: on,
        onClick: function () { chooseRule(p); }
      });
    });

    const flows = (App.flows && App.flows.list) ? App.flows.list() : [];
    if (flows.length) {
      items.push({ sep: true });
      items.push({ label: '我的流程 / 通用规则', icon: '', sub: '录一段手动换座位，或复制默认规则，以后一键重来' });
      flows.slice(0, 8).forEach(function (f) {
        const on = pick.kind === 'flow' && pick.id === f.id;
        items.push({
          label: f.name,
          sub: (f.steps ? f.steps.length : 0) + ' 步 · ' + (f.spec ? (f.spec.rows + ' 排 × ' + f.spec.seatCols + ' 列 · ' + f.spec.studentCount + ' 人') : '通用规则 · 不限规模') +
            (f.builtin ? ' · 默认规则' : ''),
          icon: on ? '●' : '○',
          active: on,
          onClick: function () { chooseFlow(f); }
        });
      });
      if (flows.length > 8) {
        items.push({ label: '还有 ' + (flows.length - 8) + ' 份，在「流程」抽屉里…', icon: '…', onClick: openFlowsDrawer });
      }
    }

    items.push({ sep: true });
    items.push({
      label: '只选不调',
      icon: '↺',
      sub: '记下这条，下次点「一键调位」再用',
      onClick: function () {
        U.toast('已记下：下次点「一键调位」就用「' + (pick.kind === 'flow' ? pick.flow.name : App.rules.preset(state.ruleId).name) + '」');
      }
    });
    items.push({
      label: '录制一条新流程…',
      icon: '🎬',
      sub: '手动挪一遍，存下来以后一键重来',
      onClick: openFlowsDrawer
    });
    U.openMenu(anchor, items, { alignRight: true });

    function chooseRule(p) {
      const already = pick.kind === 'rule' && state.ruleId === p.id;
      if (already) { applyRule(p.id); return; }
      U.confirm({
        title: '改用「' + p.name + '」并立即调位？',
        message: p.desc + '<br><br>调位前会自动存一份快照。',
        okText: '开始调位'
      }).then(function (ok) { if (ok) applyRule(p.id); });
    }

    function chooseFlow(f) {
      if (pick.kind === 'flow' && pick.id === f.id) { applyFlowPick(f); return; }
      App.store.setFlow(f.id);
      U.confirm({
        title: '用流程「' + f.name + '」调位？',
        message: '这份流程有 ' + (f.steps ? f.steps.length : 0) + ' 步' +
          ((f.builtin || f.kind === 'rule' || !f.spec) ? '（通用规则包，任何教室规模都能用）。' : '，只能用在录制时一样的教室规模。') +
          '<br><br>调位前会自动存一份快照。',
        okText: '开始调位'
      }).then(function (ok) {
        if (ok) applyFlowPick(f);
      });
    }
  }

  /* ============================== 历史抽屉 ============================== */
  function isDrawerOpen() {
    const drawer = U.qs('#versionDrawer');
    return !!drawer && !drawer.hidden;
  }

  // 两个入口按钮的 aria-expanded 要跟着抽屉的开关与当前页签走：
  // 抽屉开着、当前是「流程」页签 → 只有「流程」按钮算展开，反之亦然。
  function syncDrawerAria() {
    const open = isDrawerOpen();
    const hist = U.qs('#btnHistory');
    const flows = U.qs('#btnFlows');
    if (hist) hist.setAttribute('aria-expanded', (open && drawerTab === 'versions') ? 'true' : 'false');
    if (flows) flows.setAttribute('aria-expanded', (open && drawerTab === 'flows') ? 'true' : 'false');
  }

  function openDrawer() {
    const drawer = U.qs('#versionDrawer');
    const backdrop = U.qs('#drawerBackdrop');
    if (!drawer) return;
    App.render.versions();
    drawer.hidden = false;
    if (backdrop) backdrop.hidden = false;
    syncDrawerAria();
    const first = U.qs('.version-card', drawer);
    if (first) first.focus();
  }

  function closeDrawer() {
    const drawer = U.qs('#versionDrawer');
    const backdrop = U.qs('#drawerBackdrop');
    if (!drawer || drawer.hidden) return;
    drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    syncDrawerAria();
    const btn = U.qs('#btnHistory');
    if (btn && document.activeElement && drawer.contains(document.activeElement)) btn.focus();
  }

  function toggleDrawer() {
    if (isDrawerOpen()) closeDrawer();
    else openDrawer();
  }

  /* ============================== 快照 ============================== */
  function saveSnapshotFlow() {
    const current = App.getCls();
    U.promptText({
      title: '存一份快照',
      label: '名称',
      value: App.versions.defaultName(),
      hint: '快照会记下当前名单与全部座位；恢复时先自动备份，恢复后还能再反悔。'
    }).then(function (name) {
      if (!name) return;
      const v = App.versions.save({ name: name });
      if (!v) { U.toast('班级还没载入，先导入名单', 'error'); return; }
      U.toast('已存快照「' + v.name + '」', 'ok');
      if (isDrawerOpen()) App.render.versions();
    });
  }

  function openVersionsAll() {
    const body = U.el('div');
    const list = App.versions.list();
    if (!list.length) {
      body.appendChild(U.html('div', 'notice', '还没有快照。点工具栏「存快照」，或调位时会自动存。'));
    } else {
      const table = U.el('table', 'version-table');
      const head = U.el('tr');
      ['名称', '时间', '人数', '规则', ''].forEach(function (t) {
        head.appendChild(U.el('th', null, t));
      });
      table.appendChild(head);
      list.forEach(function (v) {
        const s = App.versions.summary(v);
        const tr = U.el('tr');
        const tdName = U.el('td', 'name');
        tdName.appendChild(U.el('span', null, v.name));
        if (v.kind === 'auto') {
          const tag = U.el('span', 'vc-tag is-auto', '自动');
          tag.style.marginLeft = '6px';
          tdName.appendChild(tag);
        }
        tr.appendChild(tdName);
        tr.appendChild(U.el('td', null, U.fmtDate(v.createdAt, 'full')));
        tr.appendChild(U.el('td', null, s.seated + ' / ' + s.people + ' 人'));
        tr.appendChild(U.el('td', null, s.rule));
        const tdOps = U.el('td');
        const restoreBtn = U.el('button', 'btn btn-tiny', '恢复');
        restoreBtn.type = 'button';
        restoreBtn.addEventListener('click', function () {
          handle.close();
          restoreFlow(v.id);
        });
        const renameBtn = U.el('button', 'btn btn-tiny', '改名');
        renameBtn.type = 'button';
        renameBtn.style.marginLeft = '4px';
        renameBtn.addEventListener('click', function () {
          U.promptText({ title: '快照改名', label: '名称', value: v.name }).then(function (n) {
            if (!n) return;
            App.versions.rename(v.id, n);
            handle.close();
            openVersionsAll();
          });
        });
        const delBtn = U.el('button', 'btn btn-tiny btn-danger', '删除');
        delBtn.type = 'button';
        delBtn.style.marginLeft = '4px';
        delBtn.addEventListener('click', function () {
          U.confirm({ title: '删除快照「' + v.name + '」？', okText: '删除', danger: true }).then(function (ok) {
            if (!ok) return;
            App.versions.remove(v.id);
            handle.close();
            openVersionsAll();
            U.toast('已删除');
          });
        });
        tdOps.appendChild(restoreBtn);
        tdOps.appendChild(renameBtn);
        tdOps.appendChild(delBtn);
        tr.appendChild(tdOps);
        table.appendChild(tr);
      });
      body.appendChild(table);
      body.appendChild(U.html('div', 'notice', '手动快照上限 50 份，自动备份最多 3 份（调位/导入/恢复前自动生成）。'));
    }
    const foot = U.el('div');
    const closeBtn = U.el('button', 'btn', '关闭');
    closeBtn.type = 'button';
    foot.appendChild(closeBtn);
    const handle = U.openModal({ title: '全部快照', sub: '共 ' + list.length + ' 份', body: body, foot: foot, wide: true });
    closeBtn.addEventListener('click', function () { handle.close(); });
  }

  function restoreFlow(id) {
    const v = App.versions.get(id);
    if (!v) return;
    const s = App.versions.summary(v);
    U.confirm({
      title: '恢复到「' + v.name + '」？',
      message: '会把名单和全部座位换回这份快照的样子（' + s.seated + ' 人入座 / 共 ' + s.people +
        ' 人）。<br>恢复前会自动存一份当前状态，随时能再返回。',
      okText: '恢复'
    }).then(function (ok) {
      if (!ok) return;
      App.versions.restore(id);
      U.toast('已恢复到「' + v.name + '」', 'ok');
    });
  }

  /* ============================== 换位流程（录制 / 回放） ============================== */
  let drawerTab = 'versions';

  /** 抽屉两个页签：快照 / 流程 */
  function setDrawerTab(tab) {
    drawerTab = tab === 'flows' ? 'flows' : 'versions';
    const isFlows = drawerTab === 'flows';
    const tabV = U.qs('#tabVersions');
    const tabF = U.qs('#tabFlows');
    if (tabV) {
      tabV.classList.toggle('is-on', !isFlows);
      tabV.setAttribute('aria-selected', !isFlows ? 'true' : 'false');
    }
    if (tabF) {
      tabF.classList.toggle('is-on', isFlows);
      tabF.setAttribute('aria-selected', isFlows ? 'true' : 'false');
    }
    const listV = U.qs('#versionsList');
    const footV = U.qs('#versionsFoot');
    const paneF = U.qs('#flowsPane');
    const footF = U.qs('#flowsFoot');
    if (listV) listV.hidden = isFlows;
    if (footV) footV.hidden = isFlows;
    if (paneF) paneF.hidden = !isFlows;
    if (footF) footF.hidden = !isFlows;
    const title = U.qs('#drawerTitle');
    if (title) title.textContent = isFlows ? '换位流程' : '历史记录';
    syncDrawerHint();
    syncDrawerAria();
    if (isFlows) App.render.flows();
  }

  /** 抽屉顶上那句「N 份 · 上限 X」跟着当前页签走（快照 / 流程共用一个位置） */
  function syncDrawerHint() {
    const hint = U.qs('#versionsHint');
    if (!hint) return;
    if (drawerTab === 'flows') {
      hint.textContent = App.flows.list().length + ' 份 · 上限 ' + App.flows.MAX_FLOWS;
      return;
    }
    const list = App.versions.list();
    hint.textContent = App.versions.manualCount() + ' 份 · 上限 ' + App.versions.MAX_MANUAL +
      (list.length > App.versions.manualCount() ? ' · 含自动备份' : '');
  }

  function openFlowsDrawer() {
    openDrawer();
    setDrawerTab('flows');
  }

  function isRecordingFlow() { return App.flows.mode() === 'recording'; }
  function isReplayingFlow() { return App.flows.mode() === 'replaying'; }

  /** 录制/回放中不许做会整班替换的操作（导入、换班重置、改排布、载入示例…） */
  function blockIfBusy(what) {
    const mode = App.flows.mode();
    if (mode === 'recording') {
      U.toast('正在录制换位流程，先「停止并保存」或「放弃录制」，再' + what + '。', 'error');
      return true;
    }
    if (mode === 'replaying') {
      U.toast('正在回放流程，等放完再' + what + '。', 'error');
      return true;
    }
    return false;
  }

  /** 底部状态条：录制/回放时一直在，显示进度与可用操作 */
  function renderModeBar() {
    const bar = U.qs('#modeBar');
    if (!bar) return;
    const mode = App.flows.mode();
    if (mode === 'idle') {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.setAttribute('data-mode', mode);
    const title = U.qs('#modeTitle');
    const sub = U.qs('#modeSub');
    const recActs = bar.querySelector('.mode-acts');
    const replayActs = U.qs('#modeActsReplay');
    bar.querySelectorAll('.mode-acts').forEach(function (n) { n.hidden = false; });
    if (mode === 'recording') {
      const st = App.flows.recState();
      if (title) title.textContent = st.paused ? '录制已暂停' : '录制中';
      if (sub) {
        let text = '已记 ' + st.count + ' 步';
        if (st.gap) text += ' · 中间暂停过';
        if (st.beyondStart) text += ' · 已退到起点之前';
        sub.textContent = text;
      }
      if (replayActs) replayActs.hidden = true;
      const undoBtn = U.qs('#btnRecUndo');
      const redoBtn = U.qs('#btnRecRedo');
      const pauseBtn = U.qs('#btnRecPause');
      const clearBtn = U.qs('#btnRecClear');
      if (undoBtn) undoBtn.disabled = !App.store.canUndo();
      if (redoBtn) redoBtn.disabled = !App.store.canRedo();
      if (pauseBtn) pauseBtn.textContent = st.paused ? '继续录制' : '暂停';
      if (clearBtn) clearBtn.disabled = st.count === 0;
    } else {
      if (title) title.textContent = '回放中';
      if (sub) sub.textContent = '可以随时停下来';
      if (recActs) recActs.hidden = true;
      if (replayActs) replayActs.hidden = false;
    }
  }

  function startRecordingFlow() {
    if (App.flows.mode() !== 'idle') {
      U.toast('现在已经在录制或回放流程了。', 'error');
      return;
    }
    const cls = App.getCls();
    if (!cls || !cls.students.length) {
      U.toast('还没有学生名单，先导入或载入名单再录制。', 'error');
      return;
    }
    if (!App.flows.startRecording()) {
      U.toast('没能开始录制，请稍后再试。', 'error');
      return;
    }
    closeDrawer();
    renderModeBar();
    U.toast('开始录制：照平常的习惯拖座位就行，每一步都会记下来。');
  }

  function stopRecordingFlow() {
    const draft = App.flows.stopRecording();
    renderModeBar();
    if (!draft) return;
    openSaveFlowDialog(draft);
  }

  /** 停止后：给流程起个名字、选严格度、保存 */
  function openSaveFlowDialog(draft) {
    const body = U.el('div');
    if (draft.steps.length === 0) {
      body.appendChild(U.html('div', 'notice is-warn',
        '这次一步真正的换位都没记下（拖回原位、只改名、只改固定位都不算），所以存下来也没有用。' +
        '<br>可以「放弃录制」重来一遍。'));
    } else {
      body.appendChild(U.html('div', 'notice',
        '记下了 <b>' + draft.steps.length + ' 步</b>。存好以后，只要教室规模一样，随时可以一键重来。'));
    }
    const nameRow = U.el('div', 'field-row');
    nameRow.appendChild(U.el('label', null, '名称'));
    const nameInput = U.el('input');
    nameInput.type = 'text';
    nameInput.value = draft.name || '';
    nameInput.style.flex = '1';
    nameRow.appendChild(nameInput);
    body.appendChild(nameRow);

    const noteRow = U.el('div', 'field-row');
    noteRow.style.marginTop = '8px';
    noteRow.appendChild(U.el('label', null, '备注'));
    const noteInput = U.el('input');
    noteInput.type = 'text';
    noteInput.placeholder = '比如「考完试按成绩换」「两周一换」';
    noteInput.style.flex = '1';
    noteRow.appendChild(noteInput);
    body.appendChild(noteRow);

    body.appendChild(U.html('div', 'range-hint', '<b>适用严格度</b>：宽松＝只要求排数、座位列数和过道一致（人数可以有出入）；' +
      '严格＝名单也必须完全一样。不合规时不会硬放，会直接说清哪里不一样。'));
    body.appendChild(choice('flowStrict', 'loose', '宽松（推荐）',
      '只查排数 / 座位列数 / 过道；班里换进来一两个新同学也能用。', true));
    body.appendChild(choice('flowStrict', 'strict', '严格',
      '连名单也要一模一样（同样的 48 个人）。', false));

    if (draft.steps.length) {
      const list = U.el('div', 'step-list');
      draft.steps.slice(0, 30).forEach(function (step) {
        const item = U.el('div', 'step-item');
        item.appendChild(U.el('span', 'step-no', '第 ' + step.i + ' 步'));
        item.appendChild(U.el('span', 'step-text', App.flows.describeStep(draft, step)));
        list.appendChild(item);
      });
      body.appendChild(list);
      if (draft.steps.length > 30) {
        body.appendChild(U.html('div', 'range-hint', '（后面还有 ' + (draft.steps.length - 30) + ' 步，保存后可以点开看全部）'));
      }
    }

    const foot = U.el('div');
    const discard = U.el('button', 'btn btn-danger', '放弃录制');
    discard.type = 'button';
    const cancel = U.el('button', 'btn', '取消');
    cancel.type = 'button';
    const saveBtn = U.el('button', 'btn btn-accent', '保存流程');
    saveBtn.type = 'button';
    foot.appendChild(discard);
    foot.appendChild(cancel);
    foot.appendChild(saveBtn);

    const handle = U.openModal({
      title: '把这段换位存成流程？',
      sub: draft.steps.length + ' 步 · ' + draft.spec.rows + ' 排 × ' + draft.spec.seatCols + ' 列 · ' + draft.spec.studentCount + ' 人',
      body: body, foot: foot, wide: true
    });
    cancel.addEventListener('click', function () { handle.close(); openFlowsDrawer(); });
    discard.addEventListener('click', function () {
      handle.close();
      App.flows.cancelRecording();
      renderModeBar();
      U.toast('已放弃这次录制');
    });
    saveBtn.addEventListener('click', function () {
      const name = (nameInput.value || '').trim() || draft.name;
      const strict = (body.querySelector('input[name="flowStrict"]:checked') || {}).value || 'loose';
      draft.name = name;
      draft.note = (noteInput.value || '').trim();
      draft.strictness = strict;
      const saved = App.flows.saveFlow(draft);
      handle.close();
      renderModeBar();
      App.render.flows();
      if (saved) U.toast('已保存流程「' + saved.name + '」', 'ok');
      else U.toast('没能保存，流程步数可能已失效。', 'error');
    });
    nameInput.focus();
  }

  /** 回放前：先校验，再让老师选一键 / 单步 / 从第几步起 */
  function openReplayDialog(flow, opts) {
    if (!flow) return;
    const wantMode = (opts && opts.mode === 'step') ? 'step' : 'all';
    const cls = App.getCls();
    const chk = App.flows.precheck(flow, cls);
    const body = U.el('div');
    const strictText = flow.strictness === 'strict' ? '严格' : '宽松';
    const generic = flow.builtin || flow.kind === 'rule' || !flow.spec || !flow.start;
    if (generic) {
      body.appendChild(U.html('div', 'notice',
        '「' + U.escapeHtml(flow.name) + '」是一份<b>通用规则包</b>（共 <b>' + flow.steps.length +
        '</b> 步）：不限教室规模，也不要求有固定学生，任何班级都能直接用。'));
    } else {
      body.appendChild(U.html('div', 'notice',
        '「' + U.escapeHtml(flow.name) + '」共 <b>' + flow.steps.length + '</b> 步，录制时是 <b>' +
        flow.spec.rows + ' 排 × ' + flow.spec.seatCols + ' 列</b>、<b>' + flow.spec.studentCount + ' 人</b>，' +
        '适用' + strictText + '校验。'));
    }
    if (!chk.ok) {
      body.appendChild(U.html('div', 'notice is-danger', '现在放不了：' + U.escapeHtml(chk.reason)));
      const foot = U.el('div');
      const closeBtn = U.el('button', 'btn', '知道了');
      closeBtn.type = 'button';
      foot.appendChild(closeBtn);
      const h = U.openModal({ title: '这份流程放不了', sub: '不做自动适配', body: body, foot: foot, wide: true });
      closeBtn.addEventListener('click', function () { h.close(); });
      return;
    }
    body.appendChild(U.html('div', 'notice is-ok', generic ? '可以放：直接按规则给现在的座位重新排。' : '规模对得上，可以放。'));
    body.appendChild(U.html('div', 'range-hint', generic
      ? '回放会直接按规则给现在的座位重排一遍（每次结果可能不同）；不依赖录制起点，整体只算 1 步撤销。'
      : '回放会先把座位退回「录制开始时」的样子，再按记下的步骤一步步走 —— 所以每次放出来的结果都一模一样。'));
    body.appendChild(choice('replayMode', 'all', '一键放完', '没有动画，直接到结果；整体只算 1 步撤销。', wantMode === 'all'));
    body.appendChild(choice('replayMode', 'step', '单步演示', '一步一步走，每步都能单独撤销；适合在教室里当同学面前演示。', wantMode === 'step'));
    body.appendChild(U.html('div', 'range-hint', '从第几步开始（默认第 1 步）'));
    const fromInput = U.el('input');
    fromInput.type = 'number';
    fromInput.min = '1';
    fromInput.max = String(flow.steps.length);
    fromInput.value = '1';
    body.appendChild(fromInput);

    const foot = U.el('div');
    const cancel = U.el('button', 'btn', '取消');
    cancel.type = 'button';
    const exportBtn = U.el('button', 'btn', '导出这份流程');
    exportBtn.type = 'button';
    const go = U.el('button', 'btn btn-accent', '开始回放');
    go.type = 'button';
    foot.appendChild(exportBtn);
    foot.appendChild(cancel);
    foot.appendChild(go);
    const handle = U.openModal({
      title: '回放「' + flow.name + '」', sub: generic ? '通用规则 · 不限教室规模' : (chk.ok ? '规模校验通过' : '规模对不上'),
      body: body, foot: foot, wide: true
    });
    cancel.addEventListener('click', function () { handle.close(); });
    exportBtn.addEventListener('click', function () {
      App.flows.exportFlow(flow).then(function (res) { reportSaved(res, '换位流程'); },
        function (err) { reportSaveFailed(err); });
    });
    go.addEventListener('click', function () {
      const mode = (body.querySelector('input[name="replayMode"]:checked') || {}).value || 'all';
      let from = parseInt(fromInput.value, 10);
      if (!(from > 0)) from = 1;
      if (from > flow.steps.length) from = flow.steps.length;
      handle.close();
      closeDrawer();
      replayNow(flow, { mode: mode, from: from });
    });
  }

  function replayNow(flow, opts) {
    if (App.flows.mode() !== 'idle') {
      U.toast('现在已经在录制或回放流程了。', 'error');
      return;
    }
    renderModeBar();
    U.toast('开始回放「' + flow.name + '」');
    App.flows.replay(flow, opts).then(function (res) {
      renderModeBar();
      if (res && res.ok) {
        U.toast('回放完成 · ' + res.moved + ' 步', 'ok');
        return;
      }
      if (res && res.canceled) {
        U.toast('已停止回放');
        return;
      }
      showFlowAbort(res);
    }, function (err) {
      renderModeBar();
      U.toast('回放出错：' + (err && err.message ? err.message : err), 'error');
    });
  }

  /** 回放到一半对不上：说清第几步、哪个位置、现在是谁 */
  function showFlowAbort(res) {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice is-danger',
      '这份流程放到一半停住了，因为座位已经和录制时不一样：'));
    body.appendChild(U.html('div', 'notice', res && res.aborted
      ? U.escapeHtml(res.aborted.reason)
      : U.escapeHtml((res && res.reason) || '原因不明。')));
    body.appendChild(U.html('div', 'range-hint',
      '已经走到这一步的座位保持画布现状（可以 Ctrl+Z 撤回）。' +
      '<br>想照样放的话：先把座位恢复成录制时的样子，或点「回到流程起点」。'));
    const foot = U.el('div');
    const closeBtn = U.el('button', 'btn', '知道了');
    closeBtn.type = 'button';
    foot.appendChild(closeBtn);
    const h = U.openModal({ title: '回放中止', sub: '不会自动适应', body: body, foot: foot, wide: true });
    closeBtn.addEventListener('click', function () { h.close(); });
  }

  function renameFlow(id) {
    const flow = App.flows.get(id);
    if (!flow) return;
    U.promptText({ title: '流程改名', label: '名称', value: flow.name }).then(function (n) {
      if (!n) return;
      App.flows.rename(id, n);
      App.render.flows();
      U.toast('已改名为「' + n + '」');
    });
  }

  function removeFlow(id) {
    const flow = App.flows.get(id);
    if (!flow) return;
    U.confirm({
      title: '删除流程「' + flow.name + '」？',
      message: '只删这份流程记录，座位不受影响。',
      okText: '删除', danger: true
    }).then(function (okdel) {
      if (!okdel) return;
      App.flows.remove(id);
      App.render.flows();
      U.toast('已删除');
    });
  }

  /** 点某份流程卡片：出菜单（回放 / 单步 / 改名 / 复制 / 导出 / 删除） */
  function flowMenu(id, anchor) {
    if (App.flows.isBuiltin && App.flows.isBuiltin(id)) {
      const b = App.flows.builtins().filter(function (x) { return x.id === id; })[0];
      if (!b) return;
      U.openMenu(anchor, [
        { heading: b.name + '（默认规则）' },
        { label: '用这条规则调位', icon: '▶', sub: b.note || '', onClick: function () {
            App.util.confirm({
              title: '用「' + b.name + '」调位？',
              message: '按这条规则给全班重新排一遍。调位前会自动存一份快照，之后可以 Ctrl+Z 撤销。',
              okText: '开始调位'
            }).then(function (ok) { if (ok) App.flows.replay(b, { mode: 'all' }); });
          } },
        { label: '复制成我的流程', icon: '⧉', sub: '复制之后就能改名、删除、导出', onClick: function () {
            const copy = App.flows.saveFlow({
              name: b.name + '（我的）', note: b.note || '', strictness: 'loose',
              spec: null, start: null, steps: [{ kind: 'rule', ruleId: b.ruleId, i: 1 }]
            });
            if (!copy) { U.toast('复制没成功', 'error'); return; }
            App.render.flows();
            U.toast('已复制成「' + copy.name + '」', 'ok');
          } }
      ], { alignRight: true });
      return;
    }
    const flow = App.flows.get(id);
    if (!flow) return;
    const items = [
      { heading: flow.name },
      { label: '一键回放', icon: '▶', sub: flow.steps.length + ' 步，直接到结果', onClick: function () { openReplayDialog(flow, { mode: 'all' }); } },
      { label: '单步演示', icon: '⏯', sub: '一步一步走', onClick: function () { openReplayDialog(flow, { mode: 'step' }); } },
      { label: '预览步骤', icon: '☰', sub: '看看每一步都换了谁', onClick: function () { openFlowSteps(flow); } }
    ];
    if (flow.start) {
      items.push({ label: '回到流程起点', icon: '↺', sub: '把座位退回录制开始时', onClick: function () { resetToStartFlow(flow); } });
    }
    items.push(
      { sep: true },
      { label: '改名', icon: '✎', onClick: function () { renameFlow(id); } },
      { label: '复制一份', icon: '⧉', onClick: function () { App.flows.duplicate(id); App.render.flows(); U.toast('已复制一份'); } },
      { label: '导出这份', icon: '⇩', onClick: function () { App.flows.exportFlow(flow).then(function (res) { reportSaved(res, '换位流程'); }, reportSaveFailed); } },
      { label: '删除', icon: '🗑', danger: true, onClick: function () { removeFlow(id); } }
    );
    U.openMenu(anchor, items, { alignRight: true });
  }

  function openFlowSteps(flow) {
    const body = U.el('div');
    const generic = flow.builtin || flow.kind === 'rule' || !flow.spec || !flow.start;
    body.appendChild(U.html('div', 'range-hint', '共 ' + flow.steps.length + ' 步 · ' +
      (generic ? '通用规则包（不限教室规模）' : ('适用' + (flow.strictness === 'strict' ? '严格' : '宽松') + '校验')) +
      ' · ' + U.fmtDate(flow.createdAt, 'full')));
    const list = U.el('div', 'step-list');
    flow.steps.forEach(function (step) {
      const item = U.el('div', 'step-item');
      item.appendChild(U.el('span', 'step-no', '第 ' + step.i + ' 步'));
      item.appendChild(U.el('span', 'step-text', App.flows.describeStep(flow, step)));
      list.appendChild(item);
    });
    body.appendChild(list);
    const foot = U.el('div');
    const go = U.el('button', 'btn btn-accent', '回放这份');
    go.type = 'button';
    const closeBtn = U.el('button', 'btn', '关闭');
    closeBtn.type = 'button';
    foot.appendChild(closeBtn);
    foot.appendChild(go);
    const h = U.openModal({ title: '「' + flow.name + '」的步骤', sub: flow.steps.length + ' 步', body: body, foot: foot, wide: true });
    closeBtn.addEventListener('click', function () { h.close(); });
    go.addEventListener('click', function () { h.close(); openReplayDialog(flow); });
  }

  function resetToStartFlow(flow) {
    U.confirm({
      title: '把座位退回「录制开始时」？',
      message: '会先把当前座位自动备份一份快照，再退回。之后可以再回放这份流程。',
      okText: '退回去'
    }).then(function (yes) {
      if (!yes) return;
      const okReset = App.flows.resetToStart(flow);
      if (okReset) U.toast('已退回录制起点', 'ok');
      else U.toast('没能退回，先看看是不是录制/回放中。', 'error');
    });
  }

  function importFlowsFile() {
    if (blockIfBusy('导入流程')) return;
    App.util.openPickFile([App.util.pickerType('x.json')], { title: '选择换位流程文件' }).then(function (file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        const res = App.flows.importFromText(String(reader.result || ''));
        App.render.flows();
        if (res.error) { U.toast(res.error, 'error'); return; }
        let text = '导入了 ' + res.added.length + ' 份流程';
        if (res.skipped) text += '（' + res.skipped + ' 份坏文件跳过）';
        U.toast(text, 'ok');
      };
      reader.readAsText(file);
    }, function (err) { U.toast('打不开这个文件：' + (err && err.message ? err.message : err), 'error'); });
  }

  function exportAllFlows() {
    if (!App.flows.list().length) { U.toast('还没有流程可以导出。', 'error'); return; }
    App.flows.exportAll().then(function (res) { reportSaved(res, '全部换位流程'); }, reportSaveFailed);
  }

  /* ============================== 一步挪（批量平移） ============================== */
  /* 常驻在主界面座位表上方的条：改参数就立刻在座位上「预演」，看着座位表点「就这么挪」。
     不再用弹窗 —— 弹窗会挡住座位表，看不到效果。 */
  let shiftBarOpen = false;
  let shiftQuick = null;      // 一次性快捷动作（首尾互换等），点了就执行

  function isShiftBarOpen() { return shiftBarOpen; }

  function shiftBarParams() {
    const kind = (U.qs('#sbKind') || {}).value || 'cols';
    const num = function (id, fallback) {
      const node = U.qs('#' + id);
      const v = node ? parseInt(node.value, 10) : NaN;
      return Number.isFinite(v) && v >= 1 ? v : fallback;
    };
    const cls = App.getCls();
    const maxRows = cls ? cls.rows : 1;
    if (kind === 'rows') {
      const where = (U.qs('#sbWhere') || {}).value || 'shift';
      const rowScope = (U.qs('#sbRowScope') || {}).value || 'all';
      const rowSide = (U.qs('#sbRowSide') || {}).value === '-1' ? -1 : 1;
      const m = Math.min(maxRows, num('sbDist2', 1));
      return {
        kind: 'rows',
        where: where,
        rows: rowScope,
        n: Math.min(maxRows, num('sbRowN2', 1)),
        dist: where === 'shift' || where === 'scroll' ? rowSide * m : m,
        overflow: (U.qs('#sbRowOverflow') || {}).value || 'wrap'
      };
    }
    const side = (U.qs('#sbSide') || {}).value === '-1' ? -1 : 1;
    return {
      kind: 'cols',
      rows: (U.qs('#sbScope') || {}).value || 'all',
      n: Math.min(maxRows, num('sbRowN', 2)),
      dist: side * num('sbDist', 2),
      overflow: (U.qs('#sbOverflow') || {}).value || 'wrap'
    };
  }

  /** 在副本上试一遍：返回 { ok, moved, note, cells } —— cells 是「哪一格会换成谁」 */
  function shiftProbe(p, cls) {
    const base = cls || App.getCls();
    if (!base) return { ok: false, moved: 0, note: '还没有班级', cells: [] };
    const probe = U.clone(base);
    const r = App.shift.opShift(probe, p);
    const cells = [];
    if (r && r.ok) {
      const seatCols = G.seatCols(base);
      for (let rr = 0; rr < base.rows; rr++) {
        for (let i = 0; i < seatCols.length; i++) {
          const c = seatCols[i];
          const a = base.grid[rr] && base.grid[rr][c];
          const b = probe.grid[rr] && probe.grid[rr][c];
          if (!a || !b || a.type !== 'seat' || b.type !== 'seat') continue;
          const before = a.studentId || null;
          const after = b.studentId || null;
          if (before === after) continue;
          const stu = after ? base.students.filter(function (s) { return s.id === after; })[0] : null;
          cells.push({
            r: rr,
            c: c,
            toName: stu ? stu.name : '空位',
            tip: G.seatLabel(base, rr, c) + '：' + (stu ? stu.name : '空') +
              (stu && before ? '（原来 ' + nameOf(base, before) + '）' : '')
          });
        }
      }
    }
    return { ok: !!(r && r.ok), moved: (r && r.moved) || 0, note: (r && r.note) || '', cells: cells };
  }

  function nameOf(cls, sid) {
    const s = cls.students.filter(function (x) { return x.id === sid; })[0];
    return s ? s.name : '';
  }

  function refreshShiftBar() {
    if (!shiftBarOpen) return;
    const kind = (U.qs('#sbKind') || {}).value || 'cols';
    const colsGroup = U.qs('#sbColsGroup');
    const rowsGroup = U.qs('#sbRowsGroup');
    if (colsGroup) colsGroup.hidden = kind !== 'cols';
    if (rowsGroup) rowsGroup.hidden = kind !== 'rows';
    const scope = (U.qs('#sbScope') || {}).value || 'all';
    const rowN = U.qs('#sbRowN');
    if (rowN) rowN.disabled = kind !== 'cols' || scope === 'all';
    const where = (U.qs('#sbWhere') || {}).value || 'shift';
    const rowScopeEl = U.qs('#sbRowScope');
    const rowN2 = U.qs('#sbRowN2');
    const rowSide = U.qs('#sbRowSide');
    const dist2 = U.qs('#sbDist2');
    const rowOverflow = U.qs('#sbRowOverflow');
    const rowScope = (rowScopeEl || {}).value || 'all';
    const isShiftRows = where === 'shift';
    if (rowScopeEl) rowScopeEl.disabled = !isShiftRows;
    if (rowN2) rowN2.disabled = !(isShiftRows || where === 'frontEnd' || where === 'backFront') || (isShiftRows && rowScope === 'all');
    if (rowSide) rowSide.disabled = !(isShiftRows || where === 'scroll');
    if (dist2) dist2.disabled = !(isShiftRows || where === 'scroll');
    if (rowOverflow) rowOverflow.disabled = !isShiftRows;

    const p = shiftQuick || shiftBarParams();
    const probe = shiftProbe(p);
    const note = U.qs('#sbNote');
    if (note) {
      if (!probe.ok) {
        note.textContent = '现在做不了：' + (probe.note || '没有可挪的人');
        note.classList.add('is-warn');
      } else {
        // 快捷动作要给个「这一步到底做什么」的抬头，否则只看到人数不知道是哪种挪法
        note.textContent = (shiftQuick ? App.shift.describe(p) + '：' : '') +
          '会挪动 ' + probe.moved + ' 人' + (probe.note ? '；' + probe.note : '');
        note.classList.remove('is-warn');
      }
    }
    const go = U.qs('#sbGo');
    if (go) {
      go.disabled = !probe.ok || !probe.cells.length;
      go.textContent = shiftQuick ? '就这么' + App.shift.describe(p) : '就这么挪';
    }
    if (App.render.setShiftPreview) App.render.setShiftPreview(probe.cells);
  }

  function openShiftBar() {
    if (isReplayingFlow()) { blockIfBusy('批量平移'); return; }
    const cls = App.getCls();
    if (!cls || !cls.students.length) { U.toast('还没有班级，先导入名单。', 'error'); return; }
    const bar = U.qs('#shiftBar');
    if (!bar) return;
    shiftQuick = null;
    shiftBarOpen = true;
    bar.hidden = false;
    const btn = U.qs('#btnShift');
    if (btn) btn.setAttribute('aria-expanded', 'true');
    // 大屏展示时座位表铺满屏幕，这条会挤掉座位，先退出展示
    if (isPresent()) setPresent(false);
    refreshShiftBar();
  }

  function closeShiftBar() {
    shiftBarOpen = false;
    shiftQuick = null;
    const bar = U.qs('#shiftBar');
    if (bar) bar.hidden = true;
    const btn = U.qs('#btnShift');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    if (App.render.setShiftPreview) App.render.setShiftPreview(null);
  }

  function toggleShiftBar() {
    if (shiftBarOpen) closeShiftBar(); else openShiftBar();
  }

  /** 一次性快捷动作：把参数换成快捷动作，立刻在座位上预演，用户再点「就这么…」 */
  function armShiftQuick(p, el) {
    shiftQuick = p;
    ['sbEdges', 'sbHalves', 'sbSnake'].forEach(function (id) {
      const b = U.qs('#' + id);
      if (!b) return;
      const on = !!(el && b === el);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    refreshShiftBar();
  }

  function applyShiftNow() {
    const p = shiftQuick || shiftBarParams();
    const probe = shiftProbe(p);
    if (!probe.ok || !probe.cells.length) {
      U.toast('现在做不了：' + (probe.note || '这样挪不会改变任何座位'), 'error');
      return false;
    }
    const label = '一步挪 · ' + App.shift.describe(p);
    App.store.mutate(label, function (c) {
      const r = App.shift.opShift(c, p);
      if (!r.ok) throw new Error(r.note || '没有可挪的人');
      return r;
    }, { op: { t: 'shift', params: U.clone(p) } });
    U.toast('已' + App.shift.describe(p) + '（' + probe.moved + ' 人，可 Ctrl+Z 撤销）', 'ok');
    if (isRecordingFlow()) renderModeBar();
    // 条不收起：可以接着再挪一次，边看边挪。
    // 快捷动作（首尾互换 / 上下两半 / 蛇形）保持选中：这样条上的预演始终说的是
    // 「再点一次会变成什么」，不会突然跳回表单参数，让人以为要点别的东西。
    refreshShiftBar();
    return true;
  }

  /** 用户自己动了参数：快捷动作就不再算选中 */
  function clearQuickMark() {
    shiftQuick = null;
    ['sbEdges', 'sbHalves', 'sbSnake'].forEach(function (id) {
      const b = U.qs('#' + id);
      if (!b) return;
      b.classList.remove('is-on');
      b.setAttribute('aria-pressed', 'false');
    });
  }

  function bindShiftBar() {
    const bar = U.qs('#shiftBar');
    if (!bar) return;
    U.on(U.qs('#btnShift'), 'click', toggleShiftBar);
    U.on(U.qs('#sbClose'), 'click', closeShiftBar);
    U.on(U.qs('#sbGo'), 'click', function () { applyShiftNow(); });
    U.on(U.qs('#sbEdges'), 'click', function (e) { armShiftQuick({ kind: 'edges' }, e.currentTarget); });
    U.on(U.qs('#sbHalves'), 'click', function (e) { armShiftQuick({ kind: 'halves' }, e.currentTarget); });
    U.on(U.qs('#sbSnake'), 'click', function (e) {
      const p = shiftBarParams();
      armShiftQuick({ kind: 'snake', rows: p.rows || 'all', n: p.n || 1, dist: Math.abs(p.dist) || 1, overflow: p.overflow || 'wrap' }, e.currentTarget);
    });
    bar.addEventListener('change', function () { clearQuickMark(); refreshShiftBar(); });
    bar.addEventListener('input', function () { clearQuickMark(); refreshShiftBar(); });
  }

  /* 菜单里的入口仍然叫 openShiftPanel，但改成打开这条常驻条 */
  function openShiftPanel() { openShiftBar(); }

  function previewVersion(v) {
    const snap = v.snapshot || {};
    const order = v.ruleId || 'full';
    const body = U.el('div');
    const kv = U.el('dl', 'kv');
    const s = App.versions.summary(v);
    [['时间', U.fmtDate(v.createdAt, 'full')], ['人数', s.people + ' 人'],
     ['入座', s.seated + ' 人'], ['排×列', snap.rows + ' × ' + snap.seatCols],
     ['固定位', s.fixed + ' 个'], ['规则', s.rule]].forEach(function (pair) {
      kv.appendChild(U.el('dt', null, pair[0]));
      kv.appendChild(U.el('dd', null, pair[1]));
    });
    body.appendChild(kv);

    /* 快照按老师视角画：最上面一行是最后一排，最左边那列是最大的列号。 */
    const snapN = snap.seatCols || 0;
    const rowsN = snap.rows || 0;
    const aisleAfter = snap.aisleAfter || [];
    const colsUsed = aisleAfter.length + snapN;
    const gridEl = U.el('div', 'preview-grid');
    gridEl.style.gridTemplateColumns = 'repeat(' + Math.max(1, colsUsed) + ', minmax(0, 1fr))';
    const legend = U.el('div', 'preview-legend', '第 ' + rowsN + ' 排在最上面，最左边是第 ' + snapN + ' 列');
    legend.style.marginBottom = '6px';
    const hook = U.el('div', 'preview-hook', '讲台 / 黑板在这边（下面是老师站的位置）');
    for (let rr = rowsN - 1; rr >= 0; rr--) {
      for (let ord = snapN; ord >= 1; ord--) {
        if (aisleAfter.indexOf(ord) >= 0) {
          gridEl.appendChild(U.el('div', 'pg-cell pg-aisle'));
        }
        const id = snap.grid && snap.grid[rr] ? snap.grid[rr][ord - 1] : null;
        const person = (snap.roster || []).filter(function (x) { return x.id === id; })[0];
        const cell = U.el('div', 'pg-cell' + (person ? '' : ' pg-empty'), person ? person.name : '空');
        if (id && (snap.fixed || []).some(function (f) { return f[0] === rr && f[1] === ord; })) {
          cell.classList.add('pg-fixed');
        }
        gridEl.appendChild(cell);
      }
    }
    const stage = U.el('div', 'preview-stage');
    stage.appendChild(legend);
    stage.appendChild(gridEl);
    stage.appendChild(hook);
    body.appendChild(stage);

    const foot = U.el('div');
    const restoreBtn = U.el('button', 'btn btn-accent', '恢复到这个版本');
    restoreBtn.type = 'button';
    const closeBtn = U.el('button', 'btn', '关闭');
    closeBtn.type = 'button';
    foot.appendChild(closeBtn);
    foot.appendChild(restoreBtn);
    const handle = U.openModal({ title: v.name, sub: '快照预览（按老师视角浏览）', body: body, foot: foot });
    closeBtn.addEventListener('click', function () { handle.close(); });
    restoreBtn.addEventListener('click', function () {
      handle.close();
      restoreFlow(v.id);
    });
  }

  /* ============================== 导入 ============================== */
  let pendingImport = null;

  /** 统一的保存结果提示：另存为对话框 / 浏览器下载 / 用户取消 */
  function reportSaved(res, what) {
    const label = what || '文件';
    if (!res) return;
    if (res.canceled) { U.toast('已取消保存', 'ok'); return; }
    if (res.via === 'picker') U.toast('已保存' + label + '：' + (res.name || ''), 'ok');
    else if (res.via === 'dir') U.toast('已保存' + label + '到数据文件夹：' + (res.name || ''), 'ok');
    else U.toast('已下载' + label + '：' + (res.name || res.filename || '') + '（在浏览器下载列表里）', 'ok');
  }

  function reportSaveFailed(err) {
    console.error(err);
    U.toast('保存失败：' + (err && err.message ? err.message : err), 'error');
  }

  /** 读取用户选的/拖进来的文件并走导入流程。 */
  function importFile(file) {
    if (!file) return;
    if (blockIfBusy('导入名单')) return;
    U.toast('正在读取 ' + file.name + ' …');
    App.excel.parseFile(file).then(function (res) {
      pendingImport = res;
      if (res.kind === 'json') importJsonFlow(res.payload, file.name);
      else openImportDialog(res, file.name);
    }).catch(function (err) {
      console.error(err);
      U.confirm({
        title: '这个文件读不出来',
        message: U.escapeHtml(err.message || String(err)) +
          '<br><br>需要的样式是：一列一个「第N列」标签，下面是学生姓名；或者直接用本工具导出的 Excel。',
        okText: '看导入说明',
        cancelText: '关闭'
      }).then(function (ok) { if (ok) showTemplateHelp(); });
    });
  }

  function pickFileAndImport() {
    const accept = ['.xlsx', '.xls', '.csv', '.json'];
    App.util.openPickFile(accept, { title: '选择座位表文件' }).then(importFile).catch(function (err) {
      console.error(err);
      U.toast('打开文件失败：' + (err && err.message ? err.message : err), 'error');
    });
  }

  /** 把文件直接拖到窗口上也能导入（系统文件对话框不可用时的保底路径）。 */
  function bindDropImport() {
    const hint = U.qs('#dropHint');
    let depth = 0;
    function hasFiles(e) {
      const dt = e.dataTransfer;
      if (!dt) return false;
      const types = dt.types || [];
      for (let i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
      return false;
    }
    function show(on) { if (hint) hint.classList.toggle('is-on', on); }
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      show(true);
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) show(false);
    });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      show(false);
      const files = e.dataTransfer.files;
      if (files && files.length) importFile(files[0]);
    });
  }

  function openImportDialog(parsed, fileName) {
    const body = U.el('div');
    const kv = U.el('dl', 'kv');
    [['文件', fileName || parsed.sheetName], ['学生', parsed.students.length + ' 人'],
     ['规模', parsed.rows + ' 排 × ' + parsed.seatCols + ' 列'],
     ['识别方式', parsed.hasLabels ? '按「第N列」标签对齐' : '按从左到右的顺序对齐']]
      .forEach(function (pair) {
        kv.appendChild(U.el('dt', null, pair[0]));
        kv.appendChild(U.el('dd', null, pair[1]));
      });
    body.appendChild(kv);

    if (parsed.title) {
      body.appendChild(U.html('div', 'notice', '表格标题：' + U.escapeHtml(parsed.title)));
    }
    (parsed.warnings || []).forEach(function (w) {
      body.appendChild(U.html('div', 'notice is-warn', U.escapeHtml(w)));
    });

    body.appendChild(U.html('div', 'menu-label', '第 1 排（靠黑板那排）在哪边'));
    const orientBox = U.el('div');
    const detectedBottom = parsed.orientation === 'bottom';
    orientBox.appendChild(choice('importOrient', 'detected',
      detectedBottom ? '表格最下面那行是第 1 排' : '表格最上面那行是第 1 排',
      parsed.hasLabels
        ? '识别结果：数据贴着「第N列」标签那一侧是第 1 排。'
        : '这张表没有「第N列」标签行，按默认方向对齐。', true));
    orientBox.appendChild(choice('importOrient', 'flip',
      '反过来了，换另一边',
      '如果导入后前后排颠倒，就选这个。也可以导入后用撤销重来。', false));
    body.appendChild(orientBox);

    body.appendChild(U.html('div', 'menu-label', '导入方式'));
    const modeBox = U.el('div');
    modeBox.appendChild(choice('importMode', 'replace', '整班替换（推荐）',
      '用这份 Excel 重建名单和座位。导入前会自动存一份快照，随时能恢复。', true));
    modeBox.appendChild(choice('importMode', 'roster', '只更新名单',
      '保留现在的座位与固定位，只把人名补齐；多出来的人先进未安排区。', false));
    body.appendChild(modeBox);

    body.appendChild(U.html('div', 'menu-label', '分组方式（每组几列，组间留过道）'));
    const groupSel = U.el('select');
    groupSel.id = 'importGroup';
    groupSel.setAttribute('aria-label', '每组几列');
    [['2', '每 2 列一组（默认）'], ['1', '每 1 列一组（单列一组）'], ['3', '每 3 列一组'],
     ['4', '每 4 列一组'], ['all', '整班一组（不设过道）']].forEach(function (pair) {
      const opt = U.el('option', null, pair[1]);
      opt.value = pair[0];
      groupSel.appendChild(opt);
    });
    groupSel.value = '2';
    body.appendChild(groupSel);
    body.appendChild(U.html('div', 'notice',
      '分组方式只在「整班替换」时生效：每 2 列一组时，第 1、2 列是第 1 组，第 3、4 列是第 2 组。「只更新名单」不会改排布。'));

    body.appendChild(U.html('div', 'notice',
      '导入不会自动打固定位（📌）：固定位是老师自己的安排，导完在座位上右键点「固定在此」就行。'));

    const sparseChoice = check('importSparse',
      '没有桌子的位置不要留座位',
      '某一排只有个别位置有人（例如最后一排只有中间几张桌子）时，把该排其余位置当成“没有桌子”。默认不勾：勾了以后这一排多出来的空位就不能坐人了。', false);
    body.appendChild(sparseChoice);

    const foot = U.el('div');
    const cancelBtn = U.el('button', 'btn', '取消');
    cancelBtn.type = 'button';
    const okBtn = U.el('button', 'btn btn-accent', '导入');
    okBtn.type = 'button';
    foot.appendChild(cancelBtn);
    foot.appendChild(okBtn);

    const handle = U.openModal({
      title: '导入座位表',
      sub: '确认一下认出来的结果，再决定怎么落地',
      body: body,
      foot: foot
    });

    cancelBtn.addEventListener('click', function () { handle.close(); });
    okBtn.addEventListener('click', function () {
      const mode = (U.qs('input[name="importMode"]:checked', body) || {}).value || 'replace';
      const flip = ((U.qs('input[name="importOrient"]:checked', body) || {}).value) === 'flip';
      const sparseTrim = !!U.qs('input[name="importSparse"]:checked', body);
      const groupVal = groupSel.value;
      const groupSize = groupVal === 'all' ? parsed.seatCols : (parseInt(groupVal, 10) || 2);
      handle.close();
      try {
        const res = App.excel.applyImport(parsed, mode, {
          defaultFixed: false, flip: flip, sparseTrim: sparseTrim, groupSize: groupSize
        });
        if (mode === 'roster') {
          U.toast('名单导入完成：新增 ' + res.added + ' 人，已存在 ' + res.skipped + ' 人', 'ok');
        } else {
          U.toast('已导入整班：' + res.students + ' 人 / ' + res.rows + ' 排 × ' + res.seatCols + ' 列', 'ok');
        }
        App.store.setView('teacher');
      } catch (err) {
        console.error(err);
        U.toast('导入失败：' + (err.message || err), 'error');
      }
    });
  }

  function importJsonFlow(payload, fileName) {
    const cls = payload.current || {};
    const when = payload.savedAt ? U.fmtDate(payload.savedAt, 'full') : '未知时间';
    U.confirm({
      title: '导入备份文件？',
      message: '文件：' + U.escapeHtml(fileName || '') + '<br>班级：' + U.escapeHtml(cls.name || '—') +
        '<br>人数：' + ((cls.students || []).length) + ' 人<br>保存时间：' + when +
        '<br>快照：' + ((payload.versions || []).length) + ' 份<br><br>导入会覆盖当前数据（当前状态会先自动备份）。',
      okText: '导入'
    }).then(function (ok) {
      if (!ok) return;
      App.versions.autoBackup('导入备份前');
      App.store.init(payload, 'json');
      App.store.saveNow();
      U.toast('备份已导入', 'ok');
    });
  }

  function choice(name, value, title, desc, checked, danger) {
    const label = U.el('label', 'choice' + (checked ? ' is-on' : '') + (danger ? ' is-danger' : ''));
    const input = U.el('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    input.checked = !!checked;
    input.addEventListener('change', function () {
      const scope = label.parentNode;
      U.qsa('.choice', scope).forEach(function (n) { n.classList.remove('is-on'); });
      label.classList.add('is-on');
    });
    label.appendChild(input);
    const text = U.el('div');
    text.appendChild(U.el('div', 'ch-title', title));
    text.appendChild(U.el('div', 'ch-desc', desc));
    label.appendChild(text);
    return label;
  }

  /** 多选项（checkbox 样式，和 choice 长得一样） */
  function check(name, title, desc, checked) {
    const label = U.el('label', 'choice' + (checked ? ' is-on' : ''));
    const input = U.el('input');
    input.type = 'checkbox';
    input.name = name;
    input.value = 'on';
    input.checked = !!checked;
    input.addEventListener('change', function () {
      label.classList.toggle('is-on', input.checked);
    });
    label.appendChild(input);
    const text = U.el('div');
    text.appendChild(U.el('div', 'ch-title', title));
    if (desc) text.appendChild(U.el('div', 'ch-desc', desc));
    label.appendChild(text);
    return label;
  }

  /* ============================== 导出 ============================== */
  function openExportDialog() {
    const cls = App.getCls();
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '导出的 Excel 会带底色与边框，和学校现在用的一样：能直接打出来贴墙。'));

    body.appendChild(U.html('div', 'menu-label', '视角'));
    const viewBox = U.el('div');
    viewBox.appendChild(choice('expView', 'teacher', '老师视角（默认）',
      '第 1 列在右边、第 1 排在下面，和你贴墙上的那张一样。', true));
    viewBox.appendChild(choice('expView', 'student', '学生视角',
      '第 1 列在左边、第 1 排在上面，适合发给学生看。', false));
    body.appendChild(viewBox);

    body.appendChild(U.html('div', 'menu-label', '附加内容'));
    body.appendChild(check('expRoster', '附一张「名单」工作表',
      '姓名、座位、固定、锁定四列，方便核对。', true));

    const foot = U.el('div');
    const jsonBtn = U.el('button', 'btn', '导出 JSON 备份');
    jsonBtn.type = 'button';
    const printBtn = U.el('button', 'btn', '打印预览');
    printBtn.type = 'button';
    const cancelBtn = U.el('button', 'btn', '取消');
    cancelBtn.type = 'button';
    const okBtn = U.el('button', 'btn btn-accent', '导出 Excel');
    okBtn.type = 'button';
    foot.appendChild(jsonBtn);
    foot.appendChild(printBtn);
    foot.appendChild(cancelBtn);
    foot.appendChild(okBtn);

    const handle = U.openModal({
      title: '导出座位表',
      sub: cls.name + ' · ' + G.seatedCount(cls) + '/' + G.seatCapacity(cls) + ' 已入座',
      body: body,
      foot: foot
    });

    cancelBtn.addEventListener('click', function () { handle.close(); });
    jsonBtn.addEventListener('click', function () {
      App.excel.exportJson().then(function (res) { reportSaved(res, ' JSON 备份'); }, reportSaveFailed);
    });
    printBtn.addEventListener('click', function () {
      const view = (U.qs('input[name="expView"]:checked', body) || {}).value || 'teacher';
      handle.close();
      // 打印预览跟着弹窗里选的视角走（否则会出现「写着学生视角、讲台却在下面」）
      doPrint(view);
    });
    okBtn.addEventListener('click', function () {
      const view = (U.qs('input[name="expView"]:checked', body) || {}).value || 'teacher';
      const roster = !!U.qs('input[name="expRoster"]:checked', body);
      handle.close();
      App.excel.exportXlsx({ view: view, includeRoster: roster })
        .then(function (res) { reportSaved(res, ' Excel'); }, reportSaveFailed);
    });
  }

  /* ============================== 打印 ============================== */
  function ensurePrintHead(view) {
    const cls = App.getCls();
    let head = U.qs('.print-head');
    if (!head) {
      head = U.el('div', 'print-head');
      const stage = U.qs('#stage');
      if (stage) stage.insertBefore(head, stage.firstChild);
    }
    // 每次都重写，避免上一次打印留下的「老师视角」文字挂在学生视角的表上
    const v = view || App.store.state.view;
    head.innerHTML = U.escapeHtml(cls.name + ' 座位表') +
      '<span class="ph-sub">' + U.escapeHtml(G.seatedCount(cls) + '/' + G.seatCapacity(cls) +
      ' 人 · ' + U.fmtDate(Date.now(), 'day') + ' · ' +
      (v === 'teacher' ? '老师视角（讲台在下）' : '学生视角（讲台在上）')) + '</span>';
    return head;
  }

  function doPrint(view) {
    const prev = App.store.state.view;
    ensurePrintHead(view);
    // 打印用选中的视角，打完把屏幕上的视角还原（老师视角看的还是老师视角）
    if (view !== prev) App.store.setView(view);
    setTimeout(function () {
      try { global.print(); } catch (e) {}
      if (view !== prev) App.store.setView(prev);
    }, 60);
  }

  /* ============================== 清理 ============================== */
  function openCleanupMenu(anchor) {
    if (blockIfBusy('清理数据')) return;
    const cls = App.getCls();
    U.openMenu(anchor, [
      { heading: '清理数据' },
      {
        label: '清空座位（人留着）',
        icon: '🧹',
        sub: '所有人回到未安排区，名单不动',
        onClick: function () {
          const n = G.seatedCount(cls);
          if (!n) { U.toast('座位本来就是空的'); return; }
          U.confirm({
            title: '清空座位？',
            message: '把 ' + n + ' 名学生全部移回名单，座位空出来，名单和设置都保留。可以撤销。',
            okText: '清空座位', danger: true
          }).then(function (ok) {
            if (!ok) return;
            App.store.clearAllSeats();
            U.toast('已清空座位');
          });
        }
      },
      {
        label: '换班重置（清名单 + 座位）',
        icon: '👥',
        sub: '保留班级设置与历史快照',
        onClick: function () {
          U.confirm({
            title: '换班重置？',
            message: '会清掉全部学生与座位（快照保留，随时能恢复）。适合带完一届换新班。',
            okText: '重置名单与座位', danger: true
          }).then(function (ok) {
            if (!ok) return;
            App.versions.autoBackup('换班重置前');
            App.store.clearRoster();
            U.toast('已重置，可以开始导入新班级');
          });
        }
      },
      {
        label: '解绑并重置（清缓存）',
        icon: '⚠',
        danger: true,
        sub: '同时断开数据文件夹',
        onClick: function () {
          U.confirm({
            title: '解绑并重置全部数据？',
            message: '会删除本机缓存、断开数据文件夹、清空快照。此操作不可撤销，建议先「导出 JSON 备份」。',
            okText: '继续', danger: true
          }).then(function (ok) {
            if (!ok) return;
            U.confirm({
              title: '真的确定？',
              message: '这是最后一次确认：本机缓存与绑定关系都会清空。',
              okText: '确定清空', danger: true
            }).then(function (ok2) {
              if (!ok2) return;
              App.storage.clearLocal();
              App.storage.unbindDir().then(function () {
                App.store.init(null, 'new');
                App.store.saveNow();
                U.toast('已重置，回到空白班级');
                refreshBanner();
              });
            });
          });
        }
      }
    ], { alignRight: true });
  }

  /* ============================== 班级设置 ============================== */
  function openGridSettings() {
    if (blockIfBusy('改排布')) return;
    const cls = App.getCls();
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '按学校的实际排布设置。改动会尽量保住现有座位：同排同列的人留在原处，多出来的人回到名单。'));

    const fieldRows = U.el('div', 'field');
    fieldRows.appendChild(U.el('label', null, '排数（靠黑板那一排是第 1 排）'));
    const inputRows = U.el('input');
    inputRows.type = 'number';
    inputRows.min = '1';
    inputRows.max = '14';
    inputRows.value = String(cls.rows);
    fieldRows.appendChild(inputRows);
    body.appendChild(fieldRows);

    const fieldCols = U.el('div', 'field');
    fieldCols.appendChild(U.el('label', null, '每排座位数（不含过道）'));
    const inputCols = U.el('input');
    inputCols.type = 'number';
    inputCols.min = '1';
    inputCols.max = '16';
    inputCols.value = String(G.seatCols(cls).length);
    fieldCols.appendChild(inputCols);
    body.appendChild(fieldCols);

    const fieldAisle = U.el('div', 'field');
    fieldAisle.appendChild(U.el('label', null, '分组方式（每几列一组，组间留过道）'));
    const sel = U.el('select');
    [['2', '每 2 列一组（默认）'], ['1', '每 1 列一组（单列一组）'],
     ['3', '每 3 列一组'], ['4', '每 4 列一组'], ['all', '整班一组（不设过道）']]
      .forEach(function (pair) {
        const opt = U.el('option', null, pair[1]);
        opt.value = pair[0];
        sel.appendChild(opt);
      });
    const curGroup = cls.groupSize || G.inferGroupSize(cls.aisleAfter, G.seatCols(cls).length);
    sel.value = curGroup >= G.seatCols(cls).length ? 'all' : String(curGroup || 2);
    fieldAisle.appendChild(sel);
    body.appendChild(fieldAisle);

    const foot = U.el('div');
    const cancelBtn = U.el('button', 'btn', '取消');
    cancelBtn.type = 'button';
    const okBtn = U.el('button', 'btn btn-accent', '应用');
    okBtn.type = 'button';
    foot.appendChild(cancelBtn);
    foot.appendChild(okBtn);

    const handle = U.openModal({ title: '班级排布', sub: '当前 ' + cls.rows + ' 排 × ' + G.seatCols(cls).length + ' 列', body: body, foot: foot });
    cancelBtn.addEventListener('click', function () { handle.close(); });
    okBtn.addEventListener('click', function () {
      const rows = Math.max(1, Math.min(14, parseInt(inputRows.value, 10) || cls.rows));
      const seatCols = Math.max(1, Math.min(16, parseInt(inputCols.value, 10) || 8));
      const groupSize = sel.value === 'all' ? seatCols : Math.max(1, Math.min(seatCols, parseInt(sel.value, 10) || 2));
      const aisleAfter = groupSize < seatCols ? G.defaultAislesCustom(seatCols, groupSize) : [];
      handle.close();
      App.versions.autoBackup('改排布前');
      App.store.mutate('调整排布 ' + rows + '×' + seatCols, function (c) {
        G.rebuild(c, { rows: rows, seatCols: seatCols, aisleAfter: aisleAfter, groupSize: groupSize });
      });
      U.toast('已调整为 ' + rows + ' 排 × ' + seatCols + ' 列', 'ok');
    });
  }

  /* ============================== 数据文件夹 ============================== */
  function bindDirFlow() {
    App.storage.bindDir().then(function (ok) {
      if (!ok) return;
      U.toast('已绑定文件夹「' + (App.storage.state.dirName || 'data') + '」', 'ok');
      App.storage.readDirPayload().then(function (payload) {
        if (!payload) { App.store.saveNow(); refreshBanner(); return; }
        if (payload.savedAt && payload.current) {
          U.confirm({
            title: '这个文件夹里已经有数据',
            message: '保存时间 ' + U.fmtDate(payload.savedAt, 'full') + '，班级「' +
              U.escapeHtml(payload.current.name || '') + '」，' + ((payload.current.students || []).length) +
              ' 人。<br><br>要载入这份数据，还是用当前屏幕上的覆盖它？',
            okText: '载入文件夹里的', cancelText: '用当前数据覆盖'
          }).then(function (ok) {
            if (ok) {
              App.store.init(payload, 'dir');
              U.toast('已载入文件夹里的数据', 'ok');
            }
            App.store.saveNow();
            refreshBanner();
          });
        } else {
          App.store.saveNow();
          refreshBanner();
        }
      });
    }).catch(function (err) {
      console.error(err);
      U.toast('绑定失败：' + (err.message || err), 'error');
    });
  }

  function reconnectDir() {
    App.storage.reconnect().then(function (ok) {
      if (!ok) return;
      U.toast('已重新连接文件夹', 'ok');
      App.store.saveNow();
      refreshBanner();
    });
  }

  function openDataSettings() {
    const info = App.storage.describe();
    const body = U.el('div');
    const kv = U.el('dl', 'kv');
    [['保存方式', info.mode === 'dir' ? '文件夹 + 本机缓存' : '仅本机缓存'],
     ['文件夹', info.dirName || '未绑定'],
     ['权限', info.permission === 'granted' ? '已授权' : (info.permission === 'prompt' ? '需要重新授权' : '未授权')],
     ['最后保存', info.lastWriteAt ? U.fmtDate(info.lastWriteAt, 'full') : '—'],
     ['数据文件', App.storage.FILES.main + ' / ' + App.storage.FILES.backup]]
      .forEach(function (pair) {
        kv.appendChild(U.el('dt', null, pair[0]));
        kv.appendChild(U.el('dd', null, pair[1]));
      });
    body.appendChild(kv);
    body.appendChild(U.html('div', 'notice',
      '绑定方法：点「绑定文件夹」，选中 school-position 里的 <b>data</b> 目录。<br>' +
      '绑定后每次改动都会写 ' + App.storage.FILES.main + '（旧内容自动滚到 .bak），换电脑把 data 目录一起拷走即可。'));

    const foot = U.el('div');
    const exportBtn = U.el('button', 'btn', '导出 JSON');
    exportBtn.type = 'button';
    const unbindBtn = U.el('button', 'btn btn-danger', '解除绑定');
    unbindBtn.type = 'button';
    const bindBtn = U.el('button', 'btn btn-accent', info.hasHandle ? '重新授权' : '绑定文件夹');
    bindBtn.type = 'button';
    foot.appendChild(exportBtn);
    foot.appendChild(unbindBtn);
    foot.appendChild(bindBtn);

    const handle = U.openModal({ title: '数据保存', sub: App.storage.statusText(), body: body, foot: foot });
    exportBtn.addEventListener('click', function () {
      App.excel.exportJson().then(function (res) { reportSaved(res, ' JSON 备份'); }, reportSaveFailed);
    });
    bindBtn.addEventListener('click', function () {
      handle.close();
      if (info.hasHandle) reconnectDir(); else bindDirFlow();
    });
    unbindBtn.addEventListener('click', function () {
      U.confirm({ title: '解除文件夹绑定？', message: '会停止写 JSON 文件，只保留本机缓存。', okText: '解除', danger: true })
        .then(function (ok) {
          if (!ok) return;
          App.storage.unbindDir().then(function () {
            handle.close();
            U.toast('已解除绑定');
            refreshBanner();
          });
        });
    });
  }

  /** 启动时「本机缓存 vs 文件夹」二选一 */
  function openDataSourceDialog(localPayload, dirPayload) {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '这个页面既有本机缓存，也有文件夹里的数据，两者不一样。选一份继续（不会删除另一份）。'));

    function card(title, payload, value) {
      const c = U.el('div', 'choice');
      const input = U.el('input');
      input.type = 'radio';
      input.name = 'dataSource';
      input.value = value;
      input.checked = value === 'local';
      c.appendChild(input);
      const text = U.el('div');
      text.appendChild(U.el('div', 'ch-title', title));
      const cls = (payload && payload.current) || {};
      text.appendChild(U.el('div', 'ch-desc',
        '保存时间 ' + (payload && payload.savedAt ? U.fmtDate(payload.savedAt, 'full') : '未知') +
        ' · 班级 ' + (cls.name || '—') + ' · ' + ((cls.students || []).length) + ' 人 · 快照 ' +
        ((payload && payload.versions || []).length) + ' 份'));
      c.appendChild(text);
      c.addEventListener('click', function () {
        U.qsa('.choice', body).forEach(function (n) { n.classList.remove('is-on'); });
        c.classList.add('is-on');
        input.checked = true;
      });
      return c;
    }
    body.appendChild(card('用本机缓存里的座位', localPayload, 'local'));
    body.appendChild(card('用数据文件夹里的座位', dirPayload, 'dir'));

    const foot = U.el('div');
    const okBtn = U.el('button', 'btn btn-accent', '用这一份');
    okBtn.type = 'button';
    foot.appendChild(okBtn);
    const handle = U.openModal({ title: '选一份数据继续', sub: '两份数据的保存时间不同', body: body, foot: foot });
    okBtn.addEventListener('click', function () {
      const pick = (U.qs('input[name="dataSource"]:checked', body) || {}).value || 'local';
      handle.close();
      const payload = pick === 'dir' ? dirPayload : localPayload;
      App.store.init(payload, pick === 'dir' ? 'dir' : 'cache');
      App.store.saveNow();
    });
  }

  /* ============================== 更多菜单 ============================== */
  // 桌面版（打包成 exe 双击运行）才会多出来的一项：直接退出程序
  let desktopMode = false;

  function quitDesktop() {
    U.confirm({
      title: '退出程序？',
      message: '会关掉后台的小服务。座位数据不受影响（本机缓存和数据文件夹都会留着），下次双击图标继续用。',
      okText: '退出',
      danger: true
    }).then(function (yes) {
      if (!yes) return;
      U.desktopQuit().then(function () {
        U.toast('程序已退出，这个标签页可以关掉了', 'ok', 5000);
      });
    });
  }

  /* 使用教程（漫游式引导）：真正的内容在 src/tour.js，这里只做入口与兜底 */
  function startTour(from) {
    if (!App.tour || !App.tour.start) { U.toast('教程没加载起来，刷新页面再试', 'error'); return; }
    App.tour.start(typeof from === 'number' ? from : 0);
  }

  function openMoreMenu(anchor) {
    const items = [
      { heading: '更多' },
      {
        label: (App.anim && App.anim.enabled()) ? '关闭换位动画' : '打开换位动画',
        icon: '✨',
        sub: '换位时名字飞过去，看得清谁去了哪',
        onClick: function () {
          const on = App.anim ? App.anim.toggle() : false;
          U.toast(on ? '换位动画已打开' : '换位动画已关闭（换位结果立刻显示）', 'ok');
        }
      },
      { label: '班级排布（排数 / 座位数 / 分组）', icon: '▦', onClick: function () { openGridSettings(); } },
      { label: '数据保存位置', icon: '💾', onClick: function () { openDataSettings(); } },
      { label: '导出 JSON 备份', icon: '⬇', onClick: function () { App.excel.exportJson().then(function (res) { reportSaved(res, ' JSON 备份'); }, reportSaveFailed); } },
      { label: '导入模板长什么样', icon: '📄', onClick: function () { showTemplateHelp(); } },
      { sep: true },
      { label: '清理数据…', icon: '🧹', onClick: function () { openCleanupMenu(anchor); } },
      { sep: true },
      { label: '使用教程', icon: '🧭', sub: '四步看完常用操作', onClick: function () { startTour(); } },
      { label: '键盘快捷键', icon: '⌨', onClick: function () { showShortcutHelp(); } },
      { label: '关于', icon: 'ⓘ', onClick: function () { showAbout(); } }
    ];
    if (desktopMode) {
      items.push({ sep: true });
      items.push({ label: '退出程序（关掉后台服务）', icon: '⏻', danger: true, onClick: function () { quitDesktop(); } });
    }
    U.openMenu(anchor, items, { alignRight: true });
  }


  function showTemplateHelp() {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '导入认的是「人」，不是格子。两种表都能用：<br>' +
      '① 学校现用表：一行一个「第N列」标签，标签上一行是第1排（正着放也行、倒着放也行，会按标签对齐）；<br>' +
      '② 本工具导出的表：直接再导入即可。'));
    body.appendChild(U.html('div', 'notice is-ok',
      '小技巧：Excel 里只写名字最省事，过道不用画。导入时可以选「每 2 列一组」或「每 1 列一组」，以后也能在「班级排布」里改。'));
    const foot = U.el('div');
    const dl = U.el('button', 'btn', '下载导入模板');
    dl.type = 'button';
    const close = U.el('button', 'btn btn-accent', '知道了');
    close.type = 'button';
    foot.appendChild(dl);
    foot.appendChild(close);
    const handle = U.openModal({ title: 'Excel 该怎么摆', body: body, foot: foot, wide: true });
    close.addEventListener('click', function () { handle.close(); });
    dl.addEventListener('click', function () {
      const cls = App.getCls();
      const bytes = App.xlsxwrite.build({ name: '导入模板', sheets: [buildTemplateSheet(cls)] });
      App.util.saveFile(App.xlsxwrite.toBlob(bytes), '导入模板.xlsx')
        .then(function (res) { reportSaved(res, '模板'); }, reportSaveFailed);
    });
  }

  function buildTemplateSheet(cls) {
    const rows = [];
    rows.push({ h: 30, cells: [{ v: '班级座位表（示例：把名字换成学生的即可）', s: 'title' }] });
    const seatCols = Math.max(2, G.seatCols(cls).length || 8);
    for (let r = 1; r <= 4; r++) {
      const cells = [];
      for (let i = 1; i <= seatCols; i++) {
        cells.push({ v: (r === 1 && i === 1) ? '张小明' : ((r === 1 && i === 2) ? '李小红' : ''), s: r === 1 && i <= 2 ? 'seat' : 'empty' });
      }
      rows.push({ h: 28, cells: cells });
    }
    const labelCells = [];
    for (let i = 1; i <= seatCols; i++) labelCells.push({ v: '第' + i + '列', s: 'label' });
    rows.push({ h: 22, cells: labelCells });
    rows.push({ h: 24, cells: [{ v: '标签在下方时：最下面那行是第 1 排（靠黑板）；标签在上方时，最上面那行是第 1 排。', s: 'note' }] });
    const cols = [];
    for (let i = 0; i < seatCols; i++) cols.push(11);
    return {
      name: '导入模板',
      cols: cols,
      rows: rows,
      merges: ['A1:' + App.xlsxwrite.colName(seatCols) + '1'],
      landscape: true
    };
  }

  function showShortcutHelp() {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '<b>Ctrl+Z</b> 撤销　<b>Ctrl+Y</b> / <b>Ctrl+Shift+Z</b> 重做<br>' +
      '<b>Ctrl+S</b> 存快照（不会弹保存对话框）<br>' +
      '<b>Esc</b> 关掉菜单/弹窗<br>' +
      '鼠标拖名字到座位 = 换座；触摸屏长按名字 0.2 秒再拖<br>' +
      '点座位 = 固定 / 锁定 / 改名 / 移回名单'));
    const foot = U.el('div');
    const close = U.el('button', 'btn btn-accent', '知道了');
    close.type = 'button';
    foot.appendChild(close);
    const handle = U.openModal({ title: '怎么用最省事', body: body, foot: foot });
    close.addEventListener('click', function () { handle.close(); });
  }

  function showAbout() {
    const body = U.el('div');
    body.appendChild(U.html('div', 'notice',
      '班级座位表 · 单文件离线版（v0.4）<br>' +
      '双击 index.html 就能用，不联网、不上传任何学生信息。<br>' +
      '数据存在本机浏览器缓存；绑定 data 目录后会额外写 ' + App.storage.FILES.main + '。'));
    body.appendChild(U.html('div', 'notice',
      'Excel 读取：SheetJS（vendor/xlsx.full.min.js，Apache-2.0）<br>' +
      '其它逻辑全部在本项目 src/ 里，可以随便改。'));
    const foot = U.el('div');
    const close = U.el('button', 'btn btn-accent', '知道了');
    close.type = 'button';
    foot.appendChild(close);
    const handle = U.openModal({ title: '关于', body: body, foot: foot });
    close.addEventListener('click', function () { handle.close(); });
  }

  /* ============================== 载入示例 ============================== */
  function loadSeed() {
    if (blockIfBusy('载入示例班级')) return;
    const seed = global.SEAT_SEED;
    if (!seed) { U.toast('示例数据没加载', 'error'); return; }
    const apply = function () {
      const cls = G.makeClassroom({
        name: seed.name,
        rows: seed.rows,
        seatCols: seed.seatCols,
        aisleAfter: seed.aisleAfter
      });
      cls.students = seed.students.map(function (s, i) {
        return { id: 'seed-' + i, name: s.name, gender: 'unknown', locked: false, tags: [] };
      });
      for (let r = 0; r < cls.rows; r++) {
        for (let c = 0; c < cls.cols; c++) {
          const cc = G.cellAt(cls, r, c);
          if (cc && cc.type === 'seat') { cc.studentId = null; cc.fixed = false; }
        }
      }
      (seed.cells || []).forEach(function (cell) {
        const c = G.colOfOrdinal(cls, cell.ord);
        if (c < 0) return;
        const cc = G.cellAt(cls, cell.r, c);
        const stu = cell.i != null ? cls.students[cell.i]
          : cls.students.filter(function (s) { return s.name === cell.name; })[0];
        if (cc && cc.type === 'seat' && stu) cc.studentId = stu.id;
      });
      // 无桌的格子（示例班级最后一排只有中间几个座位）
      (seed.blocked || []).forEach(function (b) {
        const c = G.colOfOrdinal(cls, b.ord);
        const cc = G.cellAt(cls, b.r, c);
        if (cc && cc.type === 'seat') { cc.type = 'blocked'; cc.studentId = null; cc.fixed = false; }
      });
      (seed.fixed || []).forEach(function (f) {
        const c = G.colOfOrdinal(cls, f.ord);
        const cc = G.cellAt(cls, f.r, c);
        if (cc && cc.type === 'seat') cc.fixed = true;
      });
      G.normalize(cls);
      App.store.replaceClassroom(cls, '载入示例班级');
      U.toast('已载入示例：' + seed.name, 'ok');
    };
    if (App.getCls().students.length) {
      U.confirm({ title: '载入示例班级？', message: '会替换当前名单与座位（可撤销）。', okText: '载入' })
        .then(function (ok) { if (ok) apply(); });
    } else {
      apply();
    }
  }

  /* ============================== 绑定事件 ============================== */
  function bindToolbar() {
    const cls = App.getCls();
    bindDropImport();

    // 探一下是不是桌面版（exe 起的本地服务），决定「更多」菜单里要不要给「退出程序」
    U.desktopPing().then(function (v) { desktopMode = v; });

    const nameNode = U.qs('#className');
    U.on(nameNode, 'click', function () {
      U.promptText({ title: '班级名称', label: '显示在标题和导出的表上', value: App.getCls().name })
        .then(function (v) { if (v) App.store.setClassName(v); });
    });

    U.on(U.qs('#viewSwitch'), 'click', function (e) {
      const btn = e.target.closest('button[data-view]');
      if (!btn) return;
      App.store.setView(btn.getAttribute('data-view'));
    });

    U.on(U.qs('#btnRule'), 'click', function () { applyCurrent(); });
    U.on(U.qs('#btnRuleMenu'), 'click', function (e) { openRuleMenu(e.currentTarget); });
    U.on(U.qs('#btnImport'), 'click', pickFileAndImport);
    U.on(U.qs('#btnExport'), 'click', openExportDialog);
    U.on(U.qs('#btnUndo'), 'click', undoFlow);
    U.on(U.qs('#btnRedo'), 'click', redoFlow);
    U.on(U.qs('#btnFlows'), 'click', function () {
      if (isDrawerOpen() && drawerTab === 'flows') closeDrawer();
      else openFlowsDrawer();
    });
    U.on(U.qs('#btnHistory'), 'click', function () {
      if (isDrawerOpen() && drawerTab === 'versions') closeDrawer();
      else { setDrawerTab('versions'); openDrawer(); }
    });
    U.on(U.qs('#btnDrawerClose'), 'click', closeDrawer);
    U.on(U.qs('#drawerBackdrop'), 'click', closeDrawer);
    U.on(U.qs('#btnDrawerSave'), 'click', saveSnapshotFlow);
    U.on(U.qs('#tabVersions'), 'click', function () { setDrawerTab('versions'); });
    U.on(U.qs('#tabFlows'), 'click', function () { setDrawerTab('flows'); });
    U.on(U.qs('#btnStartRecord'), 'click', startRecordingFlow);
    U.on(U.qs('#btnRecStop'), 'click', stopRecordingFlow);
    U.on(U.qs('#btnRecCancel'), 'click', function () {
      U.confirm({
        title: '放弃这次录制？',
        message: '已经记下的 ' + App.flows.recState().count + ' 步会被丢掉。座位不动。',
        okText: '放弃', danger: true
      }).then(function (yes) {
        if (!yes) return;
        App.flows.cancelRecording();
        renderModeBar();
        U.toast('已放弃录制');
      });
    });
    U.on(U.qs('#btnRecPause'), 'click', function () {
      const st = App.flows.recState();
      App.flows.pauseRecording(!st.paused);
      renderModeBar();
      U.toast(st.paused ? '已继续录制' : '已暂停：现在改的座位不进流程');
    });
    U.on(U.qs('#btnRecUndo'), 'click', function () {
      if (App.flows.undoStep()) { renderModeBar(); }
    });
    U.on(U.qs('#btnRecRedo'), 'click', function () {
      if (App.flows.redoStep()) { renderModeBar(); }
    });
    U.on(U.qs('#btnRecClear'), 'click', function () {
      U.confirm({
        title: '清空重录？',
        message: '已记的步骤会清空，座位会退回「录制开始时」的样子，起点不变。',
        okText: '清空重录'
      }).then(function (yes) {
        if (!yes) return;
        App.flows.clearRecording();
        renderModeBar();
        U.toast('已清空，座位回到录制起点');
      });
    });
    U.on(U.qs('#btnReplayAbort'), 'click', function () {
      App.flows.abortReplay();
      U.toast('正在停下…');
    });
    U.on(U.qs('#btnFlowsImport'), 'click', importFlowsFile);
    U.on(U.qs('#btnFlowsExportAll'), 'click', exportAllFlows);
    U.on(U.qs('#btnPresent'), 'click', function () { togglePresent(); });
    bindShiftBar();
    U.on(U.qs('#btnMore'), 'click', function (e) { openMoreMenu(e.currentTarget); });
    U.on(U.qs('#btnTour'), 'click', function () { startTour(); });

    // 大屏展示时窗口尺寸变了要重新算字号
    let presentResize = null;
    global.addEventListener('resize', function () {
      if (!isPresent()) return;
      if (presentResize) global.clearTimeout(presentResize);
      presentResize = global.setTimeout(function () { App.render.all(); }, 120);
    });
    // 用系统方式退出全屏（Esc / F11）时，把大屏模式也一起收起来
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && isPresent()) setPresent(false);
    });
    U.on(U.qs('#btnAddStudent'), 'click', function () {
      U.promptText({
        title: '添加学生',
        label: '姓名（可用逗号一次加多个）',
        placeholder: '例如：张小明, 李小红',
        hint: '新加的人会先坐进空位；座位满了就留在未安排区。'
      }).then(function (v) {
        if (!v) return;
        const names = v.split(/[,，、]+/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (names.length === 1) {
          const s = App.store.addStudent(names[0]);
          if (s) U.toast('已添加 ' + s.name, 'ok');
        } else {
          App.store.addStudents(names);
          U.toast('已添加 ' + names.length + ' 人', 'ok');
        }
      });
    });

    let searchTimer = null;
    U.on(U.qs('#search'), 'input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { App.render.roster(); }, 120);
    });

    U.on(U.qs('#btnVersionsAll'), 'click', openVersionsAll);
    U.on(U.qs('#versionsList'), 'click', function (e) {
      const card = e.target.closest('.version-card');
      if (!card) return;
      const v = App.versions.get(card.getAttribute('data-id'));
      if (v) previewVersion(v);
    });
    U.on(U.qs('#flowsList'), 'click', function (e) {
      const card = e.target.closest('.flow-card');
      if (!card) return;
      flowMenu(card.getAttribute('data-id'), card);
    });

    U.on(U.qs('#bannerClose'), 'click', hideBanner);

    // 空态按钮（会被反复重建，用委托）
    const stage = U.qs('#stage');
    U.on(stage, 'click', function (e) {
      const target = e.target;
      if (!target || !target.id) return;
      if (target.id === 'emptyImport') pickFileAndImport();
      else if (target.id === 'emptySeed') loadSeed();
    });

    U.on(U.qs('#stage'), 'click', function (e) {
      const target = e.target;
      if (!target) return;
      if (target.classList && target.classList.contains('blocked')) {
        const r = +target.getAttribute('data-r');
        const c = +target.getAttribute('data-c');
        if (!isNaN(r) && !isNaN(c)) openNoDeskMenu(r, c, target);
        return;
      }
      if (target === e.currentTarget || target.id === 'gridHost') App.store.clearSelection();
    });

    // 侧栏菜单：点空白收起
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') U.closeMenu();
    });
  }

  function undoFlow() {
    if (!App.store.canUndo()) { U.toast('没有可撤销的操作'); return; }
    const label = App.store.undo();
    U.toast('已撤销：' + label);
  }

  function redoFlow() {
    if (!App.store.canRedo()) { U.toast('没有可重做的操作'); return; }
    const label = App.store.redo();
    U.toast('已重做：' + label);
  }

  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      // Esc：先关弹窗/菜单（由 util 处理），再关历史抽屉，都没有时才退出大屏展示
      if (e.key === 'Escape' && !U.hasOpenModal()) {
        if (U.menuOpen()) return;
        if (isDrawerOpen()) { closeDrawer(); return; }
        if (isShiftBarOpen()) { closeShiftBar(); return; }
        if (multiSel) { clearMultiSel(); return; }
        if (isPresent()) { setPresent(false); return; }
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (U.hasOpenModal()) return;
        e.preventDefault();
        undoFlow();
      } else if ((key === 'y') || (key === 'z' && e.shiftKey)) {
        if (U.hasOpenModal()) return;
        e.preventDefault();
        redoFlow();
      } else if (key === 's') {
        e.preventDefault();
        if (U.hasOpenModal()) return;
        saveSnapshotFlow();
      }
    });
  }

  // ---------- 大屏展示：整张座位表铺满屏幕，教室里给同学看 ----------
  function isPresent() {
    return !!(App.store.state && App.store.state.present);
  }

  function syncPresentButton() {
    const btn = U.qs('#btnPresent');
    if (!btn) return;
    const on = isPresent();
    btn.textContent = on ? '退出大屏' : '大屏展示';
    btn.classList.toggle('btn-accent', on);
    btn.title = on
      ? '退出大屏展示（Esc）'
      : '大屏展示：整张座位表铺满屏幕，方便教室里给同学看（Esc 退出）';
  }

  function setPresent(on) {
    const next = !!on;
    if (next) closeDrawer();
    App.store.setPresent(next);
    syncPresentButton();
    // 顺手申请真·全屏；浏览器拒绝也没关系，页面本身已经铺满了
    try {
      if (next && !document.fullscreenElement && document.documentElement.requestFullscreen) {
        const p = document.documentElement.requestFullscreen();
        if (p && p.catch) p.catch(function () {});
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        const p = document.exitFullscreen();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (err) { /* 全屏不成功就只铺满页面 */ }
  }

  function togglePresent() {
    setPresent(!isPresent());
  }

  function afterChange() {
    const cls = App.getCls();
    if (cls && !cls.students.length && !U.hasOpenModal()) { /* 空态由 render 处理 */ }
    syncPresentButton();
    renderModeBar();
    // 座位变了（撤销/撤销/拖拽）时，一步挪的预演要按新座位重算
    if (shiftBarOpen) refreshShiftBar();
    // 整排/整列选中的高亮是「这一次拖拽用」的，座位一变就取消，免得指着旧的一排
    if (multiSel) { multiSel = null; paintMultiSel(); }
  }

  App.ui = {
    showBanner: showBanner,
    hideBanner: hideBanner,
    refreshBanner: refreshBanner,
    openSeatMenu: openSeatMenu,
    multiSel: multiSelState, setMultiSel: setMultiSel, clearMultiSel: clearMultiSel,
    setRectSel: setRectSel,
    selRow: selRow, selCol: selCol,
    openEmptySeatMenu: openEmptySeatMenu,
    openStudentMenu: openStudentMenu,
    openRuleMenu: openRuleMenu,
    applyRule: applyRule, applyCurrent: applyCurrent, applyFlowPick: applyFlowPick, openRuleMenu: openRuleMenu,
    openExportDialog: openExportDialog,
    openImportDialog: openImportDialog,
    pickFileAndImport: pickFileAndImport,
    importFile: importFile,
    bindDropImport: bindDropImport,
    togglePresent: togglePresent,
    setPresent: setPresent,
    isPresent: isPresent,
    saveSnapshotFlow: saveSnapshotFlow,
    openVersionsAll: openVersionsAll,
    setDrawerTab: setDrawerTab,
    syncDrawerHint: syncDrawerHint,
    openFlowsDrawer: openFlowsDrawer,
    renderModeBar: renderModeBar,
    startRecordingFlow: startRecordingFlow,
    stopRecordingFlow: stopRecordingFlow,
    openSaveFlowDialog: openSaveFlowDialog,
    openReplayDialog: openReplayDialog,
    replayNow: replayNow,
    showFlowAbort: showFlowAbort,
    openFlowSteps: openFlowSteps,
    resetToStartFlow: resetToStartFlow,
    openShiftPanel: openShiftPanel,
    openShiftBar: openShiftBar,
    closeShiftBar: closeShiftBar,
    toggleShiftBar: toggleShiftBar,
    isShiftBarOpen: isShiftBarOpen,
    refreshShiftBar: refreshShiftBar,
    applyShiftNow: applyShiftNow,
    flowMenu: flowMenu,
    importFlowsFile: importFlowsFile,
    exportAllFlows: exportAllFlows,
    isRecordingFlow: isRecordingFlow,
    isReplayingFlow: isReplayingFlow,
    blockIfBusy: blockIfBusy,
    openDrawer: openDrawer,
    closeDrawer: closeDrawer,
    toggleDrawer: toggleDrawer,
    isDrawerOpen: isDrawerOpen,
    openGridSettings: openGridSettings,
    openDataSettings: openDataSettings,
    openDataSourceDialog: openDataSourceDialog,
    openCleanupMenu: openCleanupMenu,
    openMoreMenu: openMoreMenu,
    showTemplateHelp: showTemplateHelp,
    showShortcutHelp: showShortcutHelp, startTour: startTour,
    showAbout: showAbout,
    setCellType: setCellType,
    openNoDeskMenu: openNoDeskMenu,
    loadSeed: loadSeed,
    doPrint: doPrint,
    bindToolbar: bindToolbar,
    bindKeys: bindKeys,
    afterChange: afterChange,
    renameFlow: renameFlow,
    removeFlow: removeFlow
  };
})(window);
