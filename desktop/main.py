"""公里及油資紀錄系統 — Windows 桌面版（pywebview + WebView2，資料存 %APPDATA%\\MileageFuel）"""
import base64
import ctypes
import datetime as dt
import functools
import json
import os
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import webview

APP_TITLE = "公里及油資紀錄系統"

if getattr(sys, "frozen", False):
    WEB_DIR = Path(sys._MEIPASS) / "web"
else:
    WEB_DIR = Path(__file__).resolve().parent.parent / "web"

DATA_DIR = Path(os.environ.get("MILEAGE_DATA") or Path(os.environ.get("APPDATA", Path.home())) / "MileageFuel")
DATA_FILE = DATA_DIR / "data.json"
BACKUP_DIR = DATA_DIR / "backups"
KEEP_BACKUPS = 30
FILE_TYPES = {
    ".xlsx": "Excel 活頁簿 (*.xlsx)",
    ".json": "JSON 備份 (*.json)",
}

_window = None


class Api:
    """給網頁呼叫的介面（window.pywebview.api.*）"""

    def load(self):
        if not DATA_FILE.exists():
            return ""
        return DATA_FILE.read_text(encoding="utf-8")

    def save(self, text):
        try:
            json.loads(text)  # 不寫入損壞的內容
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            tmp = DATA_FILE.with_suffix(".tmp")
            tmp.write_text(text, encoding="utf-8")
            os.replace(tmp, DATA_FILE)
            _daily_backup(text)
            return True
        except Exception as e:  # noqa: BLE001 - 錯誤訊息回傳給網頁顯示
            return f"{type(e).__name__}: {e}"

    def data_path(self):
        return str(DATA_FILE)

    def open_url(self, url):
        """用預設瀏覽器開啟 Google 試算表／Google 地圖（只允許 Google 網址）"""
        if not str(url).startswith(("https://docs.google.com/", "https://www.google.com/maps/")):
            return False
        return webbrowser.open(url)

    def export_file(self, b64, filename):
        """另存新檔（Excel 或 JSON 備份）；回傳儲存路徑，取消時回傳空字串"""
        ext = Path(filename).suffix.lower()
        docs = Path.home() / "Documents"
        out = os.environ.get("MILEAGE_EXPORT_DIR")  # 自我測試時不跳對話框
        if out:
            res = str(Path(out) / filename)
        else:
            res = _window.create_file_dialog(
                webview.FileDialog.SAVE,
                directory=str(docs if docs.exists() else Path.home()),
                save_filename=filename,
                file_types=(FILE_TYPES.get(ext, "所有檔案 (*.*)"),),
            )
        if not res:
            return ""
        path = Path(res[0] if isinstance(res, (list, tuple)) else res)
        if ext and path.suffix.lower() != ext:
            path = path.with_suffix(ext)
        path.write_bytes(base64.b64decode(b64))
        return str(path)


def _daily_backup(text):
    """每天保留一份資料快照，最多 KEEP_BACKUPS 份"""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    (BACKUP_DIR / f"data_{dt.date.today():%Y%m%d}.json").write_text(text, encoding="utf-8")
    for old in sorted(BACKUP_DIR.glob("data_*.json"))[:-KEEP_BACKUPS]:
        old.unlink(missing_ok=True)


class _QuietHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".webmanifest": "application/manifest+json"}

    def log_message(self, *args):  # --windowed 時沒有 stderr
        pass


