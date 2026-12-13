# Preliminary technical security and privacy worksheet (not a HECVAT or VPAT)

```mermaid
flowchart LR
  C[Canvas test course] -->|Signed OIDC JWT| W[HTTPS Worker]
  W -->|Verify signature| K[Registered Canvas JWKS]
  W -->|Scoped launch and identity records| D[(Isolated D1)]
  W -->|Selected pseudonyms in HTTPS URL| A[Approved destination]
  I[Verified instructor] -->|Course scoped session| W
  W -->|Sensitive mapping CSV| I
```

| Data | Purpose | Location / access |
|---|---|---|
| OIDC state and nonce | One-use launch verification | D1, short-lived; browser cookie binds state in restricted pilot |
| LTI subject/course/placement | Stable join and authorization | Protected tables, operator and authorized instructor export |
| Name/email | Not needed for pilot | Not recorded in restricted pilot; anonymous Canvas privacy |
| Numeric section IDs | Section pseudonym | Signed custom field, protected mapping; no REST token |
| Pseudonyms, time, generation, launch, outbound query | Activity join and evidence | D1, course instructor; selected fields forwarded |
| HMAC and signing keys | Pseudonyms and Deep Linking | Worker secrets; never forward or export |
| Failure reference/stage/code | Diagnose without exposing launch content | Maintainer logs; no raw claim/token/URL |
| Export audit | Accountability | D1; institutional retention pending |

Restricted pilot denies TA/admin-only instructor sessions, cross-course code scope, single-use, live code, callbacks, fixed metadata and Canvas REST lookups. It still stores the LTI subject and linkable records, so it is **not anonymous data**. Approved destination must not collect names, credentials, or sensitive metadata; direct destination URLs are not authorization. Existing query fields must be reviewed by the maintainer. Identity export is sensitive. Use a fresh database, short sessions, separate secret custody, no real students. No independent per-table encryption, penetration test, certified accessibility, production SLA or institutional review.

Browser-bound state uses a Secure HttpOnly SameSite=None cookie and fails closed when absent. When Canvas advertises Platform Storage, a separate HMAC proof is written to the registered SSO frame before redirect; only a matching proof with the original target and unconsumed state can complete launch. No wildcard origin, no state-only fallback. Playwright WebKit is not a substitute for institutional Safari/mobile acceptance. Actual role and claim semantics, session revocation, load, incident response, vulnerability response and backup lifecycle still need testing and policy. Proposed preliminary accessibility checks: keyboard only, focus visibility, zoom/reflow to 320 CSS px, screen reader form labels/table headings, error announcements, color contrast and Canvas embedding. Record each as pass/fail/not tested; never represent this worksheet as a conformance attestation.

## Dependency review
The repository commits the npm-generated lockfile and CI uses `npm ci`. CI runs both production-only and full `npm audit` checks; the prior reviewed lockfile had zero reported advisories. This is **not** an application penetration assessment. Review exact-release results and assign a remediation owner before institutional deployment. Never automatically apply breaking dependency upgrades to a reviewed release.

Browser pages use an origin-only referrer policy (`strict-origin`); query strings, continuation tickets and resource paths are not sent in referrers. Origin validation on instructor form submissions and CSRF tokens remain in force. A destination may learn the bridge origin, which is already nonsecret.
