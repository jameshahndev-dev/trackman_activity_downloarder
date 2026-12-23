/**
 * TrackMan session saver - STANDALONE Apps Script web app.
 * Create it at https://script.google.com > New project (not from inside a Sheet).
 *
 * The extension POSTs JSON (Content-Type text/plain):
 *   { secret, activityId, sessionDate, sessionStartLocal, location, player,
 *     clubs: [...], units, sourceUrl, header: [...], rows: [[...], ...] }
 * rows are in SHOTS_HEADER order, one per shot, already imperial and in LA local time.
 *
 * For each request it creates ONE Google Sheet file for that session in your Drive folder FOLDER_NAME (created if missing),
 * named  "TrackMan <YYYY-MM-DD> <HH-MM> <Club[+Club...]>"  (HH-MM = local start time
 * of the first shot; "Mixed" when there are more than 3 clubs).
 * If a file for the same activityId already exists in the folder, its contents are
 * overwritten instead of creating a duplicate (the activityId is stored in the
 * file description, and also in the "Session Info" tab).
 *
 * Tabs in every file (identical schema):
 *   Shots        - one row per shot, frozen bold header
 *   Summary      - one row per club (plus "All clubs" when there is more than one)
 *   Session Info - key/value rows
 *
 * Returns JSON: { url, name, shots, status: "created" | "updated" }  or  { error }.
 */

// CHANGE THIS to your own secret, and enter the same value in the extension's settings.
const SHARED_SECRET = "CHANGE_ME";

// Sessions are saved to this folder in YOUR Drive. It is created on the first save if you do not have it.
const FOLDER_NAME = "TrackMan Sessions";
const TIMEZONE = "America/Los_Angeles";
const SCHEMA_VERSION = "1";

const SHOTS_HEADER = [
  "Session ID", "Session Date", "Session Start", "Local Time", "Location", "Club", "Shot ID",
  "Shot # (club)", "Shot # (overall)",
  "Club Speed (mph)", "Ball Speed (mph)", "Smash", "Attack Angle (deg)", "Club Path (deg)", "Face Angle (deg)",
  "Face to Path (deg)", "Dynamic Loft (deg)", "Spin Loft (deg)", "Launch Angle (deg)", "Launch Dir (deg)",
  "Spin Rate (rpm)", "Spin Axis (deg)", "Height (yd)", "Land Angle (deg)", "Carry (yd)", "Total (yd)",
  "Carry Side (yd)", "Total Side (yd)"
];

