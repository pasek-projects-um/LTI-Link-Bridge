# LTI Link Bridge full code audit, 2026-12-23

## Summary

This audit covers `main` at commit `3dea15c` (December 18): all source, migrations, tests, scripts, workflows and documents, and the twelve old branches. The code was run against its local simulator. It was also compared with Canvas's own published source, using the newest copy available here, dated April 30, 2026.

**What is in good shape:** The security core is careful. Signatures, issuer, audience, nonce, deployment and replay are all checked, and a launch is recorded before the student is sent on. Destinations must be on an approved list, spreadsheet formulas are neutralized in exports, and no secrets are in the repository or its history. `npm audit` reports no known problems, and all 67 tests that could run here passed. The documents are honest about what has not been tested.

**Where the risk is:** The bridge has only met its own simulator, and the simulator behaves differently from Canvas in the places that matter most. Three problems would each have stopped the planned Canvas test: adding an activity, opening the dashboard, and opening an embedded activity in Chrome. A fourth breaks a promise made to ITS, because Canvas teaching assistants would have had full instructor access.

Every finding marked **Fixed** is corrected in pull request #15. File and line numbers refer to the audited commit, before those changes. Nothing is deployed, so no real records were ever exposed to any of these.

### Fix first

| Rank | Finding | Severity | Where | Status |
|---|---|---|---|---|
| 1 | C1. Canvas never receives a new activity | Critical | `src/index.ts:518-537` | Fixed |
| 2 | C2. Launches that open in a new tab always fail | Critical | `src/platform-storage.ts:9-11` | Fixed |
| 3 | C3. Chrome blocks embedded activities on other websites | Critical | `src/index.ts:57`, `516` | Fixed, tested in Chromium and WebKit |
| 4 | H1. Teaching assistants get instructor access | High | `src/index.ts:84` | Fixed; the instructor can allow it |
| 5 | H2. The identity export can't show who a student is | High | `src/index.ts:468`, `src/canvas-config.ts:13` | Optional setting added, off |
| 6 | H3. The dashboard's date filter always crashes | High | `src/index.ts:603` | Fixed |
| 7 | H4. Changing an assignment's activity locks everyone out | High | `src/index.ts:399-409` | Fixed |
| 8 | H5. Copied courses don't work | High | `src/index.ts:401-403` | Explained to users; reuse is undecided |
| 9 | H6. Scheduled deletion falls behind and can stop | High | `src/retention.ts:30-80` | Fixed |
| 10 | H7. Instructor test visits count as students | High | `src/launch-recording.ts:79-123` | Fixed |
| 11 | H8. Two protections can be off without anyone noticing | High | `src/index.ts:179`, `197`; `scripts/preflight.mjs` | Fixed |

## Critical findings

### C1. Canvas never receives a new activity

- **What goes wrong:** The link builder opened in a separate tab, and the signed answer was sent from there. Canvas's return page passes the answer to the window that opened it or the frame around it. The bridge's tab has neither, so Canvas would show "Retrieving content" forever and no assignment or module link would be created. The simulator accepted the answer from anywhere, so the tests passed.
- **Fix:** The builder, the save and the return now happen inside the Canvas dialog. The builder needs no cookie: a one-use secret issued to the verified instructor authorizes the save. The Canvas return address no longer travels through the browser's address bar.
- **Canvas source:** `ui/features/deep_linking_response/react/DeepLinkingResponse.tsx` (`window.opener || window.parent`).

### C2. Launches that open in a new tab always fail

- **What goes wrong:** Canvas offers its browser storage on every web launch, including those it opens in a new tab. The bridge then required that storage, but it looks for it in the frame around the page, and a new tab has none. The bridge's own setup file tells Canvas to open the course dashboard in a new tab, so the dashboard could never open. The error told people to reopen in a full window, which they already had.
- **Fix:** Each launch now also gets a cookie, and either proof is enough. A new tab uses the cookie at once. An embedded page uses storage when cookies are blocked. A launch with neither is still refused.
- **Canvas source:** `app/models/lti/lti_advantage_adapter.rb` (`login_request`).

### C3. Chrome blocks embedded activities on other websites

