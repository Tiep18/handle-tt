# Meta Feasibility Gate Results

**Updated:** 2026-12-11

**Graph API:** v26.0 for Graph requests, v27.0 Facebook upload URL returned by Meta.

**Result:** API verification passed. Manual visibility and exact-once checks on both platforms remain open.

Facebook Login for Business succeeded in the Windows Electron app. The app uses a configuration ID and intercepts the registered HTTPS loopback callback. Page discovery uses `/me/accounts` and can fall back to Business Portfolio discovery when the token includes `business_management`.

## Live API evidence

| Platform | Reel | Top-level comment ID |
|---|---|---|
| Facebook | [122133197115026257](https://www.facebook.com/reel/122133197115026257) | `122133197115026257_1238722585481169` |
| Instagram | `17921771073498754` | `17896972269685218` |

The test used a local H.264/AAC MP4, 1080×1920, approximately 52 seconds. Facebook publication and its comment were verified across separate runs using the same Reel. Instagram resumable upload, publication and creation of a top-level comment returned successful responses in the follow-up run. The consolidated adapter fixes are in commit `ca669a6`.

Both upload endpoints rejected the original request with HTTP 400. Uploads succeeded with matching `Content-Length`, `X-Entity-Length` and `file_size`. Facebook required the finish request before waiting for publication. The Facebook comment succeeded using the Page-scoped post ID. Instagram publication used the Page token and its comment used the Facebook user token.

## Remaining acceptance checks

- Confirm the two Reels and two comments are manually visible exactly once. The original manual acceptance criterion remains open.
- Run the consolidated desktop workflow with controlled accounts from Excel through the scheduler. The scheduler has been exercised with test adapters.

References: [Facebook Reels Publishing](https://developers.facebook.com/documentation/video-api/guides/reels-publishing), [Instagram Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Instagram Comments](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments).
