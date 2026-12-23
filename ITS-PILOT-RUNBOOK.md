# Synthetic Canvas pilot — operator runbook

**No deployment or real Canvas launch is represented by this document.** The tool maintainer hosts and maintains the service; ITS only authorizes and configures a restricted Canvas test. Do not use production records or a test tenant copied from production unless ITS provides an isolated synthetic course and explicitly approves the test.

## 1. Demonstrate without ITS
Node 22.18+, run `npm ci`, then run `npm run demo:local` in a fresh clone. Open http://localhost:8788. The simulator signs genuine LTI messages with separate local keys. Do not expose it publicly. Use a new local database/keys when repeating from scratch. A hosted interactive demo still needs a separately provisioned host and database.

## 2. Maintainer prepares the isolated HTTPS Worker
Copy config/test-wrangler.example.json to a gitignored file **in the repository root** (relative entry point and migration paths depend on this). Fill actual host, D1 UUID and approved destination hostname(s); include exact campus test Canvas origin and SSO origin in CANVAS_ALLOWED_ORIGINS. Use distinct Worker/D1 and independent secrets, not simulator keys. Generate 32-byte base64url HMAC and session keys and a 2048-bit or larger RSA private JWK (kid, alg RS256); install via Wrangler secret put using the explicit config. Run preflight, apply remote migrations using that same config and deploy only to the approved synthetic test account. Confirm /health, /lti/jwks (public components only), /lti/config.json (no secrets). Health is liveness, not readiness. Do not claim availability until these checks pass.

## 3. ITS: one developer key and one synthetic course
Import https://<approved-host>/lti/config.json as LTI 1.3 JSON or paste its JSON. If Canvas asks for redirect URIs separately, enter exactly https://<approved-host>/lti/launch. Do not grant LTI service scopes or REST tokens. Use anonymous privacy mode; opaque LTI subject remains necessary. Enable only the test key and install by client ID in the designated course. Provide the maintainer the nonsecret client ID, deployment ID, issuer and confirmed environment/return origin; no Canvas admin access is requested.

Hosted Canvas uses centralized SSO, separate from campus Canvas UI: for test use https://sso.test.canvaslms.com/api/lti/authorize_redirect and https://sso.test.canvaslms.com/api/lti/security/jwks; beta uses sso.beta.canvaslms.com. The documented hosted test issuer is https://canvas.test.instructure.com (beta: https://canvas.beta.instructure.com). Confirm the exact issuer from ITS, not from an unverified request. Explicitly add the campus test origin to both framing configuration and deep_link_return_origins. Never use prod keys or origins in the test database. The generated placements are course navigation (disabled by default; instructor enables), assignment selection and module link selection.

## 4. Maintainer binds registration
Fill config/canvas-test-registration.example.json in a nonsecret local file. Validate both files:
```sh
npm run preflight -- --config pilot.json --registration pilot-registration.json
npm run --silent pilot:registration -- pilot.json pilot-registration.json > pilot-registration.sql
npx wrangler d1 execute DB --remote --config pilot.json --file=pilot-registration.sql
```
The generator inserts a new registration only; duplicate IDs fail instead of overwriting trust configuration. Choose the `institution` text once: it is part of every pseudonym, as are the issuer, client ID and deployment ID, so changing any of them later gives every student a new code. Review the SQL and database target before executing.

## 5. Acceptance (record browser and outcome)
- Instructor opens course navigation and creates a Deep Linking activity in an assignment and a module.
- Use repeat mode and course/activity pseudonyms, no live code or fixed parameters. Destination should show only synthetic pseudonyms; verify no raw IDs, names, email, tokens or secrets in destination request.
- Two synthetic students in distinct sections launch twice; test stable user codes and different launch IDs. Section IDs are requested via signed `$Canvas.course.sectionIds`; missing/unexpanded claims fail closed for required sections unless manually mapped. No REST credential needed. Compare actual sections in Canvas.
- Instructor can export mapping; students cannot access instructor pages. TAs cannot either until the instructor allows it under Course settings, and lose access at once when it is turned off (Canvas sends a TA the Instructor role as well, so test this with a real TA enrollment). Leave `REQUEST_CANVAS_USER_ID` at `0` unless ITS has agreed to the extra field; changing it means updating the developer key from `/lti/config.json`. Another course cannot view the first course. Replays and wrong target fail.
- Test Chrome, Firefox, Safari and mobile. Browser-bound OIDC state is required in the restricted pilot; cross-site cookie blocking may prevent iframe launches. Test top-level launch first, then embedded Deep Linking. Canvas supplies a storage target on every web launch. The tool then sets its state cookie and also stores a separate server-verified proof through the exact registered SSO origin; either one completes the launch. With neither, the launch fails closed: retry with the activity opened in a new tab. Include one approved destination on a different host from Canvas, and confirm in Chrome that it opens while embedded. Canvas mobile may not respond to postMessages, so actual mobile acceptance remains open. Never disable state binding to make an institutional test pass.
- Record HTTP failure reference and send it to maintainer, who checks the redacted Worker log. Do not share tokens, URLs with state or cookies.
- Revoke test registration and remove synthetic DB after the agreed test window. Keep evidence only under approved policy.

