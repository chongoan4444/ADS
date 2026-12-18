/**
 * Module tính toán chỉ số quảng cáo, tổng hợp có trọng số, tách theo loại kết quả,
 * và phân tích xu hướng / so sánh kỳ tương đương theo ngày.
 *
 * Nguyên tắc bất biến:
 * 1. KHÔNG lấy trung bình cộng CPA của từng nhóm -> Giá bình quân/kết quả = Tổng chi tiêu / Tổng kết quả.
 * 2. KHÔNG cộng gộp kết quả khi khác loại kết quả -> tách thành các nhóm theo `resultTypeKey`.
 * 3. KHÔNG cộng `reach` (người tiếp cận) giữa các nhóm hoặc các ngày để làm reach duy nhất.
 * 4. KHÔNG hiển thị tần suất tổng hợp như con số chính xác khi không có reach duy nhất đáng tin cậy.
 * 5. KHÔNG gộp các dòng chỉ vì chúng trùng tên nhóm quảng cáo ở bảng hiện tại.
 * 6. Tỷ lệ chat / nhấp liên kết chỉ là chỉ số chẩn đoán gần đúng (ghi chú khác biệt cửa sổ ghi nhận).
 */

import { diffDaysInclusive, addDaysISO } from './numbers.mjs';

/**
 * @typedef {Object} AdRowRecord
 * @property {string} rowId
 * @property {string} [entityKey]
 * @property {string | null} [adSetId]
 * @property {string} name
 * @property {string | null} [delivery]
 * @property {string | null} [attributionSetting]
 * @property {number} results
 * @property {boolean} [hasResultsValue]
 * @property {string} resultTypeKey
 * @property {string} resultTypeLabel
 * @property {boolean} isMessagingResult
 * @property {number | null} [costPerResultReported]
 * @property {number | null} [budget]
 * @property {string | null} [budgetType]
 * @property {number} spend
 * @property {number | null} [impressions]
 * @property {number | null} [reach]
 * @property {number | null} [cpmReported]
 * @property {number | null} [frequencyReported]
 * @property {number | null} [linkClicksExplicit]
 * @property {number | null} [ctrLinkReported]
 * @property {number | null} [cpcLinkReported]
 * @property {string | null} [startDate]
 * @property {string | null} [endDate]
 * @property {string | null} [reportStart]
 * @property {string | null} [reportEnd]
 */

/**
 * Suy ra lượt nhấp liên kết (link clicks) cho MỘT dòng quảng cáo:
 * - Ưu tiên cột `linkClicksExplicit` nếu bảng/CSV có sẵn cột Lượt nhấp liên kết.
 * - Nếu không có cột đó nhưng có đủ `spend > 0` và `cpcLinkReported > 0`: `spend / cpcLinkReported`.
 * - Hoặc có đủ `impressions > 0` và `ctrLinkReported >= 0`: `impressions * (ctrLinkReported / 100)`.
 *
 * @param {AdRowRecord} row
 * @returns {{ linkClicks: number | null, isDerived: boolean }}
 */
export function resolveRowLinkClicks(row) {
  if (row.linkClicksExplicit !== null && row.linkClicksExplicit !== undefined && Number.isFinite(row.linkClicksExplicit)) {
    return { linkClicks: row.linkClicksExplicit, isDerived: false };
  }
  if (
    row.spend !== null &&
    row.spend !== undefined &&
    row.spend > 0 &&
    row.cpcLinkReported !== null &&
    row.cpcLinkReported !== undefined &&
    row.cpcLinkReported > 0
  ) {
    return { linkClicks: Math.round(row.spend / row.cpcLinkReported), isDerived: true };
  }
  if (
    row.impressions !== null &&
    row.impressions !== undefined &&
    row.impressions > 0 &&
    row.ctrLinkReported !== null &&
    row.ctrLinkReported !== undefined &&
    row.ctrLinkReported >= 0
  ) {
    return { linkClicks: Math.round((row.impressions * row.ctrLinkReported) / 100), isDerived: true };
  }
  return { linkClicks: null, isDerived: false };
}

