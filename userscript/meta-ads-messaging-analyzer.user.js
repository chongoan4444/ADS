// ==UserScript==
// @name         Meta Ads Manager - Phân tích Hiệu quả Tin nhắn (Messenger/Instagram)
// @namespace    https://adsmanager.facebook.com/
// @version      1.0.0
// @description  Bảng điều khiển nhỏ gọn phân tích giá mỗi cuộc trò chuyện, so sánh nhóm quảng cáo, nhập CSV/TSV theo ngày và gợi ý Giữ/Theo dõi/Cân nhắc tắt. Chỉ đọc giao diện & xử lý 100% client-side.
// @author       Local Ads Engineering
// @match        https://adsmanager.facebook.com/*
// @match        https://business.facebook.com/adsmanager*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // --- [src/numbers.mjs] ---
/**
 * Module xử lý số liệu, ngày tháng và định dạng hiển thị theo locale Việt Nam / quốc tế.
 */

const CURRENCY_PATTERNS = [
  { code: 'VND', regex: /(?:₫|\bvnd\b|\bvnđ\b|(?<=\d|\s)đ(?=\s|$|[.,)]))/i },
  { code: 'USD', regex: /(?:\bUSD\b|\$)/i },
  { code: 'EUR', regex: /(?:\bEUR\b|€)/i },
  { code: 'GBP', regex: /(?:\bGBP\b|£)/i },
  { code: 'THB', regex: /(?:\bTHB\b|฿)/i },
  { code: 'SGD', regex: /(?:\bSGD\b|S\$)/i },
];

/**
 * Nhận diện mã tiền tệ từ tiêu đề cột hoặc chuỗi giá trị.
 * @param {string} raw
 * @returns {string | null}
 */
function detectCurrency(raw) {
  if (!raw || typeof raw !== 'string') return null;
  for (const { code, regex } of CURRENCY_PATTERNS) {
    if (regex.test(raw)) return code;
  }
  return null;
}

const ZERO_DASH_REGEX = /^[-–—]+$/;

/**
 * Chuyển chuỗi số từ giao diện Ads Manager hoặc CSV/TSV sang số thực.
 *
 * Quy tắc quan trọng:
 * - Hỗ trợ số kiểu Việt Nam: `1.798.591 đ` -> 1798591, `1.046` -> 1046 (khi locale = 'vi' hoặc 'auto' cho số nguyên/tiền tệ).
 * - Hỗ trợ số thập phân kiểu Việt Nam: `4,37%` -> 4.37, `1,05` -> 1.05.
 * - Hỗ trợ số xuất từ CSV/Excel chuẩn: `86635.542169` -> 86635.542169, `1.046493` -> 1.046493.
 * - Với trường hợp mơ hồ `1.046` (1 dấu chấm và đúng 3 chữ số theo sau):
 *   + Nếu chuỗi kèm ký hiệu tiền tệ VND (`đ`, `₫`, `VND`), hoặc `options.preferThousandDot !== false` (mặc định locale Việt Nam),
 *     được hiểu là 1046 (dấu phân cách hàng nghìn).
 *   + Nếu `options.isRatioMetric === true` (như Tần suất / CTR khi xuất raw decimal `1.046` hiếm gặp nhưng nếu người dùng chỉ định `locale: 'en'`),
 *     xử lý theo locale tương ứng. Mặc định trong Ads Manager tiếng Việt: tần suất hiển thị `1,05` (dấu phẩy), còn `1.046` là 1.046 (một nghìn không trăm bốn mươi sáu).
 *
 * @param {unknown} input
 * @param {{ preferThousandDot?: boolean, allowNegative?: boolean }} [options]
 * @returns {number | null}
 */
