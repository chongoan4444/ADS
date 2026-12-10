import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseLocaleNumber,
  parseDateISO,
  diffDaysInclusive,
  isTodayDateLabel,
  formatCurrency,
} from '../src/numbers.mjs';
import {
  matchColumnKey,
  buildColumnMap,
  normalizeResultType,
  detectSummaryRow,
} from '../src/columns.mjs';
import {
  parseDelimitedMatrix,
  parseAdsReportText,
} from '../src/csv.mjs';
import {
  computeRowMetrics,
  aggregateAdsMetrics,
  buildDailyHistoryAnalysis,
} from '../src/metrics.mjs';
import {
  DEFAULT_THRESHOLD_CONFIG,
  evaluateAdSetRecommendation,
  buildPlainMetricStory,
} from '../src/recommendations.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture15Path = path.join(__dirname, 'fixtures', 'anonymized-15-adsets.csv');

test('Xử lý định dạng số kiểu Việt Nam và quốc tế chính xác', () => {
  // Bắt buộc theo yêu cầu: `1.798.591 đ` -> 1798591
  assert.equal(parseLocaleNumber('1.798.591 đ'), 1798591);
  assert.equal(parseLocaleNumber('1.798.591 ₫'), 1798591);
  assert.equal(parseLocaleNumber('1.798.591\u00A0₫'), 1798591);

  // Bắt buộc theo yêu cầu: `1.046` được đọc thành 1.046 (1046), không bị hiểu thành 1,046
  assert.equal(parseLocaleNumber('1.046'), 1046);
  assert.equal(parseLocaleNumber('4.320 ₫'), 4320);
  assert.equal(parseLocaleNumber('150.000 ₫'), 150000);

  // Số thập phân kiểu Việt Nam (dấu phẩy)
  assert.equal(parseLocaleNumber('4,37%'), 4.37);
  assert.equal(parseLocaleNumber('1,05'), 1.05);
  assert.equal(parseLocaleNumber('1.798.591,50 đ'), 1798591.5);

  // Số thực có nhiều hơn 3 chữ số thập phân xuất từ CSV/Excel chuẩn
  assert.equal(parseLocaleNumber('86635.542169'), 86635.542169);
  assert.equal(parseLocaleNumber('1.046493'), 1.046493);

  // Ký tự gạch ngang rỗng trong Ads Manager
  assert.equal(parseLocaleNumber('—'), null);
  assert.equal(parseLocaleNumber('-'), null);
  assert.equal(parseLocaleNumber(''), null);
});

test('Xử lý ngày tháng tiếng Việt / ISO và nhận diện nhãn Hôm nay', () => {
  assert.equal(parseDateISO('2026-12-08'), '2026-12-08');
  assert.equal(parseDateISO('8 Tháng 12, 2026'), '2026-12-08');
  assert.equal(parseDateISO('Hôm nay: 8 Tháng 12, 2026'), '2026-12-08');
  assert.equal(parseDateISO('08/12/2026'), '2026-12-08');
  assert.equal(parseDateISO('không xác định'), null);

  assert.equal(diffDaysInclusive('2026-12-06', '2026-12-08'), 3);
  assert.equal(isTodayDateLabel('Hôm nay: 8 Tháng 12, 2026'), true);
  assert.equal(isTodayDateLabel('Today: Dec 8, 2026'), true);
  assert.equal(isTodayDateLabel('7 ngày qua'), false);
});

