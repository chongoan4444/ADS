/**
 * Module trích xuất dữ liệu trực tiếp từ giao diện (DOM) của Meta Ads Manager.
 *
 * Tuân thủ nghiêm ngặt giới hạn kỹ thuật & quyền riêng tư:
 * - CHỈ đọc nội dung văn bản / thuộc tính hiển thị trên trang hiện tại (Read-only DOM).
 * - KHÔNG gọi bất kỳ API, GraphQL, fetch, XHR hay endpoint nội bộ nào.
 * - KHÔNG đọc cookie, token, mật khẩu hay tin nhắn khách hàng.
 * - KHÔNG tự động click, cuộn trang hay thao tác lên các nút của Ads Manager.
 *
 * Hỗ trợ đa dạng biến thể giao diện của Meta Ads Manager:
 * 1. Bảng FixedDataTable v2 của Meta (`role="table"`, `data-surface="/am/table/table_row:..."`, virtualized columns/rows).
 * 2. Bảng ARIA Grid (`role="grid"`, `role="row"`, `role="columnheader"`, `role="gridcell"`).
 * 3. Bảng HTML chuẩn (`<table>`, `<thead>`, `<tbody>`, `<tfoot>`, `<tr>`, `<th>`, `<td>`).
 */

import {
  parseLocaleNumber,
  detectCurrency,
  isTodayDateLabel,
} from './numbers.mjs';
import {
  buildColumnMap,
  normalizeResultType,
  detectSummaryRow,
  mapSurfaceToColumnKey,
} from './columns.mjs';

export const PANEL_ROOT_ID = 'meta-ads-msg-analyzer-root';

/**
 * Lấy văn bản sạch bên trong một phần tử DOM (loại bỏ các nút phụ như "Chỉnh sửa cột", menu ẩn, zero-width chars).
 * @param {Element | null | undefined} el
 * @returns {string}
 */
function extractCleanLines(el) {
  if (!el) return [];
  // Bỏ qua nếu nằm trong chính bảng điều khiển của userscript
  if (el.closest && el.closest(`#${PANEL_ROOT_ID}`)) return [];

  const clone = el.cloneNode(true);
  // Xóa các phần tử nút chỉnh sửa nhanh / menu / icon trang trí không phải dữ liệu
  const noiseSelectors = [
    'script',
    'style',
    'svg',
    '[aria-label*="Chỉnh sửa"]',
    '[aria-label*="Edit"]',
    '[aria-label*="mở menu"]',
    '[aria-label*="open dropdown"]',
    '[aria-label*="Thông tin khác"]',
    '[aria-label*="More info"]',
    '[data-surface*="overflow_menu"]',
    '[data-surface*="charts_button"]',
  ];
  for (const sel of noiseSelectors) {
    const nodes = clone.querySelectorAll(sel);
    for (const n of nodes) n.remove();
  }

  // Thu thập các dòng văn bản từ các block/leaf elements để tách được số chính và chỉ báo phụ bên dưới
  const lines = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const txt = (node.nodeValue || '')
        .replace(/[\u00A0\u202F\u2007\u200B-\u200D\uFEFF]/g, ' ')
        .trim();
      if (txt) lines.push(txt);
      return;
    }
    if (node.nodeType !== 1) return;
    for (const child of node.childNodes) {
      walk(child);
    }
  };
  walk(clone);
  return lines;
}

/**
 * Trích xuất thông tin Tài khoản quảng cáo và Khoảng thời gian đang mở trên giao diện.
 * Nếu không đọc được rõ ràng, trả về `"không xác định"` (tuyệt đối không tự suy đoán).
 *
 * @param {Document | Element} doc
 * @returns {{ accountName: string, dateRangeLabel: string, isToday: boolean, activeTabLabel: string | null }}
 */