/**
 * Tính đầy đủ chỉ số cấp từng dòng nhóm quảng cáo (không gộp các dòng trùng tên).
 *
 * @param {AdRowRecord} row
 */
export function computeRowMetrics(row) {
  const spend = Number.isFinite(row.spend) ? row.spend : 0;
  const results = Number.isFinite(row.results) ? row.results : 0;
  const impressions = row.impressions !== null && row.impressions !== undefined && Number.isFinite(row.impressions)
    ? row.impressions
    : null;
  const reach = row.reach !== null && row.reach !== undefined && Number.isFinite(row.reach)
    ? row.reach
    : null;

  // Giá trên mỗi kết quả / cuộc trò chuyện: ưu tiên tính từ spend / results nếu có đủ cả hai;
  // nếu bảng DOM đang cuộn khuất cột Chi tiêu nhưng có sẵn cột Chi phí/kết quả, giữ giá trị báo cáo kèm cờ
  let costPerResult = null;
  let spendEstimatedFromCpr = false;
  let effectiveSpend = spend;

  if (spend > 0 && results > 0) {
    costPerResult = spend / results;
  } else if (
    spend === 0 &&
    results > 0 &&
    row.costPerResultReported !== null &&
    row.costPerResultReported !== undefined &&
    row.costPerResultReported > 0
  ) {
    costPerResult = row.costPerResultReported;
    effectiveSpend = results * row.costPerResultReported;
    spendEstimatedFromCpr = true;
  }

  // CPM = chi tiêu / lượt hiển thị * 1.000
  let cpm = null;
  if (effectiveSpend > 0 && impressions !== null && impressions > 0) {
    cpm = (effectiveSpend / impressions) * 1000;
  } else if (row.cpmReported !== null && row.cpmReported !== undefined && Number.isFinite(row.cpmReported)) {
    cpm = row.cpmReported;
  }

  // Tần suất cấp từng nhóm quảng cáo = lượt hiển thị / người tiếp cận (hoặc giá trị cột Tần suất của chính dòng đó)
  let frequency = null;
  if (impressions !== null && impressions > 0 && reach !== null && reach > 0) {
    frequency = impressions / reach;
  } else if (row.frequencyReported !== null && row.frequencyReported !== undefined && Number.isFinite(row.frequencyReported)) {
    frequency = row.frequencyReported;
  }

  // Lượt nhấp liên kết, CTR liên kết, CPC liên kết
  const { linkClicks, isDerived: linkClicksDerived } = resolveRowLinkClicks({
    ...row,
    spend: effectiveSpend,
  });

  let ctrLink = null;
  if (linkClicks !== null && impressions !== null && impressions > 0) {
    ctrLink = (linkClicks / impressions) * 100;
  } else if (row.ctrLinkReported !== null && row.ctrLinkReported !== undefined && Number.isFinite(row.ctrLinkReported)) {
    ctrLink = row.ctrLinkReported;
  }

  let cpcLink = null;
  if (effectiveSpend > 0 && linkClicks !== null && linkClicks > 0) {
    cpcLink = effectiveSpend / linkClicks;
  } else if (row.cpcLinkReported !== null && row.cpcLinkReported !== undefined && Number.isFinite(row.cpcLinkReported)) {
    cpcLink = row.cpcLinkReported;
  }

  // Tỷ lệ lượt bắt đầu trò chuyện / lượt nhấp liên kết (chẩn đoán gần đúng)
  let chatPerLinkClickRate = null;
  if (row.isMessagingResult && linkClicks !== null && linkClicks > 0) {
    chatPerLinkClickRate = (results / linkClicks) * 100;
  }

  const purchases =
    row.purchases !== null && row.purchases !== undefined && Number.isFinite(row.purchases)
      ? row.purchases
      : null;

  return {
    ...row,
    spend: effectiveSpend,
    spendEstimatedFromCpr,
    results,
    impressions,
    reach,
    costPerResult,
    cpm,
    frequency,
    linkClicks,
    linkClicksDerived,
    ctrLink,
    cpcLink,
    chatPerLinkClickRate,
    purchases,
  };
}

