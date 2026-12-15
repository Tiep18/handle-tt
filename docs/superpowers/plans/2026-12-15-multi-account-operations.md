# Handle TT Phase 2 — Multi-Account Operations & App Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend Handle TT from a single-screen single-connection MVP into a resilient multi-account, multi-Page Windows desktop application with structured error recovery, audit logging, safe multi-Page Excel import, and a 5-view Desktop App Shell.

**Architecture:** Electron's main process owns SQLite (`node:sqlite` via `ImportQueue`), DPAPI token encryption (`safeStorage`), multi-account Meta OAuth (`MetaAuthService`), structured `GraphClient` error classification, fair concurrency-capped `Scheduler`, and Zod-validated IPC handlers (`registerImport`). React 19 + Ant Design 6 in the sandboxed renderer communicates solely through the narrow `window.api` preload bridge and renders a 2-tier App Shell (48px Top Status Bar + Left Navigation Rail + Master-Detail `QueuePage` with Slide-over Drawers).

**Tech Stack:** Electron 39 (bundled Node 22 `node:sqlite`), React 19, TypeScript 5, Ant Design 6, `@ant-design/icons`, ExcelJS, Zod, Vitest 5 (`npm run test:run` via Electron Node 22), `@testing-library/react`, electron-vite, electron-builder.

**Spec:** `docs/superpowers/specs/2026-12-15-multi-account-operations-design.md`

## Global Constraints

