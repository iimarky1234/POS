# Tạp Hóa POS

Ứng dụng **Point of Sale (POS)** và **Quản lý Kho** thiết kế cho cửa hàng tạp hóa / mini-mart tại Việt Nam. Hệ thống chạy theo kiến trúc **Client-Server**, lưu trữ tập trung bằng **SQLite (`pos.db`)**, bảo vệ API bằng mã truy cập (`POS_ACCESS_TOKEN`), và đồng bộ dữ liệu theo thời gian thực qua **Server-Sent Events (SSE)** giữa nhiều quầy thu ngân.

---

## Tính năng chính

### 1. Bán hàng nhanh (`Bán hàng`)
- **Hỗ trợ máy quét mã vạch:** Tự động focus ô tìm kiếm (`F2`), quét mã vạch (bao gồm mã vạch riêng cho `Lốc 6`, `Thùng 24`) để cộng vào giỏ hàng.
- **Tìm kiếm tiếng Việt không dấu:** Gõ `mi tom` để tìm `Mì tôm Hảo Hảo`, gõ `da vien` để tìm `Đá viên tinh khiết`.
- **Hàng bán lẻ không mã vạch (`Bán nhanh`):** Hỗ trợ nhập số lượng lẻ (`0.5 kg`, `1.5 lít`) hoặc **Bán theo tiền** (nhập `20.000 ₫` để quy đổi ra số kg/lít).
- **Đa đơn vị tính:** Chuyển đổi nhanh giữa `Lon`, `Lốc 6`, `Thùng 24` ngay trong giỏ hàng và tự động trừ đúng số lượng đơn vị cơ bản khỏi kho.
- **Đơn chờ:** Giữ nhiều đơn song song (`Đơn 1`, `Đơn 2`, `+ Đơn chờ`) để phục vụ nhiều khách cùng lúc.
- **Thanh toán linh hoạt (`F9`):**
  - **Tiền mặt:** Nút chọn nhanh mệnh giá (`10.000 ₫` đến `500.000 ₫`) và tự tính tiền thối lại.
  - **Chuyển khoản (VietQR):** Tạo mã QR chuẩn **EMVCo NAPAS 247** kèm đúng số tiền và mã hóa đơn (hoạt động offline).
  - **Ghi nợ:** Ghi nợ toàn bộ hoặc một phần đơn hàng vào Sổ nợ khách quen; hỗ trợ thêm khách mới ngay tại quầy.
  - **Bán âm kho:** Cảnh báo khi vượt tồn kho nhưng không chặn quầy thanh toán; tự động bù trừ khi nhập hàng mới.

### 2. Quản lý Kho và Hạn sử dụng (`Kho hàng`)
- **Quản lý lô theo FEFO:** Xuất lô có hạn sử dụng gần nhất trước, tự cập nhật giá vốn bình quân gia quyền khi **Nhập hàng**, và hỗ trợ **Kiểm kho** (hàng hỏng, hết hạn, thất thoát).
- **Cảnh báo trực quan:** Tô đỏ mặt hàng sắp hết hạn (`<= 30 ngày`) và tô vàng/cam mặt hàng sắp hết hoặc âm kho.
- **Quét mã vạch tự điền thông tin:** Tra cứu tên, danh mục và đơn vị qua **Open Food Facts**, **Open Beauty Facts**, **Open Products Facts**, **Open Pet Food Facts**, **UPCitemdb**, hoặc cấu hình **AI API Key** (Google Gemini với Google Search / OpenAI-compatible) trong **Cài đặt**.
- **Thêm nhanh nhiều sản phẩm (`Thêm nhiều SP` / `Shift+F4`):** Bảng nhập kiểu Excel hỗ trợ quét mã vạch liên tục kèm tra tên chạy ngầm, dán từ Excel/Google Sheets, đặt giá trị mặc định, kiểm tra trùng mã vạch, lưu nháp cục bộ, và nút **Nhân bản** trên sản phẩm có sẵn.
- **Tra giá thị trường:** Mở nhanh tìm kiếm theo tên hoặc mã vạch trên **Bách Hóa Xanh**, **WinMart**, **Co.op Online**, **Shopee**, và **Google VN**.
- **Nhập và xuất CSV chuẩn Excel:** Tải file mẫu CSV tiếng Việt, nhập hàng loạt (`upsert` hoặc `skip_existing`), và xuất các bảng dữ liệu ra CSV có UTF-8 BOM.

### 3. Sổ nợ, Đơn hàng và Báo cáo
- **Sổ nợ (`Sổ nợ`):** Theo dõi tổng dư nợ, số điện thoại, lịch sử giao dịch (ghi nợ, thu nợ, hoàn nợ hủy đơn), thu nợ nhanh và xóa khách hàng.
- **Đơn hàng (`Đơn hàng`):** Xem chi tiết hóa đơn, **In lại K58**, hoặc **Hủy đơn** (tự động hoàn lại đúng lô tồn kho và trừ lại dư nợ khách hàng).
- **Báo cáo (`Báo cáo`):** Thống kê doanh thu và lợi nhuận ước tính trong ngày, biểu đồ 7 ngày / 30 ngày, mặt hàng bán chạy, và xuất báo cáo CSV.