/**
 * Gộp và tính toán chỉ số tổng hợp trên danh sách các dòng đã tính (`computeRowMetrics`).
 *
 * Quy tắc nghiêm ngặt:
 * - CPA bình quân = Tổng chi tiêu (của các dòng cùng loại kết quả) / Tổng kết quả (của loại đó).
 * - Nếu có nhiều loại kết quả khác nhau (`resultTypeKey`), KHÔNG cộng chung vào một con số tổng kết quả;
 *   tách thành `resultBreakdown` và chọn nhóm kết quả chính (ưu tiên `messaging_conversation_started`) để hiển thị thẻ chính, đồng thời bật cờ `hasMixedResultTypes = true`.
 * - Reach tổng = `null` (tuyệt đối không cộng reach của các nhóm).
 * - Tần suất tổng = `null` (không có reach duy nhất đáng tin cậy).
 *
 * @param {AdRowRecord[]} rawRows
 * @param {{ selectedResultTypeKey?: string | null }} [options]
 */
export function aggregateAdsMetrics(rawRows, options = {}) {
  const rows = rawRows.map((r) => computeRowMetrics(r));

  let totalSpend = 0;
  let totalImpressions = 0;
  let impressionsRowCount = 0;
  let totalLinkClicks = 0;
  let linkClicksRowCount = 0;
  let totalPurchases = 0;
  let hasAnyPurchasesColumn = false;
  let anySpendEstimated = false;

  // Fallback trung bình tỷ lệ khi bảng DOM đang cuộn khuất cột Chi tiêu / Hiển thị nhưng vẫn có sẵn cột CPM / CTR / CPC
  let cpmSum = 0;
  let cpmCount = 0;
  let ctrSum = 0;
  let ctrCount = 0;
  let cpcSum = 0;
  let cpcCount = 0;

  /** @type {Map<string, { resultTypeKey: string, resultTypeLabel: string, isMessaging: boolean, rowCount: number, results: number, spend: number, linkClicks: number, linkClicksRows: number }>} */
  const byResultType = new Map();

  for (const row of rows) {
    totalSpend += row.spend;
    if (row.spendEstimatedFromCpr) {
      anySpendEstimated = true;
    }

    if (row.impressions !== null) {
      totalImpressions += row.impressions;
      impressionsRowCount++;
    }

    if (row.linkClicks !== null) {
      totalLinkClicks += row.linkClicks;
      linkClicksRowCount++;
    }

    if (row.purchases !== null && row.purchases !== undefined) {
      hasAnyPurchasesColumn = true;
      totalPurchases += row.purchases;
    }

    if (row.cpm !== null) {
      cpmSum += row.cpm;
      cpmCount++;
    }
    if (row.ctrLink !== null) {
      ctrSum += row.ctrLink;
      ctrCount++;
    }
    if (row.cpcLink !== null) {
      cpcSum += row.cpcLink;
      cpcCount++;
    }

    // Dòng có kết quả = 0 và không có chỉ báo rõ ràng ('unspecified'):
    // sẽ được gán vào loại kết quả chính nếu toàn bảng chỉ dùng 1 loại kết quả, tránh báo nhầm "nhiều loại kết quả"
    const key = row.resultTypeKey || 'unspecified';
    if (!byResultType.has(key)) {
      byResultType.set(key, {
        resultTypeKey: key,
        resultTypeLabel: row.resultTypeLabel || 'Kết quả',
        isMessaging: Boolean(row.isMessagingResult),
        rowCount: 0,
        results: 0,
        spend: 0,
        linkClicks: 0,
        linkClicksRows: 0,
      });
    }
    const bucket = byResultType.get(key);
    bucket.rowCount += 1;
    bucket.results += row.results;
    bucket.spend += row.spend;
    if (row.linkClicks !== null) {
      bucket.linkClicks += row.linkClicks;
      bucket.linkClicksRows += 1;
    }
  }

  // Nếu có 1 loại kết quả cụ thể (vd messaging_conversation_started) và 1 nhóm 'unspecified' có results === 0
  // (thường gặp khi nhóm quảng cáo mới bật chi tiêu ít, cột Kết quả để trống —), gộp chi tiêu dòng 0 kết quả đó vào loại chính.
  const explicitKeys = Array.from(byResultType.keys()).filter((k) => k !== 'unspecified');
  if (explicitKeys.length === 1 && byResultType.has('unspecified')) {
    const unspec = byResultType.get('unspecified');
    if (unspec.results === 0) {
      const target = byResultType.get(explicitKeys[0]);
      target.rowCount += unspec.rowCount;
      target.spend += unspec.spend;
      target.linkClicks += unspec.linkClicks;
      target.linkClicksRows += unspec.linkClicksRows;
      byResultType.delete('unspecified');
    }
  }

  const resultBreakdown = Array.from(byResultType.values())
    .map((b) => ({
      resultTypeKey: b.resultTypeKey,
      resultTypeLabel: b.resultTypeLabel,
      isMessaging: b.isMessaging,
      rowCount: b.rowCount,
      results: b.results,
      spend: b.spend,
      costPerResult: b.results > 0 ? b.spend / b.results : null,
      chatPerLinkClickRate:
        b.isMessaging && b.linkClicksRows === b.rowCount && b.linkClicks > 0
          ? (b.results / b.linkClicks) * 100
          : null,
    }))
    .sort((a, b) => {
      if (a.isMessaging !== b.isMessaging) return a.isMessaging ? -1 : 1;
      return b.spend - a.spend;
    });

  const hasMixedResultTypes = resultBreakdown.length > 1;

  let primaryBucket = null;
  if (options.selectedResultTypeKey) {
    primaryBucket = resultBreakdown.find((b) => b.resultTypeKey === options.selectedResultTypeKey) || null;
  }
  if (!primaryBucket && resultBreakdown.length > 0) {
    primaryBucket = resultBreakdown[0];
  }

  const hasCompleteImpressions = rows.length > 0 && impressionsRowCount === rows.length;
  const hasCompleteLinkClicks = rows.length > 0 && linkClicksRowCount === rows.length;

  const overallCpm =
    hasCompleteImpressions && totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : null;
  const overallCtrLink =
    hasCompleteImpressions && hasCompleteLinkClicks && totalImpressions > 0
      ? (totalLinkClicks / totalImpressions) * 100
      : null;
  const overallCpcLink =
    hasCompleteLinkClicks && totalLinkClicks > 0 ? totalSpend / totalLinkClicks : null;

  // Chuẩn so sánh (benchmark) cho bảng xếp hạng: ưu tiên số có trọng số toàn cục, fallback trung bình các dòng có số liệu
  const benchmarkCpm = overallCpm !== null ? overallCpm : cpmCount > 0 ? cpmSum / cpmCount : null;
  const benchmarkCtrLink = overallCtrLink !== null ? overallCtrLink : ctrCount > 0 ? ctrSum / ctrCount : null;
  const benchmarkCpcLink = overallCpcLink !== null ? overallCpcLink : cpcCount > 0 ? cpcSum / cpcCount : null;

  const primaryChatPerClickRate =
    primaryBucket &&
    primaryBucket.isMessaging &&
    primaryBucket.chatPerLinkClickRate !== null
      ? primaryBucket.chatPerLinkClickRate
      : null;

  return {
    rowCount: rows.length,
    rows,
    totalSpend,
    anySpendEstimated,
    totalImpressions: hasCompleteImpressions ? totalImpressions : null,
    partialImpressionsCount: impressionsRowCount,
    // Tuyệt đối không cộng reach thành reach duy nhất
    uniqueReach: null,
    // Không hiển thị tần suất tổng như số chính xác khi không có reach duy nhất
    overallFrequency: null,
    totalLinkClicks: hasCompleteLinkClicks ? totalLinkClicks : null,
    partialLinkClicksCount: linkClicksRowCount,
    missingLinkClicks: !hasCompleteLinkClicks,
    totalPurchases: hasAnyPurchasesColumn ? totalPurchases : null,
    overallCpm,
    overallCtrLink,
    overallCpcLink,
    benchmarkCpm,
    benchmarkCtrLink,
    benchmarkCpcLink,
    hasMixedResultTypes,
    resultBreakdown,
    primaryResult: primaryBucket
      ? {
          resultTypeKey: primaryBucket.resultTypeKey,
          resultTypeLabel: primaryBucket.resultTypeLabel,
          isMessaging: primaryBucket.isMessaging,
          rowCount: primaryBucket.rowCount,
          totalResults: primaryBucket.results,
          totalSpendForType: primaryBucket.spend,
          weightedCostPerResult: primaryBucket.costPerResult,
          chatPerLinkClickRate: primaryChatPerClickRate,
        }
      : {
          resultTypeKey: 'none',
          resultTypeLabel: 'Chưa có kết quả',
          isMessaging: false,
          rowCount: 0,
          totalResults: 0,
          totalSpendForType: 0,
          weightedCostPerResult: null,
          chatPerLinkClickRate: null,
        },
  };
}

