# Social Media Affiliate Manager — Design Specification

Date: 2026-09-12

Status: Approved for implementation planning

Initial platform: Windows

Initial integrations: Facebook Pages and Instagram Professional accounts

## 1. Purpose

Build a single-user Windows desktop application for managing multiple Facebook Pages and Instagram Professional accounts. The application imports prepared video metadata from Excel, assigns content to independent per-channel queues, distributes content into configured posting slots, publishes videos through official Meta APIs, and posts a prepared affiliate comment after each successful publication.

The application is local-only. It has no cloud backend and no cloud media storage. It operates while the computer and application are running. If the computer is off, missed publications are moved to future slots rather than posted in a burst at startup.

## 2. Goals

- Connect multiple Facebook Pages and Instagram Professional accounts owned or managed by the user.
- Import video filenames, prepared captions and comments with affiliate links from Excel.
- Keep video files in their existing local folder without duplicating them.
- Suggest default destination channels while allowing per-record overrides.
- Maintain an independent automatic queue and schedule for every channel.
- Publish completed videos without editing or transcoding them.
- Post one prepared affiliate comment after each successful video publication.
- Recover safely from restarts and partial failures without duplicate posts or comments.
- Store application data and credentials locally and securely.
- Run in the Windows system tray and optionally start with Windows.

## 3. Non-goals for the MVP

- Cloud scheduling or operation while the computer is off.
- Multi-user workspaces, roles, approvals, billing, or client management.
- AI-generated captions, comments, images, or video.
- Video editing, cropping, compression, caption burning, or thumbnail generation.
- A unified inbox for reading and replying to audience comments.
- Advanced analytics or affiliate conversion tracking.
- Mobile applications.
- Platforms other than Facebook and Instagram.
- Publishing to Facebook personal profiles or unsupported Instagram consumer accounts.

## 4. Confirmed Product Decisions

- The product is for personal use by one user.
- The first platforms are Facebook Pages and Instagram Professional accounts.
- Videos are already fully edited before import.
- Video files are stored in a folder on the user's computer.
- Content metadata is imported from Excel.
- Caption and first comment are prepared before import. The affiliate URL is included in the comment when needed.
- One comment value is shared by Facebook and Instagram.
- A record may target one or more channels.
- Each channel has an independent queue and schedule.
- The system suggests default channels during import.
- The system automatically fills fixed posting slots.
- Missed posts are moved to future slots.
- The application only needs to work while the computer is on.
- The desktop stack is Electron, React, and TypeScript.
- Ant Design is the primary component system.
- FullCalendar is used for the schedule calendar.
- dnd-kit is used for queue reordering.

## 5. Platform Constraints

### 5.1 Facebook

- Publishing targets Facebook Pages, not personal profiles.
- A Page access token with the required Page tasks and permissions is used.
- Facebook Reels support direct binary upload from a local file.
- After a successful publication, the Page publishes a comment on the returned post or video object.
- Expected permissions include `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, and `pages_manage_engagement`.
- `business_management` may be required when Pages are held in a Meta Business Portfolio.

### 5.2 Instagram

- Publishing targets Instagram Professional accounts.
- Expected permissions include `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, and `pages_read_engagement` when using Facebook Login.
- The account must satisfy the requirements of the chosen Meta login path.
- A top-level comment is created on the returned Instagram media object after publication.
- URLs in Instagram comments do not provide the same click-through experience as Facebook links. The application still publishes the supplied comment exactly as prepared and presents a channel-specific warning in the import preview.
- Affiliate content must comply with Meta disclosure and branded-content requirements.

### 5.3 Personal-use access model

The MVP is built around a Meta App controlled by the same user who owns or manages the target assets. The user and test accounts are assigned roles in the Meta App Dashboard. The design does not assume Advanced Access for external customers. If the application is later distributed to unrelated users, Meta App Review and Advanced Access become a separate product phase.

## 6. Architecture

The application has four layers.

### 6.1 React renderer

Responsible only for presentation and user interaction:

- Dashboard
- Excel import wizard
- Content library
- Channel queues
- Calendar
- Meta connection management
- Schedule settings
- Publication history and error details

