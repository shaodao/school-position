/* dnd.js —— 拖拽换座。Pointer Events，鼠标 5px 起步、触摸长按 200ms，
   一次拖动只产生一条撤销记录，拖完立刻落盘。 */
(function (global) {
  'use strict';
  const App = global.App;
  const U = App.util;
  const G = App.grid;

  const MOUSE_THRESHOLD = 5;
  const TOUCH_LONGPRESS = 200;
  const TOUCH_SLOP = 12;

  let drag = null;
  let pendingClick = null;   // 空座位按下时记一笔，松手没移动就当点击
  let pressedEl = null;      // 按下即「抬起」的那个元素（座位或名单项），给拖拽一个即时中间态
  let marquee = null;        // 在座位表空白处按下时拉的那个框

  /* ------------------------------ 拉框多选 ------------------------------ */

  function gridHostOf(node) {
    while (node && node !== document.body) {
      if (node.id === 'gridHost') return node;
      node = node.parentNode;
    }
    return null;
  }

  function marqueeBox(m) {
    return {
      left: Math.min(m.x0, m.x1), top: Math.min(m.y0, m.y1),
      right: Math.max(m.x0, m.x1), bottom: Math.max(m.y0, m.y1)
    };
  }

  /** 框住了哪些座位（只看座位格：过道、没有桌子的格子不算） */
  function marqueeCells(m) {
    const box = marqueeBox(m);
    const cls = App.getCls();
    const out = [];
    if (!cls) return out;
    U.qsa('#gridHost .seat').forEach(function (el) {
      const r = +el.getAttribute('data-r');
      const c = +el.getAttribute('data-c');
      const cc = G.cellAt(cls, r, c);
      if (!cc || cc.type !== 'seat') return;
      const rc = el.getBoundingClientRect();
      const cx = rc.left + rc.width / 2;
      const cy = rc.top + rc.height / 2;
      if (cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom) out.push({ r: r, c: c });
    });
    return out;
  }

  function paintMarquee(m) {
    const box = marqueeBox(m);
    if (!m.el) {
      m.el = U.el('div', 'marquee');
      m.el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(m.el);
    }
    m.el.style.left = box.left + 'px';
    m.el.style.top = box.top + 'px';
    m.el.style.width = (box.right - box.left) + 'px';
    m.el.style.height = (box.bottom - box.top) + 'px';
    App.ui.setRectSel(marqueeCells(m), { silent: true });
  }

  function onMarqueeMove(e) {
    if (!marquee) return;
    e.preventDefault();
    marquee.x1 = e.clientX;
    marquee.y1 = e.clientY;
    paintMarquee(marquee);
  }

  function endMarquee(e, cancelled) {
    if (!marquee) return;
    const m = marquee;
    marquee = null;
    document.removeEventListener('pointermove', onMarqueeMove);
    document.removeEventListener('pointerup', onMarqueeUp);
    document.removeEventListener('pointercancel', onMarqueeCancel);
    if (m.el && m.el.parentNode) m.el.parentNode.removeChild(m.el);
    document.body.style.cursor = '';
    const box = marqueeBox(m);
    const small = (box.right - box.left) < 8 && (box.bottom - box.top) < 8;
    if (cancelled || small) { App.ui.clearMultiSel(); return; }
    const cells = marqueeCells(m);
    if (!cells.length) { App.ui.clearMultiSel(); U.toast('框里没有座位', 'error'); return; }
    App.ui.setRectSel(cells, { anchor: cells[0] });
  }

  function onMarqueeUp(e) { endMarquee(e, false); }
  function onMarqueeCancel(e) { endMarquee(e, true); }

  function startMarquee(e) {
    App.util.closeMenu();
    App.ui.clearMultiSel();
    marquee = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, el: null };
    document.body.style.cursor = 'crosshair';
    document.addEventListener('pointermove', onMarqueeMove, { passive: false });
    document.addEventListener('pointerup', onMarqueeUp);
    document.addEventListener('pointercancel', onMarqueeCancel);
    e.preventDefault();
  }

  function findSeatEl(node) {
    while (node && node !== document.body) {
      if (node.classList && node.classList.contains('seat')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function findRosterEl(node) {
    while (node && node !== document.body) {
      if (node.classList && node.classList.contains('roster-item')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function isRosterZone(node) {
    while (node && node !== document.body) {
      if (node.id === 'rosterScroll' || node.id === 'sidebar') return true;
      node = node.parentNode;
    }
    return false;
  }

  function startDrag(e, source) {
    pendingClick = null;
    const cls = App.getCls();
    const seatEl0 = (source.type === 'seat' || source.type === 'empty') ? source.el : null;
    // 多选：拖「已选中那一排/列」里的任意一格 = 整排（整列）一起走
    if (seatEl0 && App.ui && App.ui.multiSel) {
      const ms = App.ui.multiSel();
      if (ms) {
        const r = +seatEl0.getAttribute('data-r');
        const c = +seatEl0.getAttribute('data-c');
        if (ms.kind === 'rect' && (ms.cells || []).some(function (p) { return p.r === r && p.c === c; })) {
          source = { type: 'rect', cells: ms.cells.slice(), anchor: { r: r, c: c }, el: seatEl0 };
        } else if (ms.kind === 'row' && ms.r === r) source = { type: 'row', r: r, el: seatEl0 };
        else if (ms.kind === 'col' && ms.c === c) source = { type: 'col', c: c, el: seatEl0 };
      }
    }
    if (source.el) { pressedEl = source.el; source.el.classList.add('is-press'); }
    const seatEl = (source.type === 'seat' || source.type === 'empty') ? source.el : null;
    const sid = source.type === 'seat'
      ? (G.studentAt(cls, +seatEl.getAttribute('data-r'), +seatEl.getAttribute('data-c')) || {}).id
      : (source.type === 'roster' ? source.el.getAttribute('data-id') : null);
    // 空座位也要能拖：把「空位」拖到某个同学身上 = 这位同学搬到这个空位
    if (source.type !== 'empty' && source.type !== 'row' && source.type !== 'col'
        && source.type !== 'rect' && !sid) return;
    // 按住 Shift 是互换；默认是顺延（把这一串人往后让一格，最末位绕回原处）
    const mode = e.shiftKey ? 'swap' : 'insert';

    drag = {
      sid: sid,
      source: source,
      mode: mode,
      isEmpty: source.type === 'empty',
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      pointerType: e.pointerType || 'mouse',
      timer: null,
      ghost: null,
      target: null,
      overRoster: false
    };

    const stu = sid ? G.studentById(cls, sid) : null;
    if (source.type === 'row') {
      drag.name = '第 ' + (source.r + 1) + ' 排';
      drag.isMulti = true;
    } else if (source.type === 'col') {
      drag.name = '第 ' + G.ordinalOf(cls, source.c) + ' 列';
      drag.isMulti = true;
    } else if (source.type === 'rect') {
      const span = G.blockSpan(cls, source.cells);
      drag.name = span.rows + ' 排 × ' + span.cols + ' 座';
      drag.isMulti = true;
    } else {
      drag.name = drag.isEmpty ? '空位' : (stu ? stu.name : '');
    }

    if (drag.pointerType !== 'mouse') {
      drag.timer = setTimeout(function () {
        if (!drag) return;
        activateDrag(e);
      }, TOUCH_LONGPRESS);
    }

    document.addEventListener('pointermove', onMove, { passive: false });
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
  }

  function activateDrag(e) {
    if (!drag || drag.active) return;
    drag.active = true;
    if (pressedEl) { pressedEl.classList.remove('is-press'); pressedEl = null; }
    if (drag.timer) { clearTimeout(drag.timer); drag.timer = null; }

    const ghost = U.el('div', 'drag-ghost', drag.name);
    ghost.id = 'dragGhost';
    drag.ghost = ghost;
    document.body.appendChild(ghost);
    drag.source.el.classList.add('is-dragging');

    document.body.style.cursor = 'grabbing';
    if (drag.pointerType !== 'mouse' && navigator.vibrate) {
      try { navigator.vibrate(8); } catch (err) { /* 忽略 */ }
    }
    moveGhost(e);
  }

  function moveGhost(e) {
    if (!drag || !drag.ghost) return;
    drag.ghost.style.left = e.clientX + 'px';
    drag.ghost.style.top = e.clientY + 'px';
  }

  function clearTarget() {
    if (drag && drag.target) {
      drag.target.classList.remove('is-target');
      drag.target = null;
    }
    if (drag) clearRowColTarget();
    if (drag && drag.ghost) labelGhost(null);
  }

  /** 幽灵上预告结果：互换写「⇄」、顺延写「↓」，让人在松手前就知道会怎么动 */
  function labelGhost(hoverCell, hr, hc) {
    if (!drag || !drag.ghost) return;
    const cls = App.getCls();
    const swap = drag.mode === 'swap';
    if (drag.source.type === 'row') {
      drag.ghost.textContent = hoverCell
        ? (swap ? drag.name + ' ⇄ 第 ' + (hr + 1) + ' 排'
                : drag.name + ' ↓ 第 ' + (hr + 1) + ' 排（顺延）')
        : drag.name;
      return;
    }
    if (drag.source.type === 'col') {
      drag.ghost.textContent = hoverCell
        ? (swap ? drag.name + ' ⇄ 第 ' + G.ordinalOf(cls, hc) + ' 列'
                : drag.name + ' ↓ 第 ' + G.ordinalOf(cls, hc) + ' 列（顺延）')
        : drag.name;
      return;
    }
    if (drag.source.type === 'rect') {
      if (!hoverCell) { drag.ghost.textContent = drag.name; return; }
      const to = '第 ' + (hr + 1) + ' 排 · 第 ' + G.ordinalOf(cls, hc) + ' 列';
      drag.ghost.textContent = drag.name + (swap ? ' ⇄ ' : ' ↓ ') + to;
      return;
    }
    const occupant = hoverCell ? G.studentById(cls, hoverCell.studentId) : null;
    if (drag.isEmpty) {
      drag.ghost.textContent = occupant ? '空位 ⇄ ' + occupant.name : '空位';
      return;
    }
    if (!hoverCell) { drag.ghost.textContent = drag.name; return; }
    if (!occupant) { drag.ghost.textContent = drag.name + ' → 空位'; return; }
    drag.ghost.textContent = drag.name + (swap ? ' ⇄ ' : ' ↓ ') + occupant.name;
  }

  /** 整排/整列拖拽时，把目标那一排（列）整片点亮，比只亮一格更好认 */
  function markRowColTarget(r, c) {
    const wanted = drag.source.type === 'row' ? ['data-r', String(r)] : ['data-c', String(c)];
    U.qsa('#gridHost .seat').forEach(function (el) {
      if (el === drag.source.el) return;
      if (el.getAttribute(wanted[0]) === wanted[1]) el.classList.add('is-target');
    });
  }

  function clearRowColTarget() {
    U.qsa('#gridHost .seat.is-target').forEach(function (el) { el.classList.remove('is-target'); });
  }

  /** 整块拖拽时，把「这一块会落到哪几格」全部点亮 */
  function markBlockTarget(points, skipEl) {
    points.forEach(function (p) {
      const el = U.qs('#gridHost .seat[data-r="' + p.r + '"][data-c="' + p.c + '"]');
      if (el && el !== skipEl) el.classList.add('is-target');
    });
  }

  function setTarget(node) {
    if (!node) { clearTarget(); return; }
    if (drag.target === node) return;
    clearTarget();
    drag.target = node;
    const r = +node.getAttribute('data-r'), c = +node.getAttribute('data-c');
    const cls = App.getCls();
    if (drag.source.type === 'row' || drag.source.type === 'col') {
      markRowColTarget(r, c);
    } else if (drag.source.type === 'rect') {
      const dr = r - drag.source.anchor.r;
      const dc = G.ordinalOf(cls, c) - G.ordinalOf(cls, drag.source.anchor.c);
      // 斜向拖不拒绝：按主方向（位移大的那个）高亮，和 store.shiftBlock 的落点一致
      const eff = (!dr && !dc) ? { dr: 0, dc: 0 }
        : (Math.abs(dc) >= Math.abs(dr) ? { dr: 0, dc: dc } : { dr: dr, dc: 0 });
      const tg = G.blockTarget(cls, drag.source.cells, eff.dr, eff.dc);
      if (tg) markBlockTarget(tg, drag.source.el);
      else node.classList.add('is-target');
    } else {
      node.classList.add('is-target');
    }
    labelGhost(G.cellAt(cls, r, c), r, c);
  }

  function onMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (!drag.active) {
      if (drag.pointerType !== 'mouse') {
        if (dist > TOUCH_SLOP && drag.timer) { clearTimeout(drag.timer); drag.timer = null; }
        return;
      }
      if (dist < MOUSE_THRESHOLD) return;
      activateDrag(e);
    }

    e.preventDefault();
    moveGhost(e);

    drag.overRoster = false;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const seatEl = findSeatEl(under);
    if (seatEl && seatEl === drag.source.el) {
      clearTarget();                    // 还在自己身上：不点亮，也不显示「自己 ⇄ 自己」
      return;
    }
    if (seatEl) {
      const cls = App.getCls();
      const r = +seatEl.getAttribute('data-r'), c = +seatEl.getAttribute('data-c');
      const cc = G.cellAt(cls, r, c);
      if (cc && cc.type === 'seat') setTarget(seatEl);
      else clearTarget();
    } else if (isRosterZone(under)) {
      clearTarget();
      drag.overRoster = true;
    } else {
      clearTarget();
    }
  }

  function cleanup() {
    if (pressedEl) { if (pressedEl.classList) pressedEl.classList.remove('is-press'); pressedEl = null; }
    if (drag && drag.timer) clearTimeout(drag.timer);
    if (drag && drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
    if (drag && drag.source && drag.source.el) drag.source.el.classList.remove('is-dragging');
    clearTarget();
    document.body.style.cursor = '';
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    drag = null;
  }

  function onUp(e) {
    if (!drag) {
      // 空座位按下时不会进入拖拽（没人可拖），但松手应当打开「空位菜单」
      const pending = pendingClick;
      pendingClick = null;
      cleanup();                                  // 撤掉为这次点击临时挂的监听
      if (pending && Math.abs(e.clientX - pending.x) + Math.abs(e.clientY - pending.y) < 8) {
        const el = findSeatEl(e.target) || pending.el;
        if (el) onClickSeat(el);
      }
      return;
    }
    const wasActive = drag.active;
    const target = drag.target;
    const sid = drag.sid;
    const sourceType = drag.source.type;
    const overRoster = drag.overRoster;
    const isEmpty = drag.isEmpty;
    const srcEl = drag.source.el;
    const srcR = drag.source.r, srcC = drag.source.c;
    const rectCells = drag.source.type === 'rect' ? drag.source.cells : null;
    const rectAnchor = drag.source.type === 'rect' ? drag.source.anchor : null;
    const mode = drag.mode;
    const moved = Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY);
    const clickEl = e.target;

    cleanup();

    if (!wasActive) {
      if (moved >= 6) return;
      if (sourceType === 'seat' || sourceType === 'empty') {
        const el = clickEl && findSeatEl(clickEl);
        if (!el) return;
        const r = +el.getAttribute('data-r'), c = +el.getAttribute('data-c');
        /* Shift + 点 = 选中整排；Alt + 点 = 选中整列；什么都不按 = 打开座位菜单 */
        if (e.shiftKey) { App.ui.selRow(r); return; }
        if (e.altKey) { App.ui.selCol(c); return; }
        onClickSeat(el);
      } else {
        const el = clickEl && findRosterEl(clickEl);
        if (el) App.ui.openStudentMenu(el.getAttribute('data-id'), el);
      }
      return;
    }

    /* 松手落在哪个格子：优先用拖动过程中高亮的那个（elementFromPoint 命中的），
       再退一步用 pointerup 的 target —— 指针停在标尺/滚动边缘时 elementFromPoint
       可能落在非座位元素上，退一步能避免「明明是拖到座位上却没反应」。 */
    const dropEl = target || (clickEl && findSeatEl(clickEl));
    if (dropEl) {
      const r = +dropEl.getAttribute('data-r');
      const c = +dropEl.getAttribute('data-c');
      const cls = App.getCls();

      if (sourceType === 'rect') {
        const clsB = App.getCls();
        const dr = r - rectAnchor.r;
        const dc = G.ordinalOf(clsB, c) - G.ordinalOf(clsB, rectAnchor.c);
        if (!dr && !dc) { App.ui.clearMultiSel(); return; }
        if (mode === 'swap') {
          const tg = G.blockTarget(clsB, rectCells, dr, dc);
          if (!tg) { U.toast('目标位置超出了座位表，或者那里没有桌子。', 'error'); return; }
          const res = App.store.swapBlock(rectCells, tg, '整块互换');
          if (res && res.ok === false) U.toast(res.reason || '这一块不能换', 'error');
          else App.ui.clearMultiSel();
        } else {
          const res = App.store.shiftBlock(rectCells, dr, dc, '整块顺延');
          if (res && res.ok === false) U.toast(res.reason || '这一块不能顺延', 'error');
          else App.ui.clearMultiSel();
        }
        return;
      }

      if (sourceType === 'row' || sourceType === 'col') {
        const same = sourceType === 'row' ? (srcR === r) : (srcC === c);
        if (!same) {
          const res = sourceType === 'row'
            ? (mode === 'swap'
                ? App.store.swapRowsAt(srcR, r, '整排互换')
                : App.store.insertShiftRows(srcR, r, '整排顺延'))
            : (mode === 'swap'
                ? App.store.swapColsAt(srcC, c, '整列互换')
                : App.store.insertShiftCols(srcC, c, '整列顺延'));
          if (res && res.ok === false) U.toast(res.reason || '这一排（列）不能动', 'error');
          else App.ui.clearMultiSel();
        }
        return;
      }

      const occupant = G.studentAt(cls, r, c);

      if (isEmpty) {
        // 拖的是空位：落到有人的座位上 = 这位同学搬到那个空位
        if (!occupant || !srcEl) return;
        const sr = +srcEl.getAttribute('data-r'), sc = +srcEl.getAttribute('data-c');
        const srcCell = G.cellAt(cls, sr, sc);
        const dstCell = G.cellAt(cls, r, c);
        if ((srcCell && srcCell.fixed) || (dstCell && dstCell.fixed) || occupant.locked) {
          U.toast('固定位或锁定的人不能参与拖动，请先解锁。', 'error');
          return;
        }
        App.store.moveStudent(occupant.id, sr, sc, '把「' + occupant.name + '」放到空位');
        flash([{ r: sr, c: sc }, { r: r, c: c }]);
        return;
      }

      const from = G.findSeat(cls, sid);
      if (sourceType === 'seat' && from && from.r === r && from.c === c) return;
      if (occupant && occupant.id === sid) return;

      if (sourceType === 'seat') {
        if (!occupant) {
          // 落到空位：直接搬过去（没有人可被顺延）；固定位/锁定学生整次拒绝
          const fromCell = G.cellAt(cls, from.r, from.c);
          const dstCell = G.cellAt(cls, r, c);
          const mover = G.studentById(cls, sid);
          if ((fromCell && fromCell.fixed) || (dstCell && dstCell.fixed) || (mover && mover.locked)) {
            U.toast('固定位或锁定的人不能参与拖动，请先解锁。', 'error');
            return;
          }
          App.store.moveStudent(sid, r, c);
          flash([{ r: from.r, c: from.c }, { r: r, c: c }]);
          return;
        }
        if (mode === 'swap') {
          App.store.swapSeats(from, { r: r, c: c });
        } else {
          const res = App.store.insertShift({ r: from.r, c: from.c }, { r: r, c: c }, '顺延调整');
          if (res && res.ok === false) {
            U.toast(res.reason || '这一排（列）里有固定位，不能顺延', 'error');
            return;
          }
        }
        flash([{ r: from.r, c: from.c }, { r: r, c: c }]);
      } else {
        App.store.moveStudent(sid, r, c);
        flash([{ r: r, c: c }]);
      }
      return;
    }

    if (overRoster && !isEmpty) {
      const from = G.findSeat(App.getCls(), sid);
      if (from) {
        App.store.unassign(sid);
        U.toast('已移回名单', 'ok');
      }
    }
  }

  function onCancel() { pendingClick = null; cleanup(); }

  function onClickSeat(el) {
    const r = +el.getAttribute('data-r');
    const c = +el.getAttribute('data-c');
    const cls = App.getCls();
    const cc = G.cellAt(cls, r, c);
    if (!cc || cc.type !== 'seat') return;
    App.store.selectCell(r, c);
    if (cc.studentId) App.ui.openSeatMenu(r, c, el);
    else App.ui.openEmptySeatMenu(r, c, el);
  }

  function flash(cells) {
    cells.forEach(function (p) {
      const el = U.qs('#gridHost .seat[data-r="' + p.r + '"][data-c="' + p.c + '"]');
      if (!el) return;
      el.classList.remove('is-swapped');
      void el.offsetWidth;
      el.classList.add('is-swapped');
      setTimeout(function () { el.classList.remove('is-swapped'); }, 340);
    });
  }

  function onDown(e) {
    if (e.button != null && e.button !== 0) return;
    if (App.util.hasOpenModal && App.util.hasOpenModal()) return;
    // 回放流程时不接受手动拖拽（不然画布会和流程对不上）
    if (App.flows && App.flows.isReplaying && App.flows.isReplaying()) return;
    const seatEl = findSeatEl(e.target);
    if (seatEl) {
      const r = +seatEl.getAttribute('data-r'), c = +seatEl.getAttribute('data-c');
      const cc = G.cellAt(App.getCls(), r, c);
      if (cc && cc.type === 'seat' && cc.studentId) {
        e.preventDefault();
        startDrag(e, { type: 'seat', el: seatEl });
      } else if (cc && cc.type === 'seat') {
        // 空位也能拖：按住就抬起来；没拖动就按点击处理（松手弹空位菜单）
        e.preventDefault();
        startDrag(e, { type: 'empty', el: seatEl });
      }
      return;
    }
    const rosterEl = findRosterEl(e.target);
    if (rosterEl) {
      e.preventDefault();
      startDrag(e, { type: 'roster', el: rosterEl });
      return;
    }
    // 空白处按下（座位表、过道、标尺上）：拉框选一片座位
    if (gridHostOf(e.target)) startMarquee(e);
  }

  function onKey(e) {
    const target = e.target;
    if (!target || !target.classList || !target.classList.contains('seat')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClickSeat(target);
    }
  }

  document.addEventListener('pointerdown', onDown);
  document.addEventListener('keydown', onKey);

  App.dnd = {
    refresh: function () { /* 事件委托，无需重新绑定 */ },
    cancel: cleanup
  };
})(window);
