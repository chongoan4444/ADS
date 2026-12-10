import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  DEFAULT_FONT_SIZE,
  STORAGE_UI_PREFS_KEY,
  STORAGE_CONFIG_KEY,
  BEGINNER_GLOSSARY,
  clampPanelPosition,
  normalizeUiPrefs,
  loadUiPrefsFromStorage,
  saveUiPrefsToStorage,
  loadThresholdsFromStorage,
  saveThresholdsToStorage,
  clearAllSavedStorage,
} from '../src/preferences.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('Tùy chỉnh cỡ chữ (fontSize) và kéo thả vị trí (position): giới hạn an toàn trong màn hình', () => {
  const def = normalizeUiPrefs({});
  assert.equal(def.fontSize, DEFAULT_FONT_SIZE);
  assert.equal(def.fontSize, 14);
  assert.equal(def.beginnerMode, true);
  assert.equal(def.position, null);

  // Không cho chữ nhỏ hơn MIN_FONT_SIZE hoặc vượt quá MAX_FONT_SIZE
  assert.equal(normalizeUiPrefs({ fontSize: 6 }).fontSize, MIN_FONT_SIZE);
  assert.equal(normalizeUiPrefs({ fontSize: 48 }).fontSize, MAX_FONT_SIZE);
  assert.equal(normalizeUiPrefs({ fontSize: 17 }).fontSize, 17);

  // Kéo thả tràn khỏi mép màn hình -> tự động giữ lại trong khung nhìn
  const clampedNeg = clampPanelPosition(-200, -50, 1280, 720);
  assert.equal(clampedNeg.left, 8);
  assert.equal(clampedNeg.top, 8);

  const clampedFar = clampPanelPosition(5000, 3000, 1280, 720);
  assert.ok(clampedFar.left <= 1280 - 180);
  assert.ok(clampedFar.top <= 720 - 56);
});

test('Lưu khi F5: giữ nguyên cỡ chữ, vị trí kéo thả, tab đang mở, ngưỡng mục tiêu và xóa sạch khi yêu cầu', () => {
  const storage = createMemoryStorage();

  // Lưu trạng thái giao diện trước khi F5
  const okUi = saveUiPrefsToStorage(storage, {
    fontSize: 18,
    collapsed: false,
    activeTab: 'glossary',
    beginnerMode: true,
    position: { left: 120, top: 85 },
  });
  assert.equal(okUi, true);

  // Lưu cấu hình ngưỡng trước khi F5
  const okThresh = saveThresholdsToStorage(storage, {
    targetCostPerResult: 8000,
    minResults: 15,
    minDays: 3,
    exceedPercentToReview: 30,
  });
  assert.equal(okThresh, true);

  // Chỉ lưu đúng 2 key cấu hình UI & ngưỡng, không lưu bất kỳ dữ liệu báo cáo nào
  const keys = Object.keys(storage.dump());
  assert.deepEqual(keys.sort(), [STORAGE_CONFIG_KEY, STORAGE_UI_PREFS_KEY].sort());

  // Mô phỏng sau khi người dùng bấm F5 tải lại trang
  const restoredUi = loadUiPrefsFromStorage(storage, { viewportWidth: 1440, viewportHeight: 900 });
  assert.equal(restoredUi.fontSize, 18);
  assert.equal(restoredUi.activeTab, 'glossary');
  assert.deepEqual(restoredUi.position, { left: 120, top: 85 });

  const restoredThresh = loadThresholdsFromStorage(storage);
  assert.equal(restoredThresh.hasSaved, true);
  assert.equal(restoredThresh.config.targetCostPerResult, 8000);
  assert.equal(restoredThresh.config.minResults, 15);
  assert.equal(restoredThresh.config.exceedPercentToReview, 30);

  // Xóa sạch toàn bộ cài đặt đã lưu
  clearAllSavedStorage(storage);
  assert.deepEqual(storage.dump(), {});
  assert.equal(loadThresholdsFromStorage(storage).hasSaved, false);
});

test('Từ điển thuật ngữ cho người mới (Newbie Glossary) có giải thích đầy đủ Ngưỡng, CPA, CPM, CTR, CPC', () => {
  assert.ok(BEGINNER_GLOSSARY.length >= 8);
  assert.ok(BEGINNER_GLOSSARY.some((item) => item.term.includes('Ngưỡng')));
  assert.ok(BEGINNER_GLOSSARY.some((item) => item.term.includes('CPM')));
  assert.ok(BEGINNER_GLOSSARY.some((item) => item.term.includes('CTR')));
  assert.ok(BEGINNER_GLOSSARY.some((item) => item.term.includes('CPC')));
});
