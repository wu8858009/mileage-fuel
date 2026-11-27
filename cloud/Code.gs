/**
 * 公里及油資紀錄系統 — Google 雲端同步後端（Apps Script，綁定在試算表上）
 *
 * 每種資料一個分頁：員工、公出紀錄、加油紀錄、停車紀錄、地點、公里對照、設定。
 * 可以直接在試算表查看、修改（手動修改會同步回 App）。要刪除請把「已刪除」填「是」，不要整列刪掉。
 * 每列有「更新時間」(毫秒) 與「版本」：App 以更新時間決定新舊，以版本只下載有變動的列。
 * 欄位以標題名稱對應，之後新增欄位時舊分頁會自動補上標題。
 * 密碼：第一次從 App 連線（ping）時設定，存成 SHA-256 雜湊在指令碼屬性 PW_HASH。
 */

// [資料種類, 分頁名稱, [[欄位, 標題, 型態]]]；型態 t 文字、n 數字、d 日期(yyyy-MM-dd)、b 是/否
const SPEC = {
  staff: ['員工', [['name', '姓名', 't'], ['plate', '車牌號碼', 't'], ['dept', '部門', 't'], ['ord', '排序', 'n']]],
  trips: ['公出紀錄', [['date', '公出日期', 'd'], ['staffName', '員工', 't'], ['from', '出發點', 't'], ['to', '目的地', 't'], ['km', '里程數', 'n'], ['note', '備註', 't'],
    ['sid', '員工ID', 't'], ['fromId', '出發點ID', 't'], ['toId', '目的地ID', 't'], ['grp', '路線群組', 't'], ['ord', '段次', 'n']]],
  fuel: ['加油紀錄', [['date', '加油日', 'd'], ['staffName', '員工', 't'], ['inv', '發票號碼', 't'], ['liters', '加油公升', 'n'], ['amount', '加油金額', 'n'], ['note', '備註', 't'], ['sid', '員工ID', 't']]],
  park: ['停車紀錄', [['date', '停車日', 'd'], ['staffName', '員工', 't'], ['inv', '發票號碼', 't'], ['place', '停車地點', 't'], ['amount', '停車費', 'n'], ['note', '備註', 't'], ['sid', '員工ID', 't']]],
  places: ['地點', [['name', '地點名稱', 't'], ['short', '簡稱', 't'], ['addr', '地址', 't'], ['ord', '排序', 'n']]],
  km: ['公里對照', [['fromName', '起點', 't'], ['toName', '終點', 't'], ['v', '單趟公里', 'n'], ['from', '起點ID', 't'], ['to', '終點ID', 't']]],
  conf: ['設定', [['rate', '每公里補助', 'n'], ['cut', '每月結算日', 'n'], ['title', '請領表標題', 't'], ['company', '公司名稱', 't'], ['rules', '補助規定', 't']]],
};
const KINDS = ['staff', 'trips', 'fuel', 'park', 'places', 'km', 'conf'];
const NO_DELETE = { km: true, conf: true };

function str_(v) { return v == null ? '' : String(v); }
function num_(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function yes_(v) { return v === true || v === '是' || v === 'TRUE' || v === 'true' || v === 1 || v === 'V' || v === 'v'; }
function props_() { return PropertiesService.getScriptProperties(); }
function rev_() { return num_(props_().getProperty('REV')); }
function hash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'mileage:' + s, Utilities.Charset.UTF_8)
    .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function date_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
  const m = str_(v).trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : str_(v).trim();
}

