#!/usr/bin/env python3
"""Build the per-session Google Sheet contents for one TrackMan session.

Usage:
  python3 append_session.py <report URL | activity id> [--json cached_report.json] [--saved-at ISO]

Prints JSON: {"name": <file name>, "payload": {...extension payload...},
              "tabs": {"Shots": [[...]], "Summary": [[...]], "Session Info": [[...]]}}

Same columns, ordering and rounding as the extension (popup.js buildSessionPayload).
Shots are ordered by time. Std dev is the sample std dev (like Sheets STDEV).
"""
import argparse, json, math, sys, urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse, parse_qs
from zoneinfo import ZoneInfo

API = "https://golf-player-activities.trackmangolf.com/api/reports/getactivityreport"
TZ = ZoneInfo("America/Los_Angeles")
MS_TO_MPH, M_TO_YD = 2.23694, 1.09361

SHOTS_HEADER = [
    "Session ID", "Session Date", "Session Start", "Local Time", "Location", "Club", "Shot ID",
    "Shot # (club)", "Shot # (overall)",
    "Club Speed (mph)", "Ball Speed (mph)", "Smash", "Attack Angle (deg)", "Club Path (deg)", "Face Angle (deg)",
    "Face to Path (deg)", "Dynamic Loft (deg)", "Spin Loft (deg)", "Launch Angle (deg)", "Launch Dir (deg)",
    "Spin Rate (rpm)", "Spin Axis (deg)", "Height (yd)", "Land Angle (deg)", "Carry (yd)", "Total (yd)",
    "Carry Side (yd)", "Total Side (yd)"]
METRICS = [
    ("ClubSpeed", MS_TO_MPH, 1), ("BallSpeed", MS_TO_MPH, 1), ("SmashFactor", 1, 2),
    ("AttackAngle", 1, 1), ("ClubPath", 1, 1), ("FaceAngle", 1, 1), ("FaceToPath", 1, 1),
    ("DynamicLoft", 1, 1), ("SpinLoft", 1, 1), ("LaunchAngle", 1, 1), ("LaunchDirection", 1, 1),
    ("SpinRate", 1, 0), ("SpinAxis", 1, 1), ("MaxHeight", M_TO_YD, 1), ("LandingAngle", 1, 1),
    ("Carry", M_TO_YD, 1), ("Total", M_TO_YD, 1), ("CarrySide", M_TO_YD, 1), ("TotalSide", M_TO_YD, 1)]
SUMMARY_METRICS = ["Club Speed (mph)", "Ball Speed (mph)", "Smash", "Attack Angle (deg)", "Club Path (deg)",
                   "Face Angle (deg)", "Launch Angle (deg)", "Spin Rate (rpm)", "Carry (yd)", "Total (yd)",
                   "Carry Side (yd)", "Total Side (yd)"]
SUMMARY_HEADER = ["Session ID", "Session Date", "Club", "Shots"] + \
    [x for m in SUMMARY_METRICS for x in ("Avg " + m, "SD " + m)]


from decimal import Decimal, ROUND_HALF_UP

def rnd(v, d):
    # Round the double's exact value half away from zero, like JS Math.round in popup.js.
    q = Decimal(v).quantize(Decimal(1).scaleb(-d), rounding=ROUND_HALF_UP)
    return int(q) if d == 0 else float(q)


def la(t):
    return datetime.fromisoformat(t.replace("Z", "+00:00")).astimezone(TZ)


def activity_id(s):
    s = s.strip()
    if s.startswith("http"):
        q = parse_qs(urlparse(s).query)
        if "a" not in q:
            sys.exit("No activity id ('a' query param) in that URL")
        return q["a"][0]
    return s


