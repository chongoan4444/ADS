/**
 * Module đọc và phân tích file CSV / TSV xuất từ Meta Ads Manager ngay trên trình duyệt (client-side).
 *
 * Hỗ trợ:
 * - UTF-8 BOM (`\uFEFF`)
 * - Tự động nhận diện dấu phân cách: Tab (`\t`), dấu chấm phẩy (`;`), dấu phẩy (`,`)
 * - Trường bao bởi dấu ngoặc kép `"..."`, ký tự ngoặc kép thoát `""`, và xuống dòng bên trong trường có ngoặc kép
 * - Số định dạng kiểu Việt Nam (`1.798.591 đ`, `1.046`, `4,37%`) lẫn số chuẩn xuất Excel/CSV (`115052`, `1.046493`)
 * - Bỏ qua dòng tổng cộng của Ads Manager để tránh cộng trùng
 * - Giữ nguyên từng dòng riêng biệt kể cả khi trùng tên nhóm quảng cáo
 */

import {
  parseLocaleNumber,
  parseDateISO,
  detectCurrency,
} from './numbers.mjs';
import {
  buildColumnMap,
  normalizeResultType,
  detectSummaryRow,
  matchColumnKey,
} from './columns.mjs';

/**
 * Tự động phát hiện ký tự phân cách cột từ dòng tiêu đề đầu tiên không rỗng.
 * @param {string} text
 * @returns {string}
 */
export function detectDelimiter(text) {
  const sampleLines = [];
  let inQuotes = false;
  let current = '';
  for (let i = 0; i < text.length && sampleLines.length < 5; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (current.trim().length > 0) {
        sampleLines.push(current);
      }
      current = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 && sampleLines.length < 5) {
    sampleLines.push(current);
  }

  const headerLine = sampleLines[0] || '';
  const candidates = ['\t', ';', ','];
  let bestDelim = ',';
  let bestCount = -1;

  for (const delim of candidates) {
    let count = 0;
    let q = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') {
        if (q && headerLine[i + 1] === '"') i++;
        else q = !q;
      } else if (ch === delim && !q) {
        count++;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

/**
 * Tách nội dung CSV/TSV thành mảng 2 chiều các chuỗi.
 * @param {string} rawText
 * @param {string} [forcedDelimiter]
 * @returns {{ rows: string[][], delimiter: string }}
 */
export function parseDelimitedMatrix(rawText, forcedDelimiter) {
  if (typeof rawText !== 'string') {
    throw new Error('Nội dung file không hợp lệ (không phải văn bản UTF-8).');
  }

  // Gỡ bỏ UTF-8 BOM nếu có ở đầu file
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) {
    throw new Error('File trống, không có dữ liệu để phân tích.');
  }

  const delimiter = forcedDelimiter || detectDelimiter(text);
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"' && currentField.trim() === '') {
      inQuotes = true;
      currentField = '';
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error('File CSV/TSV bị lỗi định dạng: thiếu dấu ngoặc kép đóng (").');
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== '')) {
      rows.push(currentRow);
    }
  }

  return { rows, delimiter };
}

/**
 * Tìm dòng chứa tiêu đề cột trong trường hợp file xuất có 1-3 dòng ghi chú phía trên.
 * @param {string[][]} matrix
 * @returns {number}
 */
