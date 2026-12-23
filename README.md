# LTI Link Bridge

A **locally tested Canvas LTI 1.3 external-activity bridge**, built with Cloudflare Workers, D1 and TypeScript. It authenticates signed Canvas launches, issues selected keyed pseudonyms instead of raw Canvas identifiers, records launch attempts/issued redirects and supports protected instructor exports. A **restricted synthetic-only** institutional pilot is prepared, but the system is **not publicly deployed, verified against real Canvas, or approved for real student data**.

**Start here:** [current status and documentation map](docs/STATUS-AND-ROADMAP.md) · [complete feature/profile matrix](docs/FEATURES.md) · [architecture and trust boundaries](docs/ARCHITECTURE.md) · [who must do what next](docs/RELEASE-CHECKLIST.md).

**ITS-facing documents:** [feasibility inquiry](ITS-FEASIBILITY-HANDOFF.md), [synthetic pilot runbook](ITS-PILOT-RUNBOOK.md), [data-flow/privacy worksheet](ITS-SECURITY-DATA-FLOW.md) and [operations/assessment worksheet](ITS-OPERATIONS-AND-REVIEW.md). A signed **local-only** simulator runs with `npm ci && npm run demo:local`; the [independent hosted-review demo](ITS-HOSTED-DEMO.md) still needs approved hosting and has **no verified public URL**. Never publish the localhost simulator.

## How instructors and students use the bridge

The bridge connects a Canvas activity link to an approved external website without sending raw Canvas student IDs or names to that site. **Canvas controls assignment availability and due dates; the bridge controls verified launches and the pseudonymous identifiers supplied to the destination.** This is a development prototype, not an approved production service.

**The workflows below describe the unrestricted development features.** The institutional **restricted pilot** intentionally disables one-use launches, global cross-course identifiers, live codes, fixed metadata and arrival callbacks; TA/admin-only export access is disallowed. Consult [the feature matrix](docs/FEATURES.md) when configuring a synthetic test.

### Instructor: set up an activity

1. Launch the bridge from Canvas as an instructor using the institution-configured LTI 1.3 tool.
2. Choose **Create activity link**. Provide a recognizable activity name and its approved HTTPS destination.
3. Select **Student code scope**: course-specific (default), activity-specific, or shared across courses in one deployment. Wider scope means the external site can recognize the same student across more contexts.
4. Select the **repeat-visit rule**: one successful visit per student; repeat visits to the same generation; or a new generation on every visit. A generation identifies an activity attempt. A launch ID identifies each successful Canvas visit. A destination must implement generation handling to restore an attempt.
5. Decide which pseudonymous identifiers the destination needs. If section is required, the bridge will block students whose section cannot be resolved.
6. Optionally require a **live class code**, then save the link. Start and manage those sessions from **Live class sessions** after saving.
7. When using Canvas **Deep Linking**, save and return the configured link to Canvas. Set Canvas publication, due dates, availability windows, and assignment recipients in Canvas. Saving a link directly in the bridge does not create a Canvas assignment.

### Student: open an activity

1. Open the assigned activity from Canvas. The bridge verifies the Canvas launch, applies its configured access/reuse rules, and redirects to the approved external website if permitted.
2. For an activity requiring a live-session code, enter the code given by the instructor. **After acceptance, return to Canvas and open the activity again.** A valid code admits the student to that session; it is not proof of being physically present.
3. If the activity allows only one successful visit, later visits through that Canvas placement are refused. If repeat visits are enabled, the destination receives the same or a new generation ID according to the instructor's rule.
4. If a student sees a section, code, or access error, they should contact their instructor. The bridge cannot override Canvas scheduling restrictions.

### Understanding the dashboard

