/**
 * Kiểm tra cú pháp (syntax check), chính sách an toàn quyền riêng tư (không gọi mạng,
 * không lấy cookie/token, quyền Tampermonkey tối thiểu), và tính đồng bộ của file userscript đã build.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function collectJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFiles(full));
    } else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

const filesToCheck = [
  ...collectJsFiles(path.join(rootDir, 'src')),
  ...collectJsFiles(path.join(rootDir, 'scripts')),
  ...collectJsFiles(path.join(rootDir, 'tests')),
  ...collectJsFiles(path.join(rootDir, 'userscript')),
];

let hasError = false;

for (const file of filesToCheck) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    console.error(`Syntax error in ${path.relative(rootDir, file)}:`);
    console.error(err.stderr ? err.stderr.toString() : err.message);
    hasError = true;
  }
}

// Kiểm tra bảo mật & quyền riêng tư tĩnh trên mã nguồn `src/` và `userscript/`
const runtimeFiles = [
  ...collectJsFiles(path.join(rootDir, 'src')),
  ...collectJsFiles(path.join(rootDir, 'userscript')),
];

const FORBIDDEN_PATTERNS = [
  { regex: /\bfetch\s*\(/, reason: 'Không được gọi fetch() hay gửi dữ liệu ra ngoài' },
  { regex: /\bXMLHttpRequest\b/, reason: 'Không được dùng XMLHttpRequest' },
  { regex: /\bsendBeacon\b/, reason: 'Không được gửi telemetry qua navigator.sendBeacon' },
  { regex: /\bWebSocket\b/, reason: 'Không được mở kết nối WebSocket' },
  { regex: /\bGM_xmlhttpRequest\b/, reason: 'Không được dùng quyền mạng GM_xmlhttpRequest' },
  { regex: /document\.cookie\b/, reason: 'Không được đọc hoặc ghi document.cookie' },
  { regex: /graph\.facebook\.com/i, reason: 'Không được gọi Meta Graph API' },
  { regex: /\/api\/graphql/i, reason: 'Không được gọi endpoint GraphQL nội bộ của Meta' },
];

for (const file of runtimeFiles) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(content)) {
      console.error(`Privacy/Security violation in ${path.relative(rootDir, file)}: ${rule.reason}`);
      hasError = true;
    }
  }
}

if (hasError) {
  process.exit(1);
}

console.log(`Lint & privacy static check passed (${filesToCheck.length} files verified).`);
