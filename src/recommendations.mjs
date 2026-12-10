/**
 * Module đánh giá, xếp hạng hiệu quả tương đối trong kỳ và đưa ra gợi ý tham khảo:
 * Giữ / Theo dõi / Ứng viên cần xem xét tắt / Chưa đủ cơ sở kết luận.
 *
 * Tuân thủ nghiêm ngặt các quy tắc:
 * - KHÔNG dùng 3.656đ trong dữ liệu mẫu làm giá mục tiêu mặc định (`targetCostPerResult` mặc định là `null`).
 * - Nếu người dùng chưa đặt mục tiêu (`targetCostPerResult === null` hoặc `<= 0`) HOẶC chưa đủ dữ liệu (số kết quả < minResults,
 *   chi tiêu tương đương chưa đủ khi 0 kết quả, hoặc số ngày dữ liệu < minDays):
 *   -> Trạng thái ngưỡng bắt buộc là `insufficient_data` ("Chưa đủ cơ sở kết luận"), TUYỆT ĐỐI không gợi ý tắt.
 * - Đồng thời hỗ trợ **Xếp hạng hiệu quả chi phí trong kỳ (Relative Ranking #1, #2, #3...)** đi kèm giải thích
 *   cực kỳ dễ hiểu dựa trên từng tỷ lệ có trên bảng (Giá/tin so với TB, CPM đắt/rẻ, CTR cao/thấp, CPC, Bấm→Chat*, Lượt mua nếu có),
 *   để người mới nhìn vào hiểu ngay vì sao nhóm này đang đứng đầu hay đứng cuối bảng mà không cần rành thuật ngữ.
 * - KHÔNG khẳng định nhóm có CPA rẻ nhất là "có lãi" hay "khách chốt tốt" nếu chưa đối chiếu đơn thực tế trên CRM/Pancake.
 */

import { formatCurrency, formatNumber, formatPercent } from './numbers.mjs';

/**
 * Cấu hình ngưỡng mặc định.
 * Lưu ý: `targetCostPerResult` mặc định là `null` (chưa đặt) — người dùng tự nhập theo bài toán kinh doanh của họ.
 */
export const DEFAULT_THRESHOLD_CONFIG = Object.freeze({
  targetCostPerResult: null, // VND hoặc đơn vị tiền tệ tài khoản, bắt buộc người dùng tự đặt
  minResults: 20,            // Số kết quả tối thiểu để đánh giá đáng tin cậy
  minDays: 3,                // Số ngày dữ liệu tối thiểu để kết luận giữ / cân nhắc tắt
  exceedPercentToReview: 25, // Vượt mục tiêu từ X% trở lên (ví dụ +25%) -> ứng viên cần xem xét tắt
});

/**
 * Chuẩn hóa cấu hình ngưỡng do người dùng nhập.
 * @param {Partial<typeof DEFAULT_THRESHOLD_CONFIG>} [raw]
 */
export function normalizeThresholdConfig(raw = {}) {
  const target =
    raw.targetCostPerResult !== null &&
    raw.targetCostPerResult !== undefined &&
    raw.targetCostPerResult !== '' &&
    Number.isFinite(Number(raw.targetCostPerResult)) &&
    Number(raw.targetCostPerResult) > 0
      ? Number(raw.targetCostPerResult)
      : null;

  const minResults =
    Number.isFinite(Number(raw.minResults)) && Number(raw.minResults) >= 1
      ? Math.floor(Number(raw.minResults))
      : DEFAULT_THRESHOLD_CONFIG.minResults;

  const minDays =
    Number.isFinite(Number(raw.minDays)) && Number(raw.minDays) >= 1
      ? Math.floor(Number(raw.minDays))
      : DEFAULT_THRESHOLD_CONFIG.minDays;

  const exceedPercentToReview =
    Number.isFinite(Number(raw.exceedPercentToReview)) && Number(raw.exceedPercentToReview) >= 0
      ? Number(raw.exceedPercentToReview)
      : DEFAULT_THRESHOLD_CONFIG.exceedPercentToReview;

  return {
    targetCostPerResult: target,
    minResults,
    minDays,
    exceedPercentToReview,
  };
}