- **Canvas click attempts:** Verified attempts that reach the bridge, including repeats refused by its one-visit rule. Clicks prevented by Canvas never reach the bridge.
- **Successful launches / redirects:** Bridge requests that issued a redirect to the external activity. This does **not** prove the browser loaded the external website.
- **Reported destination arrivals:** Optional events sent by a cooperating destination **server**; these are destination reports, not independent proof of attendance.
- **Generations:** Activity attempts or instances. Several launches may belong to one generation.
- **Students:** Distinct pseudonymous student codes within the selected reporting scope; these are not names or raw Canvas identifiers. Visits by instructors, teaching assistants and Canvas's Student View are recorded and labeled (`launch_role` in the CSV files), but are not counted as students. Launches recorded before migration `0016` have no label and count as students.
- **Date filters:** `2026-01-31` covers that whole UTC day. Anything that is not a date is refused rather than ignored.

### Course settings

The course's instructor can turn on two options from the dashboard. Both are off at first, apply to that course only and are recorded in the audit log.

- **Let teaching assistants use the instructor pages:** they can see the dashboard, create activities, manage sections and download every export, including the identity mapping. They can't change these settings. Turning it off ends their access at once.
- **Keep each student's Canvas user ID:** the numeric ID is added to the identity mapping, so that results can be matched to a roster. It is never sent to an activity. Turning it off deletes the IDs kept for the course. It is available only where the installation sets `REQUEST_CANVAS_USER_ID=1` and the Canvas developer key was updated from `/lti/config.json`.

### When a Canvas item changes

- **An assignment is pointed at another activity:** Canvas keeps the assignment's placement ID. Students are asked to wait until an instructor opens the item once, which confirms the change and is recorded in the audit log.
- **A course is copied:** activities belong to the course they were created in, so copied items explain that they must be set up again. Reusing activities across courses is not implemented.

The **identity mapping CSV contains sensitive student records** and requires institutional controls. CSV timestamps use UTC. The dashboard can display local browser times, but UTC-based daily groupings remain UTC.

## Optional in-class live sessions

For synchronous classroom activities, select **Require an instructor-controlled in-class session code** when creating the bridge activity. Once the link is saved, the verified instructor opens **Live sessions** from the course dashboard, selects the activity, enters a session name, and starts a session. The bridge generates a random 10-character code (grouped as `XXXXX-XXXXX`) unless the instructor supplies a valid fixed code. Display this code in class; it appears only on the initial session-creation screen and is never stored in plaintext. Close a session to stop new admissions, with an option to permit students already admitted to resume.

When an authenticated Canvas student opens a code-protected link, the bridge shows a code-entry form instead of opening the destination. The student's code is checked against a keyed hash for the **currently open instructor session**. Five failed attempts in fifteen minutes trigger per-student, per-session throttling. On acceptance, the student is admitted for that session. The student **returns to Canvas and opens the activity again**; later launches of the same session do not require reentry. Students with no valid admission do not receive a destination redirect. The bridge sends a pseudonymous `live_session` identifier with successful launches so an activity can group admitted participants in one shared environment.

Canvas remains responsible for who may launch and when. The class code is **proof of knowing the shared code, not physical attendance**; it may be forwarded to someone elsewhere. A destination must respect the `live_session` parameter and isolate its multiplayer rooms by that identifier. A preexisting direct destination URL or client-side manipulation is not controlled by the bridge alone; activities requiring secure isolation should validate access server-side and avoid reusing unrestricted room URLs.

**Recording:** successful LTI launches retain their ordinary distinct launch and generation identifiers. Live-code attempts (accepted, incorrect and rate-limited) are separately counted by the instructor session view, and successful launch records include the `live_session_id`. The instructor's session controls require a verified Canvas instructor session and a form CSRF token. Live-code admission tickets are single-use, short-lived and removed by scheduled cleanup. Migration `0012_live_sessions.sql` is required. Existing links remain code-free unless explicitly configured when created. Codes are unique to a live session even if the instructor chooses to reuse the same visible text later.

## Canvas scheduling and click tracking