test('Fixture 15 nhóm quảng cáo ẩn danh: kiểm tra tổng kết quả, chi tiêu, CPA có trọng số và cụm nhóm', () => {
  const csvContent = fs.readFileSync(fixture15Path, 'utf8');
  const parsed = parseAdsReportText(csvContent);

  // Giữ đủ 15 dòng riêng biệt dù có nhiều dòng trùng tên "... - Bản sao"
  assert.equal(parsed.records.length, 15);
  assert.equal(parsed.currency, 'VND');

  const agg = aggregateAdsMetrics(parsed.records);

  // Tổng kết quả: 492
  assert.equal(agg.primaryResult.totalResults, 492);

  // Tổng chi tiêu: 1.798.591 VND
  assert.equal(agg.totalSpend, 1798591);

  // Giá bình quân có trọng số: 1.798.591 / 492 ≈ 3.655,67 (~3.656 VND/kết quả)
  assert.equal(Math.round(agg.primaryResult.weightedCostPerResult), 3656);
  assert.ok(Math.abs(agg.primaryResult.weightedCostPerResult - 3655.672764) < 0.01);

  // Xác nhận KHÔNG lấy trung bình cộng CPA của từng nhóm (trung bình cộng giản đơn của 15 nhóm là ~3.837,88 VND != 3.655,67 VND)
  const simpleMeanCpa =
    agg.rows.reduce((sum, r) => sum + r.costPerResult, 0) / agg.rows.length;
  assert.ok(Math.abs(simpleMeanCpa - agg.primaryResult.weightedCostPerResult) > 150);

  // Nhóm VID 3 – CAMP 2 (gồm bản gốc + 2 bản sao = 3 dòng): 121 kết quả, chi 362.318 VND, ~2.994 VND/kết quả
  const vid3Camp2Rows = parsed.records.filter((r) => r.name.includes('VID 3 - CAMP 2'));
  assert.equal(vid3Camp2Rows.length, 3);
  const vid3Camp2Agg = aggregateAdsMetrics(vid3Camp2Rows);
  assert.equal(vid3Camp2Agg.primaryResult.totalResults, 121);
  assert.equal(vid3Camp2Agg.totalSpend, 362318);
  assert.equal(Math.round(vid3Camp2Agg.primaryResult.weightedCostPerResult), 2994);
  assert.equal(formatCurrency(vid3Camp2Agg.primaryResult.weightedCostPerResult, 'VND'), '2.994 ₫');

  // Nhóm VID 2 – CAMP 1 (gồm bản gốc + 2 bản sao = 3 dòng): 77 kết quả, chi 392.750 VND, ~5.101 VND/kết quả
  const vid2Camp1Rows = parsed.records.filter((r) => r.name.includes('VID 2 - CAMP 1'));
  assert.equal(vid2Camp1Rows.length, 3);
  const vid2Camp1Agg = aggregateAdsMetrics(vid2Camp1Rows);
  assert.equal(vid2Camp1Agg.primaryResult.totalResults, 77);
  assert.equal(vid2Camp1Agg.totalSpend, 392750);
  assert.equal(Math.round(vid2Camp1Agg.primaryResult.weightedCostPerResult), 5101);
  assert.equal(formatCurrency(vid2Camp1Agg.primaryResult.weightedCostPerResult, 'VND'), '5.101 ₫');

  // Reach duy nhất và Tần suất tổng hợp phải là null (tuyệt đối không cộng reach của 15 nhóm)
  assert.equal(agg.uniqueReach, null);
  assert.equal(agg.overallFrequency, null);

  // Nhưng ở cấp từng nhóm quảng cáo, tần suất vẫn được tính đầy đủ
  assert.ok(agg.rows.every((r) => r.frequency !== null && r.frequency > 1));

  // Có đủ CTR/CPC liên kết -> suy ra được tổng nhấp liên kết và tỷ lệ chat/nhấp gần đúng
  assert.equal(agg.totalLinkClicks, 869);
  assert.ok(agg.primaryResult.chatPerLinkClickRate !== null);
  assert.ok(Math.abs(agg.primaryResult.chatPerLinkClickRate - (492 / 869) * 100) < 0.05);
});

