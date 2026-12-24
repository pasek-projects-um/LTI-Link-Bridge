# Canvas Test installation — administrator quick guide

**Status: preparation only.** Target: `lti-test-pasek` in the designated Canvas Test sub-account. No production installation or real student records. The maintainer will supply the actual approved HTTPS configuration URL before registration; do not install using placeholders.

## 1. Before registration — maintainer (Josh)

Deploy the restricted pilot to an authorized, isolated HTTPS Worker and D1 database, with independent secrets and approved test destinations. Verify the host using the [pilot runbook](ITS-PILOT-RUNBOOK.md). Send the administrator the actual configuration URL (ending in `/lti/config.json`). Confirm that synthetic test accounts and hosting/data handling are authorized. Canvas Test is a copy of production, not automatically a synthetic-data environment.

## 2. Register the LTI 1.3 developer key — Canvas root administrator

1. In **Canvas Test**, open Admin → root account → Developer Keys → + Developer Key → + LTI Key (labels may vary by Canvas version).
2. Name the key **LTI Link Bridge (test only)**. Choose **Enter URL** and supply the maintainer's configuration URL, or choose **Paste JSON** and paste the contents of that URL.
3. Review the generated settings before saving:

| Setting | Expected value |
|---|---|
| OIDC initiation | Approved tool origin + `/lti/login` |
| Target link URI and allowed redirect URI | Approved tool origin + `/lti/launch` |
| Public JWK URL | Approved tool origin + `/lti/jwks` |
| Privacy | Anonymous (opaque LTI subject still required) |
| LTI Advantage service scopes | None |
| Custom field | `bridge_section_ids=$Canvas.course.sectionIds` only. A second field, `bridge_canvas_user_id`, appears only if the installation was set to request the numeric user ID; it is not part of this test |
| Placements | Course navigation (admin visibility, disabled by default), assignment selection, module link selection |

4. Save and enable the key in **Test only**. Copy its Client ID. Do not install at the root or sub-account level: the intended deployment is the single test course. Confirm the key's availability is consistent with ITS test policy.

No Canvas REST token, shared secret, gradebook access or roster service permission is requested.

## 3. Install in the test course — Josh, or administrator if necessary

1. Open `lti-test-pasek` → Settings → Apps → View App Configurations → + App.
2. Choose **By Client ID**, enter the Client ID from step 2, submit and confirm installation.
3. In the installed tool's configuration menu, retrieve **Deployment ID**. If the installation controls are unavailable, the administrator can assign the Tool Installer role or perform this course-level step.
4. Under Settings → Navigation, enable LTI Link Bridge if needed and save. Do not launch until the maintainer confirms registration is bound.

## 4. Return registration details — Canvas administrator / course installer

Send the maintainer the following non-secret configuration values privately:

- Client ID and Deployment ID.
- Exact Canvas Test UI origin, LTI issuer, OIDC authorization URL, JWKS URL and any distinct Deep Linking return origin.
- Confirmation of the test course, enabled placements and signed section substitution.

Hosted Canvas Test commonly uses issuer `https://canvas.test.instructure.com`, authorization `https://sso.test.canvaslms.com/api/lti/authorize_redirect` and JWKS `https://sso.test.canvaslms.com/api/lti/security/jwks`. Confirm these for the actual environment; do not substitute production endpoints. Do not send private keys, tokens, cookies or student records.

## 5. Bind and test — Josh

Validate and insert the registration into the isolated D1 database using the [pilot runbook](ITS-PILOT-RUNBOOK.md#4-maintainer-binds-registration). Then test instructor navigation, assignment/module Deep Linking, synthetic student launches, pseudonym stability, section mappings, instructor export and access isolation. Josh handles code changes and redeployment; ITS assists with Canvas configuration and troubleshooting as needed. No production approval is implied.

## Monthly refresh

Canvas Test refreshes on the third Saturday of each month. After refresh, verify sub-account permissions, course existence, developer key and installation; recreate missing test resources and rebind any changed IDs using the reviewed registration procedure. Never assume an old deployment ID remains valid. Keep the instructions here rather than relying on a Canvas page that may disappear. Remove or disable obsolete test registrations and follow the agreed test-data retention policy.

Reference: [Canvas developer-key configuration](https://developerdocs.instructure.com/services/canvas/external-tools/lti/file.lti_dev_key_config). For broader scope and constraints, see [ITS feasibility handoff](ITS-FEASIBILITY-HANDOFF.md).