**Canvas is the source of truth for assignment scheduling.** Instructors configure due dates, availability windows, differentiated assignment recipients, publishing, and module access in Canvas, not in the bridge. For assignment-style placement, use a Canvas external-tool assignment with the bridge's LTI Deep Linking workflow when supported by the institution. The bridge does not create Canvas assignments, fetch effective per-student due dates, submit grades, or independently enforce Canvas deadlines. A student who already has a destination URL may be able to revisit that external website without going through Canvas.

The bridge records **every authenticated resource-launch attempt that reaches its generation-policy check** in `launch_attempts`, including repeat clicks blocked by once-per-student rules. The instructor dashboard and CSV export distinguish **verified click attempts**, **successful launches**, and **generations**. A Canvas-blocked click (unpublished assignment, unavailable date, inaccessible module) never reaches the bridge and cannot be counted by it. Nor can it count visits made directly to the destination without a fresh LTI launch.

Single-use and reuse rules are scoped to the **Canvas placement**, so two assignments referencing the same activity definition do not share a student's quota or generation. The resource-link ID is supplied by signed Canvas LTI claims, not by student-controlled query parameters. New migrations `0010_launch_attempts.sql` and `0011_placement_scoped_generations.sql` add click history and placement-specific generation identity. Click-attempt records follow the institution-approved launch retention period.

## Configurable outbound URLs and survey participation codes

When creating an activity, instructors can change the **outgoing URL parameter name** for each selected identifier without changing the underlying meaning of that identifier. For example, a destination that expects `student_code` rather than `user` can be configured accordingly. Canonical reserved names cannot be reused for a different field; names must be distinct and use simple URL-safe letters, digits, underscores or hyphens. Previously created links retain their original names.

The **Additional fixed URL parameters** field accepts up to twelve lines of `name=value`, such as `study=pilot` or `wave=2`. Fixed fields cannot override any bridge-managed identifier. Existing unrelated destination query parameters and fragments are retained. **Do not put secrets, personal data, passwords or bearer credentials into URL parameters**: they may appear in browser history and destination access logs.

The optional **Stable participation code** is a keyed pseudonym unique to the Canvas student and activity link. It is included in the identity mapping CSV with the scope `participation`. The same student receives the same code on later visits to that activity, even though each successful visit gets a new launch ID; a different activity link receives a different participation code. An external survey can record this code in its response dataset to support a separate offline join. It is **not** a sign-in credential or proof of completion.

These options require D1 migration `0013_forwarding_configuration.sql`. Persistent randomized study-group assignment remains unimplemented. After migration `0014_outbound_evidence.sql`, successful new launches store an ordered JSON snapshot of the exact outgoing query-name/value pairs in the launch CSV as `outbound_query_json`. Historical rows retain a null snapshot; the bridge never reconstructs past evidence from modified configuration. A redirect is recorded as issued only after this evidence is committed, but this does not prove the destination loaded.

## Activity generation policies

Every activity has a **per-student generation policy**, selected when the instructor creates the Canvas link:

| Setting | First Canvas launch | Later launches by the same student |
| --- | --- | --- |
| **Once per student** | Create one generation and redirect | Return an explanatory 409 page; do not redirect or create another launch record |
| **Reusable: reopen the same generation** | Create one generation and redirect | Redirect with the **same** generation ID but a new launch ID |
| **Reusable: new generation each time** | Create a new generation and redirect | Redirect with a **new** generation ID and a new launch ID |

These limits apply separately to each verified Canvas student **and Canvas placement**, even if an activity uses a globally scoped pseudonymous user code. The application uses the authenticated Canvas user ID internally for this enforcement; it never trusts a query-string student ID.

A **generation** identifies one activity attempt or instance. A **launch** identifies a particular successful Canvas visit. The stable pseudonymous **user** code still identifies the student according to the activity's selected code scope. The destination receives a `generation` parameter in addition to any enabled `user`, `course`, `section`, `link`, and `launch` parameters. For a destination to reopen an existing attempt, **the destination application must actually recognize and store the generation ID**. The bridge cannot force an arbitrary external website to restore its prior state.