test('CSV/TSV: hỗ trợ UTF-8 BOM, chấm phẩy (;), ngoặc kép thoát, định dạng Việt Nam và loại bỏ dòng tổng cộng', () => {
  const semicolonCsvWithTotal =
    '\uFEFF"Tên nhóm quảng cáo";"Phân phối";"Kết quả";"Chỉ báo kết quả";"Số tiền đã chi tiêu (VND)";"Lượt hiển thị";"Người tiếp cận"\r\n' +
    '"Nhóm A; Test ""Messenger""";active;"10";"Lượt bắt đầu cuộc trò chuyện qua tin nhắn";"50.000 đ";"1.046";"950"\r\n' +
    '"Nhóm A; Test ""Messenger""";active;"20";"Lượt bắt đầu cuộc trò chuyện qua tin nhắn";"70.000 đ";"2.000";"1.800"\r\n' +
    '"Kết quả từ 2 nhóm quảng cáo";;"30";"Lượt bắt đầu cuộc trò chuyện qua tin nhắn";"120.000 đ";"3.046";"2.750"\r\n' +
    '"";;"30";"Lượt bắt đầu cuộc trò chuyện qua tin nhắn";"120.000 đ";"3.046";"2.750"\r\n';

  const parsed = parseAdsReportText(semicolonCsvWithTotal);

  // Loại bỏ cả hai kiểu dòng tổng cộng (có nhãn "Kết quả từ 2 nhóm..." và dòng tổng rỗng tên nhóm)
  assert.equal(parsed.skippedSummaryRows, 2);
  assert.equal(parsed.expectedTotalCount, 2);

  // Không gộp hai nhóm có cùng tên `"Nhóm A; Test \"Messenger\""`
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].name, 'Nhóm A; Test "Messenger"');
  assert.equal(parsed.records[1].name, 'Nhóm A; Test "Messenger"');
  assert.notEqual(parsed.records[0].rowId, parsed.records[1].rowId);

  // Kiểm tra `1.046` ở cột Lượt hiển thị được đọc đúng thành 1046
  assert.equal(parsed.records[0].impressions, 1046);

  // Không cộng dòng tổng lần thứ hai -> tổng chi tiêu đúng 120.000, không phải 240.000 hay 360.000
  const agg = aggregateAdsMetrics(parsed.records);
  assert.equal(agg.totalSpend, 120000);
  assert.equal(agg.primaryResult.totalResults, 30);
  assert.equal(agg.primaryResult.weightedCostPerResult, 4000);
});

test('CSV/TSV: báo lỗi rõ ràng khi thiếu cột quan trọng hoặc sai cú pháp ngoặc kép', () => {
  assert.throws(
    () => parseAdsReportText('Tên nhóm quảng cáo,Lượt hiển thị\nNhóm 1,1000'),
    /Thiếu cột quan trọng/
  );

  assert.throws(
    () => parseDelimitedMatrix('"Tên nhóm,Số tiền\nNhóm 1,1000'),
    /thiếu dấu ngoặc kép đóng/
  );
});

test('Không cộng gộp cột "Kết quả" và "Kết quả (ban đầu)"', () => {
  const csvBothResultCols = [
    'Ad set name\tResults\tResult indicator\tAmount spent (VND)\tResults (initial)\tResult indicator (initial)',
    'Set 1\t25\tMessaging conversations started\t100000\t22\tMessaging conversations started',
  ].join('\n');

  const defaultParsed = parseAdsReportText(csvBothResultCols);
  const aggDefault = aggregateAdsMetrics(defaultParsed.records);
  assert.equal(aggDefault.primaryResult.totalResults, 25); // Không phải 47!
  assert.ok(defaultParsed.warnings.some((w) => w.includes('Kết quả (ban đầu)') || w.includes('Results (initial)')));

  const initialParsed = parseAdsReportText(csvBothResultCols, {
    resultColumnPreference: 'resultsInitial',
  });
  const aggInitial = aggregateAdsMetrics(initialParsed.records);
  assert.equal(aggInitial.primaryResult.totalResults, 22);
});

test('Không trộn lẫn các loại kết quả khác nhau khi tổng hợp', () => {
  const mixedCsv = [
    'Tên nhóm quảng cáo,Kết quả,Chỉ báo kết quả,Số tiền đã chi tiêu (VND),Lượt hiển thị',
    'Nhóm Tin nhắn 1,40,actions:onsite_conversion.messaging_conversation_started_7d,160000,2000',
    'Nhóm Chuyển đổi Web,5,actions:omni_purchase,250000,1500',
  ].join('\n');

  const parsed = parseAdsReportText(mixedCsv);
  const agg = aggregateAdsMetrics(parsed.records);

  assert.equal(agg.hasMixedResultTypes, true);
  assert.equal(agg.resultBreakdown.length, 2);

  // Tổng chi tiêu toàn tài khoản là 410.000, nhưng tổng kết quả tin nhắn chỉ là 40 (không cộng 5 lượt mua thành 45!)
  assert.equal(agg.totalSpend, 410000);
  assert.equal(agg.primaryResult.resultTypeKey, 'messaging_conversation_started');
  assert.equal(agg.primaryResult.totalResults, 40);
  assert.equal(agg.primaryResult.weightedCostPerResult, 4000); // 160.000 / 40, không lấy 410.000 / 40 hay 410.000 / 45

  const purchaseBucket = agg.resultBreakdown.find((b) => b.resultTypeKey === 'purchase');
  assert.ok(purchaseBucket);
  assert.equal(purchaseBucket.results, 5);
  assert.equal(purchaseBucket.costPerResult, 50000);
});