/**
 * Sinh danh sách câu giải thích bằng tiếng Việt đời thường cho TỪNG chỉ số của nhóm quảng cáo
 * so với mặt bằng chung của toàn bảng (`benchmark`), giúp người mới không rành CTR / CPM / CPC vẫn đọc hiểu ngay lý do.
 *
 * @param {object} params
 * @param {ReturnType<import('./metrics.mjs').computeRowMetrics>} params.row
 * @param {{
 *   weightedCostPerResult: number | null,
 *   overallCpm: number | null,
 *   overallCtrLink: number | null,
 *   overallCpcLink?: number | null,
 *   chatPerLinkClickRate?: number | null
 * }} params.benchmark
 * @param {string} [params.currency='VND']
 * @returns {{
 *   tier: 'top' | 'mid' | 'expensive' | 'no_result' | 'other_type',
 *   tierBadge: string,
 *   headline: string,
 *   metricBullets: Array<{ tone: 'good' | 'bad' | 'neutral', text: string }>
 * }}
 */
export function buildPlainMetricStory({ row, benchmark, currency = 'VND' }) {
  /** @type {Array<{ tone: 'good' | 'bad' | 'neutral', text: string }>} */
  const bullets = [];

  const avgCpa = benchmark.weightedCostPerResult;
  const avgCpm = benchmark.overallCpm;
  const avgCtr = benchmark.overallCtrLink;
  const avgCpc = benchmark.overallCpcLink ?? null;
  const avgChatClick = benchmark.chatPerLinkClickRate ?? null;

  // 1. Giải thích Giá / 1 tin nhắn so với trung bình cả dàn
  let tier = 'mid';
  let tierBadge = 'Nhóm mức vừa — Theo dõi thêm';
  let headline = '';

  if (row.results <= 0 || row.costPerResult === null) {
    tier = 'no_result';
    tierBadge = 'Chưa ra tin nhắn';
    headline =
      row.spend > 0
        ? `Đã tiêu ${formatCurrency(row.spend, currency)} nhưng chưa có khách nhắn tin nào.`
        : 'Nhóm chưa chi tiêu hoặc chưa có tin nhắn.';
  } else if (avgCpa && avgCpa > 0) {
    const cpaDiffPct = ((row.costPerResult - avgCpa) / avgCpa) * 100;
    if (cpaDiffPct <= -8) {
      tier = 'top';
      tierBadge = 'Đáng ưu tiên giữ trong kỳ (Giá tin rẻ)';
      headline = `Giá 1 tin (${formatCurrency(row.costPerResult, currency)}) RẺ HƠN trung bình cả dàn ${formatPercent(Math.abs(cpaDiffPct), 0)} (TB dàn: ${formatCurrency(avgCpa, currency)}).`;
      bullets.push({
        tone: 'good',
        text: `Ra ${formatNumber(row.results)} tin nhắn với giá tiết kiệm hơn mặt bằng chung.`,
      });
    } else if (cpaDiffPct >= 12) {
      tier = 'expensive';
      tierBadge = 'Đang đắt hơn mặt bằng chung';
      headline = `Giá 1 tin (${formatCurrency(row.costPerResult, currency)}) ĐẮT HƠN trung bình cả dàn +${formatPercent(cpaDiffPct, 0)} (TB dàn: ${formatCurrency(avgCpa, currency)}).`;
      bullets.push({
        tone: 'bad',
        text: `Cùng số tiền bỏ ra, nhóm này đang mang về ít tin nhắn hơn các nhóm khác.`,
      });
    } else {
      tier = 'mid';
      tierBadge = 'Mức trung bình — Duy trì theo dõi';
      headline = `Giá 1 tin (${formatCurrency(row.costPerResult, currency)}) ngang ngửa mức chung của cả dàn (${formatCurrency(avgCpa, currency)}).`;
    }
  } else {
    headline = `Đang có ${formatNumber(row.results)} tin nhắn · Giá ${formatCurrency(row.costPerResult, currency)}/tin.`;
  }

  // 2. Giải thích tín hiệu Lượt mua (nếu có đồng bộ từ Pancake / Hộp thư)
  if (row.purchases !== null && row.purchases !== undefined && row.purchases > 0) {
    bullets.push({
      tone: 'good',
      text: `Có ${formatNumber(row.purchases)} lượt mua ghi nhận trên bảng — có khách chốt thật, rất đáng giữ!`,
    });
  }

  // 3. Giải thích lý do từ CPM (giá hiển thị)
  if (row.cpm !== null && avgCpm && avgCpm > 0) {
    const cpmDiff = ((row.cpm - avgCpm) / avgCpm) * 100;
    if (cpmDiff >= 15) {
      bullets.push({
        tone: 'bad',
        text: `CPM cao (${formatCurrency(row.cpm, currency)}, đắt hơn TB +${formatPercent(cpmDiff, 0)}) → giá thuê hiển thị của nhóm này đang bị đắt.`,
      });
    } else if (cpmDiff <= -12) {
      bullets.push({
        tone: 'good',
        text: `CPM rẻ (${formatCurrency(row.cpm, currency)}, thấp hơn TB ${formatPercent(Math.abs(cpmDiff), 0)}) → phân phối hiển thị rất êm.`,
      });
    }
  }

  // 4. Giải thích lý do từ CTR liên kết (độ thu hút người bấm)
  if (row.ctrLink !== null) {
    if (avgCtr && avgCtr > 0) {
      const ctrDiff = ((row.ctrLink - avgCtr) / avgCtr) * 100;
      if (ctrDiff >= 12) {
        bullets.push({
          tone: 'good',
          text: `CTR tốt (${formatPercent(row.ctrLink, 2)}, cao hơn TB) → video/ảnh thu hút nhiều người bấm vào.`,
        });
      } else if (ctrDiff <= -15) {
        bullets.push({
          tone: 'bad',
          text: `CTR yếu (${formatPercent(row.ctrLink, 2)}, kém hơn TB) → ít người bấm xem, nội dung kém hút ở tệp này.`,
        });
      }
    } else {
      bullets.push({
        tone: 'neutral',
        text: `Tỷ lệ khách bấm vào quảng cáo (CTR): ${formatPercent(row.ctrLink, 2)}.`,
      });
    }
  }

  // 5. Giải thích CPC liên kết & Tỷ lệ Bấm -> Gửi tin (Chat/Click)
  if (row.chatPerLinkClickRate !== null) {
    if (avgChatClick && avgChatClick > 0) {
      const chatDiff = ((row.chatPerLinkClickRate - avgChatClick) / avgChatClick) * 100;
      if (chatDiff >= 12) {
        bullets.push({
          tone: 'good',
          text: `Khách bấm vào gửi tin cao (~${formatPercent(row.chatPerLinkClickRate, 0)}% người bấm có nhắn tin).`,
        });
      } else if (chatDiff <= -15) {
        bullets.push({
          tone: 'bad',
          text: `Rơi rụng ở hộp thư (~${formatPercent(row.chatPerLinkClickRate, 0)}% người bấm chịu nhắn, thấp hơn TB ${formatPercent(avgChatClick, 0)}%) → nhiều người mở ra rồi thoát.`,
        });
      }
    } else {
      bullets.push({
        tone: 'neutral',
        text: `Cứ 100 người bấm nút thì khoảng ~${formatPercent(row.chatPerLinkClickRate, 0)} lượt bắt đầu chat (ước tính gần đúng).`,
      });
    }
  } else if (row.cpcLink !== null && avgCpc && avgCpc > 0) {
    const cpcDiff = ((row.cpcLink - avgCpc) / avgCpc) * 100;
    if (cpcDiff >= 18) {
      bullets.push({
        tone: 'bad',
        text: `Giá 1 lần bấm cao (${formatCurrency(row.cpcLink, currency)}/click).`,
      });
    }
  }

  // 6. Cảnh báo tần suất lặp nếu quá cao
  if (row.frequency !== null && row.frequency >= 2.2) {
    bullets.push({
      tone: 'bad',
      text: `Tần suất lặp cao (${formatNumber(row.frequency, 2)} lần/người) → tệp bắt đầu nhìn thấy lặp lại nhiều lần.`,
    });
  }

  // Nếu mọi chỉ số đều ngang mức trung bình nên chưa có bullet nào, thêm 1 câu tóm tắt gọn
  if (bullets.length === 0 && row.cpm === null && row.ctrLink === null) {
    bullets.push({
      tone: 'neutral',
      text: 'Bảng đang ẩn cột CPM/CTR ở bên phải — cuộn ngang bảng hoặc nhập file CSV nếu muốn soi sâu lý do đắt/rẻ.',
    });
  } else if (bullets.length === 0) {
    bullets.push({
      tone: 'neutral',
      text: 'Các tỷ lệ CPM, CTR, CPC đều đang ở mức cân bằng so với trung bình tài khoản.',
    });
  }

  return {
    tier,
    tierBadge,
    headline,
    metricBullets: bullets,
  };
}

