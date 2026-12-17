# TrackMan AI Data Puller - setup

The extension has two buttons:

- **Extract Session Data** copies an AI coaching prompt for the open TrackMan report to your clipboard.
- **Save to Sheet** creates **one new Google Sheet file per session** in your Drive folder
  `TrackMan Sessions` (folder id `1sxvBM-Mt9hL-v0nrOKB7dgV14FA7JsdW`). Saving the same session again
  overwrites that session's file instead of making a duplicate.

Each session file is named `TrackMan <date> <HH-MM> <clubs>`, for example
`TrackMan 2026-10-29 09-13 Driver` (HH-MM is the Pacific start time of the first shot).
Clubs are joined with `+`, or written as `Mixed` if the session has more than 3 clubs.

Every file has the same three tabs:

| Tab | Contents |
|---|---|
| Shots | One row per shot, in time order. Columns: Session ID, Session Date, Session Start, Local Time, Location, Club, Shot ID, Shot # (club), Shot # (overall), then Club Speed (mph), Ball Speed (mph), Smash, Attack Angle, Club Path, Face Angle, Face to Path, Dynamic Loft, Spin Loft, Launch Angle, Launch Dir, Spin Rate (rpm), Spin Axis, Height (yd), Land Angle, Carry (yd), Total (yd), Carry Side (yd), Total Side (yd). |
| Summary | One row per club (plus "All clubs" if more than one club): shots, average and sample std dev of the key metrics. |
| Session Info | Key/value rows: activity_id, session_date, session_start_local, timezone, location, player, clubs, shots, units, sign_convention, source_url, saved_at, schema_version. |

Units are imperial; times are America/Los_Angeles. Missing measurements are blank cells.

## 1. Create the Apps Script web app (one time)

1. Go to https://script.google.com and click **New project** (a standalone script, not one opened from inside a Sheet).
2. Delete the sample code, paste the contents of `apps-script/Code.gs`, and save.
3. At the top of the script, change `const SHARED_SECRET = "CHANGE_ME";` to a secret of your own. Save again.
4. Click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
5. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
6. When Google asks, authorize the script. It needs permission to use Google Drive and Google Sheets,
   because it creates files and moves them into the folder. If you see "Google hasn't verified this app",
   click **Advanced**, then the link to go to the project.
7. Copy the **Web app URL**. It ends in `/exec`.

Deploy while signed in as **jameshahn.dev@gmail.com**, which owns the `TrackMan Sessions` folder.
Deploying from any other account will fail when the script tries to save into the folder.

If you edit Code.gs later, use **Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy**
so the same URL picks up the change.

## 2. Install or reload the extension

1. Unzip `trackman-ai-extractor.zip`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `trackman-ai-extractor` folder. If it was already installed,
   click the reload arrow on its card instead.

## 3. Connect the extension to the web app

1. Click the extension icon.
2. Open **Google Drive settings**, paste the Web App URL and the secret, and click **Save settings**.

## 4. Use it

1. Open a TrackMan report (`web-dynamic-reports.trackmangolf.com/?a=...`).
2. Click **Save to Sheet**. The popup shows whether the file was created or updated, its name,
   and an **Open in Google Sheets** link.

## Helper script

`append_session.py` builds the same contents offline, which is useful for checking a session:

```
python3 append_session.py "<TrackMan report URL>"
```

It prints the file name, the payload the extension would send, and the three tabs.
