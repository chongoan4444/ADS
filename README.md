# Meta Ads Manager — Công cụ Phân tích Hiệu quả Quảng cáo Tin nhắn (Messenger / Instagram)

Công cụ phân tích nhanh hiệu quả các nhóm quảng cáo tối ưu **Lượt bắt đầu cuộc trò chuyện qua tin nhắn** ngay trên giao diện **Meta Ads Manager**, được xây dựng dưới dạng **Tampermonkey Userscript** gọn nhẹ, không phụ thuộc thư viện ngoài (zero external dependencies) và xử lý **100% phía trình duyệt (client-side)**.

---

## 1. Tính năng chính

1. **Đọc trực tiếp bảng đang mở trong Meta Ads Manager (Read-only DOM)**
   - Hiển thị bảng điều khiển nổi, nhỏ gọn, có thể **Thu gọn / Mở rộng**, cô lập giao diện bằng Shadow DOM để không làm xô lệch CSS của Ads Manager.
   - Hỗ trợ bảng FixedDataTable của Meta (`role="table"` / `data-surface`), bảng ARIA (`role="grid"`) và HTML `<table>`.
   - Nhận diện cột linh hoạt theo tên **tiếng Việt** và **tiếng Anh**, không dựa vào thứ tự vị trí cột cố định.
   - Tự động **loại bỏ dòng tổng cộng** (`Kết quả từ N nhóm quảng cáo`, `Results from N ad sets`, footer row) để tránh cộng trùng.
   - **Không tự gộp các dòng trùng tên** (ví dụ nhiều nhóm nhân bản cùng mang tên `... - Bản sao`).
   - Tự động phát hiện **virtual scrolling** (cuộn dọc thiếu dòng hoặc cuộn ngang khuất cột) và hiển thị rõ số dòng đọc được kèm cảnh báo.
   - Đọc tên tài khoản và khoảng thời gian trên giao diện; nếu không đọc được thì ghi rõ `"không xác định"`, không tự suy đoán.
   - Theo dõi thay đổi bảng bằng `MutationObserver` có debounce (`650ms`) và bỏ qua hoàn toàn các thay đổi bên trong chính bảng điều khiển để tránh vòng lặp render.

2. **Nhập dữ liệu lịch sử CSV / TSV theo ngày ngay trong trình duyệt**
   - Hỗ trợ UTF-8 BOM, dấu phẩy (`,`), chấm phẩy (`;`), tab (`\t`), trường bao ngoặc kép (`"..."`) và định dạng số kiểu Việt Nam (`1.798.591 đ`, `1.046`, `4,37%`).
   - Báo lỗi rõ ràng khi thiếu cột quan trọng (`Tên nhóm quảng cáo`, `Số tiền đã chi tiêu`, `Kết quả`) hoặc file sai định dạng.
   - Phân tích xu hướng theo từng ngày và **so sánh kỳ hiện tại với kỳ liền trước có cùng độ dài & cùng chỉ số kết quả**.
   - Nếu có cả hai cột `Kết quả` và `Kết quả (ban đầu)`, chỉ dùng đúng cột được chọn, tuyệt đối không cộng gộp hai cột.

3. **Công thức chuẩn xác — Không bóp méo thống kê**
   - **Giá bình quân / cuộc trò chuyện** = `Tổng chi tiêu ÷ Tổng kết quả` (có trọng số, không lấy trung bình cộng CPA của từng nhóm).
   - **Tách riêng loại kết quả**: chỉ cộng kết quả khi các dòng cùng loại kết quả; nếu tài khoản có lẫn lộn nhóm Tin nhắn và nhóm Lượt mua/Lead, công cụ tách riêng từng loại và cảnh báo rõ.
   - **Không cộng Reach**: không cộng dồn `Người tiếp cận` giữa các nhóm hay các ngày để làm reach duy nhất; không hiển thị `Tần suất` tổng hợp như con số chính xác khi không có reach duy nhất.
   - **Tỷ lệ Chat / Nhấp liên kết (`Chat/Nhấp*`)**: hiển thị như chỉ số chẩn đoán gần đúng kèm ghi chú về sự khác biệt cửa sổ ghi nhận.

4. **Gợi ý Giữ / Theo dõi / Ứng viên cần xem xét tắt có điều kiện chặt chẽ**
   - Các ngưỡng cấu hình được:
     - **Giá mục tiêu mỗi cuộc trò chuyện** (mặc định để trống — người dùng tự đặt theo bài toán kinh doanh, không áp cứng số mẫu).
     - **Số kết quả tối thiểu** để đánh giá (mặc định: `20`).
     - **Số ngày dữ liệu tối thiểu** (mặc định: `3`).
     - **Mức vượt mục tiêu (%)** để đánh dấu cần xem xét (mặc định: `25%`).
   - Khi chưa đặt mục tiêu hoặc chưa đủ số kết quả / số ngày tối thiểu: luôn hiển thị **“Chưa đủ cơ sở kết luận”**.