- **What goes wrong:** After an embedded launch, the bridge submits a form to itself and then redirects to the activity. The page allows forms to go only to the bridge and to Canvas, and Chrome applies that rule to redirects too. Real activities live elsewhere, so students would see nothing open. The simulator's activity is on the same address as its Canvas, which hid the problem.
- **Fix:** The bridge now opens the activity from a small page of its own instead of a redirect. The simulator has an activity on a separate address, and a new browser test covers it.
- **How sure:** [Mozilla documents Chrome's behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action). The original code was not seen failing, but the corrected launch passes in Chromium and WebKit on GitHub.

## High findings

### H1. Teaching assistants get instructor access

- **What goes wrong:** Canvas describes a teaching assistant with two roles, TeachingAssistant and Instructor. The bridge looked only for Instructor. In the restricted pilot, teaching assistants would have opened the dashboard and downloaded the student identity mapping, although four documents, two of them for ITS, say that they can't.
- **Fix:** Teaching assistants are recognized and kept out, unless the course's instructor lets them in with a new course setting. It is off at first, includes the identity export, and ends their access at once when turned off. Someone who is both a teacher and a teaching assistant in the same course counts as an assistant. This applies in the pilot and in the full version, which used to let every assistant in.
- **Canvas source:** `lib/lti/substitutions_helper.rb` (`TaEnrollment`).

### H2. The identity export can't show who a student is

- **What goes wrong:** In the pilot, the export links each pseudonym only to Canvas's internal LTI ID. Names and emails are left out on purpose, and Canvas doesn't show that ID to instructors. An instructor could follow one student across visits, but not match results to the roster or gradebook, which is the purpose stated to ITS. The manual sections page has the same problem.
- **Fix:** A new course setting keeps Canvas's numeric user ID (`$Canvas.user.id`) in the identity export. Instructors see that number in student page addresses and, as far as I know, in the ID column of the gradebook export. It is never sent to an activity, and turning the setting off deletes the IDs kept. The setting works only if the installation also asks Canvas for the ID, which is off, so nothing changes in the pilot until both are turned on and the Canvas key is updated. That should be agreed with ITS first.

### H3. The dashboard's date filter always crashes

- **What goes wrong:** Any From or Until date ended in a server error, because the query used a column that the click history doesn't have. In the CSV exports, "until 2026-12-31" silently left out all of December 31, and a mistyped date gave wrong results without a warning.
- **Fix:** The query is corrected, a date covers its whole UTC day, and anything that isn't a date is refused with an example.

### H4. Changing an assignment's activity locks everyone out

- **What goes wrong:** Canvas keeps an assignment's internal ID when an instructor picks a different activity for it. The bridge treated the change as an attack and refused every launch, for students and instructor alike, with no way to repair it.
- **Fix:** The first instructor visit confirms the change and is written to the audit log. A student's launch still can't move anything, and students are told what to ask for.

### H5. Copied courses don't work

- **What goes wrong:** Copying last term's course copies the links, but each activity belongs to the course where it was created. Every copied link was refused with "Resource link has no authorized destination".
- **Done:** Students and instructors now get a message that explains it and says what to do.
- **Undecided:** Letting an instructor bring the activity into the new course with one button is the most useful next feature. It means that settings from one course can be read in another, so it needs a deliberate decision.

### H6. Scheduled deletion falls behind and can stop

- **What goes wrong:** Each nightly run deleted at most 300 launches. A few large classes create more than that per day, so old records would pile up past the promised date. One closed class session with recent code attempts caused a database error that skipped everything after it, including identities. Two kinds of record were never deleted: instructor access records, and Canvas IDs of students whose launch was refused.
- **Fix:** Each stage now repeats until it is done or reaches a much higher limit. A failing stage no longer stops the others, and the job logs counts and anything unfinished. Both missing kinds are covered. The README used to say that instructor records are kept; it now says that they are deleted after the identity period.

### H7. Instructor test visits count as students

- **What goes wrong:** Visits by instructors, teaching assistants and Canvas's Student View were stored exactly like student visits. They inflated the student counts, and nothing in the CSV files allowed removing them.
- **Fix:** Each launch now records who opened it, from Canvas's signed roles. The dashboard and CSV files show it, and only students are counted as students.

### H8. Two protections can be off without anyone noticing

- **What goes wrong:** The check that a launch returns to the browser that started it was on only in the pilot, although the README said it always applied. Also, writing `RESTRICTED_PILOT: 1` without quotation marks turned every pilot restriction off, and the setup check still passed.
- **Fix:** The browser check is always on for a hosted site. A switch that isn't exactly `"0"` or `"1"` now stops the service and fails the setup check.

## Medium findings

| Finding | Where | Status |
|---|---|---|
| M1. If the bridge failed just before sending a student on, a one-visit activity was used up anyway | `src/launch-recording.ts:73-77`, `149` | Fixed |
| M2. An unexpected error in most pages skipped the error page, its reference number and its log entry; failed database writes were not logged | `src/index.ts:953-961`, `490`, `512` | Fixed |
| M3. Only the identity export was audited, although the documents say that exports are; creating a link left no trace | `src/index.ts:653` | Fixed |
| M4. The activity-attempt ID is always sent, and with "reopen the same generation" it identifies a returning student even if every field is off. ITS was told that only selected fields are sent | `src/index.ts:505` | Documents and builder corrected |
| M5. A mistake in the link builder lost everything typed, and the builder expired after 10 minutes. Two clicks on Save could create two activities | `src/index.ts:528`, `893` | Fixed |
| M6. Opening a second course signed the first one out | `src/index.ts:30` | Fixed |
| M7. Someone removed as an instructor kept access for up to four hours | `src/index.ts` (`authorize`) | Fixed when they next open an activity; otherwise the time limit still applies |
| M8. Survey participation codes were missing from the identity export | `src/launch-recording.ts:100-104` | Fixed |
| M9. Changing the institution's name in the registration gives every student a new code | `src/index.ts:414` | Warning added to the runbook |
| M10. The sign-in address writes a database row for anyone who calls it, with no limit | `src/index.ts:168` | Open: needs a Cloudflare rate limit |
| M11. An instructor can't edit, pause or retire an activity, or give a student another try | (missing) | Open |

## Smaller findings

**Fixed**

- Launches that never reached the student were counted as successful.
- The pilot dashboard linked to pages that the pilot blocks.
- A name that Canvas released later was never saved (full version only).
- The helper for activity websites ignored the attempt, class session and participation codes.
- The automated checks ran with broader GitHub permissions than they need.

**Open**

- `/health` says "ok" even when the database is down.
- The sections page lists at most 500 students, with no next page.
- An export that fails halfway still looks like a finished download.
- GitHub's workflow steps are pinned to a version name, not an exact commit.
- `resumableSession` in `src/live-sessions.ts` is never used.

## The December 3 audit

[ITS-PRE-REVIEW-AUDIT.md](../ITS-PRE-REVIEW-AUDIT.md) is marked as historical, and most of its findings are resolved. These still hold: the Canvas REST lookup is unproven (item 2), hosting and data approvals are open (3, 4), one-visit activities have no reset (14), and no load test has been run (17). Its item 5 asked who really receives instructor access. H1 is the answer. Its item 16, on retention, was only partly resolved, and H6 completes it.

## Useful features that are missing

1. **Reuse after a course copy** (H5).
2. **Edit, pause and retire an activity** (M11). Pausing would also be the quickest response if an activity website had a problem.
3. **Another try for a student** whose one visit was used up.
4. **A readiness check** that includes the database, for monitoring.

## What was changed, and how it was checked

The changes are one set of improvements on top of `3dea15c`: 37 files, including two database migrations (`0016` and `0017`).

- **Passed here:** 35 unit tests, 56 simulator tests, 5 restricted-pilot tests, the type check, and trial builds of both demonstration Workers. The new simulator tests were also run on the original code, where they fail, so they do catch these problems.
- **Passed on GitHub:** all of the above again, and 11 tests in Chromium and WebKit, which cover C1, C2 and C3.
- **Not possible without ITS:** a real Canvas launch, Safari and Canvas mobile. The Canvas findings come from reading its source.

ITS documents that changed, because the code showed they were wrong or incomplete: the feasibility handoff, the security and data-flow worksheet, the pilot runbook, the integration worksheet and the Canvas installation guide. The changes cover what is sent to an activity, what the identity export can show, the two course settings (teaching assistants and the numeric user ID), what is audited, and how launches and Deep Linking work.
