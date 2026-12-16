# Handle TT Phase 3 — YouTube Shorts & Multi-Platform Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend Handle TT to support YouTube Shorts (Google OAuth 2.0 + PKCE, chunked Resumable Upload, first comment, per-channel privacy settings, error isolation) and a unified 5-column content model (`video_filename`, `title`, `description`, `tag`, `comment`) across Facebook, Instagram, and YouTube.

**Architecture:** Generalize `meta_connections` into multi-provider `platform_connections` (`'meta' | 'youtube'`), add encrypted `app_secrets` DPAPI storage (`defaultYoutubeClientSecret`, `youtubeClientSecret:<connectionId>`), introduce shared pure content normalization (`contentFormat.ts`), dispatch publishing through `publishDispatcher` (`metaPublisher` / `youtubePublisher`), extend `errorClassifier` for `YouTubeApiError`, and update the 5-view React/Ant Design 6 App Shell.

**Tech Stack:** Electron 39 (bundled Node 22 `node:sqlite` + `safeStorage`), React 19, TypeScript 5, Ant Design 6, `@ant-design/icons`, ExcelJS, Zod, Vitest 5 (`npm run test:run` via Electron Node 22), `@testing-library/react`, electron-vite, electron-builder.

**Spec:** `docs/superpowers/specs/2026-12-16-youtube-shorts-multi-platform-design.md`

## Global Constraints