const SUMMARY_METRICS = ["Club Speed (mph)", "Ball Speed (mph)", "Smash", "Attack Angle (deg)", "Club Path (deg)",
  "Face Angle (deg)", "Launch Angle (deg)", "Spin Rate (rpm)", "Carry (yd)", "Total (yd)",
  "Carry Side (yd)", "Total Side (yd)"];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (!SHARED_SECRET || SHARED_SECRET === "CHANGE_ME" || body.secret !== SHARED_SECRET) {
      return json_({ error: "unauthorized" });
    }
    const activityId = String(body.activityId || "").trim();
    if (!activityId) return json_({ error: "missing activityId" });
    if (!Array.isArray(body.rows) || !body.rows.length) return json_({ error: "no shot rows" });

    // Normalize rows to the canonical header (accepts rows sent in the extension's header order).
    const sentHeader = Array.isArray(body.header) && body.header.length ? body.header : SHOTS_HEADER;
    const rows = body.rows.map(function (r) {
      return SHOTS_HEADER.map(function (h) {
        const i = sentHeader.indexOf(h);
        const v = i >= 0 && Array.isArray(r) ? r[i] : "";
        return v === null || v === undefined ? "" : v;
      });
    });

    const clubs = [];
    rows.forEach(function (r) {
      const c = String(r[5] || "Unknown");
      if (clubs.indexOf(c) < 0) clubs.push(c);
    });
    const sessionDate = String(body.sessionDate || rows[0][1] || "");
    const startLocal = String(body.sessionStartLocal || rows[0][2] || "");
    const name = fileName_(sessionDate, startLocal, clubs);

    const folder = getFolder_();
    let file = findExisting_(folder, activityId);
    let ss, status;
    if (file) {
      ss = SpreadsheetApp.openById(file.getId());
      status = "updated";
    } else {
      ss = SpreadsheetApp.create(name);
      file = DriveApp.getFileById(ss.getId());
      file.moveTo(folder);
      status = "created";
    }
    file.setName(name);
    file.setDescription(activityId);

    const session = {
      activityId: activityId,
      sessionDate: sessionDate,
      startLocal: startLocal,
      location: String(body.location || rows[0][4] || ""),
      player: String(body.player || ""),
      clubs: clubs,
      sourceUrl: String(body.sourceUrl || ("https://web-dynamic-reports.trackmangolf.com/?a=" + activityId)),
      savedAt: Utilities.formatDate(new Date(), TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX")
    };

    writeShots_(ss, rows);
    writeSummary_(ss, rows, clubs, session);
    writeInfo_(ss, rows, session);
    removeExtraTabs_(ss);
    SpreadsheetApp.flush();

    return json_({ url: ss.getUrl(), name: name, shots: rows.length, status: status });
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function doGet() {
  return json_({ ok: true, service: "TrackMan session saver", schema_version: SCHEMA_VERSION });
}

// Only folders you own, so a folder someone shared with you is never used.
function getFolder_() {
  const found = DriveApp.searchFolders("title = '" + FOLDER_NAME + "' and 'me' in owners and trashed = false");
  return found.hasNext() ? found.next() : DriveApp.createFolder(FOLDER_NAME);
}

function fileName_(date, startLocal, clubs) {
  const hhmm = startLocal.length >= 16 ? startLocal.substring(11, 16).replace(":", "-") : "00-00";
  const clubPart = clubs.length > 3 ? "Mixed" : (clubs.join("+") || "Unknown");
  return "TrackMan " + date + " " + hhmm + " " + clubPart;
}

function findExisting_(folder, activityId) {
  const files = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
  const candidates = [];
  while (files.hasNext()) {
    const f = files.next();
    if (f.isTrashed()) continue;
    if (String(f.getDescription() || "").trim() === activityId) return f;
    if (/^TrackMan /.test(f.getName())) candidates.push(f);
  }
  // Fallback for files without a description: look up activity_id in "Session Info".
  for (let i = 0; i < candidates.length; i++) {
    try {
      const sh = SpreadsheetApp.openById(candidates[i].getId()).getSheetByName("Session Info");
      if (!sh) continue;
      const vals = sh.getDataRange().getValues();
      for (let r = 0; r < vals.length; r++) {
        if (String(vals[r][0]).trim() === "activity_id" && String(vals[r][1]).trim() === activityId) {
          return candidates[i];
        }
      }
    } catch (ignore) {}
  }
  return null;
}

function getOrCreateTab_(ss, title, index) {
  let sh = ss.getSheetByName(title);
  if (!sh) sh = ss.insertSheet(title, index);
  sh.clear();
  sh.setFrozenRows(0);
  return sh;
}

function writeTable_(sh, values) {
  const width = values[0].length;
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  if (sh.getMaxRows() < values.length) sh.insertRowsAfter(sh.getMaxRows(), values.length - sh.getMaxRows());
  sh.getRange(1, 1, values.length, width).setValues(values);
  sh.getRange(1, 1, 1, width).setFontWeight("bold");
  sh.setFrozenRows(1);
  if (sh.getMaxColumns() > width) sh.deleteColumns(width + 1, sh.getMaxColumns() - width);
}

function writeShots_(ss, rows) {
  const sh = getOrCreateTab_(ss, "Shots", 0);
  // Keep IDs and times as text
  sh.getRange(1, 1, sh.getMaxRows(), 7).setNumberFormat("@");
  writeTable_(sh, [SHOTS_HEADER].concat(rows));
}

function round_(v, d) {
  const f = Math.pow(10, d);
  return Math.round(Math.abs(v) * f + 1e-9) / f * (v < 0 ? -1 : 1);
}

function writeSummary_(ss, rows, clubs, session) {
  const header = ["Session ID", "Session Date", "Club", "Shots"];
  SUMMARY_METRICS.forEach(function (m) { header.push("Avg " + m, "SD " + m); });
  const colOf = {};
  SHOTS_HEADER.forEach(function (h, i) { colOf[h] = i; });

  const groups = clubs.map(function (c) { return [c, rows.filter(function (r) { return String(r[5]) === c; })]; });
  if (clubs.length > 1) groups.push(["All clubs", rows]);

  const out = [header];
  groups.forEach(function (g) {
    const line = [session.activityId, session.sessionDate, g[0], g[1].length];
    SUMMARY_METRICS.forEach(function (m) {
      const vals = g[1].map(function (r) { return r[colOf[m]]; })
        .filter(function (v) { return typeof v === "number" && isFinite(v); });
      const d = m === "Spin Rate (rpm)" ? 0 : (m === "Smash" ? 3 : 2);
      if (!vals.length) { line.push("", ""); return; }
      const avg = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
      line.push(round_(avg, d));
      if (vals.length > 1) {
        const varr = vals.reduce(function (a, b) { return a + (b - avg) * (b - avg); }, 0) / (vals.length - 1);
        line.push(round_(Math.sqrt(varr), d));
      } else {
        line.push("");
      }
    });
    out.push(line);
  });
  const sh = getOrCreateTab_(ss, "Summary", 1);
  sh.getRange(1, 1, sh.getMaxRows(), 2).setNumberFormat("@");
  writeTable_(sh, out);
}

function writeInfo_(ss, rows, s) {
  const out = [
    ["Key", "Value"],
    ["activity_id", s.activityId],
    ["session_date", s.sessionDate],
    ["session_start_local", s.startLocal],
    ["timezone", TIMEZONE],
    ["location", s.location],
    ["player", s.player],
    ["clubs", s.clubs.join(", ")],
    ["shots", rows.length],
    ["units", "imperial (mph, yards, degrees, rpm)"],
    ["sign_convention", "negative path/face/direction/side = left of target, positive = right"],
    ["source_url", s.sourceUrl],
    ["saved_at", s.savedAt],
    ["schema_version", SCHEMA_VERSION]
  ];
  const sh = getOrCreateTab_(ss, "Session Info", 2);
  sh.getRange(1, 1, sh.getMaxRows(), 2).setNumberFormat("@");
  writeTable_(sh, out);
}

function removeExtraTabs_(ss) {
  const keep = ["Shots", "Summary", "Session Info"];
  ss.getSheets().forEach(function (sh) {
    if (keep.indexOf(sh.getName()) < 0 && ss.getSheets().length > keep.length) ss.deleteSheet(sh);
  });
  // Order tabs
  keep.forEach(function (name, i) {
    const sh = ss.getSheetByName(name);
    ss.setActiveSheet(sh);
    ss.moveActiveSheet(i + 1);
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
