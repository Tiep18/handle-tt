# Social Media Affiliate Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-only Windows Electron application that imports prepared affiliate-video records from Excel, automatically schedules them in independent Facebook and Instagram queues, publishes each video through official Meta APIs, and posts its prepared affiliate comment.

**Architecture:** React runs in Electron's sandboxed renderer and communicates through a narrow typed preload bridge with an Electron main-process local backend. The main process owns SQLite persistence, filesystem access, durable scheduling, OAuth, encrypted tokens, Meta adapters, system-tray behavior, and crash-safe publication orchestration.

**Tech Stack:** Electron, electron-vite, React, TypeScript, Ant Design, FullCalendar React, dnd-kit, better-sqlite3, ExcelJS, Zod, Vitest, React Testing Library, Playwright Electron, npm

**Spec:** `docs/superpowers/specs/2026-09-12-social-media-affiliate-manager-design.md`

## Global Constraints

- Initial platform is Windows.
- The application is single-user and local-only; no application cloud backend or media storage may be introduced.
- The application only operates while the computer and application are running.
- Missed publications move to future slots and must never publish in a startup burst.
- Initial integrations are Facebook Pages and Instagram Professional accounts through official Meta APIs.
- Videos are already edited; the application must not crop, transcode, compress, caption, or generate thumbnails.
- Video bytes remain in the selected local folder rather than being duplicated into application storage.
- Every selected channel owns an independent queue and schedule.
- One Excel `comment` value is shared by Facebook and Instagram.
- A publication posts its prepared comment only after its remote post/media ID is durably stored.
- A comment failure does not turn a successful video post into a failed video post.
- Ant Design is the only general-purpose component library; FullCalendar and dnd-kit have narrow scheduling roles.
- Renderer code must not access Node.js, SQLite, the filesystem, credentials, or Meta APIs directly.
- Secrets and tokens must never be embedded in source, the packaged binary, logs, test fixtures, or commits.
- Task 2 is a hard go/no-go gate. Stop after recording evidence if desktop OAuth or local Instagram Reel upload cannot be completed through official Meta APIs.

---

## Planned File Structure

```text
app/
├── package.json                         # Scripts and pinned runtime dependencies
├── electron.vite.config.ts              # Main, preload, and renderer build boundaries
├── electron-builder.yml                 # Windows installer and native-module packaging
├── vitest.config.ts                     # Unit and integration test projects
├── playwright.config.ts                 # Packaged Electron smoke tests
├── src/
│   ├── main/
│   │   ├── index.ts                     # Electron lifecycle only
│   │   ├── window/createMainWindow.ts   # Hardened BrowserWindow construction
│   │   ├── ipc/registerIpc.ts           # Validated IPC handlers
│   │   ├── db/
│   │   │   ├── database.ts              # SQLite open, pragmas, and migrations
│   │   │   ├── migrations/001_initial.sql
│   │   │   └── repositories.ts          # Focused persistence interfaces
│   │   ├── import/
│   │   │   ├── parseWorkbook.ts         # Excel rows to raw records
│   │   │   ├── resolveMedia.ts           # Safe relative-path resolution and fingerprinting
│   │   │   └── validateImport.ts         # Row-level errors and warnings
│   │   ├── scheduling/
│   │   │   ├── generateSlots.ts          # Time-zone-aware slot generation
│   │   │   ├── assignSchedule.ts         # Stable per-channel assignment
│   │   │   └── recoverMissed.ts          # Startup/resume rescheduling
│   │   ├── publication/
│   │   │   ├── orchestrator.ts           # Durable state-machine driver
│   │   │   ├── retryPolicy.ts            # Error categories and backoff
│   │   │   └── recovery.ts               # Checkpoint reconciliation
│   │   ├── meta/
│   │   │   ├── graphClient.ts            # Redacted Graph API transport
│   │   │   ├── oauthServer.ts             # Loopback OAuth callback
│   │   │   ├── metaAuthService.ts         # Token exchange and channel discovery
│   │   │   ├── facebookAdapter.ts         # Facebook Page publishing and comments
│   │   │   └── instagramAdapter.ts        # Instagram publishing and comments
│   │   ├── security/tokenVault.ts         # Electron safeStorage wrapper
│   │   └── runtime/
│   │       ├── schedulerLoop.ts            # Durable due-job polling
│   │       ├── tray.ts                     # System tray lifecycle
│   │       ├── autoStart.ts                # Launch-at-login setting
│   │       └── notifications.ts            # Actionable Windows notifications
│   ├── preload/
│   │   ├── index.ts                       # contextBridge implementation
│   │   └── index.d.ts                     # Window API declaration
│   ├── renderer/src/
│   │   ├── main.tsx
│   │   ├── App.tsx
│   │   ├── app/AppShell.tsx
│   │   ├── pages/DashboardPage.tsx
│   │   ├── pages/ContentPage.tsx
│   │   ├── pages/SchedulePage.tsx
│   │   ├── pages/SettingsPage.tsx
│   │   ├── features/import/ImportWizard.tsx
│   │   ├── features/content/ContentTable.tsx
│   │   ├── features/schedule/QueuePanel.tsx
│   │   ├── features/schedule/ScheduleCalendar.tsx
│   │   ├── features/connections/ConnectionPanel.tsx
│   │   └── styles/theme.ts
│   └── shared/
│       ├── domain.ts                      # Stable domain types and state names
│       ├── ipc.ts                         # Zod IPC request/response contracts
│       └── errors.ts                      # Sanitized application errors
└── tests/
    ├── unit/                              # Pure domain and renderer tests
    ├── integration/                       # SQLite, IPC, import, and adapter tests
    ├── e2e/                               # Playwright Electron smoke flows
    └── fixtures/                          # Generated workbook/media fixtures only
docs/superpowers/research/
└── meta-feasibility-results.md            # Task 2 evidence and gate outcome
```

