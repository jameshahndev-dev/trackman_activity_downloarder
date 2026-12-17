// TrackMan dynamic reports load their data from this API (the page itself has no HTML table).
const API = "https://golf-player-activities.trackmangolf.com/api/reports";

const MS_TO_MPH = 2.23694, MS_TO_KMH = 3.6, M_TO_YD = 1.09361;

let statusEl, textarea, unitsEl;
const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg; };
if (typeof document !== "undefined") {
  statusEl = document.getElementById("status");
  textarea = document.getElementById("outputPrompt");
  unitsEl = document.getElementById("units");
  
  chrome.storage.local.get("units", ({ units }) => { if (units) unitsEl.value = units; });
  unitsEl.addEventListener("change", () => chrome.storage.local.set({ units: unitsEl.value }));
}

// API values are SI: speeds m/s, distances/heights m, angles deg, spin rpm.
function columns(units) {
  const imp = units === "imperial";
  const spd = (v) => v * (imp ? MS_TO_MPH : MS_TO_KMH);
  const dist = (v) => v * (imp ? M_TO_YD : 1);
  const sU = imp ? "mph" : "km/h", dU = imp ? "yd" : "m";
  return [
    ["ClubSpeed", `Club Speed (${sU})`, spd, 1],
    ["BallSpeed", `Ball Speed (${sU})`, spd, 1],
    ["SmashFactor", "Smash", (v) => v, 2],
    ["AttackAngle", "Attack Angle (deg)", (v) => v, 1],
    ["ClubPath", "Club Path (deg)", (v) => v, 1],
    ["FaceAngle", "Face Angle (deg)", (v) => v, 1],
    ["FaceToPath", "Face to Path (deg)", (v) => v, 1],
    ["DynamicLoft", "Dynamic Loft (deg)", (v) => v, 1],
    ["SpinLoft", "Spin Loft (deg)", (v) => v, 1],
    ["LaunchAngle", "Launch Angle (deg)", (v) => v, 1],
    ["LaunchDirection", "Launch Dir (deg)", (v) => v, 1],
    ["SpinRate", "Spin Rate (rpm)", (v) => v, 0],
    ["SpinAxis", "Spin Axis (deg)", (v) => v, 1],
    ["MaxHeight", `Height (${dU})`, dist, 1],
    ["LandingAngle", "Land Angle (deg)", (v) => v, 1],
    ["Carry", `Carry (${dU})`, dist, 1],
    ["Total", `Total (${dU})`, dist, 1],
    ["CarrySide", `Carry Side (${dU})`, dist, 1],
    ["TotalSide", `Total Side (${dU})`, dist, 1]
  ];
}

function idsFromUrl(url) {
  const p = new URL(url).searchParams;
  return { activityId: p.get("a"), reportId: p.get("r") || p.get("reportId") };
}