The instructor dashboard and launch CSV include the generation ID. Older links automatically retain their original behavior (**new generation on every launch**) through migration `0009_link_generations.sql`; historic launches before the migration have no generation ID. Policy changes are configured on new links, not retroactively applied to existing activity placements.

### Code map for maintainers

- `src/index.ts`: signed Canvas launch validation, routing, instructor pages, launch persistence, and exports
- `src/generation-policy.ts`: named policies, validation, and instructor-facing labels
- `src/roles.ts`: who is an instructor or a teaching assistant, and the role label kept with each launch
- `src/launch-recording.ts`: documented atomic database operations for generations, launch events, and protected identity mappings
- `src/links.ts`: destination URL validation and pseudonymous query parameters
- `migrations/0009_link_generations.sql`: persistent generation history and per-student reservation index
- `tests/integration.test.mjs`: signed simulator scenarios for all three policies

**Concurrency rule:** the database transaction, rather than an earlier in-memory check, decides whether a student has consumed a once-per-student link. Every successful visit has its own launch record; refused repeat visits do not open the destination. If the bridge fails before it can send the student on, the launch stays `pending` and stops counting against the one-visit limit after a minute.

## Current implementation (development candidate)

- OIDC initiation, state and nonce storage, signature and claim verification using `jose`, issuer/audience/deployment validation.
- Stable versioned HMAC-SHA-256 pseudonyms for user (global/course/activity scopes), course, and instructor-managed sections.
- Verified resource launches, allowed HTTPS destinations, query preservation, D1 launch and protected identity writes before issuing a 303 redirect.
- Instructor-scoped dashboard, a link-creation screen, CSV export, and Deep Linking response signing (requires an RSA key).
- Automated local simulator integration coverage for signed OIDC, Deep Linking, placement conflicts, invalid requests, replay, access boundaries, and large identity exports.

## Important current limitations

This is **not an institutionally reviewed or deployed Canvas installation**. The signed simulator, cross-site Chromium/Playwright WebKit tests, Platform Storage support, signed section-claim mapping and restricted test profile are implemented. **The pilot does not request a Canvas REST token**; REST lookup is optional nonpilot functionality whose actual LTI-versus-Canvas REST identifier mapping remains unverified. Authorized HTTPS hosting, real Canvas/Safari/mobile acceptance, human accessibility/security/privacy review, operational ownership, backup/retention policy and real student deployment remain outstanding. The dashboard shows timestamps in the instructor browser's local time zone (with a UTC fallback) and uses 100-row paging; CSV exports retain UTC and stream with keyset pagination rather than truncating at 100,000 rows. Resource placement binding is now checked against prior mappings, including concurrent initial launches, but behavior with actual Canvas course-copy operations still requires testing in a registered Canvas development environment. **Never put production credentials or student data into this initial implementation.**

## Controlled institutional test readiness

A production-style, **offline** configuration preflight and non-secret example registration files are available in `scripts/preflight.mjs` and `config/`. Run `npm run preflight -- --config <test-config.json> --registration <non-secret-registration.json>` before requesting a test Canvas registration. This does not deploy, verify credentials or authorize use of student data. The detailed ITS handoff and browser acceptance checklist are in [ITS-INTEGRATION.md](ITS-INTEGRATION.md).

## Install and local start

