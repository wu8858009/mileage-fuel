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