async function fetchReport({ activityId, reportId }) {
  const body = { Altitude: 0, Temperature: 25, BallType: "Premium" };
  let endpoint;
  if (activityId) { endpoint = "getactivityreport"; body.ActivityId = activityId; }
  else { endpoint = "getreport"; body.ReportId = reportId; }
  const res = await fetch(`${API}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`TrackMan returned ${res.status}`);
  return res.json();
}

const fmt = (v, d) => (typeof v === "number" && isFinite(v) ? v.toFixed(d) : "");
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };

function buildPrompt(report, units) {
  const cols = columns(units);
  const groups = report.StrokeGroups || [];
  const player = groups[0]?.Player?.Name;
  const venue = (report.Groups || []).find((g) => /Facility/.test(g.Kind))?.Name;
  const date = groups[0]?.Date;

  let out = "Act as an elite data-driven golf instructor. Analyze the following raw TrackMan session data and identify patterns, swing flaws, and inconsistencies. ";
  out += "Group findings by club, call out the biggest lever for improvement, and suggest specific drills.\n\n";
  out += "SESSION:\n";
  if (player) out += `Player: ${player}\n`;
  if (date) out += `Date: ${date}\n`;
  if (venue) out += `Location: ${venue}\n`;
  const dex = groups[0]?.Strokes?.[0]?.Measurement?.PlayerDexterity;
  if (dex) out += `Handedness: ${dex}\n`;
  out += "Sign convention: negative path/face/direction/side = left of target, positive = right.\n\n";

  let total = 0;
  for (const g of groups) {
    const strokes = (g.Strokes || []).map((s) => s.Measurement).filter(Boolean);
    if (!strokes.length) continue;
    // Drop columns this group has no data for
    const used = cols.filter(([k]) => strokes.some((m) => typeof m[k] === "number"));
    out += `CLUB: ${g.Club || "Unknown"} (${strokes.length} shots)\n`;
    out += ["Shot#", ...used.map((c) => c[1])].join(",") + "\n";
    strokes.forEach((m, i) => {
      out += [i + 1, ...used.map(([k, , conv, d]) => (typeof m[k] === "number" ? fmt(conv(m[k]), d) : ""))].join(",") + "\n";
    });
    // Averages + consistency so the AI doesn't have to compute them
    const stat = (fn) => used.map(([k, , conv, d]) => {
      const vals = strokes.map((m) => m[k]).filter((v) => typeof v === "number").map(conv);
      return vals.length ? fmt(fn(vals), d) : "";
    });
    out += ["AVG", ...stat(mean)].join(",") + "\n";
    out += ["STDDEV", ...stat(sd)].join(",") + "\n\n";
    total += strokes.length;
  }
  return { prompt: out, total };
}
if (typeof document !== "undefined") {
  
  document.getElementById("pullBtn").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !tab.url.includes("trackmangolf.com")) {
      setStatus("Open a TrackMan report (web-dynamic-reports.trackmangolf.com) first.");
      return;
    }
    const ids = idsFromUrl(tab.url);
    if (!ids.activityId && !ids.reportId) {
      setStatus("Couldn't find a report ID in this page's URL. Open the full report link.");
      return;
    }
  
    setStatus("Pulling shots from TrackMan...");
    try {
      const report = await fetchReport(ids);
      const { prompt, total } = buildPrompt(report, unitsEl.value);
      if (!total) { setStatus("This report has no shots in it."); return; }
      textarea.value = prompt;
      textarea.style.display = "block";
      try {
        await navigator.clipboard.writeText(prompt);
        setStatus(`Copied ${total} shots to your clipboard. Paste into your AI.`);
      } catch {
        textarea.select();
        setStatus(`Pulled ${total} shots. Copy from the box below.`);
      }
    } catch (e) {
      setStatus("Couldn't pull the data: " + e.message);
    }
  });
}
// ---------------------------------------------------------------------------
// Save to Sheet: builds one session payload (always imperial, America/Los_Angeles
// local time) and POSTs it to the standalone Apps Script web app, which creates
// (or overwrites) one Google Sheet file per session in the TrackMan folder.
// ---------------------------------------------------------------------------
const SHOTS_HEADER = [
  "Session ID", "Session Date", "Session Start", "Local Time", "Location", "Club", "Shot ID",
  "Shot # (club)", "Shot # (overall)",
  "Club Speed (mph)", "Ball Speed (mph)", "Smash", "Attack Angle (deg)", "Club Path (deg)", "Face Angle (deg)",
  "Face to Path (deg)", "Dynamic Loft (deg)", "Spin Loft (deg)", "Launch Angle (deg)", "Launch Dir (deg)",
  "Spin Rate (rpm)", "Spin Axis (deg)", "Height (yd)", "Land Angle (deg)", "Carry (yd)", "Total (yd)",
  "Carry Side (yd)", "Total Side (yd)"
];

const SHEET_METRICS = [
  ["ClubSpeed", (v) => v * MS_TO_MPH, 1],
  ["BallSpeed", (v) => v * MS_TO_MPH, 1],
  ["SmashFactor", (v) => v, 2],
  ["AttackAngle", (v) => v, 1],
  ["ClubPath", (v) => v, 1],
  ["FaceAngle", (v) => v, 1],
  ["FaceToPath", (v) => v, 1],
  ["DynamicLoft", (v) => v, 1],
  ["SpinLoft", (v) => v, 1],
  ["LaunchAngle", (v) => v, 1],
  ["LaunchDirection", (v) => v, 1],
  ["SpinRate", (v) => v, 0],
  ["SpinAxis", (v) => v, 1],
  ["MaxHeight", (v) => v * M_TO_YD, 1],
  ["LandingAngle", (v) => v, 1],
  ["Carry", (v) => v * M_TO_YD, 1],
  ["Total", (v) => v * M_TO_YD, 1],
  ["CarrySide", (v) => v * M_TO_YD, 1],
  ["TotalSide", (v) => v * M_TO_YD, 1]
];

// Round half away from zero (same as the Python seeding script).
function roundTo(v, d) {
  const f = 10 ** d;
  const r = Math.sign(v) * Math.round(Math.abs(v) * f + Number.EPSILON * Math.abs(v) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

// "YYYY-MM-DD HH:MM:SS" in America/Los_Angeles.
function laStamp(t) {
  if (!t) return "";
  const dt = new Date(t);
  if (isNaN(dt)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(dt);
  const get = (k) => parts.find((p) => p.type === k)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

function buildSessionPayload(report, activityId, sourceUrl) {
  const groups = report.Groups || [];
  const venue = groups.find((g) => /Facility/.test(g.Kind || ""))?.Name
    || groups.find((g) => g.Kind === "Location")?.Name || "";
  const sgs = report.StrokeGroups || [];
  const sid = activityId || sgs[0]?.Id || report.Id || "";
  const player = sgs[0]?.Player?.Name || "";

  // Collect shots, ordered by time so numbering follows the order they were hit.
  const shots = [];
  sgs.forEach((g, gi) => (g.Strokes || []).forEach((s, si) => {
    const m = s.Measurement;
    if (!m) return;
    shots.push({ g, s, m, t: s.Time || m.Time || "", gi, si });
  }));
  shots.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.gi - b.gi || a.si - b.si));

  const first = shots[0];
  const sessionDate = first?.g.Date || sgs[0]?.Date || (first?.t ? laStamp(first.t).slice(0, 10) : "");
  const sessionStartLocal = first ? laStamp(first.t) : "";

  const clubs = [];
  const clubCount = {};
  const rows = shots.map((x, i) => {
    const club = x.s.Club || x.g.Club || "Unknown";
    if (!clubs.includes(club)) clubs.push(club);
    clubCount[club] = (clubCount[club] || 0) + 1;
    const row = [
      sid, sessionDate, sessionStartLocal, laStamp(x.t).slice(11), venue, club,
      x.s.Id || x.m.Id || "", clubCount[club], i + 1
    ];
    for (const [k, conv, d] of SHEET_METRICS) {
      const v = x.m[k];
      row.push(typeof v === "number" && isFinite(v) ? roundTo(conv(v), d) : "");
    }
    return row;
  });

  return {
    activityId: sid,
    sessionDate,
    sessionStartLocal,
    location: venue,
    player,
    clubs,
    units: "imperial",
    sourceUrl: sourceUrl || "",
    header: SHOTS_HEADER,
    rows
  };
}

async function postSession(url, secret, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" }, // avoids CORS preflight
    body: JSON.stringify({ secret, ...payload }),
    redirect: "follow"
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`Unexpected response from the web app (HTTP ${res.status}). Check the Web App URL and that access is set to Anyone.`); }
  if (json.error === "unauthorized") throw new Error("The secret was rejected. Check the secret in the extension and in Code.gs.");
  if (json.error) throw new Error("Apps Script error: " + json.error);
  return json;
}

if (typeof document !== "undefined") {
  const settingsEl = document.getElementById("settings");
  const sheetUrlEl = document.getElementById("sheetUrl");
  const sheetSecretEl = document.getElementById("sheetSecret");

  chrome.storage.local.get(["sheetUrl", "sheetSecret"], ({ sheetUrl, sheetSecret }) => {
    if (sheetUrl) sheetUrlEl.value = sheetUrl;
    if (sheetSecret) sheetSecretEl.value = sheetSecret;
    if (!sheetUrl || !sheetSecret) settingsEl.open = true;
  });

  document.getElementById("saveSettings").addEventListener("click", () => {
    const sheetUrl = sheetUrlEl.value.trim();
    const sheetSecret = sheetSecretEl.value.trim();
    chrome.storage.local.set({ sheetUrl, sheetSecret }, () => setStatus("Sheet settings saved."));
  });

  const showResult = (text, linkUrl, linkText) => {
    statusEl.textContent = text;
    if (linkUrl) {
      statusEl.appendChild(document.createElement("br"));
      const a = document.createElement("a");
      a.href = linkUrl;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = linkText || linkUrl;
      statusEl.appendChild(a);
    }
  };

  document.getElementById("saveBtn").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !tab.url.includes("trackmangolf.com")) {
      setStatus("Open a TrackMan report (web-dynamic-reports.trackmangolf.com) first.");
      return;
    }
    const ids = idsFromUrl(tab.url);
    if (!ids.activityId && !ids.reportId) {
      setStatus("Couldn't find a report ID in this page's URL. Open the full report link.");
      return;
    }
    const { sheetUrl, sheetSecret } = await chrome.storage.local.get(["sheetUrl", "sheetSecret"]);
    if (!sheetUrl || !sheetSecret) {
      settingsEl.open = true;
      setStatus("Enter the Web App URL and secret under Google Drive settings first.");
      return;
    }
    const saveBtn = document.getElementById("saveBtn");
    saveBtn.disabled = true;
    setStatus("Pulling shots from TrackMan...");
    try {
      const report = await fetchReport(ids);
      const payload = buildSessionPayload(report, ids.activityId, tab.url);
      if (!payload.rows.length) { setStatus("This report has no shots in it."); return; }
      setStatus(`Saving ${payload.rows.length} shots to Google Drive...`);
      const result = await postSession(sheetUrl, sheetSecret, payload);
      showResult(`${result.status === "updated" ? "Updated" : "Created"} "${result.name}" (${result.shots} shots).`, result.url, "Open in Google Sheets");
    } catch (e) {
      setStatus("Couldn't save to Drive: " + e.message);
    } finally {
      saveBtn.disabled = false;
    }
  });
}

// Exported for node tests only.
if (typeof module !== "undefined" && module.exports) module.exports = { buildSessionPayload, SHOTS_HEADER };
