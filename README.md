# Tạp Hóa POS — Hệ thống Bán hàng & Quản lý Kho cho Cửa hàng Tạp hóa Việt Nam

Ứng dụng **Point of Sale (POS)** và **Quản lý Kho** thiết kế riêng cho mô hình cửa hàng tạp hóa / mini-mart truyền thống tại Việt Nam: thao tác dưới 3 lần bấm mỗi đơn, hỗ trợ máy quét mã vạch, bán nhiều đơn vị quy đổi, quản lý hạn sử dụng theo lô (FEFO), sổ nợ khách quen, mã chuyển khoản VietQR, in nhiệt khổ K58 (48mm), và **lưu trữ trực tiếp ra file CSV chuẩn UTF-8 BOM** để mở ngay bằng Microsoft Excel.

---

## Tính năng chính

### 1. Bán hàng nhanh (`Bán hàng`)
- **Sẵn sàng cho máy quét mã vạch:** Tự động focus ô tìm kiếm (`F2`), quét mã vạch (kể cả mã vạch riêng cho `Lốc 6`, `Thùng 24`) sẽ tự cộng vào giỏ hàng.
- **Tìm kiếm tiếng Việt không dấu:** Gõ `mi tom` tìm ra `Mì tôm Hảo Hảo`, gõ `da vien` tìm ra `Đá viên tinh khiết`.
- **Hàng bán lẻ không mã vạch (`Bán nhanh`):** Hỗ trợ nhập số lượng lẻ (`0.5 kg`, `1.5 lít`) hoặc **Bán theo tiền** (nhập `20.000 ₫` tự quy đổi ra số kg/lít).
- **Đa đơn vị tính:** Chuyển đổi nhanh giữa `Lon` / `Lốc 6` / `Thùng 24` ngay trong giỏ và tự động trừ đúng số lượng đơn vị cơ bản khỏi kho.
- **Đơn chờ:** Giữ nhiều đơn song song (`Đơn 1`, `Đơn 2`, `+ Đơn chờ`) để phục vụ nhiều khách cùng lúc.
- **Thanh toán linh hoạt (`F9`):**
  - **Tiền mặt:** Nút chọn nhanh mệnh giá (`10.000 ₫` – `500.000 ₫`), tự tính tiền thối lại.
  - **Chuyển khoản (VietQR):** Tự tạo mã QR chuẩn **EMVCo NAPAS 247** kèm đúng số tiền và mã hóa đơn (hoạt động 100% offline).
  - **Ghi nợ:** Ghi nợ toàn bộ hoặc một phần đơn hàng vào Sổ nợ khách quen; hỗ trợ thêm khách mới ngay tại quầy.
  - **Bán âm kho:** Cảnh báo khi vượt tồn kho nhưng không chặn quầy thanh toán; tự động bù trừ khi nhập hàng mới.

### 2. Quản lý Kho & Hạn sử dụng (`Kho hàng`)
- **Quản lý lô theo FEFO:** Xuất lô có hạn sử dụng gần nhất trước, tự cập nhật giá vốn bình quân gia quyền khi **Nhập hàng** và hỗ trợ **Kiểm kho** (hàng hỏng, hết hạn, thất thoát).
- **Cảnh báo trực quan:** Tô đỏ mặt hàng sắp hết hạn (`≤ 30 ngày`) và tô vàng/cam mặt hàng sắp hết hoặc âm kho.
- **Quét mã vạch tự điền thông tin:** Tra cứu tự động tên, danh mục và đơn vị qua **Open Food Facts**, **Open Beauty Facts**, **Open Products Facts**, **Open Pet Food Facts**, **UPCitemdb**, hoặc cấu hình **AI API Key** (Google Gemini với Google Search trực tiếp / OpenAI-compatible) trong **Cài đặt** để tự nhận diện sản phẩm & giá tham khảo Việt Nam (`893...`).
- **Thêm nhanh nhiều sản phẩm (`Thêm nhiều SP` / `Shift+F4`):** Bảng nhập kiểu Excel hỗ trợ quét mã vạch liên tục kèm tự tra tên chạy ngầm, dán dữ liệu từ Excel/Google Sheets, đặt giá trị mặc định & % lời gợi ý, kiểm tra trùng mã vạch chặt chẽ, lưu từng phần an toàn, tự lưu nháp, và nút **Nhân bản** trên từng sản phẩm có sẵn.
- **Tra giá thị trường 1 chạm:** Mở nhanh tìm kiếm theo tên/mã vạch trên **Bách Hóa Xanh**, **WinMart**, **Co.op Online**, **Shopee**, và **Google VN**.
- **Nhập hàng loạt từ Excel/CSV:** Tải file mẫu CSV tiếng Việt, xem trước dữ liệu, hỗ trợ cập nhật (`upsert`) hoặc bỏ qua hàng trùng (`skip_existing`).
- **Chọn nhiều sản phẩm:** Checkbox chọn hàng loạt để đổi danh mục, bật/tắt bán nhanh hoặc xóa nhiều sản phẩm cùng lúc.