The renderer cannot access Node.js, the filesystem, SQLite, tokens, or Meta APIs directly.

### 6.2 Preload API

A small, typed IPC bridge exposes explicitly allowed operations to the renderer. It validates arguments on both sides of the IPC boundary. It does not expose generic filesystem, shell, database, or HTTP capabilities.

Representative operations:

- Select an Excel file and video root folder.
- Preview and confirm an import.
- Read and update content items.
- Reorder a channel queue.
- Lock or unlock a publication time.
- Pause or resume a channel.
- Start or disconnect a Meta connection.
- Retry a failed publication or comment.
- Read sanitized activity history.

### 6.3 Electron main process

The main process acts as the local backend and hosts isolated services:

- `ImportService`: parses Excel and validates records.
- `LocalMediaService`: resolves files, fingerprints them, and validates metadata.
- `ContentLibraryService`: manages imported content.
- `ScheduleService`: calculates valid future slots.
- `QueueService`: owns ordering and queue recalculation.
- `PublicationOrchestrator`: advances publication state machines.
- `FacebookAdapter`: implements Facebook-specific API calls.
- `InstagramAdapter`: implements Instagram-specific API calls.
- `MetaAuthService`: runs OAuth, discovers assets, and checks permissions.
- `TokenVault`: encrypts and decrypts secrets through Electron `safeStorage`.
- `NotificationService`: creates actionable Windows notifications.
- `AutoStartService`: controls launch-at-login behavior.
- `AuditLogService`: records sanitized operational history.

### 6.4 Local persistence

SQLite is the authoritative store for configuration, imports, schedules, queue ordering, state-machine checkpoints, remote identifiers, and history. Encrypted credential blobs are stored in SQLite but can only be decrypted by the main process through operating-system-backed protection.

Video bytes remain in the user's source folder. The database stores a normalized absolute path, an import-time relative path, file size, modification time, and content fingerprint. Missing or changed files are detected before publication.

## 7. UI Technology and UX Principles

### 7.1 Libraries

- Ant Design: layout, navigation, tables, forms, upload controls, drawers, dialogs, status indicators, and notifications.
- FullCalendar React: month, week, and list schedule views; drag-and-drop exceptions.
- dnd-kit: sortable queues.

Only Ant Design is used as the general component library. FullCalendar and dnd-kit are narrowly scoped to capabilities Ant Design does not provide well.

### 7.2 UX principles

- The normal workflow is `Import → Review → Queue → Monitor`.
- Calendar editing is an exception workflow, not the main scheduling workflow.
- Validation errors appear on the affected row and field.
- Destructive actions offer Undo where feasible.
- Facebook and Instagram are visually distinct without relying on color alone.
- Dense table mode is supported for large batches.
- FullCalendar is loaded lazily.
- Error messages lead with the action required from the user.
- Technical details are available on demand but hidden by default.

## 8. Main Screens

### 8.1 Dashboard

- Connection health for every channel.
- Next scheduled publication per channel.
- Queue length per channel.
- Failed publications and missing media.
- Estimated date when each queue will be empty.
- Quick actions for import, pause, reconnect, and retry.

### 8.2 Content library

A filterable Ant Design table shows:

- Thumbnail and filename.
- Reference ID.
- Caption and comment, including the affiliate link when provided.
- Selected channels.
- File-health status.
- Scheduled time per channel.
- Import batch.
- Publication status per channel.

The user can edit one record, apply supported changes to multiple records, archive content, or explicitly request reposting.

### 8.3 Schedule

The screen has independent Facebook and Instagram tabs. Each tab contains:

- Channel selector.
- Sortable queue.
- Calendar of assigned slots.
- Pause/resume control.
- Actions to prioritize, remove, lock, unlock, or retry.

Dragging inside the queue changes priority and recalculates only that channel. Dragging a calendar event to a specific date and time converts the publication into a locked-time exception.

### 8.4 Settings

