# 公里及油資紀錄系統

記錄員工公出里程、加油發票、停車費，依「公里數對照表」自動帶出公里數，
每月 25 日結算（上月 26 日～本月 25 日為一期），一鍵產生與紙本相同格式的「油資/停車費補貼請領表」Excel。

- 補貼金額 = 里程數 × 每公里補助（預設 $4）＋ 停車費
- 網頁版（PWA，可加到手機主畫面）與電腦版 exe 共用同一份程式（`web/`）
- Google 雲端同步：`cloud/Code.gs`（Apps Script 綁定試算表），多位員工、多台裝置共用資料
- 可匯入舊的請領表 Excel（例如 `202509油資請領表(姓名).xlsx`）

## 檔案
- `web/mileage.js` 計算核心（期別、公里查詢、合計、預設對照表）
- `web/app.js` 畫面與資料、`web/xlsx.js` Excel 讀寫（不需外部套件）
- `desktop/main.py` 電腦版（pywebview），資料在 `%APPDATA%\MileageFuel`
- `cloud/Code.gs` 雲端後端；`tools/gasmock.js` 本機模擬 Apps Script 測試用

## 打包與測試
```
python build.py                      # → dist\公里及油資紀錄系統.exe
set MILEAGE_DATA=<空資料夾> & set MILEAGE_SELFTEST=<結果.json> & set MILEAGE_EXPORT_DIR=<資料夾>
dist\公里及油資紀錄系統.exe          # 自動操作並寫出結果（ok: true）
node tools/gasmock.js 8831 state.json # 模擬雲端，網頁版連 http://127.0.0.1:8831
```

## 自動更新（v1.2.0 起）
```
python release.py "這次改了什麼"     # 先把 web/app.js 的 VERSION、index.html 與 sw.js 的 ?v= 加一
```
打包 exe → 建立 GitHub Release 並上傳 `MileageFuel-版本.exe` → 寫入 `web/version.json`（下載網址、SHA-256）→ 推送 main 與 gh-pages。
- 網頁版每 15 分鐘（或切回畫面時）檢查 `version.json`，有新版就提示並在閒置時重新載入。
- exe 啟動後 8 秒與每 6 小時檢查，自動下載、驗證 SHA-256、替換並重新啟動（舊版備份在 `%APPDATA%\MileageFuel\update\previous.exe`，紀錄在 `update.log`）。
- 測試：`MILEAGE_UPDATE_URL=http://127.0.0.1:<port>/version.json`、`MILEAGE_UPDATE_DELAY=3`。