function findHeaderRowIndex(matrix) {
  const maxScan = Math.min(matrix.length, 10);
  let bestIdx = 0;
  let bestScore = 0;

  for (let r = 0; r < maxScan; r++) {
    let score = 0;
    for (const cell of matrix[r]) {
      if (matchColumnKey(cell)) {
        score++;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return bestScore >= 2 ? bestIdx : 0;
}

/**
 * Chuyển một ô số liệu từ CSV/TSV sang số, có xét đến định dạng của cột (số nguyên/tiền tệ hay tỷ lệ thập phân).
 * @param {string | undefined} rawCell
 * @param {{ isRatio?: boolean }} [opts]
 * @returns {number | null}
 */
function parseCsvMetric(rawCell, opts = {}) {
  if (rawCell === undefined || rawCell === null) return null;
  const trimmed = rawCell.trim();
  if (!trimmed) return null;

  if (opts.isRatio) {
    // Với Tần suất, CTR: trong CSV chuẩn của Meta xuất kiểu "1.046493" hoặc "4.36747",
    // hoặc kiểu tiếng Việt "1,05" / "4,37%". Nếu có đúng "1.046" ở cột tần suất/CTR thì 1.046 là 1,046 (vì tần suất ~1.x),
    // còn ở cột tiền tệ / lượt hiển thị / người tiếp cận / kết quả thì "1.046" chắc chắn là 1.046 (một nghìn không trăm bốn mươi sáu).
    return parseLocaleNumber(trimmed, { preferThousandDot: false });
  }

  return parseLocaleNumber(trimmed, { preferThousandDot: true });
}

/**
 * Phân tích nội dung file CSV/TSV xuất từ Meta Ads Manager thành danh sách bản ghi chuẩn hóa.
 *
 * @param {string} rawText
 * @param {{ resultColumnPreference?: 'results' | 'resultsInitial' | 'messagingConversationsStarted' }} [options]
 * @returns {{
 *   records: Array<import('./metrics.mjs').AdRowRecord>,
 *   skippedSummaryRows: number,
 *   expectedTotalCount: number | null,
 *   currency: string,
 *   columnMap: ReturnType<typeof buildColumnMap>,
 *   warnings: string[],
 *   dateRange: { start: string | null, end: string | null, uniqueDays: string[], isDailyBreakdown: boolean }
 * }}
 */
export function parseAdsReportText(rawText, options = {}) {
  const { rows: matrix } = parseDelimitedMatrix(rawText);
  if (matrix.length < 2) {
    throw new Error('File không có dòng dữ liệu nào bên dưới tiêu đề cột.');
  }

  const headerRowIdx = findHeaderRowIndex(matrix);
  const headerCells = matrix[headerRowIdx];

  const columnDefs = headerCells.map((header, index) => ({ index, header }));
  const columnMap = buildColumnMap(columnDefs);
  const idx = columnMap.indexByKey;

  // Kiểm tra các cột bắt buộc tối thiểu
  const missingColumns = [];
  if (idx.name === undefined) {
    missingColumns.push('Tên nhóm quảng cáo (Ad set name)');
  }
  if (idx.spend === undefined) {
    missingColumns.push('Số tiền đã chi tiêu (Amount spent)');
  }
  const hasAnyResultCol =
    idx.results !== undefined ||
    idx.messagingConversationsStarted !== undefined ||
    idx.resultsInitial !== undefined;
  if (!hasAnyResultCol) {
    missingColumns.push('Kết quả (Results) hoặc Lượt bắt đầu cuộc trò chuyện qua tin nhắn');
  }

  if (missingColumns.length > 0) {
    throw new Error(
      `Thiếu cột quan trọng trong file nhập: ${missingColumns.join(', ')}. Vui lòng xuất CSV/TSV từ Ads Manager có đủ các cột này.`
    );
  }

  // Chọn đúng MỘT cột kết quả duy nhất theo lựa chọn (không bao giờ cộng Kết quả + Kết quả ban đầu)
  const pref = options.resultColumnPreference || 'results';
  let activeResultKey = 'results';
  let activeIndicatorKey = 'resultIndicator';

  if (pref === 'resultsInitial' && idx.resultsInitial !== undefined) {
    activeResultKey = 'resultsInitial';
    activeIndicatorKey = 'resultIndicatorInitial';
  } else if (pref === 'messagingConversationsStarted' && idx.messagingConversationsStarted !== undefined) {
    activeResultKey = 'messagingConversationsStarted';
    activeIndicatorKey = '';
  } else if (idx.results !== undefined) {
    activeResultKey = 'results';
    activeIndicatorKey = 'resultIndicator';
  } else if (idx.messagingConversationsStarted !== undefined) {
    activeResultKey = 'messagingConversationsStarted';
    activeIndicatorKey = '';
  } else {
    activeResultKey = 'resultsInitial';
    activeIndicatorKey = 'resultIndicatorInitial';
  }

  const warnings = [];
  if (columnMap.hasInitialResultsColumn && idx.results !== undefined) {
    const chosenLabel =
      activeResultKey === 'resultsInitial'
        ? columnMap.headerByKey.resultsInitial || 'Kết quả (ban đầu)'
        : columnMap.headerByKey.results || 'Kết quả';
    warnings.push(
      `Báo cáo có cả hai cột "Kết quả" và "Kết quả (ban đầu)". Công cụ chỉ dùng cột "${chosenLabel}" để phân tích, không cộng gộp hai cột.`
    );
  }

  let detectedCurrency = columnMap.detectedCurrency;
  let skippedSummaryRows = 0;
  let expectedTotalCount = null;
  const records = [];
  const daySet = new Set();
  let minStart = null;
  let maxEnd = null;
  let multiDaySingleRowDetected = false;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const getCell = (key) => {
      const colIndex = idx[key];
      return colIndex !== undefined && colIndex < cells.length ? cells[colIndex] : '';
    };

    const rawName = getCell('name');
    const rawDelivery = getCell('delivery');
    const summaryCheck = detectSummaryRow({
      name: rawName,
      delivery: rawDelivery,
      rawCells: cells,
    });

    if (summaryCheck.isSummary) {
      skippedSummaryRows++;
      if (summaryCheck.expectedTotalCount !== null) {
        expectedTotalCount = summaryCheck.expectedTotalCount;
      }
      continue;
    }

    const rawSpend = getCell('spend');
    if (!detectedCurrency) {
      detectedCurrency = detectCurrency(rawSpend) || detectCurrency(getCell('budget'));
    }

    const spend = parseCsvMetric(rawSpend) ?? 0;
    const rawResults = getCell(activeResultKey);
    const resultsParsed = parseCsvMetric(rawResults);
    const results = resultsParsed ?? 0;

    const rawIndicator =
      activeResultKey === 'messagingConversationsStarted'
        ? 'messaging_conversation_started'
        : activeIndicatorKey
          ? getCell(activeIndicatorKey)
          : '';
    const resultMeta = normalizeResultType(rawIndicator);

    const impressions = parseCsvMetric(getCell('impressions'));
    const reach = parseCsvMetric(getCell('reach'));
    const frequency = parseCsvMetric(getCell('frequency'), { isRatio: true });
    const cpm = parseCsvMetric(getCell('cpm'));
    const budget = parseCsvMetric(getCell('budget'));
    const costPerResultReported = parseCsvMetric(getCell('costPerResult'));

    const linkClicksExplicit = parseCsvMetric(getCell('linkClicks'));
    const ctrLink = parseCsvMetric(getCell('ctrLink'), { isRatio: true });
    const cpcLink = parseCsvMetric(getCell('cpcLink'));
    const purchases = parseCsvMetric(getCell('purchases'));

    const reportStart = parseDateISO(getCell('reportStart'));
    const reportEnd = parseDateISO(getCell('reportEnd')) || reportStart;

    if (reportStart) {
      if (!minStart || reportStart < minStart) minStart = reportStart;
    }
    if (reportEnd) {
      if (!maxEnd || reportEnd > maxEnd) maxEnd = reportEnd;
    }
    if (reportStart && reportEnd) {
      if (reportStart === reportEnd) {
        daySet.add(reportStart);
      } else {
        multiDaySingleRowDetected = true;
      }
    }

    // Mỗi dòng giữ một rowId độc lập để KHÔNG gộp 2 nhóm quảng cáo chỉ vì trùng tên
    const adSetIdRaw = getCell('adSetId').trim();
    const rowId = adSetIdRaw ? `id:${adSetIdRaw}:r${r}` : `csv-row-${r}`;

    records.push({
      rowId,
      entityKey: adSetIdRaw || `${rawName.trim()}__line_${r}`,
      adSetId: adSetIdRaw || null,
      name: rawName.trim() || `(Dòng ${r})`,
      placement: getCell('placement').trim() || null,
      platform: getCell('platform').trim() || null,
      delivery: rawDelivery.trim() || null,
      attributionSetting: getCell('attributionSetting').trim() || null,
      results,
      hasResultsValue: resultsParsed !== null && rawResults.trim() !== '',
      resultTypeKey: resultMeta.key,
      resultTypeLabel: resultMeta.label,
      isMessagingResult: resultMeta.isMessaging,
      costPerResultReported,
      budget,
      budgetType: getCell('budgetType').trim() || null,
      spend,
      impressions,
      reach,
      cpmReported: cpm,
      frequencyReported: frequency,
      linkClicksExplicit,
      ctrLinkReported: ctrLink,
      cpcLinkReported: cpcLink,
      purchases,
      startDate: getCell('startDate').trim() || null,
      endDate: getCell('endDate').trim() || null,
      reportStart,
      reportEnd,
    });
  }

  if (records.length === 0) {
    throw new Error('Không tìm thấy dòng nhóm quảng cáo hợp lệ nào trong file (chỉ có tiêu đề hoặc dòng tổng).');
  }

  const uniqueDays = Array.from(daySet).sort();
  const isDailyBreakdown = uniqueDays.length >= 1 && !multiDaySingleRowDetected;

  return {
    records,
    skippedSummaryRows,
    expectedTotalCount,
    currency: detectedCurrency || 'VND',
    columnMap,
    warnings,
    dateRange: {
      start: minStart,
      end: maxEnd,
      uniqueDays,
      isDailyBreakdown,
    },
  };
}