- Windows (`x64`) local-only desktop app; no cloud backend or external media hosting.
- Renderer runs sandboxed (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`); all IPC requests are validated with Zod in the main process (`registerImport.ts`).
- Encrypt secrets and tokens via Electron `safeStorage`; never persist plaintext `clientSecret`, `accessToken`, or `refreshToken` in `app_settings`, `audit_events`, logs, UI errors, or IPC responses to the renderer.
- Google Desktop OAuth MUST use the system browser (`shell.openExternal`), PKCE (`S256`), `access_type=offline`, `prompt=consent`, `client_id` + `client_secret` + `code_verifier` at token exchange, and a loopback `http://127.0.0.1:0/oauth/callback` server.
- YouTube limits: `title` 1–100 chars, `description` ≤ 5,000 chars, tags disallow `<` and `>` and total quoted comma-joined length ≤ 500 chars; Meta composed caption (`title` + `description` + `#hashtag`) must be non-empty and ≤ 2,200 chars.
- Never auto-retry `ambiguous_publish` (transport/timeout error during final YouTube upload chunk, Facebook `finish`, or Instagram `media_publish`) and never auto-retry daily quota errors (`quotaExceeded`, `dailyLimitExceeded`, `uploadLimitExceeded`).
- SQLite migrations in `ImportQueue` must be idempotent and upgrade Phase 2 databases (`meta_connections`, 3-column `import_queue`) without losing tokens, channels, schedules, or queued items.
- Every task must keep `npm run typecheck`, `npm run lint` (0 errors, 0 warnings), and `npm run test:run` (0 skipped) green. (Run commands in PowerShell using `;`, never `&&`.)

## Review Focus

1. **Phase 2 → Phase 3 SQLite upgrade safety:** Opening a Phase 2 database with `meta_connections` and caption-only `import_queue` rows must rename/migrate to `platform_connections` (`provider = 'meta'`, `externalAccountId`), preserve `import_channels` foreign keys, backfill `import_queue.description = caption`, and stay idempotent when reopened (pinned in Task 2).
2. **Reconnecting a disconnected custom-OAuth YouTube account:** `disconnectConnection` must wipe `channel_credentials` (`accessToken` + `refreshToken`) while keeping encrypted `youtubeClientSecret:<connectionId>` in `app_secrets`; `reconnectConnection` must resolve `clientSecret` strictly for the matching `clientId`, verify returned `youtubeChannelId` matches the target connection, and reject mixing in `defaultYoutubeClientSecret` when `clientId` differs (pinned in Tasks 2, 3, 5).
3. **Final-chunk upload drop vs. `308`/429/5xx transient retry vs. daily quota:** Transport failure on the final chunk (`end + 1 === total`) of `videos.insert` must raise `YouTubeApiError` with `ambiguousPublish = true` → `review` (0 retries); mid-upload `429`/`5xx` → `retry_wait` (1/5/15m); `quotaExceeded`/`dailyLimitExceeded`/`uploadLimitExceeded` → `permanent` → `review` (0 retries) (pinned in Tasks 4 & 5).
4. **Legacy 3-column vs. 5-column Excel enforcement in both UI and main IPC:** Selecting YouTube on a legacy 3-column row must auto-derive `title` from the first non-empty line of `description` (≤ 100 chars) and require warning acceptance; selecting YouTube on a 5-column row with empty `title` or invalid tags, or Meta with >2,200 composed caption, must block `save` both in `ImportPage` and server-side in `registerImport` (pinned in Tasks 1, 5, 8).
5. **Secret & token non-leakage:** `defaultYoutubeClientSecret` must stay in encrypted `app_secrets`, `appSettings()` must expose only `hasDefaultYoutubeClientSecret: boolean`, `redactSecrets` must scrub `client_secret` and `refresh_token`, and OAuth/API error messages must never expose secrets or bearer tokens (pinned in Tasks 2, 3, 5, 6).

---

## Planned File Structure

```text
app/
├── README.md                                        # Task 8: YouTube OAuth setup, 5-column Excel, quota notes
├── src/
│   ├── shared/
│   │   ├── contentFormat.ts                         # Task 1: parseTags, toHashtag, composeMetaCaption, YouTube rules
│   │   ├── importTypes.ts                           # Task 1: PlatformConnectionSummary, AppSettings, QueueItem, ImportApi
│   │   └── importWarnings.ts                        # Task 1: YouTube URL warning + 3-platform multi-channel guard
│   ├── main/
│   │   ├── index.ts                                 # Task 5: Wire publishDispatcher in Scheduler constructor
│   │   ├── desktopNotifications.ts                  # Task 5: Provider-agnostic reconnect/video failure labels
│   │   ├── import/
│   │   │   ├── readImport.ts                        # Task 1: 5-column reader + backward-compatible 3-column reader
│   │   │   ├── importQueue.ts                       # Task 2: platform_connections, app_secrets, yt options, 4-field queue
│   │   │   └── registerImport.ts                    # Task 5: YouTube IPCs, encrypted secret setting, save validation
│   │   ├── meta/
│   │   │   ├── oauthServer.ts                       # Task 3: Localized callback page option + port-0 verification
│   │   │   └── connectAccount.ts                    # Task 2: Save provider='meta' & externalAccountId
│   │   ├── youtube/
│   │   │   ├── youtubeOAuth.ts                      # Task 3: Google OAuth Desktop PKCE (S256) + shell.openExternal
│   │   │   ├── connectYoutubeAccount.ts             # Task 3: Connect & reconnect YouTube/Brand channels + secret store
│   │   │   ├── youtubeClient.ts                     # Task 4: YouTubeApiError + auto token refresh + redaction
│   │   │   └── youtubeAdapter.ts                    # Task 4: 8 MiB chunked resumable upload + commentThreads.insert
│   │   └── scheduler/
│   │       ├── metaPublisher.ts                     # Task 5: Compose Meta caption via composeMetaCaption
│   │       ├── youtubePublisher.ts                  # Task 5: Credential decryption, token refresh persist, YouTubeAdapter
│   │       ├── publishDispatcher.ts                 # Task 5: Unified facebook/instagram/youtube publisher router
│   │       ├── errorClassifier.ts                   # Task 5: Classify YouTubeApiError + MetaApiError uniformly
│   │       └── scheduler.ts                         # Task 5: Use PlatformConnectionSummary & platform-agnostic logs
│   ├── preload/
│   │   └── index.ts                                 # Task 5: Expose connectYoutubeAccount, setChannelYoutubeOptions, 4-field update
│   └── renderer/src/
│       ├── App.tsx                                  # Task 6: PlatformConnectionSummary, YouTube handlers, AppShell wiring
│       ├── assets/workspace.css                     # Task 6: .platform-badge--youtube styling
│       ├── components/
│       │   ├── PlatformBadge.tsx                    # Task 6: YoutubeFilled badge support
│       │   ├── QueueItemDrawer.tsx                  # Task 7: 4-field editor, counters, FB/IG live preview
│       │   └── ChannelScheduleDrawer.tsx            # Task 7: YouTube privacyStatus & madeForKids controls
│       └── pages/
│           ├── AccountsSettingsPage.tsx             # Task 6: Meta + Google OAuth defaults & Add YouTube modal
│           ├── OverviewPage.tsx                     # Task 6: Provider-aware account alerts & channel health
│           ├── AuditLogPage.tsx                     # Task 6: Provider-neutral connection filter labels
│           ├── QueuePage.tsx                        # Task 7: YT filter chip + title/description cell display
│           └── ImportPage.tsx                       # Task 8: 5-column preview, legacy warning, YouTube/multi-platform guards
└── tests/unit/
    ├── main/
    │   ├── contentFormat.test.ts                    # Task 1: Tags, Meta composition, YouTube metadata limits
    │   ├── importWarnings.test.ts                   # Task 1: YouTube link warnings & same-platform 2+ channel rules
    │   ├── importQueue.test.ts                      # Task 1: 5-column & legacy 3-column workbook reading
    │   ├── multiAccountStore.test.ts                # Task 2: Phase 2 migration, app_secrets, yt options, custom secret persistence
    │   ├── queueManagement.test.ts                  # Task 2: 4-field updateScheduledItem validation by platform
    │   ├── errorClassifier.test.ts                  # Task 5: YouTube auth/quota/ambiguous/transient classification
    │   ├── schedulerResilience.test.ts              # Task 5: YouTube job auth isolation, quota stop, final-chunk review
    │   └── multiAccountIpc.test.ts                  # Task 5: YouTube connect/reconnect/settings/save validation IPC
    ├── meta/
    │   └── oauthServer.test.ts                      # Task 3: Port-0 binding & localized callback HTML assertions
    ├── youtube/
    │   ├── youtubeOAuth.test.ts                     # Task 3: PKCE S256, scopes, client_secret token exchange
    │   ├── connectYoutubeAccount.test.ts            # Task 3: Connect/reconnect channel verification & secret fallback
    │   ├── youtubeClient.test.ts                    # Task 4: Token refresh, invalid_grant, redaction
    │   └── youtubeAdapter.test.ts                   # Task 4: 8 MiB chunked 308->200, final-chunk drop, commentThreads
    └── renderer/
        ├── AccountsSettingsPage.test.tsx            # Task 6: Google defaults mask & Add YouTube modal
        ├── ShellOverviewAudit.test.tsx              # Task 6: YouTube connection badges & Overview/Audit rendering
        ├── QueuePage.test.tsx                       # Task 7: YT filter chip, 4-field QueueItemDrawer, ChannelScheduleDrawer YT options
        └── ImportPage.test.tsx                      # Task 8: 5-column studio, legacy warning, YT multi-channel block
```

---

### Task 1: Unified Content Model, 5-Column/Legacy-3-Column Excel Reader & Multi-Platform Warnings

**Files:**
- Create: `app/src/shared/contentFormat.ts`
- Modify: `app/src/shared/importTypes.ts`
- Modify: `app/src/shared/importWarnings.ts`
- Modify: `app/src/main/import/readImport.ts`
- Create: `app/tests/unit/main/contentFormat.test.ts`
- Modify: `app/tests/unit/main/importWarnings.test.ts`, `app/tests/unit/main/importQueue.test.ts`

**Interfaces:**
- Consumes: Existing `app/src/shared/importTypes.ts`, `app/src/shared/importWarnings.ts`, `app/src/main/import/readImport.ts`.
- Produces:
  - `app/src/shared/importTypes.ts`:
    - `export type PlatformProvider = 'meta' | 'youtube'`
    - `export type ChannelPlatform = 'facebook' | 'instagram' | 'youtube'`
    - `export type YouTubePrivacyStatus = 'public' | 'unlisted' | 'private'`
    - `export type PlatformConnectionStatus = 'active' | 'reconnect_required' | 'disconnected'` (keep `export type MetaConnectionStatus = PlatformConnectionStatus` alias for Task 1 compile compatibility)
    - `export interface PlatformConnectionSummary { id: string; provider?: PlatformProvider; externalAccountId?: string; metaUserId?: string; name: string; appId: string; configId: string; graphVersion: string; status: PlatformConnectionStatus; lastError: string | null; grantedScopes: string[]; declinedScopes: string[]; connectedAt: string; updatedAt: string }` *(Task 1 keeps `provider`/`externalAccountId`/`metaUserId` optional plus `export type MetaConnectionSummary = PlatformConnectionSummary` so existing callers pass `typecheck`; Task 2 populates `provider` + `externalAccountId`, and Task 6 makes them required once renderer callers switch)*
    - Extended `Channel`: `platform: ChannelPlatform`, optional `youtubePrivacy?: YouTubePrivacyStatus`, `youtubeMadeForKids?: boolean`
    - Extended `AppSettings`: `defaultYoutubeClientId?: string; hasDefaultYoutubeClientSecret?: boolean` *(made required in Task 2/6)*
    - `export interface AppSettingsPatch extends Partial<Omit<AppSettings, 'hasDefaultYoutubeClientSecret'>> { defaultYoutubeClientSecret?: string }`
    - Extended `ImportRow`: `{ rowNumber: number; filename: string; videoPath: string | null; title?: string; description?: string; tags?: string[]; caption: string; comment: string; legacyFormat?: boolean; error: string | null; warning: string | null }` *(always populated by `readImport.ts` in Task 1; made required in Task 8)*
    - Extended `QueueItem`: adds optional `title?: string; description?: string; tags?: string[]` alongside `caption: string; comment: string` *(populated by `ImportQueue` in Task 2; made required in Task 7)*
    - `export interface UpdateScheduledInput { title?: string; description?: string; tags?: string[] | string; caption?: string; comment: string }`
    - `ImportApi`: add optional `connectYoutubeAccount?(config?: { clientId: string; clientSecret: string }): Promise<SaveConnectionResult>` and `setChannelYoutubeOptions?(channelId: string, options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }): Promise<Channel>` *(made required in Task 5 once `preload/index.ts` and test mocks wire them)*
  - `app/src/shared/contentFormat.ts`:
    - `export function parseTags(raw: string | string[]): string[]`
    - `export function toHashtag(tag: string): string`
    - `export function composeMetaCaption(input: { title?: string; description?: string; tags?: string[] | string }): string`
    - `export function youtubeTagsCharLength(tags: string[]): number`
    - `export function resolveYoutubeMetadata(input: { title: string; description: string; tags: string[] | string; legacyFormat?: boolean; privacyStatus?: YouTubePrivacyStatus; madeForKids?: boolean }): { title: string; description: string; tags: string[]; privacyStatus: YouTubePrivacyStatus; madeForKids: boolean; derivedTitleFromLegacy: boolean }`
    - `export function validateContentForPlatform(input: { title: string; description: string; tags: string[] | string; legacyFormat?: boolean }, platform: ChannelPlatform): { error: string | null; warning: string | null }`
    - `export function validateContentForPlatforms(input: { title: string; description: string; tags: string[] | string; legacyFormat?: boolean }, platforms: Iterable<ChannelPlatform>): { error: string | null; warning: string | null }`
  - `app/src/shared/importWarnings.ts`:
    - `export function hasYoutubeLinkWarning(rows: Array<Pick<ImportRow, 'rowNumber' | 'description' | 'comment' | 'error'>>, selectedChannelsForRow: (rowNumber: number) => string[], channelById: ReadonlyMap<string, Pick<Channel, 'id' | 'platform'>>): boolean`
    - Extended `findSamePlatformMultiChannelRows` supporting `'facebook' | 'instagram' | 'youtube'`

- [ ] **Step 1: Write failing tests for content formatting, 5-column & legacy-3-column Excel reading, and YouTube warnings**

In `app/tests/unit/main/contentFormat.test.ts`:
- Test `parseTags('review, #gia dung,  review , #Shorts')` → `['review', 'gia dung', 'Shorts']`, and `parseTags('#banhang #giadung #banhang')` → `['banhang', 'giadung']`.
- Test `toHashtag('Gia dụng thông minh!')` → `'#Giadụngthôngminh'` (preserving Vietnamese Unicode letters and digits while stripping spaces/punctuation), and `toHashtag('!!!')` → `''`.
- Test `composeMetaCaption({ title: 'Tiêu đề', description: 'Mô tả chi tiết', tags: ['gia dụng', 'review'] })` → `'Tiêu đề\n\nMô tả chi tiết\n\n#giadụng #review'`.
- Test `youtubeTagsCharLength(['abc', 'hello world'])`: `abc` (3) + `,` (1) + `"hello world"` (13) = `17`; verify exact 500-char boundary passes and 501 rejects in `validateContentForPlatform(..., 'youtube')`, as well as rejecting `<` / `>` in tags and `title > 100` or `description > 5000`.
- Test `resolveYoutubeMetadata({ title: '', description: '  \nDòng đầu tiên làm tiêu đề\nDòng hai', tags: ['tag1'], legacyFormat: true })` extracts `'Dòng đầu tiên làm tiêu đề'` with `derivedTitleFromLegacy: true`, while `legacyFormat: false` fails validation on `'youtube'`.
- Test `validateContentForPlatforms(..., ['facebook', 'youtube'])` checks both Meta ≤ 2,200 chars and YouTube limits.

In `app/tests/unit/main/importWarnings.test.ts`:
- Add tests for `hasYoutubeLinkWarning` detecting URLs in either `comment` or `description` when a `'youtube'` channel is selected, and `findSamePlatformMultiChannelRows` flagging ≥ 2 `'youtube'` channels on the same row.

In `app/tests/unit/main/importQueue.test.ts`:
- Add test `reads 5-column workbook (video_filename, title, description, tag, comment) and rejects mixing caption with title/description` verifying normalized `title`, `description`, `tags`, `caption`, `legacyFormat: false` for 5-column files and throwing when `caption` + `title` both appear.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/main/contentFormat.test.ts tests/unit/main/importWarnings.test.ts tests/unit/main/importQueue.test.ts`
Expected: FAIL because `contentFormat.ts` and new fields/helpers do not exist yet.

- [ ] **Step 3: Implement shared types, `contentFormat.ts`, `importWarnings.ts`, and `readImport.ts`**

- Update `app/src/shared/importTypes.ts` with the transitional-compatible types listed in **Interfaces** so `npm run typecheck` and all existing tests remain green without modifying downstream Task 2–8 files yet.
- Implement `app/src/shared/contentFormat.ts` with `parseTags`, `toHashtag`, `composeMetaCaption`, `youtubeTagsCharLength`, `resolveYoutubeMetadata`, `validateContentForPlatform`, `validateContentForPlatforms`. Ensure Meta empty check uses composed caption non-empty and ≤ 2,200; YouTube checks `title` (1..100 or legacy first non-empty line capped at 100 with warning), `description` ≤ 5,000, tags free of `<`/`>` and `youtubeTagsCharLength(tags) <= 500`.
- Update `app/src/shared/importWarnings.ts` to add `hasYoutubeLinkWarning` and include `'youtube'` counts in `findSamePlatformMultiChannelRows`.
- Update `app/src/main/import/readImport.ts` to accept either `['video_filename', 'title', 'description', 'tag', 'comment']` (`legacyFormat = false`) or `['video_filename', 'caption', 'comment']` (`legacyFormat = true`), reject mixed headers (`caption` together with `title`/`description`/`tag`), allow `description`/`title` deferring platform-specific checks if valid for at least one platform while marking `row.error` immediately if content is completely empty across `title`/`description`/`tags` or invalid for every platform. Keep existing `caption` field populated with `composeMetaCaption(...) || row.description || row.title`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all test files pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/shared/contentFormat.ts app/src/shared/importTypes.ts app/src/shared/importWarnings.ts app/src/main/import/readImport.ts app/tests/unit/main/contentFormat.test.ts app/tests/unit/main/importWarnings.test.ts app/tests/unit/main/importQueue.test.ts; git commit -m "feat: add unified 5-column content model and multi-platform Excel support"`

---

### Task 2: Multi-Provider SQLite Schema (`platform_connections`, `app_secrets`), YouTube Channel Options & 4-Field Queue

**Files:**
- Modify: `app/src/main/import/importQueue.ts`
- Modify: `app/src/main/meta/connectAccount.ts`
- Modify: `app/tests/unit/main/multiAccountStore.test.ts`
- Modify: `app/tests/unit/main/queueManagement.test.ts`

**Interfaces:**
- Consumes: `ChannelPlatform`, `PlatformConnectionSummary`, `PlatformProvider`, `YouTubePrivacyStatus`, `AppSettings`, `AppSettingsPatch`, `QueueItem` from `app/src/shared/importTypes.ts`; helpers from `app/src/shared/contentFormat.ts`.
- Produces on `ImportQueue` (`app/src/main/import/importQueue.ts`):
  - SQLite tables: `platform_connections (id, provider, externalAccountId, name, appId, configId, graphVersion, status, lastError, grantedScopes, declinedScopes, connectedAt, updatedAt)`, `app_secrets (key, encrypted)`, expanded `import_channels (youtubePrivacy, youtubeMadeForKids)`, expanded `import_queue (title, description, tags)`.
  - `listConnections(): PlatformConnectionSummary[]`
  - `saveConnection(input: SaveConnectionInput, credentials?: Map<string, Buffer>, now?: Date): SaveConnectionResult` (accepts `provider?: PlatformProvider`, `externalAccountId?: string`)
  - `disconnectConnection(id: string, now?: Date): void` (deletes `channel_credentials` only; preserves `app_secrets` `youtubeClientSecret:<id>`)
  - `setChannelYoutubeOptions(channelId: string, options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }): Channel` (throws if channel missing or not `'youtube'`)
  - `saveCredentials(channelId: string, encrypted: Buffer): void` (used on YouTube token refresh during scheduler runs)
  - `setAppSecret(key: string, encrypted: Buffer): void` / `getAppSecret(key: string): Buffer | null` / `hasAppSecret(key: string): boolean` / `deleteAppSecret(key: string): void`
  - `appSettings(env?: Record<string, string | undefined>, secretCrypto?: { canStore: () => boolean; encrypt: (s: string) => Buffer }): AppSettings`
  - `updateAppSettings(patch: AppSettingsPatch, secretCrypto?: { canStore: () => boolean; encrypt: (s: string) => Buffer }): AppSettings`
  - `updateScheduledItem(id: number, input: UpdateScheduledInput): QueueItem` (platform-aware validation using channel's `platform` + `validateContentForPlatform`)
  - `add(batchId: string, rows: Array<{ videoPath: string; title?: string; description?: string; tags?: string[] | string; caption?: string; comment: string; channelIds: string[] }>, now?: Date): number`
  - `redactSecrets(text: string): string` redacting `access_token`, `refresh_token`, `client_secret`, `appsecret_proof`, `Bearer`, `OAuth`.

- [ ] **Step 1: Write failing tests for Phase 2→3 SQLite migration, `app_secrets`, YouTube channel options, secret redaction, and 4-field queue edits**

In `app/tests/unit/main/multiAccountStore.test.ts`:
- `migrates Phase 2 meta_connections and caption-only import_queue into platform_connections and backfills description/tags idempotently`: construct a legacy SQLite DB on disk matching Phase 2 (`meta_connections` + `import_channels` FK + `import_queue` without `title`/`description`/`tags`), reopen via `new ImportQueue(dbPath)` twice; assert `platform_connections` exists (`provider === 'meta'`, `externalAccountId` preserved), `meta_connections` gone, FK preserved, old item has `description === oldCaption`, `tags === []`, `channels()`/`listConnections()`/`credentials()` intact.
- `stores encrypted defaultYoutubeClientSecret and per-connection youtubeClientSecret in app_secrets without leaking to AppSettings or audit_events`, plus verifying `disconnectConnection` deletes `channel_credentials` while retaining `youtubeClientSecret:<id>` in `app_secrets`.
- `updates YouTube channel privacyStatus and madeForKids via setChannelYoutubeOptions and rejects non-YouTube channels`.
- `redacts refresh_token and client_secret in audit_events and setConnectionStatus errors`.

In `app/tests/unit/main/queueManagement.test.ts`:
- `updateScheduledItem updates title, description, tags, comment and validates differently for facebook vs youtube`: Meta allows >100-char title as long as composed caption ≤ 2,200; YouTube rejects empty title or >100 chars or >500-char tags, while allowing >2,200-char description (≤ 5,000).

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/main/multiAccountStore.test.ts tests/unit/main/queueManagement.test.ts`
Expected: FAIL because `platform_connections`, `app_secrets`, `setChannelYoutubeOptions`, and 4-field `updateScheduledItem` are not implemented yet.

- [ ] **Step 3: Implement SQLite migrations and store methods in `importQueue.ts` and update `connectAccount.ts`**

- In `app/src/main/import/importQueue.ts`:
  - Update `redactSecrets` to include `refresh_token` and `client_secret` in both query-string and JSON regex patterns.
  - Inside `constructor` transaction: if `meta_connections` exists and `platform_connections` does not, run `ALTER TABLE meta_connections RENAME TO platform_connections`; create `platform_connections` and `app_secrets` with `CREATE TABLE IF NOT EXISTS`; add `provider TEXT NOT NULL DEFAULT 'meta'`; if `metaUserId` exists without `externalAccountId`, run `ALTER TABLE platform_connections RENAME COLUMN metaUserId TO externalAccountId`.
  - Add `youtubePrivacy`, `youtubeMadeForKids` to `import_channels`; add `title`, `description`, `tags` to `import_queue` and run one-time backfill `UPDATE import_queue SET description = caption, tags = '[]' WHERE description = '' AND caption <> ''` only when `description` column was newly added.
  - Implement `setAppSecret`, `getAppSecret`, `hasAppSecret`, `deleteAppSecret`, `saveCredentials`, `setChannelYoutubeOptions`, YouTube `appSettings` seeding (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`), `updateAppSettings` encrypting `defaultYoutubeClientSecret` (or deleting when passed `''`), `add()` writing both 4 fields and synchronized `caption`, and platform-aware `updateScheduledItem`.
  - Update `recoverInterrupted()` error messages to avoid Meta-only wording when appropriate (e.g. keep `'Kiểm tra Reel trên Meta trước khi đăng lại.'` for FB/IG or `'Kiểm tra video trên YouTube Studio trước khi đăng lại.'` / `'Kiểm tra bài đăng trên nền tảng trước khi đăng lại.'` if channel platform is YouTube — preserve existing Meta strings for Meta channels so existing tests remain green!).
- Update `app/src/main/meta/connectAccount.ts` to pass `provider: 'meta'` and `externalAccountId: connection.metaUserId` to `queue.saveConnection(...)` and use `connection.externalAccountId`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all test files pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/main/import/importQueue.ts app/src/main/meta/connectAccount.ts app/tests/unit/main/multiAccountStore.test.ts app/tests/unit/main/queueManagement.test.ts; git commit -m "feat: add multi-provider SQLite schema, app_secrets, and 4-field queue"`

---

### Task 3: Loopback OAuth Polish, Google OAuth Desktop PKCE & Connect/Reconnect YouTube Account

**Files:**
- Modify: `app/src/main/meta/oauthServer.ts`
- Create: `app/src/main/youtube/youtubeOAuth.ts`
- Create: `app/src/main/youtube/connectYoutubeAccount.ts`
- Modify: `app/tests/unit/meta/oauthServer.test.ts`
- Create: `app/tests/unit/youtube/youtubeOAuth.test.ts`
- Create: `app/tests/unit/youtube/connectYoutubeAccount.test.ts`

**Interfaces:**
- Consumes: `startOAuthCallbackServer`, `createOAuthState` from `app/src/main/meta/oauthServer.ts`; `ImportQueue` secret & connection methods from Task 2.
- Produces:
  - `app/src/main/youtube/youtubeOAuth.ts`:
    - `export interface YoutubeOAuthCredentials { accessToken: string; refreshToken: string | null; expiresAt: string; grantedScopes: string[] }`
    - `export function createPkcePair(): { codeVerifier: string; codeChallenge: string }`
    - `export async function authorizeYoutubeInBrowser(options: { clientId: string; clientSecret: string; openExternal?: (url: string) => Promise<void>; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<YoutubeOAuthCredentials>`
  - `app/src/main/youtube/connectYoutubeAccount.ts`:
    - `export interface ConnectYoutubeAccountOptions { config?: { clientId: string; clientSecret: string }; connectionId?: string; env?: Record<string, string | undefined>; openExternal?: (url: string) => Promise<void>; authorize?: (opts: { clientId: string; clientSecret: string }) => Promise<YoutubeOAuthCredentials>; fetchImpl?: typeof fetch; canStore?: () => boolean; encryptString?: (raw: string) => Buffer; decryptString?: (buf: Buffer) => string }`
    - `export async function connectYoutubeAccount(queue: ImportQueue, options?: ConnectYoutubeAccountOptions): Promise<SaveConnectionResult>`

- [ ] **Step 1: Write failing tests for Google OAuth PKCE flow and YouTube account connect/reconnect**

In `app/tests/unit/youtube/youtubeOAuth.test.ts`:
- Verify `createPkcePair()` produces a valid base64url verifier and `S256` challenge.
- Spin a real loopback `startOAuthCallbackServer` via `authorizeYoutubeInBrowser` with mocked `openExternal` that triggers `fetch(callbackUrl + '?code=auth-code&state=...')` and mocked `fetchImpl` receiving POST `https://oauth2.googleapis.com/token`: assert authorize URL contains `code_challenge`, `code_challenge_method=S256`, `access_type=offline`, `prompt=consent`, and all 3 YouTube scopes (`youtube.upload`, `youtube.force-ssl`, `youtube.readonly`); assert token exchange POST body contains `client_id`, `client_secret`, `code=auth-code`, `code_verifier`, `redirect_uri`, `grant_type=authorization_code`.

In `app/tests/unit/youtube/connectYoutubeAccount.test.ts`:
- `connects a YouTube channel via channels.list?part=snippet&mine=true, saves platform_connections, channel_credentials, and youtubeClientSecret:<id> in app_secrets`.
- `throws clear error when authenticated Google account has no YouTube channel (items: [])`.
- `reconnecting a disconnected custom-OAuth YouTube connection loads per-connection youtubeClientSecret:<id> without falling back to default secret`.
- `rejects reconnect when user signs into a different YouTube channel and refuses fallback if custom client secret is missing while default appId differs`.
- `preserves existing refreshToken if Google omits refresh_token on re-consent and records redacted auth/schedule audit logs`.

In `app/tests/unit/meta/oauthServer.test.ts`:
- Add test confirming optional custom HTML success response (`successHtml`) when provided (localized completion notice).

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/meta/oauthServer.test.ts tests/unit/youtube/youtubeOAuth.test.ts tests/unit/youtube/connectYoutubeAccount.test.ts`
Expected: FAIL because `youtubeOAuth.ts` and `connectYoutubeAccount.ts` do not exist yet.

- [ ] **Step 3: Implement `oauthServer.ts` option, `youtubeOAuth.ts`, and `connectYoutubeAccount.ts`**

- Update `app/src/main/meta/oauthServer.ts` to accept optional `successHtml?: string` cleanly while preserving existing behavior.
- Create `app/src/main/youtube/youtubeOAuth.ts` implementing `createPkcePair()` (SHA-256 base64url) and `authorizeYoutubeInBrowser()` using `startOAuthCallbackServer({ redirectUri: 'http://127.0.0.1:0/oauth/callback', ... })`, `shell.openExternal`, and Google token endpoint exchange; clean up `callback.close()` on `openExternal` failure; never include `clientSecret` in thrown errors.
- Create `app/src/main/youtube/connectYoutubeAccount.ts` implementing credential config lookup order on connect & reconnect (`(1) channel_credentials -> (2) app_secrets['youtubeClientSecret:<id>'] -> (3) defaultYoutubeClientSecret iff connection.appId === settings.defaultYoutubeClientId`), `channels.list?part=snippet&mine=true`, `expectedChannelId` verification, prior `refreshToken` preservation, storing encrypted `channel_credentials` + `youtubeClientSecret:<connectionId>`, audit logging, and `rescheduleMissedForConnection` when reconnecting inactive accounts.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all tests pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/main/meta/oauthServer.ts app/src/main/youtube/youtubeOAuth.ts app/src/main/youtube/connectYoutubeAccount.ts app/tests/unit/meta/oauthServer.test.ts app/tests/unit/youtube/youtubeOAuth.test.ts app/tests/unit/youtube/connectYoutubeAccount.test.ts; git commit -m "feat: add Google OAuth Desktop PKCE and YouTube account connection"`

---

### Task 4: YouTube Client (Auto-Refresh), Resumable 8 MiB Chunk Upload & Comment Adapter

**Files:**
- Create: `app/src/main/youtube/youtubeClient.ts`
- Create: `app/src/main/youtube/youtubeAdapter.ts`
- Create: `app/tests/unit/youtube/youtubeClient.test.ts`
- Create: `app/tests/unit/youtube/youtubeAdapter.test.ts`

**Interfaces:**
- Consumes: `resolveYoutubeMetadata` from `app/src/shared/contentFormat.ts`; `YouTubePrivacyStatus` from `app/src/shared/importTypes.ts`.
- Produces:
  - `app/src/main/youtube/youtubeClient.ts`:
    - `export class YouTubeApiError extends Error { statusCode?: number; reason?: string; isAuthError: boolean; isQuotaError: boolean; isTransient: boolean; retryAfterSec?: number; ambiguousPublish: boolean; endpoint: string }`
    - `export interface YouTubeClientTokenState { clientId: string; clientSecret: string; accessToken: string; refreshToken: string; expiresAt: string }`
    - `export class YouTubeClient` with methods `refreshAccessToken(): Promise<YouTubeClientTokenState>`, `requestJson<T>(url: string, init: RequestInit): Promise<T>`, `requestRaw(url: string, init: RequestInit, opts?: { ambiguousOnTransportFailure?: boolean }): Promise<Response>`
  - `app/src/main/youtube/youtubeAdapter.ts`:
    - `export const YOUTUBE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024`
    - `export class YouTubeAdapter` with `publishShort(input: { videoPath: string; title: string; description: string; tags: string[]; privacyStatus: YouTubePrivacyStatus; madeForKids: boolean; chunkSizeBytes?: number }): Promise<{ remotePostId: string }>` and `publishComment(videoId: string, text: string): Promise<{ remoteCommentId: string }>`

- [ ] **Step 1: Write failing tests for `YouTubeClient` and `YouTubeAdapter`**

In `app/tests/unit/youtube/youtubeClient.test.ts`:
- Proactively refreshes `accessToken` when `expiresAt` is < 60s in the future and invokes `onTokenRefreshed`.
- Retries once after a `401` response by refreshing `accessToken`.
- Converts `invalid_grant` from token endpoint into `YouTubeApiError` with `isAuthError = true` without leaking `clientSecret` or `refreshToken`.
- Parses Google API error payload (`error.errors[0].reason`: `quotaExceeded`, `dailyLimitExceeded`, `rateLimitExceeded`, `commentsDisabled`) and HTTP `Retry-After` header.

In `app/tests/unit/youtube/youtubeAdapter.test.ts`:
- Uploads a file across 2+ chunks (use small `chunkSizeBytes`, e.g., `256 * 1024` in test, against temp file): verifies `POST videos?uploadType=resumable&part=snippet,status` with `X-Upload-Content-Length`, `snippet` (`title`, `description`, `tags`, `categoryId: '22'`), `status` (`privacyStatus`, `selfDeclaredMadeForKids`), then `PUT <Location>` receiving `308 Resume Incomplete` (handling `Range: bytes=0-<n>` offset) and `200 { id: 'yt-vid-1' }`.
- Marks `YouTubeApiError.ambiguousPublish = true` when transport error / `AbortError` occurs on the **final** chunk (`end + 1 === total`), while keeping `ambiguousPublish = false` (`isTransient = true`) when an earlier chunk fails.
- `publishComment` calls `POST commentThreads?part=snippet`, returns `id`, and turns `commentsDisabled` into a clear `YouTubeApiError` (`isTransient: false`, non-auth).

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/youtube/youtubeClient.test.ts tests/unit/youtube/youtubeAdapter.test.ts`
Expected: FAIL because `youtubeClient.ts` and `youtubeAdapter.ts` do not exist yet.

- [ ] **Step 3: Implement `youtubeClient.ts` and `youtubeAdapter.ts`**

- Implement `YouTubeClient` with token refresh lock (avoid duplicate parallel refreshes), secret scrubbing in all error messages, JSON + Google error reason extraction, and `ambiguousOnTransportFailure` flag for `YouTubeApiError`.
- Implement `YouTubeAdapter` reading chunks via `node:fs/promises` `open`/`read` (default `8 * 1024 * 1024`, validating non-empty file), handling `308` `Range` header byte offsets safely, marking final chunk transport failures as `ambiguousPublish: true`, and posting top-level comments via `commentThreads.insert`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all tests pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/main/youtube/youtubeClient.ts app/src/main/youtube/youtubeAdapter.ts app/tests/unit/youtube/youtubeClient.test.ts app/tests/unit/youtube/youtubeAdapter.test.ts; git commit -m "feat: add YouTube API client auto-refresh and resumable upload adapter"`

---

### Task 5: Publish Dispatcher, Error Classifier, Scheduler Integration & Main/Preload IPC

**Files:**
- Create: `app/src/main/scheduler/youtubePublisher.ts`
- Create: `app/src/main/scheduler/publishDispatcher.ts`
- Modify: `app/src/main/scheduler/metaPublisher.ts`
- Modify: `app/src/main/scheduler/errorClassifier.ts`
- Modify: `app/src/main/scheduler/scheduler.ts`
- Modify: `app/src/main/desktopNotifications.ts`
- Modify: `app/src/main/index.ts`
- Modify: `app/src/main/import/registerImport.ts`
- Modify: `app/src/preload/index.ts`
- Modify: `app/tests/unit/main/errorClassifier.test.ts`, `app/tests/unit/main/schedulerResilience.test.ts`, `app/tests/unit/main/multiAccountIpc.test.ts`

**Interfaces:**
- Consumes: `metaPublisher`, `youtubePublisher`, `YouTubeApiError`, `connectYoutubeAccount`, `connectMetaAccount`, `validateContentForPlatforms`, `hasYoutubeLinkWarning`, `findSamePlatformMultiChannelRows`.
- Produces:
  - `app/src/main/scheduler/youtubePublisher.ts`: `export function youtubePublisher(queue: ImportQueue, channelId: string): Publisher | null`
  - `app/src/main/scheduler/publishDispatcher.ts`: `export function publishDispatcher(queue: ImportQueue, channelId: string): ReturnType<typeof metaPublisher> | ReturnType<typeof youtubePublisher>`
  - `app/src/main/scheduler/errorClassifier.ts`: handles both `MetaApiError` and `YouTubeApiError` cleanly.
  - `app/src/main/import/registerImport.ts` & `app/src/preload/index.ts`: exposes `connectYoutubeAccount`, `setChannelYoutubeOptions`, provider-dispatched `reconnectConnection`, 4-field `updateScheduled`, `updateAppSettings` with encrypted `defaultYoutubeClientSecret`, and full server-side `save` validation (`validateContentForPlatforms`, YouTube/IG link & 2+ same-platform warnings, legacy derived-title warning enforcement).

- [ ] **Step 1: Write failing tests for YouTube error classification, scheduler auth/quota/ambiguous isolation, and multi-provider IPC**

In `app/tests/unit/main/errorClassifier.test.ts`:
- `YouTubeApiError` with `isAuthError: true` or `401` → `auth_expired`.
- `YouTubeApiError` with `ambiguousPublish: true` at `publish` stage → `ambiguous_publish`.
- `YouTubeApiError` with `403 quotaExceeded` / `dailyLimitExceeded` / `uploadLimitExceeded` → `permanent` (with Vietnamese quota message).
- `YouTubeApiError` with `429` / `503` / `rateLimitExceeded` → `transient` (respecting `retryAfterSec`).

In `app/tests/unit/main/schedulerResilience.test.ts`:
- Isolates YouTube `auth_expired` (`reconnect_required` on YouTube connection only, Meta connection continues running scheduled jobs).
- Stops immediately without retries on YouTube `quotaExceeded` (`review`) and on final-chunk `ambiguous_publish` (`review`).

In `app/tests/unit/main/multiAccountIpc.test.ts`:
- Test IPC `connectYoutubeAccount`, `reconnectConnection` routing by `provider`, `setChannelYoutubeOptions`, `updateAppSettings` encrypting `defaultYoutubeClientSecret` without returning plaintext secret, `updateScheduled` 4 fields, and `save` rejecting invalid 5-column YouTube/Meta payloads or unacknowledged same-platform/legacy warnings.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/main/errorClassifier.test.ts tests/unit/main/schedulerResilience.test.ts tests/unit/main/multiAccountIpc.test.ts`
Expected: FAIL because dispatcher, `youtubePublisher`, error classification, and new IPCs do not exist yet.

- [ ] **Step 3: Implement publisher dispatcher, error classifier updates, scheduler wiring, desktop notifications, and IPC/preload**

- Update `app/src/main/scheduler/metaPublisher.ts` to build `caption` using `composeMetaCaption({ title: item.title, description: item.description, tags: item.tags }) || item.caption`.
- Create `app/src/main/scheduler/youtubePublisher.ts` decrypting `{ provider: 'youtube', ... }`, creating `YouTubeClient` whose `onTokenRefreshed` re-encrypts via `safeStorage` and calls `queue.saveCredentials(channelId, encrypted)`, resolving metadata via `resolveYoutubeMetadata({ ..., privacyStatus: channel.youtubePrivacy, madeForKids: channel.youtubeMadeForKids })`, and calling `YouTubeAdapter.publishShort` / `publishComment`.
- Create `app/src/main/scheduler/publishDispatcher.ts` routing `'youtube:'` to `youtubePublisher` and `'facebook:'` / `'instagram:'` to `metaPublisher`.
- Update `app/src/main/index.ts` to pass `(id) => publishDispatcher(queue, id)` to `Scheduler`.
- Update `app/src/main/scheduler/errorClassifier.ts` for `YouTubeApiError`.
- Update `app/src/main/scheduler/scheduler.ts` and `app/src/main/desktopNotifications.ts` to replace Meta-specific copy on provider-neutral paths (`Kết nối lại tài khoản...`, `publishDispatcher` fallback ID check, etc.) without breaking any existing Meta audit summaries tested by existing tests.
- Update `app/src/main/import/registerImport.ts` and `app/src/preload/index.ts` with `connectYoutubeAccount`, `setChannelYoutubeOptions`, provider-dispatched `reconnectConnection` calling `onResumeScheduler?.()`, encrypted `defaultYoutubeClientSecret` in `updateAppSettings`, 4-field `updateScheduled`, and server-side validation in `save` (`validateContentForPlatforms` + checking `acceptWarnings` when any warning applies: `row.warning`, legacy YouTube derived-title warning, Instagram/YouTube link warning, or ≥2 same-platform channels).
  *(Note carefully in `setScheduler` error copy: `"Kết nối lại tài khoản để cấp quyền đăng bài trước khi bật lịch."` or preserve test compatibility if an existing test asserts on exact substring—check `queueManagement.test.ts` / `multiAccountIpc.test.ts` before changing existing strings!)*

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all backend/main/IPC tests pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/main/scheduler/youtubePublisher.ts app/src/main/scheduler/publishDispatcher.ts app/src/main/scheduler/metaPublisher.ts app/src/main/scheduler/errorClassifier.ts app/src/main/scheduler/scheduler.ts app/src/main/desktopNotifications.ts app/src/main/index.ts app/src/main/import/registerImport.ts app/src/preload/index.ts app/tests/unit/main/errorClassifier.test.ts app/tests/unit/main/schedulerResilience.test.ts app/tests/unit/main/multiAccountIpc.test.ts; git commit -m "feat: integrate YouTube publisher dispatcher, error classifier, and IPC"`

---

### Task 6: App Shell Wiring, `PlatformBadge`, `AccountsSettingsPage`, `OverviewPage` & `AuditLogPage`

**Files:**
- Modify: `app/src/renderer/src/components/PlatformBadge.tsx`
- Modify: `app/src/renderer/src/assets/workspace.css`
- Modify: `app/src/renderer/src/pages/AccountsSettingsPage.tsx`
- Modify: `app/src/renderer/src/pages/OverviewPage.tsx`
- Modify: `app/src/renderer/src/pages/AuditLogPage.tsx`
- Modify: `app/src/renderer/src/App.tsx`
- Modify: `app/tests/unit/renderer/AccountsSettingsPage.test.tsx`, `app/tests/unit/renderer/ShellOverviewAudit.test.tsx`, `app/tests/unit/renderer/testSetup.ts`

**Interfaces:**
- Consumes: `ChannelPlatform`, `PlatformConnectionSummary`, `AppSettings`, `AppSettingsPatch`, `ImportApi` from `app/src/shared/importTypes.ts`.
- Produces:
  - `PlatformBadge`: supports `'facebook' | 'instagram' | 'youtube'` (`YoutubeFilled` + `'YouTube'`, class `.platform-badge--youtube`).
  - `AccountsSettingsPage`: accepts `onConnectYoutubeAccount` alongside `onConnectAccount`; two-part default app configuration (Meta + Google/YouTube Client ID & masked `Input.Password` Client Secret showing `"Đã lưu Client Secret được mã hóa"` when `hasDefaultYoutubeClientSecret` is true, plus clear-secret action); separate **+ Thêm tài khoản Meta** and **+ Thêm tài khoản YouTube** modals/triggers; provider-aware connection cards.
  - `App.tsx`: wires `connectYoutubeAccount`, `setChannelYoutubeOptions`, 4-field `updateScheduled`, and `DEFAULT_APP_SETTINGS` with YouTube fields.

- [ ] **Step 1: Write failing renderer tests for YouTube settings, masked Google secret, Add YouTube modal, and Overview/Audit YouTube badges**

In `app/tests/unit/renderer/AccountsSettingsPage.test.tsx`:
- Renders Google OAuth Client ID and Client Secret (`hasDefaultYoutubeClientSecret: true` indicator, never renders plaintext secret), allows saving `defaultYoutubeClientId` + new `defaultYoutubeClientSecret`.
- Opens **Thêm tài khoản YouTube** modal, tests submitting both default mode and custom `clientId` + `clientSecret`, calling `onConnectYoutubeAccount`.
- Renders YouTube connection card alongside Meta card with reconnect/disconnect and channel enable toggle.

In `app/tests/unit/renderer/ShellOverviewAudit.test.tsx`:
- Renders YouTube channel (`PlatformBadge` `'YouTube'`) and disconnected/reconnect-required Google connection alert in `OverviewPage` and YouTube connection filter in `AuditLogPage`.

- [ ] **Step 2: Run targeted renderer tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/renderer/AccountsSettingsPage.test.tsx tests/unit/renderer/ShellOverviewAudit.test.tsx`
Expected: FAIL on missing YouTube badge, Google OAuth settings inputs, and Add YouTube modal.

- [ ] **Step 3: Update `PlatformBadge.tsx`, `workspace.css`, `AccountsSettingsPage.tsx`, `OverviewPage.tsx`, `AuditLogPage.tsx`, and `App.tsx`**

- Add `YoutubeFilled` + `.platform-badge--youtube` (`#b42318` on `#fef3f2`, border `#fecdca`) to `PlatformBadge.tsx` and `workspace.css`.
- Update `AccountsSettingsPage.tsx` with clean Meta vs. Google/YouTube default configuration cards and separate **+ Thêm tài khoản Meta** / **+ Thêm tài khoản YouTube** actions + YouTube modal.
- Update `OverviewPage.tsx`, `AuditLogPage.tsx`, and `App.tsx` to use `PlatformConnectionSummary` and wire all new props (`onConnectYoutubeAccount`, `onSaveYoutubeOptions`, updated `onUpdateScheduled`).
- Update `testSetup.ts` / test mocks if shared mock helpers supply `window.api` or `AppSettings`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all tests pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/renderer/src/components/PlatformBadge.tsx app/src/renderer/src/assets/workspace.css app/src/renderer/src/pages/AccountsSettingsPage.tsx app/src/renderer/src/pages/OverviewPage.tsx app/src/renderer/src/pages/AuditLogPage.tsx app/src/renderer/src/App.tsx app/tests/unit/renderer/AccountsSettingsPage.test.tsx app/tests/unit/renderer/ShellOverviewAudit.test.tsx app/tests/unit/renderer/testSetup.ts; git commit -m "feat: add multi-provider App Shell, YouTube badge, and Google OAuth settings UI"`

---

### Task 7: `QueuePage` (`YT` Filter), `QueueItemDrawer` (4-Field Editor + Live Preview) & `ChannelScheduleDrawer` (YouTube Options)

**Files:**
- Modify: `app/src/renderer/src/pages/QueuePage.tsx`
- Modify: `app/src/renderer/src/components/QueueItemDrawer.tsx`
- Modify: `app/src/renderer/src/components/ChannelScheduleDrawer.tsx`
- Modify: `app/tests/unit/renderer/QueuePage.test.tsx`

**Interfaces:**
- Consumes: `composeMetaCaption`, `parseTags`, `validateContentForPlatform` from `app/src/shared/contentFormat.ts`; `ChannelPlatform`, `YouTubePrivacyStatus`, `UpdateScheduledInput` from `app/src/shared/importTypes.ts`.
- Produces:
  - `QueuePage`: Channel Switcher filter chips `Tất cả`, `FB`, `IG`, `YT`, `Có lỗi`; table rows displaying `title` + `description` summary; passes `onSaveYoutubeOptions` to `ChannelScheduleDrawer`.
  - `QueueItemDrawer`: 4 editable fields (`title`, `description`, `tagsText`, `comment`), real-time character counters (`title / 100` & `tags / 500` on YouTube; live composed Meta preview & `/ 2.200` counter on Facebook/Instagram), `Xếp lại lịch` for YouTube `review` items without `remotePostId`, and hides `Kiểm tra phiên Instagram` on non-Instagram items.
  - `ChannelScheduleDrawer`: when `channel.platform === 'youtube'`, renders `Cài đặt đăng YouTube` section (`privacyStatus` Select: `public | unlisted | private`, `madeForKids` Switch) saving via `onSaveYoutubeOptions`.

- [ ] **Step 1: Write failing renderer tests for `YT` filter, 4-field `QueueItemDrawer`, and YouTube options in `ChannelScheduleDrawer`**

In `app/tests/unit/renderer/QueuePage.test.tsx`:
- `filters enabled channels by YT chip and renders YouTube items`.
- `QueueItemDrawer edits title, description, tags, comment and shows live Meta preview for FB/IG and 100-char title guard for YouTube`.
- `ChannelScheduleDrawer shows YouTube privacy and madeForKids controls only for YouTube channels and calls onSaveYoutubeOptions`.

- [ ] **Step 2: Run targeted renderer tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/renderer/QueuePage.test.tsx`
Expected: FAIL because `YT` chip, 4-field editor, and YouTube drawer options are missing.

- [ ] **Step 3: Implement updates in `QueuePage.tsx`, `QueueItemDrawer.tsx`, and `ChannelScheduleDrawer.tsx`**

- Keep existing drawer reset-on-close draft key patterns (`itemKey` including `title`, `description`, `tags.join(',')`, `comment`; `scheduleKey` including `youtubePrivacy`, `youtubeMadeForKids`) so stale edits never leak across items/channels.
- Implement live character validation and composed preview in `QueueItemDrawer.tsx` before calling `onUpdateScheduled(item.id, { title, description, tags, comment })`.
- Update `QueuePage.test.tsx` test fixture builders for new `QueueItem` fields (`title`, `description`, `tags`).

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; exit $LASTEXITCODE`
Expected: Exit code `0`, all tests pass, 0 lint errors/warnings.

- [ ] **Step 5: Commit**

Run: `git add app/src/renderer/src/pages/QueuePage.tsx app/src/renderer/src/components/QueueItemDrawer.tsx app/src/renderer/src/components/ChannelScheduleDrawer.tsx app/tests/unit/renderer/QueuePage.test.tsx; git commit -m "feat: add YT queue filter, 4-field QueueItemDrawer, and YouTube channel options"`

---

### Task 8: `ImportPage` (5-Column Studio, Legacy 3-Column Fallback & YouTube Warnings), `README.md` & Full Verification

**Files:**
- Modify: `app/src/renderer/src/pages/ImportPage.tsx`
- Modify: `app/README.md`
- Modify: `app/tests/unit/renderer/ImportPage.test.tsx`

**Interfaces:**
- Consumes: `validateContentForPlatforms` from `app/src/shared/contentFormat.ts`; `hasInstagramLinkWarning`, `hasYoutubeLinkWarning`, `findSamePlatformMultiChannelRows` from `app/src/shared/importWarnings.ts`.
- Produces: Complete 5-column Import Studio UI supporting legacy 3-column workbooks with dynamic per-row platform error/warning evaluation and platform-grouped channel selection (`FB` / `IG` / `YT`).

- [ ] **Step 1: Write failing renderer tests for 5-column preview, legacy 3-column YouTube warning, and YouTube multi-channel blocking**

In `app/tests/unit/renderer/ImportPage.test.tsx`:
- Update existing `ImportRow` fixtures with `title`, `description`, `tags`, `legacyFormat`.
- `shows 5-column fields and blocks scheduling when selecting a YouTube channel for a 5-column row with empty title or invalid tags`.
- `shows legacy derived-title warning when selecting YouTube for a legacy 3-column workbook and allows confirming after ticking warning acceptance`.
- `shows YouTube URL warning and same-platform multi-channel warning when selecting 2+ YouTube channels on one row`.

- [ ] **Step 2: Run targeted renderer tests to verify they fail**

Run: `Set-Location app; npm run test:run -- tests/unit/renderer/ImportPage.test.tsx`
Expected: FAIL because `ImportPage.tsx` still displays only 3-column `caption` rules without YouTube validation/warnings.

- [ ] **Step 3: Update `ImportPage.tsx` and `app/README.md`**

- Update `app/src/renderer/src/pages/ImportPage.tsx`:
  - Show 5-column template documentation (`video_filename`, `title`, `description`, `tag`, `comment`) plus a short note on backward compatibility for 3-column files.
  - Evaluate `validateContentForPlatforms(row, selectedPlatforms)` dynamically per row as channels are toggled; display clear per-row platform error or legacy YouTube derived-title warning, and pass `acceptWarnings` properly.
  - Surface `hasYoutubeLinkWarning` and 3-platform `findSamePlatformMultiChannelRows` alerts cleanly.
- Update `app/README.md` with Google Cloud Desktop OAuth setup (`Client ID` + `Client Secret`, 3 YouTube scopes, Production vs. 7-day Testing token expiry note), 5-column Excel schema + legacy 3-column behavior, YouTube privacy defaults, and quota behavior.

- [ ] **Step 4: Run full verification suite and Windows NSIS packaging check**

Run:
`Set-Location app; npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run build:win; exit $LASTEXITCODE`
Expected:
- `typecheck`: exits 0.
- `lint`: exits 0 (0 errors, 0 warnings — normalize CRLF if needed before final check/commit).
- `test:run`: all unit tests pass (0 skipped).
- `build` & `build:win`: exits 0 and emits `app/dist/handle-tt-1.0.0-setup.exe`.

- [ ] **Step 5: Commit**

Run: `git add app/src/renderer/src/pages/ImportPage.tsx app/README.md app/tests/unit/renderer/ImportPage.test.tsx; git commit -m "feat: complete YouTube Import Studio, warnings, and documentation"`
