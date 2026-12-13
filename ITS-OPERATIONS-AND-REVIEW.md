# ITS test-pilot operational and review package

**Draft evidence worksheet, not a completed HECVAT, VPAT, penetration test or university approval.** Scope: isolated synthetic course, no actual students. The maintainer owns defects and routine operation; ITS only provisions/authorizes the test Canvas integration.

## Deployment ownership and stop conditions
| Item | Proposed arrangement | Evidence / decision still required |
|---|---|---|
| Host | Separate approved Cloudflare account/Worker/D1 and HTTPS name; no shared simulator keys or database | Account owner, region, hostname, vendor agreement |
| Data | Synthetic identities only; no names/email retained in restricted profile, raw opaque subject remains linkable | Verify synthetic tenant and approved destination; no production copy |
| Key custody | Dedicated secret administrator; independently generated HMAC/session/RSA keys; never transmit private keys in Git/email | Named administrator, rotation and revocation procedure |
| Permissions | No service scopes or Canvas REST credentials; instructor-only management; test course only | ITS validates actual roles and custom section IDs |
| Audit | Redacted diagnostic event/reference/stage/code; audited identity CSV | Log access, retention and review owner |
| Backups | Separate test DB; no exports outside approved storage; restore only into isolated test resources | Approved backup/restore/deletion policy and verified test |
| Maintenance | Pinned commit, npm ci, CI and audit; maintainer fixes defects | Named responsible person and support channel |
| Accessibility | Keyboard/focus smoke tests, automated axe scans and narrow-viewport exercise; full reflow testing still outstanding | Actual screen reader, contrast, zoom/reflow and mobile testing, ITS-approved attestation |

## Incident and rollback procedure
1. Stop test launches: disable the course's test LTI registration with ITS and disable the Worker route if disclosure or unsafe redirect is suspected. Do not redirect real users to simulator.
2. Preserve only approved redacted references, UTC times, affected release and scope; do not copy JWTs, state URLs, cookies, or identity exports into tickets. Notify designated institutional security/privacy contacts under approved procedures. Rotate affected signing/session credentials; coordinate Canvas public JWKS changes; do not overwrite HMAC keys blindly.
3. Redeploy the previous validated commit only if schema compatibility is confirmed. Never reverse migrations destructively on a live database; isolate restored test data. Repeat liveness/JWKS/config checks and launch acceptance with synthetic accounts.
4. After test authorization ends, revoke the test registration and secrets, delete isolated D1 and Worker after approved evidence/backup retention, and record deletion confirmation. A code flag does not delete old data. No legal-hold or backup lifecycle is claimed implemented.

## Evidence worksheet for HECVAT / accessibility attestation
Use U-M's current external app request process and the form version ITS specifies. Answer each actual questionnaire from evidence; do not invent vendor attestations.
- Authentication / authorization: signed JWT, issuer/audience/deployment/nonce, browser proof, replay, scoped sessions and deny-by-default controls; CI and source evidence. Formal independent pen test: not performed.
- Encryption: HTTPS and HMAC pseudonyms, Worker secret storage. No application-layer independent encryption domain for raw identity mappings; hosting at-rest controls and geography require provider/account verification.
- Data handling: data-flow worksheet, no live records, no name/email collection in restricted pilot, approved destinations only. Pseudonymous URL identifiers are linkable and can be logged downstream; no credentials in URL. DPA and retention decisions pending.
- Supply chain: lockfile and CI audit reports (runtime and full dependency tree); assess findings at exact release. Security audit is not a complete application assessment.
- Accessibility: automated axe results, browser workflow, focus and reflow tests; no certified WCAG conformance or completed VPAT. Manually test VoiceOver/NVDA, keyboard-only flow, magnification, meaningful errors, contrast, mobile Canvas and embedded assignment/module selection.
- Incident response, business continuity, SLA, support contacts, data residency and backup restore: proposals above; institutional decision and owner confirmation pending.
- Production approval: **not requested**.

## Verification after authorized host setup
Run `node scripts/verify-pilot-host.mjs pilot.json` from the reviewed commit. It checks liveness, public-only JWKS, registration configuration and anonymous export denial over HTTPS, without sending a real launch. Record the exact host and commit separately. Follow the pilot runbook's signed Canvas acceptance checklist. These checks do not prove Canvas integration.

## Official assessment forms
U-M's published [external app request](https://teamdynamix.umich.edu/TDClient/30/Portal/KB/Article/5608/Canvas-Request-External-App) refers to HECVAT Lite 3.x or higher. EDUCAUSE's current [HECVAT 4](https://www.educause.edu/higher-education-community-vendor-assessment-toolkit) integrates earlier variants and includes privacy/accessibility; use the version ITS accepts. ITI's [VPAT 2.5Rev WCAG edition](https://www.itic.org/report/vpat-2-5rev-wcag-april-2025/) is an appropriate starting template for an Accessibility Conformance Report, not a substitute for manual evaluation. This repository supplies preliminary evidence and unanswered questions rather than asserting conformance or filling operational answers without a named owner and verified account. See the cross-site CI runs for Chromium/WebKit and the locked dependency audit reports.