1. Install Node.js 22.18+; run `npm ci`.
2. Create a D1 database: `npx wrangler d1 create lti-link-bridge`, then copy the returned database ID into `wrangler.jsonc`.
3. Copy `.dev.vars.example` to `.dev.vars`; generate two independent 32-byte cryptographically random base64url values for `HMAC_KEY_V1` and `SESSION_SECRET` (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`).
4. To permit a local destination over HTTP, set `ENABLE_LOCAL_HTTP=1` **for local testing only**. Set `DESTINATION_ALLOWLIST=example.edu,activities.example.org` for approved HTTPS sites.
5. `npm run db:local` and `npm run dev`.
6. Manually provision an LTI platform registration by inserting into D1: `INSERT INTO deployments(id,institution,issuer,client_id,deployment_id,auth_url,jwks_url) VALUES('dev-1','local','https://platform.example','client123','deployment123','https://platform.example/authorize','https://platform.example/jwks');`. These values are **examples** and will not authorize a real launch.
7. `npm test` runs offline pseudonym smoke tests. `npm run typecheck` requires installed dependencies.

To use Canvas, request an LTI 1.3 developer-key registration with login initiation `https://<worker>/lti/login`, target/redirect `https://<worker>/lti/launch`, and tool public keyset `https://<worker>/lti/jwks`. Deep Linking requires a private RSA JWK in `TOOL_PRIVATE_JWK` and suitable Canvas configuration. See [ITS-INTEGRATION.md](ITS-INTEGRATION.md).

## Data and trust

Signed LTI claims are verified before processing. The service never forwards raw Canvas IDs or name/email to activities. It forwards the selected pseudonyms, and always the activity-attempt ID (`generation`), plus `live_session` when a class code is required. With the "reopen the same generation" rule, that attempt ID is itself a stable code for one student in one placement. Do not treat a pseudonym as a login credential or proof of identity. Instructors can access their course's identity exports, which are sensitive education records subject to institutional controls and FERPA. Scheduled deletion of educational records is disabled until an institution explicitly approves and configures its policy; ephemeral auth tokens can be cleaned automatically. Data remains in the configured Cloudflare D1 jurisdiction; institution must evaluate vendor/data-residency obligations.

Each accepted, authorized resource launch has its own UUID. Identical token retries are rejected, not logged a second time. A redirect means the Worker issued a Location header; it does **not** prove the browser opened the destination. `identity_codes` allows multiple codes and scopes per user. Multi-section instructor mappings are present in schema but currently only the lexicographically first section is used. Identifier secret rotation supports explicit `v1` and `v2` keys. Existing links retain their pinned version; a newly created course uses `HMAC_ACTIVE_VERSION`. Old keys must be retained while old links are active, and switching versions changes codes across newly rotated scopes.

## Repository

- `src/crypto.ts`: cryptography, JWT verification and signing.
- `src/index.ts`: Worker HTTP routes, verification, instructor tools, persistence.
- `src/links.ts`: destination validation and query construction.
- `src/canvas-config.ts`: Canvas developer-key JSON and signed section IDs.
- `src/platform-storage.ts`: cross-site browser Platform Storage exchange.
- `src/demo-platform.ts`: independent signed synthetic-review platform (not Canvas).
- `migrations/`: D1 schema.
- `simulator/`: signed local Canvas simulator and test-key setup.
- `browser/`: optional destination-side activity instrumentation helper.
- `tests/`: offline identifier tests and genuine OIDC / Deep Linking integration tests.
- `ITS-INTEGRATION.md`: institutional review worksheet.

## Local Canvas simulator (implemented)

The simulator uses test RSA signing keys and exercises the real OIDC and LTI verification routes, rather than bypassing authentication. It includes simulated instructors and students, multiple courses and sections, repeat launches, malformed signatures, incorrect issuer/audience/deployments, expired tokens and Deep Linking.

1. Install Node.js 22.18+ and run `npm ci`.
2. Run `npm run simulator:setup` to generate gitignored `.simulator/keys.json`, `.simulator/bootstrap.sql`, and (if missing) `.dev.vars`. Never commit these test secrets.
3. Run `npm run db:local` and then `npx wrangler d1 execute DB --local --file=.simulator/bootstrap.sql`.
4. Start `npm run dev` and in another terminal start `node simulator/server.mjs`.
5. Open `http://localhost:8788` to launch a simulated instructor or student. A Deep Linking request opens the instructor link builder and can return a signed configured link to simulated Canvas.
6. With both servers running, `npm run test:integration` exercises authentication, replay rejection, logging, scopes, dashboard access, exports, Deep Linking and section administration. GitHub Actions runs the same integration suite automatically.

This is a *test platform*, not a Canvas UI clone. Never expose the simulator keys or enable `ENABLE_LOCAL_HTTP` for a real institutional installation.

## Browser state, Platform Storage, and instructor continuation

Every hosted deployment ties a launch to the browser that began it; only the local simulator can run without this. Two proofs are offered and either one is enough: a Secure HttpOnly SameSite=None state cookie, and LTI Platform Storage, which is an exact-origin, matching-frame request for a server-derived proof bound to the one-use D1 state. Canvas advertises storage on every web launch, including those it opens in a new tab, where there is no storage frame and the first-party cookie is used instead. A launch with neither proof is refused.

An embedded launch opens the activity from a small page of the bridge rather than with an HTTP redirect, because Chrome applies a page's `form-action` policy to redirects that follow a form post and would block a destination that is not a Canvas origin.

**Deep Linking stays inside the Canvas dialog.** Canvas listens for the answer from the frame it opened, so the link builder, the save and the signed return all happen in that frame. The builder needs no cookie: a one-use 256-bit challenge, issued only to the verified instructor, authorizes the save. The course, return address and platform data are read from the database, never from the form. Sending the form twice returns the same activity.

The **dashboard** opens in a new tab through a one-time continuation ticket; Platform Storage-based launches additionally require explicit first-party confirmation. Each course has its own session cookie. A later launch in which Canvas no longer gives that person a teaching role ends their session for that course. Chromium and Playwright WebKit synthetic cross-site tests passed, but **real Canvas/Safari/mobile validation is still required**.

## Instructor-managed sections

Course dashboards link to **Manage sections**. An authorized instructor can map verified, previously observed Canvas user IDs to multiple section IDs, or remove instructor-created memberships. The record is explicitly marked as manually supplied. The restricted pilot requests signed numeric section IDs through `$Canvas.course.sectionIds`; instructor mappings take priority. Optional Canvas REST verification is **not requested** for the pilot. The default forwarded section is the first section in lexicographic ID order. Unresolved sections are omitted unless the link requires them.

## Instructor-local times without altering UTC records

Chronological launch timestamps, first/last launches, and destination-reported opening times render as semantic `<time>` elements. A small same-origin JavaScript file formats them using the instructor browser's detected IANA time zone; JavaScript-disabled browsers fall back to explicit UTC strings. The daily aggregation still uses UTC calendar days and is labeled accordingly. All CSV exports retain ISO-8601 UTC timestamps, independently of browser display.

## Complete history exports

Course-scoped CSV exports now use 400-row keyset-paginated streams instead of the former 100,000-row limit. Exports preserve UTC timestamps. Identity exports record an audit event and neutralize spreadsheet-formula-like fields. Large-load validation and institutional retention-policy approval are still required.

## Optional destination-side JavaScript helper

See `browser/bridge-client.mjs`. Destination websites can copy or bundle this small ES module; it is not tied to CourseApps or to a particular learning platform. It parses only validated pseudonymous URL parameters and can emit `page_opened`, `activity_started`, `submission_completed`, and `activity_finished` messages to a **same-origin receiver implemented by the destination**.

Example:

~~~javascript
import { createBridgeTracker } from './bridge-client.mjs';
const tracker = createBridgeTracker({ endpoint: '/api/activity-events' });
await tracker.pageOpened();
await tracker.activityStarted();
await tracker.submissionCompleted({ result: 'saved' });
await tracker.activityFinished();
~~~

The destination's endpoint must implement its own authorization, retention and analytics. The helper **does not report events to the Bridge** or confirm arrival unless a trusted server-side integration is added. Pseudonyms and launch UUIDs are correlation values, never authentication credentials. Do not include personal data in arbitrary event metadata.

## Destination-side arrival confirmation (optional)

By default the bridge records only that the redirect was **issued**, not that a browser actually loaded the external website. For cooperative destinations, a verified course instructor can open **Arrival callbacks** in the dashboard and generate a 256-bit, per-link bearer credential. Its SHA-256 hash is stored in D1; the raw credential is shown once and must live exclusively in the destination server's secret store.

After receiving a student page request, the destination **server** (never browser JavaScript) may POST JSON to `https://<bridge-host>/api/arrival` with the header `Authorization: Bearer <per-link-secret>` and `Content-Type: application/json`:

~~~json
{"link":"<configured-link-id>","launch":"<launch-uuid>","event":"opened","nonce":"<fresh-at-least-128-bit-random-URL-safe-value>","observed_at":"2026-11-12T21:00:00.000Z"}
~~~

Events may be `opened`, `started`, `submitted`, or `finished`. The server checks the credential against that link, requires an existing launch, accepts timestamps within five minutes of server receipt and at most 48 hours after the original launch, and rejects reused nonces (HTTP 409). It records distinct immutable arrival events without converting `redirect_status=issued` into an unsupported claim about browser success. The instructor dashboard and launch CSV distinguish confirmed destination reports from unconfirmed redirects. `observed_at` is the destination's statement; it is not cryptographically attested independent evidence of browser activity. Rotate the credential if compromised; previous tokens stop working.

**Security:** launch UUIDs and pseudonymous URL codes are not credentials. Never put the bearer token in the student's query string, frontend JavaScript, HTML, or repository. Only the external destination's trusted server should make arrival API calls. The Bridge intentionally does not allow cross-origin browser calls.

## Platform-approved Deep Linking return URLs

A signed LTI Deep Linking request is additionally restricted to return to the registered platform authentication origin or an exact explicitly configured origin in the deployment's `deep_link_return_origins` field (comma-separated, origin-only). Unrelated HTTPS sites and callback URLs containing credentials/fragments are rejected before creating an instructor session. This protects against forwarding a signed Deep Linking response to an arbitrary external site. The local Canvas simulator uses the loopback platform origin. Configure authorized non-authentication Canvas return origins explicitly with ITS rather than permitting wildcard domains.

## Optional Canvas REST section lookup (nonpilot)

**Not used in the restricted Canvas pilot.** Signed `$Canvas.course.sectionIds` plus instructor-maintained mapping avoids requesting a REST credential. The legacy optional REST path described below is implemented only for unrestricted mode and has **not** been validated against the actual university's LTI-to-REST identifiers or permissions.

Canvas section lookup can be enabled **per LTI deployment**, without sending raw student identities to the destination activity. Set `deployments.canvas_api_origin` to the **exact trusted Canvas origin** (for example `https://canvas.example.edu`, not a full API path) and provision a separate narrowly scoped Canvas access token in the Workers secret `CANVAS_API_TOKENS`, a JSON object keyed by internal deployment ID, e.g. `{"deployment-1":"<institution-managed-token>"}`. The JSON secret must never be checked into Git. No API call occurs unless both the origin and the token are configured.

For section-enabled launches the bridge requests `GET /api/v1/courses/{course_id}/enrollments?user_id={user_id}&type[]=StudentEnrollment&per_page=100`. The verified LTI course and user IDs are used to constrain the query. Responses are independently checked for matching course/user, active or invited enrollment state, and a well-formed section ID; multiple sections are recorded. Pagination is restricted to the same origin and endpoint, at most ten pages, with a 4.5-second timeout per page. Redirects, API errors, invalid JSON and missing permissions cannot cause the bridge to follow a request to a different host or expose the Canvas token in the activity URL.

On successful lookup, the bridge replaces **only Canvas-sourced** memberships. Instructor-entered mappings remain intact and take precedence over Canvas memberships. If no instructor mapping exists, the lexicographically first Canvas section is used for the optional single `section` query parameter; all section memberships remain available in the protected instructor view. If lookup fails, previously saved memberships remain usable. If a link requires a section and none is known, the launch is rejected rather than silently forwarding a missing section.

**Institutional prerequisites:** a Canvas administrator must authorize and provision an API credential that can read relevant course enrollment sections; confirm exact Canvas permission/scopes and whether course-context identifiers match the Canvas REST API identifiers. The application does not obtain, exchange, or store instructors' Canvas OAuth tokens automatically. The local simulator uses a synthetic test credential and synthetic enrollments only. A production credential must be scoped to the correct institutional deployment, rotated and revoked under ITS policy.

## Explicit HMAC key rotation

Each configured link has a `key_version` (`v1` by default in migrations). In the deployment's secret store, set `HMAC_KEY_V1` to the original, stable 32-byte base64url secret. To roll out a new key, add `HMAC_KEY_V2` (a separately generated 32-byte base64url secret) and set `HMAC_ACTIVE_VERSION=v2`. **Existing courses remain pinned to their original key version when new links are added; new courses use the active version.** Never overwrite or remove the v1 key while historical v1 links are in use. The active version defaults to v1 when unspecified.

Old launches preserve their recorded pseudonyms and `key_version`; protected identity mappings allow instructors to reconcile rotations. Codes issued under a different key version are *intentionally different* and global codes across an old/new version boundary are not longitudinally stable. Coordinate any global tracking transition explicitly with institutional data governance. Rotation is not a transparent way to change the cryptographic key while keeping identical pseudonyms.

The local Canvas simulator intentionally sets both secrets and activates v2, so integration tests can verify that its preloaded course links remain v1 and a newly created course uses v2. Production environments should not copy simulator values.

## Retention and automatic deletion (disabled until authorized)

The Worker supports a daily UTC Cron Trigger (`05:00 UTC`) for technical-state cleanup. Expired OIDC states and instructor continuation tickets are deleted in bounded batches independent of educational-record retention, preventing indefinite accumulation of login-state tokens.

**Education-record deletion is disabled by default.** It requires `RETENTION_ENABLED=1` **and all three explicit settings**: `RETENTION_LAUNCH_DAYS`, `RETENTION_IDENTITY_DAYS`, and `RETENTION_AUDIT_DAYS`. The minimum launch retention is 30 days, identity retention cannot be shorter than launch retention, and audit retention cannot be shorter than identity retention. Values above 3,650 days are rejected. Example policy for **simulator only**: `90`, `180`, and `365` days.

Each night, every stage deletes in batches of 1,000 rows and repeats up to ten times while full batches remain. It cascades through arrival events, identity-code mappings and sections; records with remaining attributable launches are preserved. Stages are independent, so one failure is reported without holding back the others. The job logs row counts per stage and names any stage that did not finish, and never logs identifiers. Instructor access records older than the identity period are deleted too, as are Canvas sections saved for a student whose launch was then refused. Periodic jobs do not delete configured links or active destination credentials. Removing an old generation also ends its once-per-student limit, so choose an identity period longer than the course. Real deployment must have ITS-approved retention, legal-hold, records-management, backup, appeal and disclosure procedures before enabling this setting.

During local development, run `npx wrangler dev --local --test-scheduled` and invoke `http://localhost:8787/cdn-cgi/local/scheduled?cron=0+5+*+*+*` to test the scheduled handler. The simulator seeds deliberately aged synthetic records and the integration suite confirms that those records are removed without affecting current launches or mapping entries. Do not enable scheduled-test endpoints for production traffic.

## Remaining deployment and approval gates

The synthetic feasibility **code** is locally tested, including a separate hosted-review demo package. No approved public Worker/D1, live demonstration URL or ITS Canvas installation exists yet. Remaining work includes authorization for hosting and key custody, real Canvas and Safari/mobile browser tests, human accessibility and application security review, retention/FERPA/vendor assessment and operational ownership. See [the release checklist](docs/RELEASE-CHECKLIST.md) and [issue #11](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/11). Broader unimplemented product features are tracked under [issue #2](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/2). Do not register or use university Canvas student data without explicit authorization.
