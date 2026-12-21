<img src=".github/icon.png" width="160" alt="Tạp Hóa POS icon" align="left"/>

<div>
  <h3>Tạp Hóa POS</h3>
  <p>Point of Sale, FEFO inventory, interactive 2D store layout map &amp; AI-agent API for Vietnamese grocery stores — self-hosted with real-time multi-counter sync.</p>
  <a href="https://github.com/iimarky1234/POS/releases">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-2563EB?style=for-the-badge&logo=github" alt="Download Latest Release" height="36">
  </a>
</div>

<br/><br/>

<div align="center">

[![GitHub Downloads](https://img.shields.io/github/downloads/iimarky1234/POS/total?style=flat-square&color=blue)](https://github.com/iimarky1234/POS/releases)
[![GitHub Release](https://img.shields.io/github/v/release/iimarky1234/POS?style=flat-square&color=2563EB)](https://github.com/iimarky1234/POS/releases)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20Android%20%7C%20Web%20%7C%20Docker-lightgrey?style=flat-square)](#compatibility)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.5.0-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#how-to-build)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](#license)

<br/>

<img src=".github/screenshots/hero-pos-desktop.png" width="824" alt="Tạp Hóa POS — Counter Checkout"/>

</div>

<hr>

## Download

Grab the latest builds from [GitHub Releases](https://github.com/iimarky1234/POS/releases):

- **Linux Desktop** (Electron thin client): `.AppImage` and `.tar.gz`
- **Windows Desktop** (Electron thin client): NSIS installer `.exe` and portable `.zip`
- **Android** (Capacitor 9 thin client): `Tap.Hoa.POS-<version>-android.apk`
- **Standalone Server** (Node.js bundle + Docker files): `tap-hoa-pos-server.tar.gz`

Or spin up the self-hosted server in seconds with Docker Compose:

```bash
cp .env.example .env
# Set a strong POS_ACCESS_TOKEN in .env
docker compose up -d --build
```

## Major features

- **Fast Counter Checkout (`Bán hàng`)** — Focus-locked barcode scanning (`F2`) with GS1 auto-submit, accent-insensitive Vietnamese search (`mi tom` → `Mì tôm Hảo Hảo`), multi-unit switching (`Gói` / `Lốc` / `Thùng`), held order tabs (`+ Đơn chờ`), per-item temporary price overrides, one-off temporary products (`+ SP tạm`, with optional save to catalog), fractional quantities / sell-by-amount for loose goods, negative-stock warnings without blocking sales, and flexible checkout (`F9`) with cash change calculator, offline **VietQR** (EMVCo NAPAS 247), or customer credit.
- **FEFO Inventory & Bulk Operations (`Kho hàng`)** — Expiry-ordered batches (`FEFO`), weighted-average cost on stock-in, stock adjustment audit logs, custom categories, Excel-style bulk entry (`Shift+F4`) with paste support and duplicate barcode checks, bulk percentage price updates across selected products, product cloning, CSV import/export (UTF-8 BOM), and barcode auto-fill via Open Food / Beauty / Products / Pet Food Facts, UPCitemdb, or optional **Gemini / OpenAI-compatible AI API keys**.
- **Interactive 2D Store Layout Map (`Sơ đồ`)** — Grid-snapping floor plan editor for shelves, fridges, counters, and storage zones; multi-tier shelves (e.g., `Kệ A → Tầng 1, 2, 3`); per-shelf and per-product photo uploads; full-canvas view with floating block product overlay; and one-click *Find on Map* from inventory and checkout.
- **Debt Ledger, Orders & Analytics** — Customer credit tracking with quick debt collection, full transaction history, and deletion (`Sổ nợ`); order history with **K58 thermal reprint** and atomic order cancellation / FEFO restock (`Đơn hàng`); daily revenue, estimated FEFO profit, 7-day / 30-day charts, and top-selling products (`Báo cáo`).
- **Client–Server SQLite & Instant Sync** — Single-file SQLite database (`node:sqlite`, WAL mode, atomic transactions) with fail-closed `POS_ACCESS_TOKEN` auth, real-time **Server-Sent Events (SSE)** push sync across multiple counters (`/api/events`), IndexedDB warm caching + progressive rendering for fast tab switching, and automatic read-only one-time migration from legacy CSV files.
- **Mobile-First & Accessible UI** — Dedicated phone layout with bottom tab navigation and floating cart bar for Android / mobile browsers, plus **Small / Medium / Large** (`Nhỏ / Vừa / Lớn`) UI scale modes designed for comfortable reading by older shopkeepers.
- **Interactive AI-Agent API (`/api/docs`)** — Zero-CDN interactive API playground with live `Try It` execution and cURL export, **OpenAPI 3.1** spec (`/api/openapi.json`), LLM quickstart guide (`/api/llms.txt`), compact agent-friendly endpoints (`/api/summary`, `/api/products/search`, filtered `/api/orders`), and hashed scoped API keys (`read` / `read_write`) managed inside `Cài đặt`.

### Screenshots

<div align="center">

<img src=".github/screenshots/store-map-desktop.png" width="392" alt="2D Store Layout Map"/>
&nbsp;
<img src=".github/screenshots/inventory-desktop.png" width="392" alt="FEFO Inventory Management"/>

<br/><br/>

<img src=".github/screenshots/dashboard-desktop.png" width="392" alt="Sales & Profit Dashboard"/>
&nbsp;
<img src=".github/screenshots/api-docs-desktop.png" width="392" alt="Interactive AI-Agent API Playground"/>

<br/><br/>

<img src=".github/screenshots/mobile-pos.png" width="240" alt="Mobile Counter Checkout"/>
&nbsp;&nbsp;&nbsp;&nbsp;
<img src=".github/screenshots/mobile-map.png" width="240" alt="Mobile 2D Store Map"/>

</div>

## How to install and use

### 1. Run the server

The backend serves both the web UI and the REST/SSE API from a single port (`3001` by default) and requires `POS_ACCESS_TOKEN` to start (fail-closed security).

**Option A — Docker Compose (recommended)**

```bash
git clone https://github.com/iimarky1234/POS.git
cd POS
cp .env.example .env
# Edit .env and set POS_ACCESS_TOKEN=<strong-passcode>
docker compose up -d --build
```

Data persists in `./data` (mounted to `/data/pos.db` inside the container). A built-in healthcheck polls `GET /api/health`.

**Option B — Node.js (`>= 22.5.0`)**

```bash
cp .env.example .env
# Edit .env and set POS_ACCESS_TOKEN=<strong-passcode>
npm install
npm run build
npm start
```

> **Legacy CSV auto-migration:** On first startup with no `pos.db`, if `POS_DATA_DIR` already contains `.csv` files from an earlier version, the server imports them into `pos.db` in a single read-only transaction without overwriting or deleting your original `.csv` files. Never commit `data/` or `.env` to a public repository.

### 2. Connect clients

- **Web Browser:** Open `http://<server-ip>:3001` on any PC, tablet, or phone on your LAN and sign in with `POS_ACCESS_TOKEN`.
- **Desktop Thin Client (Linux / Windows):** Launch **Tap Hoa POS**, enter your server URL (e.g., `http://192.168.1.10:3001`) and `POS_ACCESS_TOKEN`, test the connection, and save.
- **Android APK:** Install `Tap.Hoa.POS-<version>-android.apk`, enter your server URL and token on the connection screen, and start selling with instant SSE sync.

### 3. Connect an AI agent

1. Open **`Cài đặt`** (as admin using `POS_ACCESS_TOKEN`) and create a scoped API key (`read` or `read_write`).
2. Share **`http://<server-ip>:3001/api/llms.txt`** (concise agent prompt) or **`/api/openapi.json`** (OpenAPI 3.1) with your AI assistant.
3. Test endpoints interactively at **`http://<server-ip>:3001/api/docs`**. Scoped keys cannot access admin routes (`/api/settings`, `/api/keys`, `/api/bootstrap`, `/api/data/reset`).

### 4. K58 thermal printing & keyboard shortcuts

**Xprinter XP-58 (Windows Chrome / Edge):**
1. Install the Xprinter XP-58 driver and set paper size to **`58(48) x 3276mm`**.
2. On first print, choose `XP-58`, **Margins:** `None`, **Scale:** `100%`, and disable **Headers and footers**.
3. For one-click printing, launch Chrome with `--kiosk-printing http://localhost:3001`.

**Keyboard shortcuts:**
- `F2` — Focus search / barcode scanner input (`Bán hàng`)
- `F9` — Open checkout modal (`Bán hàng`)
- `F4` — Open *Add new product* modal (`Kho hàng`)
- `Shift+F4` — Open Excel-style *Bulk add products* view (`Kho hàng`)
- `Enter` — Look up product details from barcode input

## Compatibility

| Target | Requirements | Notes |
| --- | --- | --- |
| **Server** | Node.js `>= 22.5.0` or Docker | Single-port HTTP + SSE + SQLite (`node:sqlite`, WAL mode) |
| **Linux Desktop** | `.AppImage` / `.tar.gz` | Pure Electron thin client connecting to your server |
| **Windows Desktop** | Windows 10/11 (`.exe` / `.zip`) | Pure Electron thin client + K58 browser printing |
| **Android** | APK (`Capacitor 9`) | Dedicated mobile UI with bottom navigation & floating cart |
| **Web Browser** | Modern Chromium / Firefox / Safari | Desktop & responsive phone UI, IndexedDB warm cache |

## How to build

**Prerequisites:**
- **Node.js** `>= 22.5.0` (for `node:sqlite`)
- **Node.js** `24+` and **Java 21** + Android SDK (for Capacitor 9 Android builds)

```bash
# Install dependencies
npm install

# Run dev mode (Vite :5173 + Express/TSX :3001)
npm run dev

# Run Vitest unit & integration test suite
npm test

# Build web client (dist/) and production server (dist-server/server.mjs)
npm run build

# Build Electron thin-client packages
npm run build:electron
npm run dist:linux        # AppImage + tar.gz
npm run dist:win          # NSIS exe + zip

# Prepare Capacitor Android project
npm run prepare:android
```

GitHub Actions ([.github/workflows/build.yml](.github/workflows/build.yml)) runs tests, builds the web client, server tarball, Linux/Windows Electron thin clients, and Android APK automatically on pushes and publishes all artifacts on `v*` tags.

## Tech stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, `qrcode`
- **Backend:** Node.js `>= 22.5.0` (`node:sqlite`), Express 5, Server-Sent Events (SSE), `esbuild`, `tsx`
- **Desktop & Mobile Clients:** Electron + `electron-builder`, Capacitor 9 (Android)
- **Testing:** Vitest

## License

MIT
