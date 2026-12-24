# Feature and permission matrix

**Implemented** means the code exists and has local/CI evidence; **not** necessarily independently tested or authorized by a university. The **restricted pilot** limits the more permissive development application. Feature differences below are intentional.

| Feature | Development/full application | Restricted synthetic Canvas pilot |
| --- | --- | --- |
| LTI 1.3 OIDC, signed JWT, nonce/state/replay, issuer/audience/deployment | Implemented | Enabled |
| Canvas Deep Linking, instructor link builder | Implemented | Enabled |
| Canvas developer key JSON and JWKS | Implemented | Enabled on approved HTTPS host |
| Canvas Platform Storage for blocked third-party cookies | Implemented, Chromium/WebKit simulator-tested | Available where platform supplies storage target; real Safari/Canvas unverified |
| Instructor dashboard, protected course-scoped mapping/launch CSV | Implemented | Instructor role; teaching assistants only where the course instructor allows it; admin-only roles denied |
| Stable pseudonymous student code | Deployment-, course-, or activity-scoped | **Course or activity only** |
| Course and section pseudonyms | Implemented | Enabled; signed `$Canvas.course.sectionIds` and manual instructor mapping |
| Optional Canvas REST enrollment API | Implemented, only synthetic-tested | **Disabled; no REST token requested** |
| Unique launch ID, stored launch attempt and generation | Implemented | Enabled |
| Once per student (one redirect) | Implemented | **Disabled** (destination failure would exhaust quota) |
| Reopen same / create new generation on each visit | Implemented | Enabled |
| Activity-attempt ID (`generation`) sent to the destination | Always sent; stable per student when the same generation is reopened | Always sent |
| Course setting: teaching assistants may use the instructor pages, exports included | Off until the course instructor turns it on | Same |
| Course setting: keep the numeric Canvas user ID in the identity mapping, for roster matching | Off until the course instructor turns it on, and available only where the installation sets `REQUEST_CANVAS_USER_ID=1` | Same; the pilot configuration leaves the installation switch at `0` |
| Role label on each launch; staff and Student View not counted as students | Implemented | Enabled |
| Re-pointing a Canvas assignment to another activity | Confirmed by an instructor's first visit | Enabled |
| Reusing an activity after a Canvas course copy | **Not implemented**; copied items explain this | Not implemented |
| Editing, pausing or retiring an activity | **Not implemented** | Not implemented |
| Instructor-selected outgoing parameter names | Implemented | Enabled |
| Exact outgoing query-name/value snapshot in D1 | Implemented for new launches | Enabled |
| Stable per-link participation pseudonym | Implemented | Available by field selection |
| Fixed additional URL metadata fields | Implemented | **Disabled** |
| Live class/session code and admission | Implemented | **Disabled** |
| Server-side destination arrival callback | Implemented | **Disabled** |
| Destination-side JS event helper | Available to external app developers | Optional, not required, not sent to Bridge |
| Educational-record scheduled deletion | Opt-in with explicit policy | **Disabled until approved**; transient authentication cleanup still runs |
| Balanced/randomized student groups/shared pools | **Not implemented** | Not implemented |
| Ordinary unauthenticated click links | **Not implemented** | Not implemented |
| Instructor reset for consumed one-use attempts | **Not implemented** | Not implemented |
| Gradebook writeback/automatic survey completion | **Not implemented** | Not implemented |
| Standalone hosted synthetic demonstration | Source/tests/dry-run builds complete | **Separate environment**, not an actual Canvas test; no verified public URL |

## Terminology and evidence limits

- **Canvas subject:** Signed opaque LTI `sub` and context/placement claims; used internally for authorization and sensitive mapping CSV. Pseudonymization is **not anonymity**. The restricted profile suppresses name/email storage but still retains this opaque subject.
- **User code:** HMAC-derived identifier scoped by instructor choice; designed to connect repeat visits. **Participation code:** different, stable per student/activity for joining an external survey's independently collected responses offline. Neither code authenticates a destination user.
- **Course/section code:** HMAC identifiers rather than raw Canvas IDs. When multiple sections are known, the instructor-managed section has priority; otherwise the lexicographically first section supplies the single outgoing `section`.
- **Link definition:** Instructor-created bridge configuration. **Canvas placement/resource-link ID:** signed Canvas identifier for a particular assignment/module placement; single-use and stable generation rules are placement-scoped.
- **Launch:** A particular accepted, durable redirect attempt; new UUID each successful visit. **Generation:** an activity instance, potentially reused across visits. The destination must implement its own resume/state handling. **Click attempt:** only a launch reaching the bridge's generation-policy check; Canvas-blocked/unpublished clicks never arrive.
- **Issued redirect:** A recorded 303, **not proof** that the destination loaded, the student completed work, or attended class. Optional arrival callback is a destination-server statement, not independent completion proof.
- **URL fields:** User/course/section/participation/launch/generation/live-session identifiers may be recorded in destination and browser logs. They are correlation fields and **must never be treated as passwords**.

## Instructor workflow and boundary

An authorized instructor opens the course dashboard through Canvas, creates a link with an allowlisted HTTPS URL, chooses allowed pseudonym/reuse/forwarding settings, optionally uses a signed Deep Linking return, and finishes publishing and scheduling **in Canvas**. Saving a bridge link alone does not create a Canvas assignment. The instructor may see protected mappings/CSV for offline join with independently exported survey responses. Canvas itself governs assignment availability, deadlines, differentiated recipients and grades; the bridge neither duplicates those rules nor grades submissions.

## Scope differences that matter

[Issue #2](https://github.com/pasek-projects-um/LTI-Link-Bridge/issues/2) originally called for a strictly one-way tool and *excluded* callbacks/live-session tracking. Later development added both as optional features to the unrestricted application. They are deliberately disabled for the ITS pilot, which remains a one-way launch and export tool. Likewise, experimental group randomization and non-LTI clicks remain unbuilt; do not describe issue #2 as entirely implemented. The historical [December 3 audit](../ITS-PRE-REVIEW-AUDIT.md) describes earlier missing fields that have since been built; refer to this matrix for current claims.
