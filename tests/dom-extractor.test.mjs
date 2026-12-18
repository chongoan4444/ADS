import test from 'node:test';
import assert from 'node:assert/strict';

import { scanAdsManagerDOM } from '../src/dom-extractor.mjs';
import { aggregateAdsMetrics } from '../src/metrics.mjs';

/**
 * Tạo DOM tối giản (lightweight mock DOM) không cần cài thêm dependency lớn (như jsdom)
 * để kiểm thử toàn diện `scanAdsManagerDOM` trên:
 * 1. HTML `<table>` với cột xáo trộn + dòng tổng `<tfoot>`
 * 2. ARIA `role="grid"` với `aria-rowcount` lớn hơn số dòng đang hiển thị (virtual scrolling)
 * 3. Ngữ cảnh tài khoản / ngày không xác định (không tự suy đoán)
 */
class MiniElement {
  constructor(tagName, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attributes = { ...attrs };
    this.childNodes = [];
    this.parentElement = null;
    for (const ch of children) {
      this.appendChild(ch);
    }
  }

  appendChild(child) {
    if (typeof child === 'string') {
      const textNode = { nodeType: 3, nodeValue: child, parentElement: this };
      this.childNodes.push(textNode);
    } else if (child) {
      child.parentElement = this;
      this.childNodes.push(child);
    }
    return child;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }

  get id() {
    return this.attributes.id || '';
  }

  cloneNode(deep = false) {
    const copy = new MiniElement(this.tagName, this.attributes);
    if (deep) {
      for (const ch of this.childNodes) {
        if (ch.nodeType === 3) {
          copy.appendChild(ch.nodeValue);
        } else if (ch.nodeType === 1) {
          copy.appendChild(ch.cloneNode(true));
        }
      }
    }
    return copy;
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx !== -1) this.parentElement.childNodes.splice(idx, 1);
    this.parentElement = null;
  }

  matches(selector) {
    // Hỗ trợ nhóm selector phân tách bằng dấu phẩy
    const parts = splitTopLevelCommas(selector);
    if (parts.length > 1) {
      return parts.some((p) => this.matches(p));
    }
    const sel = selector.trim();
    if (!sel) return false;

    // Descendant combinator đơn giản `A B`
    const tokens = splitDescendantTokens(sel);
    if (tokens.length > 1) {
      const last = tokens[tokens.length - 1];
      if (!this.matchesSingle(last)) return false;
      let curr = this.parentElement;
      let idx = tokens.length - 2;
      while (curr && idx >= 0) {
        if (curr.matchesSingle(tokens[idx])) {
          idx--;
        }
        curr = curr.parentElement;
      }
      return idx < 0;
    }

    return this.matchesSingle(sel);
  }

  matchesSingle(token) {
    let rem = token.trim();
    if (rem.startsWith('#')) {
      return this.id === rem.slice(1);
    }
    if (rem.startsWith('.')) {
      const cls = rem.slice(1);
      const classes = (this.attributes.class || '').split(/\s+/);
      return classes.includes(cls);
    }

    // Kiểm tra tag name ở đầu nếu có
    const tagMatch = rem.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false;
      rem = rem.slice(tagMatch[0].length);
    }

    // Kiểm tra chuỗi `[attr...]`
    const attrRegex = /\[([a-zA-Z0-9_-]+)(?:([*^$]?=)"([^"]*)")?\]/g;
    let m;
    while ((m = attrRegex.exec(rem)) !== null) {
      const [, attrName, op, expected] = m;
      const actual = this.getAttribute(attrName);
      if (actual === null) return false;
      if (!op) continue;
      if (op === '=' && actual !== expected) return false;
      if (op === '*=' && !actual.includes(expected)) return false;
      if (op === '^=' && !actual.startsWith(expected)) return false;
      if (op === '$=' && !actual.endsWith(expected)) return false;
    }
    return true;
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (curr.nodeType === 1 && curr.matches(selector)) return curr;
      curr = curr.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (node) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (ch.matches(selector)) results.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return results;
  }

  querySelector(selector) {
    const all = this.querySelectorAll(selector);
    return all[0] || null;
  }
}

function splitTopLevelCommas(str) {
  const res = [];
  let depth = 0;
  let inQ = false;
  let cur = '';
  for (const ch of str) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === '[') depth++;
    else if (!inQ && ch === ']') depth--;
    if (ch === ',' && !inQ && depth === 0) {
      res.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) res.push(cur.trim());
  return res;
}

function splitDescendantTokens(str) {
  const res = [];
  let depth = 0;
  let inQ = false;
  let cur = '';
  for (const ch of str) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === '[') depth++;
    else if (!inQ && ch === ']') depth--;
    if (/\s/.test(ch) && !inQ && depth === 0) {
      if (cur.trim()) {
        res.push(cur.trim());
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) res.push(cur.trim());
  return res;
}

const h = (tag, attrs, ...children) => new MiniElement(tag, attrs, children);

