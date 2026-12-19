/* 座位变化动画：让「谁去了哪里」看得见
 *
 * 为什么不是给座位格做 CSS 过渡：座位格的位置从来没变，变的是「这个格子里的人」。
 * 所以这种情况下的「过渡」要么看起来什么都没动，要么只剩名字瞬间跳变。
 *
 * 做法（FLIP 思路）：改数据之后、重渲染之前，先记下每个人当前在屏幕上的位置；
 * 重渲染后把「换了位置的人」的名字做成一个浮层，从旧位置飞到他现在所在的格子。
 * 这样一次互换能看到两个名字交叉飞过去，整片平移能看到一片名字一起走。
 *
 * 只在「同一视角、同一排布」时做：换排布 / 切视角时格子位置整体变了，
 * 拿旧坐标飞过去会乱飞，宁可不做动画。
 */
(function (window) {
  'use strict';
  const App = window.App = window.App || {};
  const U = App.util;

  const KEY = 'seat.v1.anim';       // 用户开关（'1' 开 / '0' 关，没设置过就跟随系统减动效设置）
  const DURATION = 460;             // 飞行时长（ms）
  const MAX_FLYERS = 48;            // 人太多了就不飞（整班大挪会糊成一团，还会卡）
  const TOLERANCE = 6;              // 位移小于这个像素数当作没动

  let enabledCache = null;

  function prefersReduce() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }

  function readPref() {
    try {
      const v = window.localStorage.getItem(KEY);
      if (v === '0') return false;
      if (v === '1') return true;
    } catch (e) { /* 隐私模式读不到就算了 */ }
    return null;
  }

  function enabled() {
    if (enabledCache === null) {
      const pref = readPref();
      enabledCache = pref === null ? !prefersReduce() : pref;
    }
    return enabledCache;
  }

  function setEnabled(on) {
    enabledCache = !!on;
    try { window.localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* 存不住也不影响本次 */ }
    return enabledCache;
  }

  function toggle() { return setEnabled(!enabled()); }

  function boxOf(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  }

  // 记下当前画面：每个座位上是谁、每个名单项在哪，以及视角/排布（用来判断能不能做动画）
  function capture() {
    const stage = U.qs('#stage');
    const cls = App.store.state.classroom;
    if (!stage || !cls) return null;

    const seats = {};
    const roster = {};
    const nodes = stage.querySelectorAll('.seat[data-sid]');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const sid = el.getAttribute('data-sid');
      if (!sid) continue;
      const nameEl = el.querySelector('.seat-name');
      const b = boxOf(el);
      seats[sid] = { x: b.x, y: b.y, w: b.w, h: b.h, cx: b.cx, cy: b.cy, name: nameEl ? nameEl.textContent : '' };
    }
    const rItems = U.qsa('.roster-item[data-id]');
    for (let i = 0; i < rItems.length; i++) {
      const el = rItems[i];
      const sid = el.getAttribute('data-id');
      if (!sid) continue;
      const nameEl = el.querySelector('.ri-name');
      const b = boxOf(el);
      roster[sid] = { x: b.x, y: b.y, w: b.w, h: b.h, cx: b.cx, cy: b.cy, name: nameEl ? nameEl.textContent : '' };
    }

    return {
      view: App.store.state.view,
      rows: cls.rows,
      cols: cls.cols,
      seats: seats,
      roster: roster
    };
  }

  // 纯计算：对比两帧，算出「谁要从哪飞到哪」。抽成单独函数是为了能在 Node 里测。
  function plan(prev, cur, tol) {
    tol = tol == null ? TOLERANCE : tol;
    if (!prev || !cur) return { skip: 'empty', flyers: [] };
    if (prev.view !== cur.view || prev.rows !== cur.rows || prev.cols !== cur.cols) {
      return { skip: 'layout', flyers: [] };
    }

    const flyers = [];
    Object.keys(cur.seats).forEach(function (sid) {
      const to = cur.seats[sid];
      const fromSeat = prev.seats[sid];
      const fromRoster = prev.roster[sid];
      if (fromSeat) {
        if (Math.abs(to.cx - fromSeat.cx) + Math.abs(to.cy - fromSeat.cy) > tol) {
          flyers.push({ sid: sid, name: to.name || fromSeat.name, from: fromSeat, to: to });
        }
      } else if (fromRoster) {
        // 从名单里被安排到座位上：也从名单那边飞过去
        flyers.push({ sid: sid, name: to.name || fromRoster.name, from: fromRoster, to: to });
      }
    });
    Object.keys(prev.seats).forEach(function (sid) {
      if (cur.seats[sid]) return;
      const to = cur.roster[sid];
      // 被拖回名单 / 被移出座位：从座位上飞到名单里
      if (to) flyers.push({ sid: sid, name: prev.seats[sid].name, from: prev.seats[sid], to: to });
    });

    if (flyers.length > MAX_FLYERS) return { skip: 'many', flyers: [] };
    return { skip: null, flyers: flyers };
  }

  function layer() {
    let el = U.qs('#flyLayer');
    if (el) return el;
    el = U.el('div', 'fly-layer');
    el.id = 'flyLayer';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    return el;
  }

  function sel(sid, kind) {
    // sid 是 U.uid('s') 生成的（只有字母数字），这里仍去掉引号防止拼坏选择器
    const safe = String(sid).replace(/["'\\]/g, '');
    return kind === 'seat'
      ? U.qs('.seat[data-sid="' + safe + '"]')
      : U.qs('.roster-item[data-id="' + safe + '"]');
  }

  function hideDest(sid, on) {
    const seat = sel(sid, 'seat');
    if (seat) {
      const nameEl = seat.querySelector('.seat-name');
      if (nameEl) nameEl.classList.toggle('is-away', on);
    }
    const item = sel(sid, 'roster');
    if (item) {
      const nameEl = item.querySelector('.ri-name');
      if (nameEl) nameEl.classList.toggle('is-away', on);
    }
  }

  function fly(flyer, index) {
    const host = layer();
    const el = U.el('div', 'fly-name', flyer.name);
    el.style.left = flyer.from.x + 'px';
    el.style.top = flyer.from.y + 'px';
    el.style.width = flyer.from.w + 'px';
    el.style.height = flyer.from.h + 'px';
    const fs = Math.max(11, Math.min(19, flyer.from.h * 0.42));
    el.style.fontSize = fs.toFixed(1) + 'px';
    el.style.transitionDelay = String((index % 8) * 16) + 'ms';
    host.appendChild(el);
    hideDest(flyer.sid, true);

    const dx = flyer.to.cx - flyer.from.cx;
    const dy = flyer.to.cy - flyer.from.cy;
    // 先把浮层摆在起点（强制一次回流），再设位移，过渡才会从 0 开始
    void el.offsetWidth;
    el.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';

    const done = function () {
      el.remove();
      hideDest(flyer.sid, false);
    };
    el.addEventListener('transitionend', done, { once: true });
    window.setTimeout(function () { if (el.parentNode) done(); }, DURATION + 240);
  }

  // run(prev)：重渲染完成之后调用；prev 是渲染前 capture() 的结果
  function run(prev) {
    if (!prev || !enabled()) return { skipped: prev ? 'off' : 'empty', count: 0 };
    const cur = capture();
    const p = plan(prev, cur);
    if (p.skip) return { skipped: p.skip, count: 0 };
    if (!p.flyers.length) return { skipped: null, count: 0 };
    p.flyers.forEach(fly);
    return { skipped: null, count: p.flyers.length };
  }

  App.anim = {
    capture: capture,
    plan: plan,
    run: run,
    enabled: enabled,
    setEnabled: setEnabled,
    toggle: toggle,
    DURATION: DURATION,
    MAX_FLYERS: MAX_FLYERS,
    TOLERANCE: TOLERANCE
  };
})(window);