def _serve_web():
    """只綁本機的靜態伺服器（pywebview 會把 file://...?desktop=1 的問號編碼掉，所以不用 file://）"""
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(_QuietHandler, directory=str(WEB_DIR)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{httpd.server_address[1]}/index.html?desktop=1"


def _single_instance():
    if os.environ.get("MILEAGE_DATA"):
        return True  # 測試用的獨立資料夾不受限制
    ctypes.windll.kernel32.CreateMutexW(None, False, "MileageFuel_SingleInstance")
    if ctypes.windll.kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
        ctypes.windll.user32.MessageBoxW(None, "程式已經在執行中。", APP_TITLE, 0x40)
        return False
    return True


def _selftest(out_path):
    """MILEAGE_SELFTEST=<結果檔>：啟動後自動操作畫面、寫出結果並關閉"""
    result = {"ok": False}
    js = _window.evaluate_js
    try:
        _window.events.loaded.wait(30)
        for _ in range(100):
            if js("!!(window.__mf && window.__mf.ready)"):
                break
            time.sleep(0.2)
        # 第一次使用：建立員工
        js("(() => { const f = document.querySelector('#firstStaff'); f.name.value = '自我測試'; f.plate.value = 'abc-1234'; f.requestSubmit(); })()")
        time.sleep(0.4)
        result["staff"] = js("window.__mf.db.staff.map(s => s.name + '/' + s.plate)")
        # 快速記錄：點「八里」→ 來回 32 km
        js("document.querySelector('#qdate').value = '2025-09-03'; document.querySelector('#qdate').dispatchEvent(new Event('change', {bubbles: true}))")
        js("document.querySelector('[data-act=quick][data-pid=p_bali]').click()")
        time.sleep(0.4)
        result["trips"] = js("window.__mf.db.trips.filter(t => !t.deleted).map(t => t.from + '>' + t.to + ':' + t.km)")
        # 自訂路線：新莊 → 八里 → 榕堤 → 新莊
        js("document.querySelector('[data-act=add-trip]').click()")
        time.sleep(0.3)
        js("(() => { const s = document.querySelector('#addsel'); for (const v of ['p_bali', 'p_rongdi']) { s.value = v; s.dispatchEvent(new Event('change', {bubbles: true})); } })()")
        time.sleep(0.3)
        result["route_sum"] = js("document.querySelector('.lsum').innerText")
        js("(() => { const f = document.querySelector('#tripf'); f.date.value = '2025-09-04'; f.requestSubmit(); })()")
        time.sleep(0.4)
        # 加油、停車
        js("document.querySelector('[data-act=add-fuel]').click()")
        time.sleep(0.3)
        js("(() => { const f = document.querySelector('.modal form'); f.date.value = '2025-08-26'; f.inv.value = 'qt54520836'; f.liters.value = '5.27'; f.amount.value = '144'; f.requestSubmit(); })()")
        time.sleep(0.3)
        js("document.querySelector('[data-act=add-park]').click()")
        time.sleep(0.3)
        js("(() => { const f = document.querySelector('.modal form'); f.date.value = '2025-09-04'; f.place.value = '碧潭風景區'; f.amount.value = '60'; f.requestSubmit(); })()")
        time.sleep(0.3)
        result["claim"] = js("(() => { const v = window.__mf.view; return window.__mf.claim(v.sid, '2025-09').t; })()")
        result["fuel_inv"] = js("window.__mf.db.fuel.map(f => f.inv)")
        # 請領表畫面 + 匯出 Excel
        js("location.hash = '#/claim'")
        time.sleep(0.5)
        js("window.__mf.view.pk = '2025-09'; window.dispatchEvent(new HashChangeEvent('hashchange'))")
        time.sleep(0.5)
        result["sheet_total"] = js("document.querySelector('.sh tfoot td.big').innerText")
        js("window.__mf.exportClaim(window.__mf.view.sid, '2025-09')")
        exp = Path(os.environ.get("MILEAGE_EXPORT_DIR", "."))
        xl = None
        for _ in range(40):
            xl = next(iter(exp.glob("*.xlsx")), None)
            if xl:
                break
            time.sleep(0.25)
        result["xlsx"] = str(xl) if xl else None
        js("window.__mf.flush()")
        time.sleep(0.8)
        saved = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        result["saved_counts"] = {k: len([x for x in saved[k] if not x.get("deleted")]) for k in ("staff", "trips", "fuel", "park", "places")}
        result["window"] = [_window.width, _window.height]
        c = result["claim"] or {}
        result["ok"] = bool(
            result["staff"] == ["自我測試/ABC-1234"] and result["trips"] == ["新莊>八里:16", "八里>新莊:16"]
            and "48 km" in (result["route_sum"] or "") and c.get("km") == 80 and c.get("kmPay") == 320 and c.get("parkAmt") == 60
            and c.get("total") == 380 and c.get("fuelAmt") == 144 and result["fuel_inv"] == ["QT-54520836"]
            and result["sheet_total"] == "380" and result["xlsx"] and result["saved_counts"]["trips"] == 5
        )
    except Exception as e:  # noqa: BLE001
        result["error"] = repr(e)
    Path(out_path).write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    _window.destroy()


def _fit_screen(w=1240, h=840):
    """視窗大小不超過螢幕工作區，並置中"""
    try:
        wa = webview.screens[0].frame
        w, h = min(w, wa.Width - 40), min(h, wa.Height - 40)
        return dict(width=w, height=h, x=wa.X + (wa.Width - w) // 2, y=wa.Y + (wa.Height - h) // 2)
    except Exception:  # noqa: BLE001
        return dict(width=w, height=h)


def main():
    global _window
    if not _single_instance():
        return
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    url = _serve_web()
    _window = webview.create_window(APP_TITLE, url, js_api=Api(), min_size=(400, 560), text_select=True, **_fit_screen())
    selftest = os.environ.get("MILEAGE_SELFTEST")
    kwargs = dict(private_mode=False, storage_path=str(DATA_DIR / "webview"), gui="edgechromium")
    if selftest:
        webview.start(_selftest, (selftest,), **kwargs)
    else:
        webview.start(**kwargs)


if __name__ == "__main__":
    main()