### 4. In hóa đơn nhiệt K58 (`58mm` / vùng in `48mm`)
- **In qua trình duyệt (`In trình duyệt (K58)`):** CSS `@media print` tối ưu `@page { size: 58mm auto; margin: 0; }`, bố cục 2 dòng gọn, nền trắng chữ đen `#000`.

### 5. Kiến trúc Client-Server và Đồng bộ thời gian thực
- **Headless Server:** Chạy độc lập bằng Node.js (`>= 22.5.0`) hoặc Docker Compose, phục vụ đồng thời cả giao diện web (`dist/`) và REST/SSE API (`/api/*`).
- **Xác thực fail-closed:** Server từ chối khởi động nếu thiếu `POS_ACCESS_TOKEN`. Mọi route `/api/*` (trừ `/api/health` và `/api/auth/verify`) đều yêu cầu `Authorization: Bearer <token>`.
- **Đồng bộ tức thì qua SSE (`/api/events`):** Khi một máy tạo đơn, nhập hàng, hoặc sửa công nợ, các trình duyệt và ứng dụng desktop khác đang kết nối sẽ nhận sự kiện `sync` và tự cập nhật.
- **Thin-Client Desktop (Electron):** Chỉ đóng gói giao diện tĩnh (`dist/index.html`) và kết nối tới địa chỉ server nội bộ hoặc LAN/WAN qua màn hình kết nối (`ServerConnectScreen`).

---

## Lưu trữ SQLite (`pos.db`) và Di trú dữ liệu CSV cũ

Dữ liệu nghiệp vụ được lưu trong file SQLite `pos.db` (bật WAL mode và transaction nguyên tử) tại thư mục `POS_DATA_DIR` (mặc định `./data`, trong Docker là `/data`), hoặc đường dẫn tùy chỉnh qua `POS_DB_PATH`.

- **Khởi tạo lần đầu:** Nếu `pos.db` chưa tồn tại và thư mục dữ liệu trống, server tự động tạo dữ liệu mẫu để dùng thử.
- **Di trú một lần từ CSV cũ (chỉ đọc):** Nếu `pos.db` chưa tồn tại nhưng thư mục dữ liệu đã có các file `*.csv` từ phiên bản cũ (`products.csv`, `product_units.csv`, `batches.csv`, `stock_logs.csv`, `customers.csv`, `debt_transactions.csv`, `orders.csv`, `order_items.csv`, `settings.csv`), server sẽ tự động nạp toàn bộ dữ liệu đó vào `pos.db` trong một transaction duy nhất mà không chèn thêm dữ liệu mẫu và **giữ nguyên vẹn các file `.csv` cũ trên đĩa**. Các lần khởi động sau chỉ đọc và ghi trên `pos.db`.
- **Xuất CSV khi cần:** Vẫn có thể xuất từng bảng (`products`, `orders`, `customers`, `stock_logs`, `debt_transactions`, `sales_report`, `products_template`) ra file CSV chuẩn UTF-8 BOM trực tiếp từ giao diện hoặc qua `/api/export/:resource`.

> Không commit thư mục `data/` hoặc file `.env` chứa `POS_ACCESS_TOKEN` và dữ liệu cửa hàng lên repository công khai.

---

## Công nghệ sử dụng

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, `qrcode`
- **Backend:** Node.js `>= 22.5.0` (`node:sqlite`), Express 5, TypeScript (`tsx` khi dev, `esbuild` khi build `dist-server/server.mjs`)
- **Desktop Thin-Client:** Electron (`electron/main.ts` -> `dist-electron/main.cjs`) + `electron-builder`
- **Kiểm thử:** Vitest

---

## Cấu trúc thư mục

