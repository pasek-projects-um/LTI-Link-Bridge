# LTI Link Bridge — ITS technical feasibility and test handoff

**Project owner:** Josh Pasek, University of Michigan.  
**Requested activity:** A limited, synthetic-account compatibility test in Canvas, subject to ITS authorization.

## Purpose and requested ITS involvement

LTI Link Bridge is a faculty-developed LTI 1.3 tool that lets instructors connect Canvas assignments and modules to external learning activities while forwarding pseudonymous identifiers. This makes it possible to associate activity results with students without sending their names, email addresses or raw Canvas identifiers to the external activity.

The implementation has passed signed simulator and browser integration tests. The remaining technical question is whether it works with an actual university Canvas installation.

**ITS is being asked to act as the Canvas-side test administrator, not as a software developer, hosting operator or ongoing support provider.** No direct Canvas developer access for the faculty developer is requested. The project owner will prepare the tool-side deployment, provide installation materials, investigate failures and make any necessary code changes.

This is a request for a controlled technical test, not production registration, permission to process real student records, or institutional security approval.

## Division of responsibilities

| Stage | ITS / authorized Canvas administrator | Project owner |
| --- | --- | --- |
| Agree test boundary | Identify an authorized nonproduction Canvas environment and any prerequisites for connecting a synthetic-only external tool | Arrange an acceptable isolated HTTPS Worker and D1 database; satisfy applicable prerequisites |
| Prepare registration | Provide the nonsecret platform issuer, authorization endpoint, JWKS URL and permitted return origins | Configure the bridge, generate tool keys, verify HTTPS endpoints and supply developer-key JSON |
| Install tool | Create a test LTI 1.3 developer key and install it in an isolated test course; communicate client and deployment IDs | Configure the matching registration and confirm readiness |
| Exercise Canvas | Use a synthetic instructor and two synthetic students in distinct sections; perform or observe the checks below | Provide the approved test destination, expected outputs and diagnostic support |
| Resolve problems | Report observed behavior and any relevant sanitized Canvas errors; repeat affected checks if feasible | Diagnose and correct the application; provide revised deployment and retest instructions |
| Conclude | Record whether the integration works, what remains untested and any institutional prerequisites for a subsequent trial | Document findings, remove test data as agreed and maintain the application |

ITS retains control of its Canvas developer key and test environment throughout. The project owner does not need a Canvas REST token, service scopes, Canvas administrator credentials or access to production student records. The proposed test does not require ITS to modify source code.

## Before testing

**The live test endpoint is not yet provisioned.** Once the permitted hosting arrangement is established, the project owner will supply a verified HTTPS base URL and its public registration configuration. No actual Canvas registration or authorized Cloudflare deployment has yet been validated.

The proposed registration uses the following endpoints on that host:

| Endpoint | Function |
| --- | --- |
| `/lti/config.json` | Generated Canvas developer-key JSON |
| `/lti/login` | OIDC login initiation |
| `/lti/launch` | Signed LTI launch and Deep Linking |
| `/lti/jwks` | Public tool signing keys |
| `/health` | Basic service health |

The developer-key configuration requests anonymous privacy, no Canvas service scopes, course navigation, assignment selection and link selection. Section membership is requested via the signed custom substitution `$Canvas.course.sectionIds`, with instructor-managed mapping as a fallback. Detailed registration and verification steps are in the [pilot runbook](ITS-PILOT-RUNBOOK.md).

## What the tool does in Canvas

1. An instructor opens the course dashboard or selects the tool through Canvas Deep Linking, creates a link to an approved HTTPS activity and selects which pseudonymous fields to forward.
2. Canvas publishes and schedules the resulting assignment or module link using its normal controls.
3. A student launches the link. The bridge verifies the signed LTI token, applies the configured repeat-visit policy, durably records the launch and redirects to the activity with the selected pseudonymous query parameters.
4. The instructor reviews course-scoped launch history and exports protected mappings for offline association with independently collected activity results.

The restricted pilot allows course- or activity-scoped identifiers and repeat visits with either stable or new generations. It disables single-use launches, deployment-wide student identifiers, live classroom codes, fixed metadata and destination arrival callbacks. It does not write grades, collect survey responses or establish that an external activity was completed.

## Canvas-side test procedure

The following is the proposed minimum test. ITS may perform the checks directly or observe them in a joint session. The project owner will prepare the corresponding tool-side configuration and expected results.

