# Design, trust boundaries, and execution flow

**Code-backed architecture; not a deployed system diagram.** Primary implementation: `src/index.ts`, `src/crypto.ts`, `src/platform-storage.ts`, `src/canvas-config.ts`, `src/links.ts`, `src/launch-recording.ts`, `src/retention.ts`, `src/demo-platform.ts`, `migrations/`.

```mermaid
flowchart LR
  C[Canvas synthetic test course] -->|OIDC initiation and signed LTI launch| W[HTTPS bridge Worker]
  W -->|Registered issuer and RS256 JWKS verification| K[Canvas platform JWKS]
  W <-->|one-use state, links, identities, launches, audits| D[(Dedicated D1)]
  W -->|303 with selected pseudonymous query fields| A[Approved HTTPS activity]
  I[Verified course instructor] <-->|dashboard, sensitive CSV and link builder| W
  C <-->|signed sections, optional Platform Storage frame| W
  A -.->|Optional server-held arrival callback; OFF for pilot| W
```

## End-to-end launch

1. Canvas initiates `/lti/login` with issuer/client/target and login hints. The Worker checks the configured trusted registration and exact `/lti/launch` target, then stores a random state/nonce with expiry in D1.
2. A compatible browser receives a Secure HttpOnly SameSite=None state cookie. When Canvas advertises a Platform Storage target, a same-origin bridge page instead exchanges a server-derived browser proof with the *registered* platform's named frame using exact `postMessage` origin, source, subject, key and request ID validation. The proof does not replace platform token signature verification; missing/mismatched evidence fails closed.
3. Canvas posts `id_token` to `/lti/launch`; the Worker verifies signature, issuer, audience, nonce, deployment, signed target, course/role and expiration. D1 state is consumed once, atomically, to reject replay.
4. The signed `context.id` and `resource_link.id` bind the placement to its instructor-configured bridge activity. If Canvas signs a different activity of the same course for that placement, a student's launch is refused; a verified instructor's launch confirms the change, with an audit record. The destination must match an approved hostname and HTTPS policy.
5. HMAC keys derive course/student/section/participation pseudonyms. The signed Canvas section custom field is preferred in pilot; manual instructor mappings take precedence. A required unresolved section blocks launch. The activity's reuse/generation policy applies **per Canvas user and placement**.
6. The Worker records the attempt, protected identity mapping, generation, accepted launch and exact ordered outgoing query snapshot **before** sending the browser on (a 303, or for an embedded storage launch a same-origin page that navigates, because Chrome applies `form-action` to redirects after a form post). A failed D1 write blocks the visit. The destination receives the configured fields plus `generation`, and `live_session` when used, and can log/link those codes.
7. Instructor dashboard, identity/launch exports, and manual section edits require a recently verified course-scoped instructor session. CSV mappings contain sensitive education-record-relevant data; every export of any type, and every link creation, writes an audit event.

## Deep Linking and instructor sessions

The signed LTI Deep Linking request specifies an approved return origin and expiring one-use context. Canvas accepts the answer only from the frame or window it opened, so the link builder is the launch response itself and needs no cookie: the one-use context secret authorizes the save. The form creates a link and consumes the context atomically, signs an RS256 response with the tool private JWK and returns it to Canvas from the same frame. The dashboard instead opens in a new tab from a one-use continuation ticket; Platform Storage-origin launches additionally require explicit first-party session confirmation there. Instructors still schedule/publish/assign in Canvas. The optional arrival callback and live classroom codes are **not enabled in restricted pilot**.

## Data classes and controls

| Data | Storage/access | Important boundary |
| --- | --- | --- |
| Platform issuer/client/deployment/auth/JWKS URLs and tool link configurations | D1 trust registry | Operator-provisioned; do not mix local, demo and Canvas environments |
| OIDC states, continuation tickets, one-use Deep Linking contexts | D1; short TTL, scheduled cleanup | Require proper browser binding and reject replay |
| Raw opaque Canvas `sub`, course/section identifiers, pseudonymous code map | D1 protected tables; course-instructor export | Not anonymous; no per-table application encryption domain |
| Click attempts, launch/generation rows, outbound URL-name/value snapshot | D1; instructor report/export | Issued redirect is not proof of destination arrival/completion |
| HMAC secrets, signing private JWK, optional REST tokens | Worker Secrets | Never commit or transmit in URLs, emails or issue threads |
| Browser/destination pseudonymous query values | Approved destination URL | Destination owns confidentiality/access and may log them |
| Arrival assertions/live code cohorts (nonpilot) | Separate D1 tables and optional destination secrets | Not physical presence or independently attested completion |

**Roles:** Canvas gives a teaching assistant the plain Instructor role together with the TeachingAssistant sub-role. `src/roles.ts` checks both, so a teaching assistant is never mistaken for the instructor, including someone who is both in the same course. Assistants get the instructor pages only in a course whose instructor allows it under **Course settings**. That is checked on every request, so turning it off ends open sessions at once, and only the instructor can change it.

**Numeric Canvas user ID:** Two switches must both be on. `REQUEST_CANVAS_USER_ID=1` adds the signed custom field `$Canvas.user.id` to the developer-key JSON. The course instructor then chooses whether the course keeps it. The number is stored only in `identities`, appears only on the sections page and in the identity export, and is never part of a destination URL. Turning the course setting off deletes the numbers kept for that course.

**Retention:** expired auth states/tickets are removed automatically; education-record deletion is opt-in only after policy approval. Backups, legal holds, residency, incident handling and breach reporting need account/institution decisions. **No real student records without approval.**

## Three noninterchangeable deployments

- **Local signed simulator:** test-only localhost Node LTI platform and Worker, uses test keys and explicitly local HTTP allowances.
- **Actual Canvas test pilot:** authorized Cloudflare Worker/D1 with approved host, Canvas issuer/JWKS, `RESTRICTED_PILOT=1`, and distinct secrets. Configuration JSON publicly available at `/lti/config.json` when deployed. Real Canvas verification outstanding.
- **Hosted synthetic review demo:** independent, password-gated LTI platform Worker signing fixed fake identities; independent demo-only bridge Worker and D1. Its bridge forbids Canvas registration. Both Worker bundles are dry-run-built, but **no public host is verified**.

### Source directory guide

| Purpose | Files |
| --- | --- |
| Worker HTTP, LTI role/session routing, dashboard/Deep Linking | `src/index.ts` |
| JWT/JWKS verification, HMAC pseudonyms | `src/crypto.ts` |
| Platform Storage/browser proof | `src/platform-storage.ts` |
| Developer-key JSON, signed sections | `src/canvas-config.ts` |
| Optional nonpilot REST enrollment lookup | `src/canvas.ts` |
| Allowlisted URL forwarding/field collision validation | `src/links.ts` |
| Atomic launch/generation, attempts, outbound snapshots | `src/launch-recording.ts`, `src/generation-policy.ts` |
| Role decisions, report filters | `src/roles.ts`, `src/time-range.ts` |
| Sessions/retention | `src/live-sessions.ts`, `src/retention.ts` |
| Hosted fake-LMS demo | `src/demo-platform.ts`, `scripts/prepare-hosted-demo.mjs` |
| Schema/test evidence | `migrations/`, `tests/`, `.github/workflows/` |

**Automated validation ≠ institutional acceptance.** Signed synthetic launches, WebKit/Chromium cross-site tests, npm audits and preliminary axe scans are useful evidence but not a real Canvas install, Safari mobile test, human accessibility assessment or penetration test.