### 3. Sổ nợ khách quen (`Sổ nợ`)
- Theo dõi tổng dư nợ, số điện thoại, lịch sử giao dịch chi tiết (ghi nợ, thu nợ, hoàn nợ hủy đơn).
- Nút **Thu nợ** nhanh (trả hết hoặc trả một phần bằng tiền mặt/chuyển khoản) và hỗ trợ xóa khách hàng.

### 4. Lịch sử đơn hàng & Báo cáo (`Đơn hàng`, `Báo cáo`)
- Xem lại chi tiết hóa đơn, **In lại K58**, hoặc **Hủy đơn** (tự động hoàn lại đúng lô tồn kho và trừ lại dư nợ khách hàng).
- Thống kê doanh thu, lợi nhuận ước tính trong ngày, biểu đồ 7 ngày / 30 ngày, mặt hàng bán chạy và xuất CSV chuẩn Excel.

### 5. In hóa đơn nhiệt K58 (`58mm` / vùng in `48mm`)
- **In qua trình duyệt (`In trình duyệt (K58)`):** CSS `@media print` tối ưu `@page { size: 58mm auto; margin: 0; }`, bố cục 2 dòng gọn gàng không vỡ dấu tiếng Việt, nền trắng chữ đen tuyệt đối `#000`.
- **In thẳng máy in nhiệt qua CUPS (`In thẳng (CUPS)`):** Dựng PDF đúng chiều cao nội dung thực tế (`48mm × chiều dài tự động`), tắt lệnh cắt/đẩy giấy thừa của PPD (`PageCutType=0NoCutPage`, `FeedCutAfterJobEnd=0None`) để tiết kiệm giấy.

---

## Lưu trữ dữ liệu CSV (`./data/*.csv`)

Toàn bộ dữ liệu được ghi nguyên tử (atomic write + write lock) dưới dạng **CSV có UTF-8 BOM (`\uFEFF`)** trong thư mục `data/`, tự động khởi tạo dữ liệu mẫu ở lần chạy đầu tiên:

| File CSV | Nội dung |
|---|---|
| `products.csv` | Danh mục sản phẩm, giá vốn, giá bán, tồn kho, cảnh báo tối thiểu, HSD gần nhất |
| `product_units.csv` | Đơn vị quy đổi (`Lốc`, `Thùng`, `Bao`, `Vỉ`...) và mã vạch riêng |
| `batches.csv` | Tồn kho theo từng lô nhập và hạn sử dụng (FEFO) |
| `stock_logs.csv` | Nhật ký nhập hàng, xuất bán, kiểm kho, hoàn kho hủy đơn |
| `customers.csv` | Danh sách khách hàng và tổng dư nợ hiện tại |
| `debt_transactions.csv` | Lịch sử ghi nợ, thu nợ, hoàn nợ theo từng khách hàng |
| `orders.csv` | Danh sách hóa đơn, chiết khấu, phương thức thanh toán, lợi nhuận, trạng thái |
| `order_items.csv` | Chi tiết từng món trong hóa đơn kèm phân bổ lô FEFO |
| `settings.csv` | Thông tin cửa hàng, cấu hình VietQR và máy in nhiệt CUPS |

> **Lưu ý khi đẩy lên GitHub:** Không commit thư mục `data/` chứa thông tin khách hàng/doanh thu thực tế của cửa hàng lên repository công khai.

---

## Công nghệ sử dụng

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, `qrcode`
- **Backend:** Node.js, Express 5, TypeScript (`tsx`)
- **In thẳng CUPS (tùy chọn trên Linux/macOS):** Python 3 + PyCairo + PyGObject (`PangoCairo`) + `cups` (`lp`, `lpstat`)
- **Kiểm thử:** Vitest

---

## Cấu trúc thư mục

