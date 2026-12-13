# ITS release checklist and ownership

**Tracked issue:** [#11](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/11). **Separate broader feature backlog:** [#2](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/2). This checklist is for **synthetic technical feasibility**, not production classes.

## Completed in the repository

- [x] Signed LTI 1.3/OIDC resource launch, Deep Linking, issuer/client/deployment/nonce/state/replay controls and course instructor authorization.
- [x] Link management, signed or manually managed sections, per-placement launch/generation history, pseudonyms, durable ordered outbound snapshot and audited CSV exports.
- [x] Restricted profile disabling nonpilot features and name/email storage; no Canvas REST token or service scopes requested.
- [x] Cross-site Chromium and Playwright WebKit tests without tool cookies for student launch, embedded instructor Deep Linking, wrong source/origin, missing/invalid proof, timeout, concurrent requests and replay.
- [x] Separate hosted demo **code and dry-run bundle builds**, static registration/host verifiers, committed lockfile and CI npm audits.
- [x] Technical handoff and preliminary security/data-flow/operations worksheets.
- [x] PRs #10, #12, #13 merged and green on main (at review date).

## Still owned by maintainer / authorized infrastructure administrator

- [ ] Obtain permission to use a Cloudflare account and approved HTTPS hostname(s); identify operator, key custodian, D1 region, institutional vendor/data terms, backup/restore policy, rate limits and support contact.
- [ ] Provision **independent** approved restricted Canvas pilot Worker/D1 and, if sending demo URL, **independent** two-Worker demo + separate D1. Install non-reused private keys and secrets. No production student or Canvas account data in either.
- [ ] Apply remote migrations and correct registration SQL; verify `/health`, public-only `/lti/jwks`, pilot `/lti/config.json` and demo-only denial of Canvas registration with `scripts/verify-pilot-host.mjs` and `scripts/verify-demo-host.mjs`. Execute authenticated synthetic walkthrough and record hostname, SHA and browser results.
- [ ] Test keyboard, screen reader, zoom/reflow, color contrast and errors manually; run any required application security/load checks. The current axe scan is **not** a VPAT.
- [ ] Complete ITS-accepted current HECVAT and accessibility forms using verified evidence and named owner; finalize incident response, data retention, deletion, logs and fallback procedure.

## Still owned by ITS / authorized Canvas test administrator

- [ ] Authorize isolated synthetic test course and test developer key. Confirm exact issuer, authorization/JWKS/return origins, client/deployment IDs, roles and `$Canvas.course.sectionIds` behavior, plus allowed iframe origins.
- [ ] Observe signed launch, assignment and module Deep Linking, instructor export isolation, two students in distinct sections, repeat/replay behavior and browser compatibility including Safari/mobile. These are **not** simulated acceptance.
- [ ] Decide the institution's privacy, security, accessibility, data agreement and eventual real-student rollout conditions. **No actual student record processing now.**

## Stop immediately if

Real records enter a synthetic DB; tokens or Canvas raw IDs leak to outgoing URLs; browser/session replay succeeds; an unapproved destination receives a redirect; a student accesses an instructor mapping; a failed log write still redirects; or Canvas embedding/Deep Linking cannot safely recover. Never send secret-bearing URLs, JWTs, credentials or CSV exports in GitHub comments.

## Readiness levels

**Feasibility inquiry:** appropriate now, with explicit test-only boundaries. **Self-contained public demonstration:** requires authorized hosting and observed working HTTPS links. **Canvas synthetic pilot:** requires real ITS developer key/test course and browser acceptance. **Real student data:** requires separate institutional review/authorization even after a pilot passes. Keep #11 open until actual external evidence exists.