def fetch(aid):
    body = json.dumps({"ActivityId": aid, "Altitude": 0, "Temperature": 25, "BallType": "Premium"}).encode()
    req = urllib.request.Request(API, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def build(report, aid, source_url):
    groups = report.get("Groups") or []
    venue = next((g.get("Name") for g in groups if "Facility" in (g.get("Kind") or "")), "") or \
        next((g.get("Name") for g in groups if g.get("Kind") == "Location"), "")
    sgs = report.get("StrokeGroups") or []
    sid = aid or (sgs[0].get("Id") if sgs else "") or report.get("Id") or ""
    player = ((sgs[0].get("Player") or {}).get("Name") if sgs else "") or ""
    shots = []
    for gi, g in enumerate(sgs):
        for si, s in enumerate(g.get("Strokes") or []):
            m = s.get("Measurement")
            if m:
                shots.append((s.get("Time") or m.get("Time") or "", gi, si, g, s, m))
    shots.sort(key=lambda x: (x[0], x[1], x[2]))
    session_date = (shots[0][3].get("Date") if shots else "") or (sgs[0].get("Date") if sgs else "")
    start = la(shots[0][0]).strftime("%Y-%m-%d %H:%M:%S") if shots and shots[0][0] else ""
    clubs, club_n, rows = [], {}, []
    for i, (t, gi, si, g, s, m) in enumerate(shots):
        club = s.get("Club") or g.get("Club") or "Unknown"
        if club not in clubs:
            clubs.append(club)
        club_n[club] = club_n.get(club, 0) + 1
        row = [sid, session_date, start, la(t).strftime("%H:%M:%S") if t else "", venue, club,
               s.get("Id") or m.get("Id") or "", club_n[club], i + 1]
        for k, mult, d in METRICS:
            v = m.get(k)
            row.append(rnd(v * mult, d) if isinstance(v, (int, float)) and not isinstance(v, bool) else "")
        rows.append(row)
    payload = {"activityId": sid, "sessionDate": session_date, "sessionStartLocal": start, "location": venue,
               "player": player, "clubs": clubs, "units": "imperial", "sourceUrl": source_url,
               "header": SHOTS_HEADER, "rows": rows}
    return payload


def file_name(p):
    hhmm = p["sessionStartLocal"][11:16].replace(":", "-") if p["sessionStartLocal"] else "00-00"
    clubs = "Mixed" if len(p["clubs"]) > 3 else "+".join(p["clubs"]) or "Unknown"
    return f"TrackMan {p['sessionDate']} {hhmm} {clubs}"


def summary(p):
    idx = {h: i for i, h in enumerate(SHOTS_HEADER)}
    out = [SUMMARY_HEADER]
    for club in p["clubs"] + ["All clubs"] if len(p["clubs"]) > 1 else p["clubs"]:
        rs = [r for r in p["rows"] if club == "All clubs" or r[idx["Club"]] == club]
        row = [p["activityId"], p["sessionDate"], club, len(rs)]
        for m in SUMMARY_METRICS:
            vals = [r[idx[m]] for r in rs if isinstance(r[idx[m]], (int, float))]
            d = 0 if m == "Spin Rate (rpm)" else (3 if m == "Smash" else 2)
            if vals:
                avg = sum(vals) / len(vals)
                row.append(rnd(avg, d))
                if len(vals) > 1:
                    sd = math.sqrt(sum((v - avg) ** 2 for v in vals) / (len(vals) - 1))
                    row.append(rnd(sd, d))
                else:
                    row.append("")
            else:
                row += ["", ""]
        out.append(row)
    return out


def info(p, saved_at):
    return [["Key", "Value"],
            ["activity_id", p["activityId"]],
            ["session_date", p["sessionDate"]],
            ["session_start_local", p["sessionStartLocal"]],
            ["timezone", "America/Los_Angeles"],
            ["location", p["location"]],
            ["player", p["player"]],
            ["clubs", ", ".join(p["clubs"])],
            ["shots", len(p["rows"])],
            ["units", "imperial (mph, yards, degrees, rpm)"],
            ["sign_convention", "negative path/face/direction/side = left of target, positive = right"],
            ["source_url", p["sourceUrl"]],
            ["saved_at", saved_at],
            ["schema_version", "1"]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("--json")
    ap.add_argument("--saved-at", default=datetime.now(TZ).isoformat(timespec="seconds"))
    a = ap.parse_args()
    aid = activity_id(a.source)
    report = json.load(open(a.json)) if a.json else fetch(aid)
    src = a.source if a.source.startswith("http") else f"https://web-dynamic-reports.trackmangolf.com/?a={aid}"
    p = build(report, aid, src)
    json.dump({"name": file_name(p), "payload": p,
               "tabs": {"Shots": [SHOTS_HEADER] + p["rows"], "Summary": summary(p), "Session Info": info(p, a.saved_at)}},
              sys.stdout)


if __name__ == "__main__":
    main()