- Initial platform is Windows (`x64` NSIS per-user package); application is local-only with no cloud backend or cloud media storage.
- Renderer runs sandboxed (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`); all IPC requests are validated with Zod in the main process.
- Channel tokens remain encrypted via Electron `safeStorage`; never store or log raw tokens, authorization codes, or `Authorization` headers in `audit_events`, UI errors, or console logs.
- Desktop OAuth uses Facebook Login for Business (`config_id`, `response_type=token`, redirect `https://localhost:42813/oauth/callback`) in ephemeral `BrowserWindow` partitions (`meta-oauth-<uuid>`); `META_APP_SECRET` is not required.
- Excel import keeps the 3-column contract (`video_filename`, `caption`, `comment`) and strict folder containment; never auto-select all channels when more than 1 enabled channel exists.
- Never auto-retry ambiguous publish failures (timeout or network drop during Facebook `finish` or Instagram `media_publish`).
- SQLite migrations in `ImportQueue` must be idempotent and backwards-compatible with Phase 1 `import-queue.sqlite` databases.
- Every task must keep `npm run typecheck`, `npm run lint` (0 errors, 0 warnings), and `npm run test:run` (0 skipped tests via Electron Node 22) green.

## Review Focus

1. **Phase 1 SQLite upgrade safety:** Opening an existing Phase 1 `import-queue.sqlite` containing `import_channels`, `channel_credentials`, and `import_queue` rows with `connectionId IS NULL` must auto-backfill a `legacy:default` `meta_connections` row and attach existing channels without losing credentials or scheduled items (pinned in Task 1).
2. **Shared Page ownership across two Facebook accounts:** Connecting Account B when Account B also manages an existing `facebook:<pageId>` or `instagram:<igId>` from Account A must reassign `connectionId` and update `channel_credentials` on the single existing channel row without creating duplicate channels or dropping queued items (pinned in Tasks 1 & 2).
3. **Simultaneous multi-Page slot vs. OS sleep wake:** When 10 channels share `19:00` under `maxConcurrentUploads = 2`, continuous 5s scheduler ticks must drain them in round-robin batches without calling `rescheduleMissed` on waiting channels, whereas an OS sleep wake (`powerMonitor.on('resume')` or >120s tick gap) or manual re-enable must still reschedule past items into future slots without a startup burst (pinned in Task 4).
4. **Ambiguous publish vs. transient retry boundary:** Network drop or timeout inside Facebook `upload_phase: 'finish'` or Instagram `media_publish` must throw `MetaApiError` with `ambiguousPublish = true` and transition to `review` with 0 automatic retries, while HTTP 429/503 or comment failures enter `retry_wait` at 1/5/15 minutes honoring `Retry-After` (pinned in Tasks 3 & 4).
5. **Infinite-loop guard on blocked schedules:** A channel schedule whose `excludedDates` and `pausedRanges` block every upcoming day must stop at the 730-day search ceiling and throw a clear Vietnamese error instead of hanging the main process (pinned in Task 5).

---

## Planned File Structure

```text
app/
├── README.md                                        # Updated multi-account & App Shell user guide
├── src/
│   ├── shared/
│   │   ├── importTypes.ts                           # Extended domain, multi-account, audit & ImportApi types
│   │   └── importWarnings.ts                        # Pure Instagram URL & multi-Page same-platform warning helpers
│   ├── main/
│   │   ├── index.ts                                 # Wire powerMonitor.on('resume') & default env seeding
│   │   ├── desktopNotifications.ts                  # Include account name in reconnect notification body
│   │   ├── import/
│   │   │   ├── channelSchedule.ts                   # excludedDates, pausedRanges, 730-day guard
│   │   │   ├── importQueue.ts                       # Schema v2, multi-account, audit, retry & item edits
│   │   │   └── registerImport.ts                    # Zod-validated IPC for multi-account, audit & queue edits
│   │   ├── meta/
│   │   │   ├── graphClient.ts                       # Structured MetaApiError + Retry-After + redaction
│   │   │   ├── metaAuthService.ts                   # Fetch /me?fields=id,name alongside permissions & pages
│   │   │   ├── facebookAdapter.ts                   # Mark finish-phase transport drops as ambiguousPublish
│   │   │   └── instagramAdapter.ts                  # Mark media_publish transport drops as ambiguousPublish
│   │   └── scheduler/
│   │       ├── errorClassifier.ts                   # Classify MetaApiError into auth/missing/ambiguous/transient/permanent
│   │       ├── metaPublisher.ts                     # Guard disabled channels & inactive connections
│   │       └── scheduler.ts                         # Auto-retry, #190 isolation, concurrency cap, wake-from-sleep, audit
│   ├── preload/
│   │   └── index.ts                                 # Expose new typed IPC methods on window.api
│   └── renderer/src/
│       ├── App.tsx                                  # App Shell state orchestration & polling
│       ├── styles/theme.ts                          # Ant Design 6 tokens (#1f5c52 accent, cool neutrals)
│       ├── assets/workspace.css                     # Desktop App Shell, tabular-nums, Master-Detail styles
│       ├── assets/{main.css,base.css,electron.svg,wavy-lines.svg} # Delete unused template assets
│       ├── components/
│       │   ├── AppShell.tsx                         # 48px Top Status Bar + collapsible Left Navigation Rail
│       │   ├── PlatformBadge.tsx                    # Accessible Facebook / Instagram icon + text badge
│       │   ├── QueueItemDrawer.tsx                  # View/edit caption & comment, move/unlock, retry, audit trail
│       │   ├── ChannelScheduleDrawer.tsx            # Weekdays, times, holidays, pause ranges, bulk apply
│       │   └── ChannelScheduleEditor.tsx            # Delete (superseded by ChannelScheduleDrawer.tsx)
│       └── pages/
│           ├── OverviewPage.tsx                     # 4 KPI cards + Channel Health table with depletion date
│           ├── QueuePage.tsx                        # 2-column Master-Detail Channel Switcher + Queue workspace
│           ├── ImportPage.tsx                       # Full-width Import Studio with multi-Page safety warnings
│           ├── AuditLogPage.tsx                     # Filterable local audit history
│           └── AccountsSettingsPage.tsx             # Meta App config, multi-account management & Windows prefs
└── tests/unit/
    ├── main/
    │   ├── multiAccountStore.test.ts                # Task 1: DB migration, multi-account, shared Page, audit cap
    │   ├── multiAccountIpc.test.ts                  # Task 2: Connect/reconnect/disconnect & shared Page reporting
    │   ├── errorClassifier.test.ts                  # Task 3: Error classification & 1/5/15m Retry-After math
    │   ├── schedulerResilience.test.ts              # Task 4: Auto-retry, #190 isolation, concurrency & sleep wake
    │   ├── queueManagement.test.ts                  # Task 5: Edit item, unlock, requeue review, bulk schedule
    │   ├── importWarnings.test.ts                   # Task 5: IG URL warning & same-platform multi-Page warning
    │   ├── channelSchedule.test.ts                  # Extended: holidays, pause ranges, 730-day error
    │   └── scheduler.test.ts                        # Existing + updated assertions for new behavior
    ├── meta/
    │   ├── graphClient.test.ts                      # Extended: MetaApiError fields & Retry-After parsing
    │   └── metaAuthService.test.ts                  # Extended: /me identity resolution
    └── renderer/
        ├── AccountsSettingsPage.test.tsx            # Task 6: Multi-account config & channel enable toggle
        ├── ImportPage.test.tsx                      # Task 7: No auto-select-all, IG/same-platform warnings
        └── QueuePage.test.tsx                       # Task 7: Channel switcher filter, edit/unlock drawer
```

---

### Task 1: SQLite Multi-Account Schema, Legacy Backfill & Audit Store

**Files:**
- Modify: `app/src/shared/importTypes.ts`
- Modify: `app/src/main/import/importQueue.ts`
- Test: `app/tests/unit/main/multiAccountStore.test.ts`

**Interfaces:**
- Consumes: Existing `ImportQueue` constructor and SQLite tables in `app/src/main/import/importQueue.ts`.
- Produces:
  - Shared types in `app/src/shared/importTypes.ts`: `MetaConnectionStatus`, `MetaConnectionSummary`, `AppSettings`, `AuditLevel`, `AuditCategory`, `AuditEvent`, `AuditFilter`, `PausedRange`, `SaveConnectionInput`, `SaveConnectionResult`, extended `Channel` (`connectionId: string | null`, `enabled: boolean`, `linkedPageId: string | null`, `lastImportDir: string | null`), extended `ChannelSchedule` (`excludedDates: string[]`, `pausedRanges: PausedRange[]`), extended `QueueItem` (`retryCount: number`, `nextRetryAt: string | null`, `retryStage: 'publish' | 'comment' | null`), `QueueState` including `'retry_wait'`.
  - Methods on `ImportQueue`:
    - `listConnections(): MetaConnectionSummary[]`
    - `saveConnection(input: SaveConnectionInput, credentials?: Map<string, Buffer>, now?: Date): SaveConnectionResult`
    - `setConnectionStatus(id: string, status: MetaConnectionStatus, lastError?: string | null, now?: Date): void`
    - `disconnectConnection(id: string, now?: Date): void`
    - `setChannelEnabled(channelId: string, enabled: boolean): Channel`
    - `appSettings(env?: Record<string, string | undefined>): AppSettings`
    - `updateAppSettings(patch: Partial<AppSettings>): AppSettings`
    - `recordAudit(event: Omit<AuditEvent, 'id' | 'createdAt'>, now?: Date): void`
    - `listAuditEvents(filter?: AuditFilter): AuditEvent[]`

- [ ] **Step 1: Extend shared domain contracts in `app/src/shared/importTypes.ts`**

Add the new types while keeping backwards-compatible defaults where existing tests construct minimal `Channel` or `ChannelSchedule` literals (`ChannelSchedule` keeps `weekdays`, `times`, `paused`, plus optional/required `excludedDates?: string[]` and `pausedRanges?: PausedRange[]` on input, always returning arrays from DB). Include `ImportApi` method signatures for Tasks 2, 5, 6, and 7 or add them progressively as tasks wire IPC.

- [ ] **Step 2: Write the failing store & migration tests in `app/tests/unit/main/multiAccountStore.test.ts`**

Write tests asserting:
1. **Legacy Phase 1 DB upgrade backfill:** Create a raw SQLite file with only Phase 1 tables (`import_channels`, `import_batches`, `import_queue`, `channel_credentials`, `channel_schedules`), seed 1 Facebook channel + credential + 1 scheduled item, open it with `new ImportQueue(filePath)`, and assert `listConnections()` returns 1 `legacy:default` active connection owning that channel, existing credentials remain readable, and existing queue items are preserved with `retryCount: 0`.
2. **Independent Meta connections & shared Page reassignment:** Save Connection A (`meta:u1`, App 1) with `facebook:p1` and `instagram:ig1`, queue an item on `facebook:p1`, then save Connection B (`meta:u2`, App 2) with `facebook:p1` (reassigned) and `facebook:p2`. Assert `channels()` has 3 total channels (no duplicate `facebook:p1`), `reassignedChannelIds` includes `'facebook:p1'`, `facebook:p1` now has `connectionId: 'meta:u2'` with refreshed credential, and its queued item remains intact.
3. **`disconnectConnection` & `setChannelEnabled`:** Disconnecting `meta:u1` clears credentials of channels still owned by `meta:u1`, sets connection `status` to `'disconnected'`, and retains queue/audit history; `setChannelEnabled('facebook:p2', false)` hides it from `due()` while keeping `channels()` listing it with `enabled: false`.
4. **Audit retention cap & secret redaction:** Insert 2,050 audit events, assert `listAuditEvents({ limit: 2500 })` returns at most 2,000 newest events, and assert strings containing `access_token=abc` or `Bearer secret` are redacted to `[REDACTED]`.

- [ ] **Step 3: Run the new tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/main/multiAccountStore.test.ts`
Expected: FAIL because `listConnections`, `saveConnection`, `recordAudit`, etc. do not exist.

- [ ] **Step 4: Implement idempotent SQLite migrations and store methods in `app/src/main/import/importQueue.ts`**

- Add `meta_connections`, `audit_events` (with index on `(createdAt DESC, id DESC)`), and `app_settings` tables inside the constructor's migration transaction.
- Use `PRAGMA table_info(...)` checks to alter `import_channels` (`connectionId`, `enabled`, `linkedPageId`, `lastImportDir`), `channel_schedules` (`excludedDates`, `pausedRanges`), and `import_queue` (`retryCount`, `nextRetryAt`, `retryStage`) safely on existing DBs.
- Run one-time `legacy:default` backfill when `import_channels` has rows with `connectionId IS NULL`.
- Update `channels()` to return `connectionId`, `enabled`, `linkedPageId`, `lastImportDir`; preserve existing `saveChannels(channels, credentials)` signature for existing tests by delegating or ensuring `legacy:default` fallback so existing unit tests stay green.
- Implement `recordAudit` (with regex redaction for `access_token=...`, `client_secret=...`, `Bearer ...`, `OAuth ...`, and pruning beyond 2,000 rows), `listAuditEvents`, `appSettings` (seeding `defaultMetaAppId`, `defaultMetaConfigId`, `defaultMetaGraphVersion` from `env` if unset and `maxConcurrentUploads` default `2`), `updateAppSettings`, `listConnections`, `saveConnection`, `setConnectionStatus`, `disconnectConnection`, and `setChannelEnabled`.

- [ ] **Step 5: Run full test suite & typecheck**

Run: `Set-Location app; npm run typecheck; npm run test:run`
Expected: `typecheck` exits 0; all existing tests and `multiAccountStore.test.ts` pass with 0 skipped.

- [ ] **Step 6: Commit Task 1**

```powershell
git add app/src/shared/importTypes.ts app/src/main/import/importQueue.ts app/tests/unit/main/multiAccountStore.test.ts
git commit -m "feat: add multi-account SQLite schema, legacy backfill, and audit store"
```

---

### Task 2: Multi-Account `MetaAuthService` (`/me`) & IPC Connection Flows

**Files:**
- Modify: `app/src/main/meta/metaAuthService.ts`
- Modify: `app/src/main/import/registerImport.ts`
- Modify: `app/src/main/scheduler/metaPublisher.ts`
- Modify: `app/src/preload/index.ts`
- Modify: `app/src/shared/importTypes.ts`
- Modify: `app/tests/unit/meta/metaAuthService.test.ts`
- Modify: `app/tests/unit/meta/spikeRunner.test.ts`
- Create: `app/tests/unit/main/multiAccountIpc.test.ts`

**Interfaces:**
- Consumes: Task 1 `ImportQueue` multi-account methods.
- Produces:
  - `MetaConnection` with `metaUserId: string` and `metaUserName: string` from `MetaAuthService.connect()`.
  - Pure testable connection helper (exported from `registerImport.ts` or `app/src/main/meta/connectAccount.ts`) `connectMetaAccount(queue, options)` used by IPC handlers `import:connect`, `import:reconnectConnection`, `import:disconnectConnection`, `import:setChannelEnabled`, `import:connections`, `import:appSettings`, `import:updateAppSettings`, `import:auditEvents`.
  - `window.api` methods in `app/src/preload/index.ts` and `ImportApi`.

- [ ] **Step 1: Write failing tests for `/me` user identity and multi-account connection orchestration**

1. Update `app/tests/unit/meta/metaAuthService.test.ts`: mock `/me?fields=id,name` returning `{ id: 'user-1', name: 'Alice Nguyen' }` (while keeping Business Portfolio fallback test passing) and assert `connection.metaUserId === 'user-1'` and `connection.metaUserName === 'Alice Nguyen'`. Update fixture in `spikeRunner.test.ts` if needed for the new `MetaConnection` fields.
2. Create `app/tests/unit/main/multiAccountIpc.test.ts`:
   - Test connecting Account 1 (`appId: 'app-1', configId: 'cfg-1'`) and Account 2 (`appId: 'app-2', configId: 'cfg-2'`) keeps both connections active with distinct `appId`/`configId` and isolated channels.
   - Test `reconnectConnection('meta:user-1')` reuses Account 1's stored `appId`/`configId`/`graphVersion` (even if default `app_settings` changed) and restores `status: 'active'`.
   - Test connecting Account 2 when it shares `page-1` reports `reassignedChannelIds: ['facebook:page-1', 'instagram:ig-1']` without duplicating channels.
   - Test `metaPublisher(queue, 'facebook:page-1')` returns `null` when channel `enabled` is `false` or connection `status` is `'reconnect_required'` / `'disconnected'`.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/meta/metaAuthService.test.ts tests/unit/main/multiAccountIpc.test.ts`
Expected: FAIL because `metaUserId`/`metaUserName` and `connectMetaAccount` do not exist.

- [ ] **Step 3: Implement `/me` resolution in `MetaAuthService`, connection guard in `metaPublisher.ts`, and multi-account IPC**

- In `app/src/main/meta/metaAuthService.ts`: call `client.requestJson<{ id: string; name: string }>('/me', { query: { fields: 'id,name' } })` in `Promise.all` alongside `/me/permissions` and `/me/accounts`; return `metaUserId` and `metaUserName` on `MetaConnection`.
- Extract `connectMetaAccount(queue, config, authorize, encrypt)` so both IPC and tests execute the exact same logic: validates `appId`, `configId`, `graphVersion` (`/^v\d+\.\d+$/`), calls `MetaAuthService.connect()`, encrypts tokens per Page + linked IG (`linkedPageId: page.id`), calls `queue.saveConnection(...)`, and records an `'auth'` audit event.
- In `app/src/main/scheduler/metaPublisher.ts`: look up channel + connection from `queue.channels()` and `queue.listConnections()`; return `null` if `!channel?.enabled` or `connection?.status !== 'active'`.
- In `app/src/main/import/registerImport.ts` and `app/src/preload/index.ts`: add Zod schemas and IPC handlers for `connections`, `connectAccount` (optional `{ appId, configId, graphVersion }`, falling back to `queue.appSettings(process.env)`), `reconnectConnection`, `disconnectConnection`, `setChannelEnabled`, `appSettings`, `updateAppSettings`, `auditEvents`, while keeping `connect()` working as alias to `connectAccount()`.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; npm run lint; npm run test:run`
Expected: PASS (0 skipped, 0 lint warnings).

- [ ] **Step 5: Commit Task 2**

```powershell
git add app/src/shared/importTypes.ts app/src/main/meta/metaAuthService.ts app/src/main/scheduler/metaPublisher.ts app/src/main/import/registerImport.ts app/src/preload/index.ts app/tests/unit/meta/metaAuthService.test.ts app/tests/unit/meta/spikeRunner.test.ts app/tests/unit/main/multiAccountIpc.test.ts
git commit -m "feat: add multi-account Meta OAuth identity and IPC management"
```

---

### Task 3: Structured `MetaApiError` & Publish Error Classification

**Files:**
- Modify: `app/src/main/meta/graphClient.ts`
- Modify: `app/src/main/meta/facebookAdapter.ts`
- Modify: `app/src/main/meta/instagramAdapter.ts`
- Create: `app/src/main/scheduler/errorClassifier.ts`
- Modify: `app/tests/unit/meta/graphClient.test.ts`
- Create: `app/tests/unit/main/errorClassifier.test.ts`

**Interfaces:**
- Consumes: `GraphClient`, `FacebookAdapter`, `InstagramAdapter`.
- Produces:
  - `MetaApiError` in `app/src/main/meta/graphClient.ts` (`statusCode?: number`, `graphCode?: number`, `graphSubcode?: number`, `errorType?: string`, `isTransient: boolean`, `retryAfterSec?: number`, `endpoint: string`, `ambiguousPublish: boolean`).
  - `classifyPublishError(error: unknown, stage: 'publish' | 'comment'): ClassifiedError` (`kind: 'auth_expired' | 'missing_media' | 'ambiguous_publish' | 'transient' | 'permanent'`, `retryAfterSec?: number`, `publicMessage: string`) and `retryDelayMs(nextAttempt: number, retryAfterSec?: number): number` in `app/src/main/scheduler/errorClassifier.ts`.

- [ ] **Step 1: Write failing `MetaApiError` and `errorClassifier` tests**

1. In `app/tests/unit/meta/graphClient.test.ts`:
   - Test parsing Graph JSON `{ error: { message: 'Rate limit secret-token', type: 'OAuthException', code: 4, error_subcode: 123, is_transient: true } }` with HTTP `429` and header `Retry-After: 120` into a `MetaApiError` whose `message` redacts `secret-token`, `graphCode === 4`, `graphSubcode === 123`, `isTransient === true`, and `retryAfterSec === 120`.
2. In `app/tests/unit/main/errorClassifier.test.ts`:
   - Test `graphCode === 190` or `statusCode === 401` → `kind: 'auth_expired'`.
   - Test `ambiguousPublish: true` during `stage: 'publish'` (e.g., Facebook `finish` or Instagram `media_publish` abort/timeout) → `kind: 'ambiguous_publish'`.
   - Test network error (`TypeError('fetch failed')` or `DOMException('TimeoutError')`) during `stage: 'comment'` or non-ambiguous `stage: 'publish'` → `kind: 'transient'`.
   - Test HTTP 400 non-transient validation error → `kind: 'permanent'`.
   - Test `Không tìm thấy file video...` → `kind: 'missing_media'`.
   - Test `retryDelayMs(1)` = `60_000`, `retryDelayMs(2)` = `300_000`, `retryDelayMs(3)` = `900_000`, and `retryDelayMs(1, 180)` = `180_000` (honoring longer `Retry-After`).

- [ ] **Step 2: Run focused tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/meta/graphClient.test.ts tests/unit/main/errorClassifier.test.ts`
Expected: FAIL because `MetaApiError` and `errorClassifier.ts` do not exist.

- [ ] **Step 3: Implement `MetaApiError`, adapter `ambiguousPublish` marking, and `errorClassifier.ts`**

- In `app/src/main/meta/graphClient.ts`: define `export class MetaApiError extends Error`; parse `error.code`, `error.error_subcode`, `error.type`, `error.is_transient`, and numeric `Retry-After` header; sanitize access token from every field/message.
- In `app/src/main/meta/facebookAdapter.ts`: wrap the `upload_phase: 'finish'` `requestJson` call so transport errors (non-HTTP error or `MetaApiError` with `statusCode >= 500`? Note: only transport/timeout errors without a deterministic 4xx rejection — specifically non-`MetaApiError` or 5xx/timeout where Facebook may already have committed `finish`) set `ambiguousPublish = true` (rethrow `MetaApiError` or wrap into `MetaApiError` preserving sanitized message). Wait: inspect carefully — if Facebook returned HTTP 400 on `finish`, it definitely rejected it (`permanent`), whereas timeout/network drop without HTTP status (`!(error instanceof MetaApiError)`) is `ambiguousPublish = true`.
- In `app/src/main/meta/instagramAdapter.ts`: wrap the `#publishContainer` (`media_publish`) call so transport/timeout errors (`!(error instanceof MetaApiError)`) throw `MetaApiError` with `ambiguousPublish = true` and message keeping `https://rupload.facebook.com/ig-api-upload/${graphVersion}/${containerId}: ...` so `instagramUploadContainer` remains usable for manual recovery.
- In `app/src/main/scheduler/errorClassifier.ts`: implement `classifyPublishError` and `retryDelayMs` matching the exact table in Section 5.3 of the spec.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; npm run lint; npm run test:run`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```powershell
git add app/src/main/meta/graphClient.ts app/src/main/meta/facebookAdapter.ts app/src/main/meta/instagramAdapter.ts app/src/main/scheduler/errorClassifier.ts app/tests/unit/meta/graphClient.test.ts app/tests/unit/main/errorClassifier.test.ts
git commit -m "feat: classify Meta API and ambiguous publish errors"
```

---

### Task 4: Resilient Scheduler (Auto-Retry, `#190` Isolation, Concurrency Cap & Wake-from-Sleep)

**Files:**
- Modify: `app/src/main/import/importQueue.ts`
- Modify: `app/src/main/scheduler/scheduler.ts`
- Modify: `app/src/main/desktopNotifications.ts`
- Modify: `app/src/main/index.ts`
- Modify: `app/tests/unit/main/scheduler.test.ts`
- Create: `app/tests/unit/main/schedulerResilience.test.ts`

**Interfaces:**
- Consumes: Task 1 `ImportQueue` audit/connection methods, Task 3 `classifyPublishError` and `retryDelayMs`.
- Produces:
  - Queue methods: `scheduleRetry(id, stage, nextRetryAt, error)`, `releaseAuthBlocked(id, stage, error)`, `rescheduleMissedForConnection(connectionId, now)`.
  - `Scheduler`: `onResume()` method, fair round-robin `maxConcurrentUploads` gating, wake-from-sleep detection (>120s tick jump), `#190` per-connection isolation without modifying `channel_schedules.paused`, auto-retry 1/5/15m, and structured `audit_events` recording.
  - `SchedulerEvent` `{ kind: 'reconnect'; channelId: string; connectionName?: string }`.

- [ ] **Step 1: Write failing resilience tests in `app/tests/unit/main/schedulerResilience.test.ts`**

Write deterministic fake-clock tests verifying:
1. **Auto-retry 1 → 5 → 15 min & exhaustion:** A transient error (`MetaApiError` HTTP 503) moves the item to `retry_wait` with `retryCount: 1` and `nextRetryAt` +60s; it is NOT claimed before `nextRetryAt`, retried at +60s, +300s, +900s, and only after 3 retries moves to `review` and fires `publication_failed` + audit error. Same 3-attempt cycle for `comment_pending` → `retry_wait` → `comment_failed` (retaining `remotePostId`, calling `publish` only once).
2. **Ambiguous publish never auto-retries:** An error with `ambiguousPublish: true` moves immediately to `review` with `retryCount: 0` and 1 total `publish` call.
3. **`#190` auth isolation without corrupting manual pause:** Account 1 (`facebook:p1`, `channel_schedules.paused === false`) hits `MetaApiError({ graphCode: 190, statusCode: 401 })` while Account 2 (`facebook:p2`) succeeds. Assert `meta:u1` status becomes `'reconnect_required'`, `p1` item stays `scheduled` (not `review`), `channelSchedule('facebook:p1').paused` stays `false`, `reconnect` notification includes Account 1's name, and `facebook:p2` still publishes normally.
4. **Concurrency cap & simultaneous slots without false missed-reschedule:** 10 channels all scheduled at `19:00` (`2026-12-11T12:00:00Z`) with `maxConcurrentUploads = 2`: on tick at `12:00:00Z`, only 2 upload promises start simultaneously (not 10). On subsequent tick at `12:03:00Z` (> 60s `missedGraceMs` while running continuously), waiting channels are NOT moved by `rescheduleMissed` and continue draining; whereas calling `scheduler.onResume()` or a >120s tick jump triggers `rescheduleMissed` for missed items.
5. **`recoverInterrupted` preserves `retry_wait`:** Items in `retry_wait` remain in `retry_wait` across restart and resume at `nextRetryAt`, while `publishing` → `review` and `commenting` → `comment_review`.

- [ ] **Step 2: Run the resilience tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/main/schedulerResilience.test.ts`
Expected: FAIL because `retry_wait` transitions and resilience methods are not implemented.

- [ ] **Step 3: Implement queue retry/auth transitions and resilient `Scheduler`**

- In `app/src/main/import/importQueue.ts`:
  - Update `due(now)` and `claim(id, expectedState)` to require `c.enabled = 1` and `(mc.status IS NULL OR mc.status = 'active')`, and treat `state = 'retry_wait' AND nextRetryAt <= now` as eligible for claiming (`publishing` if `retryStage === 'publish'`, `commenting` if `retryStage === 'comment'`).
  - Implement `scheduleRetry`, `releaseAuthBlocked`, `rescheduleMissedForConnection`, and update `recoverInterrupted()` to leave `retry_wait` untouched and log recovery audit events when rows transition.
  - Ensure `claim` returns the claimed/previous stage cleanly or `Scheduler` passes `item.retryStage ?? (item.state === 'comment_pending' ? 'comment' : 'publish')`.
- In `app/src/main/scheduler/scheduler.ts`:
  - Track `reschedulePending = true` initially (for `start()`), `lastTickAtMs: number | null`, and `onResume(): void` (sets `reschedulePending = true`).
  - On `tick(now)`: if `lastTickAtMs !== null && now.getTime() - lastTickAtMs > 120_000`, set `reschedulePending = true`; run `rescheduleMissed(now)` only when `reschedulePending` is true, then clear `reschedulePending = false`.
  - Select due items with max 1 active item per channel, splitting comment-stage jobs and publish-stage jobs: cap publish-stage jobs per tick at `appSettings().maxConcurrentUploads` using fair round-robin ordering across `connectionId` / `channelId`.
  - Handle classified outcomes per Section 5.3, writing sanitized `audit_events` for completed posts, completed comments, scheduled retries, auth expirations, failures, and missed-item reschedules.
- In `app/src/main/desktopNotifications.ts` and `app/src/main/index.ts`:
  - Include `event.connectionName` in the `reconnect` notification text (`Tài khoản "${event.connectionName}" cần kết nối lại Meta...`).
  - Wire `powerMonitor.on('resume', () => scheduler.onResume())`, `reschedule` trigger when `setScheduler(true)` / `reconnectConnection` / channel unpaused, and seed default Meta env settings on startup.

- [ ] **Step 4: Run all tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; npm run lint; npm run test:run`
Expected: PASS (all unit tests including existing `scheduler.test.ts` and new `schedulerResilience.test.ts` pass with 0 skipped).

- [ ] **Step 5: Commit Task 4**

```powershell
git add app/src/main/import/importQueue.ts app/src/main/scheduler/scheduler.ts app/src/main/desktopNotifications.ts app/src/main/index.ts app/tests/unit/main/scheduler.test.ts app/tests/unit/main/schedulerResilience.test.ts
git commit -m "feat: add auto-retry, auth isolation, concurrency cap, and audit logging"
```

---

### Task 5: Waiting-Item Control, Holidays/Pause Ranges, Bulk Schedule & Safe Multi-Page Import

**Files:**
- Modify: `app/src/main/import/channelSchedule.ts`
- Modify: `app/src/main/import/importQueue.ts`
- Modify: `app/src/main/import/registerImport.ts`
- Modify: `app/src/preload/index.ts`
- Modify: `app/src/shared/importTypes.ts`
- Create: `app/src/shared/importWarnings.ts`
- Modify: `app/tests/unit/main/channelSchedule.test.ts`
- Create: `app/tests/unit/main/queueManagement.test.ts`
- Create: `app/tests/unit/main/importWarnings.test.ts`

**Interfaces:**
- Consumes: Task 1 `ImportQueue` & `ChannelSchedule` types.
- Produces:
  - `channelScheduleSchema` & `nextSlot(afterMs, occupied, schedule)` supporting `excludedDates` (`YYYY-MM-DD[]`), `pausedRanges` (`PausedRange[]`), and 730-day search ceiling.
  - `ImportQueue` methods: `updateScheduledItem(id, { caption, comment })`, `unlockScheduledItem(id, now?)`, `requeueReviewItem(id, now?)`, `applyChannelScheduleBulk(settings, channelIds, options?, now?)`, `setChannelLastImportDir(channelId, dir)`.
  - `app/src/shared/importWarnings.ts`: `hasInstagramLinkWarning(rows, selectedChannelsForRow, channelMap)` and `findSamePlatformMultiChannelRows(rows, selectedChannelsForRow, channelMap)`.
  - Updated `registerImport` & `preload/index.ts` exposing these operations and `preview(preferredChannelId?)`.

- [ ] **Step 1: Write failing tests for holidays, queue item edits, bulk schedule, and import warnings**

1. In `app/tests/unit/main/channelSchedule.test.ts`:
   - Test `excludedDates: ['2026-12-11']` and `pausedRanges: [{ startDate: '2026-12-12', endDate: '2026-12-13' }]` skip Dec 11–13 (Vietnam UTC+07) and pick `2026-12-14` slot.
   - Test a `pausedRanges` spanning 800 days throws an explicit Vietnamese error (`Không tìm được khung giờ trống trong 730 ngày tới...`) rather than looping forever.
2. In `app/tests/unit/main/queueManagement.test.ts`:
   - Test `updateScheduledItem` updates `caption` & `comment` on `scheduled` items, rejects empty or >2200 char captions, and rejects non-`scheduled` items.
   - Test `unlockScheduledItem` clears `locked: false` and reflows only that channel.
   - Test `requeueReviewItem` moves `review` (with `remotePostId === null`) to `scheduled` at next future slot and rejects items that already have `remotePostId`.
   - Test `applyChannelScheduleBulk` updates and reflows multiple selected channels atomically without touching unselected channels.
3. In `app/tests/unit/main/importWarnings.test.ts`:
   - Test `hasInstagramLinkWarning` detects `https://` or `www.` in `comment` when an `instagram` channel is selected.
   - Test `findSamePlatformMultiChannelRows` flags rows selecting >=2 `facebook` channels or >=2 `instagram` channels, while allowing 1 `facebook` + 1 `instagram`.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/main/channelSchedule.test.ts tests/unit/main/queueManagement.test.ts tests/unit/main/importWarnings.test.ts`
Expected: FAIL because new helpers and methods do not exist.

- [ ] **Step 3: Implement schedule exclusions, queue edits, bulk schedule, `lastImportDir`, and import warnings**

- Update `channelSchedule.ts` (`zod` validation for `excludedDates` `/^\d{4}-\d{2}-\d{2}$/` and `pausedRanges` ensuring `startDate <= endDate`, `nextSlot` Vietnam date check + 730-day cap).
- Update `importQueue.ts` to persist `excludedDates` and `pausedRanges`, implement `updateScheduledItem`, `unlockScheduledItem`, `requeueReviewItem`, `applyChannelScheduleBulk`, `setChannelLastImportDir`, and record `'schedule'` audit events where appropriate.
- Implement `app/src/shared/importWarnings.ts`.
- Wire IPC handlers & preload bridge (`updateScheduled`, `unlockScheduled`, `requeueReview`, `applyScheduleBulk`, `preview(preferredChannelId?)` using `lastImportDir` as `defaultPath` when `existsSync(lastImportDir)` and saving `dirname(workbookPath)` back on `save`).

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; npm run lint; npm run test:run`
Expected: PASS (0 skipped, 0 lint warnings).

- [ ] **Step 5: Commit Task 5**

```powershell
git add app/src/shared/importTypes.ts app/src/shared/importWarnings.ts app/src/main/import/channelSchedule.ts app/src/main/import/importQueue.ts app/src/main/import/registerImport.ts app/src/preload/index.ts app/tests/unit/main/channelSchedule.test.ts app/tests/unit/main/queueManagement.test.ts app/tests/unit/main/importWarnings.test.ts
git commit -m "feat: add item editing, holiday ranges, bulk schedules, and safe import helpers"
```

---

### Task 6: Desktop App Shell, Theme Tokens, Overview, Audit Log & Accounts/Settings Pages

**Files:**
- Delete: `app/src/renderer/src/assets/main.css`, `app/src/renderer/src/assets/base.css`, `app/src/renderer/src/assets/electron.svg`, `app/src/renderer/src/assets/wavy-lines.svg`
- Create: `app/src/renderer/src/styles/theme.ts`
- Modify: `app/src/renderer/src/assets/workspace.css`
- Create: `app/src/renderer/src/components/AppShell.tsx`
- Create: `app/src/renderer/src/components/PlatformBadge.tsx`
- Create: `app/src/renderer/src/pages/OverviewPage.tsx`
- Create: `app/src/renderer/src/pages/AuditLogPage.tsx`
- Create: `app/src/renderer/src/pages/AccountsSettingsPage.tsx`
- Test: `app/tests/unit/renderer/AccountsSettingsPage.test.tsx`

**Interfaces:**
- Consumes: `window.api` (`ImportApi` from Tasks 1–5) and `@ant-design/icons`.
- Produces:
  - `handleTtTheme` in `styles/theme.ts` (Ant Design `ThemeConfig`: `colorPrimary: '#1f5c52'`, `colorBgLayout: '#f5f7f6'`, `borderRadius: 8`, `fontFamily`).
  - `AppShell` (`activePage`, `onNavigate`, `scheduler`, `issueCount`, `onToggleScheduler`, `onQuickImport`, `children`).
  - `PlatformBadge` (`platform: 'facebook' | 'instagram'`, `name?: string`) using `FacebookFilled` / `InstagramOutlined` + text label.
  - `OverviewPage`, `AuditLogPage`, `AccountsSettingsPage`.

- [ ] **Step 1: Write failing renderer tests in `app/tests/unit/renderer/AccountsSettingsPage.test.tsx`**

Using `@testing-library/react` (`jsdom` via `.tsx` filename per `vitest.config.ts`):
- Mock `window.api` and render `<AccountsSettingsPage ... />`.
- Test updating default Meta App configuration (`App ID`, `Config ID`, `Graph Version`) calls `window.api.updateAppSettings(...)`.
- Test clicking **"Thêm tài khoản Meta"**, choosing **"Nhập App ID / Config ID riêng"**, submitting calls `window.api.connectAccount({ appId, configId, graphVersion })`.
- Test toggling a channel's management switch calls `window.api.setChannelEnabled(channelId, false)`.
- Test clicking **"Ngắt kết nối"** calls `window.api.disconnectConnection(connectionId)`.

- [ ] **Step 2: Run renderer test and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/renderer/AccountsSettingsPage.test.tsx`
Expected: FAIL because `AccountsSettingsPage.tsx` does not exist.

- [ ] **Step 3: Remove unused template CSS/SVGs and implement theme, `AppShell`, `PlatformBadge`, `OverviewPage`, `AuditLogPage`, `AccountsSettingsPage`**

- Check no file imports `main.css`, `base.css`, `electron.svg`, `wavy-lines.svg`, then remove them.
- Build `theme.ts` and `workspace.css` with:
  - Single muted teal-green accent `#1f5c52`, cool neutral canvas `#f5f7f6`, surface `#ffffff`, hairline border `#e3e8e6`.
  - 48px Top Status Bar + collapsible Left Navigation Rail + `tabular-nums` helper class for dates, times, counts, and retry counters.
- Build `OverviewPage` showing 4 KPI metrics and a Channel Health table (channel + `PlatformBadge`, owning Meta account, status tag, queued count, estimated queue depletion date computed from the channel's last scheduled item, prominent error, and quick actions: `Xem hàng đợi`, `Nhập Excel`, `Kết nối lại`).
- Build `AuditLogPage` with filters for connection, channel, level, category and localized Vietnamese table formatting.
- Build `AccountsSettingsPage` with Default Meta App config form, Add Account modal (default vs custom App credentials), multi-account connection cards (status, scopes, `Kết nối lại`, `Ngắt kết nối`, per-channel `enabled` switch), `maxConcurrentUploads` (1–5) selector, and Windows tray/autostart/notifications toggles.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `Set-Location app; npm run typecheck; npm run lint; npm run test:run`
Expected: PASS (0 skipped, 0 lint warnings).

- [ ] **Step 5: Commit Task 6**

```powershell
git add -A app/src/renderer app/tests/unit/renderer/AccountsSettingsPage.test.tsx
git commit -m "feat: add Desktop App Shell, Overview, Audit Log, and Multi-Account Settings UI"
```

---

### Task 7: Master-Detail Queue Page, Slide-over Drawers, Safe Import Studio & Final Verification

**Files:**
- Create: `app/src/renderer/src/pages/QueuePage.tsx`
- Create: `app/src/renderer/src/components/QueueItemDrawer.tsx`
- Create: `app/src/renderer/src/components/ChannelScheduleDrawer.tsx`
- Create: `app/src/renderer/src/pages/ImportPage.tsx`
- Delete: `app/src/renderer/src/components/ChannelScheduleEditor.tsx`
- Modify: `app/src/renderer/src/App.tsx`
- Modify: `app/README.md`
- Create: `app/tests/unit/renderer/ImportPage.test.tsx`
- Create: `app/tests/unit/renderer/QueuePage.test.tsx`

**Interfaces:**
- Consumes: Task 6 `AppShell`, `PlatformBadge`, `theme.ts`, and full `window.api`.
- Produces: Complete 5-view `App.tsx`, Master-Detail `QueuePage`, Slide-over `QueueItemDrawer` & `ChannelScheduleDrawer`, safe `ImportPage`, renderer test coverage, updated `README.md`, and verified Windows NSIS installer.

- [ ] **Step 1: Write failing renderer tests for `ImportPage` and `QueuePage`**

1. `app/tests/unit/renderer/ImportPage.test.tsx`:
   - When 2 Facebook Pages are enabled (`facebook:p1`, `facebook:p2`), initial default channels are NOT auto-selected all at once (`Xác nhận` / `Chọn file Excel...` stays disabled until user selects target channels).
   - When `initialChannelId` is passed (`facebook:p1` with linked `instagram:ig1`), `facebook:p1` is pre-selected and 1-click **"Thêm kênh liên kết"** adds `instagram:ig1`.
   - When a preview row has an Instagram channel and a URL in `comment`, the Instagram link warning is displayed.
   - When a row selects 2 Facebook channels (`facebook:p1` + `facebook:p2`), the same-platform warning appears and requires explicit confirmation before saving.
2. `app/tests/unit/renderer/QueuePage.test.tsx`:
   - Search box filters channels in the left Channel Switcher grouped by Meta connection.
   - Clicking a queue row opens `QueueItemDrawer`; editing caption/comment and saving calls `window.api.updateScheduled(...)`.
   - Clicking **"Mở khóa về lịch tự động"** on a locked item calls `window.api.unlockScheduled(...)`.
   - Clicking **"Xếp lại lịch"** on a `review` item without `remotePostId` calls `window.api.requeueReview(...)`.

- [ ] **Step 2: Run renderer tests and verify failure**

Run: `Set-Location app; npm run test:run -- tests/unit/renderer/ImportPage.test.tsx tests/unit/renderer/QueuePage.test.tsx`
Expected: FAIL because `ImportPage.tsx` and `QueuePage.tsx` do not exist.

- [ ] **Step 3: Implement `QueuePage`, Drawers, `ImportPage`, wire `App.tsx`, remove `ChannelScheduleEditor.tsx`, and update `README.md`**

- Implement `QueuePage.tsx`: Left Channel Switcher (search input, `Tất cả` / `FB` / `IG` / `Có lỗi` filter chips, channels grouped by `MetaConnectionSummary`, item count & status indicator) + Right Workspace (channel header with depletion estimate, `+ Nhập Excel cho kênh này`, `Lịch & Ngày nghỉ`, channel pause switch; status tabs `Chờ đăng`, `Cần xử lý`, `Hoàn tất`, `Đã hủy`; compact `tabular-nums` table).
- Implement `QueueItemDrawer.tsx`: full details, inline `caption`/`comment` editor for `scheduled`, manual move & unlock, cancel, retry comment, resume Instagram, requeue `review`, redacted error message, and recent audit events for that item.
- Implement `ChannelScheduleDrawer.tsx`: weekdays, `HH:mm` times, `excludedDates`, `pausedRanges`, channel pause toggle, and **"Áp dụng lịch này cho nhiều kênh khác"** selector calling `applyScheduleBulk`.
- Implement `ImportPage.tsx`: full-width studio using `hasInstagramLinkWarning` & `findSamePlatformMultiChannelRows`, searchable channel picker, `initialChannelId` support + linked sibling 1-click button, preview table, warning acceptance, and atomic `save`.
- Wire all 5 views in `App.tsx` with clean global polling (every 5s while mounted), remove superseded `ChannelScheduleEditor.tsx`, and update `app/README.md` to document multi-account Meta configuration inside the UI, per-Page import safety, auto-retry, holidays/pause ranges, and the 5-screen App Shell.

- [ ] **Step 4: Run full verification suite & build Windows NSIS installer**

Run in `app/`:
```powershell
npm run typecheck
npm run lint
npm run test:run
npm run build
npm run build:win
```
Expected:
- `typecheck` exits 0.
- `lint` exits 0 with 0 errors and 0 warnings.
- `test:run` exits 0 with all unit + renderer tests passing and **0 skipped**.
- `build` and `build:win` exit 0, producing `app/dist/handle-tt-1.0.0-setup.exe`.

- [ ] **Step 5: Commit Task 7**

```powershell
git add -A app/src app/tests app/README.md
git commit -m "feat: complete Phase 2 App Shell, Master-Detail queue, and safe import studio"
```

---

## Final Verification Checklist

- [ ] `git status --short` is clean (`outputs/` ignored, no `.env` or test artifacts tracked).
- [ ] `npm run typecheck`, `npm run lint`, and `npm run test:run` pass with 0 warnings and 0 skipped tests.
- [ ] Phase 1 `import-queue.sqlite` backward-compatibility migration passes tests without credential or queue loss.
- [ ] Multi-account `#190` isolation, ambiguous-publish non-retry, 1/5/15m retry backoff, concurrency cap, and wake-from-sleep behavior all pass unit tests.
- [ ] `npm run build:win` succeeds cleanly and produces `app/dist/handle-tt-1.0.0-setup.exe`.