File boundaries are intentional: renderer features contain presentation, main-process feature folders contain privileged behavior, and `shared` contains serializable contracts only.

---

### Task 1: Scaffold a Hardened Electron Test Shell

**Files:**
- Create: `app/package.json`
- Create: `app/electron.vite.config.ts`
- Create: `app/electron-builder.yml`
- Create: `app/vitest.config.ts`
- Create: `app/src/main/index.ts`
- Create: `app/src/main/window/createMainWindow.ts`
- Create: `app/src/preload/index.ts`
- Create: `app/src/preload/index.d.ts`
- Create: `app/src/renderer/src/main.tsx`
- Create: `app/src/renderer/src/App.tsx`
- Create: `app/tests/unit/main/createMainWindow.test.ts`

**Interfaces:**
- Consumes: None beyond the approved spec.
- Produces: `createMainWindowOptions(): Electron.BrowserWindowConstructorOptions`, an Electron app with isolated main/preload/renderer builds, and runnable Vitest scripts.

- [x] **Step 1: Generate the React-TypeScript Electron project and install exact dependencies**

Run from the repository root:

```powershell
npm create @quick-start/electron@latest app -- --template react-ts
Set-Location app
npm install --save-exact antd @ant-design/icons @fullcalendar/core @fullcalendar/daygrid @fullcalendar/interaction @fullcalendar/react @fullcalendar/timegrid @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities better-sqlite3 exceljs zod
npm install --save-dev --save-exact vitest @vitest/coverage-v8 @testing-library/react @testing-library/jest-dom jsdom playwright @playwright/test @types/better-sqlite3
```

Expected: `app/package-lock.json` exists and all dependencies resolve without peer-dependency errors.

- [x] **Step 2: Write the failing BrowserWindow security test**

```ts
// app/tests/unit/main/createMainWindow.test.ts
import { describe, expect, it } from 'vitest'
import { createMainWindowOptions } from '../../../src/main/window/createMainWindow'

describe('createMainWindowOptions', () => {
  it('isolates the renderer from privileged Electron APIs', () => {
    const options = createMainWindowOptions()
    expect(options.webPreferences?.contextIsolation).toBe(true)
    expect(options.webPreferences?.sandbox).toBe(true)
    expect(options.webPreferences?.nodeIntegration).toBe(false)
    expect(options.webPreferences?.webSecurity).toBe(true)
  })
})
```

- [x] **Step 3: Run the test and verify the module is missing**

Run: `npm test -- --run tests/unit/main/createMainWindow.test.ts`

Expected: FAIL because `src/main/window/createMainWindow.ts` does not exist.

- [x] **Step 4: Implement the minimal hardened window factory and lifecycle**

```ts
// app/src/main/window/createMainWindow.ts
import { join } from 'node:path'
import type { BrowserWindowConstructorOptions } from 'electron'

export function createMainWindowOptions(): BrowserWindowConstructorOptions {
  return {
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  }
}
```

Update `app/src/main/index.ts` to create the window from these options, show it on `ready-to-show`, deny unexpected navigation and new-window requests, and keep the application running when the window closes on event is later intercepted by the tray runtime.

- [x] **Step 5: Configure Vitest projects and package scripts**

Add scripts:

```json
{
  "scripts": {
    "test": "vitest",
    "test:run": "vitest run",
    "test:coverage": "vitest run --coverage",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "build": "electron-vite build"
  }
}
```

Configure a Node environment for main/shared tests and jsdom for renderer tests in `app/vitest.config.ts`.

- [x] **Step 6: Verify the shell**

Run:

```powershell
npm run typecheck
npm run lint
npm run test:run
npm run build
```

Expected: all commands exit zero and the renderer opens without Node globals.

- [x] **Step 7: Commit the shell**

```powershell
git add app
git commit -m "build: scaffold hardened Electron application"
```

---

### Task 2: Prove the Meta Feasibility Gate

**Files:**
- Create: `app/.env.example`
- Create: `app/src/main/meta/graphClient.ts`
- Create: `app/src/main/meta/oauthServer.ts`
- Create: `app/src/main/meta/metaAuthService.ts`
- Create: `app/src/main/meta/facebookAdapter.ts`
- Create: `app/src/main/meta/instagramAdapter.ts`
- Create: `app/src/main/meta/spikeRunner.ts`
- Create: `app/tests/unit/meta/oauthServer.test.ts`
- Create: `app/tests/unit/meta/graphClient.test.ts`
- Create: `docs/superpowers/research/meta-feasibility-results.md`

**Interfaces:**
- Consumes: Electron shell from Task 1; user-supplied Meta App ID, App Secret, test Page, linked Professional account, local MP4, prepared caption, product URL, and comment.
- Produces: `MetaAuthService.connect()`, minimal `FacebookAdapter.publishReel()` and `InstagramAdapter.publishReel()` proof paths, and a PASS or BLOCKED feasibility report. Later tasks may reuse these interfaces only after PASS.

- [x] **Step 1: Define secret-free environment inputs**

```dotenv
# app/.env.example
META_APP_ID=
META_APP_SECRET=
META_REDIRECT_URI=http://127.0.0.1:42813/oauth/callback
META_GRAPH_VERSION=v26.0
META_TEST_VIDEO_PATH=
META_TEST_CAPTION=Integration test publication
META_TEST_COMMENT=Affiliate test link: https://example.com/product
```

Add `.env` to `app/.gitignore`. Do not print environment values.

- [x] **Step 2: Write failing OAuth state and redaction tests**

```ts
// app/tests/unit/meta/oauthServer.test.ts
import { expect, it } from 'vitest'
import { validateOAuthCallback } from '../../../src/main/meta/oauthServer'

it('rejects a callback with a different state', () => {
  expect(() => validateOAuthCallback({ code: 'c', state: 'wrong' }, 'expected'))
    .toThrow('OAuth state mismatch')
})
```

