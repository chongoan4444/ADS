/**
 * Giao diện Bảng Xếp Hạng Chiến Dịch / Nhóm Quảng Cáo Tối Giản (Simple Ranked Cards).
 *
 * Thiết kế chuyên biệt cho người dùng không muốn nhìn bảng nhiều cột rối mắt:
 * - Mở lên thấy ngay danh sách Xếp hạng #1, #2, #3... từ RẺ NHẤT (đáng ưu tiên giữ) đến ĐẮT NHẤT.
 * - Mỗi camp/nhóm là 1 thẻ gọn gàng ghi rõ:
 *   + Hạng + Tên nhóm + Nhãn đánh giá màu sắc trực quan
 *   + Giá 1 tin nhắn · Số tin thu về · Tiền đã tiêu (kèm Lượt mua từ Pancake/hộp thư nếu có)
 *   + Giải thích rõ từng lý do bằng tiếng Việt bình dân từ các tỷ lệ trên bảng (CPM đắt hay rẻ, CTR cao hay thấp, khách bấm có chịu gửi tin không...).
 * - Giữ nguyên đầy đủ tính năng tiện lợi:
 *   + Chỉnh chữ to / nhỏ (`A-` / `A+` từ 12px -> 20px).
 *   + Kéo thả khung đi bất kỳ đâu trên màn hình.
 *   + Lưu tự động khi F5 (cỡ chữ, vị trí, trạng thái thu gọn, ngưỡng mục tiêu).
 *   + Nút mở hộp Nhập CSV/TSV hoặc Đặt ngưỡng mục tiêu khi cần (ẩn gọn mặc định để không làm rối màn hình).
 */

import {
  formatCurrency,
  formatNumber,
  formatPercent,
  parseLocaleNumber,
} from './numbers.mjs';
import { parseAdsReportText } from './csv.mjs';
import {
  aggregateAdsMetrics,
  buildDailyHistoryAnalysis,
} from './metrics.mjs';
import {
  DEFAULT_THRESHOLD_CONFIG,
  normalizeThresholdConfig,
  evaluateAdSetRecommendation,
} from './recommendations.mjs';
import {
  PANEL_ROOT_ID,
  scanAdsManagerDOM,
} from './dom-extractor.mjs';
import {
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  DEFAULT_FONT_SIZE,
  clampPanelPosition,
  loadUiPrefsFromStorage,
  saveUiPrefsToStorage,
  loadThresholdsFromStorage,
  saveThresholdsToStorage,
  clearAllSavedStorage,
} from './preferences.mjs';