export function extractPageContext(doc) {
  let accountName = 'không xác định';
  let dateRangeLabel = 'không xác định';
  let activeTabLabel = null;

  // 1. Đọc tài khoản quảng cáo từ vùng business_scope / combobox chọn tài khoản
  const accountSurface =
    doc.querySelector('[data-surface*="/business_scope:ad_account:"]') ||
    doc.querySelector('[data-surface*="/am/business_scope:"]');

  if (accountSurface) {
    const combo = accountSurface.querySelector('[role="combobox"]') || accountSurface;
    const lines = extractCleanLines(combo).filter((l) => l.length > 1);
    if (lines.length > 0) {
      accountName = lines.join(' — ');
    } else {
      const surfAttr = accountSurface.getAttribute('data-surface') || '';
      const accMatch = surfAttr.match(/ad_account:(\d+)/);
      if (accMatch) {
        accountName = accMatch[1];
      }
    }
  } else {
    // Fallback cho giao diện ARIA khác có nhãn rõ ràng
    const accSelector = doc.querySelector(
      '[data-testid*="account-selector"], [aria-label*="Tài khoản quảng cáo"], [aria-label*="Ad account"]'
    );
    if (accSelector) {
      const lines = extractCleanLines(accSelector);
      if (lines.length > 0) accountName = lines.join(' ');
    }
  }

  // 2. Đọc khoảng thời gian báo cáo từ stats_range / date_picker
  const dateSurface =
    doc.querySelector('[data-surface="/am/table/stats_range"]') ||
    doc.querySelector('[data-pagelet*="AdsPEStatRange"]') ||
    doc.querySelector('[data-surface*="date_picker"]') ||
    doc.querySelector('[data-testid*="date-picker"]');

  if (dateSurface) {
    const lines = extractCleanLines(dateSurface).filter((l) => l.length > 1);
    if (lines.length > 0) {
      dateRangeLabel = lines.join(' ');
    }
  }

  // 3. Đọc tab đang chọn (Chiến dịch / Nhóm quảng cáo / Quảng cáo) nếu có
  const selectedTab = doc.querySelector('[role="tablist"] [role="tab"][aria-selected="true"]');
  if (selectedTab) {
    const tabLines = extractCleanLines(selectedTab);
    if (tabLines.length > 0) {
      activeTabLabel = tabLines[0];
    }
  }

  return {
    accountName: accountName || 'không xác định',
    dateRangeLabel: dateRangeLabel || 'không xác định',
    isToday: isTodayDateLabel(dateRangeLabel),
    activeTabLabel,
  };
}

/**
 * Đọc tọa độ ngang (`left`) từ thuộc tính `style` để ghép cột chính xác trong FixedDataTable của Meta
 * khi các cột không có đủ `data-surface` cụ thể.
 * @param {Element} el
 * @returns {number | null}
 */
function parseStyleLeft(el) {
  const style = el.getAttribute('style') || '';
  const m = style.match(/(?:^|;)\s*left:\s*(-?\d+(?:\.\d+)?)px/i);
  return m ? Number(m[1]) : null;
}