/**
 * Tổng hợp chuỗi thời gian theo từng ngày và so sánh kỳ hiện tại với kỳ liền trước có CÙNG ĐỘ DÀI & CÙNG CHỈ SỐ KẾT QUẢ.
 *
 * Ví dụ:
 * - Nếu file lịch sử có 6 ngày (03/12 -> 08/12): tự chia kỳ hiện tại = 3 ngày cuối (06/12 -> 08/12) và kỳ trước = 3 ngày liền trước (03/12 -> 05/12).
 * - Nếu có 14 ngày: 7 ngày gần nhất so với 7 ngày trước đó.
 * - Người dùng cũng có thể truyền `windowDays` cụ thể (vd 3 hoặc 7 ngày).
 * - Nếu chỉ có 1 ngày duy nhất: trả về `comparison: null` và KHÔNG kết luận giá đang tăng/giảm theo thời gian.
 *
 * @param {AdRowRecord[]} rawRecords
 * @param {{ resultTypeKey?: string | null, windowDays?: number | null }} [options]
 */
export function buildDailyHistoryAnalysis(rawRecords, options = {}) {
  // Chỉ xét các bản ghi là dữ liệu cấp từng ngày (reportStart === reportEnd và hợp lệ)
  const dailyRecords = rawRecords.filter(
    (r) => r.reportStart && r.reportEnd && r.reportStart === r.reportEnd
  );

  if (dailyRecords.length === 0) {
    const totalSpan =
      rawRecords.length > 0 && rawRecords[0].reportStart && rawRecords[0].reportEnd
        ? diffDaysInclusive(rawRecords[0].reportStart, rawRecords[0].reportEnd)
        : null;
    return {
      hasDailyBreakdown: false,
      uniqueDaysCount: 0,
      totalSpanDays: totalSpan,
      selectedResultTypeKey: null,
      selectedResultTypeLabel: null,
      dailySeries: [],
      comparison: null,
      adSetHistoryByKey: new Map(),
      reasonNoComparison:
        'Báo cáo nhập vào là dữ liệu gộp nhiều ngày trên một dòng (chưa chia nhỏ theo Ngày / Day). Để xem xu hướng từng ngày và so sánh kỳ tương đương, khi xuất từ Ads Manager hãy chọn Chia nhỏ (Breakdown) -> Theo thời gian -> Ngày (Day).',
    };
  }

  // Xác định loại kết quả mục tiêu để chỉ so sánh CÙNG CHỈ SỐ KẾT QUẢ
  const aggAll = aggregateAdsMetrics(dailyRecords, {
    selectedResultTypeKey: options.resultTypeKey || null,
  });
  const targetTypeKey = aggAll.primaryResult.resultTypeKey;
  const targetTypeLabel = aggAll.primaryResult.resultTypeLabel;

  const sameTypeRecords = dailyRecords.filter(
    (r) =>
      r.resultTypeKey === targetTypeKey ||
      (r.resultTypeKey === 'unspecified' && r.results === 0 && !aggAll.hasMixedResultTypes)
  );

  /** @type {Map<string, AdRowRecord[]>} */
  const byDay = new Map();
  for (const rec of sameTypeRecords) {
    const day = rec.reportStart;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(rec);
  }

  const sortedDays = Array.from(byDay.keys()).sort();
  const dailySeries = sortedDays.map((day) => {
    const dayAgg = aggregateAdsMetrics(byDay.get(day), { selectedResultTypeKey: targetTypeKey });
    return {
      date: day,
      spend: dayAgg.totalSpend,
      results: dayAgg.primaryResult.totalResults,
      costPerResult: dayAgg.primaryResult.weightedCostPerResult,
      impressions: dayAgg.totalImpressions,
      cpm: dayAgg.overallCpm,
      ctrLink: dayAgg.overallCtrLink,
      cpcLink: dayAgg.overallCpcLink,
      chatPerLinkClickRate: dayAgg.primaryResult.chatPerLinkClickRate,
      rowCount: dayAgg.rowCount,
    };
  });

  // Lịch sử theo từng nhóm quảng cáo (khóa bằng adSetId nếu có; nếu không có adSetId và trong cùng 1 ngày không bị trùng tên thì khóa bằng tên)
  /** @type {Map<string, { key: string, name: string, duplicateNameInSameDay: boolean, daysSet: Set<string>, rows: AdRowRecord[] }>} */
  const entityBuckets = new Map();
  /** @type {Map<string, number>} */
  const dayNameCounts = new Map();
  for (const rec of sameTypeRecords) {
    if (!rec.adSetId) {
      const dn = `${rec.reportStart}::${rec.name}`;
      dayNameCounts.set(dn, (dayNameCounts.get(dn) || 0) + 1);
    }
  }

  const ambiguousNames = new Set();
  for (const [dn, cnt] of dayNameCounts.entries()) {
    if (cnt > 1) {
      ambiguousNames.add(dn.split('::').slice(1).join('::'));
    }
  }

  for (const rec of sameTypeRecords) {
    const hasUniqueIdentity = Boolean(rec.adSetId) || !ambiguousNames.has(rec.name);
    const groupKey = rec.adSetId
      ? `id:${rec.adSetId}`
      : hasUniqueIdentity
        ? `name:${rec.name}`
        : `row:${rec.rowId}`;

    if (!entityBuckets.has(groupKey)) {
      entityBuckets.set(groupKey, {
        key: groupKey,
        adSetId: rec.adSetId || null,
        name: rec.name,
        ambiguousName: !rec.adSetId && ambiguousNames.has(rec.name),
        daysSet: new Set(),
        rows: [],
      });
    }
    const b = entityBuckets.get(groupKey);
    b.daysSet.add(rec.reportStart);
    b.rows.push(rec);
  }

  // So sánh kỳ hiện tại với kỳ liền trước có CÙNG ĐỘ DÀI (tính theo ngày lịch thực tế)
  let comparison = null;
  let reasonNoComparison = null;

  if (sortedDays.length < 2) {
    reasonNoComparison =
      'Chỉ có dữ liệu của 1 ngày duy nhất — không đủ cơ sở để so sánh với kỳ trước hoặc kết luận chi phí đang tăng/giảm theo thời gian.';
  } else {
    const latestDay = sortedDays[sortedDays.length - 1];
    const earliestDay = sortedDays[0];
    const totalCalendarSpan = diffDaysInclusive(earliestDay, latestDay) || sortedDays.length;

    let periodLength = options.windowDays && options.windowDays >= 1
      ? Math.floor(options.windowDays)
      : Math.min(7, Math.floor(totalCalendarSpan / 2));

    if (periodLength < 1 && sortedDays.length >= 2) {
      periodLength = 1;
    }

    const currentEnd = latestDay;
    const currentStart = addDaysISO(currentEnd, -(periodLength - 1));
    const prevEnd = addDaysISO(currentStart, -1);
    const prevStart = addDaysISO(prevEnd, -(periodLength - 1));

    const currentRecords = sameTypeRecords.filter(
      (r) => r.reportStart >= currentStart && r.reportStart <= currentEnd
    );
    const prevRecords = sameTypeRecords.filter(
      (r) => r.reportStart >= prevStart && r.reportStart <= prevEnd
    );

    const currentActiveDays = new Set(currentRecords.map((r) => r.reportStart)).size;
    const prevActiveDays = new Set(prevRecords.map((r) => r.reportStart)).size;

    if (currentActiveDays === 0 || prevActiveDays === 0) {
      reasonNoComparison = `Chưa đủ dữ liệu ở kỳ liền trước (${prevStart} → ${prevEnd}) để so sánh tương đương với kỳ (${currentStart} → ${currentEnd}).`;
    } else if (currentActiveDays !== prevActiveDays) {
      reasonNoComparison = `Số ngày có dữ liệu giữa hai kỳ không tương đương (${currentActiveDays} ngày ở kỳ hiện tại so với ${prevActiveDays} ngày ở kỳ trước) nên công cụ từ chối so sánh chênh lệch để tránh sai lệch.`;
    } else {
      const currAgg = aggregateAdsMetrics(currentRecords, { selectedResultTypeKey: targetTypeKey });
      const prevAgg = aggregateAdsMetrics(prevRecords, { selectedResultTypeKey: targetTypeKey });

      comparison = {
        periodDays: periodLength,
        activeDaysEachPeriod: currentActiveDays,
        resultTypeKey: targetTypeKey,
        resultTypeLabel: targetTypeLabel,
        currentPeriod: {
          start: currentStart,
          end: currentEnd,
          spend: currAgg.totalSpend,
          results: currAgg.primaryResult.totalResults,
          costPerResult: currAgg.primaryResult.weightedCostPerResult,
          cpm: currAgg.overallCpm,
          ctrLink: currAgg.overallCtrLink,
          cpcLink: currAgg.overallCpcLink,
        },
        previousPeriod: {
          start: prevStart,
          end: prevEnd,
          spend: prevAgg.totalSpend,
          results: prevAgg.primaryResult.totalResults,
          costPerResult: prevAgg.primaryResult.weightedCostPerResult,
          cpm: prevAgg.overallCpm,
          ctrLink: prevAgg.overallCtrLink,
          cpcLink: prevAgg.overallCpcLink,
        },
        deltas: {
          spendPct: calcDeltaPercent(currAgg.totalSpend, prevAgg.totalSpend),
          resultsPct: calcDeltaPercent(
            currAgg.primaryResult.totalResults,
            prevAgg.primaryResult.totalResults
          ),
          costPerResultPct: calcDeltaPercent(
            currAgg.primaryResult.weightedCostPerResult,
            prevAgg.primaryResult.weightedCostPerResult
          ),
          cpmPct: calcDeltaPercent(currAgg.overallCpm, prevAgg.overallCpm),
          ctrLinkPct: calcDeltaPercent(currAgg.overallCtrLink, prevAgg.overallCtrLink),
          cpcLinkPct: calcDeltaPercent(currAgg.overallCpcLink, prevAgg.overallCpcLink),
        },
      };
    }
  }

  // Tính so sánh kỳ hiện tại vs kỳ trước cho từng nhóm quảng cáo có định danh rõ ràng
  /** @type {Map<string, any>} */
  const adSetHistoryByKey = new Map();
  for (const [key, bucket] of entityBuckets.entries()) {
    const aggEntity = aggregateAdsMetrics(bucket.rows, { selectedResultTypeKey: targetTypeKey });
    let entityComparison = null;

    if (comparison && !bucket.ambiguousName) {
      const { currentPeriod, previousPeriod } = comparison;
      const cRows = bucket.rows.filter(
        (r) => r.reportStart >= currentPeriod.start && r.reportStart <= currentPeriod.end
      );
      const pRows = bucket.rows.filter(
        (r) => r.reportStart >= previousPeriod.start && r.reportStart <= previousPeriod.end
      );
      if (cRows.length > 0 && pRows.length > 0) {
        const cAgg = aggregateAdsMetrics(cRows, { selectedResultTypeKey: targetTypeKey });
        const pAgg = aggregateAdsMetrics(pRows, { selectedResultTypeKey: targetTypeKey });
        entityComparison = {
          currentCostPerResult: cAgg.primaryResult.weightedCostPerResult,
          previousCostPerResult: pAgg.primaryResult.weightedCostPerResult,
          costPerResultPct: calcDeltaPercent(
            cAgg.primaryResult.weightedCostPerResult,
            pAgg.primaryResult.weightedCostPerResult
          ),
          cpmPct: calcDeltaPercent(cAgg.overallCpm, pAgg.overallCpm),
          ctrLinkPct: calcDeltaPercent(cAgg.overallCtrLink, pAgg.overallCtrLink),
          cpcLinkPct: calcDeltaPercent(cAgg.overallCpcLink, pAgg.overallCpcLink),
        };
      }
    }

    adSetHistoryByKey.set(key, {
      key,
      adSetId: bucket.adSetId,
      name: bucket.name,
      ambiguousName: bucket.ambiguousName,
      daysCount: bucket.daysSet.size,
      days: Array.from(bucket.daysSet).sort(),
      totalSpend: aggEntity.totalSpend,
      totalResults: aggEntity.primaryResult.totalResults,
      weightedCostPerResult: aggEntity.primaryResult.weightedCostPerResult,
      overallCpm: aggEntity.overallCpm,
      overallCtrLink: aggEntity.overallCtrLink,
      overallCpcLink: aggEntity.overallCpcLink,
      chatPerLinkClickRate: aggEntity.primaryResult.chatPerLinkClickRate,
      comparison: entityComparison,
      rawRows: bucket.rows,
    });
  }

  return {
    hasDailyBreakdown: true,
    uniqueDaysCount: sortedDays.length,
    totalSpanDays:
      sortedDays.length > 0
        ? diffDaysInclusive(sortedDays[0], sortedDays[sortedDays.length - 1])
        : 0,
    selectedResultTypeKey: targetTypeKey,
    selectedResultTypeLabel: targetTypeLabel,
    hasMixedResultTypes: aggAll.hasMixedResultTypes,
    dailySeries,
    comparison,
    reasonNoComparison,
    adSetHistoryByKey,
  };
}

/**
 * Tính phần trăm thay đổi: ((current - previous) / previous) * 100
 * @param {number | null | undefined} current
 * @param {number | null | undefined} previous
 * @returns {number | null}
 */
export function calcDeltaPercent(current, previous) {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous) ||
    previous === 0
  ) {
    return null;
  }
  return ((current - previous) / Math.abs(previous)) * 100;
}
