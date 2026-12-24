# Project status and documentation map

**Reviewed December 12, 2026.** On review, **zero pull requests were open**; PRs #10, #12 and #13 have been squash-merged to `main`. GitHub Actions CI and Local LTI Integration passed on main `a4b72b8`. The open [product requirements (#2)](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/2) and [ITS release gates (#11)](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/11) are intentional and **not evidence of unmerged pull requests**. Old feature branches may remain as historical refs even after their PRs were squash-merged.

**December 23, 2026:** a full code review compared the bridge with Canvas's published source. It corrected Deep Linking, new-tab launches, embedded launches to outside activities, teaching-assistant access and scheduled deletion. These corrections are tested in the simulator only; the browser tests for them run in CI. No real Canvas launch has taken place.

**What is implemented:** A Cloudflare Worker + D1 service that authenticates Canvas-style LTI 1.3 launches, forwards instructor-selected keyed pseudonyms to allowlisted HTTPS destinations, durably records accepted launches and attempted clicks, signs Deep Linking responses, and offers course-scoped instructor dashboards and CSVs. The signed simulator and browser tests exercise that behavior locally. An optional isolated HTTPS demo *package* exists but is **not actually hosted**.

**What is not established:** Any approved Cloudflare deployment, functioning public demo URL, actual Canvas registration/launch, real Safari or Canvas mobile validation, manual accessibility certification, formal HECVAT/VPAT, university security approval, or permission to process real student records. Do not tell ITS these have occurred.

## Read this repository by role

| Audience | Canonical starting document |
| --- | --- |
| ITS first contact | [ITS-FEASIBILITY-HANDOFF.md](../ITS-FEASIBILITY-HANDOFF.md) |
| Instructor/student usage | [README.md](../README.md) |
| Accurate feature status and pilot limitations | [FEATURES.md](FEATURES.md) |
| Developer architecture, trust boundaries, flows | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Host operator installing actual Canvas pilot | [ITS-PILOT-RUNBOOK.md](../ITS-PILOT-RUNBOOK.md) |
| Host operator installing **separate synthetic** public review demo | [ITS-HOSTED-DEMO.md](../ITS-HOSTED-DEMO.md) |
| Privacy, FERPA-relevant data, security | [ITS-SECURITY-DATA-FLOW.md](../ITS-SECURITY-DATA-FLOW.md) and [ITS-OPERATIONS-AND-REVIEW.md](../ITS-OPERATIONS-AND-REVIEW.md) |
| Operational gate owners and stop conditions | [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md) and [issue #11](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/11) |
| Full implementation / optional nonpilot options | [ITS-INTEGRATION.md](../ITS-INTEGRATION.md) |
| Code audit, December 23 | [CODE-AUDIT-2026-12-23.md](CODE-AUDIT-2026-12-23.md) — findings, what was fixed, and what is still open |
| Historical December 3 risk register | [ITS-PRE-REVIEW-AUDIT.md](../ITS-PRE-REVIEW-AUDIT.md) — **historical SHA only**, not current-state assertions |

## Three environments

1. **Local-only signed simulator:** `npm ci && npm run demo:local` starts the synthetic Node LTI platform and bridge on loopback. Its HTTP allowances and keys must never be reused publicly.
2. **Real Canvas synthetic pilot:** A **new, authorized HTTPS Worker/D1** with `RESTRICTED_PILOT=1`, `REQUIRE_BROWSER_STATE=1`, explicitly approved Canvas origins, approved destination hostname and independently managed secrets. It serves the test developer-key JSON at `/lti/config.json`. It has **not** been provisioned or authorized by ITS.
3. **Standalone hosted review demo:** Two independent HTTPS Workers (synthetic platform plus demo-only bridge), separate dedicated D1, independent secrets, password-gated synthetic scenarios. Its bridge runs `DEMO_ONLY=1` and **refuses Canvas registration**. Worker bundles have passed dry-run builds; hosting and actual browser smoke checks remain undone.

Neither local simulated launch success nor a hosted synthetic demo constitutes live Canvas acceptance.

## What may be said to ITS now

A restricted synthetic-only technical feasibility inquiry is appropriate: signed launch/Deep Linking code exists; browser cookie/Platform Storage fallback has local cross-site Chromium/WebKit coverage; no Canvas API REST token/service scopes are requested for the pilot; and a clear acceptance runbook exists. The intended request is **an authorized test developer key and synthetic test course, not development assistance or production approval**. Our side remains responsible for deployment, fixes, accessibility/security preparation and operations.
