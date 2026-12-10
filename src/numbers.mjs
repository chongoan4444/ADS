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
export function detectCurrency(raw) {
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
export function parseLocaleNumber(input, options = {}) {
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
export function parseDateISO(raw) {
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
export function diffDaysInclusive(startIso, endIso) {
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
export function addDaysISO(isoDate, deltaDays) {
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
export function isTodayDateLabel(dateRangeLabel) {
  if (!dateRangeLabel || typeof dateRangeLabel !== 'string') return false;
  return /\b(?:hôm nay|today)\b/i.test(dateRangeLabel.trim());
}

/**
 * Định dạng tiền tệ hiển thị gọn rõ trên bảng điều khiển.
 * @param {number | null | undefined} value
 * @param {string} [currency='VND']
 * @returns {string}
 */
export function formatCurrency(value, currency = 'VND') {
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
export function formatNumber(value, maxDecimals = 0) {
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
export function formatPercent(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('vi-VN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}