/** 分頁的完整欄位：ID + 資料欄 + 已刪除 + 更新時間 + 版本 */
function head_(kind) {
  const cols = SPEC[kind][1].map((c) => c[1]);
  return ['ID'].concat(cols, NO_DELETE[kind] ? [] : ['已刪除'], ['更新時間', '版本']);
}
function sheet_(kind) {
  const ss = SpreadsheetApp.getActive(), name = SPEC[kind][0], want = head_(kind);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, want.length).setValues([want]).setFontWeight('bold');
    sh.setFrozenRows(1);
    const first = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
    if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
    return sh;
  }
  const w = Math.max(1, sh.getLastColumn());
  const cur = sh.getRange(1, 1, 1, w).getValues()[0].map(str_);
  const miss = want.filter((h) => cur.indexOf(h) < 0);
  if (miss.length) sh.getRange(1, cur.filter(Boolean).length + 1, 1, miss.length).setValues([miss]).setFontWeight('bold');
  return sh;
}
/** 讀分頁 → { sh, head:[標題], col:{標題:index}, rows:[[值]] } */
function table_(kind) {
  const sh = sheet_(kind), w = sh.getLastColumn();
  const head = sh.getRange(1, 1, 1, w).getValues()[0].map(str_);
  const col = {};
  head.forEach((h, i) => { if (h && !(h in col)) col[h] = i; });
  const n = sh.getLastRow() - 1;
  const rows = n > 0 ? sh.getRange(2, 1, n, w).getValues() : [];
  return { sh: sh, head: head, col: col, rows: rows, w: w };
}
function toObj_(kind, t, a) {
  const o = { id: str_(a[t.col['ID']]).trim() };
  SPEC[kind][1].forEach(([k, h, ty]) => {
    const v = h in t.col ? a[t.col[h]] : '';
    o[k] = ty === 'n' ? (v === '' || v == null ? (k === 'v' ? null : 0) : num_(v)) : ty === 'd' ? date_(v) : ty === 'b' ? yes_(v) : str_(v).trim();
  });
  if (!NO_DELETE[kind]) o.deleted = yes_(a[t.col['已刪除']]);
  o.at = num_(a[t.col['更新時間']]);
  o.ver = num_(a[t.col['版本']]);
  return o;
}
function toRow_(kind, t, o, ver) {
  const a = new Array(t.w).fill('');
  a[t.col['ID']] = str_(o.id);
  SPEC[kind][1].forEach(([k, h, ty]) => {
    if (!(h in t.col)) return;
    const v = o[k];
    a[t.col[h]] = ty === 'n' ? (v === '' || v == null ? '' : num_(v)) : ty === 'b' ? (v ? '是' : '') : str_(v);
  });
  if (!NO_DELETE[kind]) a[t.col['已刪除']] = o.deleted ? '是' : '';
  a[t.col['更新時間']] = num_(o.at);
  a[t.col['版本']] = ver;
  return a;
}
function write_(kind, t, rows) {
  const sh = t.sh, last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, t.w).clearContent();
  if (!rows.length) return;
  // 文字欄（含日期、發票號碼）存成純文字，避免被試算表轉成日期或數字
  SPEC[kind][1].forEach(([k, h, ty]) => { if (ty !== 'n' && h in t.col) sh.getRange(2, t.col[h] + 1, rows.length, 1).setNumberFormat('@'); });
  sh.getRange(2, t.col['ID'] + 1, rows.length, 1).setNumberFormat('@');
  sh.getRange(2, 1, rows.length, t.w).setValues(rows);
}

function doGet() {
  return ContentService.createTextOutput('公里及油資紀錄系統 雲端服務運作中');
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, err: '要求格式錯誤' }); }
  const p = props_();
  const stored = p.getProperty('PW_HASH');
  const pw = str_(req.pw);
  if (!pw) return json_({ ok: false, err: '請輸入密碼' });
  let claimed = false;
  if (!stored) {
    if (req.a !== 'ping') return json_({ ok: false, err: '雲端尚未設定密碼，請重新連線' });
    if (pw.length < 4) return json_({ ok: false, err: '密碼至少 4 個字' });
    p.setProperty('PW_HASH', hash_(pw));
    claimed = true;
  } else if (hash_(pw) !== stored) {
    return json_({ ok: false, err: '密碼錯誤', auth: true });
  }

  if (req.a === 'ping') {
    const counts = {};
    ['staff', 'trips', 'fuel', 'park'].forEach((k) => { const t = table_(k); counts[k] = t.rows.filter((a) => str_(a[t.col['ID']]) && !yes_(a[t.col['已刪除']])).length; });
    return json_({ ok: true, claimed: claimed, rev: rev_(), sheet: SpreadsheetApp.getActive().getUrl(), counts: counts });
  }
  if (req.a === 'rev') return json_({ ok: true, rev: rev_() });
  if (req.a === 'setpw') {
    const np = str_(req.newpw);
    if (np.length < 4) return json_({ ok: false, err: '新密碼至少 4 個字' });
    p.setProperty('PW_HASH', hash_(np));
    return json_({ ok: true });
  }
  if (req.a === 'sync') {
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try { return json_(sync_(req)); } finally { lock.releaseLock(); }
  }
  return json_({ ok: false, err: '未知的動作' });
}