- Meta App credentials and connections.
- Enabled and default channels.
- Per-channel posting days and time slots.
- Time zone, defaulting to `Asia/Bangkok`.
- Holiday and pause ranges.
- Retry settings.
- Launch with Windows and system-tray behavior.
- Sanitized technical history.

## 9. Excel Import Contract

### 9.1 Columns

| Column | Required | Purpose |
|---|---:|---|
| `video_filename` | Yes | MP4 filename in the selected video folder, for example `product-001.mp4`. |
| `caption` | Yes | Prepared post caption. |
| `comment` | Yes, may be empty | Prepared first comment, including the affiliate URL, shared by the selected platforms. |

The first worksheet uses these three headers. Channel selection and scheduling take place in the app after validation.

### 9.2 Folder resolution

Example:

```text
affiliate-batch/
├── content.xlsx
└── videos/
    ├── product-001.mp4
    └── product-002.mp4
```

Select `videos/` as the video root and put `product-001.mp4` in `video_filename`. The app resolves the filename within that folder and rejects directory components and paths resolving outside it.

### 9.3 Import flow

1. Choose default destination channels for the whole workbook.
2. Select the workbook and the video folder.
3. Review row-level errors and warnings in the preview.
4. Change the selected channels or skip individual rows.
5. Confirm valid rows and accept any video warnings. The app creates one queue item per selected channel and assigns future slots.

Importing never triggers immediate publication.

### 9.4 Validation

- The three headers are present in the first sheet and each accepted row has a filename and caption.
- Resolved video remains inside the selected root folder.
- File exists and is readable.
- File signature and media type are accepted.
- The app warns when the video ratio differs from 9:16 or FFprobe cannot verify it.
- The caption has at most 2,200 characters. The app passes the prepared comment, including any affiliate link, as supplied.
- Selected channels must exist. Publication additionally requires Meta authorization.

## 10. Domain Model

### 10.1 Main entities

- `MetaConnection`: one authenticated Meta identity.
- `Channel`: one Facebook Page or Instagram Professional account.
- `ImportBatch`: source workbook, video root, counts, and validation summary.
- `ContentItem`: common video, caption and prepared comment.
- `Publication`: channel-specific attempt to publish a content item.
- `ScheduleProfile`: time zone, active weekdays, slots, and exceptions.
- `PublishAttempt`: one API attempt with sanitized request context and outcome.
- `AppSetting`: local application preferences.

### 10.2 Important constraints

- A content item may have multiple publications.
- A publication belongs to exactly one channel.
- The pair `(content_item_id, channel_id)` is unique for normal publication.
- Reposting requires an explicit action that creates a new publication generation.
- Remote post and comment IDs are unique when present.
- A locked publication time cannot be moved by automatic recalculation.
- Completed, cancelled, uploading, processing, and already-published items are excluded from queue recalculation.

## 11. Automatic Scheduling

Each channel owns one schedule profile and one independent queue.

The current implementation uses Vietnam time (UTC+07). Each channel can choose active weekdays, fixed daily times and its own pause flag. Defaults are every day at 09:00, 12:00 and 19:00. Changing a profile recalculates its waiting automatic items. Manually moved items retain their assigned times until they are moved again, cancelled, or miss their slot. Cancelled items remain in history and release their slot. An already claimed operation can finish after pause.

### 11.1 Slot generation

Given the channel's time zone, active weekdays, fixed times, holidays, and pause ranges, `ScheduleService` produces valid future slots after the current time plus a small safety lead time.

### 11.2 Assignment algorithm

1. Select mutable publications in `queued` or `scheduled` state.
2. Sort by priority descending and stable queue position ascending.
3. Reserve locked publications and their slots.
4. Generate future valid slots.
5. Remove reserved and excluded slots.
6. Assign mutable publications sequentially.
7. Persist all changed assignments in one SQLite transaction.

Only the channel whose queue or schedule changed is recalculated.

### 11.3 Missed slots

On application startup or resume:

1. Find unpublished scheduled items whose scheduled time is in the past.
2. Preserve their relative order.
3. Put them ahead of other mutable queued items.
4. Clear their obsolete scheduled time.
5. Recalculate against future slots.
6. Record old time, new time, and reason in the audit history.
7. Notify the user with a channel-level summary.