---

## 2. Cài đặt bằng Tampermonkey & Quyền tối thiểu

### Các domain được phép chạy (`@match`)
Userscript chỉ kích hoạt trên đúng 2 đường dẫn quản lý quảng cáo chính thức của Meta:
- `https://adsmanager.facebook.com/*`
- `https://business.facebook.com/adsmanager*`

Quyền Tampermonkey sử dụng:
- `@grant none` (quyền tối thiểu — không cấp quyền gọi mạng chéo trang `GM_xmlhttpRequest`, không truy cập bộ nhớ đặc quyền hay tab khác).
- `@noframes` (không chạy trong các `<iframe>` con).

### Các bước cài đặt
1. Cài tiện ích mở rộng **Tampermonkey** trên trình duyệt (Chrome, Edge, Brave hoặc Firefox).
2. Mở file đã đóng gói sẵn trong repo:
   - [`userscript/meta-ads-messaging-analyzer.user.js`](./userscript/meta-ads-messaging-analyzer.user.js)
3. Trong Tampermonkey: bấm **Create a new script...** (Tạo tập lệnh mới), xóa nội dung mẫu, dán toàn bộ nội dung file `userscript/meta-ads-messaging-analyzer.user.js` vào và bấm **File → Save (`Ctrl+S` / `Cmd+S`)**.
4. Mở hoặc tải lại trang **Meta Ads Manager** (`https://adsmanager.facebook.com/`), bảng điều khiển sẽ xuất hiện ở góc dưới bên phải màn hình.

---

## 3. Hướng dẫn sử dụng

### A. Xem danh sách Xếp hạng Camp Đáng Giữ (Giao diện thẻ tối giản, không bảng rối mắt)
- Mở **Meta Ads Manager**, khung **“Xếp hạng Camp Đáng Giữ”** sẽ hiện ngay danh sách xếp hạng từ **`#1` (Rẻ & hiệu quả nhất)** xuống cuối bảng:
  - **Thẻ Xanh lá (`#1, #2...`):** Giá 1 tin nhắn rẻ hơn mặt bằng chung của cả dàn (hoặc đạt mục tiêu bạn đặt) — ưu tiên giữ lại.
  - **Thẻ Trắng/Xanh dương:** Đang ở mức ngang trung bình cả dàn — theo dõi thêm.
  - **Thẻ Đỏ:** Đang đắt hơn hẳn trung bình cả dàn — chỉ rõ lý do ngay bên dưới.
  - **Huy hiệu Tím (`★ Có đơn mua`):** Tự động nổi bật nếu camp đó có ghi nhận cột `Lượt mua` đồng bộ từ **Pancake / Hộp thư**.
- **Tự động "dịch" các con số khó hiểu thành câu tiếng Việt rõ lý do:** Bạn không cần tự tính `CPM`, `CTR`, `CPC` hay `Chat/Click` — dưới mỗi thẻ camp sẽ ghi thẳng lý do như:
  - *"✓ CPM rẻ (92.418 ₫, thấp hơn TB 15%) → phân phối hiển thị rất êm."*
  - *"✓ CTR tốt (6,07%, cao hơn TB) → video/ảnh thu hút nhiều người bấm vào."*
  - *"▲ CPM cao (149.445 ₫, đắt hơn TB +40%) → giá thuê hiển thị đang bị đắt."*
  - *"▲ Rơi rụng ở hộp thư (~38% người bấm chịu nhắn) → nhiều người mở ra rồi thoát."*
- **Chỉnh chữ to / nhỏ (`A-` / `A+`):** Chỉnh trực tiếp từ `12px` đến `20px` trên thanh tiêu đề.
- **Kéo thả tự do & Lưu khi F5:** Giữ thanh tiêu đề kéo đi bất kỳ đâu; mọi cài đặt (vị trí, cỡ chữ, thu gọn, giá mục tiêu) tự động giữ nguyên khi bấm `F5`.

> **Mẹo khi bảng bị khuất cột ngang:** Bảng của Meta dùng kỹ thuật *virtual scrolling* (chỉ gắn vào DOM các dòng/cột nằm trong khung nhìn). Nếu cột `Số tiền đã chi tiêu`, `Lượt hiển thị` hoặc `CTR/CPC` nằm khuất bên phải thanh cuộn ngang, hãy thu gọn bớt cột không cần thiết trong Ads Manager hoặc nhập file CSV/TSV ở Tab 2 để có 100% cột và dòng.

