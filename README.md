# trackman_activity_downloarder

Chrome extension (**TrackMan AI Data Puller**) that pulls shot data from a TrackMan dynamic report, copies an AI coaching prompt, and saves each session as its own Google Sheet in Drive.

- [SETUP.md](SETUP.md) — install the extension, deploy `apps-script/Code.gs`, and connect Save to Sheet.
- [CLAUDE.md](CLAUDE.md) — how session files are named, what each tab contains, and how to read the data.

`append_session.py` rebuilds the same sheet payload offline from a TrackMan report URL.