function parseStyleNumber(styleStr, prop) {
  if (!styleStr) return null;
  const rx = new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?\\d+(?:\\.\\d+)?)px`, 'i');
  const m = styleStr.match(rx);
  return m ? Number(m[1]) : null;
}

/**
 * Tách giá trị chính và dòng chú thích phụ (chỉ báo kết quả, loại ngân sách...) từ một ô trong bảng Ads Manager.
 * @param {Element} cellEl
 * @returns {{ primaryText: string, secondaryText: string, fullText: string, tooltipName: string | null }}
 */
function extractCellContent(cellEl) {
  if (!cellEl) {
    return { primaryText: '', secondaryText: '', fullText: '', tooltipName: null };
  }
  const tooltipEl = cellEl.querySelector('[data-tooltip-content]');
  const tooltipName = tooltipEl ? (tooltipEl.getAttribute('data-tooltip-content') || '').trim() : null;

  const lines = extractCleanLines(cellEl);
  const primaryText = lines[0] || '';
  const secondaryText = lines.slice(1).join(' ').trim();
  const fullText = lines.join(' ').trim();

  return {
    primaryText,
    secondaryText,
    fullText,
    tooltipName: tooltipName || null,
  };
}

/**
 * Chiến lược 1: Đọc bảng FixedDataTable của Meta Ads Manager (`[data-surface^="/am/table/table_row:"]` hoặc `._4lg0`).
 * @param {Element} tableEl
 */
function extractMetaFixedDataTable(tableEl) {
  // Thu thập tiêu đề cột từ dòng header (`role="row"` đầu tiên hoặc các phần tử chứa `role="columnheader"` / `._1eyh`)
  const headerWrappers = Array.from(tableEl.querySelectorAll('._1eyh'));
  /** @type {Array<{ index: number, header: string, surface: string | null, globalLeft: number | null }>} */
  const columns = [];

  if (headerWrappers.length > 0) {
    headerWrappers.forEach((hw, idx) => {
      const localLeft = parseStyleLeft(hw) ?? 0;
      // Kiểm tra pane chứa nó có offset left không (ví dụ pane phải left: 487px)
      let paneOffset = 0;
      let parent = hw.parentElement;
      while (parent && parent !== tableEl) {
        const pLeft = parseStyleLeft(parent);
        if (pLeft !== null && pLeft > 0) {
          paneOffset += pLeft;
          break;
        }
        parent = parent.parentElement;
      }
      const surfEl = hw.querySelector('[data-surface]');
      const surface = surfEl ? surfEl.getAttribute('data-surface') : hw.getAttribute('data-surface');
      const colHeaderEl = hw.querySelector('[role="columnheader"]') || hw;
      const lines = extractCleanLines(colHeaderEl);
      columns.push({
        index: idx,
        header: lines.join(' ').trim(),
        surface: surface || null,
        globalLeft: paneOffset + localLeft,
      });
    });
  } else {
    const colHeaders = Array.from(tableEl.querySelectorAll('[role="columnheader"]'));
    colHeaders.forEach((ch, idx) => {
      const surfEl = ch.closest('[data-surface]') || ch.querySelector('[data-surface]');
      const lines = extractCleanLines(ch);
      columns.push({
        index: idx,
        header: lines.join(' ').trim(),
        surface: surfEl ? surfEl.getAttribute('data-surface') : null,
        globalLeft: null,
      });
    });
  }

  const columnMap = buildColumnMap(columns);
  const leftToColIndex = new Map();
  for (const col of columns) {
    if (col.globalLeft !== null) {
      leftToColIndex.set(Math.round(col.globalLeft), col.index);
    }
  }

  // Tìm tất cả wrapper dòng dữ liệu theo `data-surface="/am/table/table_row:<id>"`
  const allRowSurfaces = Array.from(
    tableEl.querySelectorAll('[data-surface^="/am/table/table_row:"]')
  ).filter((el) => {
    const s = el.getAttribute('data-surface') || '';
    return /^\/am\/table\/table_row:[^/]+$/.test(s);
  });

  if (allRowSurfaces.length === 0) {
    return null;
  }

  // Phát hiện virtual scrolling qua chiều cao nội dung so với số dòng thực sự render trong DOM
  let virtualScrollHint = false;
  const bodyContainer = tableEl.querySelector('._3h1j');
  if (bodyContainer) {
    const h = parseStyleNumber(bodyContainer.getAttribute('style') || '', 'height');
    // Nếu có thanh cuộn ngang/dọc khiến số cột render trong dòng ít hơn số cột header
    if (h && allRowSurfaces.length > 0 && columns.length > 0) {
      const firstRowCells = allRowSurfaces[0].querySelectorAll('._4lg0').length;
      if (firstRowCells > 0 && firstRowCells < columns.length - 2) {
        virtualScrollHint = true;
      }
    }
  }

  const rawRows = [];
  let skippedSummaryRows = 0;
  let expectedTotalCount = null;
  let horizontallyVirtualized = virtualScrollHint;

  allRowSurfaces.forEach((rowEl, rowIdx) => {
    const rowSurface = rowEl.getAttribute('data-surface') || '';
    const isFooterPagelet = Boolean(rowEl.closest('[data-pagelet*="footerRow"]'));

    /** @type {Record<number, ReturnType<typeof extractCellContent>>} */
    const cellByColIndex = {};
    /** @type {Record<string, ReturnType<typeof extractCellContent>>} */
    const cellByKey = {};

    const cellEls = Array.from(rowEl.querySelectorAll('._4lg0'));
    if (columns.length > 0 && cellEls.length < columns.length - 2) {
      horizontallyVirtualized = true;
    }

    cellEls.forEach((cellEl, cellPos) => {
      const content = extractCellContent(cellEl);
      const cellSurfWrapper = cellEl.closest('[data-surface*="/table_cell:"]');
      const cellSurface = cellSurfWrapper ? cellSurfWrapper.getAttribute('data-surface') : null;

      // Ghép theo globalLeft trước để khớp chính xác với tiêu đề cột đang hiển thị
      const localLeft = parseStyleLeft(cellEl);
      let matchedColIdx = undefined;
      if (localLeft !== null) {
        let paneOffset = 0;
        let p = cellEl.parentElement;
        while (p && p !== rowEl) {
          const pLeft = parseStyleLeft(p);
          if (pLeft !== null && pLeft > 0) {
            paneOffset += pLeft;
            break;
          }
          p = p.parentElement;
        }
        const gLeft = Math.round(paneOffset + localLeft);
        matchedColIdx = leftToColIndex.get(gLeft);
      }

      if (matchedColIdx === undefined && cellPos < columns.length && leftToColIndex.size === 0) {
        matchedColIdx = cellPos;
      }

      if (matchedColIdx !== undefined) {
        cellByColIndex[matchedColIdx] = content;
      }

      const mappedKey = mapSurfaceToColumnKey(cellSurface);
      if (mappedKey && !cellByKey[mappedKey]) {
        cellByKey[mappedKey] = content;
      }
    });

    const getField = (key) => {
      const colIdx = columnMap.indexByKey[key];
      if (colIdx !== undefined && cellByColIndex[colIdx]) {
        return cellByColIndex[colIdx];
      }
      if (cellByKey[key]) {
        return cellByKey[key];
      }
      return { primaryText: '', secondaryText: '', fullText: '', tooltipName: null };
    };

    const nameField = getField('name');
    const deliveryField = getField('delivery');
    const effectiveName = nameField.tooltipName || nameField.primaryText;

    const summaryCheck = detectSummaryRow({
      rowSurface,
      isFooterPagelet,
      name: effectiveName || nameField.fullText,
      delivery: deliveryField.primaryText,
      rawCells: Object.values(cellByColIndex).map((c) => c.fullText),
    });

    if (summaryCheck.isSummary) {
      skippedSummaryRows++;
      if (summaryCheck.expectedTotalCount !== null) {
        expectedTotalCount = summaryCheck.expectedTotalCount;
      }
      return;
    }

    const rowIdMatch = rowSurface.match(/table_row:([^/]+)$/);
    const rowId = rowIdMatch ? rowIdMatch[1] : `dom-row-${rowIdx}`;

    rawRows.push(buildAdRecordFromFields(rowId, rowIdx, getField));
  });

  return {
    tableType: 'meta-fixed-data-table',
    columns,
    columnMap,
    rawRows,
    skippedSummaryRows,
    expectedTotalCount,
    horizontallyVirtualized,
  };
}

/**
 * Chiến lược 2: Đọc bảng HTML chuẩn (`<table>`) hoặc ARIA Grid (`[role="grid"]` / `[role="table"]` thông thường).
 * @param {Element} containerEl
 */
function extractStandardOrAriaTable(containerEl) {
  const isHtmlTable = containerEl.tagName && containerEl.tagName.toLowerCase() === 'table';

  /** @type {Array<{ index: number, header: string, surface: string | null }>} */
  const columns = [];
  let dataRowEls = [];

  if (isHtmlTable) {
    const headerRow =
      containerEl.querySelector('thead tr') ||
      containerEl.querySelector('tr');
    if (!headerRow) return null;

    const ths = Array.from(headerRow.querySelectorAll('th, td'));
    ths.forEach((th, idx) => {
      columns.push({
        index: idx,
        header: extractCleanLines(th).join(' ').trim(),
        surface: th.getAttribute('data-surface') || null,
      });
    });

    const tbodyRows = Array.from(containerEl.querySelectorAll('tbody tr'));
    const tfootRows = Array.from(containerEl.querySelectorAll('tfoot tr'));
    if (tbodyRows.length > 0) {
      dataRowEls = [...tbodyRows, ...tfootRows];
    } else {
      const allTrs = Array.from(containerEl.querySelectorAll('tr'));
      dataRowEls = allTrs.slice(1);
    }
  } else {
    // ARIA Grid / Table
    const allRows = Array.from(containerEl.querySelectorAll('[role="row"]'));
    let headerRowEl = allRows.find((r) => r.querySelector('[role="columnheader"]')) || null;

    if (headerRowEl) {
      const colHeaders = Array.from(headerRowEl.querySelectorAll('[role="columnheader"]'));
      colHeaders.forEach((ch, idx) => {
        columns.push({
          index: idx,
          header: extractCleanLines(ch).join(' ').trim(),
          surface: ch.getAttribute('data-surface') || null,
        });
      });
      dataRowEls = allRows.filter((r) => r !== headerRowEl);
    } else {
      const colHeaders = Array.from(containerEl.querySelectorAll('[role="columnheader"]'));
      if (colHeaders.length === 0) return null;
      colHeaders.forEach((ch, idx) => {
        columns.push({
          index: idx,
          header: extractCleanLines(ch).join(' ').trim(),
          surface: ch.getAttribute('data-surface') || null,
        });
      });
      dataRowEls = allRows;
    }
  }

  const columnMap = buildColumnMap(columns);
  if (
    columnMap.indexByKey.name === undefined &&
    columnMap.indexByKey.spend === undefined &&
    columnMap.indexByKey.results === undefined
  ) {
    return null;
  }

  // Kiểm tra aria-rowcount để phát hiện virtual scrolling trên ARIA grid
  const ariaRowCountAttr = containerEl.getAttribute('aria-rowcount');
  let ariaExpectedDataRows = null;
  if (ariaRowCountAttr && /^\d+$/.test(ariaRowCountAttr.trim())) {
    const totalAriaRows = Number(ariaRowCountAttr.trim());
    // Trừ 1 dòng header (và 1 dòng tổng nếu có)
    if (totalAriaRows > 1) {
      ariaExpectedDataRows = totalAriaRows - 1;
    }
  }

  const rawRows = [];
  let skippedSummaryRows = 0;
  let expectedTotalCount = null;

  dataRowEls.forEach((rowEl, rowIdx) => {
    const isFooter =
      Boolean(rowEl.closest('tfoot')) ||
      Boolean(rowEl.closest('[data-pagelet*="footer"]')) ||
      rowEl.getAttribute('data-total-row') === 'true';

    const cellNodes = isHtmlTable
      ? Array.from(rowEl.querySelectorAll('td, th'))
      : Array.from(rowEl.querySelectorAll('[role="gridcell"], [role="cell"], [role="rowheader"]'));

    if (cellNodes.length === 0) return;

    const extractedCells = cellNodes.map((c) => extractCellContent(c));
    const getField = (key) => {
      const colIdx = columnMap.indexByKey[key];
      if (colIdx !== undefined && colIdx < extractedCells.length) {
        return extractedCells[colIdx];
      }
      return { primaryText: '', secondaryText: '', fullText: '', tooltipName: null };
    };

    const nameField = getField('name');
    const deliveryField = getField('delivery');
    const effectiveName = nameField.tooltipName || nameField.primaryText;

    const summaryCheck = detectSummaryRow({
      rowSurface: rowEl.getAttribute('data-surface') || null,
      isFooterPagelet: isFooter,
      name: effectiveName || nameField.fullText,
      delivery: deliveryField.primaryText,
      rawCells: extractedCells.map((c) => c.fullText),
    });

    if (summaryCheck.isSummary) {
      skippedSummaryRows++;
      if (summaryCheck.expectedTotalCount !== null) {
        expectedTotalCount = summaryCheck.expectedTotalCount;
      }
      return;
    }

    const rowId =
      rowEl.getAttribute('data-row-id') ||
      rowEl.getAttribute('data-id') ||
      rowEl.getAttribute('aria-rowindex') ||
      `table-row-${rowIdx}`;

    rawRows.push(buildAdRecordFromFields(`${rowId}-${rowIdx}`, rowIdx, getField));
  });

  if (expectedTotalCount === null && ariaExpectedDataRows !== null) {
    const adjusted = ariaExpectedDataRows - skippedSummaryRows;
    if (adjusted > rawRows.length) {
      expectedTotalCount = adjusted;
    }
  }

  return {
    tableType: isHtmlTable ? 'html-table' : 'aria-grid',
    columns,
    columnMap,
    rawRows,
    skippedSummaryRows,
    expectedTotalCount,
    horizontallyVirtualized: false,
  };
}

/**
 * Chuyển các trường văn bản của một dòng DOM thành `AdRowRecord` chuẩn.
 */
function buildAdRecordFromFields(rowId, rowIdx, getField) {
  const nameField = getField('name');
  const placementField = getField('placement');
  const deliveryField = getField('delivery');
  const attrField = getField('attributionSetting');

  // Chọn đúng MỘT cột kết quả (ưu tiên `results`, nếu không có mới dùng `messagingConversationsStarted`, tuyệt đối không cộng `resultsInitial`)
  let resultsField = getField('results');
  let forcedMessaging = false;
  if (!resultsField.fullText) {
    const msgField = getField('messagingConversationsStarted');
    if (msgField.fullText) {
      resultsField = msgField;
      forcedMessaging = true;
    }
  }

  const indicatorField = getField('resultIndicator');
  const cprField = getField('costPerResult');
  const budgetField = getField('budget');
  const budgetTypeField = getField('budgetType');
  const spendField = getField('spend');
  const impField = getField('impressions');
  const reachField = getField('reach');
  const cpmField = getField('cpm');
  const freqField = getField('frequency');
  const clicksField = getField('linkClicks');
  const ctrField = getField('ctrLink');
  const cpcField = getField('cpcLink');
  const purchasesField = getField('purchases');
  const startField = getField('startDate');
  const endField = getField('endDate');

  const resultsParsed = parseLocaleNumber(resultsField.primaryText, { preferThousandDot: true });
  const results = resultsParsed ?? 0;

  // Chỉ báo kết quả: lấy từ cột Chỉ báo kết quả nếu có, hoặc dòng phụ bên dưới ô Kết quả / ô Chi phí trên mỗi kết quả
  const indicatorSource = forcedMessaging
    ? 'messaging_conversation_started'
    : indicatorField.primaryText || resultsField.secondaryText || '';
  const resultMeta = normalizeResultType(indicatorSource, cprField.secondaryText);

  const spendParsed = parseLocaleNumber(spendField.primaryText, { preferThousandDot: true });
  const cprParsed = parseLocaleNumber(cprField.primaryText, { preferThousandDot: true });
  const budgetParsed = parseLocaleNumber(budgetField.primaryText, { preferThousandDot: true });
  const impParsed = parseLocaleNumber(impField.primaryText, { preferThousandDot: true });
  const reachParsed = parseLocaleNumber(reachField.primaryText, { preferThousandDot: true });
  const cpmParsed = parseLocaleNumber(cpmField.primaryText, { preferThousandDot: true });
  // Tần suất và CTR trên UI tiếng Việt dùng dấu phẩy (1,05 / 4,37%), tiếng Anh dùng dấu chấm (1.05 / 4.37%)
  const freqParsed = parseLocaleNumber(freqField.primaryText, { preferThousandDot: false });
  const ctrParsed = parseLocaleNumber(ctrField.primaryText, { preferThousandDot: false });
  const clicksParsed = parseLocaleNumber(clicksField.primaryText, { preferThousandDot: true });
  const cpcParsed = parseLocaleNumber(cpcField.primaryText, { preferThousandDot: true });
  const purchasesParsed = parseLocaleNumber(purchasesField.primaryText, { preferThousandDot: true });

  const detectedRowCurrency =
    detectCurrency(spendField.fullText) ||
    detectCurrency(cprField.fullText) ||
    detectCurrency(budgetField.fullText) ||
    detectCurrency(cpcField.fullText) ||
    null;

  const cleanName = (nameField.tooltipName || nameField.primaryText || `(Nhóm #${rowIdx + 1})`).trim();

  return {
    record: {
      rowId: String(rowId),
      entityKey: `${cleanName}__dom_${rowId}`,
      adSetId: /^\d+unit$/.test(String(rowId)) ? String(rowId).replace(/unit$/, '') : null,
      name: cleanName,
      placement: placementField.primaryText || null,
      delivery: deliveryField.primaryText || null,
      attributionSetting: attrField.fullText || null,
      results,
      hasResultsValue: resultsParsed !== null,
      resultTypeKey: resultMeta.key,
      resultTypeLabel: resultMeta.label,
      isMessagingResult: resultMeta.isMessaging,
      costPerResultReported: cprParsed,
      budget: budgetParsed,
      budgetType: budgetTypeField.primaryText || budgetField.secondaryText || null,
      spend: spendParsed ?? 0,
      hasSpendCell: Boolean(spendField.fullText),
      impressions: impParsed,
      reach: reachParsed,
      cpmReported: cpmParsed,
      frequencyReported: freqParsed,
      linkClicksExplicit: clicksParsed,
      ctrLinkReported: ctrParsed,
      cpcLinkReported: cpcParsed,
      purchases: purchasesParsed,
      startDate: startField.primaryText || null,
      endDate: endField.primaryText || null,
      reportStart: null,
      reportEnd: null,
    },
    detectedRowCurrency,
  };
}