/**
 * Đánh giá từng dòng nhóm quảng cáo dựa trên ngưỡng người dùng cấu hình và bối cảnh toàn bảng / kỳ trước.
 *
 * Các mã trạng thái (`status`):
 * - `'insufficient_data'`: Chưa đủ cơ sở kết luận
 * - `'keep'`: Gợi ý giữ / duy trì theo dõi tích cực
 * - `'watch'`: Cần theo dõi thêm
 * - `'consider_pause'`: Ứng viên cần xem xét tắt (chỉ là gợi ý tham khảo)
 *
 * @param {object} params
 * @param {ReturnType<import('./metrics.mjs').computeRowMetrics>} params.row
 * @param {ReturnType<typeof normalizeThresholdConfig>} params.config
 * @param {number} params.observedDays
 * @param {string} [params.primaryResultTypeKey]
 * @param {{
 *   weightedCostPerResult: number | null,
 *   overallCpm: number | null,
 *   overallCtrLink: number | null,
 *   overallCpcLink?: number | null,
 *   chatPerLinkClickRate?: number | null
 * }} [params.benchmark]
 * @param {{ cpmPct?: number | null, ctrLinkPct?: number | null, costPerResultPct?: number | null } | null} [params.periodComparison]
 * @param {string} [params.currency='VND']
 */
