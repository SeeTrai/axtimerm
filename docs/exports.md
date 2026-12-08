# Results exports

RM 3 exports an event's results three ways (phase 6, P6.6). They download from **Print and export** on the event page (`/c/<club>/events/<id>/results/print`), which also prints the results sheet. The CSV files and the HTML file need the `results.publish` permission (Club Admin, Event Admin or Time Keeper), because the results CSV holds club member numbers.

All files are UTF-8. The CSV files start with a byte order mark so Excel reads accents correctly, use commas and CRLF line ends, and quote cells as RFC 4180 says. A cell that would start like a spreadsheet formula (`=`, `+`, `-`, `@`) gets a leading apostrophe, so it shows as text instead of running.

Times are in seconds with three decimals (`45.123`, `61.000`), never minutes, so spreadsheets read them as numbers.

## Results CSV

`GET /api/v1/events/:id/export.csv?board=overall|pax|class&penaltyColumn=combined|separate`

This is rm's "Export CSV" (`/api/event/export/:id`). Each row is one driver. Every registered driver is included except an "UNKNOWN DRIVER" placeholder that never finished a run.

| Column | Contents |
|---|---|
| FirstName, LastName | As registered |
| MemberNumber | The club member number, when the entry is linked to a member who has one |
| CarNumber | |
| Car | Year, make, model and color, e.g. `2019 Mazda MX-5 (Red)` |
| Class | |
| Best | Best total time; `DNF` if the driver ran but has no clean run; empty with no runs |
| Best Indexed | Best PAX time; empty for FUN drivers and drivers without a time |
| ClassRank, IndexRank, OverallRank | Places; empty when the driver has none |
| Rookie | `yes` for a rookie |
| Run 1 … Run N | Each finished run in run order: `45.123 +2` (raw time and cones), `DNF`, `OFF` or `RERUN` |

With `penaltyColumn=separate`, each run has two columns: **Run N** (the raw time) and **Run N Pen** (cones, `DNF`, `OFF`, `RERUN`, or `RERUN 2` for a rerun with cones called).

`board` sets the row order: `overall` (default) and `pax` list placed drivers by place, then the rest by car number; `class` goes class group by class group (a PAX class groups its classes), each by class place.

**Differences from rm:** a missing value is an empty cell where rm wrote `-` (a cell starting with `-` would be defused as a formula); the file name is `<club>-<date>-<event>-<board>.csv`.

## All runs CSV

`GET /api/v1/events/:id/runs.csv`

Every finished run in run order, for checking the scoring by hand. New in RM 3.

| Column | Contents |
|---|---|
| Run | Event run number |
| DriverRun | The driver's own run number (empty for a rerun) |
| Session | |
| CarNumber, FirstName, LastName, Class | The driver |
| Raw | Raw time |
| Cones | Cones counted |
| Penalty | `DNF`, `OFF`, `RERUN` or empty |
| Total | Raw + cones × cone penalty, as scored; empty for a penalty run |
| PAX | Total × PAX index (rounded down to the millisecond), as scored |
| Split 1 … Split N | Split times, when the timer sent them |
| ConesByStation | Cones per station, e.g. `3:1 5:2` (`?` = station not given) |

## HTML results

`GET /api/v1/events/:id/export.html`

One self-contained page, with inline CSS, no scripts and no links, to email or upload to a club website. It replaces rm's "post results to AXti.me Cloud" until the online results service returns (Phase 10). It holds only what's on a public results sheet: no member numbers or contact details. Contents: event name, club, date and location; top times of the day; class results with every run (best run underlined), best, gap to first and to the driver ahead; PAX; overall; and when it was generated.

## Season standings CSV

`GET /api/v1/seasons/:id/standings.csv?board=class|pax|ladies|rookie&asOf=<eventId>`

One season board (phase-07 P7.3; replaces rm's leaderboard export), from the **CSV** button on the season standings page (`/c/<club>/seasons/<year>/standings`). Public, like the page: names, classes and points only. `board` defaults to `class`; `asOf` gives the standings as they were after that event. Same file rules as above. Points are plain numbers without trailing zeros (`10`, `97.5`, `987.654`). The file is named `<club>-<year>-<board>-standings.csv`.

| Column | Contents |
|---|---|
| Class | Class group (class board only) |
| Rank | Place in the class group or on the PAX board |
| Prior rank | Place after the previous counting event; empty for a driver new this event |
| Driver | Name at the driver's latest event on the board |
| Events | Counting events attended |
| Qualified | `yes` or `no` (fewer events than the season's events to qualify) |
| Total with drops | Points from the best N events (the season's maximum); this is what ranks |
| Total | Points from every event |
| `<date> <event name>` … | One column per counting event: the points earned there, empty if missed |
| Dropped | The events left out of the total with drops, `; `-separated |