The application never publishes a burst of missed content at startup.

## 12. Publication State Machine

Normal path:

```text
queued
→ scheduled
→ uploading
→ processing
→ published
→ commenting
→ completed
```

Supporting states:

- `retry_wait`: a temporary failure is waiting for retry.
- `failed`: automatic retry has ended or a permanent failure occurred.
- `cancelled`: user cancelled before publication became irreversible.

Durable checkpoints record:

- Upload session created.
- Video upload accepted.
- Media processing completed.
- Post published and remote post ID saved.
- Comment published and remote comment ID saved.

State changes and remote IDs are committed before the next external action begins. On restart, the orchestrator inspects the checkpoint and remote state rather than restarting the entire workflow.

## 13. Publishing Workflows

### 13.1 Facebook

1. Revalidate token, Page task, local media, caption, and comment.
2. Create the Reel upload session.
3. Stream local file bytes to Meta.
4. Poll upload and processing status.
5. Publish the Reel.
6. Persist the returned remote post/video ID.
7. Create the supplied comment on the published object.
8. Persist the comment ID and mark the publication completed.

### 13.2 Instagram

1. Revalidate token, account type, local media, caption, and comment.
2. Create an Instagram media container using resumable upload when available to the configured app/login path.
3. Stream local file bytes to the Meta upload endpoint.
4. Poll until the container is eligible for publishing.
5. Publish the media container.
6. Persist the returned media ID.
7. Create the supplied top-level comment.
8. Persist the comment ID and mark the publication completed.

### 13.3 Instagram feasibility gate

Before full implementation, a technical spike must verify two operations with the real Meta App and a test Professional account:

1. Complete desktop OAuth using the selected callback mechanism.
2. Publish a local Reel through resumable upload without a public media URL.

Success means the official API returns a media ID and the Reel appears on the test account. Failure blocks Instagram implementation and requires a design revision. The fallback is not to add hidden cloud storage or an unofficial browser automation path.

## 14. Affiliate Comment Behavior

- The application publishes the Excel `comment` value exactly as supplied.
- The same source comment is used for Facebook and Instagram.
- Comment publication starts only after a remote post/media ID is durably stored.
- A comment failure does not change a successful post into a failed post.
- A failed comment can be retried independently.
- The UI distinguishes `post published / comment failed` from full success.
- The application uses the prepared comment without adding or rewriting a product URL.
- The application never mass-rewrites disclosure language.
- The user remains responsible for platform disclosure, affiliate-program, and content-policy compliance.

## 15. Meta Authentication and Credentials

### 15.1 Configuration

The user supplies the App ID and App Secret for a personal Meta App. The secret is never embedded in source code or a distributed binary.

### 15.2 OAuth flow

1. Main process generates a high-entropy state value.
2. Electron opens the system browser.
3. Meta redirects to the registered local callback.
4. The main process validates state before exchanging the authorization code.
5. Tokens and expiry metadata are encrypted through `safeStorage`.
6. The application retrieves Pages, Page tasks, Page access tokens, and linked Instagram account IDs.
7. Required permission and asset checks run before enabling a channel.

The exact callback form is validated during the same feasibility spike as Instagram upload. OAuth never occurs inside an embedded renderer webview.

### 15.3 Token health

- Check token validity at startup and before publication.
- Display the exact channel affected by missing permission or revoked access.
- Pause only affected channels.
- Reconnection replaces the encrypted credential material and revalidates assets.
- Logs redact access tokens, authorization codes, App Secret, and signed request values.

## 16. Error Handling and Recovery

### 16.1 Temporary failures

Examples include network loss, timeout, Meta server errors, and rate limiting.

- Retry after approximately 1, 5, and 15 minutes, honoring a longer server-provided retry time.
- Continue from the latest durable checkpoint.
- Do not block later independent publications.
- After automatic retries end, mark the affected step failed and notify the user.

### 16.2 User-action failures

Examples include revoked token, expired authorization, removed Page access, or a missing local file.

