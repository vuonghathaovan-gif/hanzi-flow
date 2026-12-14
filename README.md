# Hán Tự Flow — Web App Học Tiếng Trung Cá Nhân

Ứng dụng web học tiếng Trung (mặc định **chữ giản thể**), tối ưu cho **màn hình cảm ứng** (ngón tay hoặc bút stylus), tập trung vào **nhớ cách viết chữ Hán** và **nhớ từ lâu dài bằng lặp lại ngắt quãng (SM-2)**.

- **100% cá nhân & cục bộ:** Không đăng nhập, không máy chủ, không quảng cáo, không bảng xếp hạng.
- **Lưu trữ bền vững:** Dùng `IndexedDB` kết hợp `navigator.storage.persist()`, có nút **Xuất / Nhập bản sao lưu JSON**.
- **Chạy offline (PWA):** Có `manifest.webmanifest` và Service Worker (`public/sw.js`).

---

## 1. Cách chạy ứng dụng

Yêu cầu: **Node.js 18+** (hoặc mới hơn) và **npm**.

```bash
npm install
npm run dev
```

Mở đường dẫn hiển thị trên terminal (thường là `http://localhost:5173`).

Để đóng gói bản production (PWA đầy đủ tài nguyên nét chữ offline):

```bash
npm run build
npm run preview
```

---

## 2. Các quyết định kỹ thuật & kiến trúc

1. **Không dùng framework nặng:** Dùng **Vite + JavaScript thuần (ES Modules)** chia theo lớp rõ ràng:
   - `src/core/db.js`: Lưu trữ `IndexedDB`, sao lưu/khôi phục JSON, yêu cầu giữ dữ liệu bền vững.
   - `src/core/srs.js`: Thuật toán **SM-2 rút gọn** với 2 lịch ôn tách biệt cho kỹ năng **Đọc/nhớ nghĩa** (`reading`) và **Viết** (`writing`), cùng streak, băng bảo vệ streak (tối đa 2), mục tiêu hằng ngày và 3 nhiệm vụ nhỏ.
   - `src/core/pinyin.js`: Tự sinh pinyin bằng `pinyin-pro` khi thiếu, chuẩn hoá pinyin số thanh (`"ni3" -> "nǐ"`), tách thanh điệu cho bài tập nghe.
   - `src/core/importer.js`: Nhập liệu từ Google Sheet, dán bảng TSV, tệp `.csv/.tsv/.txt/.xlsx/.json`, hoặc link trực tiếp.
   - `src/core/recognizer.js`: Nhận diện nét viết tay **offline** bằng `hanzilookup-js` + bộ dữ liệu `public/data/mmah.json` (Make Me A Hanzi, ~827 KB), kèm tuỳ chọn **dự phòng online** qua Google Input Tools khi có mạng và kết quả offline chưa nằm trong Top N.
   - `src/components/hanziCanvas.js`: Thành phần luyện viết tay dùng Pointer Events (`touch-action: none`, vẽ sắc nét theo `devicePixelRatio`, lưới `田字格`, Hoàn tác nét, Xoá, lọc **Chỉ nhận bút** chống chạm nhầm lòng bàn tay).
   - `src/core/audio.js` & `src/core/reminders.js`: Phát âm Web Speech API (`zh-CN`), âm báo phản hồi nhẹ bằng Web Audio API (offline), rung nhẹ, nhận diện giọng nói `SpeechRecognition` (nếu trình duyệt hỗ trợ), Notification API và xuất lịch `.ics`.
2. **Dữ liệu thứ tự nét chữ Hán (`hanzi-writer` + `hanzi-writer-data`):**
   - Cài qua npm (`hanzi-writer` và `hanzi-writer-data` với >9.500 chữ Hán).
   - Khi chạy `npm run dev`, plugin Vite trong `vite.config.js` phục vụ trực tiếp `/hanzi-data/<chữ>.json` từ `node_modules/hanzi-writer-data` nên khởi động gần như tức thì. Khi `npm run build`, dữ liệu được chép vào `dist/hanzi-data/` và được Service Worker cache lại khi học để dùng offline hoàn toàn.
   - Nếu một chữ hiếm **không có trong `hanzi-writer-data`**, Chế độ 1 (Có chữ mẫu) tự động bỏ qua bước kiểm tra thứ tự nét và chuyển sang nhận diện nét viết để người học không bị kẹt.
3. **Luyện viết 2 chế độ:**
   - **Chế độ 1 — Có chữ mẫu:** Hiển thị nét mẫu xám mờ (10%–40%, mặc định 20%), viết đè lên qua `hanzi-writer` ở chế độ `quiz`, sai nét sẽ rung nhẹ và hiện gợi ý, hoàn thành chữ tự quy đổi số nét sai sang `Lại / Khó / Tốt / Dễ`.
   - **Chế độ 2 — Không chữ mẫu:** Lưới `田字格` trống, nhìn nghĩa + pinyin (có nút nghe) rồi viết từ trí nhớ. Hỗ trợ bấm **Kiểm tra** hoặc **tự nhận diện sau khi dừng bút 1,5 giây**. Đạt nếu chữ đúng nằm trong **Top N ứng viên** (mặc định Top 3, chỉnh được trong Cài đặt). Nút **Gợi ý** hiện mờ chữ mẫu trong 2 giây (có ghi nhận đã dùng gợi ý). Sau khi kiểm tra luôn hiện animation thứ tự nét chuẩn bên cạnh để đối chiếu.
   - Mặc định từ mới hoặc hay sai mở ở Chế độ 1, từ đã quen mở ở Chế độ 2; luôn có nút chuyển nhanh giữa 2 chế độ ngay trên màn hình.

