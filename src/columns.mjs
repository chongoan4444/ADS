/**
 * Module nhận diện tên cột (tiếng Việt & tiếng Anh), chuẩn hóa loại kết quả (Result Indicator),
 * và nhận diện dòng tổng cộng (Total / Summary row).
 *
 * Nguyên tắc:
 * - Không bao giờ dựa vào vị trí cột cố định.
 * - Tách riêng "Kết quả" (`results`) và "Kết quả (ban đầu)" (`resultsInitial`) để không bao giờ cộng gộp 2 cột.
 * - Hỗ trợ cả biến thể có kèm đơn vị tiền tệ `(VND)`, `(USD)` hoặc tên viết tắt trong UI / xuất CSV.
 */

import { detectCurrency } from './numbers.mjs';

/**
 * Bỏ dấu tiếng Việt và chuẩn hóa chuỗi để so khớp linh hoạt nhưng chính xác.
 * @param {string} text
 * @returns {string}
 */
export function normalizeHeaderText(text) {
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
export function mapSurfaceToColumnKey(surface) {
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
export function matchColumnKey(rawHeader) {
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
export function buildColumnMap(columns) {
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
export function normalizeResultType(rawIndicator, fallbackCostSublabel = null) {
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
export function detectSummaryRow(rowCandidate) {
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