```ts
// app/tests/unit/meta/graphClient.test.ts
import { expect, it } from 'vitest'
import { redactMetaUrl } from '../../../src/main/meta/graphClient'

it('redacts access tokens from diagnostic URLs', () => {
  expect(redactMetaUrl('https://graph.facebook.com/me?access_token=secret'))
    .toBe('https://graph.facebook.com/me?access_token=%5BREDACTED%5D')
})
```

- [x] **Step 3: Run the focused tests and verify failure**

Run: `npm test -- --run tests/unit/meta/oauthServer.test.ts tests/unit/meta/graphClient.test.ts`

Expected: FAIL because the Meta modules do not exist.

- [x] **Step 4: Implement the loopback OAuth proof**

Implement `oauthServer.ts` with a one-request HTTP server bound only to `127.0.0.1:42813`, a cryptographically random `state`, a five-minute timeout, exact-path matching for `/oauth/callback`, and a plain success page that asks the user to return to the app. Implement `MetaAuthService.connect()` to open the system browser, validate state, exchange the code in the main process, call `/me/accounts?fields=id,name,tasks,access_token,instagram_business_account`, and retain tokens in memory for the spike only.

The requested scope string is exactly:

```ts
const META_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'pages_manage_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments'
].join(',')
```

- [x] **Step 5: Implement minimal official publishing calls**

Define stable adapter results:

```ts
export interface PublishedPost {
  remotePostId: string
  permalink?: string
}

export interface PublishedComment {
  remoteCommentId: string
}
```

Facebook proof: create Reel session, stream the local binary to the returned upload URI, poll processing, publish, then `POST /{remotePostId}/comments` with the supplied comment.

Instagram proof: create a `REELS` container with `upload_type=resumable`, upload local bytes to `https://rupload.facebook.com/ig-api-upload/{graphVersion}/{containerId}`, poll `status_code` until `FINISHED`, publish the container, then `POST /{remotePostId}/comments` with the supplied comment.

Every request uses an abort timeout and the redacted diagnostic helper. No token is written to disk during the spike.

- [x] **Step 6: Run automated proof-helper tests**

Run:

```powershell
npm run typecheck
npm test -- --run tests/unit/meta
```

Expected: PASS.

- [ ] **Step 7: Execute the live spike with user-provided test assets**

Run: `npm run spike:meta`

Expected evidence:

- Browser OAuth returns to the loopback callback.
- `/me/accounts` returns the intended Page and linked Professional account.
- A Facebook Reel appears and its prepared comment appears once.
- An Instagram Reel appears from direct local resumable upload and its prepared comment appears once.
- Console output contains remote IDs but no token or App Secret.

- [x] **Step 8: Record and enforce the gate**

Write `meta-feasibility-results.md` with date, Graph version, account types, video properties, endpoint sequence, returned remote IDs, screenshots or manually verified URLs, and a verdict of `PASS` or `BLOCKED`. Never copy credentials into the report.

If either desktop OAuth or Instagram local upload is blocked, commit only the spike code and evidence, stop execution, and return to design. Do not begin Task 3.

- [x] **Step 9: Commit the feasibility evidence**

```powershell
git add app/.env.example app/.gitignore app/src/main/meta app/tests/unit/meta docs/superpowers/research/meta-feasibility-results.md
git commit -m "spike: verify local Meta publishing flow"
```

---

### Task 3: Add the SQLite Domain Store

**Files:**
- Create: `app/src/shared/domain.ts`
- Create: `app/src/main/db/migrations/001_initial.sql`
- Create: `app/src/main/db/database.ts`
- Create: `app/src/main/db/repositories.ts`
- Create: `app/tests/integration/db/database.test.ts`
- Create: `app/tests/integration/db/repositories.test.ts`

**Interfaces:**
- Consumes: PASS verdict from Task 2.
- Produces: `openDatabase(path)`, `Repositories`, domain IDs and publication states used by all later tasks.

- [ ] **Step 1: Define stable domain types**

```ts
// app/src/shared/domain.ts
export type ChannelKind = 'facebook_page' | 'instagram_professional'
export type PublicationStatus =
  | 'queued' | 'scheduled' | 'uploading' | 'processing'
  | 'published' | 'commenting' | 'completed'
  | 'retry_wait' | 'failed' | 'cancelled'

export interface ContentItem {
  id: string
  referenceId: string
  videoPath: string
  videoFingerprint: string
  caption: string
  productUrl: string
  comment: string
  createdAt: string
}

export interface Publication {
  id: string
  contentItemId: string
  channelId: string
  generation: number
  priority: number
  queuePosition: number
  status: PublicationStatus
  scheduledAt: string | null
  lockedAt: string | null
  checkpoint: string | null
  remotePostId: string | null
  remoteCommentId: string | null
}
```

- [ ] **Step 2: Write failing migration and uniqueness tests**

```ts
it('rejects duplicate normal publications for one content and channel', () => {
  const db = openTestDatabase()
  const ids = seedContentAndChannel(db)
  insertPublication(db, { ...ids, generation: 1 })
  expect(() => insertPublication(db, { ...ids, generation: 1 })).toThrow()
})
```

Also assert foreign keys are enabled, WAL mode is selected for a file database, and remote post/comment IDs are unique when non-null.

- [ ] **Step 3: Run tests and verify schema modules are missing**

Run: `npm test -- --run tests/integration/db`

Expected: FAIL because the database modules do not exist.

- [ ] **Step 4: Implement the initial migration**

Create tables for `meta_connections`, `channels`, `import_batches`, `content_items`, `publications`, `schedule_profiles`, `schedule_slots`, `schedule_exceptions`, `publish_attempts`, `app_settings`, and `audit_events`. Add foreign keys, check constraints for state and channel kind, indexes on `(channel_id, status, scheduled_at)`, and unique constraints described in the spec.