## References
- [Canvas developer key configuration](https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.lti_dev_key_config)
- [Canvas launch flow and Platform Storage](https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.lti_launch_overview)
- [Canvas variable substitutions](https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.tools_variable_substitutions)
- [Assignment selection](https://developerdocs.instructure.com/services/canvas/external-tools/lti/placements/file.assignment_selection_placement)
- [Module link selection](https://developerdocs.instructure.com/services/canvas/external-tools/lti/placements/file.link_selection_placement)

## Remaining institutional gates
Cloudflare account/region, privacy agreement, accessibility/VPAT, HECVAT, monitoring, retention and incident response, actual Canvas acceptance and hosted demo. Do not claim a certification or approval. Restricted pilot is for an initially empty database; changing a flag does not purge historical records or revoke old instructor cookies.

## Local browser evidence
The restricted-profile CI job runs the local signed integration tests plus Chromium navigation, keyboard focus and Deep Linking. An axe scan reports rule IDs/impact for the instructor dashboard and builder; it is preliminary evidence, not a WCAG conformance or VPAT assessment. The new cross-site simulator uses 127.0.0.1 as Canvas parent and localhost as tool/SSO, with a named storage frame. Chromium and Playwright WebKit tests explicitly strip tool cookies for embedded student launches. This is not actual Safari or institutional Canvas acceptance. Check CI at the exact reviewed commit.

## U-M submission pathway
U-M's [Canvas external app request guidance](https://teamdynamix.umich.edu/TDClient/30/Portal/KB/PrintArticle?ID=5608) describes testing in a course before final approval and asks for accessibility attestation, a HECVAT (the published article specifies Lite 3.x or higher), and an appropriate data protection agreement. Use [the external app request form](https://teamdynamix.umich.edu/TDClient/30/Portal/Requests/Service/2500/ITS-Request-Canvas-External-App) if directed by the integration team. Ask about the appropriate faculty-maintained-tool assessment and current forms, rather than suggesting an exemption. No service scopes or Canvas REST access are requested for the restricted pilot. The maintainer, not ITS, fixes implementation defects.

For a first deployment, explicitly create a new Worker and D1 in the authorized account; check `npx wrangler whoami` and the database name/UUID before changes. Use `npx wrangler d1 migrations apply DB --remote --config pilot.json` and `npx wrangler deploy --config pilot.json` only after the account/hostname are approved. Set secrets via the Cloudflare dashboard or `npx wrangler secret put HMAC_KEY_V1 --config pilot.json` (repeat for SESSION_SECRET and TOOL_PRIVATE_JWK). Never regenerate an existing HMAC key as part of a routine redeploy. The test hostname must route to that Worker. Confirm that no production registration or data is present. Browser and code tests run without Cloudflare credentials.

See [ITS operational and review worksheet](ITS-OPERATIONS-AND-REVIEW.md) for incident handling, rollback, access and data deletion ownership, HECVAT/accessibility evidence gaps. Run `node scripts/verify-pilot-host.mjs pilot.json` only after authorized deployment. This is read-only and must pass before sending ITS a registration URL.

Deep Linking is completed inside the Canvas dialog and needs no confirmation or new tab. Embedded storage-based instructor launches require an explicit first-party confirmation in the new tab before opening the dashboard. This avoids relying on cookies set during an automatic cross-site redirect. Only the explicitly enabled HTTP loopback simulator can omit Secure on the top-level Lax instructor cookie; all HTTPS deployments retain Secure.

The separate [hosted signed demonstration package](ITS-HOSTED-DEMO.md) can be deployed on two approved HTTPS origins with an independently isolated D1 and keys. It cannot be registered in real Canvas. The actual review and registration URLs remain pending authorized provisioning.

## Authoritative status
See [project status](docs/STATUS-AND-ROADMAP.md), [feature/pilot matrix](docs/FEATURES.md) and [release checklist](docs/RELEASE-CHECKLIST.md). This document applies to a **new restricted Canvas test Worker and D1**, not to the independent hosted review demo or the local simulator. No deployed URL has been verified.