---

## 3. Cách nhập từ vựng & định dạng cột

### Định dạng cột chuẩn

Ứng dụng tự nhận dấu phân cách (tab, phẩy, chấm phẩy, `|`), tự đọc UTF-8 (kể cả BOM), xem trước 10 dòng và tự đoán cột (bạn có thể ghép lại bằng tay trước khi lưu):

| Cột | Bắt buộc | Ghi chú |
|---|---|---|
| **Hán tự** | Có | Từ hoặc chữ giản thể (dùng làm khoá ghép khi đồng bộ lại) |
| **Pinyin** | Không | Hỗ trợ cả có dấu (`nǐ hǎo`) lẫn số thanh (`ni3 hao3`); nếu để trống sẽ tự sinh bằng `pinyin-pro` |
| **Nghĩa tiếng Việt** | Có | Giải nghĩa tiếng Việt |
| **Ví dụ** | Không | Câu ví dụ tiếng Trung |
| **Cấp HSK** | Không | Ví dụ `HSK4` |
| **Chủ đề** | Không | Ví dụ `Công việc`, `Giao tiếp` |

Có sẵn bộ từ mẫu **22 từ HSK4** tại `sample/vocab-sample.csv` (có nút **Nạp mẫu HSK4** một chạm trong app).

### Cách nhập từ Google Sheet
1. Mở Google Sheet của bạn, bấm **Chia sẻ (Share)** → chọn **Bất kỳ ai có đường liên kết đều xem được (Anyone with the link - Viewer)**.
2. Sao chép URL từ thanh địa chỉ trình duyệt và dán vào mục **Bộ từ & Nhập → Google Sheet**.
3. Ứng dụng tự tách `ID` và `gid`, thử tải lần lượt endpoint `gviz/tq?tqx=out:csv` rồi `export?format=csv`.
4. Link được lưu lại cùng bộ từ để bạn bấm **Đồng bộ lại**: ghép theo **Hán tự**, chỉ thêm từ mới và cập nhật nghĩa/pinyin/ví dụ, **không làm mất tiến độ ôn tập**.
5. Nếu Google Sheet bị hạn chế quyền hoặc trình duyệt chặn CORS, hãy chọn toàn bộ ô trên Google Sheet (`Ctrl+A` → `Ctrl+C`) và dán vào tab **Dán trực tiếp** (cách này luôn hoạt động).

---

## 4. Cài đặt lên màn hình chính (PWA)

- **Android (Chrome / Edge):** Mở trang web → bấm biểu tượng menu `⋮` → **Thêm vào màn hình chính / Cài đặt ứng dụng**.
- **iPadOS / iOS (Safari):** Bấm nút **Chia sẻ (Share)** → **Thêm vào MH chính (Add to Home Screen)**.
- **Windows (Chrome / Edge):** Bấm biểu tượng **Cài đặt (Install)** ở cuối thanh địa chỉ.

---

## 5. Bật nhắc nhở học tập

1. Vào **Cài đặt & Nhắc nhở**, bật **Bật thông báo nhắc học** và cấp quyền Notification khi trình duyệt hỏi.
2. Chọn giờ nhắc và các ngày trong tuần. Khi mở app sau giờ hẹn (và hôm nay chưa đạt mục tiêu), thông báo ngắn dạng `"Còn X thẻ đến hạn · streak Y ngày"` sẽ được gửi.
3. Để nhắc **đúng giờ ngay cả khi đã đóng hẳn trình duyệt**, bấm **Xuất lịch nhắc (.ics)** rồi nhập tệp tải về vào **Google Calendar** hoặc ứng dụng Lịch trên điện thoại.

---

## 6. Các giới hạn đã biết

- **Thông báo Web khi đóng app hoàn toàn:** Trình duyệt web không cho phép web app thuần (không có push server) tự chạy ngầm đánh thức đúng giờ khi app đã tắt hẳn. Giải pháp bù là tính năng **Xuất lịch nhắc (.ics)** vào Google Calendar.
- **Đọc nhại (Shadowing):** Tính năng dùng `SpeechRecognition` (`zh-CN`) của trình duyệt, nên chỉ chấm độ khớp văn bản Hán tự nhận diện được chứ **không chấm chuẩn xác từng thanh điệu/ngữ điệu như ứng dụng native**. Nếu trình duyệt không hỗ trợ `SpeechRecognition` (ví dụ Firefox hoặc một số trình duyệt trên iOS), tab Đọc nhại sẽ tự ẩn để không phát sinh lỗi.
- **CORS khi lấy link mạng:** Một số trang web hoặc Google Sheet chưa mở quyền công khai sẽ bị trình duyệt chặn CORS khi tải trực tiếp từ frontend; khi đó hãy tải tệp về dùng tab **Tải file** hoặc copy/dán vào **Dán trực tiếp**.
- **Phát âm offline:** Chất lượng giọng `zh-CN` phụ thuộc vào bộ giọng nói TTS đã cài sẵn trên hệ điều hành (Windows, Android, iPadOS).
