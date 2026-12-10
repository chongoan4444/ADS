/**
 * Script đóng gói các module trong `src/` thành một file Tampermonkey Userscript duy nhất:
 * `userscript/meta-ads-messaging-analyzer.user.js`
 *
 * Không dùng bất kỳ dependency bên ngoài nào, đảm bảo mã nguồn dễ kiểm toán (auditable),
 * quyền tối thiểu (`@grant none`), chỉ chạy trên domain chính thức của Meta Ads Manager.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const MODULE_ORDER = [
  'src/numbers.mjs',
  'src/columns.mjs',
  'src/csv.mjs',
  'src/metrics.mjs',
  'src/recommendations.mjs',
  'src/preferences.mjs',
  'src/dom-extractor.mjs',
  'src/ui.mjs',
  'src/index.mjs',
];

const USERSCRIPT_HEADER = `// ==UserScript==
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
`;

function stripEsmSyntax(sourceCode, relPath) {
  let code = sourceCode;

  // Xóa các câu lệnh import nhiều dòng hoặc một dòng
  code = code.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');

  // Chuyển `export const / export let / export function / export async function / export class` thành khai báo cục bộ
  code = code.replace(/^\s*export\s+(const|let|var|function|async\s+function|class)\s+/gm, '$1 ');

  // Xóa `export { ... };` nếu có
  code = code.replace(/^\s*export\s*\{[\s\S]*?\};?\s*$/gm, '');

  return `  // --- [${relPath}] ---\n` + code.trim() + '\n';
}

function buildUserscript() {
  const chunks = [];
  for (const relPath of MODULE_ORDER) {
    const absPath = path.join(rootDir, relPath);
    const content = fs.readFileSync(absPath, 'utf8');
    chunks.push(stripEsmSyntax(content, relPath));
  }

  const output = `${USERSCRIPT_HEADER}
(function () {
  'use strict';

${chunks.join('\n')}
})();
`;

  const outDir = path.join(rootDir, 'userscript');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'meta-ads-messaging-analyzer.user.js');
  fs.writeFileSync(outFile, output, 'utf8');
  console.log(`Built userscript: ${path.relative(rootDir, outFile)} (${output.length} bytes)`);
}

buildUserscript();