`openDatabase()` must run:

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
```

- [ ] **Step 5: Implement focused repositories**

Expose transaction-safe repositories rather than raw SQL outside the db folder:

```ts
export interface Repositories {
  contents: ContentRepository
  channels: ChannelRepository
  publications: PublicationRepository
  schedules: ScheduleRepository
  imports: ImportRepository
  attempts: AttemptRepository
  audit: AuditRepository
}
```

Include explicit methods for `createImportBatch`, `insertContentWithPublications`, `listMutableQueue`, `saveAssignments`, `compareAndSetPublicationState`, `saveRemotePostId`, and `saveRemoteCommentId`.

- [ ] **Step 6: Verify database behavior**

Run: `npm test -- --run tests/integration/db`

Expected: PASS with an in-memory database and a temporary file database.

- [ ] **Step 7: Commit persistence**

```powershell
git add app/src/shared/domain.ts app/src/main/db app/tests/integration/db
git commit -m "feat: add durable publication data model"
```

---

### Task 4: Implement Independent Automatic Scheduling

**Files:**
- Create: `app/src/main/scheduling/generateSlots.ts`
- Create: `app/src/main/scheduling/assignSchedule.ts`
- Create: `app/src/main/scheduling/recoverMissed.ts`
- Create: `app/tests/unit/scheduling/generateSlots.test.ts`
- Create: `app/tests/unit/scheduling/assignSchedule.test.ts`
- Create: `app/tests/integration/scheduling/recoverMissed.test.ts`

**Interfaces:**
- Consumes: `Publication`, schedule repositories, and transactions from Task 3.
- Produces: `generateSlots(profile, range)`, `assignSchedule(input)`, and `recoverMissed(channelId, now, repositories)`.

- [ ] **Step 1: Define scheduling contracts and failing tests**

Use these signatures:

```ts
export interface ScheduleProfileInput {
  timeZone: string
  activeWeekdays: number[]
  localTimes: string[]
  excludedLocalDates: string[]
  pausedRanges: Array<{ start: string; end: string }>
}

export function generateSlots(
  profile: ScheduleProfileInput,
  fromInstant: string,
  count: number
): string[]

export function assignSchedule(input: {
  publications: Publication[]
  availableSlots: string[]
}): Array<{ publicationId: string; scheduledAt: string }>
```

Tests must cover Bangkok time, weekend profiles, excluded dates, locked slots, stable ordering, and two channels recalculated independently.

- [ ] **Step 2: Run scheduling tests and verify failure**

Run: `npm test -- --run tests/unit/scheduling tests/integration/scheduling`

Expected: FAIL because scheduling functions are missing.

- [ ] **Step 3: Implement deterministic slot generation**

Use a time-zone-aware date library already locked in `package-lock.json`. Convert local schedule definitions to instants only at the boundary. Sort generated instants ascending and reject malformed or duplicate local times at configuration validation.

- [ ] **Step 4: Implement stable assignment and transactional persistence**

Sort mutable publications by priority descending, then queue position ascending. Reserve every non-null `lockedAt`. Exclude non-mutable states. Save all changed assignments through one repository transaction, scoped to a single channel ID.

- [ ] **Step 5: Implement missed-publication recovery**

```ts
export async function recoverMissed(
  channelId: string,
  now: string,
  repositories: Repositories
): Promise<{ moved: number; publicationIds: string[] }>
```

The function selects unpublished `scheduled` records before `now`, preserves their relative order at the head of the mutable queue, clears obsolete times, recalculates future slots, and writes one audit event per moved publication.

- [ ] **Step 6: Verify scheduling**

Run: `npm test -- --run tests/unit/scheduling tests/integration/scheduling`

Expected: PASS, including the assertion that no recovered item receives a time at or before `now`.

- [ ] **Step 7: Commit scheduling**

```powershell
git add app/src/main/scheduling app/tests/unit/scheduling app/tests/integration/scheduling
git commit -m "feat: add independent automatic channel schedules"
```

---

### Task 5: Build the Excel and Local-Media Import Pipeline

**Files:**
- Create: `app/src/shared/import.ts`
- Create: `app/src/main/import/parseWorkbook.ts`
- Create: `app/src/main/import/resolveMedia.ts`
- Create: `app/src/main/import/validateImport.ts`
- Create: `app/tests/unit/import/parseWorkbook.test.ts`
- Create: `app/tests/unit/import/resolveMedia.test.ts`
- Create: `app/tests/integration/import/commitImport.test.ts`

**Interfaces:**
- Consumes: repositories from Task 3 and channel schedule recalculation from Task 4.
- Produces: `previewImport(request): ImportPreview` and `commitImport(previewId, acceptedRows): ImportCommitResult`.

- [ ] **Step 1: Define import contracts**

```ts
export interface RawImportRow {
  rowNumber: number
  referenceId: string
  videoFile: string
  caption: string
  productUrl: string
  comment: string
  channels: string[]
  priority: number
}

