# Meta Feasibility Gate Results

**Date:** 2026-09-15

**Graph API version:** v26.0

**Verdict:** BLOCKED — live validation inputs have not yet been supplied

## Scope

This gate validates Facebook Device Login from a Windows desktop app, discovery of a managed Facebook Page and its linked Instagram Professional account, direct upload of one local video to each platform, publication, and creation of one prepared top-level comment on each resulting post.

No credentials, access tokens, video content, or user data are recorded in this report.

## Official API Evidence

- Facebook Reels publishing uses a create session, a binary upload to `rupload.facebook.com`, optional processing-status polling, and a finish/publish request: <https://www.postman.com/meta/facebook/folder/simabyk/reels-publishing>
- Instagram content publishing documents `upload_type=resumable` for Facebook Login for Business, direct local upload to `POST https://rupload.facebook.com/ig-api-upload/<API_VERSION>/<IG_MEDIA_CONTAINER_ID>`, status polling, and media publication: <https://developers.facebook.com/documentation/instagram-platform/content-publishing>
- Instagram explicitly supports creating a top-level comment with `POST /<IG_MEDIA_ID>/comments?message=<MESSAGE_CONTENT>`: <https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments>
- Standard Access is documented for professional accounts owned or managed by the app user and added to the app dashboard; Advanced Access applies when serving accounts the app user does not own or manage: <https://developers.facebook.com/documentation/instagram-platform/comment-moderation>
- Meta requires HTTPS for OAuth redirects, so a plain-HTTP loopback callback is not a supported login route: <https://developers.facebook.com/documentation/facebook-login/security#https>
- Facebook Login for Devices avoids a local callback: the app requests a code, opens `facebook.com/device`, and polls for the resulting user access token: <https://developers.facebook.com/documentation/facebook-login/for-devices>

## Implemented Proof Sequence

1. Request a Device Login code using the App ID and Client Token with the exact publishing scopes.
2. Open `facebook.com/device` in the system browser with the user code prefilled and poll at Meta's required interval.
3. Receive the user access token and query `/me/accounts?fields=id,name,tasks,access_token,instagram_business_account`.
4. For Facebook, create a Reel session, stream the local file with `offset` and `file_size`, poll readiness, finish publishing, and create a comment.
5. For Instagram, create a resumable Reel container, stream the local file to the Instagram resumable-upload host, poll until `FINISHED`, publish the container, and create a comment.
6. Emit only remote post and comment IDs. Tokens and App Secret are excluded from output and errors.

## Automated Evidence

- `npm run test:run`: PASS — 12 tests in 7 files.
- `npm run typecheck`: PASS.
- `npm run lint`: PASS with no warnings.
- Running `npm run spike:meta` without `.env`: safely stops with `Missing or invalid Meta spike configuration`; no supplied value is echoed.

## Blocking Inputs

Live validation cannot proceed until the repository-local ignored file `app/.env` contains:

- Meta App ID and Client Token for the user's development app.
- A managed Facebook Page ID linked to an Instagram Professional account.
- An absolute path to a compliant local MP4.
- A disposable caption and comment containing a non-sensitive affiliate or test URL.

The user must enable **Login from Devices** under Facebook Login settings and add the Facebook profile, Page, and Instagram Professional account as appropriate app roles/test assets while the Meta app remains in development mode.

## Exit Criteria

Change the verdict to `PASS` only after all four remote IDs are returned and both posts and both comments are manually visible exactly once. If OAuth or Instagram resumable upload fails with correctly configured test assets, retain `BLOCKED`, add sanitized error codes and endpoint outcomes, and return to design before Task 3.
