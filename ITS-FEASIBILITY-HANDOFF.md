# ITS feasibility inquiry — LTI Link Bridge (test-only)

**Status:** Request for a technical feasibility conversation, not a production registration or institutional security approval. No live student records, institutional credentials, or university-controlled Cloudflare resources have been used to validate this implementation.

## Test installation materials

See [pilot runbook](ITS-PILOT-RUNBOOK.md) and [security/data-flow worksheet](ITS-SECURITY-DATA-FLOW.md). The generated Canvas developer-key JSON is served at `/lti/config.json` on an approved deployed host; it requests no service scopes and uses anonymous privacy. The restricted pilot requests section IDs via a signed Canvas custom field, not a REST token. Browser-bound state is mandatory in this profile; Canvas Platform Storage is implemented as the alternative to cookies when advertised, with a fail-closed full-window retry path. Real Canvas acceptance remains required. No hosted URL or real Canvas test is claimed.

## The specific question for ITS

Would the university permit and support an **isolated, synthetic-account Canvas test** of a custom LTI 1.3 external tool that verifies Canvas launches and forwards pseudonymous URL identifiers to instructor-approved external activities? If so, which Canvas test environment, developer-key provisioning pathway and institutional security/privacy contacts should be used?

## Intended instructor / student workflow

1. A course instructor opens the tool in Canvas and uses LTI Deep Linking to create an activity pointing to a preapproved HTTPS destination.
2. The instructor selects an activity title, student identifier scope, once/reuse/new-visit policy, optional section mapping and live code, and which outgoing identifiers/field names and fixed metadata to include.
3. A student launches from Canvas. The Worker verifies the signed LTI 1.3 token, enforces the configured reuse/class-code policy, persists a pseudonymous launch/audit row, and redirects the browser to the approved destination.
4. An instructor views course-scoped launch history and can export pseudonym/identity mappings for authorized offline joining with externally obtained activity results. The tool does **not** automatically establish that the destination loaded, that the student completed work, or that the student attended class.

## Technical components / trust boundaries

- **Canvas -> Worker:** LTI 1.3 OIDC and RS256 JWT verification (nonce, issuer, audience, deployment, role and course checks); Deep Linking return is a signed response to a validated Canvas origin.
- **Worker:** Cloudflare Workers + TypeScript. Exact LTI registered endpoints: `/lti/login`, `/lti/launch`, and `/lti/jwks`. Canvas origins must be explicitly allowlisted. Remote JWKS must use HTTPS (except local simulator).
- **D1:** Stores issuer/deployment metadata, pseudonym-related launch history, original Canvas LTI subject, optional name/email, instructor access records, sections, and protected identity mapping exports. These are **FERPA-relevant** records even though student identifiers forwarded outward are pseudonymous.
- **Worker -> external activity:** HTTPS redirect to a configured/allowlisted destination with selected URL query fields (stable keyed pseudonyms and/or unique visit identifiers). Current releases capture the ordered outbound query fields with the launch evidence. URL identifiers can be logged by the destination and are not passwords or bearer credentials.
- **Optional feature, not necessary for feasibility pilot:** A destination server can report its own arrival events using a separate server-held per-link secret. These events are recipient assertions, not independent proof of completion.
- **Credentials:** HMAC/session secrets and private signing JWK belong in Cloudflare Worker Secrets. A separate Canvas API credential is optional only if ITS approves section membership lookup.

## What the current automated evidence does and does not show

**Tested in repository CI / signed local Canvas simulator:** LTI state, nonce, roles, issuer/audience/deployment checks; signed Deep Linking response; one-use state rejection; pseudonym scope; launch/generation and section behavior; identity export controls; outbound redirect persistence and destination policy. Both CI and Local LTI Integration passed on the last merged baseline; review new workflow checks for this handoff PR before relying on it.