```text
POS/
├── shared/
│   ├── types.ts          # Kiểu dữ liệu dùng chung (Product, Order, Customer, Settings...)
│   ├── format.ts         # Định dạng VND (25.000 ₫), ngày giờ UTC+7, tìm kiếm không dấu
│   └── vietqr.ts         # Tạo payload EMVCo NAPAS 247 + CRC-16 cho VietQR
├── server/
│   ├── index.ts          # Express API & static server (port 3001)
│   ├── store.ts          # Xử lý nghiệp vụ FEFO, công nợ, kiểm kho, import/export CSV
│   ├── csv.ts            # Đọc/ghi CSV UTF-8 BOM nguyên tử và mutex lock
│   ├── seed.ts           # Dữ liệu mẫu cửa hàng tạp hóa Việt Nam
│   ├── barcodeLookup.ts  # Tra cứu mã vạch từ 5 nguồn mở miễn phí
│   ├── cupsPrint.ts      # Giao tiếp CUPS (lpstat, lp)
│   ├── render_k58.py     # Dựng PDF khổ 48mm chiều dài động bằng PyCairo/Pango
│   └── __tests__/        # Bộ test Vitest
├── src/
│   ├── api.ts            # Fetch client gọi /api/*
│   ├── index.css         # Tailwind CSS & @media print K58
│   ├── components/       # CheckoutModal, ReceiptK58, ReceiptModal, ImportProductsModal, SettingsModal, VndInput...
│   └── pages/            # PosPage, InventoryPage, DebtPage, OrdersPage, DashboardPage
└── package.json
```

---

## Cài đặt & Chạy ứng dụng

### Yêu cầu hệ thống
- **Node.js** `>= 20` (khuyên dùng Node 22/24)
- *(Tùy chọn, chỉ cần nếu dùng tính năng **In thẳng CUPS** trên Linux/macOS)*:
  - `cups` (`lp`, `lpstat`) đã cài driver máy in nhiệt (ví dụ `xprinter-cups`)
  - Python 3 với gói `python-cairo` và `python-gobject` (cùng font `DejaVu Sans`)

### Các bước chạy

```bash
# 1. Clone repository
git clone git@github.com:iimarky1234/POS.git
cd POS

# 2. Cài đặt thư viện
npm install

# 3. Chạy chế độ phát triển (Frontend Vite :5173 + Backend API :3001)
npm run dev
```

Hoặc build và chạy bản production trên một cổng duy nhất (`http://localhost:3001`):

```bash
npm run build
npm start
```

Chạy kiểm thử tự động:

```bash
npm test
```

### Đóng gói ứng dụng Desktop (Electron — Linux & Windows)
Workflow GitHub Actions ([.github/workflows/build.yml](.github/workflows/build.yml)) tự động kiểm thử và đóng gói cho **Linux** (`.AppImage`, `.tar.gz`) và **Windows** (`.exe` NSIS installer & `.zip` portable) khi push lên `main` hoặc tạo tag `v*`. Dữ liệu CSV của bản desktop `.AppImage` / `.exe` được tạo và lưu ở thư mục `data/` bên ngoài ngay cạnh file chương trình (nếu thư mục cài đặt chỉ đọc sẽ tự chuyển sang `Documents/TapHoaPOS/data`, hoặc cấu hình qua biến môi trường `POS_DATA_DIR`).

Đóng gói thủ công trên máy:

```bash
npm run dist:linux   # Linux AppImage + tar.gz
npm run dist:win     # Windows NSIS exe + zip
```

---

## Hướng dẫn cấu hình máy in nhiệt K58 (Xprinter XP-58)

### Trên Linux (CUPS — In thẳng không thừa giấy)
1. Cài driver CUPS cho Xprinter (`XP-58.ppd`) và thêm máy in (qua `http://localhost:631/` hoặc `lpadmin`).
2. Trong ứng dụng POS, vào **Cài đặt** → **Cấu hình In thẳng máy in nhiệt (CUPS)**:
   - Chọn máy in (ví dụ `Xprinter_POS-58`).
   - Bấm **In thử K58 (CUPS)** để kiểm tra độ nét và chiều dài cắt giấy.
   - Bật **Tự động / ưu tiên in thẳng qua CUPS** để tự động đẩy bill ngay khi thanh toán xong.

### Trên Windows (Trình duyệt Chrome / Edge)
1. Cài **Driver Xprinter XP-58**, trong **Printing Preferences** chọn khổ giấy cuộn **`58(48) x 3276mm`** (đặt làm máy in mặc định).
2. Khi in lần đầu từ nút **In trình duyệt (K58)**: chọn `XP-58`, **Margins:** `None`, **Scale:** `100%`, và **bỏ chọn** `Headers and footers`.
3. Để in 1 chạm không hiện hộp thoại in, tạo shortcut Chrome với cờ `--kiosk-printing`:
   ```text
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing http://localhost:3001
   ```

---

## Phím tắt

- **Tại quầy (`Bán hàng`):**
  - **`F2`:** Focus ngay vào ô tìm kiếm / quét mã vạch
  - **`F9`:** Mở hộp thoại Thanh toán đơn hàng hiện tại
- **Tại kho (`Kho hàng`):**
  - **`F4`:** Mở nhanh bảng **Thêm sản phẩm mới**
  - **`Shift+F4`:** Mở màn hình **Thêm nhanh nhiều sản phẩm**
  - **`Enter`** *(trong ô mã vạch)*: Tự động tra cứu thông tin sản phẩm từ mã vạch

---

## License

MIT