- Pause the affected channel or publication.
- Show a direct recovery action such as Reconnect or Locate file.
- After recovery, return the publication to the queue and assign a future slot.

### 16.3 Permanent content failures

Examples include unsupported media, rejected content, or platform length limits.

- Do not retry automatically.
- Preserve the record and sanitized Meta error.
- Allow editing or replacement followed by an explicit retry.
- Assign the retried publication to a future slot.

### 16.4 Restart recovery

- Unstarted missed items are rescheduled.
- Active uploads are inspected and resumed or safely restarted according to session status.
- Published posts without comments resume at comment creation only.
- Completed publications are never repeated.

## 17. Notifications and Observability

Windows notifications are reserved for actionable events:

- Publication or comment exhausted retries.
- Channel requires reconnection.
- Scheduled media is missing or changed.
- A channel scheduler is paused.
- Missed publications were moved at startup.

The application stores structured local logs with timestamps, channel, content reference, publication state, attempt number, Meta error category, and sanitized diagnostic details. Raw secrets and full authorization headers are never stored.

## 18. Testing Strategy

### 18.1 Unit tests

- Workbook parsing and column mapping.
- Required-field and URL validation.
- Safe path resolution and root containment.
- Duplicate detection and fingerprints.
- Slot generation across weekdays, holidays, pauses, and time zones.
- Stable priority ordering.
- Independent channel recalculation.
- Locked-time behavior.
- Missed-slot rescheduling.
- Publication state transitions.
- Retry classification and backoff.
- Redaction of secrets.
- IPC input validation.

### 18.2 Integration tests

- SQLite transactions and migrations.
- Import preview and commit consistency.
- Renderer-to-main IPC contracts.
- Queue changes reflected in calendar state.
- Restart recovery from each durable checkpoint.
- Encrypted credential round-trip on Windows.
- Adapter tests against deterministic mock Meta responses.

### 18.3 Live Meta tests

Using a dedicated Facebook Page and Instagram Professional test account:

1. Authenticate and discover channels.
2. Publish a Facebook Reel from a local file.
3. Create and verify its affiliate comment.
4. Publish an Instagram Reel from a local file through resumable upload.
5. Create and verify its affiliate comment.
6. Interrupt the network during upload and verify recovery.
7. Exit after post publication but before comment creation and verify comment-only recovery.
8. Revoke authorization and verify channel pause and reconnection.

## 19. MVP Acceptance Criteria

The MVP is complete when all of the following are demonstrated:

- A valid workbook and video folder can be imported.
- Invalid records are identified before queue creation.
- Multiple owned or managed Facebook Pages and Instagram Professional accounts can be connected and selected.
- Default destination channels are suggested and can be overridden per record.
- Each channel maintains an independent automatic queue.
- Fixed posting schedules, holidays, pause ranges, priority, and locked exceptions work.
- Missed items move to future slots without burst publishing.
- Facebook video and comment publishing succeeds from local media.
- Instagram video and comment publishing succeeds from local media through the validated official flow.
- Restart recovery does not duplicate a post or comment.
- Failures are isolated, actionable, and visible in history.
- The app runs in the system tray and can start with Windows.
- Data and credentials remain local; no application cloud backend or media storage is used.

## 20. Implementation Sequence Constraint

The first implementation plan must begin with the Meta feasibility spike, followed by the durable local domain model and scheduler. UI breadth and full import workflows must not be implemented before the spike confirms the two critical Instagram operations. This prevents completing a large desktop interface around an invalid local-only integration assumption.

## 21. Primary References

- Meta Instagram API official workspace: https://www.postman.com/meta/instagram/documentation/23987686-9386f468-7714-490f-9bfc-9442db5c8f00
- Meta Facebook Reels publishing: https://www.postman.com/meta/facebook/folder/simabyk/reels-publishing
- Facebook Object Comments: https://developers.facebook.com/docs/graph-api/reference/object/comments/
- Instagram comment moderation: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/comment-moderation
- Ant Design Table: https://ant.design/components/table/
- FullCalendar React: https://fullcalendar.io/docs/react
- FullCalendar event drop behavior: https://fullcalendar.io/docs/eventDrop