function parseLocaleNumber(input, options = {}) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  if (typeof input !== 'string') return null;

  const preferThousandDot = options.preferThousandDot !== false;
  const allowNegative = options.allowNegative !== false;

  // Chuẩn hóa khoảng trắng đặc biệt (NBSP, narrow NBSP, zero-width)
  let cleaned = input
    .replace(/[\u00A0\u202F\u2007\u200B-\u200D\uFEFF]/g, ' ')
    .trim();

  if (!cleaned || ZERO_DASH_REGEX.test(cleaned)) return null;
  if (/^(?:n\/a|na|null|undefined|không có|chưa có)$/i.test(cleaned)) return null;

  const hasVndSymbol = /(?:₫|\bvnd\b|\bvnđ\b|(?<=\d|\s)đ(?=\s|$))/i.test(cleaned);

  // Tách token số đầu tiên hợp lệ (tránh lẫn các chữ phụ như "/ngày", "Trên mỗi lượt...", "(7 ngày)")
  // Ưu tiên chuỗi số đứng đầu hoặc gắn với ký hiệu tiền tệ / phần trăm
  const numberMatch = cleaned.match(/[-+]?\d[\d.,\s]*\d|[-+]?\d/);
  if (!numberMatch) return null;

  let token = numberMatch[0].replace(/\s+/g, '');
  let sign = 1;
  if (token.startsWith('-')) {
    if (!allowNegative) return null;
    sign = -1;
    token = token.slice(1);
  } else if (token.startsWith('+')) {
    token = token.slice(1);
  }

  if (!token || !/^\d/.test(token)) return null;

  const dotCount = (token.match(/\./g) || []).length;
  const commaCount = (token.match(/,/g) || []).length;

  let normalized = token;

  if (dotCount > 0 && commaCount > 0) {
    const lastDot = token.lastIndexOf('.');
    const lastComma = token.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Kiểu Việt Nam / Châu Âu: 1.798.591,25 -> 1798591.25
      normalized = token.replace(/\./g, '').replace(',', '.');
    } else {
      // Kiểu Anh / Mỹ: 1,798,591.25 -> 1798591.25
      normalized = token.replace(/,/g, '');
    }
  } else if (dotCount > 1) {
    // Nhiều dấu chấm -> chắc chắn là phân cách hàng nghìn: 1.798.591 -> 1798591
    const parts = token.split('.');
    const validThousands = parts.slice(1).every((p) => p.length === 3);
    if (validThousands) {
      normalized = parts.join('');
    } else {
      // Ghép phần nguyên và giữ dấu chấm cuối làm thập phân nếu bất thường
      normalized = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
    }
  } else if (commaCount > 1) {
    // Nhiều dấu phẩy -> phân cách hàng nghìn kiểu EN: 1,798,591 -> 1798591
    const parts = token.split(',');
    const validThousands = parts.slice(1).every((p) => p.length === 3);
    if (validThousands) {
      normalized = parts.join('');
    } else {
      normalized = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
    }
  } else if (dotCount === 1 && commaCount === 0) {
    const [intPart, fracPart] = token.split('.');
    // Dạng X.YYY (đúng 3 chữ số sau dấu chấm và phần nguyên không bắt đầu bằng 0 ngoại trừ "0.xxx")
    const looksLikeViThousand =
      fracPart.length === 3 &&
      intPart.length >= 1 &&
      intPart.length <= 3 &&
      intPart !== '0';

    if (looksLikeViThousand && (hasVndSymbol || preferThousandDot)) {
      normalized = intPart + fracPart;
    } else {
      // Ví dụ: 0.456, 86635.542169, 1.046493, 4.37 -> số thập phân
      normalized = token;
    }
  } else if (commaCount === 1 && dotCount === 0) {
    const [intPart, fracPart] = token.split(',');
    // Nếu không ưu tiên kiểu Việt mà có dạng 1,046 (EN thousand) thì tách theo cờ;
    // Mặc định tiếng Việt dấu phẩy là dấu thập phân (vd: 4,37% hoặc 1,05), trừ khi có VND kèm dạng 1,500 đ
    if (hasVndSymbol && fracPart.length === 3 && intPart !== '0') {
      normalized = intPart + fracPart;
    } else if (!preferThousandDot && fracPart.length === 3 && intPart !== '0') {
      normalized = intPart + fracPart;
    } else {
      normalized = intPart + '.' + fracPart;
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  const value = sign * parsed;
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Chuẩn hóa chuỗi ngày (YYYY-MM-DD, DD/MM/YYYY, "8 Tháng 12, 2026"...) thành ISO `YYYY-MM-DD`.
 * Nếu không đọc được chính xác, trả về `null` (không tự suy đoán).
 * @param {unknown} raw
 * @returns {string | null}
 */
function parseDateISO(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;

  // 1. YYYY-MM-DD hoặc YYYY/MM/DD
  const isoMatch = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  // 2. Tiếng Việt: "8 Tháng 12, 2026" hoặc "08 tháng 12 năm 2026"
  const viMatch = text.match(/\b(\d{1,2})\s*(?:tháng|thg)\s*(\d{1,2})(?:[,\s]+(?:năm\s*)?(\d{4}))\b/i);
  if (viMatch) {
    const d = Number(viMatch[1]);
    const m = Number(viMatch[2]);
    const y = Number(viMatch[3]);
    if (isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  // 3. DD/MM/YYYY hoặc DD-MM-YYYY (phổ biến trong xuất CSV tiếng Việt)
  const dmyMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    // Ở Việt Nam mặc định DD/MM/YYYY; nếu second > 12 và first <= 12 thì là MM/DD/YYYY
    if (second <= 12 && isValidYMD(y, second, first)) {
      return formatYMD(y, second, first);
    }
    if (first <= 12 && second > 12 && isValidYMD(y, first, second)) {
      return formatYMD(y, first, second);
    }
  }

  // 4. Tiếng Anh: "Dec 8, 2026" / "8 Dec 2026" / "December 8, 2026"
  const monthNames = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };

  const enMatch1 = text.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (enMatch1) {
    const m = monthNames[enMatch1[1].toLowerCase()];
    const d = Number(enMatch1[2]);
    const y = Number(enMatch1[3]);
    if (m && isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  const enMatch2 = text.match(/\b(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})\b/);
  if (enMatch2) {
    const d = Number(enMatch2[1]);
    const m = monthNames[enMatch2[2].toLowerCase()];
    const y = Number(enMatch2[3]);
    if (m && isValidYMD(y, m, d)) return formatYMD(y, m, d);
  }

  return null;
}

function isValidYMD(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function formatYMD(y, m, d) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Tính số ngày chênh lệch (bao gồm cả ngày đầu và cuối) giữa 2 ngày ISO YYYY-MM-DD.
 * @param {string} startIso
 * @param {string} endIso
 * @returns {number | null}
 */
function diffDaysInclusive(startIso, endIso) {
  const s = parseDateISO(startIso);
  const e = parseDateISO(endIso);
  if (!s || !e) return null;
  const [sy, sm, sd] = s.split('-').map(Number);
  const [ey, em, ed] = e.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (endMs < startMs) return null;
  return Math.round((endMs - startMs) / 86400000) + 1;
}

/**
 * Cộng/trừ ngày trên chuỗi ISO YYYY-MM-DD.
 * @param {string} isoDate
 * @param {number} deltaDays
 * @returns {string | null}
 */
function addDaysISO(isoDate, deltaDays) {
  const clean = parseDateISO(isoDate);
  if (!clean) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Nhận diện xem chuỗi khoảng thời gian trên giao diện có phải đang xem "Hôm nay" / "Today" hay không.
 * @param {string | null | undefined} dateRangeLabel
 * @returns {boolean}
 */
function isTodayDateLabel(dateRangeLabel) {
  if (!dateRangeLabel || typeof dateRangeLabel !== 'string') return false;
  return /\b(?:hôm nay|today)\b/i.test(dateRangeLabel.trim());
}

/**
 * Định dạng tiền tệ hiển thị gọn rõ trên bảng điều khiển.
 * @param {number | null | undefined} value
 * @param {string} [currency='VND']
 * @returns {string}
 */
function formatCurrency(value, currency = 'VND') {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const code = (currency || 'VND').toUpperCase();
  if (code === 'VND') {
    return `${Math.round(value).toLocaleString('vi-VN')} ₫`;
  }
  return `${value.toLocaleString('vi-VN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${code}`;
}

/**
 * Định dạng số nguyên / số thập phân.
 * @param {number | null | undefined} value
 * @param {number} [maxDecimals=0]
 * @returns {string}
 */
function formatNumber(value, maxDecimals = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (maxDecimals <= 0) {
    return Math.round(value).toLocaleString('vi-VN');
  }
  return value.toLocaleString('vi-VN', {
    minimumFractionDigits: maxDecimals,
    maximumFractionDigits: maxDecimals,
  });
}

/**
 * Định dạng phần trăm.
 * @param {number | null | undefined} value (ví dụ 4.37 cho 4,37%)
 * @param {number} [decimals=2]
 * @returns {string}
 */
function formatPercent(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}

  // --- [src/columns.mjs] ---
/**
 * Module nhận diện tên cột (tiếng Việt & tiếng Anh), chuẩn hóa loại kết quả (Result Indicator),
 * và nhận diện dòng tổng cộng (Total / Summary row).
 *
 * Nguyên tắc:
 * - Không bao giờ dựa vào vị trí cột cố định.
 * - Tách riêng "Kết quả" (`results`) và "Kết quả (ban đầu)" (`resultsInitial`) để không bao giờ cộng gộp 2 cột.
 * - Hỗ trợ cả biến thể có kèm đơn vị tiền tệ `(VND)`, `(USD)` hoặc tên viết tắt trong UI / xuất CSV.
 */

/**
 * Bỏ dấu tiếng Việt và chuẩn hóa chuỗi để so khớp linh hoạt nhưng chính xác.
 * @param {string} text
 * @returns {string}
 */
function normalizeHeaderText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/[\u00A0\u202F\u2007\u200B-\u200D\uFEFF]/g, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

/**
 * Ánh xạ từ khóa `data-surface` trên Meta Ads Manager sang cột chuẩn (nếu có trên DOM).
 * Lưu ý: Vẫn ưu tiên kiểm tra nhãn cột hiển thị trước hoặc song song để tránh nhầm lẫn.
 * @param {string | null | undefined} surface
 * @returns {string | null}
 */
function mapSurfaceToColumnKey(surface) {
  if (!surface || typeof surface !== 'string') return null;
  const s = surface.toLowerCase();

  if (s.includes('row_selector') || s.includes('table_column_header:toggle') || s.includes('forobjecttype(toggle,')) {
    return null;
  }
  if (s.includes('forobjecttype(name,') || s.endsWith('table_column_header:name')) {
    return 'name';
  }
  if (s.includes('forobjecttype(delivery,') || s.endsWith('table_column_header:delivery')) {
    return 'delivery';
  }
  if (s.includes('table_cell:attribution_setting') || s.endsWith('table_column_header:attribution_setting')) {
    return 'attributionSetting';
  }
  if (s.includes('forobjecttype(budget,') || s.endsWith('table_column_header:budget')) {
    return 'budget';
  }
  if (s.includes('table_cell:spend') || s.endsWith('table_column_header:spend')) {
    return 'spend';
  }
  if (s.includes('table_cell:impressions') || s.endsWith('table_column_header:impressions')) {
    return 'impressions';
  }
  if (s.includes('table_cell:reach') || s.endsWith('table_column_header:reach')) {
    return 'reach';
  }
  if (s.includes('table_cell:frequency') || s.endsWith('table_column_header:frequency')) {
    return 'frequency';
  }
  if (s.includes('table_cell:cpm') || s.endsWith('table_column_header:cpm')) {
    return 'cpm';
  }
  if (s.includes('link_click') && s.includes('ctr')) {
    return 'ctrLink';
  }
  if (s.includes('link_click') && s.includes('cpc')) {
    return 'cpcLink';
  }
  if (s.includes('forattributionwindow(results,') || s.includes('forattributionwindowtype(results,')) {
    return 'results';
  }
  if (s.includes('forattributionwindow(cost_per_result,') || s.includes('forattributionwindowtype(cost_per_result,')) {
    return 'costPerResult';
  }
  if (s.includes('omni_purchase')) {
    return 'purchases';
  }
  if (s.includes('table_cell:schedule') || s.endsWith('table_column_header:schedule')) {
    return 'startDate';
  }
  if (s.includes('forobjecttype(end_time,') || s.endsWith('table_column_header:end_time')) {
    return 'endDate';
  }
  return null;
}

/**
 * Nhận diện khóa cột chuẩn từ tiêu đề cột tiếng Việt hoặc tiếng Anh.
 *
 * Các khóa cột chuẩn:
 * - `adSetId`: ID nhóm quảng cáo (nếu có trong CSV)
 * - `name`: Tên nhóm quảng cáo / Chiến dịch / Quảng cáo
 * - `campaignName`: Tên chiến dịch (khi đang xem cấp nhóm quảng cáo nhưng CSV có cả 2 cột)
 * - `adName`: Tên quảng cáo
 * - `delivery`: Phân phối
 * - `results`: Kết quả
 * - `resultIndicator`: Chỉ báo kết quả
 * - `resultsInitial`: Kết quả (ban đầu)
 * - `resultIndicatorInitial`: Chỉ báo kết quả (ban đầu)
 * - `messagingConversationsStarted`: Cột chuyên biệt "Lượt bắt đầu cuộc trò chuyện qua tin nhắn" (nếu tài khoản mở cột riêng)
 * - `costPerMessagingConversation`: Chi phí trên mỗi lượt bắt đầu cuộc trò chuyện qua tin nhắn
 * - `costPerResult`: Chi phí trên mỗi kết quả
 * - `budget`: Ngân sách
 * - `budgetType`: Loại ngân sách
 * - `spend`: Số tiền đã chi tiêu
 * - `impressions`: Lượt hiển thị
 * - `reach`: Người tiếp cận
 * - `cpm`: CPM
 * - `frequency`: Tần suất
 * - `linkClicks`: Lượt nhấp liên kết (Link clicks)
 * - `ctrLink`: CTR liên kết (Link click-through rate)
 * - `ctrAll`: CTR (tất cả) - lưu riêng để không nhầm với CTR liên kết nhưng có thể báo rõ
 * - `cpcLink`: CPC liên kết (Cost per link click)
 * - `cpcAll`: CPC (tất cả)
 * - `reportStart`: Ngày bắt đầu báo cáo / Ngày (Day)
 * - `reportEnd`: Ngày kết thúc báo cáo
 * - `startDate`: Ngày bắt đầu chạy / Lịch chạy
 * - `endDate`: Ngày kết thúc chạy
 * - `attributionSetting`: Cài đặt ghi nhận
 *
 * @param {string} rawHeader
 * @returns {string | null}
 */
function matchColumnKey(rawHeader) {
  if (!rawHeader || typeof rawHeader !== 'string') return null;
  const cleanedRaw = rawHeader
    .replace(/[\u00A0\u202F\u2007\u200B-\u200D\uFEFF]/g, ' ')
    .trim();
  const norm = normalizeHeaderText(cleanedRaw);
  if (!norm) return null;

  // Bỏ phần chú thích tiền tệ ở cuối như "(vnd)", "(usd)" để dễ khớp chính xác
  const base = norm.replace(/\s*\([a-z]{3}\)\s*$/i, '').trim();

  // 1. Các cột "(ban đầu)" / "(initial)" phải được tách riêng TRƯỚC KHI khớp cột chính
  const isInitial = /\(\s*(?:ban dau|initial)\s*\)/.test(base);
  if (isInitial) {
    if (base.startsWith('chi bao ket qua') || base.startsWith('result indicator')) {
      return 'resultIndicatorInitial';
    }
    if (base.startsWith('ket qua') || base.startsWith('results')) {
      return 'resultsInitial';
    }
    if (base.startsWith('chi phi tren moi ket qua') || base.startsWith('cost per result')) {
      return 'costPerResultInitial';
    }
    return null;
  }

  // 2. Khoảng ngày báo cáo (Reporting starts / Reporting ends / Day)
  if (
    base === 'luot bat dau bao cao' ||
    base === 'ngay bat dau bao cao' ||
    base === 'bat dau bao cao' ||
    base === 'reporting starts' ||
    base === 'report start' ||
    base === 'ngay' ||
    base === 'day' ||
    base === 'date'
  ) {
    return 'reportStart';
  }
  if (
    base === 'luot ket thuc bao cao' ||
    base === 'ngay ket thuc bao cao' ||
    base === 'ket thuc bao cao' ||
    base === 'reporting ends' ||
    base === 'report end'
  ) {
    return 'reportEnd';
  }

  // 3. ID & Tên đối tượng
  if (base === 'id nhom quang cao' || base === 'ma nhom quang cao' || base === 'ad set id' || base === 'adset id') {
    return 'adSetId';
  }
  if (
    base === 'ten nhom quang cao' ||
    base === 'nhom quang cao' ||
    base === 'ad set name' ||
    base === 'ad sets' ||
    base === 'ad set' ||
    base === 'adset name'
  ) {
    return 'name';
  }
  if (base === 'ten chien dich' || base === 'chien dich' || base === 'campaign name' || base === 'campaigns' || base === 'campaign') {
    return 'campaignName';
  }
  if (base === 'ten quang cao' || base === 'quang cao' || base === 'ad name' || base === 'ads') {
    return 'adName';
  }

  // 4. Phân phối
  if (
    base === 'phan phoi' ||
    base === 'phan phoi nhom quang cao' ||
    base === 'phan phoi chien dich' ||
    base === 'phan phoi quang cao' ||
    base === 'trang thai phan phoi' ||
    base === 'delivery' ||
    base === 'ad set delivery' ||
    base === 'campaign delivery' ||
    base === 'ad delivery'
  ) {
    return 'delivery';
  }

  // 4b. Nền tảng & Vị trí quảng cáo (khi bật Breakdown theo Vị trí quảng cáo)
  if (base === 'vi tri quang cao' || base === 'placement' || base === 'placements') {
    return 'placement';
  }
  if (base === 'nen tang' || base === 'platform') {
    return 'platform';
  }

  // 5. Cài đặt ghi nhận
  if (
    base === 'cai dat ghi nhan' ||
    base === 'cua so ghi nhan' ||
    base === 'attribution setting' ||
    base === 'attribution window'
  ) {
    return 'attributionSetting';
  }

  // 6. Chỉ báo kết quả & Kết quả & Chi phí trên mỗi kết quả
  if (base === 'chi bao ket qua' || base === 'loai ket qua' || base === 'result indicator' || base === 'result type') {
    return 'resultIndicator';
  }
  if (base === 'ket qua' || base === 'results') {
    return 'results';
  }
  if (
    base === 'chi phi tren moi ket qua' ||
    base === 'chi phi / ket qua' ||
    base === 'chi phi moi ket qua' ||
    base === 'gia moi ket qua' ||
    base === 'cost per result' ||
    base === 'cost per results' ||
    base === 'cpr'
  ) {
    return 'costPerResult';
  }

  // Cột chuyên biệt về tin nhắn (nếu người dùng thêm cột riêng bên cạnh hoặc thay cho cột Kết quả)
  if (
    base === 'luot bat dau cuoc tro chuyen qua tin nhan' ||
    base === 'luot bat dau tro chuyen qua tin nhan' ||
    base === 'cuoc tro chuyen qua tin nhan da bat dau' ||
    base === 'messaging conversations started'
  ) {
    return 'messagingConversationsStarted';
  }
  if (
    base === 'chi phi tren moi luot bat dau cuoc tro chuyen qua tin nhan' ||
    base === 'chi phi tren moi luot bat dau tro chuyen qua tin nhan' ||
    base === 'cost per messaging conversation started' ||
    base === 'cost per messaging conversations started'
  ) {
    return 'costPerMessagingConversation';
  }

  // 6b. Cột Lượt mua phụ trợ (ví dụ đơn hàng từ Pancake / hộp thư đồng bộ về)
  if (base === 'luot mua' || base === 'purchases' || base === 'purchase') {
    return 'purchases';
  }

  // 7. Ngân sách & Chi tiêu
  if (
    base === 'loai ngan sach' ||
    base === 'loai ngan sach nhom quang cao' ||
    base === 'budget type' ||
    base === 'ad set budget type'
  ) {
    return 'budgetType';
  }
  if (
    base === 'ngan sach' ||
    base === 'ngan sach nhom quang cao' ||
    base === 'ngan sach chien dich' ||
    base === 'budget' ||
    base === 'ad set budget' ||
    base === 'campaign budget'
  ) {
    return 'budget';
  }
  if (
    base.startsWith('so tien da chi tieu') ||
    base === 'da chi tieu' ||
    base === 'chi tieu' ||
    base === 'tong chi tieu' ||
    base.startsWith('amount spent') ||
    base === 'spend' ||
    base === 'total spend'
  ) {
    return 'spend';
  }

  // 8. Hiển thị, Tiếp cận, CPM, Tần suất
  if (base === 'luot hien thi' || base === 'hien thi' || base === 'impressions') {
    return 'impressions';
  }
  if (base === 'nguoi tiep can' || base === 'luot tiep can' || base === 'tiep can' || base === 'reach') {
    return 'reach';
  }
  if (
    base === 'cpm' ||
    base.startsWith('cpm (') ||
    base.includes('chi phi tren moi 1.000 luot hien thi') ||
    base.includes('chi phi tren moi 1,000 luot hien thi') ||
    base.includes('cost per 1,000 impressions') ||
    base.includes('cost per 1.000 impressions')
  ) {
    return 'cpm';
  }
  if (base === 'tan suat' || base === 'frequency') {
    return 'frequency';
  }

  // 9. Lượt nhấp liên kết, CTR liên kết, CPC liên kết
  if (
    base === 'luot click vao lien ket' ||
    base === 'luot nhap vao lien ket' ||
    base === 'luot nhap lien ket' ||
    base === 'nhap vao lien ket' ||
    base === 'click vao lien ket' ||
    base === 'link clicks' ||
    base === 'inline link clicks'
  ) {
    return 'linkClicks';
  }

  if (
    base === 'ctr lien ket' ||
    base.includes('ty le click vao lien ket') ||
    base.includes('ty le nhap vao lien ket') ||
    base.includes('link click-through rate') ||
    base === 'ctr (link click-through rate)' ||
    base === 'ctr (link)' ||
    base === 'outbound ctr'
  ) {
    return 'ctrLink';
  }
  if (base === 'ctr (tat ca)' || base === 'ctr (all)' || base === 'ctr') {
    return 'ctrAll';
  }

  if (
    base === 'cpc lien ket' ||
    base.includes('chi phi tren moi luot click vao lien ket') ||
    base.includes('chi phi tren moi luot nhap vao lien ket') ||
    base.includes('cost per link click') ||
    base === 'cpc (cost per link click)' ||
    base === 'cpc (link)'
  ) {
    return 'cpcLink';
  }
  if (base === 'cpc (tat ca)' || base === 'cpc (all)' || base === 'cpc') {
    return 'cpcAll';
  }

  // 10. Lịch chạy / Ngày bắt đầu / Ngày kết thúc
  if (base === 'lich chay' || base === 'bat dau' || base === 'ngay bat dau' || base === 'schedule' || base === 'starts' || base === 'start date') {
    return 'startDate';
  }
  if (base === 'ket thuc' || base === 'ngay ket thuc' || base === 'ends' || base === 'end date') {
    return 'endDate';
  }

  return null;
}

/**
 * Xây dựng bản đồ cột từ danh sách tiêu đề cột.
 * Xử lý trường hợp bảng ở cấp Chiến dịch / Quảng cáo khi không có cột `name` (Tên nhóm quảng cáo):
 * ưu tiên `name` (nhóm quảng cáo) -> `campaignName` -> `adName`.
 *
 * @param {Array<{ index: number, header: string, surface?: string | null }>} columns
 * @returns {{
 *   indexByKey: Record<string, number>,
 *   headerByKey: Record<string, string>,
 *   detectedCurrency: string | null,
 *   entityLevel: 'adset' | 'campaign' | 'ad' | 'unknown',
 *   hasInitialResultsColumn: boolean
 * }}
 */
function buildColumnMap(columns) {
  /** @type {Record<string, number>} */
  const indexByKey = {};
  /** @type {Record<string, string>} */
  const headerByKey = {};
  let detectedCurrency = null;

  for (const col of columns) {
    const rawHeader = col.header || '';
    if (!detectedCurrency) {
      detectedCurrency = detectCurrency(rawHeader);
    }

    let key = matchColumnKey(rawHeader);
    if (!key && col.surface) {
      key = mapSurfaceToColumnKey(col.surface);
    }

    if (key && indexByKey[key] === undefined) {
      indexByKey[key] = col.index;
      headerByKey[key] = rawHeader.trim();
    }
  }

  /** @type {'adset' | 'campaign' | 'ad' | 'unknown'} */
  let entityLevel = 'unknown';
  if (indexByKey.name !== undefined) {
    entityLevel = 'adset';
  } else if (indexByKey.adName !== undefined) {
    indexByKey.name = indexByKey.adName;
    headerByKey.name = headerByKey.adName;
    entityLevel = 'ad';
  } else if (indexByKey.campaignName !== undefined) {
    indexByKey.name = indexByKey.campaignName;
    headerByKey.name = headerByKey.campaignName;
    entityLevel = 'campaign';
  }

  return {
    indexByKey,
    headerByKey,
    detectedCurrency,
    entityLevel,
    hasInitialResultsColumn: indexByKey.resultsInitial !== undefined,
  };
}

/**
 * Chuẩn hóa loại kết quả (Result Indicator / sublabel dưới số Kết quả) để biết hai dòng có cùng loại kết quả hay không.
 * Ví dụ:
 * - `actions:onsite_conversion.messaging_conversation_started_7d` -> key: `messaging_conversation_started`
 * - `Lượt bắt đầu cuộc trò chuyện qua tin nhắn` -> key: `messaging_conversation_started`
 * - `Messaging conversations started` -> key: `messaging_conversation_started`
 * - `Lượt mua` / `actions:omni_purchase` -> key: `purchase`
 *
 * @param {string | null | undefined} rawIndicator
 * @param {string | null | undefined} [fallbackCostSublabel]
 * @returns {{ key: string, label: string, isMessaging: boolean }}
 */
function normalizeResultType(rawIndicator, fallbackCostSublabel = null) {
  const source = (rawIndicator && rawIndicator.trim()) || (fallbackCostSublabel && fallbackCostSublabel.trim()) || '';
  if (!source) {
    return {
      key: 'unspecified',
      label: 'Kết quả (chưa rõ chỉ báo)',
      isMessaging: false,
    };
  }

  const norm = normalizeHeaderText(source)
    .replace(/^tren moi\s+/, '')
    .replace(/^per\s+/, '')
    .trim();

  // Nhóm lượt bắt đầu cuộc trò chuyện qua tin nhắn (Messenger / Instagram / WhatsApp)
  if (
    norm.includes('messaging_conversation_started') ||
    norm.includes('bat dau cuoc tro chuyen qua tin nhan') ||
    norm.includes('bat dau tro chuyen qua tin nhan') ||
    norm.includes('cuoc tro chuyen qua tin nhan') ||
    norm.includes('messaging conversations started') ||
    norm.includes('messaging conversation started')
  ) {
    return {
      key: 'messaging_conversation_started',
      label: 'Lượt bắt đầu cuộc trò chuyện qua tin nhắn',
      isMessaging: true,
    };
  }

  // Kết nối tin nhắn mới / người liên hệ mới
  if (
    norm.includes('messaging_first_reply') ||
    norm.includes('phan hoi tin nhan dau tien') ||
    norm.includes('new messaging connections') ||
    norm.includes('ket noi tin nhan moi')
  ) {
    return {
      key: 'messaging_connection',
      label: 'Kết nối / Phản hồi tin nhắn mới',
      isMessaging: true,
    };
  }

  // Lượt mua (Purchase)
  if (
    norm.includes('omni_purchase') ||
    norm.includes('offsite_conversion.fb_pixel_purchase') ||
    norm.includes('onsite_conversion.purchase') ||
    norm === 'luot mua' ||
    norm === 'purchases' ||
    norm === 'purchase'
  ) {
    return {
      key: 'purchase',
      label: 'Lượt mua',
      isMessaging: false,
    };
  }

  // Khách hàng tiềm năng (Leads)
  if (
    norm.includes('lead') ||
    norm.includes('khach hang tiem nang')
  ) {
    return {
      key: 'lead',
      label: 'Khách hàng tiềm năng (Lead)',
      isMessaging: false,
    };
  }

  // Lượt click liên kết (Link clicks)
  if (
    norm === 'link_click' ||
    norm.includes('luot click vao lien ket') ||
    norm.includes('luot nhap vao lien ket') ||
    norm === 'link clicks' ||
    norm === 'link click'
  ) {
    return {
      key: 'link_click',
      label: 'Lượt nhấp liên kết',
      isMessaging: false,
    };
  }

  // Tương tác bài viết (Post engagement)
  if (
    norm.includes('post_engagement') ||
    norm.includes('tuong tac voi bai viet') ||
    norm.includes('post engagement')
  ) {
    return {
      key: 'post_engagement',
      label: 'Tương tác bài viết',
      isMessaging: false,
    };
  }

  // Các loại khác giữ nguyên key đã chuẩn hóa để không trộn lẫn
  return {
    key: `custom:${norm}`,
    label: source.trim(),
    isMessaging: false,
  };
}

/**
 * Kiểm tra một dòng trong bảng DOM hoặc CSV/TSV có phải dòng tổng cộng (Total / Summary) hay không.
 * Hỗ trợ trích xuất tổng số dòng thực tế từ nhãn tổng của Meta (ví dụ: "Kết quả từ 15 nhóm quảng cáo" -> 15).
 *
 * @param {{
 *   rowSurface?: string | null,
 *   isFooterPagelet?: boolean,
 *   name?: string | null,
 *   delivery?: string | null,
 *   rawCells?: string[]
 * }} rowCandidate
 * @returns {{ isSummary: boolean, expectedTotalCount: number | null }}
 */
function detectSummaryRow(rowCandidate) {
  if (!rowCandidate) return { isSummary: false, expectedTotalCount: null };

  const nameRaw = (rowCandidate.name || '').trim();
  const normName = normalizeHeaderText(nameRaw);

  // Tìm mẫu "Kết quả từ 15 nhóm quảng cáo" / "Results from 15 ad sets" / "Tổng số kết quả"
  let expectedTotalCount = null;
  const countMatchVi = normName.match(/^ket qua tu\s+(\d[\d.,]*)\s+(?:nhom quang cao|chien dich|quang cao|muc|dong)\b/);
  const countMatchEn = normName.match(/^results from\s+(\d[\d.,]*)\s+(?:ad sets|adsets|campaigns|ads|items|rows)\b/);

  if (countMatchVi) {
    expectedTotalCount = Number(countMatchVi[1].replace(/[.,]/g, '')) || null;
  } else if (countMatchEn) {
    expectedTotalCount = Number(countMatchEn[1].replace(/[.,]/g, '')) || null;
  }

  if (rowCandidate.isFooterPagelet) {
    return { isSummary: true, expectedTotalCount };
  }

  if (rowCandidate.rowSurface && /\/table_row:-1(?:\b|\/|$)/.test(rowCandidate.rowSurface)) {
    return { isSummary: true, expectedTotalCount };
  }

  if (countMatchVi || countMatchEn) {
    return { isSummary: true, expectedTotalCount };
  }

  // Các nhãn dòng tổng phổ biến trong CSV xuất ra hoặc HTML table
  const summaryNamePatterns = [
    /^tong(?:\s+cong|\s+so|\s+so ket qua|\s+ket qua)?$/,
    /^total(?:\s+results|\s+all)?$/,
    /^grand total$/,
    /^summary$/,
    /^all\s+(?:ad sets|campaigns|ads)$/,
    /^tat ca\s+(?:nhom quang cao|chien dich|quang cao)$/,
  ];

  if (normName && summaryNamePatterns.some((rx) => rx.test(normName))) {
    return { isSummary: true, expectedTotalCount: null };
  }

  // Trong CSV xuất từ Ads Manager: đôi khi dòng Tổng có cột Tên nhóm quảng cáo ĐỂ TRỐNG,
  // phân phối trống, nhưng có Chi tiêu / Kết quả / Lượt hiển thị.
  if (!normName && rowCandidate.rawCells && rowCandidate.rawCells.length > 0) {
    const firstNonEmpty = rowCandidate.rawCells
      .map((c) => normalizeHeaderText(c || ''))
      .find((c) => c.length > 0);
    if (firstNonEmpty && summaryNamePatterns.some((rx) => rx.test(firstNonEmpty))) {
      return { isSummary: true, expectedTotalCount: null };
    }
    // Dòng không có tên nhóm quảng cáo, không có trạng thái phân phối nhưng có số liệu tổng ở giữa
    const deliveryNorm = normalizeHeaderText(rowCandidate.delivery || '');
    if (!deliveryNorm) {
      return { isSummary: true, expectedTotalCount: null };
    }
  }

  return { isSummary: false, expectedTotalCount: null };
}

  // --- [src/csv.mjs] ---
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


/**
 * Tự động phát hiện ký tự phân cách cột từ dòng tiêu đề đầu tiên không rỗng.
 * @param {string} text
 * @returns {string}
 */
function detectDelimiter(text) {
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
function parseDelimitedMatrix(rawText, forcedDelimiter) {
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
function parseAdsReportText(rawText, options = {}) {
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

  // --- [src/metrics.mjs] ---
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
function resolveRowLinkClicks(row) {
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
function computeRowMetrics(row) {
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
function aggregateAdsMetrics(rawRows, options = {}) {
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
function buildDailyHistoryAnalysis(rawRecords, options = {}) {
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
function calcDeltaPercent(current, previous) {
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

  // --- [src/recommendations.mjs] ---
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

/**
 * Cấu hình ngưỡng mặc định.
 * Lưu ý: `targetCostPerResult` mặc định là `null` (chưa đặt) — người dùng tự nhập theo bài toán kinh doanh của họ.
 */
const DEFAULT_THRESHOLD_CONFIG = Object.freeze({
  targetCostPerResult: null, // VND hoặc đơn vị tiền tệ tài khoản, bắt buộc người dùng tự đặt
  minResults: 20,            // Số kết quả tối thiểu để đánh giá đáng tin cậy
  minDays: 3,                // Số ngày dữ liệu tối thiểu để kết luận giữ / cân nhắc tắt
  exceedPercentToReview: 25, // Vượt mục tiêu từ X% trở lên (ví dụ +25%) -> ứng viên cần xem xét tắt
});

/**
 * Chuẩn hóa cấu hình ngưỡng do người dùng nhập.
 * @param {Partial<typeof DEFAULT_THRESHOLD_CONFIG>} [raw]
 */
function normalizeThresholdConfig(raw = {}) {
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
function buildPlainMetricStory({ row, benchmark, currency = 'VND' }) {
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
function evaluateAdSetRecommendation({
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

  // --- [src/preferences.mjs] ---
/**
 * Module quản lý trạng thái giao diện người dùng (cỡ chữ, vị trí kéo thả bảng, tab đang mở,
 * thu gọn/mở rộng, cấu hình ngưỡng) và từ điển giải thích thuật ngữ thân thiện cho người mới (newbie).
 *
 * Bảo mật & quyền riêng tư:
 * - Lưu các tùy chỉnh giao diện (fontSize, vị trí x/y, trạng thái thu gọn, tab, cấu hình ngưỡng) vào `localStorage`
 *   để khi người dùng F5 (tải lại trang) bảng giữ nguyên đúng vị trí, cỡ chữ và cài đặt.
 * - KHÔNG lưu dữ liệu báo cáo CSV/TSV vào `localStorage` theo mặc định (tuân thủ nghiêm ngặt chính sách quyền riêng tư);
 *   bảng dữ liệu trực tiếp trên Ads Manager tự động quét lại ngay khi F5.
 * - Có hàm xóa sạch toàn bộ dữ liệu cục bộ bất kỳ lúc nào.
 */
const STORAGE_UI_PREFS_KEY = 'meta_ads_msg_analyzer_ui_prefs_v1';
const STORAGE_CONFIG_KEY = 'meta_ads_msg_analyzer_thresholds_v1';
const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 20;
const DEFAULT_FONT_SIZE = 14; // Chữ mặc định to, rõ ràng cho người mới (14px thay vì 12.5px)
const DEFAULT_UI_PREFS = Object.freeze({
  fontSize: DEFAULT_FONT_SIZE,
  collapsed: false,
  activeTab: 'overview', // 'overview' | 'history' | 'settings' | 'glossary'
  beginnerMode: true,    // Bật giải thích dễ hiểu cho người mới theo mặc định
  position: null,        // { left: number, top: number } hoặc null (mặc định góc dưới phải)
  width: 920,
});

const VALID_TABS = new Set(['overview', 'history', 'settings', 'glossary']);

/**
 * Chuẩn hóa tùy chỉnh giao diện để tránh giá trị lỗi hoặc tràn ra ngoài màn hình.
 * @param {Partial<typeof DEFAULT_UI_PREFS>} [raw]
 * @param {{ viewportWidth?: number, viewportHeight?: number }} [viewport]
 */
function normalizeUiPrefs(raw = {}, viewport = {}) {
  let fontSize = Number(raw.fontSize);
  if (!Number.isFinite(fontSize)) {
    fontSize = DEFAULT_FONT_SIZE;
  }
  fontSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(fontSize)));

  const collapsed = Boolean(raw.collapsed);
  const activeTab = VALID_TABS.has(raw.activeTab) ? raw.activeTab : 'overview';
  const beginnerMode = raw.beginnerMode !== undefined ? Boolean(raw.beginnerMode) : true;

  let width = Number(raw.width);
  if (!Number.isFinite(width) || width < 480) {
    width = DEFAULT_UI_PREFS.width;
  } else {
    width = Math.min(1280, Math.round(width));
  }

  let position = null;
  if (
    raw.position &&
    typeof raw.position === 'object' &&
    Number.isFinite(Number(raw.position.left)) &&
    Number.isFinite(Number(raw.position.top))
  ) {
    position = clampPanelPosition(
      Number(raw.position.left),
      Number(raw.position.top),
      viewport.viewportWidth,
      viewport.viewportHeight
    );
  }

  return {
    fontSize,
    collapsed,
    activeTab,
    beginnerMode,
    position,
    width,
  };
}

/**
 * Giữ tọa độ bảng luôn nằm trong vùng nhìn thấy của cửa sổ trình duyệt để không bị kéo khuất mất thanh tiêu đề.
 * @param {number} left
 * @param {number} top
 * @param {number} [viewportWidth]
 * @param {number} [viewportHeight]
 * @param {number} [minVisibleHeaderWidth=180]
 * @returns {{ left: number, top: number }}
 */
function clampPanelPosition(
  left,
  top,
  viewportWidth = 1440,
  viewportHeight = 900,
  minVisibleHeaderWidth = 180
) {
  const vw = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1440;
  const vh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 900;

  const maxLeft = Math.max(8, vw - minVisibleHeaderWidth);
  const maxTop = Math.max(8, vh - 56);

  return {
    left: Math.round(Math.min(maxLeft, Math.max(8, left))),
    top: Math.round(Math.min(maxTop, Math.max(8, top))),
  };
}

/**
 * Đọc tùy chỉnh giao diện đã lưu từ `storage` (mặc định `window.localStorage`).
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @param {{ viewportWidth?: number, viewportHeight?: number }} [viewport]
 */
function loadUiPrefsFromStorage(storage, viewport = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    return normalizeUiPrefs({}, viewport);
  }
  try {
    const raw = storage.getItem(STORAGE_UI_PREFS_KEY);
    if (!raw) return normalizeUiPrefs({}, viewport);
    return normalizeUiPrefs(JSON.parse(raw), viewport);
  } catch {
    return normalizeUiPrefs({}, viewport);
  }
}

/**
 * Lưu tùy chỉnh giao diện vào `storage` để giữ nguyên khi F5.
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {ReturnType<typeof normalizeUiPrefs>} prefs
 * @returns {boolean}
 */
function saveUiPrefsToStorage(storage, prefs) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const clean = normalizeUiPrefs(prefs);
    storage.setItem(STORAGE_UI_PREFS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/**
 * Đọc ngưỡng mục tiêu đã lưu từ `storage`.
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 */
function loadThresholdsFromStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { config: { ...DEFAULT_THRESHOLD_CONFIG }, hasSaved: false };
  }
  try {
    const raw = storage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return { config: { ...DEFAULT_THRESHOLD_CONFIG }, hasSaved: false };
    return {
      config: normalizeThresholdConfig(JSON.parse(raw)),
      hasSaved: true,
    };
  } catch {
    return { config: { ...DEFAULT_THRESHOLD_CONFIG }, hasSaved: false };
  }
}

/**
 * Lưu ngưỡng mục tiêu vào `storage` (giữ lại khi F5).
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {ReturnType<typeof normalizeThresholdConfig>} config
 * @returns {boolean}
 */
function saveThresholdsToStorage(storage, config) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(normalizeThresholdConfig(config)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Xóa toàn bộ cài đặt đã lưu trong `storage`.
 * @param {Pick<Storage, 'removeItem'> | null | undefined} storage
 */
function clearAllSavedStorage(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return false;
  try {
    storage.removeItem(STORAGE_CONFIG_KEY);
    storage.removeItem(STORAGE_UI_PREFS_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Danh sách thuật ngữ giải thích dễ hiểu bằng ngôn ngữ đời thường dành cho người mới chạy Ads (Newbie).
 */
const BEGINNER_GLOSSARY = Object.freeze([
  {
    term: 'Ngưỡng (Threshold) là gì?',
    shortMeaning: 'Vạch giới hạn an toàn do bạn tự đặt ra để chấm điểm quảng cáo đắt hay rẻ.',
    detail:
      'Giống như đi chợ bạn đặt quy tắc: "Rau dưới 15.000đ/bó thì mua tiếp, trên 20.000đ/bó thì nghỉ mua". Trong chạy tin nhắn, "Ngưỡng" gồm: (1) Giá tối đa bạn chấp nhận trả cho 1 tin nhắn, (2) Số tin nhắn tối thiểu và số ngày tối thiểu phải chờ để tránh tắt nhầm quảng cáo mới chạy chưa kịp ổn định.',
  },
  {
    term: 'Kết quả (Lượt bắt đầu trò chuyện)',
    shortMeaning: 'Số lần khách bấm vào quảng cáo và thực sự nhắn tin cho trang của bạn.',
    detail:
      'Nếu bạn chạy chiến dịch Tin nhắn (Messenger / Instagram), mỗi "Kết quả" là 1 cuộc hội thoại được bắt đầu. Lưu ý: có tin nhắn chưa chắc khách đã mua hàng — bạn vẫn cần xem tỷ lệ chốt đơn thực tế.',
  },
  {
    term: 'Giá / Tin nhắn (Chi phí trên mỗi kết quả - CPA / CPR)',
    shortMeaning: 'Trung bình bạn tốn bao nhiêu tiền quảng cáo để có được 1 khách nhắn tin.',
    detail:
      'Công thức chuẩn: Tổng tiền đã tiêu ÷ Tổng số tin nhắn thu về. Số này CÀNG THẤP thì chi phí kéo khách vào hộp thư càng rẻ.',
  },
  {
    term: 'CPM (Chi phí trên mỗi 1.000 lượt hiển thị)',
    shortMeaning: 'Giá thuê mặt bằng của Facebook để quảng cáo hiện ra 1.000 lần trên màn hình người dùng.',
    detail:
      'Công thức: (Tiền đã tiêu ÷ Lượt hiển thị) × 1.000. Khi CPM tăng vọt nghĩa là tệp khách hàng đang cạnh tranh gay gắt hoặc nội dung quảng cáo kém tương tác nên bị phân phối đắt hơn.',
  },
  {
    term: 'Lượt hiển thị (Impressions) vs Người tiếp cận (Reach)',
    shortMeaning: 'Hiển thị = số lần xuất hiện; Người tiếp cận = số người thực sự nhìn thấy.',
    detail:
      'Ví dụ 1 người nhìn thấy quảng cáo của bạn 2 lần sáng và tối -> Người tiếp cận = 1, Lượt hiển thị = 2. Không được lấy "Người tiếp cận" của các nhóm cộng lại với nhau vì 1 người có thể thấy cả 2 nhóm quảng cáo.',
  },
  {
    term: 'Tần suất (Frequency)',
    shortMeaning: 'Trung bình 1 người đã nhìn thấy nhóm quảng cáo đó bao nhiêu lần.',
    detail:
      'Công thức ở từng nhóm: Lượt hiển thị ÷ Người tiếp cận. Nếu tần suất mới chạy đã lên quá cao (ví dụ > 2,5 - 3 lần) mà ít người nhắn, có thể tệp quá hẹp và khách bắt đầu nhàm chán quảng cáo.',
  },
  {
    term: 'CTR liên kết (Tỷ lệ nhấp vào liên kết)',
    shortMeaning: 'Cứ 100 lần quảng cáo hiện ra thì có bao nhiêu lần khách bấm vào nút Nhắn tin / Liên kết.',
    detail:
      'Đo độ hấp dẫn của video/hình ảnh và câu tiêu đề. CTR liên kết càng cao chứng tỏ nội dung càng thu hút sự chú ý của người xem.',
  },
  {
    term: 'CPC liên kết (Chi phí mỗi lượt nhấp liên kết)',
    shortMeaning: 'Số tiền trung bình bạn trả cho mỗi lần khách bấm vào nút hành động trên quảng cáo.',
    detail:
      'Bấm vào nút (Click) mới chỉ mở ra cửa sổ chat, khách phải gõ/chọn gửi tin thì mới thành "Lượt bắt đầu trò chuyện". Vì vậy Giá/Tin nhắn thường cao hơn CPC liên kết.',
  },
  {
    term: 'Tỷ lệ Chat / Nhấp* (Chẩn đoán phễu)',
    shortMeaning: 'Trong số những người đã bấm vào quảng cáo, bao nhiêu % thực sự gửi tin nhắn.',
    detail:
      'Nếu CTR cao (nhiều người bấm) nhưng tỷ lệ Chat/Nhấp thấp, hãy kiểm tra lại lời chào tự động (Ice Breakers / kịch bản chào mừng trong Messenger) xem có dễ bấm hay bị rối không. Đây là con số ước tính gần đúng do thời điểm ghi nhận click và tin nhắn của Meta có thể lệch nhau.',
  },
  {
    term: 'Cài đặt ghi nhận (Attribution setting - VD: 7 ngày click / 1 ngày xem)',
    shortMeaning: 'Khoảng thời gian Meta tính công cho quảng cáo kể từ lúc khách bấm hoặc xem.',
    detail:
      'Ví dụ "7 ngày click hoặc 1 ngày xem": khách bấm quảng cáo hôm Thứ Hai nhưng đến Thứ Năm mới quay lại nhắn tin thì Meta vẫn tính tin nhắn đó cho quảng cáo.',
  },
]);

  // --- [src/dom-extractor.mjs] ---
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
const PANEL_ROOT_ID = 'meta-ads-msg-analyzer-root';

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
function extractPageContext(doc) {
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
function scanAdsManagerDOM(doc) {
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

  // --- [src/ui.mjs] ---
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






/**
 * Thoát ký tự HTML chống XSS.
 * @param {unknown} str
 * @returns {string}
 */
function escapeHtml(str) {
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
function mountAdsAnalyzerDashboard() {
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

  // --- [src/index.mjs] ---
/**
 * Entry point của Tampermonkey Userscript.
 * Chỉ kích hoạt trên các trang quản lý quảng cáo của Meta (Ads Manager),
 * không chạy trong các iframe quảng cáo nhỏ không liên quan.
 */

function isAdsManagerEnvironment() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  // Tránh gắn lặp vào các iframe con nhỏ
  if (window.top !== window.self) return false;

  const { hostname, pathname } = window.location;
  const isMetaHost =
    hostname === 'adsmanager.facebook.com' ||
    hostname === 'business.facebook.com';
  if (!isMetaHost) return false;

  if (hostname === 'adsmanager.facebook.com') return true;
  return pathname.startsWith('/adsmanager');
}

function boot() {
  if (!isAdsManagerEnvironment()) return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      mountAdsAnalyzerDashboard();
    });
  } else {
    mountAdsAnalyzerDashboard();
  }
}

boot();

})();
