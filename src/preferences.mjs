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

import {
  DEFAULT_THRESHOLD_CONFIG,
  normalizeThresholdConfig,
} from './recommendations.mjs';

export const STORAGE_UI_PREFS_KEY = 'meta_ads_msg_analyzer_ui_prefs_v1';
export const STORAGE_CONFIG_KEY = 'meta_ads_msg_analyzer_thresholds_v1';

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 20;
export const DEFAULT_FONT_SIZE = 14; // Chữ mặc định to, rõ ràng cho người mới (14px thay vì 12.5px)

export const DEFAULT_UI_PREFS = Object.freeze({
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
export function normalizeUiPrefs(raw = {}, viewport = {}) {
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
export function clampPanelPosition(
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
export function loadUiPrefsFromStorage(storage, viewport = {}) {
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
export function saveUiPrefsToStorage(storage, prefs) {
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
export function loadThresholdsFromStorage(storage) {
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
export function saveThresholdsToStorage(storage, config) {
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
export function clearAllSavedStorage(storage) {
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
export const BEGINNER_GLOSSARY = Object.freeze([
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
