# TrackMan Session Data — Guide for Claude

This file explains how James's TrackMan golf session data gets into Google Drive, what each file contains, and how to read it for reports and visuals.

## Accounts and locations

- **Development account:** `jameshahn.dev@gmail.com`. All building happens here: Apps Script, Drive files, and GitHub.
- **Session files folder:** [TrackMan Sessions](https://drive.google.com/drive/folders/1sxvBM-Mt9hL-v0nrOKB7dgV14FA7JsdW) in the jameshahn.dev Drive (folder id `1sxvBM-Mt9hL-v0nrOKB7dgV14FA7JsdW`). Read session data from this folder only.
- **Apps Script:** a standalone web app, deployed while signed in as jameshahn.dev@gmail.com (Execute as: Me, access: Anyone). It must run as the folder's owner or it can't save files.
- **Old locations (ignore):** earlier copies of the Oct 29 file were left in `!Golf` (crzysurf@gmail.com) and in the My Drive of mr.james.hahn@gmail.com. They're duplicates, not separate sessions.

## The pipeline

1. **TrackMan** (indoor launch monitor, Studio Golf - San Diego) records each practice session. Each session has a web report at `https://web-dynamic-reports.trackmangolf.com/?a=<ActivityId>&...`.
2. The report page has no HTML table. It's a React app that loads its data from TrackMan's API:
   `POST https://golf-player-activities.trackmangolf.com/api/reports/getactivityreport`
   with body `{"ActivityId":"<id>","Altitude":0,"Temperature":25,"BallType":"Premium"}`. It needs no login. The raw values are SI units (m/s, meters, degrees, rpm).
3. **Chrome extension "TrackMan AI Data Puller" (v3)**: when James is on a report page, the popup does two things:
   - **Extract Session Data** builds a text prompt (CSV per club, plus AVG and STDDEV rows) and copies it to the clipboard.
   - **Save to Sheet** converts the data to imperial units and Los Angeles local time, then POSTs it to a Google Apps Script web app.
4. **Apps Script web app** (standalone, deployed as James): it creates **one new Google Sheet per session** in the Drive folder `TrackMan Sessions` in the jameshahn.dev@gmail.com account (folder id `1sxvBM-Mt9hL-v0nrOKB7dgV14FA7JsdW`).
   - One file = one TrackMan session (one ActivityId).
   - If the same session is saved again, the script finds the existing file by ActivityId (stored in the file description and in the Session Info tab) and overwrites it. It never creates a duplicate.
   - Different sessions always get separate files, even the same club on the same day.

## File naming

`TrackMan <YYYY-MM-DD> <HH-MM> <Clubs>`

- `HH-MM` is the local (America/Los_Angeles) time of the first shot.
- `<Clubs>` is the clubs joined with `+` (e.g. `Driver+7 Iron`), or `Mixed` if more than 3.
- Example: `TrackMan 2026-10-29 09-13 Driver`.
- Don't rely on the name to identify a session. Use `activity_id` / `Session ID`.

## Tabs in every file (identical schema, schema_version 1)

### `Shots`: one row per shot, header in row 1

| Column | Meaning |
|---|---|
| Session ID | TrackMan ActivityId (unique per session) |
| Session Date | YYYY-MM-DD |
| Session Start | Local time of first shot |
| Local Time | Local time of this shot (America/Los_Angeles) |
| Location | Facility name |
| Club | e.g. Driver, 7 Iron |
| Shot ID | TrackMan's unique shot id (good dedupe key across files) |
| Shot # (club) | Order within that club in the session |
| Shot # (overall) | Order within the session, sorted by time |
| Club Speed (mph) | |
| Ball Speed (mph) | |
| Smash | Ball speed / club speed |
| Attack Angle (deg) | + = hitting up |
| Club Path (deg) | − = left (out-to-in for a righty), + = right (in-to-out) |
| Face Angle (deg) | Face relative to target at impact |
| Face to Path (deg) | Face minus path; main driver of curvature |
| Dynamic Loft (deg) | |
| Spin Loft (deg) | Dynamic loft minus attack angle |
| Launch Angle (deg) | Vertical |
| Launch Dir (deg) | Horizontal start direction |
| Spin Rate (rpm) | |
| Spin Axis (deg) | − = draw/hook tilt, + = fade/slice tilt |
| Height (yd) | Apex |
| Land Angle (deg) | |
| Carry (yd) | |
| Total (yd) | Carry + roll |
| Carry Side (yd) | Lateral at landing; − = left, + = right |
| Total Side (yd) | Lateral at rest |

Blank cells mean TrackMan didn't capture that value for the shot (common for club data on some shots). Treat them as missing, not zero.

### `Summary`: one row per club, plus an "All clubs" row when there's more than one

Shot count, then `Avg` and `SD` (sample std dev) for: Club Speed, Ball Speed, Smash, Attack Angle, Club Path, Face Angle, Launch Angle, Spin Rate, Carry, Total, Carry Side, Total Side.

### `Session Info`: key/value rows

`activity_id`, `session_date`, `session_start_local`, `timezone`, `location`, `player`, `clubs`, `shots`, `units`, `sign_convention`, `source_url`, `saved_at`, `schema_version`.

## Conventions

- **Player:** James Hahn, right-handed.
- **Units:** imperial (mph, yards, degrees, rpm). Converted from TrackMan SI: m/s × 2.23694 = mph, meters × 1.09361 = yards.
- **Sign convention:** negative path/face/direction/side/axis = left of target; positive = right.
- **Conditions:** not normalized; raw indoor data as measured.

## Suggested analysis

- Trend by club over time: combine `Shots` across files, group by `Club` and `Session Date`.
- Dispersion: scatter `Carry Side` vs `Carry` per club and session, plus ellipses or SD.
- Strike quality: Smash and Ball Speed vs Club Speed.
- Shape and start-line control: Club Path vs Face Angle, Face to Path vs Carry Side, Spin Axis distribution.
- Gapping: average carry per club from the most recent sessions.
- Consistency: SD of carry and carry side per club per session, and whether it gets better or worse.
- Flag outliers (mishits) such as smash < 1.30 for driver or very low launch, and report results with and without them.

## Files in this project

- `manifest.json`, `popup.html`, `popup.js`: the Chrome extension (load unpacked).
- `apps-script/Code.gs`: the Apps Script web app that creates the Sheets.
- `append_session.py`: a Python helper that builds the same file name, payload and tabs from a report URL (for testing or backfilling).
- `SETUP.md`: deploy and setup steps.

## First session on record

[TrackMan 2026-10-29 09-13 Driver](https://docs.google.com/spreadsheets/d/18fEJGtDEGK2tc6Q0LGgIrgLX75omzEJf3hpH7dGJ55s/edit): 30 driver shots at Studio Golf - San Diego, avg carry 187.4 yd, SD 30.0, avg club speed 92.5 mph, avg ball speed 130.2 mph.

## How to read many sessions at once

1. List every file in the TrackMan Sessions folder whose name starts with `TrackMan `.
2. For each file, read the `Shots` tab (row 1 is the header) and stack the rows together.
3. Remove duplicates by `Shot ID`, then group by `Session ID`, `Session Date` and `Club`.
4. Treat a single file as one session. Two files on the same date with the same club are two separate sessions, so don't merge them.

## Change log

- **2026-10-30:** v1 and v2 of the extension. v1 scraped the page and failed because the page has no table. v2 calls TrackMan's API directly and copies an AI prompt to the clipboard.
- **2026-12-17:** v3. Added Save to Sheet and the Apps Script web app. It first appended to one running Sheet, then switched to one Sheet per session with re-saves matched by ActivityId. Storage moved to the jameshahn.dev@gmail.com Drive folder TrackMan Sessions.
