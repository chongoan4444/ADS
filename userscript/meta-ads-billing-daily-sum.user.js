// ==UserScript==
// @name         Meta Ads - Tổng hợp Thanh toán theo Ngày (Hoạt động thanh toán)
// @namespace    https://github.com/chongoan4444/ADS
// @version      1.0.0
// @description  Tự động cộng tiền các giao dịch thanh toán cùng ngày ngay trên trang "Hoạt động thanh toán" của Meta Ads Manager: bảng tóm tắt theo ngày (số giao dịch + tổng tiền), cập nhật tự động khi đổi bộ lọc/ngày. Chỉ đọc giao diện & xử lý 100% client-side, không gửi dữ liệu đi đâu.
// @author       Local Ads Engineering
// @match        https://adsmanager.facebook.com/adsmanager/billing_hub/payment_activity*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  if (window.__mbdDailySumLoaded) return;
  window.__mbdDailySumLoaded = true;

  /*__CORE_START__*/
  // ============================================================
  // LÕI TÍNH TOÁN THUẦN (không đụng DOM) — dùng được cho kiểm thử
  // ============================================================

  /** "2.094.218 ₫" | "134.030đ" | "1.234,56 ₫" → số (2094218 | 134030 | 1234.56) */
  function parseVnd(text) {
    if (text == null) return null;
    let s = String(text)
      .replace(/[\u00a0\u202f]/g, ' ')
      .replace(/[₫đ\u20ab]/gi, '')
      .replace(/\b(vnd|vnđ)\b/gi, '')
      .trim();
    if (!s) return null;
    // còn sót chữ cái (ví dụ "Visa ···· 2868") → đây không phải số tiền
    if (/[a-z]/i.test(s)) return null;
    // giữ lại số, dấu phẩy/chấm, dấu trừ
    s = s.replace(/[^0-9.,-]/g, '');
    if (!s) return null;
    const hasDot = s.includes('.');
    const hasComma = s.includes(',');
    if (hasDot && hasComma) {
      // "1.234,56" (VN) hoặc "1,234.56" (EN) — dấu đứng SAU cùng là dấu thập phân
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (hasComma) {
      // chỉ có phẩy: "1234,56" → thập phân; "1,234" (3 chữ số sau) → ngăn nghìn
      s = (/,\d{3}$/.test(s) && !/,\d{3}\D*$/.test(s)) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (hasDot) {
      // chỉ có chấm: Meta VN dùng chấm ngăn nghìn ("2.094.218")
      s = s.replace(/\./g, '');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  /** "13 Tháng 12, 2026" | "07/12/2026" → { key:'2026-12-13', label:'13/12/2026' } */
  function parseDate(text) {
    if (text == null) return null;
    const s = String(text);
    let m = s.match(/(\d{1,2})\s*Th[áa]ng\s*(\d{1,2})\s*,?\s*(\d{4})/i);
    if (m) {
      const d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
      return { key: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, label: `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}` };
    }
    m = s.match(/(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
    if (m) {
      const d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
      return { key: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, label: `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}` };
    }
    return null;
  }

  /** Chuẩn hóa 1 dòng ô (mảng text các ô trong role="row") → bản ghi giao dịch hoặc null */
  function rowToRecord(cells) {
    if (!Array.isArray(cells) || cells.length < 3) return null;
    const texts = cells.map((c) => String(c == null ? '' : c).replace(/\s+/g, ' ').trim());

    // Ngày: ô ĐẦU TIÊN khớp định dạng ngày ("13 Tháng 12, 2026")
    let dateIdx = -1, date = null;
    for (let i = 0; i < texts.length; i++) {
      const d = parseDate(texts[i]);
      if (d) { date = d; dateIdx = i; break; }
    }
    if (!date) return null; // dòng tiêu đề / dòng lọc → bỏ qua

    // Số tiền: ô khớp mẫu tiền TẠI/SAU ô ngày (tránh "Dư nợ" lạc loài phía trên bảng)
    let amount = null;
    for (let i = dateIdx; i < texts.length; i++) {
      const t = texts[i];
      if (/^\s*[\d.,]+\s*[₫đ\u20ab]/.test(t) || /^\s*[\d.,]{4,}\s*$/.test(t)) {
        const v = parseVnd(t);
        if (v != null && v > 0) { amount = v; break; }
      }
    }
    if (amount == null) return null;

    // ID giao dịch: mẫu "dãy số-dãy số" dài
    let txnId = '';
    for (const t of texts) {
      const m = t.match(/\d{6,}-\d{6,}/);
      if (m) { txnId = m[0]; break; }
    }

    // Trạng thái + thẻ
    const joined = texts.join(' ');
    let status = 'Khác';
    if (/Đã thanh toán/i.test(joined)) status = 'Đã thanh toán';
    else if (/Đang xử lý|Đang chờ/i.test(joined)) status = 'Đang xử lý';
    else if (/Thất bại|Bị từ chối/i.test(joined)) status = 'Thất bại';

    let card = '';
    const cm = joined.match(/(?:····|\*{4}|x{4})\s*(\d{4})/i) || joined.match(/(Visa|Master(?:Card)?|Amex|JCB|MoMo|Ng[âa]n h[àa]ng)[^\d]{0,16}(\d{4})/i);
    if (cm) card = cm[cm.length - 1] || '';

    return { date, amount, txnId, status, card };
  }

  /** Gom bản ghi theo ngày: ngày mới nhất xếp trên, kèm tổng tiền + số GD + thẻ dùng + GD chưa xong */
  function summarize(records) {
    const map = new Map();
    for (const r of records) {
      if (!r) continue;
      const e = map.get(r.date.key) || { key: r.date.key, label: r.date.label, count: 0, total: 0, cards: new Set(), pending: 0, failed: 0 };
      e.count += 1;
      e.total += r.amount;
      if (r.card) e.cards.add(r.card);
      if (r.status === 'Đang xử lý') e.pending += 1;
      if (r.status === 'Thất bại') e.failed += 1;
      map.set(r.date.key, e);
    }
    const days = Array.from(map.values())
      .sort((a, b) => (a.key < b.key ? 1 : -1))
      .map((e) => ({ ...e, cards: Array.from(e.cards) }));
    const totalCount = records.length;
    const grandTotal = days.reduce((s, d) => s + d.total, 0);
    return { days, totalCount, grandTotal };
  }

  /** Định dạng tiền kiểu Việt: 2094218 → "2.094.218 ₫" */
  function formatVnd(n) {
    if (!Number.isFinite(n)) return '—';
    const rounded = Math.round(n);
    return rounded.toLocaleString('vi-VN') + ' ₫';
  }

  /** Từ ma trận ô (mỗi phần tử = mảng text ô của 1 dòng) → bảng tổng hợp */
  function summarizeCellMatrix(matrix) {
    const records = [];
    for (const cells of matrix) {
      const r = rowToRecord(cells);
      if (r) records.push(r);
    }
    return { summary: summarize(records), records };
  }
  /*__CORE_END__*/

  // ============================================================
  // LỚP GIAO DIỆN (DOM) — chỉ đọc bảng Meta, chỉ vẽ panel riêng
  // ============================================================

  const PANEL_ID = 'mbd-daily-sum-panel';
  const STYLE_ID = 'mbd-daily-sum-style';
  const PREFS_KEY = 'metaBillingDailySum.v1';

  function loadPrefs() {
    try {
      return Object.assign({ collapsed: 0, scale: 1, pos: null }, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    } catch (e) {
      return { collapsed: 0, scale: 1, pos: null };
    }
  }
  function savePrefs(p) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) { /* riêng tư – bỏ qua */ }
  }
  const prefs = loadPrefs();

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      #${PANEL_ID} {
        position: fixed; top: 84px; right: 18px; z-index: 2147483646;
        width: 340px; max-width: calc(100vw - 24px);
        background: #ffffff; color: #1c1e21;
        border: 1px solid #ccd0d5; border-radius: 12px;
        box-shadow: 0 8px 28px rgba(0,0,0,.22);
        font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        font-size: calc(14px * var(--mbd-scale, 1)); line-height: 1.45;
        overflow: hidden;
      }
      #${PANEL_ID} .mbd-head {
        display: flex; align-items: center; gap: 6px;
        padding: 10px 12px; background: linear-gradient(135deg, #1877f2, #0f5fd0);
        color: #fff; font-weight: 700;
        cursor: move; user-select: none; -webkit-user-select: none; touch-action: none;
      }
      #${PANEL_ID} .mbd-title { flex: 1; font-size: calc(15px * var(--mbd-scale, 1)); }
      #${PANEL_ID} .mbd-btn {
        cursor: pointer; border: 0; border-radius: 8px; padding: 3px 8px;
        background: rgba(255,255,255,.22); color: #fff; font-weight: 700;
        font-size: calc(12px * var(--mbd-scale, 1));
      }
      #${PANEL_ID} .mbd-btn:hover { background: rgba(255,255,255,.38); }
      #${PANEL_ID} .mbd-sub {
        padding: 7px 12px 2px; color: #65676b;
        font-size: calc(12px * var(--mbd-scale, 1));
      }
      #${PANEL_ID} table { width: 100%; border-collapse: collapse; margin: 6px 0 2px; }
      #${PANEL_ID} th, #${PANEL_ID} td {
        padding: 6px 12px; text-align: right; white-space: nowrap;
        border-top: 1px solid #e4e6eb;
        font-size: calc(13.5px * var(--mbd-scale, 1));
      }
      #${PANEL_ID} th:first-child, #${PANEL_ID} td:first-child { text-align: left; }
      #${PANEL_ID} thead th { color: #65676b; font-weight: 600; border-top: 0; }
      #${PANEL_ID} tbody tr:first-child td { font-weight: 700; }
      #${PANEL_ID} tfoot td {
        border-top: 2px solid #1877f2; font-weight: 800; color: #0f5fd0;
        background: #e7f0fe;
      }
      #${PANEL_ID} .mbd-chip {
        display: inline-block; margin-left: 5px; padding: 1px 6px;
        border-radius: 999px; font-size: calc(11px * var(--mbd-scale, 1)); font-weight: 700;
      }
      #${PANEL_ID} .mbd-chip.mbd-card { background: #e7f3ff; color: #0f5fd0; }
      #${PANEL_ID} .mbd-chip.mbd-warn { background: #fff3cd; color: #996c00; }
      #${PANEL_ID} .mbd-foot {
        padding: 8px 12px 11px; color: #65676b;
        font-size: calc(11.5px * var(--mbd-scale, 1));
      }
      #${PANEL_ID}.mbd-collapsed .mbd-body { display: none; }
    `;
    document.head.appendChild(st);
  }

  /** Đọc các dòng giao dịch từ bảng Meta (role="row" → role="gridcell") */
  function readMatrixFromPage() {
    const rows = Array.from(document.querySelectorAll('[role="row"]'));
    const matrix = [];
    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll('[role="gridcell"]'));
      if (cells.length >= 3) matrix.push(cells.map((c) => c.textContent || ''));
    }
    if (matrix.length === 0) {
      // Dự phòng: bảng HTML cổ điển
      for (const tr of Array.from(document.querySelectorAll('tr'))) {
        const cells = Array.from(tr.querySelectorAll('th,td'));
        if (cells.length >= 3) matrix.push(cells.map((c) => c.textContent || ''));
      }
    }
    return matrix;
  }

  function readRangeLabel() {
    // "7 Tháng 12, 2026 – 13 Tháng 12, 2026" ở thanh bộ lọc
    const bodyText = document.body ? document.body.innerText : '';
    const m = bodyText.match(/(\d{1,2}\s*Th[áa]ng\s*\d{1,2},?\s*\d{4})\s*[–\-—]\s*(\d{1,2}\s*Th[áa]ng\s*\d{1,2},?\s*\d{4})/i);
    if (!m) return '';
    const a = parseDate(m[1]), b = parseDate(m[2]);
    return a && b ? `${a.label} – ${b.label}` : '';
  }

  // --- Kéo thả di chuyển panel (chuột & cảm ứng), nhớ vị trí qua F5 ---

  function applyPosition(panel) {
    if (prefs.pos && Number.isFinite(prefs.pos.x) && Number.isFinite(prefs.pos.y)) {
      panel.style.left = prefs.pos.x + 'px';
      panel.style.top = prefs.pos.y + 'px';
      panel.style.right = 'auto';
    }
  }

  function clampPos(x, y, el) {
    const r = el.getBoundingClientRect();
    const minX = -(r.width - 90);           // luôn chừa ít nhất 90px trên màn hình
    const maxX = window.innerWidth - 60;
    const minY = 0;
    const maxY = window.innerHeight - 48;
    return {
      x: Math.min(Math.max(x, minX), maxX),
      y: Math.min(Math.max(y, minY), maxY),
    };
  }

  function initDrag(panel) {
    if (panel.__mbdDragInit) return;
    panel.__mbdDragInit = true;

    let dragging = false, startX = 0, startY = 0, origX = 0, origY = 0;

    panel.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;            // bấm nút thì không kéo
      if (!e.target.closest('.mbd-head')) return;        // chỉ kéo bằng thanh tiêu đề
      const rect = panel.getBoundingClientRect();
      dragging = true;
      startX = e.clientX; startY = e.clientY;
      origX = rect.left; origY = rect.top;
      panel.style.left = origX + 'px';
      panel.style.top = origY + 'px';
      panel.style.right = 'auto';
      try { panel.setPointerCapture(e.pointerId); } catch (_) { /* trình duyệt cũ */ }
      e.preventDefault();
    });

    panel.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const p = clampPos(origX + (e.clientX - startX), origY + (e.clientY - startY), panel);
      panel.style.left = p.x + 'px';
      panel.style.top = p.y + 'px';
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      try { panel.releasePointerCapture(e.pointerId); } catch (_) { /* bỏ qua */ }
      const rect = panel.getBoundingClientRect();
      prefs.pos = { x: Math.round(rect.left), y: Math.round(rect.top) };
      savePrefs(prefs);
    }
    panel.addEventListener('pointerup', endDrag);
    panel.addEventListener('pointercancel', endDrag);

    // Đúp chuột vào thanh tiêu đề → trả về vị trí mặc định
    panel.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      if (!e.target.closest('.mbd-head')) return;
      prefs.pos = null;
      savePrefs(prefs);
      panel.style.left = ''; panel.style.top = ''; panel.style.right = '';
    });

    // Co giãn cửa sổ → giữ panel trong màn hình
    window.addEventListener('resize', () => {
      if (!prefs.pos) return;
      const p = clampPos(prefs.pos.x, prefs.pos.y, panel);
      if (p.x !== prefs.pos.x || p.y !== prefs.pos.y) {
        prefs.pos = p;
        savePrefs(prefs);
        panel.style.left = p.x + 'px';
        panel.style.top = p.y + 'px';
        panel.style.right = 'auto';
      }
    });
  }

  let lastSignature = '';

  function render(force) {
    injectStyle();
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement('div');
      panel.id = PANEL_ID;
      panel.setAttribute('aria-live', 'polite');
      document.body.appendChild(panel);
    }
    panel.style.setProperty('--mbd-scale', String(prefs.scale));
    panel.classList.toggle('mbd-collapsed', !!prefs.collapsed);
    applyPosition(panel);
    initDrag(panel);

    const { summary, records } = summarizeCellMatrix(readMatrixFromPage());
    const signature = JSON.stringify(summary);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;

    const { days, totalCount, grandTotal } = summary;
    const range = readRangeLabel();
    const pendingTotal = records.filter((r) => r.status === 'Đang xử lý').length;
    const failedTotal = records.filter((r) => r.status === 'Thất bại').length;

    const rowsHtml = days.map((d) => {
      const chips = [];
      if (d.cards.length > 1) chips.push(`<span class="mbd-chip mbd-card">${d.cards.length} thẻ</span>`);
      if (d.pending) chips.push(`<span class="mbd-chip mbd-warn">⏳ ${d.pending} chờ</span>`);
      if (d.failed) chips.push(`<span class="mbd-chip mbd-warn">⚠ ${d.failed} lỗi</span>`);
      return `<tr>
        <td>${d.label}${chips.join('')}</td>
        <td>${d.count}</td>
        <td>${formatVnd(d.total)}</td>
      </tr>`;
    }).join('');

    const warnLine = (pendingTotal || failedTotal)
      ? `<div>⚠ Có ${pendingTotal} giao dịch đang xử lý và ${failedTotal} giao dịch lỗi — xem kỹ cột trạng thái.</div>`
      : '';

    panel.innerHTML = `
      <div class="mbd-head">
        <div class="mbd-title" title="Kéo để di chuyển · Đúp chuột tiêu đề để về vị trí gốc">💰 Tổng hợp thanh toán theo ngày</div>
        <button class="mbd-btn" data-act="zoom-out" title="Chữ nhỏ hơn">A−</button>
        <button class="mbd-btn" data-act="zoom-in" title="Chữ to hơn">A+</button>
        <button class="mbd-btn" data-act="refresh" title="Quét lại">⟳</button>
        <button class="mbd-btn" data-act="toggle" title="Thu gọn / Mở rộng">${prefs.collapsed ? '▢' : '—'}</button>
      </div>
      <div class="mbd-body">
        <div class="mbd-sub">
          Đã gom <b>${totalCount} giao dịch</b>${range ? ` · kỳ: <b>${range}</b>` : ''}
        </div>
        <table>
          <thead>
            <tr><th>Ngày</th><th>Số GD</th><th>Tổng tiền</th></tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="3" style="text-align:center;color:#999">Chưa đọc thấy giao dịch nào trên trang</td></tr>'}</tbody>
          <tfoot>
            <tr><td>TỔNG CỘNG</td><td>${totalCount}</td><td>${formatVnd(grandTotal)}</td></tr>
          </tfoot>
        </table>
        <div class="mbd-foot">
          ${warnLine}
          📌 Cộng các giao dịch <b>cùng cột "Ngày"</b> trong bảng bên phải (dòng đang hiển thị).
          Đây là <b>tiền Meta trừ vào thẻ</b> (mỗi lần charge), <b>không phải</b> chi tiêu quảng cáo theo ngày.
          Đổi bộ lọc / cuộn thêm → bảng tự cập nhật. <b>Kéo thả thanh tiêu đề</b> để di chuyển (đúp chuột tiêu đề → về vị trí gốc).
          <i>Chỉ đọc – không gửi dữ liệu đi đâu.</i>
        </div>
      </div>`;

    panel.querySelector('[data-act="toggle"]').addEventListener('click', () => {
      prefs.collapsed = prefs.collapsed ? 0 : 1;
      savePrefs(prefs);
      render(true);
    });
    panel.querySelector('[data-act="zoom-in"]').addEventListener('click', () => {
      prefs.scale = Math.min(1.5, Math.round((prefs.scale + 0.1) * 10) / 10);
      savePrefs(prefs);
      render(true);
    });
    panel.querySelector('[data-act="zoom-out"]').addEventListener('click', () => {
      prefs.scale = Math.max(0.8, Math.round((prefs.scale - 0.1) * 10) / 10);
      savePrefs(prefs);
      render(true);
    });
    panel.querySelector('[data-act="refresh"]').addEventListener('click', () => render(true));
  }

  // --- Tự cập nhật: quan sát DOM + phát hiện đổi URL (đổi bộ lọc ngày) ---
  let timer = null;
  function scheduleRender() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => render(false), 600);
  }

  const observer = new MutationObserver(scheduleRender);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      lastSignature = '';
      render(true);
    }
    // quét nhẹ định kỳ phòng bảng ảo (virtualized) không bắn Mutation
    render(false);
  }, 4000);

  // Chạy lần đầu
  render(true);
})();