### B. Nhập file CSV / TSV lịch sử theo ngày
1. Trên Meta Ads Manager, chọn khoảng thời gian nhiều ngày (ví dụ **7 ngày qua** hoặc **14 ngày qua**).
2. Bấm menu **Chia nhỏ (Breakdown) → Theo thời gian (By time) → Ngày (Day)**.
3. Bấm **Báo cáo / Xuất (Export) → Xuất dữ liệu bảng dưới dạng `.csv`**.
4. Mở **Tab 2 (Lịch sử CSV/TSV & Xu hướng ngày)** trên bảng điều khiển → chọn file `.csv` / `.tsv` vừa tải về.
5. Xem bảng **So sánh kỳ tương đương** (ví dụ 3 ngày gần nhất so với 3 ngày liền trước, hoặc 7 ngày vs 7 ngày) và bảng **Xu hướng từng ngày**. Có thể bấm **“Xem bảng nhóm từ file này”** để chuyển Tab 1 sang phân tích toàn bộ dữ liệu từ file.

### C. Cấu hình ngưỡng mục tiêu
1. Mở **Tab 3 (Ngưỡng gợi ý)**.
2. Nhập **Giá mục tiêu / cuộc trò chuyện** phù hợp với biên lợi nhuận của bạn (ví dụ `4500`), cùng **Số kết quả tối thiểu**, **Số ngày tối thiểu** và **% vượt mục tiêu**.
3. Bấm **“Áp dụng cho phiên này”** (chỉ giữ trong RAM) hoặc **“Lưu ngưỡng cục bộ (localStorage)”** nếu muốn nhớ cấu hình cho lần mở sau.
4. Có thể xóa sạch cấu hình bất kỳ lúc nào bằng nút **“Xóa ngưỡng đã lưu & Đặt lại”**.

---

## 4. Phát triển, Build & Kiểm thử (Dành cho kỹ sư)

Yêu cầu môi trường: **Node.js >= 18** (sử dụng trình chạy test tích hợp `node:test`, không cần cài thêm package ngoài).