```text
POS/
├── shared/
│   ├── types.ts                # Kiểu dữ liệu dùng chung (Product, Order, Customer, Settings...)
│   ├── format.ts               # Định dạng VND (25.000 ₫), ngày giờ UTC+7, tìm kiếm không dấu
│   ├── barcode.ts              # Kiểm tra mã vạch GS1 và độ trễ auto-submit
│   ├── bulkProducts.ts         # Phân tích dữ liệu dán từ Excel/Sheets và tính giá theo % lời
│   └── vietqr.ts               # Tạo payload EMVCo NAPAS 247 + CRC-16 cho VietQR
├── server/
│   ├── start.ts                # Entrypoint khởi động server độc lập (đọc .env, xử lý SIGINT/SIGTERM)
│   ├── index.ts                # createPosApp, startPosServer, auth middleware và các route /api/*
│   ├── env.ts                  # loadEnvFile, resolveAccessToken (fail-closed), isTokenValid
│   ├── events.ts               # Hub Server-Sent Events (/api/events)
│   ├── db.ts                   # Kết nối node:sqlite, schema SQL và runInTransaction
│   ├── store.ts                # Nghiệp vụ FEFO, công nợ, kiểm kho, di trú CSV, import/export
│   ├── csv.ts                  # Đọc/ghi CSV UTF-8 BOM
│   ├── seed.ts                 # Dữ liệu mẫu cửa hàng tạp hóa Việt Nam
│   ├── barcodeLookup.ts        # Tra cứu mã vạch (Open Facts, UPCitemdb, Search/AI)
│   └── __tests__/              # Bộ test Vitest (store.test.ts, server.test.ts)
├── electron/
│   └── main.ts                 # Thin-client Electron tải dist/index.html
├── scripts/
│   ├── build-server.mjs        # Bundle server/start.ts -> dist-server/server.mjs
│   └── build-electron.mjs      # Bundle electron/main.ts -> dist-electron/main.cjs
├── src/
│   ├── api.ts                  # Fetch client kèm Bearer token và X-Client-Id
│   ├── lib/connection.ts       # Lưu địa chỉ server và token kết nối
│   ├── components/             # ServerConnectScreen, CheckoutModal, ReceiptK58, SettingsModal...
│   └── pages/                  # PosPage, InventoryPage, DebtPage, OrdersPage, DashboardPage
├── Dockerfile                  # Multi-stage build node:22-slim
├── docker-compose.yml          # Triển khai nhanh container pos-server
├── .env.example                # Mẫu cấu hình biến môi trường
└── package.json
```

---

## Cài đặt và Chạy ứng dụng

### Yêu cầu hệ thống
- **Node.js** `>= 22.5.0` (bắt buộc cho `node:sqlite`)

### 1. Cấu hình môi trường (`.env`)

Tạo file `.env` từ mẫu `.env.example` và đặt mã truy cập mạnh cho `POS_ACCESS_TOKEN`:

```bash
cp .env.example .env
```

Nội dung `.env`:

```env
POS_ACCESS_TOKEN=change-me-strong-passcode
PORT=3001
HOST=0.0.0.0
POS_DATA_DIR=./data
```

### 2. Chạy bằng Node.js

Chế độ phát triển (Frontend Vite `:5173` + Backend `:3001`):

```bash
npm install
npm run dev
```

Build và chạy bản production (một cổng duy nhất `http://0.0.0.0:3001`):

```bash
npm run build
npm start
```

Hoặc chạy trực tiếp bằng `tsx` không qua bundle:

```bash
npm run start:server
```

### 3. Chạy bằng Docker Compose

```bash
cp .env.example .env
# Chỉnh sửa POS_ACCESS_TOKEN trong .env trước khi khởi động
docker compose up -d --build
```

Server chạy tại `http://<ip-may-chu>:3001`, dữ liệu `pos.db` được lưu bền vững trong `./data` trên máy chủ (mount vào `/data` trong container) và có healthcheck tự động qua `GET /api/health`.

### 4. Kết nối từ Trình duyệt hoặc Ứng dụng Desktop (Thin Client)

- **Qua trình duyệt:** Mở `http://<ip-may-chu>:3001` trên máy tính, máy POS hoặc máy tính bảng trong mạng LAN, nhập `POS_ACCESS_TOKEN` để xác thực và sử dụng.
- **Qua ứng dụng Desktop Electron (`.AppImage`, `.exe`):** Mở ứng dụng **Tap Hoa POS**, nhập địa chỉ máy chủ (ví dụ `http://192.168.1.10:3001`) và `POS_ACCESS_TOKEN`, bấm kiểm tra kết nối và lưu để sử dụng nhiều quầy đồng thời.

---

## Kiểm thử, Build và Đóng gói

Chạy toàn bộ unit test và integration test (Vitest):

```bash
npm test
```

Build giao diện web (`dist/`) và server production (`dist-server/server.mjs`):

```bash
npm run build
```

Build riêng từng phần hoặc đóng gói Electron Thin Client:

```bash
npm run build:client     # tsc -b + vite build -> dist/
npm run build:server     # esbuild -> dist-server/server.mjs
npm run build:electron   # esbuild -> dist-electron/main.cjs
npm run dist:linux       # Đóng gói Linux AppImage + tar.gz
npm run dist:win         # Đóng gói Windows NSIS exe + zip
```

Workflow GitHub Actions ([.github/workflows/build.yml](.github/workflows/build.yml)) tự động chạy `npm test`, `npm run build`, `npm run build:electron`, đóng gói gói server độc lập `tap-hoa-pos-server.tar.gz` cùng bộ cài thin-client Linux/Windows, và phát hành lên GitHub Release khi push tag `v*`.

---

## Hướng dẫn cấu hình máy in nhiệt K58 (Xprinter XP-58) trên Windows (Chrome / Edge)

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
