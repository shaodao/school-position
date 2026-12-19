/* 使用教程：漫游式引导（一步步高亮界面上的按钮，配一段说明） */
(function (global) {
  const App = (global.App = global.App || {});
  const U = App.util;
  const KEY = 'seat.v1.tour';

  const STEPS = [
    {
      target: '#stage',
      title: '这是班级座位表',
      text: '上面是讲台/黑板，每一格是一位同学。右边那一列是还没安排座位的人。' +
        '想换座位，直接把名字拖到目标位置就行 —— 具体怎么拖，下面几步会讲。'
    },
    {
      target: '#gridHost',
      title: '拖一个人：整排顺延',
      text: '把 A 拖到 B 的位置，B 以及后面的人会顺势让一格，最边上那位绕回 A 原来的位置（一排人整体转了一圈）。' +
        '拖的时候名字卡片会预告「↓ 顺延」的结果。'
    },
    {
      target: '#gridHost',
      title: '按住 Shift：两人互换 / 拉框整块挪',
      text: '按住 Shift 拖 = 两个人对调。空白处按住拖动可以拉一个框，框住的座位会整块一起走（默认顺延，按住 Shift 就是两块互换）。' +
        '选了整排/整列：Shift + 点座位选整排，Alt + 点座位选整列。'
    },
    {
      target: '#btnRule',
      title: '一键调位',
      text: '按当前规则整班调一次（前后 + 左右等）。点右边的小三角 ▾ 可以改用别的内置规则，' +
        '或者用你自己录好的换位流程。'
    },
    {
      target: '#btnShift',
      title: '一步挪：整片平移',
      text: '点它会在座位表上方出现一条参数条，能整排/整列地平移、三步快捷动作；' +
        '座位格上会实时标出「会换成谁」，边看边挪，挪完还可以接着挪。'
    },
    {
      target: '#btnImport',
      title: '导入学校的 Excel',
      text: '直接选学校的座位表文件（也可以把文件拖到窗口里）。导入前会先给摘要，' +
        '认错了方向可以选「反过来了」；不会自动给你打固定位。'
    },
    {
      target: '#btnExport',
      title: '导出与打印',
      text: '导出带底色边框的 Excel（可直接打印贴墙），可选老师视角/学生视角；' +
        '也可以先「打印预览」，抬头会写明是哪个视角。'
    },
    {
      target: '#btnFlows',
      title: '流程：录一遍，以后一键重来',
      text: '点「开始录制」，然后照平常的习惯拖座位 —— 每一步都会记下来。停止后存成一份流程，' +
        '以后同一个教室规模可以一键放完，也能单步演示。'
    },
    {
      target: '#btnHistory',
      title: '历史：快照与撤销',
      text: '一键调位、导入、回放之前都会自动存一份快照；这里能看到历史记录、预览、恢复。' +
        '误操作也可以直接 Ctrl+Z。'
    },
    {
      target: '#btnPresent',
      title: '大屏展示',
      text: '投影给全班看：整张座位表铺满屏幕、名字变大、不滚动，仍然能拖。按 Esc 退出。'
    },
    {
      target: '#btnMore',
      title: '更多',
      text: '班级排布（排数/列数/分组）、数据保存位置、导出的备份、清理数据和快捷键都在这里；使用教程就是工具栏上的「?」按钮。'
    }
  ];

  let idx = -1;
  let spot = null;
  let card = null;
  let opened = false;

  function seen() {
    try { return global.localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  function markSeen() {
    try { global.localStorage.setItem(KEY, '1'); } catch (e) {}
  }

  function ensureNodes() {
    if (spot) return;
    spot = U.el('div', 'tour-spot');
    spot.hidden = true;
    card = U.el('div', 'tour-card');
    card.hidden = true;
    global.document.body.appendChild(spot);
    global.document.body.appendChild(card);
  }

  function clearAll() {
    if (spot) { spot.hidden = true; spot.style.cssText = ''; }
    if (card) { card.hidden = true; card.innerHTML = ''; }
  }

  function targetOf(step) {
    const node = U.qs(step.target);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    return { node: node, rect: rect };
  }

  /* 找一个当前能看见的步骤（按钮被收起来时自动跳过） */
  function nextVisible(from, dir) {
    let i = from;
    for (let guard = 0; guard < STEPS.length; guard++) {
      if (i < 0 || i >= STEPS.length) return -1;
      if (targetOf(STEPS[i])) return i;
      i += dir;
    }
    return -1;
  }

  function placeCard(rect) {
    const vw = global.innerWidth;
    const vh = global.innerHeight;
    const w = Math.min(360, vw - 24);
    card.style.width = w + 'px';
    card.style.left = '';
    card.style.top = '';
    card.style.right = '';
    card.style.bottom = '';
    let left = Math.min(Math.max(12, rect.left + rect.width / 2 - w / 2), vw - w - 12);
    let top = rect.bottom + 14;
    const measured = card.offsetHeight || 150;
    if (top + measured > vh - 12) top = Math.max(12, rect.top - measured - 14);
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(top) + 'px';
  }

  function render() {
    ensureNodes();
    const step = STEPS[idx];
    const t = targetOf(step);
    if (!t) { go(idx + 1); return; }

    const pad = 8;
    spot.hidden = false;
    spot.style.left = Math.round(t.rect.left - pad) + 'px';
    spot.style.top = Math.round(t.rect.top - pad) + 'px';
    spot.style.width = Math.round(t.rect.width + pad * 2) + 'px';
    spot.style.height = Math.round(t.rect.height + pad * 2) + 'px';

    card.hidden = false;
    card.innerHTML = '';
    const head = U.el('div', 'tour-head');
    const count = U.el('span', 'tour-count', (idx + 1) + ' / ' + STEPS.length);
    head.appendChild(U.el('div', 'tour-title', step.title));
    head.appendChild(count);
    card.appendChild(head);
    card.appendChild(U.html('div', 'tour-text', step.text));

    const foot = U.el('div', 'tour-foot');
    const skip = U.el('button', 'btn btn-sm', '跳过');
    skip.type = 'button';
    skip.addEventListener('click', function () { stop(); });
    const prev = U.el('button', 'btn btn-sm', '上一步');
    prev.type = 'button';
    prev.disabled = idx === 0;
    prev.addEventListener('click', function () { go(idx - 1); });
    const next = U.el('button', 'btn btn-sm btn-accent', idx === STEPS.length - 1 ? '完成' : '下一步');
    next.type = 'button';
    next.addEventListener('click', function () {
      if (idx === STEPS.length - 1) stop(); else go(idx + 1);
    });
    foot.appendChild(skip);
    foot.appendChild(prev);
    foot.appendChild(next);
    card.appendChild(foot);

    placeCard(t.rect);
    next.focus && next.focus();
  }

  function go(i) {
    const at = nextVisible(i, i >= idx ? 1 : -1);
    if (at < 0) { stop(); return; }
    idx = at;
    render();
  }

  function start(i) {
    if (opened) stop();
    // 先收掉会挡视线的浮层
    try {
      if (App.util.hasOpenModal && App.util.hasOpenModal()) App.util.closeAllModals();
      if (App.util.closeMenu) App.util.closeMenu();
    } catch (e) {}
    if (App.ui) {
      if (App.ui.isPresent && App.ui.isPresent()) App.ui.setPresent(false);
      if (App.ui.isShiftBarOpen && App.ui.isShiftBarOpen()) App.ui.closeShiftBar();
      if (App.ui.isDrawerOpen && App.ui.isDrawerOpen()) App.ui.closeDrawer();
    }
    opened = true;
    idx = -1;
    markSeen();
    global.addEventListener('resize', render);
    global.addEventListener('scroll', render, true);
    global.document.addEventListener('keydown', onKey, true);
    go(typeof i === 'number' ? i : 0);
  }

  function stop() {
    if (!opened) { clearAll(); return; }
    opened = false;
    idx = -1;
    clearAll();
    global.removeEventListener('resize', render);
    global.removeEventListener('scroll', render, true);
    global.document.removeEventListener('keydown', onKey, true);
  }

  function onKey(e) {
    if (!opened) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); return; }
    if (e.key === 'ArrowRight' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      if (idx === STEPS.length - 1) stop(); else go(idx + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault(); e.stopPropagation();
      if (idx > 0) go(idx - 1);
    }
  }

  function isOpen() { return opened; }

  App.tour = {
    STEPS: STEPS,
    start: start,
    stop: stop,
    go: go,
    isOpen: isOpen,
    seen: seen,
    steps: function () { return STEPS.map(function (s, i) { return { i: i, title: s.title, target: s.target }; }); }
  };
})(window);