```bash
# Kiểm tra cú pháp & kiểm tra tĩnh chính sách quyền riêng tư (không fetch/XHR/cookie/GraphQL)
npm run lint

# Đóng gói từ mã nguồn module `src/*.mjs` ra `userscript/meta-ads-messaging-analyzer.user.js`
npm run build

# Chạy toàn bộ unit tests & integration tests (xử lý số liệu, CSV/TSV, DOM extractor, quy tắc gợi ý)
npm test

# Chạy trọn bộ kiểm tra (lint + build + test)
npm run check
```

### Cấu trúc thư mục
- `src/numbers.mjs`: Phân tích số kiểu Việt Nam / quốc tế (`1.798.591 đ`, `1.046`, `4,37%`), chuẩn hóa ngày tháng và định dạng tiền tệ.
- `src/columns.mjs`: Nhận diện tên cột song ngữ Việt/Anh, chuẩn hóa loại kết quả (`Result indicator`) và phát hiện dòng tổng cộng.
- `src/csv.mjs`: Bộ đọc CSV/TSV phía client (UTF-8 BOM, `,`/`;`/`\t`, ngoặc kép thoát `""`).
- `src/metrics.mjs`: Tính toán chỉ số cấp nhóm, tổng hợp có trọng số, tách loại kết quả, và so sánh kỳ tương đương theo ngày.
- `src/recommendations.mjs`: Bộ quy tắc gợi ý Giữ / Theo dõi / Ứng viên cần xem xét tắt.
- `src/dom-extractor.mjs`: Trích xuất dữ liệu chỉ đọc từ bảng DOM của Meta Ads Manager (FixedDataTable, ARIA grid, HTML table).
- `src/ui.mjs` & `src/index.mjs`: Giao diện Shadow DOM nhỏ gọn và vòng đời `MutationObserver` có debounce.
- `userscript/meta-ads-messaging-analyzer.user.js`: File Tampermonkey hoàn chỉnh sẵn sàng cài đặt.
- `tests/`: Bộ kiểm thử tự động kèm fixture ẩn danh `tests/fixtures/anonymized-15-adsets.csv`.

---

## 5. Quyền riêng tư & Giới hạn đã biết

### Cam kết quyền riêng tư & an toàn kỹ thuật
- **100% Client-side & Read-only**: Công cụ chỉ đọc văn bản hiển thị trên trang và file CSV/TSV do chính người dùng chọn.
- **Không gọi mạng**: Không gọi Meta Graph API, không gọi GraphQL hay bất kỳ endpoint nội bộ nào của Meta; không gửi dữ liệu ra máy chủ bên ngoài, không telemetry/analytics.
- **Không chạm dữ liệu nhạy cảm**: Không đọc cookie, token, mật khẩu hay nội dung tin nhắn khách hàng.
- **Không lưu báo cáo vào `localStorage`**: Dữ liệu bảng và file CSV/TSV chỉ tồn tại trong bộ nhớ RAM của tab hiện tại và tự mất khi đóng/tải lại trang. Chỉ duy nhất cấu hình ngưỡng số học được lưu cục bộ nếu người dùng chủ động bấm lưu (và có nút xóa ngay).
- **Không tự động hóa thao tác**: Công cụ tuyệt đối không tự bật/tắt quảng cáo, không chỉnh ngân sách, không nhân bản nhóm và không tự click bất kỳ nút nào trên Ads Manager.

### Các giới hạn nghiệp vụ & kỹ thuật cần lưu ý
1. **Virtual Scrolling của Meta Ads Manager**: Khi tài khoản có nhiều nhóm quảng cáo hoặc nhiều cột rộng hơn màn hình, Meta chỉ gắn vào DOM những dòng/cột đang nhìn thấy. Công cụ sẽ báo rõ số dòng đọc được (ví dụ `15/40 dòng`) và khuyến nghị xuất CSV/TSV khi cần phân tích toàn diện.
2. **Dữ liệu 1 ngày / “Hôm nay”**: Dữ liệu trong ngày có độ trễ ghi nhận và biến động theo khung giờ; công cụ sẽ cảnh báo và không bao giờ kết luận xu hướng tăng/giảm theo thời gian từ báo cáo 1 ngày.
3. **Không thay thế dữ liệu CRM / Đơn hàng**: Giá mỗi cuộc trò chuyện rẻ hơn hoặc tỷ lệ `Chat/Nhấp*` cao hơn **không** khẳng định khách hàng chất lượng, tỷ lệ chốt đơn tốt hay chiến dịch có lãi. Hãy luôn kết hợp với dữ liệu khách đủ điều kiện và doanh thu thực tế từ CRM/POS trước khi quyết định tắt hoặc tăng ngân sách.

---

## 6. Công cụ 2: Tổng hợp Thanh toán theo Ngày (trang "Hoạt động thanh toán")

Script riêng: `userscript/meta-ads-billing-daily-sum.user.js` — chạy trên trang
**Hoạt động thanh toán** của Meta Ads Manager (đường dẫn `.../billing_hub/payment_activity?...`).

### Nó làm gì?
- Tự động **cộng tiền các giao dịch cùng ngày** dựa trên cột **"Ngày"** của bảng giao dịch bên phải.
- Hiển thị bảng tóm tắt gọn bên phải màn hình: **Ngày | Số giao dịch | Tổng tiền**, cộng thêm dòng **TỔNG CỘNG**.
- Gắn nhãn phụ: ngày nào dùng **nhiều thẻ** (`2868`, `3570`...), giao dịch **đang xử lý/lỗi** (nếu có).
- **Tự cập nhật** khi bạn đổi bộ lọc ngày, cuộn thêm dòng, hoặc bấm nút `⟳`.
- **Kéo thả thanh tiêu đề** để di chuyển bảng tới bất kỳ đâu trên màn hình (kéo được cả trên điện thoại) — **vị trí được ghi nhớ qua F5**; đúp chuột tiêu đề để trả về vị trí gốc.
- Nút `A− / A+` chỉnh cỡ chữ, nút `—` thu gọn bảng (nhớ trạng thái qua lần mở lại).

### Kết quả kiểm chứng (trên bản chụp trang thật, kỳ `07–13/12/2026`)
| Ngày | Số GD | Tổng tiền |
|---|---|---|
| 13/12/2026 | 1 | 134.030 ₫ |
| 12/12/2026 | 2 | 4.188.436 ₫ |
| 11/12/2026 | 2 | 4.188.436 ₫ |
| 10/12/2026 | 2 | 2.849.860 ₫ |
| 09/12/2026 | 4 | 3.022.568 ₫ |
| 08/12/2026 | 6 | 2.285.424 ₫ |
| **TỔNG** | **17** | **16.668.754 ₫** |

### Cài đặt
Cũng bằng Tampermonkey như Công cụ 1: cài script → mở trang **Hoạt động thanh toán** → bảng tổng hợp tự hiện ở góc phải.

### Lưu ý quan trọng (người mới cần biết)
1. **Đây là tiền Meta trừ vào thẻ** (mỗi lần charge), **KHÔNG phải** chi tiêu quảng cáo theo ngày — đừng so con số này với cột "Số tiền đã chi tiêu" trong báo cáo quảng cáo.
2. Tổng chỉ tính **các dòng đang hiển thị trên trang** — nếu bạn lọc thêm hoặc tải thêm dòng, bảng sẽ tự cộng lại.
3. Giống Công cụ 1: **100% client-side, chỉ đọc**, không gọi mạng, không tự click bất kỳ nút nào của Meta.