export interface ImportIssue {
  rowNumber: number
  field: keyof RawImportRow | 'row'
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface ImportPreview {
  previewId: string
  rows: RawImportRow[]
  issues: ImportIssue[]
}
```

- [ ] **Step 2: Write failing parser and path-containment tests**

Generate test workbooks with ExcelJS during test setup. Assert standard headers, user-provided column mappings, blank `channels` defaults, stable import order, Windows separators, `..` traversal rejection, absolute-path rejection, and a symlink or resolved path escaping the selected root.

- [ ] **Step 3: Run the import tests and verify failure**

Run: `npm test -- --run tests/unit/import tests/integration/import`

Expected: FAIL because parser and media resolver are missing.

- [ ] **Step 4: Implement parsing and validation**

Normalize header names but never guess between two ambiguous columns. Validate required values with Zod, URL schemes with `URL`, channel aliases against enabled channels, file signatures rather than filename extension alone, platform length limits, duplicate reference IDs, duplicate fingerprints, and product-URL presence in the comment as a warning.

Use streaming SHA-256 for the fingerprint:

```ts
export async function fingerprintFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
```

- [ ] **Step 5: Implement atomic import commit**

Within one SQLite transaction, create the import batch, content items, and one publication per selected channel. After commit, recalculate only affected channel schedules. Rows with errors cannot be committed; rows with warnings require explicit acceptance from the renderer.

- [ ] **Step 6: Verify import behavior**

Run: `npm test -- --run tests/unit/import tests/integration/import`

Expected: PASS and no content/publication rows remain after a forced transaction failure.

- [ ] **Step 7: Commit the import pipeline**

```powershell
git add app/src/shared/import.ts app/src/main/import app/tests/unit/import app/tests/integration/import
git commit -m "feat: import affiliate content from Excel"
```

---

### Task 6: Add Typed IPC, Token Vault, and Production Meta Connections

**Files:**
- Create: `app/src/shared/ipc.ts`
- Create: `app/src/shared/errors.ts`
- Create: `app/src/main/ipc/registerIpc.ts`
- Create: `app/src/main/security/tokenVault.ts`
- Modify: `app/src/main/meta/metaAuthService.ts`
- Modify: `app/src/preload/index.ts`
- Modify: `app/src/preload/index.d.ts`
- Create: `app/tests/unit/security/tokenVault.test.ts`
- Create: `app/tests/integration/ipc/registerIpc.test.ts`

**Interfaces:**
- Consumes: import, repository, scheduling, and spike-proven Meta interfaces.
- Produces: `window.handleTt` typed renderer API, persistent encrypted Meta connections, and sanitized `AppError` responses.

- [ ] **Step 1: Write failing IPC allowlist and token-vault tests**

Assert that unknown channels are not registered, malformed import requests are rejected before privileged code runs, and encrypted token storage never contains plaintext token bytes.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `npm test -- --run tests/unit/security tests/integration/ipc`

Expected: FAIL because IPC schemas and TokenVault are missing.

- [ ] **Step 3: Define the IPC contract**

```ts
export const IpcChannels = {
  importPreview: 'import:preview',
  importCommit: 'import:commit',
  contentList: 'content:list',
  queueReorder: 'queue:reorder',
  scheduleUpdate: 'schedule:update',
  connectionStart: 'connection:start',
  connectionDisconnect: 'connection:disconnect',
  publicationRetry: 'publication:retry'
} as const
```

Define a Zod request and response schema for every channel. Map internal exceptions to `{ code, message, action?, details? }` after redaction.

- [ ] **Step 4: Implement TokenVault**

```ts
export interface TokenVault {
  encrypt(value: string): string
  decrypt(encoded: string): string
  isAvailable(): boolean
}
```

Wrap Electron `safeStorage`. Refuse to persist credentials when encryption is unavailable. Store base64 ciphertext only and zero temporary buffers where practical.

- [ ] **Step 5: Promote MetaAuthService from spike to persistent service**

Persist token expiry, granted scopes, Page tasks, channel metadata, and encrypted access tokens. Revalidate at startup and immediately before publishing. A reconnect transaction replaces credentials and refreshes assets without deleting publication history.

- [ ] **Step 6: Implement the narrow preload bridge**

Expose named functions, not raw `ipcRenderer`:

```ts
contextBridge.exposeInMainWorld('handleTt', {
  previewImport: (request: ImportPreviewRequest) =>
    ipcRenderer.invoke(IpcChannels.importPreview, request),
  reorderQueue: (request: QueueReorderRequest) =>
    ipcRenderer.invoke(IpcChannels.queueReorder, request),
  connectMeta: () => ipcRenderer.invoke(IpcChannels.connectionStart)
})
```

- [ ] **Step 7: Verify security boundaries**

Run:

```powershell
npm run typecheck
npm test -- --run tests/unit/security tests/integration/ipc
```

Expected: PASS; renderer types expose no filesystem path enumeration, shell execution, database handle, token, or generic request function.

- [ ] **Step 8: Commit secure application boundaries**

```powershell
git add app/src/shared app/src/main/ipc app/src/main/security app/src/main/meta/metaAuthService.ts app/src/preload app/tests/unit/security app/tests/integration/ipc
git commit -m "feat: add secure local API and Meta credential vault"
```

---

### Task 7: Implement the Durable Publication Orchestrator

**Files:**
- Create: `app/src/main/publication/retryPolicy.ts`
- Create: `app/src/main/publication/orchestrator.ts`
- Create: `app/src/main/publication/recovery.ts`
- Create: `app/tests/unit/publication/retryPolicy.test.ts`
- Create: `app/tests/integration/publication/orchestrator.test.ts`
- Create: `app/tests/integration/publication/recovery.test.ts`

**Interfaces:**
- Consumes: repositories, `FacebookAdapter`, `InstagramAdapter`, local-media validation, and channel tokens.
- Produces: `runPublication(publicationId)`, `recoverInFlightPublications()`, and deterministic retry decisions.

- [ ] **Step 1: Define adapter and retry contracts**

```ts
export interface SocialAdapter {
  beginUpload(input: PublishInput): Promise<{ uploadSessionId: string }>
  upload(sessionId: string, videoPath: string): Promise<void>
  waitUntilProcessed(sessionId: string): Promise<void>
  publish(sessionId: string): Promise<PublishedPost>
  createComment(remotePostId: string, message: string): Promise<PublishedComment>
  inspect(checkpoint: PublicationCheckpoint): Promise<RemotePublicationState>
}

export interface RetryDecision {
  kind: 'retry' | 'user_action' | 'permanent'
  retryAt?: string
  publicMessage: string
}
```

- [ ] **Step 2: Write failing transition and restart tests**

Use fake adapters to assert:

- Remote post ID is saved before comment creation.
- A crash after post save resumes comment only.
- A comment failure retains `remotePostId` and never calls `publish` again.
- Concurrent workers cannot claim the same publication.
- Temporary errors retry at approximately 1, 5, and 15 minutes.
- Permanent media errors never retry automatically.

- [ ] **Step 3: Run publication tests and verify failure**

Run: `npm test -- --run tests/unit/publication tests/integration/publication`

Expected: FAIL because orchestrator modules are missing.

- [ ] **Step 4: Implement compare-and-set transitions**

Every external step first claims the expected current state in SQLite. Persist checkpoint and remote ID in a transaction before advancing. Reject illegal transitions through a single transition table:

```ts
const allowed: Record<PublicationStatus, PublicationStatus[]> = {
  queued: ['scheduled', 'cancelled'],
  scheduled: ['uploading', 'cancelled'],
  uploading: ['processing', 'retry_wait', 'failed'],
  processing: ['published', 'retry_wait', 'failed'],
  published: ['commenting'],
  commenting: ['completed', 'retry_wait', 'failed'],
  completed: [],
  retry_wait: ['uploading', 'processing', 'commenting', 'failed'],
  failed: ['queued', 'commenting', 'cancelled'],
  cancelled: []
}
```

The exact retry destination is derived from the durable checkpoint.

- [ ] **Step 5: Implement recovery reconciliation**

At startup, inspect `uploading`, `processing`, `published`, `commenting`, and `retry_wait` publications. Ask the adapter about remote state when a session or remote ID exists. Resume the minimum missing action; never infer success from elapsed time alone.

- [ ] **Step 6: Verify crash safety and concurrency**

Run: `npm test -- --run tests/unit/publication tests/integration/publication`

Expected: PASS with call-count assertions proving no duplicate `publish` or `createComment` call after restart.

- [ ] **Step 7: Commit orchestration**

```powershell
git add app/src/main/publication app/tests/unit/publication app/tests/integration/publication
git commit -m "feat: add crash-safe publication orchestration"
```

---

### Task 8: Harden the Facebook and Instagram Adapters

**Files:**
- Modify: `app/src/main/meta/graphClient.ts`
- Modify: `app/src/main/meta/facebookAdapter.ts`
- Modify: `app/src/main/meta/instagramAdapter.ts`
- Create: `app/tests/integration/meta/facebookAdapter.test.ts`
- Create: `app/tests/integration/meta/instagramAdapter.test.ts`
- Create: `app/tests/fixtures/metaResponses.ts`

**Interfaces:**
- Consumes: `SocialAdapter` and checkpoint types from Task 7; proven endpoints from Task 2.
- Produces: production adapters with timeouts, status polling, error classification, and inspect support.

- [ ] **Step 1: Write adapter contract tests with deterministic HTTP mocks**

Assert exact endpoint order, authorization placement, local-byte streaming, caption encoding, processing polls, comment text preservation, rate-limit mapping, token-revocation mapping, and redacted diagnostics. Include a test where comment creation fails after publish.

- [ ] **Step 2: Run adapter tests and verify missing production behavior**

Run: `npm test -- --run tests/integration/meta`

Expected: FAIL on missing timeout, inspection, and error-classification behavior.

- [ ] **Step 3: Harden GraphClient**

Provide an injectable fetch implementation and clock. Apply an abort timeout to every request. Parse Graph API error code, subcode, type, transient flag, HTTP status, and retry headers into a sanitized `MetaApiError`. Never include access tokens or App Secret in exception messages.

- [ ] **Step 4: Complete FacebookAdapter**

Implement upload-session inspection, chunk or byte-stream retry boundaries supported by the official endpoint, processing polling with a maximum duration, final publication, permalink lookup when available, and `POST /{postId}/comments` using the Excel comment unchanged.

- [ ] **Step 5: Complete InstagramAdapter**

Implement resumable container creation, direct local-byte upload, container-status inspection, `media_publish`, permalink lookup, and `POST /{mediaId}/comments`. Treat a non-`FINISHED` terminal container status as permanent. Warn through sanitized metadata that Instagram comment links may not be clickable; do not rewrite the comment.

- [ ] **Step 6: Verify adapters**

Run:

```powershell
npm run typecheck
npm test -- --run tests/integration/meta tests/integration/publication
```

Expected: PASS and all recorded mock requests contain the prepared caption/comment exactly once.

- [ ] **Step 7: Commit adapters**

```powershell
git add app/src/main/meta app/tests/integration/meta app/tests/fixtures/metaResponses.ts
git commit -m "feat: harden Meta publishing adapters"
```

---

### Task 9: Build the App Shell, Dashboard, and Import Experience

**Files:**
- Create: `app/src/renderer/src/app/AppShell.tsx`
- Create: `app/src/renderer/src/pages/DashboardPage.tsx`
- Create: `app/src/renderer/src/pages/ContentPage.tsx`
- Create: `app/src/renderer/src/features/import/ImportWizard.tsx`
- Create: `app/src/renderer/src/features/content/ContentTable.tsx`
- Create: `app/src/renderer/src/styles/theme.ts`
- Modify: `app/src/renderer/src/App.tsx`
- Create: `app/tests/unit/renderer/ImportWizard.test.tsx`
- Create: `app/tests/unit/renderer/ContentTable.test.tsx`

**Interfaces:**
- Consumes: `window.handleTt` from Task 6 and import/domain types.
- Produces: navigable Ant Design shell, dashboard summaries, three-step import wizard, and content table.

- [ ] **Step 1: Write failing import UX tests**

```tsx
it('does not commit rows with validation errors', async () => {
  render(<ImportWizard />)
  await chooseWorkbookAndFolder()
  expect(await screen.findByText('Không tìm thấy video')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Đưa vào hàng đợi' })).toBeDisabled()
})
```

Also test warning acceptance, default channels, channel override, and that import confirmation never calls a publish operation.

- [ ] **Step 2: Run renderer tests and verify failure**

Run: `npm test -- --run tests/unit/renderer/ImportWizard.test.tsx tests/unit/renderer/ContentTable.test.tsx`

Expected: FAIL because renderer features do not exist.

- [ ] **Step 3: Implement the Ant Design shell and theme**

Create four routes or route-like view states: Tổng quan, Nội dung, Lịch đăng, Cài đặt. Use Ant Design theme tokens for spacing, typography, focus states, and platform status colors. Keep navigation and top-level actions keyboard accessible.

- [ ] **Step 4: Implement the import wizard**

Step 1 selects workbook and root folder. Step 2 displays column mapping and a virtualized preview with inline errors/warnings. Step 3 applies default channels, summarizes publications to be created, and commits accepted rows. Preserve the user's position and edits when moving backward.

- [ ] **Step 5: Implement Dashboard and ContentTable**

Dashboard cards show connection health, next publication, queue length, estimated queue completion, and actionable failures. ContentTable supports search, status/channel filters, dense mode, record edit drawer, archive, and explicit repost. Display separate Facebook and Instagram publication states.

- [ ] **Step 6: Verify renderer behavior**

Run:

```powershell
npm test -- --run tests/unit/renderer
npm run typecheck
```

Expected: PASS, including accessible names for navigation and primary actions.

- [ ] **Step 7: Commit the core UI**

```powershell
git add app/src/renderer app/tests/unit/renderer
git commit -m "feat: add dashboard and Excel import experience"
```

---

### Task 10: Build Queue, Calendar, Connection, and Schedule Settings UI

**Implemented first slice:** channel filtering, weekday and time settings in Vietnam time, independent pause, manual moves and cancellation of waiting items. Manual moves reserve their slot. Calendar drag-and-drop, sortable queues and full connection-health UI remain follow-up work. The current three-column Excel contract is defined in the design specification.

**Files:**
- Create: `app/src/renderer/src/pages/SchedulePage.tsx`
- Create: `app/src/renderer/src/pages/SettingsPage.tsx`
- Create: `app/src/renderer/src/features/schedule/QueuePanel.tsx`
- Create: `app/src/renderer/src/features/schedule/ScheduleCalendar.tsx`
- Create: `app/src/renderer/src/features/connections/ConnectionPanel.tsx`
- Create: `app/tests/unit/renderer/QueuePanel.test.tsx`
- Create: `app/tests/unit/renderer/ScheduleCalendar.test.tsx`
- Create: `app/tests/unit/renderer/ConnectionPanel.test.tsx`

**Interfaces:**
- Consumes: queue/schedule/connection IPC methods from Task 6.
- Produces: independent per-channel queue/calendar controls and complete local settings UI.

- [ ] **Step 1: Write failing queue and calendar interaction tests**

Assert that reordering one channel sends only that channel's IDs, calendar drag creates a locked time, unlocking returns an item to automatic assignment, pause is channel-scoped, and failed persistence calls `eventDropInfo.revert()`.

- [ ] **Step 2: Run focused renderer tests and verify failure**

Run: `npm test -- --run tests/unit/renderer/QueuePanel.test.tsx tests/unit/renderer/ScheduleCalendar.test.tsx tests/unit/renderer/ConnectionPanel.test.tsx`

Expected: FAIL because the schedule and connection features do not exist.

- [ ] **Step 3: Implement independent channel tabs and sortable queues**

Use dnd-kit with keyboard and pointer sensors. Render a channel selector inside each platform tab. After a reorder response, update scheduled times from the authoritative main-process result instead of calculating them in the renderer.

- [ ] **Step 4: Implement FullCalendar schedule editing**

Lazy-load FullCalendar. Render automatic items, locked items, failures, and completed items distinctly. Allow drag only for mutable scheduled items. A successful drag calls the lock-time IPC method; a failure immediately reverts the visual event and displays the sanitized message.

- [ ] **Step 5: Implement settings and Meta connection health**

Create forms for time zone, active weekdays, multiple fixed daily times, excluded dates, pause ranges, default channels, retries, launch at login, and tray behavior. ConnectionPanel lists Page tasks, Instagram account type, granted scopes, token health, reconnect, and disconnect.

- [ ] **Step 6: Verify schedule UI**

Run: `npm test -- --run tests/unit/renderer`

Expected: PASS, including keyboard reordering and the rule that locked events cannot be moved by automatic queue refresh.

- [ ] **Step 7: Commit scheduling and settings UI**

```powershell
git add app/src/renderer/src/pages app/src/renderer/src/features/schedule app/src/renderer/src/features/connections app/tests/unit/renderer
git commit -m "feat: add visual queue and schedule management"
```

---

### Task 11: Add Scheduler Runtime, Tray, Auto-start, and Notifications

**Files:**
- Create: `app/src/main/runtime/schedulerLoop.ts`
- Create: `app/src/main/runtime/tray.ts`
- Create: `app/src/main/runtime/autoStart.ts`
- Create: `app/src/main/runtime/notifications.ts`
- Modify: `app/src/main/index.ts`
- Create: `app/tests/unit/runtime/schedulerLoop.test.ts`
- Create: `app/tests/unit/runtime/notifications.test.ts`
- Create: `app/tests/integration/runtime/startupRecovery.test.ts`

**Interfaces:**
- Consumes: repositories, scheduling recovery, publication orchestrator, and app settings.
- Produces: single-instance background runtime that claims due work, survives window closure, and reports actionable events.

- [ ] **Step 1: Write failing runtime tests with a fake clock**

Assert one scheduler loop per application instance, no publication before its due instant, no overlapping tick, missed-item recovery before due-job processing, graceful shutdown, and notifications only for the five actionable categories in the spec.

- [ ] **Step 2: Run runtime tests and verify failure**

Run: `npm test -- --run tests/unit/runtime tests/integration/runtime`

Expected: FAIL because runtime modules are missing.

- [ ] **Step 3: Implement durable scheduler polling**

```ts
export interface SchedulerLoop {
  start(): void
  stop(): Promise<void>
  runOnce(now?: string): Promise<void>
}
```

Use a short interval only as a wake-up mechanism. Each tick queries SQLite for due work and atomically claims publications before invoking the orchestrator. Run startup recovery before starting the interval. Prevent re-entrant ticks with an in-process guard plus database compare-and-set.

- [ ] **Step 4: Implement tray and single-instance lifecycle**

Acquire Electron's single-instance lock. Closing the window hides it when tray mode is enabled. Tray actions are Open, Pause all schedules, Resume all schedules, and Exit. Exit awaits scheduler shutdown and database close.

- [ ] **Step 5: Implement auto-start and notifications**

Use Electron login-item settings on Windows. Notify only for exhausted publication/comment retries, reconnection requirements, missing/changed media, paused scheduler, and startup rescheduling summary. Clicking a notification opens the relevant application view.

- [ ] **Step 6: Verify runtime behavior**

Run:

```powershell
npm test -- --run tests/unit/runtime tests/integration/runtime
npm run typecheck
```

Expected: PASS and fake-clock tests contain no real waiting.

- [ ] **Step 7: Commit runtime integration**

```powershell
git add app/src/main/runtime app/src/main/index.ts app/tests/unit/runtime app/tests/integration/runtime
git commit -m "feat: run durable schedules in the Windows tray"
```

---

### Task 12: Package and Verify the Complete MVP

**Files:**
- Modify: `app/electron-builder.yml`
- Create: `app/playwright.config.ts`
- Create: `app/tests/e2e/import-and-schedule.spec.ts`
- Create: `app/tests/e2e/restart-recovery.spec.ts`
- Create: `app/tests/e2e/settings-and-connections.spec.ts`
- Create: `app/README.md`
- Create: `docs/superpowers/research/mvp-acceptance-results.md`

**Interfaces:**
- Consumes: all prior tasks and the live Meta test assets used in Task 2.
- Produces: a Windows installer, automated acceptance coverage, setup documentation, and recorded MVP verdict.

- [ ] **Step 1: Write failing Electron E2E tests**

Use Playwright's Electron support with a temporary `userData` directory. The first test imports a generated workbook and media fixture, confirms rows, verifies independent queue assignments, and checks that no immediate publish command is sent. The restart test seeds a published post without a comment, restarts Electron, and asserts the fake adapter receives one comment call and zero publish calls.

- [ ] **Step 2: Run E2E tests and verify missing harness behavior**

Run: `npm run test:e2e`

Expected: FAIL until the Playwright Electron fixture and test-mode adapter injection are wired.

- [ ] **Step 3: Add test-mode dependency injection without production bypasses**

Allow the main-process composition root to receive adapters and clock from the E2E harness. Production startup always constructs real adapters and a real clock. Reject a test-mode environment flag in packaged production builds.

- [ ] **Step 4: Configure Windows packaging**

Package x64 Windows builds, rebuild `better-sqlite3` for Electron, include SQL migrations, exclude `.env`, test fixtures, source maps containing secrets, and feasibility inputs, and set the installer to use a per-user application directory. Add package scripts:

```json
{
  "scripts": {
    "test:e2e": "playwright test",
    "package:win": "npm run test:run && npm run typecheck && npm run build && electron-builder --win"
  }
}
```

- [ ] **Step 5: Write setup and recovery documentation**

`app/README.md` must document Windows requirements, Meta App creation, required scopes, app roles for personal use, callback URI, Page/Instagram prerequisites, Excel columns, sample folder layout, system-tray behavior, missed-slot behavior, token reconnection, backup of the SQLite database, and the Instagram link-click limitation.

- [ ] **Step 6: Run the full automated verification**

Run:

```powershell
npm ci
npm run lint
npm run typecheck
npm run test:coverage
npm run test:e2e
npm run package:win
```

Expected: every command exits zero and the Windows installer artifact is created.

- [ ] **Step 7: Run live acceptance against test channels**

Install the packaged build, connect the test Meta assets, import at least two records targeting different channel combinations, configure near-future slots, and verify:

- Each channel receives only selected records.
- Facebook and Instagram schedules remain independent.
- Video publishes once.
- Prepared comment publishes once after the video.
- A comment-only failure can be retried without reposting video.
- Closing the window leaves the tray scheduler active.
- Exiting the app stops publication.
- Restart moves missed items to future slots.

- [ ] **Step 8: Record the acceptance result**

Write `mvp-acceptance-results.md` with installer version, commit, Windows version, Meta Graph version, exercised scenarios, remote test URLs or IDs, observed limitations, and `PASS` or `BLOCKED`. Exclude all credentials.

- [ ] **Step 9: Commit packaging and acceptance documentation**

```powershell
git add app/electron-builder.yml app/playwright.config.ts app/tests/e2e app/README.md docs/superpowers/research/mvp-acceptance-results.md
git commit -m "test: verify packaged affiliate manager MVP"
```

---

## Final Verification Checklist

- [ ] `git status --short` is clean.
- [ ] The Meta feasibility report is `PASS`.
- [ ] No source, fixture, log, report, or packaged resource contains a real token or App Secret.
- [ ] All automated commands in Task 12 pass from a clean `npm ci` install.
- [ ] The packaged app publishes one Facebook and one Instagram Reel from local media.
- [ ] Each published test Reel receives exactly one prepared comment.
- [ ] Restart recovery produces no duplicate video or comment.
- [ ] Missed publications are scheduled strictly after the restart instant.
- [ ] Facebook and Instagram queue changes remain isolated.
- [ ] The installed app runs in the Windows tray and can start with Windows.
- [ ] Acceptance results are recorded without secrets.