test('Quy tắc gợi ý: không đặt sẵn 3.656đ làm mặc định, không gợi ý tắt khi thiếu mục tiêu hoặc thiếu dữ liệu', () => {
  // Mặc định targetCostPerResult phải là null
  assert.equal(DEFAULT_THRESHOLD_CONFIG.targetCostPerResult, null);

  const expensiveRow = computeRowMetrics({
    rowId: 'r1',
    name: 'VID 2 - CAMP 1 - Bản sao',
    results: 30,
    resultTypeKey: 'messaging_conversation_started',
    resultTypeLabel: 'Lượt bắt đầu cuộc trò chuyện qua tin nhắn',
    isMessagingResult: true,
    spend: 210000, // 7.000 đ / chat
    impressions: 1500,
    reach: 1350,
  });

  // 1. Chưa đặt mục tiêu -> Chưa đủ cơ sở kết luận (dù CPA = 7.000đ, 30 kết quả, 5 ngày)
  const evalNoTarget = evaluateAdSetRecommendation({
    row: expensiveRow,
    config: { targetCostPerResult: null, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 5,
    primaryResultTypeKey: 'messaging_conversation_started',
  });
  assert.equal(evalNoTarget.status, 'insufficient_data');
  assert.equal(evalNoTarget.statusLabel, 'Chưa đủ cơ sở kết luận');

  // 2. Đã đặt mục tiêu 4.000đ, nhưng chỉ mới có 1 ngày dữ liệu (< minDays = 3) -> Chưa đủ cơ sở kết luận
  const evalOneDay = evaluateAdSetRecommendation({
    row: expensiveRow,
    config: { targetCostPerResult: 4000, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 1,
    primaryResultTypeKey: 'messaging_conversation_started',
  });
  assert.equal(evalOneDay.status, 'insufficient_data');
  assert.ok(evalOneDay.reasons.some((r) => r.includes('chưa đủ dữ liệu ngày')));

  // 3. Đã đặt mục tiêu 4.000đ, đủ 4 ngày, nhưng mới có 8 kết quả và chi tiêu thấp (< minResults) -> Chưa đủ cơ sở kết luận
  const smallSampleRow = computeRowMetrics({
    ...expensiveRow,
    results: 8,
    spend: 56000, // 7.000đ/chat nhưng mới chi 56.000đ < 20 * 5.000đ = 100.000đ
  });
  const evalSmallSample = evaluateAdSetRecommendation({
    row: smallSampleRow,
    config: { targetCostPerResult: 4000, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 4,
    primaryResultTypeKey: 'messaging_conversation_started',
  });
  assert.equal(evalSmallSample.status, 'insufficient_data');

  // 4. Khi ĐỦ dữ liệu (4 ngày >= 3, 30 kết quả >= 20) VÀ CPA = 7.000đ vượt quá 4.000đ * 1.25 = 5.000đ -> Ứng viên cần xem xét tắt
  const evalPauseCandidate = evaluateAdSetRecommendation({
    row: expensiveRow,
    config: { targetCostPerResult: 4000, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 4,
    primaryResultTypeKey: 'messaging_conversation_started',
  });
  assert.equal(evalPauseCandidate.status, 'consider_pause');
  assert.equal(evalPauseCandidate.statusLabel, 'Ứng viên cần xem xét tắt');

  // 5. Khi CPA = 4.500đ (cao hơn mục tiêu 4.000đ +12,5% nhưng chưa vượt ngưỡng +25%) -> Theo dõi
  const watchRow = computeRowMetrics({ ...expensiveRow, results: 30, spend: 135000 });
  const evalWatch = evaluateAdSetRecommendation({
    row: watchRow,
    config: { targetCostPerResult: 4000, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 4,
    primaryResultTypeKey: 'messaging_conversation_started',
  });
  assert.equal(evalWatch.status, 'watch');

  // 6. Khi CPA = 3.200đ (<= mục tiêu 4.000đ, đủ ngày và đủ kết quả) -> Gợi ý giữ, đồng thời không khẳng định có lãi
  const goodRow = computeRowMetrics({ ...expensiveRow, results: 30, spend: 96000 });
  const evalKeep = evaluateAdSetRecommendation({
    row: goodRow,
    config: { targetCostPerResult: 4000, minResults: 20, minDays: 3, exceedPercentToReview: 25 },
    observedDays: 4,
    primaryResultTypeKey: 'messaging_conversation_started',
    benchmark: { weightedCostPerResult: 4000, overallCpm: 100000, overallCtrLink: 5 },
  });
  assert.equal(evalKeep.status, 'keep');
  assert.ok(evalKeep.relativeRankNote.includes('chưa phản ánh chất lượng khách/lợi nhuận'));
});

test('Phân tích lịch sử theo ngày: so sánh kỳ tương đương cùng độ dài và không kết luận xu hướng khi chỉ có 1 ngày', () => {
  // Trường hợp 1 ngày
  const singleDayCsv = fs.readFileSync(fixture15Path, 'utf8');
  const singleParsed = parseAdsReportText(singleDayCsv);
  const singleHist = buildDailyHistoryAnalysis(singleParsed.records);
  assert.equal(singleHist.uniqueDaysCount, 1);
  assert.equal(singleHist.comparison, null);
  assert.ok(singleHist.reasonNoComparison.includes('1 ngày'));

  // Trường hợp 6 ngày liên tiếp (3 ngày đầu rẻ, 3 ngày sau đắt hơn)
  const sixDayLines = [
    'Lượt bắt đầu báo cáo,Lượt kết thúc báo cáo,Tên nhóm quảng cáo,Kết quả,Chỉ báo kết quả,Số tiền đã chi tiêu (VND),Lượt hiển thị,CTR (tỷ lệ click vào liên kết),CPC (chi phí trên mỗi lượt click vào liên kết) (VND)',
    '2026-12-03,2026-12-03,Nhóm 1,30,actions:onsite_conversion.messaging_conversation_started_7d,90000,1000,5,1800',
    '2026-12-04,2026-12-04,Nhóm 1,30,actions:onsite_conversion.messaging_conversation_started_7d,90000,1000,5,1800',
    '2026-12-05,2026-12-05,Nhóm 1,30,actions:onsite_conversion.messaging_conversation_started_7d,90000,1000,5,1800',
    '2026-12-06,2026-12-06,Nhóm 1,20,actions:onsite_conversion.messaging_conversation_started_7d,100000,1000,4,2500',
    '2026-12-07,2026-12-07,Nhóm 1,20,actions:onsite_conversion.messaging_conversation_started_7d,100000,1000,4,2500',
    '2026-12-08,2026-12-08,Nhóm 1,20,actions:onsite_conversion.messaging_conversation_started_7d,100000,1000,4,2500',
  ].join('\n');

  const sixParsed = parseAdsReportText(sixDayLines);
  const sixHist = buildDailyHistoryAnalysis(sixParsed.records);

  assert.equal(sixHist.uniqueDaysCount, 6);
  assert.ok(sixHist.comparison);
  assert.equal(sixHist.comparison.periodDays, 3);
  assert.equal(sixHist.comparison.previousPeriod.start, '2026-12-03');
  assert.equal(sixHist.comparison.previousPeriod.end, '2026-12-05');
  assert.equal(sixHist.comparison.currentPeriod.start, '2026-12-06');
  assert.equal(sixHist.comparison.currentPeriod.end, '2026-12-08');

  // Kỳ trước: 270.000 / 90 = 3.000 đ; Kỳ hiện tại: 300.000 / 60 = 5.000 đ (+66,67%)
  assert.equal(sixHist.comparison.previousPeriod.costPerResult, 3000);
  assert.equal(sixHist.comparison.currentPeriod.costPerResult, 5000);
  assert.ok(Math.abs(sixHist.comparison.deltas.costPerResultPct - 66.6666) < 0.05);
});

test('Nhận diện tên cột đa ngôn ngữ (Tiếng Việt & Tiếng Anh) không phụ thuộc vị trí cột', () => {
  const shuffledEnColumns = [
    { index: 0, header: 'Amount spent (USD)' },
    { index: 1, header: 'Link clicks' },
    { index: 2, header: 'Results' },
    { index: 3, header: 'Ad set name' },
    { index: 4, header: 'CTR (link click-through rate)' },
    { index: 5, header: 'Results (initial)' },
  ];
  const map = buildColumnMap(shuffledEnColumns);
  assert.equal(map.detectedCurrency, 'USD');
  assert.equal(map.indexByKey.spend, 0);
  assert.equal(map.indexByKey.linkClicks, 1);
  assert.equal(map.indexByKey.results, 2);
  assert.equal(map.indexByKey.name, 3);
  assert.equal(map.indexByKey.ctrLink, 4);
  assert.equal(map.indexByKey.resultsInitial, 5);
  assert.equal(map.hasInitialResultsColumn, true);

  assert.equal(matchColumnKey('Số tiền đã chi tiêu'), 'spend');
  assert.equal(matchColumnKey('Chi phí trên mỗi kết quả'), 'costPerResult');
  assert.equal(matchColumnKey('Tần suất'), 'frequency');
  assert.equal(normalizeResultType('Trên mỗi lượt bắt đầu cuộc trò chuyện qua tin nhắn').key, 'messaging_conversation_started');
  assert.equal(detectSummaryRow({ name: 'Kết quả từ 15 nhóm quảng cáo' }).isSummary, true);
  assert.equal(detectSummaryRow({ name: 'Kết quả từ 15 nhóm quảng cáo' }).expectedTotalCount, 15);
});

test('Giải thích xếp hạng tự động bằng ngôn ngữ đời thường từ CPM, CTR, CPC, Lượt mua (buildPlainMetricStory)', () => {
  const csvContent = fs.readFileSync(fixture15Path, 'utf8');
  const parsed = parseAdsReportText(csvContent);
  const agg = aggregateAdsMetrics(parsed.records);

  const benchmark = {
    weightedCostPerResult: agg.primaryResult.weightedCostPerResult,
    overallCpm: agg.benchmarkCpm,
    overallCtrLink: agg.benchmarkCtrLink,
    overallCpcLink: agg.benchmarkCpcLink,
    chatPerLinkClickRate: agg.primaryResult.chatPerLinkClickRate,
  };

  // Nhóm rẻ nhất trong fixture: VID 3 - CAMP 2 - Bản sao (46 tin, 122.217đ -> ~2.657đ/tin)
  const sortedByCpa = [...agg.rows].sort((a, b) => a.costPerResult - b.costPerResult);
  const bestRow = sortedByCpa[0];
  const bestStory = buildPlainMetricStory({ row: bestRow, benchmark, currency: 'VND' });
  assert.equal(bestStory.tier, 'top');
  assert.ok(bestStory.headline.includes('RẺ HƠN trung bình cả dàn'));

  // Nhóm đắt nhất trong fixture: VID 2 - CAMP 1 - Bản sao (18 tin, 120.615đ -> ~6.701đ/tin, CPM ~138.479đ)
  const worstRow = sortedByCpa[sortedByCpa.length - 1];
  const worstStory = buildPlainMetricStory({ row: worstRow, benchmark, currency: 'VND' });
  assert.equal(worstStory.tier, 'expensive');
  assert.ok(worstStory.headline.includes('ĐẮT HƠN trung bình cả dàn'));
  assert.ok(worstStory.metricBullets.some((b) => b.text.includes('CPM cao')));

  // Nhóm có Lượt mua > 0 (đồng bộ từ Pancake / Hộp thư) được nhấn mạnh rõ ràng
  const rowWithPurchase = agg.rows.find((r) => r.purchases && r.purchases > 0);
  assert.ok(rowWithPurchase);
  const purchaseStory = buildPlainMetricStory({ row: rowWithPurchase, benchmark, currency: 'VND' });
  assert.ok(purchaseStory.metricBullets.some((b) => b.text.includes('lượt mua')));
});