/**
 * Quét trang hiện tại để trích xuất bảng quảng cáo đang mở cùng ngữ cảnh và cảnh báo đầy đủ.
 *
 * @param {Document} doc
 */
export function scanAdsManagerDOM(doc) {
  const context = extractPageContext(doc);

  // Tìm các ứng viên bảng bên ngoài bảng điều khiển của chính công cụ
  const candidates = Array.from(
    doc.querySelectorAll('[role="table"], [role="grid"], table')
  ).filter((el) => !el.closest(`#${PANEL_ROOT_ID}`));

  let extracted = null;

  for (const el of candidates) {
    if (el.querySelector('[data-surface^="/am/table/table_row:"]') || el.querySelector('._4lg0')) {
      const res = extractMetaFixedDataTable(el);
      if (res && (res.rawRows.length > 0 || res.columns.length > 0)) {
        extracted = res;
        break;
      }
    }
    const stdRes = extractStandardOrAriaTable(el);
    if (stdRes && stdRes.rawRows.length > 0) {
      extracted = stdRes;
      break;
    }
  }

  if (!extracted) {
    return {
      foundTable: false,
      tableType: null,
      context,
      records: [],
      currency: 'VND',
      skippedSummaryRows: 0,
      readRowCount: 0,
      expectedTotalCount: null,
      isPartialRows: false,
      horizontallyVirtualized: false,
      missingSpendColumnInViewport: false,
      warnings: [
        'Chưa tìm thấy bảng dữ liệu Ads Manager đang mở trên giao diện hiện tại (hoặc trang đang tải). Bạn vẫn có thể nhập file CSV/TSV để phân tích.',
      ],
    };
  }

  const records = extracted.rawRows.map((item) => item.record);
  const rowCurrencies = extracted.rawRows.map((item) => item.detectedRowCurrency).filter(Boolean);
  const currency =
    extracted.columnMap.detectedCurrency ||
    rowCurrencies[0] ||
    'VND';

  const readRowCount = records.length;
  const expectedTotalCount = extracted.expectedTotalCount;
  const isPartialRows =
    expectedTotalCount !== null && expectedTotalCount > readRowCount;

  const missingSpendColumnInViewport =
    records.length > 0 && records.every((r) => !r.hasSpendCell);

  /** @type {string[]} */
  const warnings = [];

  if (isPartialRows) {
    warnings.push(
      `Giao diện đang dùng virtual scrolling: công cụ đọc được ${readRowCount}/${expectedTotalCount} dòng đang hiển thị trên DOM. Số liệu tổng hợp từ bảng trực tiếp có thể chưa đầy đủ — hãy xuất và nhập file CSV/TSV để có đủ 100% dòng.`
    );
  } else if (extracted.tableType === 'meta-fixed-data-table' && expectedTotalCount === null && readRowCount >= 12) {
    warnings.push(
      `Đã đọc ${readRowCount} dòng đang hiển thị trên bảng (không đọc được dòng tổng đối chiếu). Nếu tài khoản có nhiều nhóm hơn khung nhìn, bảng ảo hóa của Meta có thể chưa tải hết các dòng phía dưới.`
    );
  }

  if (extracted.horizontallyVirtualized || missingSpendColumnInViewport) {
    const missingCols = [];
    if (missingSpendColumnInViewport) missingCols.push('Số tiền đã chi tiêu');
    if (records.every((r) => r.impressions === null)) missingCols.push('Lượt hiển thị');
    if (records.every((r) => r.ctrLinkReported === null && r.linkClicksExplicit === null)) {
      missingCols.push('CTR / Lượt nhấp liên kết');
    }
    if (missingCols.length > 0) {
      warnings.push(
        `Một số cột nằm ngoài vùng hiển thị ngang của bảng ảo hóa (${missingCols.join(', ')}) nên chưa xuất hiện trong DOM hiện tại. Cuộn ngang bảng hoặc nhập CSV/TSV để có đầy đủ chỉ số.`
      );
    }
  }

  if (extracted.columnMap.hasInitialResultsColumn) {
    warnings.push(
      'Bảng có cả cột "Kết quả" và "Kết quả (ban đầu)". Công cụ chỉ đọc cột "Kết quả" đang chọn, không cộng hai cột.'
    );
  }

  return {
    foundTable: true,
    tableType: extracted.tableType,
    context,
    columnMap: extracted.columnMap,
    records,
    currency,
    skippedSummaryRows: extracted.skippedSummaryRows,
    readRowCount,
    expectedTotalCount,
    isPartialRows,
    horizontallyVirtualized: extracted.horizontallyVirtualized,
    missingSpendColumnInViewport,
    warnings,
  };
}