function sync_(req) {
  const cur = rev_(), next = cur + 1;
  const ch = req.changes || {};
  let since = num_(req.since);
  if (since > cur) since = 0; // 試算表被重設過：全部重抓
  const out = {};
  let changed = false;
  KINDS.forEach((kind) => {
    const t = table_(kind), idx = {};
    t.rows.forEach((a, i) => { const id = str_(a[t.col['ID']]).trim(); if (id) idx[id] = i; });
    let dirty = false;
    (Array.isArray(ch[kind]) ? ch[kind] : []).forEach((o) => {
      if (!o || !str_(o.id)) return;
      const i = idx[str_(o.id)];
      if (i === undefined) { idx[str_(o.id)] = t.rows.length; t.rows.push(toRow_(kind, t, o, next)); dirty = true; return; }
      if (num_(o.at) > num_(t.rows[i][t.col['更新時間']])) { t.rows[i] = toRow_(kind, t, o, next); dirty = true; }
    });
    if (dirty) {
      let rows = t.rows.filter((a) => str_(a[t.col['ID']]).trim());
      if (kind === 'trips' || kind === 'fuel' || kind === 'park') { // 依日期排序，已刪除的放最後
        const dc = t.col[SPEC[kind][1][0][1]], del = t.col['已刪除'];
        rows = rows.slice().sort((x, y) => (yes_(x[del]) - yes_(y[del])) || (date_(x[dc]) < date_(y[dc]) ? -1 : date_(x[dc]) > date_(y[dc]) ? 1 : 0));
      }
      write_(kind, t, rows);
      t.rows = rows;
      changed = true;
    }
    out[kind] = t.rows.filter((a) => str_(a[t.col['ID']]).trim() && num_(a[t.col['版本']]) > since).map((a) => toObj_(kind, t, a));
  });
  if (changed) props_().setProperty('REV', String(next));
  return { ok: true, rev: changed ? next : cur, full: since === 0, sheet: SpreadsheetApp.getActive().getUrl(), data: out };
}

/** 在試算表上手動修改或新增時：補 ID、更新該列的更新時間與版本，App 下次同步就會拿到 */
function onEdit(e) {
  try {
    const sh = e.range.getSheet(), name = sh.getName();
    const kind = KINDS.filter((k) => SPEC[k][0] === name)[0];
    if (!kind) return;
    const r0 = Math.max(2, e.range.getRow()), r1 = e.range.getRow() + e.range.getNumRows() - 1;
    if (r1 < r0) return;
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const t = table_(kind), rev = rev_() + 1, now = Date.now();
      const vals = sh.getRange(r0, 1, r1 - r0 + 1, t.w).getValues();
      let any = false;
      vals.forEach((a) => {
        const has = a.some((v, i) => i !== t.col['ID'] && i !== t.col['更新時間'] && i !== t.col['版本'] && str_(v) !== '');
        if (!has) return;
        if (!str_(a[t.col['ID']]).trim()) a[t.col['ID']] = kind === 'conf' ? 'conf' : 's' + now.toString(36) + Math.random().toString(36).slice(2, 6);
        a[t.col['更新時間']] = now; a[t.col['版本']] = rev;
        any = true;
      });
      if (!any) return;
      sh.getRange(r0, 1, vals.length, t.w).setValues(vals);
      props_().setProperty('REV', String(rev));
    } finally { lock.releaseLock(); }
  } catch (err) {
    console.error(err);
  }
}

/** 在編輯器手動執行一次，完成授權並建立分頁 */
function setup() {
  KINDS.forEach(sheet_);
  Logger.log('完成：' + SpreadsheetApp.getActive().getUrl());
}