/**
 * Thoát ký tự HTML chống XSS.
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PANEL_STYLES = `
  :host, #${PANEL_ROOT_ID} {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.5;
    color: #0f172a;
  }
  .mama-wrap {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483000;
    width: min(560px, calc(100vw - 20px));
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 24px);
    background: #f8fafc;
    border: 1.5px solid #cbd5e1;
    border-radius: 14px;
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.24);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: #0f172a;
    font-size: 14px;
  }
  .mama-wrap.mama-collapsed {
    width: auto !important;
    max-width: min(460px, calc(100vw - 20px));
  }
  .mama-header {
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
    color: #f8fafc;
    padding: 0.65em 0.85em;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6em;
    user-select: none;
    cursor: grab;
    touch-action: none;
  }
  .mama-header.mama-dragging {
    cursor: grabbing;
  }
  .mama-title {
    font-weight: 700;
    font-size: 1em;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.45em;
  }
  .mama-header-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35em;
    cursor: default;
  }
  .mama-font-group {
    display: inline-flex;
    align-items: center;
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(148, 163, 184, 0.35);
    border-radius: 7px;
    padding: 0.08em 0.22em;
    gap: 0.18em;
  }
  .mama-font-label {
    font-size: 0.78em;
    color: #e2e8f0;
    padding: 0 0.22em;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .mama-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #0f172a;
    border-radius: 7px;
    padding: 0.32em 0.65em;
    font-size: 0.86em;
    font-weight: 600;
    cursor: pointer;
    line-height: 1.3;
  }
  .mama-btn:hover:not(:disabled) {
    background: #e2e8f0;
  }
  .mama-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .mama-btn-sm {
    padding: 0.22em 0.52em;
    font-size: 0.8em;
  }
  .mama-btn-dark {
    background: #1e293b;
    color: #f8fafc;
    border-color: #475569;
  }
  .mama-btn-dark:hover:not(:disabled) {
    background: #334155;
  }
  .mama-btn-active {
    background: #0284c7;
    color: #ffffff;
    border-color: #0369a1;
  }
  .mama-btn-active:hover:not(:disabled) {
    background: #0369a1;
  }
  .mama-btn-danger {
    background: #fff1f2;
    color: #be123c;
    border-color: #fecdd3;
  }
  .mama-summary-strip {
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
    padding: 0.6em 0.85em;
    display: flex;
    flex-direction: column;
    gap: 0.45em;
  }
  .mama-summary-main {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5em;
  }
  .mama-summary-kpi {
    font-size: 0.95em;
    color: #1e293b;
  }
  .mama-summary-kpi strong {
    font-size: 1.12em;
    color: #0284c7;
  }
  .mama-summary-meta {
    font-size: 0.78em;
    color: #64748b;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65em;
  }
  .mama-action-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.45em;
    padding: 0.5em 0.85em;
    background: #f1f5f9;
    border-bottom: 1px solid #e2e8f0;
  }
  .mama-input, .mama-select {
    border: 1px solid #94a3b8;
    border-radius: 7px;
    padding: 0.32em 0.6em;
    font-size: 0.88em;
    background: #ffffff;
    color: #0f172a;
  }
  .mama-body {
    padding: 0.75em 0.85em;
    overflow-y: auto;
    max-height: calc(100vh - 13em);
    display: flex;
    flex-direction: column;
    gap: 0.65em;
  }
  .mama-drawer {
    background: #ffffff;
    border: 1px solid #bae6fd;
    border-radius: 10px;
    padding: 0.75em 0.85em;
  }
  .mama-drawer-title {
    font-weight: 700;
    font-size: 0.94em;
    color: #0369a1;
    margin-bottom: 0.4em;
  }
  .mama-alert {
    padding: 0.5em 0.75em;
    border-radius: 8px;
    font-size: 0.83em;
    border: 1px solid #fde68a;
    background: #fffbeb;
    color: #92400e;
  }
  .mama-alert-error {
    border-color: #fecdd3;
    background: #fff1f2;
    color: #9f1239;
  }
  .mama-rank-list {
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  .mama-rank-card {
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-left: 5px solid #94a3b8;
    border-radius: 10px;
    padding: 0.7em 0.85em;
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04);
  }
  .mama-rank-card.tier-top {
    border-left-color: #16a34a;
    background: #f0fdf4;
    border-color: #bbf7d0;
  }
  .mama-rank-card.tier-mid {
    border-left-color: #0284c7;
    background: #ffffff;
  }
  .mama-rank-card.tier-expensive {
    border-left-color: #e11d48;
    background: #fff1f2;
    border-color: #fecdd3;
  }
  .mama-rank-card.tier-no_result {
    border-left-color: #f59e0b;
    background: #fffbeb;
    border-color: #fde68a;
  }
  .mama-card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.6em;
  }
  .mama-rank-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.85em;
    height: 1.85em;
    border-radius: 999px;
    font-weight: 800;
    font-size: 0.9em;
    background: #0f172a;
    color: #ffffff;
    flex-shrink: 0;
  }
  .tier-top .mama-rank-num {
    background: #15803d;
  }
  .tier-expensive .mama-rank-num {
    background: #be123c;
  }
  .mama-camp-name {
    font-weight: 700;
    font-size: 0.98em;
    color: #0f172a;
    word-break: break-word;
    flex: 1;
  }
  .mama-price-box {
    text-align: right;
    flex-shrink: 0;
  }
  .mama-price-big {
    font-weight: 800;
    font-size: 1.12em;
    color: #0f172a;
    font-variant-numeric: tabular-nums;
  }
  .mama-price-sub {
    font-size: 0.78em;
    color: #475569;
  }
  .mama-badges-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4em;
    margin-top: 0.4em;
  }
  .mama-badge {
    display: inline-block;
    padding: 0.14em 0.55em;
    border-radius: 999px;
    font-size: 0.78em;
    font-weight: 700;
  }
  .mama-badge-top {
    background: #dcfce7;
    color: #166534;
  }
  .mama-badge-mid {
    background: #e0f2fe;
    color: #075985;
  }
  .mama-badge-expensive {
    background: #ffe4e6;
    color: #9f1239;
  }
  .mama-badge-no_result {
    background: #fef3c7;
    color: #92400e;
  }
  .mama-badge-purchase {
    background: #7c3aed;
    color: #ffffff;
  }
  .mama-headline {
    margin-top: 0.45em;
    font-size: 0.9em;
    font-weight: 600;
    color: #1e293b;
  }
  .mama-reasons-list {
    margin: 0.32em 0 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.2em;
    font-size: 0.85em;
  }
  .mama-reason-good {
    color: #166534;
  }
  .mama-reason-bad {
    color: #9f1239;
  }
  .mama-reason-neutral {
    color: #475569;
  }
  .mama-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(160px, 1fr));
    gap: 0.6em;
  }
  .mama-footnote {
    font-size: 0.78em;
    color: #64748b;
    text-align: center;
    padding-top: 0.25em;
  }
`;

export function mountAdsAnalyzerDashboard() {
  if (typeof document === 'undefined' || !document.body) return null;
  if (document.getElementById(PANEL_ROOT_ID)) {
    return document.getElementById(PANEL_ROOT_ID);
  }

  const storage = (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();

  const initialUiPrefs = loadUiPrefsFromStorage(storage, {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
  const savedThresholds = loadThresholdsFromStorage(storage);

  const state = {
    fontSize: initialUiPrefs.fontSize,
    collapsed: initialUiPrefs.collapsed,
    position: initialUiPrefs.position,
    openDrawer: null,      // null | 'csv' | 'thresholds'
    showWarnings: false,

    dataSource: 'dom',     // 'dom' | 'csv'
    domScan: null,
    csvImported: null,
    csvRawText: null,
    csvError: null,
    csvFileName: null,
    csvResultColumnPref: 'results',
    selectedResultTypeKey: null,
    searchQuery: '',
    sortOrder: 'best_first', // 'best_first' (Rẻ -> Đắt) | 'worst_first' (Đắt -> Rẻ) | 'most_results' (Nhiều tin nhất)

    thresholds: savedThresholds.config,
    hasSavedThresholds: savedThresholds.hasSaved,
    settingsNotice: null,
  };

  function persistUiState() {
    saveUiPrefsToStorage(storage, {
      fontSize: state.fontSize,
      collapsed: state.collapsed,
      activeTab: 'overview',
      beginnerMode: true,
      position: state.position,
    });
  }

  const host = document.createElement('div');
  host.id = PANEL_ROOT_ID;
  const shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

  const styleEl = document.createElement('style');
  styleEl.textContent = PANEL_STYLES;
  shadow.appendChild(styleEl);

  const container = document.createElement('div');
  container.className = 'mama-wrap';
  shadow.appendChild(container);
  document.body.appendChild(host);

  function applyContainerBoxStyle() {
    container.style.fontSize = `${state.fontSize}px`;
    if (state.position) {
      const clamped = clampPanelPosition(
        state.position.left,
        state.position.top,
        window.innerWidth,
        window.innerHeight
      );
      container.style.left = `${clamped.left}px`;
      container.style.top = `${clamped.top}px`;
      container.style.right = 'auto';
      container.style.bottom = 'auto';
    } else {
      container.style.left = '';
      container.style.top = '';
      container.style.right = '16px';
      container.style.bottom = '16px';
    }
  }

  // Kéo thả bảng trên thanh tiêu đề
  let dragSession = null;

  container.addEventListener('pointerdown', (e) => {
    const targetEl = e.target instanceof Element ? e.target : null;
    if (!targetEl) return;
    const headerEl = targetEl.closest('.mama-header');
    if (!headerEl) return;
    if (targetEl.closest('button, input, select, a, .mama-header-actions')) return;
    if (e.button !== undefined && e.button !== 0) return;

    const rect = container.getBoundingClientRect();
    dragSession = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      headerEl,
    };

    headerEl.classList.add('mama-dragging');
    if (headerEl.setPointerCapture) {
      try {
        headerEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    e.preventDefault();
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragSession || e.pointerId !== dragSession.pointerId) return;
    state.position = clampPanelPosition(
      dragSession.origLeft + (e.clientX - dragSession.startX),
      dragSession.origTop + (e.clientY - dragSession.startY),
      window.innerWidth,
      window.innerHeight
    );
    applyContainerBoxStyle();
  });

  const endDrag = (e) => {
    if (!dragSession) return;
    if (e && e.pointerId !== undefined && e.pointerId !== dragSession.pointerId) return;
    if (dragSession.headerEl) {
      dragSession.headerEl.classList.remove('mama-dragging');
    }
    dragSession = null;
    persistUiState();
    render();
  };

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  window.addEventListener('resize', () => {
    if (state.position) {
      state.position = clampPanelPosition(
        state.position.left,
        state.position.top,
        window.innerWidth,
        window.innerHeight
      );
      applyContainerBoxStyle();
    }
  });

  function refreshDomSnapshot() {
    state.domScan = scanAdsManagerDOM(document);
  }

  function computeViewModel() {
    if (!state.domScan) {
      refreshDomSnapshot();
    }

    const useCsvAsPrimary = state.dataSource === 'csv' && Boolean(state.csvImported);
    const activeRecords = useCsvAsPrimary
      ? state.csvImported.records
      : state.domScan.records;
    const currency = useCsvAsPrimary
      ? state.csvImported.currency
      : state.domScan.currency;

    const aggregated = aggregateAdsMetrics(activeRecords, {
      selectedResultTypeKey: state.selectedResultTypeKey,
    });

    const historyAnalysis = state.csvImported
      ? buildDailyHistoryAnalysis(state.csvImported.records, {
          resultTypeKey: aggregated.primaryResult.resultTypeKey,
        })
      : null;

    let defaultObservedDays = 1;
    if (useCsvAsPrimary && state.csvImported && state.csvImported.dateRange.uniqueDays.length > 0) {
      defaultObservedDays = state.csvImported.dateRange.uniqueDays.length;
    }

    let rowsSource = aggregated.rows;
    if (
      useCsvAsPrimary &&
      historyAnalysis &&
      historyAnalysis.hasDailyBreakdown &&
      historyAnalysis.uniqueDaysCount > 1
    ) {
      rowsSource = Array.from(historyAnalysis.adSetHistoryByKey.values()).map((h) => {
        const subAgg = aggregateAdsMetrics(h.rawRows, {
          selectedResultTypeKey: aggregated.primaryResult.resultTypeKey,
        });
        const sample = subAgg.rows[0] || {};
        return {
          ...sample,
          rowId: h.key,
          name: h.name,
          spend: subAgg.totalSpend,
          results: subAgg.primaryResult.totalResults,
          costPerResult: subAgg.primaryResult.weightedCostPerResult,
          impressions: subAgg.totalImpressions,
          reach: null,
          frequency: null,
          cpm: subAgg.overallCpm ?? subAgg.benchmarkCpm,
          linkClicks: subAgg.totalLinkClicks,
          ctrLink: subAgg.overallCtrLink ?? subAgg.benchmarkCtrLink,
          cpcLink: subAgg.overallCpcLink ?? subAgg.benchmarkCpcLink,
          chatPerLinkClickRate: subAgg.primaryResult.chatPerLinkClickRate,
          purchases: subAgg.totalPurchases,
          _observedDays: h.daysCount,
          _entityComparison: h.comparison,
        };
      });
    }

    const benchmark = {
      weightedCostPerResult: aggregated.primaryResult.weightedCostPerResult,
      overallCpm: aggregated.benchmarkCpm,
      overallCtrLink: aggregated.benchmarkCtrLink,
      overallCpcLink: aggregated.benchmarkCpcLink,
      chatPerLinkClickRate: aggregated.primaryResult.chatPerLinkClickRate,
    };

    const evaluated = rowsSource.map((row) => {
      let observedDays = row._observedDays || defaultObservedDays;
      let periodComparison = row._entityComparison || null;

      if (!useCsvAsPrimary && historyAnalysis && historyAnalysis.adSetHistoryByKey) {
        const byId = row.adSetId ? historyAnalysis.adSetHistoryByKey.get(`id:${row.adSetId}`) : null;
        const byName = !byId ? historyAnalysis.adSetHistoryByKey.get(`name:${row.name}`) : null;
        const matchedHist = byId || (byName && !byName.ambiguousName ? byName : null);
        if (matchedHist) {
          observedDays = matchedHist.daysCount;
          periodComparison = matchedHist.comparison;
        }
      }

      const evaluation = evaluateAdSetRecommendation({
        row,
        config: state.thresholds,
        observedDays,
        primaryResultTypeKey: aggregated.primaryResult.resultTypeKey,
        benchmark,
        periodComparison,
        currency,
      });

      return {
        ...row,
        observedDays,
        evaluation,
      };
    });

    // Tính thứ hạng gốc #1, #2, #3... từ RẺ NHẤT (hiệu quả chi phí tốt nhất) đến ĐẮT NHẤT
    const rankSorted = [...evaluated].sort((a, b) => {
      const va = a.costPerResult;
      const vb = b.costPerResult;
      if (va === null && vb === null) return b.spend - a.spend;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va !== vb) return va - vb;
      return b.results - a.results;
    });

    const rankMap = new Map();
    rankSorted.forEach((item, index) => {
      rankMap.set(item.rowId, index + 1);
    });

    const withRank = evaluated.map((item) => ({
      ...item,
      rank: rankMap.get(item.rowId) || 0,
    }));

    // Lọc theo từ khóa nếu người dùng tìm kiếm
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = q
      ? withRank.filter((r) => r.name.toLowerCase().includes(q))
      : withRank;

    // Sắp xếp hiển thị theo lựa chọn của người dùng (Mặc định: Camp đáng giữ nhất lên đầu)
    const displayRows = [...filtered].sort((a, b) => {
      if (state.sortOrder === 'worst_first') {
        if (a.costPerResult === null && b.costPerResult === null) return b.spend - a.spend;
        if (a.costPerResult === null) return -1;
        if (b.costPerResult === null) return 1;
        return b.costPerResult - a.costPerResult;
      }
      if (state.sortOrder === 'most_results') {
        if (b.results !== a.results) return b.results - a.results;
        return a.rank - b.rank;
      }
      return a.rank - b.rank;
    });

    const warnings = [];
    if (!useCsvAsPrimary && state.domScan) {
      warnings.push(...state.domScan.warnings);
      if (state.domScan.context.isToday) {
        warnings.push('Đang xem dữ liệu "Hôm nay": số liệu còn nhảy theo giờ, tránh tắt vội.');
      }
    }
    if (aggregated.hasMixedResultTypes) {
      warnings.push('Có nhiều loại mục tiêu kết quả khác nhau — công cụ đã tách riêng không cộng lẫn.');
    }

    return {
      useCsvAsPrimary,
      currency,
      aggregated,
      historyAnalysis,
      displayRows,
      totalCount: evaluated.length,
      warnings,
    };
  }

  function renderFontControls() {
    return `
      <div class="mama-font-group" title="Chỉnh chữ to / nhỏ (tự lưu khi F5)">
        <button type="button" class="mama-btn mama-btn-sm mama-btn-dark" data-action="font-down" ${state.fontSize <= MIN_FONT_SIZE ? 'disabled' : ''}>A-</button>
        <span class="mama-font-label" data-action="font-reset" title="Bấm để về ${DEFAULT_FONT_SIZE}px">${state.fontSize}px</span>
        <button type="button" class="mama-btn mama-btn-sm mama-btn-dark" data-action="font-up" ${state.fontSize >= MAX_FONT_SIZE ? 'disabled' : ''}>A+</button>
      </div>
    `;
  }

  function renderCsvDrawer(vm) {
    const hist = vm.historyAnalysis;
    let compareSummary = '';
    if (hist && hist.comparison) {
      const c = hist.comparison;
      const pct = c.deltas.costPerResultPct;
      const trendWord =
        pct === null
          ? 'không đổi'
          : pct > 0
            ? `ĐẮT LÊN +${formatPercent(pct, 1)}`
            : `RẺ ĐI ${formatPercent(Math.abs(pct), 1)}`;
      compareSummary = `
        <div class="mama-alert" style="margin-top:0.5em;background:#f0f9ff;border-color:#bae6fd;color:#075985;">
          <strong>So sánh ${c.periodDays} ngày gần nhất vs ${c.periodDays} ngày trước:</strong>
          Giá TB từ <strong>${escapeHtml(formatCurrency(c.previousPeriod.costPerResult, vm.currency))}</strong> →
          <strong>${escapeHtml(formatCurrency(c.currentPeriod.costPerResult, vm.currency))}</strong> (${escapeHtml(trendWord)}).
        </div>
      `;
    } else if (hist && hist.reasonNoComparison) {
      compareSummary = `<div style="margin-top:0.45em;font-size:0.82em;color:#64748b;">${escapeHtml(hist.reasonNoComparison)}</div>`;
    }

    return `
      <div class="mama-drawer">
        <div class="mama-drawer-title">Nhập file CSV/TSV từ Ads Manager (khi bảng trên màn hình bị khuất cột CPM/CTR)</div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.5em;">
          <input type="file" accept=".csv,.tsv,.txt" class="mama-input" data-action="csv-file-input" />
          ${
            state.csvImported
              ? `<button type="button" class="mama-btn mama-btn-sm ${vm.useCsvAsPrimary ? 'mama-btn-active' : ''}" data-action="toggle-use-csv">
                  ${vm.useCsvAsPrimary ? 'Đang xếp hạng theo CSV' : 'Dùng file CSV này'}
                </button>
                <button type="button" class="mama-btn mama-btn-sm mama-btn-danger" data-action="clear-csv">Gỡ file</button>`
              : ''
          }
        </div>
        ${
          state.csvFileName && state.csvImported
            ? `<div style="margin-top:0.4em;font-size:0.84em;color:#15803d;font-weight:600;">
                ✓ Đã nạp ${escapeHtml(state.csvFileName)} (${state.csvImported.records.length} nhóm · ${state.csvImported.dateRange.uniqueDays.length} ngày)
              </div>`
            : ''
        }
        ${state.csvError ? `<div class="mama-alert mama-alert-error" style="margin-top:0.45em;">${escapeHtml(state.csvError)}</div>` : ''}
        ${compareSummary}
      </div>
    `;
  }

  function renderThresholdsDrawer(vm) {
    const t = state.thresholds;
    return `
      <div class="mama-drawer">
        <div class="mama-drawer-title">Đặt mức giá trần bạn chấp nhận (Không bắt buộc — lưu tự động khi F5)</div>
        <form data-action="thresholds-form">
          <div class="mama-grid-2">
            <div>
              <label style="display:block;font-size:0.82em;font-weight:600;margin-bottom:0.2em;">Giá tối đa chấp nhận / 1 tin (${escapeHtml(vm.currency)})</label>
              <input type="text" name="targetCostPerResult" class="mama-input" style="width:100%;box-sizing:border-box;" placeholder="VD: 5000" value="${t.targetCostPerResult !== null ? escapeHtml(t.targetCostPerResult) : ''}" />
            </div>
            <div>
              <label style="display:block;font-size:0.82em;font-weight:600;margin-bottom:0.2em;">Vượt bao nhiêu % thì báo Đỏ?</label>
              <input type="number" min="0" name="exceedPercentToReview" class="mama-input" style="width:100%;box-sizing:border-box;" value="${escapeHtml(t.exceedPercentToReview)}" />
            </div>
            <div>
              <label style="display:block;font-size:0.82em;font-weight:600;margin-bottom:0.2em;">Số tin tối thiểu</label>
              <input type="number" min="1" name="minResults" class="mama-input" style="width:100%;box-sizing:border-box;" value="${escapeHtml(t.minResults)}" />
            </div>
            <div>
              <label style="display:block;font-size:0.82em;font-weight:600;margin-bottom:0.2em;">Số ngày tối thiểu</label>
              <input type="number" min="1" name="minDays" class="mama-input" style="width:100%;box-sizing:border-box;" value="${escapeHtml(t.minDays)}" />
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:0.5em;margin-top:0.65em;align-items:center;">
            <button type="submit" class="mama-btn mama-btn-active">Lưu (Giữ khi F5)</button>
            <button type="button" class="mama-btn mama-btn-danger" data-action="reset-all-storage">Xóa cài đặt đã lưu</button>
            ${state.settingsNotice ? `<span style="font-size:0.82em;color:#15803d;font-weight:600;">${escapeHtml(state.settingsNotice)}</span>` : ''}
          </div>
        </form>
      </div>
    `;
  }

  function renderRankCard(row, currency) {
    const ev = row.evaluation;
    const story = ev.story;
    const tier = story.tier;

    // Nhãn chính: Nếu người dùng ĐÃ đặt ngưỡng và đủ dữ liệu kết luận, hiển thị nhãn ngưỡng;
    // Nếu chưa đặt ngưỡng, hiển thị nhãn xếp hạng tương đối dễ hiểu (Đáng ưu tiên giữ / Mức vừa / Đang đắt hơn TB)
    let badgeText = story.tierBadge;
    let badgeClass = `mama-badge-${tier}`;

    if (ev.status === 'keep') {
      badgeText = '✓ Đạt mục tiêu — Đáng giữ';
      badgeClass = 'mama-badge-top';
    } else if (ev.status === 'consider_pause') {
      badgeText = '⚠ Đắt vượt ngưỡng — Cân nhắc tắt';
      badgeClass = 'mama-badge-expensive';
    } else if (ev.status === 'watch') {
      badgeText = 'Theo dõi thêm (Hơi cao hơn mục tiêu)';
      badgeClass = 'mama-badge-no_result';
    }

    const bulletIcon = (tone) => {
      if (tone === 'good') return '✓';
      if (tone === 'bad') return '▲';
      return '•';
    };

    const bulletsHtml = story.metricBullets
      .map(
        (b) =>
          `<li class="mama-reason-${escapeHtml(b.tone)}"><strong>${bulletIcon(b.tone)}</strong> ${escapeHtml(b.text)}</li>`
      )
      .join('');

    const thresholdNote =
      state.thresholds.targetCostPerResult !== null && ev.status === 'insufficient_data'
        ? `<li class="mama-reason-neutral">• Ngưỡng riêng: Chưa kết luận tắt/giữ cứng (${escapeHtml(ev.reasons.slice(0, 2).join(', '))}).</li>`
        : '';

    return `
      <div class="mama-rank-card tier-${escapeHtml(tier)}">
        <div class="mama-card-top">
          <div style="display:flex;align-items:flex-start;gap:0.55em;flex:1;min-width:0;">
            <span class="mama-rank-num" title="Hạng #${row.rank} về độ rẻ trên mỗi tin nhắn">#${row.rank}</span>
            <div class="mama-camp-name">
              ${escapeHtml(row.name)}
              ${row.placement ? `<span style="display:inline-block;background:#e0e7ff;color:#3730a3;font-size:0.78em;padding:0.08em 0.45em;border-radius:6px;margin-left:0.3em;">${escapeHtml(row.placement)}</span>` : ''}
              ${row.delivery ? `<span style="font-weight:500;font-size:0.8em;color:#64748b;"> · ${escapeHtml(row.delivery)}</span>` : ''}
            </div>
          </div>
          <div class="mama-price-box">
            <div class="mama-price-big">${escapeHtml(formatCurrency(row.costPerResult, currency))}<span style="font-size:0.72em;font-weight:600;color:#475569;">/tin</span></div>
            <div class="mama-price-sub">${escapeHtml(formatNumber(row.results))} tin · Tiêu ${escapeHtml(formatCurrency(row.spend, currency))}${row.spendEstimatedFromCpr ? '*' : ''}</div>
          </div>
        </div>

        <div class="mama-badges-row">
          <span class="mama-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
          ${
            row.purchases !== null && row.purchases > 0
              ? `<span class="mama-badge mama-badge-purchase">★ Có ${escapeHtml(formatNumber(row.purchases))} đơn mua</span>`
              : ''
          }
        </div>

        <div class="mama-headline">${escapeHtml(story.headline)}</div>
        <ul class="mama-reasons-list">
          ${bulletsHtml}
          ${thresholdNote}
        </ul>
      </div>
    `;
  }

  function render() {
    container.className = state.collapsed ? 'mama-wrap mama-collapsed' : 'mama-wrap';
    applyContainerBoxStyle();

    const vm = computeViewModel();
    const pr = vm.aggregated.primaryResult;
    const ctx = state.domScan
      ? state.domScan.context
      : { accountName: 'không xác định', dateRangeLabel: 'không xác định' };

    if (state.collapsed) {
      container.innerHTML = `
        <div class="mama-header" title="Giữ chuột để kéo thả">
          <div class="mama-title">
            <span>⠿ Xếp hạng Camp</span>
            <span style="font-weight:500;font-size:0.88em;color:#bae6fd">${escapeHtml(formatNumber(pr.totalResults))} tin · TB ${escapeHtml(formatCurrency(pr.weightedCostPerResult, vm.currency))}/tin</span>
          </div>
          <div class="mama-header-actions">
            ${renderFontControls()}
            <button type="button" class="mama-btn mama-btn-sm mama-btn-active" data-action="toggle-collapse">Mở xem</button>
          </div>
        </div>
      `;
      return;
    }

    const cardsHtml =
      vm.displayRows.length === 0
        ? `<div class="mama-drawer" style="text-align:center;color:#64748b;">Chưa đọc được dòng quảng cáo nào trên màn hình (hoặc không khớp tên tìm kiếm). Bạn có thể bấm "Nhập CSV" nếu muốn đọc từ file.</div>`
        : `<div class="mama-rank-list">${vm.displayRows.map((r) => renderRankCard(r, vm.currency)).join('')}</div>`;

    container.innerHTML = `
      <div class="mama-header" title="Giữ chuột trái vào thanh này để kéo bảng đi bất kỳ đâu">
        <div class="mama-title">
          <span>⠿ Xếp hạng Camp Đáng Giữ</span>
          <span style="font-size:0.76em;font-weight:400;color:#94a3b8;">(Kéo thanh này để di chuyển)</span>
        </div>
        <div class="mama-header-actions">
          ${renderFontControls()}
          ${
            state.position
              ? `<button type="button" class="mama-btn mama-btn-sm mama-btn-dark" data-action="reset-position" title="Đưa về góc dưới phải">Về góc</button>`
              : ''
          }
          <button type="button" class="mama-btn mama-btn-sm mama-btn-dark" data-action="rescan-dom">Đọc lại</button>
          <button type="button" class="mama-btn mama-btn-sm mama-btn-dark" data-action="toggle-collapse">Thu gọn</button>
        </div>
      </div>

      <div class="mama-summary-strip">
        <div class="mama-summary-main">
          <div class="mama-summary-kpi">
            TB cả dàn: <strong>${escapeHtml(formatCurrency(pr.weightedCostPerResult, vm.currency))}/tin</strong>
            &nbsp;·&nbsp; Tổng <strong>${escapeHtml(formatNumber(pr.totalResults))}</strong> tin
            &nbsp;·&nbsp; Đã tiêu <strong>${escapeHtml(formatCurrency(vm.aggregated.totalSpend, vm.currency))}</strong>
          </div>
        </div>
        <div class="mama-summary-meta">
          <span>TK: ${escapeHtml(ctx.accountName)}</span>
          <span>· Thời gian: ${escapeHtml(ctx.dateRangeLabel)}</span>
          <span>· Đang chấm: ${vm.useCsvAsPrimary ? `${vm.totalCount} nhóm từ CSV` : `${state.domScan ? state.domScan.readRowCount : 0}${state.domScan && state.domScan.expectedTotalCount ? `/${state.domScan.expectedTotalCount}` : ''} dòng trên màn hình`}</span>
        </div>
      </div>

      <div class="mama-action-bar">
        <div style="display:flex;align-items:center;gap:0.35em;flex:1;min-width:11em;">
          <input
            type="search"
            class="mama-input"
            style="width:100%;max-width:12.5em;"
            placeholder="Tìm tên camp..."
            value="${escapeHtml(state.searchQuery)}"
            data-action="search-input"
          />
          <select class="mama-select" data-action="change-sort" title="Thứ tự hiển thị">
            <option value="best_first" ${state.sortOrder === 'best_first' ? 'selected' : ''}>Đáng giữ lên đầu (#1 → cuối)</option>
            <option value="worst_first" ${state.sortOrder === 'worst_first' ? 'selected' : ''}>Đắt nhất lên đầu (Để soi lỗi)</option>
            <option value="most_results" ${state.sortOrder === 'most_results' ? 'selected' : ''}>Ra nhiều tin nhất lên đầu</option>
          </select>
        </div>
        <div style="display:flex;align-items:center;gap:0.35em;">
          <button type="button" class="mama-btn mama-btn-sm ${state.openDrawer === 'csv' || vm.useCsvAsPrimary ? 'mama-btn-active' : ''}" data-action="toggle-drawer" data-drawer="csv">
            ${vm.useCsvAsPrimary ? 'CSV ✓' : 'Nhập CSV'}
          </button>
          <button type="button" class="mama-btn mama-btn-sm ${state.openDrawer === 'thresholds' || state.thresholds.targetCostPerResult ? 'mama-btn-active' : ''}" data-action="toggle-drawer" data-drawer="thresholds">
            ${state.thresholds.targetCostPerResult ? `Mục tiêu: ${formatNumber(state.thresholds.targetCostPerResult)}đ` : 'Đặt giá mục tiêu'}
          </button>
        </div>
      </div>

      <div class="mama-body">
        ${state.openDrawer === 'csv' ? renderCsvDrawer(vm) : ''}
        ${state.openDrawer === 'thresholds' ? renderThresholdsDrawer(vm) : ''}
        ${
          vm.warnings.length > 0
            ? `<div class="mama-alert">
                ${escapeHtml(vm.warnings[0])}
                ${vm.warnings.length > 1 ? ` <span style="opacity:0.85;">(+${vm.warnings.length - 1} lưu ý)</span>` : ''}
              </div>`
            : ''
        }
        ${cardsHtml}
        <div class="mama-footnote">
          Mẹo: Giá tin rẻ (#1, #2) chỉ báo hiệu kéo khách vào chat rẻ — hãy đối chiếu thêm trên <strong>Pancake</strong> xem camp nào khách chịu trả lời và chốt đơn thật trước khi tắt!
        </div>
      </div>
    `;
  }

  function readFormThresholds(formEl) {
    const fd = new FormData(formEl);
    const rawTarget = String(fd.get('targetCostPerResult') || '').trim();
    const parsedTarget = rawTarget
      ? parseLocaleNumber(rawTarget, { preferThousandDot: true, allowNegative: false })
      : null;

    return normalizeThresholdConfig({
      targetCostPerResult: parsedTarget,
      minResults: Number(fd.get('minResults')),
      minDays: Number(fd.get('minDays')),
      exceedPercentToReview: Number(fd.get('exceedPercentToReview')),
    });
  }

  container.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.getAttribute('data-action');

    if (action === 'toggle-collapse') {
      state.collapsed = !state.collapsed;
      persistUiState();
      render();
    } else if (action === 'font-up') {
      state.fontSize = Math.min(MAX_FONT_SIZE, state.fontSize + 1);
      persistUiState();
      render();
    } else if (action === 'font-down') {
      state.fontSize = Math.max(MIN_FONT_SIZE, state.fontSize - 1);
      persistUiState();
      render();
    } else if (action === 'font-reset') {
      state.fontSize = DEFAULT_FONT_SIZE;
      persistUiState();
      render();
    } else if (action === 'reset-position') {
      state.position = null;
      persistUiState();
      render();
    } else if (action === 'rescan-dom') {
      refreshDomSnapshot();
      render();
    } else if (action === 'toggle-drawer') {
      const drawer = target.getAttribute('data-drawer');
      state.openDrawer = state.openDrawer === drawer ? null : drawer;
      state.settingsNotice = null;
      render();
    } else if (action === 'toggle-use-csv') {
      if (state.csvImported) {
        state.dataSource = state.dataSource === 'csv' ? 'dom' : 'csv';
        render();
      }
    } else if (action === 'clear-csv') {
      state.csvImported = null;
      state.csvRawText = null;
      state.csvFileName = null;
      state.csvError = null;
      state.dataSource = 'dom';
      render();
    } else if (action === 'reset-all-storage') {
      clearAllSavedStorage(storage);
      state.thresholds = { ...DEFAULT_THRESHOLD_CONFIG };
      state.hasSavedThresholds = false;
      state.fontSize = DEFAULT_FONT_SIZE;
      state.position = null;
      state.settingsNotice = 'Đã đặt lại mặc định.';
      render();
    }
  });

  container.addEventListener('change', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const action = target.getAttribute('data-action');

    if (action === 'change-sort') {
      state.sortOrder = /** @type {HTMLSelectElement} */ (target).value;
      render();
    } else if (action === 'csv-file-input') {
      const inputEl = /** @type {HTMLInputElement} */ (target);
      const file = inputEl.files && inputEl.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = typeof reader.result === 'string' ? reader.result : '';
          const parsed = parseAdsReportText(text, {
            resultColumnPreference: state.csvResultColumnPref,
          });
          state.csvRawText = text;
          state.csvImported = parsed;
          state.csvFileName = file.name;
          state.csvError = null;
          state.dataSource = 'csv'; // Tự động chuyển sang xếp hạng ngay dữ liệu đầy đủ từ file CSV vừa nạp
        } catch (err) {
          state.csvImported = null;
          state.csvError = err instanceof Error ? err.message : 'Không thể đọc file CSV/TSV.';
        }
        render();
      };
      reader.onerror = () => {
        state.csvError = 'Không thể đọc file từ máy của bạn.';
        render();
      };
      reader.readAsText(file, 'utf-8');
    }
  });

  container.addEventListener('input', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (target.getAttribute('data-action') === 'search-input') {
      const val = /** @type {HTMLInputElement} */ (target).value;
      const cursorPos = /** @type {HTMLInputElement} */ (target).selectionStart;
      state.searchQuery = val;
      render();
      const nextInput = container.querySelector('input[data-action="search-input"]');
      if (nextInput instanceof HTMLInputElement) {
        nextInput.focus();
        if (cursorPos !== null) {
          nextInput.setSelectionRange(cursorPos, cursorPos);
        }
      }
    }
  });

  container.addEventListener('submit', (e) => {
    const formEl = e.target instanceof HTMLFormElement ? e.target : null;
    if (!formEl || formEl.getAttribute('data-action') !== 'thresholds-form') return;
    e.preventDefault();
    state.thresholds = readFormThresholds(formEl);
    const savedOk = saveThresholdsToStorage(storage, state.thresholds);
    state.hasSavedThresholds = savedOk;
    persistUiState();
    state.settingsNotice = savedOk ? '✓ Đã lưu (F5 không mất)!' : 'Đã áp dụng!';
    render();
  });

  refreshDomSnapshot();
  render();

  let debounceTimer = null;
  let lastSignature = '';

  const computeQuickDomSignature = () => {
    if (!state.domScan) return '';
    return JSON.stringify({
      acc: state.domScan.context.accountName,
      dt: state.domScan.context.dateRangeLabel,
      cnt: state.domScan.readRowCount,
      exp: state.domScan.expectedTotalCount,
      first: state.domScan.records[0]
        ? [state.domScan.records[0].rowId, state.domScan.records[0].results, state.domScan.records[0].spend]
        : null,
      last: state.domScan.records[state.domScan.records.length - 1]
        ? [
            state.domScan.records[state.domScan.records.length - 1].rowId,
            state.domScan.records[state.domScan.records.length - 1].results,
            state.domScan.records[state.domScan.records.length - 1].spend,
          ]
        : null,
    });
  };
  lastSignature = computeQuickDomSignature();

  const observer = new MutationObserver((mutations) => {
    if (dragSession) return;
    const hasExternalChange = mutations.some((m) => {
      const targetNode = m.target;
      if (!targetNode) return false;
      if (targetNode === host || host.contains(targetNode)) return false;
      return true;
    });
    if (!hasExternalChange) return;

    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      if (dragSession) return;
      const activeEl = shadow.activeElement || document.activeElement;
      if (activeEl && host.contains(activeEl) && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT')) {
        return;
      }
      refreshDomSnapshot();
      const nextSig = computeQuickDomSignature();
      if (nextSig !== lastSignature) {
        lastSignature = nextSig;
        render();
      }
    }, 650);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  return host;
}