export function evaluateAdSetRecommendation({
  row,
  config,
  observedDays = 1,
  primaryResultTypeKey = null,
  benchmark = { weightedCostPerResult: null, overallCpm: null, overallCtrLink: null },
  periodComparison = null,
  currency = 'VND',
}) {
  const normalizedConfig = normalizeThresholdConfig(config);
  const { targetCostPerResult, minResults, minDays, exceedPercentToReview } = normalizedConfig;

  // 1. Khác loại kết quả với chỉ số đang phân tích -> tách riêng, không áp ngưỡng nhầm
  if (
    primaryResultTypeKey &&
    row.resultTypeKey !== primaryResultTypeKey &&
    !(row.resultTypeKey === 'unspecified' && row.results === 0)
  ) {
    return {
      status: 'insufficient_data',
      statusLabel: 'Khác loại kết quả',
      reasons: [`Nhóm đang tối ưu "${row.resultTypeLabel}", khác chỉ số đang phân tích nên không xếp chung.`],
      diagnostics: [],
      relativeRankNote: null,
      story: {
        tier: 'other_type',
        tierBadge: `Mục tiêu khác: ${row.resultTypeLabel}`,
        headline: `Nhóm này tối ưu "${row.resultTypeLabel}", tách riêng khỏi bảng xếp hạng tin nhắn.`,
        metricBullets: [],
      },
    };
  }

  const story = buildPlainMetricStory({ row, benchmark, currency });

  /** @type {string[]} */
  const reasons = [];
  /** @type {string[]} */
  const diagnostics = [];

  if (periodComparison) {
    if (periodComparison.cpmPct !== null && periodComparison.cpmPct !== undefined && periodComparison.cpmPct >= 15) {
      diagnostics.push(`CPM tăng ${formatPercent(periodComparison.cpmPct, 1)} so với kỳ trước`);
    }
    if (periodComparison.ctrLinkPct !== null && periodComparison.ctrLinkPct !== undefined && periodComparison.ctrLinkPct <= -15) {
      diagnostics.push(`CTR giảm ${formatPercent(Math.abs(periodComparison.ctrLinkPct), 1)} so với kỳ trước`);
    }
  } else {
    if (benchmark.overallCpm && row.cpm && row.cpm >= benchmark.overallCpm * 1.2) {
      diagnostics.push(`CPM cao hơn mức chung (+${formatPercent(((row.cpm - benchmark.overallCpm) / benchmark.overallCpm) * 100, 0)})`);
    }
    if (benchmark.overallCtrLink && row.ctrLink !== null && row.ctrLink <= benchmark.overallCtrLink * 0.8) {
      diagnostics.push(`CTR liên kết thấp hơn mức chung (${formatPercent(row.ctrLink, 2)})`);
    }
  }

  let relativeRankNote = null;
  if (benchmark.weightedCostPerResult && row.costPerResult) {
    const diffVsAvg = ((row.costPerResult - benchmark.weightedCostPerResult) / benchmark.weightedCostPerResult) * 100;
    if (diffVsAvg <= -10) {
      relativeRankNote = `Rẻ hơn TB kỳ ${formatPercent(Math.abs(diffVsAvg), 1)} (chưa phản ánh chất lượng khách/lợi nhuận)`;
    } else if (diffVsAvg >= 10) {
      relativeRankNote = `Đắt hơn TB kỳ +${formatPercent(diffVsAvg, 1)}`;
    } else {
      relativeRankNote = 'Quanh mức giá TB của kỳ';
    }
  }

  if (targetCostPerResult === null) {
    reasons.push('chưa đặt giá mục tiêu/cuộc trò chuyện');
  }

  const daysAvailable = Number.isFinite(observedDays) ? observedDays : 0;
  if (daysAvailable < minDays) {
    reasons.push(`chưa đủ dữ liệu ngày (${daysAvailable}/${minDays} ngày tối thiểu)`);
  }

  const reviewCostCeiling =
    targetCostPerResult !== null ? targetCostPerResult * (1 + exceedPercentToReview / 100) : null;
  const hasEnoughSpendWithoutResults =
    reviewCostCeiling !== null && row.spend >= minResults * reviewCostCeiling;
  const hasEnoughResults = row.results >= minResults;

  if (!hasEnoughResults && !hasEnoughSpendWithoutResults) {
    reasons.push(`chưa đủ dữ liệu kết quả (${formatNumber(row.results)}/${minResults} tối thiểu)`);
  }

  if (reasons.length > 0) {
    return {
      status: 'insufficient_data',
      statusLabel: 'Chưa đủ cơ sở kết luận',
      reasons: [...reasons, ...diagnostics],
      diagnostics,
      relativeRankNote,
      story,
    };
  }

  if (row.results === 0 && hasEnoughSpendWithoutResults) {
    return {
      status: 'consider_pause',
      statusLabel: 'Ứng viên cần xem xét tắt',
      reasons: [
        `Đã chi ${formatCurrency(row.spend, currency)} nhưng chưa có kết quả nào (vượt ngưỡng kiểm chứng)`,
        ...diagnostics,
      ],
      diagnostics,
      relativeRankNote,
      story,
    };
  }

  const cpa = row.costPerResult;
  const overTargetPct = ((cpa - targetCostPerResult) / targetCostPerResult) * 100;

  if (cpa >= reviewCostCeiling) {
    return {
      status: 'consider_pause',
      statusLabel: 'Ứng viên cần xem xét tắt',
      reasons: [
        `giá cao hơn mục tiêu +${formatPercent(overTargetPct, 1)} (vượt ngưỡng +${formatPercent(exceedPercentToReview, 0)})`,
        ...diagnostics,
      ],
      diagnostics,
      relativeRankNote,
      story,
    };
  }

  if (cpa > targetCostPerResult) {
    return {
      status: 'watch',
      statusLabel: 'Theo dõi',
      reasons: [
        `giá cao hơn mục tiêu +${formatPercent(overTargetPct, 1)} (chưa vượt ngưỡng +${formatPercent(exceedPercentToReview, 0)})`,
        ...diagnostics,
      ],
      diagnostics,
      relativeRankNote,
      story,
    };
  }

  if (
    periodComparison &&
    periodComparison.costPerResultPct !== null &&
    periodComparison.costPerResultPct !== undefined &&
    periodComparison.costPerResultPct >= 25
  ) {
    return {
      status: 'watch',
      statusLabel: 'Theo dõi',
      reasons: [
        `đạt mục tiêu (${formatCurrency(cpa, currency)}) nhưng giá tăng +${formatPercent(periodComparison.costPerResultPct, 1)} so với kỳ trước`,
        ...diagnostics,
      ],
      diagnostics,
      relativeRankNote,
      story,
    };
  }

  const underPct = Math.abs(overTargetPct);
  return {
    status: 'keep',
    statusLabel: 'Gợi ý giữ',
    reasons: [
      underPct >= 1
        ? `đạt mục tiêu (thấp hơn mục tiêu ${formatPercent(underPct, 1)}, đủ ${daysAvailable} ngày & ${formatNumber(row.results)} kết quả)`
        : `đạt đúng ngưỡng mục tiêu (${formatCurrency(cpa, currency)})`,
      ...diagnostics,
    ],
    diagnostics,
    relativeRankNote,
    story,
  };
}