| Check | Action in Canvas | Expected result |
| --- | --- | --- |
| Installation | Register the supplied JSON and open the tool as a synthetic instructor | Course dashboard opens without an authentication error |
| Assignment Deep Linking | Select the tool when creating an external-tool assignment; configure and save a test activity | Canvas accepts the signed response and creates a usable resource link |
| Module Deep Linking | Add an activity through the module external-tool selector | The selected activity can be placed and launched |
| Student launch | Open the published link as synthetic student A | Approved destination opens with selected pseudonyms; a corresponding durable launch appears in the instructor dashboard |
| Repeat visit | Launch again as student A | Stable user code within its configured scope; distinct launch ID; generation follows the selected reuse policy |
| Student and section separation | Launch as student B in another section | Distinct student pseudonym and appropriate section pseudonym; no raw Canvas identifiers, names or email in outgoing parameters |
| Instructor authorization | Inspect the course dashboard/export as instructor; attempt access as student and, if a synthetic one is available, as teaching assistant | Instructor can access the course records; a student cannot access protected mappings, and a teaching assistant can only after the instructor turns that on in Course settings |
| Course isolation | If a second synthetic course is available, attempt to access the first course's protected records from it | Access denied |
| Browser compatibility | Repeat an embedded launch and instructor Deep Linking with third-party cookies blocked; test supported browsers including Safari and Canvas mobile where feasible | Valid launches succeed through supported browser binding; failures are safe and diagnosable |
| Failure handling | With the project owner, exercise a replay or invalid launch and an unapproved destination | No unauthorized redirect or protected data disclosure |

For the first pass, prioritize installation, assignment Deep Linking, instructor access and two student launches. Additional browser, module, course-isolation and negative tests can follow if the basic integration works. Record untested cases explicitly rather than treating them as passed.

**Reporting:** A pass/fail/not-tested result, browser and Canvas environment, short description of the behavior, and any sanitized failure-reference ID are sufficient for the project owner to investigate. Do not transmit raw JWTs, credentials, private keys or student identity exports through email or GitHub.

Stop the test if real student records enter the test database, raw Canvas identity fields or credentials reach the destination, unauthorized access succeeds, replay is accepted, or a failed durable write still produces a redirect.

## Technical and data-handling boundaries

- **Canvas to bridge:** LTI 1.3 OIDC and RS256 JWT verification, including issuer, audience, deployment, nonce, state, role and course checks. Deep Linking returns a signed response to a registered Canvas origin.
- **Bridge:** TypeScript on Cloudflare Workers, with D1 persistence. Browser binding uses a secure state cookie or Canvas Platform Storage when advertised; the dashboard has a first-party continuation path, and Deep Linking stays in the Canvas dialog.
- **Protected data:** The restricted pilot retains opaque LTI subjects and course/placement mappings, pseudonyms, launch history and instructor audit records, but suppresses name/email storage. These mappings are privacy-relevant even when the forwarded identifiers are pseudonymous. They identify a person only by the opaque LTI subject, which Canvas does not show to instructors; matching results to a class roster needs an additional identifier. The tool can request Canvas's numeric user ID for this and keep it in the protected mapping, but only if the installation enables the request and the course instructor also chooses it. Both are off, and this test does not request it. Enabling it would add the custom field `$Canvas.user.id` to the developer key and should be agreed with ITS first.
- **External destination:** Receives the selected correlation parameters and an activity-attempt ID (`generation`, always sent) in the HTTPS address it is opened with. These values are not passwords, authentication tokens or proof of completion.
- **Secrets:** Tool signing and HMAC/session keys remain in Worker Secrets. No Canvas REST credential is required.
- **Retention:** Synthetic-only isolated storage; educational-record deletion settings, backups, operational ownership and any subsequent real-data policy require separate agreement.

See the [architecture](docs/ARCHITECTURE.md), [security and data-flow worksheet](ITS-SECURITY-DATA-FLOW.md) and [operations review](ITS-OPERATIONS-AND-REVIEW.md) for details.

## Existing evidence and remaining limitations

Repository CI has tested signed LTI launches, Deep Linking, replay rejection, pseudonym scopes, section mapping, protected exports, durable recording, destination restrictions and cross-site Chromium/Playwright WebKit Platform Storage. These are synthetic-platform tests, not evidence of actual university Canvas compatibility.

Actual Canvas registration, section substitution, role semantics, course copying, Safari/mobile behavior and institutional hosting remain unverified. Manual accessibility assessment, application security/load testing and formal privacy/security approval also remain outstanding. Broader product features such as experimental randomization, ordinary non-LTI links and instructor reset of exhausted single-use attempts are outside this test.

## Outcome of the feasibility test

The desired outcome is a documented determination of whether the tool can be registered and used for its core workflow in an isolated Canvas course, together with any reproducible integration failures or constraints. A successful test would inform a separate decision about further review or a limited course trial; it would not authorize production use.

The project owner remains responsible for development, deployment preparation, remediation and documentation. Any institutional approval, hosting constraints or required review referrals remain subject to ITS processes.

## Supporting materials

- [Pilot installation runbook](ITS-PILOT-RUNBOOK.md) — detailed registration and test steps.
- [Feature and permission matrix](docs/FEATURES.md) — full application versus restricted pilot.
- [Project status](docs/STATUS-AND-ROADMAP.md) and [release checklist](docs/RELEASE-CHECKLIST.md) — current evidence and outstanding responsibilities.
- [README](README.md) — instructor workflow and local signed simulator.
- [Optional hosted synthetic demonstration](ITS-HOSTED-DEMO.md) — separate from Canvas; no live demonstration URL has yet been verified.