test('DOM Extractor: đọc bảng HTML table, loại bỏ dòng tổng, không gộp tên trùng và ghi "không xác định" khi thiếu ngữ cảnh', () => {
  const doc = h(
    'div',
    {},
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', {}, 'Số tiền đã chi tiêu'),
          h('th', {}, 'Tên nhóm quảng cáo'),
          h('th', {}, 'Kết quả'),
          h('th', {}, 'Lượt hiển thị'),
          h('th', {}, 'Người tiếp cận')
        )
      ),
      h(
        'tbody',
        {},
        h(
          'tr',
          {},
          h('td', {}, '120.000 ₫'),
          h('td', {}, 'Nhóm Trùng Tên'),
          h('td', {}, h('div', {}, '30'), h('div', {}, 'Lượt bắt đầu cuộc trò chuyện qua tin nhắn')),
          h('td', {}, '1.046'),
          h('td', {}, '980')
        ),
        h(
          'tr',
          {},
          h('td', {}, '180.000 ₫'),
          h('td', {}, 'Nhóm Trùng Tên'),
          h('td', {}, h('div', {}, '30'), h('div', {}, 'Lượt bắt đầu cuộc trò chuyện qua tin nhắn')),
          h('td', {}, '1.500'),
          h('td', {}, '1.400')
        )
      ),
      h(
        'tfoot',
        {},
        h(
          'tr',
          {},
          h('td', {}, '300.000 ₫'),
          h('td', {}, 'Kết quả từ 2 nhóm quảng cáo'),
          h('td', {}, '60'),
          h('td', {}, '2.546'),
          h('td', {}, '2.200')
        )
      )
    )
  );

  const scan = scanAdsManagerDOM(doc);
  assert.equal(scan.foundTable, true);
  assert.equal(scan.tableType, 'html-table');

  // Không đọc được tài khoản / khoảng thời gian trên DOM tối giản -> bắt buộc trả về "không xác định"
  assert.equal(scan.context.accountName, 'không xác định');
  assert.equal(scan.context.dateRangeLabel, 'không xác định');

  // Đã loại bỏ dòng tổng và giữ đủ 2 dòng trùng tên
  assert.equal(scan.skippedSummaryRows, 1);
  assert.equal(scan.readRowCount, 2);
  assert.equal(scan.expectedTotalCount, 2);
  assert.equal(scan.isPartialRows, false);

  const agg = aggregateAdsMetrics(scan.records);
  assert.equal(agg.totalSpend, 300000);
  assert.equal(agg.primaryResult.totalResults, 60);
  assert.equal(agg.primaryResult.weightedCostPerResult, 5000);
  assert.equal(scan.records[0].impressions, 1046);
});

test('DOM Extractor: nhận diện ARIA Grid và cảnh báo rõ khi virtual scrolling mới tải một phần dòng', () => {
  const doc = h(
    'div',
    {},
    h(
      'div',
      { 'data-surface': '/am/business_scope:ad_account:330066158764447' },
      h('div', { role: 'combobox' }, 'Tài khoản Demo (330066158764447)')
    ),
    h(
      'div',
      { 'data-surface': '/am/table/stats_range' },
      h('span', {}, 'Hôm nay: 8 Tháng 12, 2026')
    ),
    h(
      'div',
      { role: 'grid', 'aria-rowcount': '27' }, // 1 header + 25 dòng dữ liệu + 1 dòng tổng -> hiện chỉ render 2 dòng dữ liệu
      h(
        'div',
        { role: 'row' },
        h('div', { role: 'columnheader' }, 'Ad set name'),
        h('div', { role: 'columnheader' }, 'Results'),
        h('div', { role: 'columnheader' }, 'Amount spent')
      ),
      h(
        'div',
        { role: 'row' },
        h('div', { role: 'gridcell' }, 'Set 1'),
        h('div', { role: 'gridcell' }, h('span', {}, '10'), h('span', {}, 'Messaging conversations started')),
        h('div', { role: 'gridcell' }, '50.000 ₫')
      ),
      h(
        'div',
        { role: 'row' },
        h('div', { role: 'gridcell' }, 'Set 2'),
        h('div', { role: 'gridcell' }, h('span', {}, '15'), h('span', {}, 'Messaging conversations started')),
        h('div', { role: 'gridcell' }, '75.000 ₫')
      ),
      h(
        'div',
        { role: 'row' },
        h('div', { role: 'gridcell' }, 'Results from 25 ad sets'),
        h('div', { role: 'gridcell' }, '320'),
        h('div', { role: 'gridcell' }, '1.600.000 ₫')
      )
    )
  );

  const scan = scanAdsManagerDOM(doc);
  assert.equal(scan.foundTable, true);
  assert.equal(scan.tableType, 'aria-grid');
  assert.equal(scan.context.accountName, 'Tài khoản Demo (330066158764447)');
  assert.equal(scan.context.dateRangeLabel, 'Hôm nay: 8 Tháng 12, 2026');
  assert.equal(scan.context.isToday, true);

  assert.equal(scan.readRowCount, 2);
  assert.equal(scan.expectedTotalCount, 25);
  assert.equal(scan.isPartialRows, true);
  assert.ok(scan.warnings.some((w) => w.includes('2/25 dòng')));
});