**Not yet tested on institutional Canvas:** real developer key, institution-specific deployment IDs, course sections, Canvas REST versus LTI identifier mapping, iframe/new-tab Safari behavior, mobile app launch, LMS role semantics, course copy/reuse, institution-approved Cloudflare deployment, load and penetration testing.

## Smallest reasonable pilot

- ITS-approved isolated Cloudflare Worker and D1 on a nonproduction hostname, with synthetic students and instructors only.
- One Canvas test course and 2+ synthetic student accounts (at least two sections); one instructor.
- LTI Deep Linking enabled, with `/lti/login`, `/lti/launch`, `/lti/jwks` registered.
- One approved HTTPS destination that displays received non-secret query parameters.
- No Canvas REST credential requested: use the signed section substitution, with manual mappings as a fallback.
- ITS specifies an approved hostname/origin, key custody, test data terms and appropriate security/privacy reviewers.

**Go/no-go evidence:** Demonstrate successful signed launch, redirect and durable log; demonstrate denied access for a student to instructor mapping CSV; demonstrate denied cross-course access and replay; prove no raw Canvas IDs/names/emails reach destination; verify section pseudonyms and actual section memberships using synthetic accounts; document browser behavior and return URL. Stop on unexpected identifiers, leakage of credentials, cross-course access, logging failures, or unauthorized data.

## Explicit deferred product scope

The following items are **not required for the initial technical compatibility question** and should not be described as implemented: persistent balanced/independent study-group randomization and shared pools; instructor self-service reset of exhausted single-use attempts; ordinary non-LTI click links; an institutional accessibility audit. The initial pilot can test authenticated LTI launches with pseudonymous fields and current CSV exports without these additions. If ITS requires any of these before test registration, they become specific follow-up requirements rather than unstated assumptions.

**Current known architectural limitation:** A once-per-student link is consumed when the bridge issues a durable redirect, even if the external destination later fails to load. Use repeat-visit mode for the synthetic pilot, not the single-use setting, until an instructor recovery flow is designed.

## Specific questions to send ITS

1. Is an institution-approved *test* LTI 1.3 developer key and Deep Linking workflow available for a faculty-developed tool, and which office provisions it?
2. Does ITS prefer Canvas test/beta or an isolated sandbox course and what exact issuer, authorization and JWKS origins should be expected?
3. How should the LTI `sub` and `context.id` be mapped (if at all) to numeric Canvas REST user/course IDs for section lookups? Are additional permissions needed?
4. Is Cloudflare Workers/D1 acceptable in principle for a synthetic-only trial? If so, who must approve account ownership, storage geography, records, key management, incident response and vendor/data-processing terms?
5. Should the tool avoid retaining name/email, or restrict identity CSV exports to particular teaching roles? What institution-specific data retention/deletion/backup policy is required?
6. Are there required Canvas iframe, top-level browser session, accessibility, Canvas mobile or institutional branding constraints?
7. What technical/security evidence would ITS require before moving from a synthetic pilot to a later approved limited course trial?

## Pointers

- Technical design, deployment prerequisites, migration checklist and registration commands: [ITS-INTEGRATION.md](ITS-INTEGRATION.md).
- Prior risk register and unvalidated assumptions: [ITS-PRE-REVIEW-AUDIT.md](ITS-PRE-REVIEW-AUDIT.md).
- Instructor/student walkthrough: [README.md](README.md).
- Offline deployment checks: `npm run preflight -- --config <approved-config> --registration <non-secret-registration>`.
- CI: `.github/workflows/ci.yml`, `.github/workflows/integration.yml`.

**No university credentials, Canvas registrations, live student data, or actual institutional security acceptance are represented by this document.**

The optional [hosted signed review demo](ITS-HOSTED-DEMO.md) has a separate deployment package, fixed synthetic identities, and access gating. It is not an institutional Canvas installation, and no live demonstration URL has been verified.

For this stage, the requested decision is limited to a synthetic compatibility trial. Formal security/accessibility documentation can be completed against the applicable ITS forms after confirming the hosting owner and assessment expectations. No authorization to handle real records is requested.
