/**
 * Entry point của Tampermonkey Userscript.
 * Chỉ kích hoạt trên các trang quản lý quảng cáo của Meta (Ads Manager),
 * không chạy trong các iframe quảng cáo nhỏ không liên quan.
 */

import { mountAdsAnalyzerDashboard } from './ui.mjs';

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
