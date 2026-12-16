# Group 1 Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Group 1 daily-workflow improvements across both repos: per-channel duplicate import protection + `.xlsx` drag-and-drop + bulk queue actions & reordering in `handle-tt`, and global/per-channel `ExportTemplate` content + duration filtering in `batch-download`.

**Architecture:** `handle-tt` preserves the existing SQLite `import_queue` schema, queries non-cancelled entries by normalized `basename(videoPath)` at preview time (auto-excluding already-present channels per Approach A while enforcing confirmation on manual re-selection), swaps slots safely via temporary keys in single SQLite transactions, and bridges dropped `.xlsx` files with Electron `webUtils.getPathForFile`. `batch-download` adds optional `ExportTemplate` fields to `settings.json` and `ChannelMetadata` (`metadata.json`) so existing JSON files load cleanly and per-channel overrides fallback to the global template during Excel export.

**Tech Stack:**
- `d:\Tiep\My\handle-tt\app`: TypeScript, Electron 34 (`sandbox: true`), Node 22 `node:sqlite`, React 19, Ant Design 6, Zod 4, Vitest, Testing Library.
- `D:\Tiep\My\batch-download`: Python 3.10+, FastAPI, Pydantic v2, OpenPyXL, Pytest, React 18, Ant Design 5, Vitest.

**Spec:** [docs/superpowers/specs/2026-12-16-workflow-group1-design.md](file:///d:/Tiep/My/handle-tt/docs/superpowers/specs/2026-12-16-workflow-group1-design.md)

## Global Constraints

- Do not alter the SQLite schema with breaking migrations; `handle-tt` queries `import_queue` (`state <> 'cancelled'`) directly and preserves the `(channelId, scheduledAt)` unique partial index by writing temporary `swap:${id}` values inside transactions.
- Keep `contextIsolation: true` and `sandbox: true` in `handle-tt`; resolve dropped `File` paths strictly with `webUtils.getPathForFile` inside `app/src/preload/index.ts`.
- Never allow `cancelBulk` to cancel in-flight or terminal items (`publishing`, `comment_pending`, `commenting`, `completed`, `cancelled`).
- Never allow `requeueReviewBulk` to requeue `review` items whose `remotePostId !== null`.
- Never move or overwrite `locked === true` (`Đặt tay`) items during `reorderChannelItem` or `shuffleChannelQueue`.
- Never silently drop `ChannelMetadata.export_template` in `batch-download` when re-scraping/re-downloading a channel (`YtDlpService._persist_and_export`).
- All user-facing copy in both apps must be clear Vietnamese; run verification commands in PowerShell 5.1 (`;` and `$LASTEXITCODE`, never `&&`).

## Review Focus

1. Dropping a non-`.xlsx` file or multiple files onto `ImportPage`, or dropping a valid `.xlsx` without a sibling `videos/` directory (must reject invalid drops cleanly, and open only the video-folder picker when sibling `videos/` is missing).
2. Manually overriding a row to include a duplicate channel alongside a same-platform multi-channel selection, and bypassing the UI by calling `import:save` with `acceptWarnings: false` (must block until confirmed and reject in main-process `import:save`).
3. Calling `cancelBulk`, `requeueReviewBulk`, `reorderChannelItem`, and `shuffleChannelQueue` against queues mixing `scheduled` (locked & unlocked), `retry_wait`, `publishing`, `review` (`remotePostId = null` vs `'ig-123'`), and `completed` items.
4. Re-scraping/updating a channel in `batch-download` that already has a custom `export_template` saved in `metadata.json` (must preserve `export_template` and apply it on auto-export).
5. Combining video hashtags + `extra_tags` containing duplicates, casing differences, `#` prefixes, `<`/`>`, and >500 chars; plus saving a per-channel template via `PUT /api/channels/{channel_key}/export-template` while the `.xlsx` file is locked (must persist `metadata.json` and return HTTP 200 with `excel_locked_message`).

---

### Task 1: `handle-tt` Per-Channel Duplicate Detection & Drag-and-Drop Path IPC

**Files:**
- Modify: `d:\Tiep\My\handle-tt\app\src\shared\importTypes.ts:136-263`
- Modify: `d:\Tiep\My\handle-tt\app\src\shared\importWarnings.ts:1-58`
- Modify: `d:\Tiep\My\handle-tt\app\src\main\import\importQueue.ts` (add `findExistingByFilename` method)
- Modify: `d:\Tiep\My\handle-tt\app\src\main\import\registerImport.ts:310-425`
- Modify: `d:\Tiep\My\handle-tt\app\src\preload\index.ts:1-51`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\main\importWarnings.test.ts`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\main\multiAccountStore.test.ts`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\main\multiAccountIpc.test.ts`

**Interfaces:**
- Consumes: `ImportQueue.add`, `readImport`, `dialog.showOpenDialog`, `findSamePlatformMultiChannelRows`.
- Produces:
  - `ImportRow.existingByChannel?: Record<string, QueueState>` in `app/src/shared/importTypes.ts`
  - `ImportApi.previewFile(file: File, preferredChannelId?: string): Promise<ImportPreview | null>` in `app/src/shared/importTypes.ts` and `app/src/preload/index.ts` (note: preload extracts `webUtils.getPathForFile(file)` and invokes `import:previewPath` with `{ filePath, preferredChannelId }`)
  - `findDuplicateChannelRows(rows, selectedChannelsForRow, channelById)` in `app/src/shared/importWarnings.ts`
  - `ImportQueue.findExistingByFilename(filenames: string[]): Map<string, Record<string, QueueState>>` in `app/src/main/import/importQueue.ts`
  - IPC handlers `import:preview` (enriched with `existingByChannel`), `import:previewPath`, and `import:save` duplicate confirmation guard in `app/src/main/import/registerImport.ts`

- [ ] **Step 1: Write failing tests for `findDuplicateChannelRows`, `ImportQueue.findExistingByFilename`, `import:previewPath`, and `import:save` duplicate enforcement**

  Add tests covering:
  1. `importWarnings.test.ts`: `findDuplicateChannelRows` reports rows where a selected channel appears in `existingByChannel`, and skips rows with `error` or empty overlap.
  2. `multiAccountStore.test.ts`: `findExistingByFilename(['Clip-01.mp4', 'new.mp4'])` matches `C:/videos/clip-01.mp4` case-insensitively on active/completed/review states while ignoring `cancelled` items, prioritizing active/completed states if a file appears in both cancelled and scheduled/completed rows.
  3. `multiAccountIpc.test.ts`:
     - `import:previewPath` rejects non-`.xlsx` paths and automatically uses sibling `videos/` directory without opening `dialog.showOpenDialog` when `videos/` exists; opens directory picker when sibling `videos/` does not exist (Review Focus #1 backend path).
     - `import:preview` & `import:previewPath` populate `existingByChannel` on matching rows.
     - `import:save` rejects a row targeting a channel present in `row.existingByChannel` when `acceptWarnings: false` and succeeds when `acceptWarnings: true` (Review Focus #2).

- [ ] **Step 2: Run targeted tests to verify they fail**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run test:run -- tests/unit/main/importWarnings.test.ts tests/unit/main/multiAccountStore.test.ts tests/unit/main/multiAccountIpc.test.ts`
  Expected: FAIL (`findDuplicateChannelRows` / `findExistingByFilename` / `import:previewPath` undefined).

- [ ] **Step 3: Implement shared types, `findDuplicateChannelRows`, `ImportQueue.findExistingByFilename`, `import:previewPath`, `import:save` check, and `preload/index.ts`**

  - In `importTypes.ts`: add `existingByChannel?: Record<string, QueueState>` on `ImportRow` and `previewFile?(file: File, preferredChannelId?: string): Promise<ImportPreview | null>` on `ImportApi`.
  - In `importWarnings.ts`: export `DuplicateChannelConflict` and `findDuplicateChannelRows`.
  - In `importQueue.ts`: implement `findExistingByFilename(filenames: string[]): Map<string, Record<string, QueueState>>` using `SELECT channelId, videoPath, state FROM import_queue WHERE state <> 'cancelled'` and normalized lowercase basename (`split(/[\\/]/).at(-1)?.toLowerCase()`), resolving precedence (`completed` > `publishing`/`comment_pending`/`commenting` > `scheduled`/`retry_wait` > `review`/`comment_failed`/`comment_review`).
  - In `registerImport.ts`: extract shared `buildPreview(window, workbookPath, preferredChannelId, requireFolderWhenNoSiblingVideos)`, handle `import:preview` and `import:previewPath` (validating `.xlsx` file existence via `stat`, checking `join(dirname(filePath), 'videos')`), and enforce `findDuplicateChannelRows` + `request.acceptWarnings` in `import:save`.
  - In `preload/index.ts`: import `webUtils` from `'electron'` and implement `previewFile: (file, preferredChannelId) => ipcRenderer.invoke('import:previewPath', { filePath: webUtils.getPathForFile(file), preferredChannelId })`.

- [ ] **Step 4: Run targeted tests & typecheck to verify pass**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run -- tests/unit/main/importWarnings.test.ts tests/unit/main/multiAccountStore.test.ts tests/unit/main/multiAccountIpc.test.ts`
  Expected: PASS (exit code 0).

- [ ] **Step 5: Commit Task 1**

  ```powershell
  git add app/src/shared/importTypes.ts app/src/shared/importWarnings.ts app/src/main/import/importQueue.ts app/src/main/import/registerImport.ts app/src/preload/index.ts app/tests/unit/main/importWarnings.test.ts app/tests/unit/main/multiAccountStore.test.ts app/tests/unit/main/multiAccountIpc.test.ts
  git commit -m "feat: add per-channel duplicate detection and xlsx drop path IPC"
  ```

---

### Task 2: `handle-tt` ImportPage Drag-and-Drop Zone & Approach A Duplicate Safeguard UI

**Files:**
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\App.tsx:339-355`
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\pages\ImportPage.tsx:35-524`
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\assets\workspace.css`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\renderer\ImportPage.test.tsx`

**Interfaces:**
- Consumes: `ImportRow.existingByChannel`, `findDuplicateChannelRows`, `ImportApi.previewFile`.
- Produces: `ImportPageProps.onPreviewFile?: (file: File, preferredChannelId?: string) => Promise<ImportPreview | null>`, wired from `App.tsx` via `window.api.previewFile`.

- [ ] **Step 1: Write failing renderer tests in `ImportPage.test.tsx`**

  Add tests covering:
  1. **Approach A auto-exclusion:** When `defaults` contains `facebook:p1` + `youtube:yt1` and a preview row has `existingByChannel: { 'facebook:p1': 'completed' }`, `facebook:p1` is automatically excluded from the row's selected channels (leaving only `youtube:yt1`), displays a skipped-duplicate badge (e.g., `Đã bỏ qua: Page Hoa 1 (Đã đăng)`), shows skipped count summary, and allows saving without extra warning if not manually re-added.
  2. **Manual override + combined warning gate:** Manually adding `facebook:p1` back to that row triggers a duplicate warning in the `Kiểm tra` column and keeps `Xác nhận xếp lịch` disabled until `Chấp nhận cảnh báo...` is checked (and if combined with same-platform multi-channel warning, both checkboxes are required — Review Focus #2).
  3. **Drag-and-drop `.xlsx` validation & trigger (Review Focus #1):**
     - Dropping a non-`.xlsx` file (e.g., `.mp4` or `.txt`) or multiple files shows a Vietnamese error alert and does not call `onPreviewFile`.
     - Dropping a single `.xlsx` file calls `onPreviewFile(file, preferredChannelId)` and renders the returned preview table.

- [ ] **Step 2: Run `ImportPage.test.tsx` to verify failure**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run test:run -- tests/unit/renderer/ImportPage.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement `ImportPage` dropzone, Approach A filtering, duplicate badges/warnings, `App.tsx` prop wiring, and CSS**

  - Update `ImportPage.tsx`:
    - Add `onPreviewFile?: (file: File, preferredChannelId?: string) => Promise<ImportPreview | null>`.
    - Update `selectedForRow(rowNumber)` and effective duplicate filtering: if `overrides[rowNumber]` exists, use filtered `overrides[rowNumber]`; otherwise use `defaults.filter((id) => !row?.existingByChannel?.[id])`.
    - Compute auto-skipped duplicate list per row for display in `Kênh đăng` and count total auto-skipped duplicates in footer.
    - Integrate `findDuplicateChannelRows` into `hasBlockingWarnings`, row-level `Kiểm tra` warning display, and footer checkbox (`Chấp nhận cảnh báo video, nội dung & đăng lại kênh trùng` still matching `/Chấp nhận cảnh báo/i`).
    - Add drag-and-drop zone (`.import-dropzone`, `.import-dropzone--active`) alongside the file-picker button inside Bước 1, validating single `.xlsx` file before calling `onPreviewFile`.
  - Wire `onPreviewFile` in `App.tsx`.
  - Add `.import-dropzone` and `.import-duplicate-hint` styles in `workspace.css`.

- [ ] **Step 4: Run renderer tests & lint to verify pass**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx eslint --fix --max-warnings=0 src/renderer/src/App.tsx src/renderer/src/pages/ImportPage.tsx tests/unit/renderer/ImportPage.test.tsx; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run -- tests/unit/renderer/ImportPage.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit Task 2**

  ```powershell
  git add app/src/renderer/src/App.tsx app/src/renderer/src/pages/ImportPage.tsx app/src/renderer/src/assets/workspace.css app/tests/unit/renderer/ImportPage.test.tsx
  git commit -m "feat: add ImportPage xlsx drag-drop and auto duplicate exclusion"
  ```

---

### Task 3: `handle-tt` Backend Bulk Queue Actions & Unlocked Reordering / Shuffle

**Files:**
- Modify: `d:\Tiep\My\handle-tt\app\src\shared\importTypes.ts:213-262`
- Modify: `d:\Tiep\My\handle-tt\app\src\main\import\importQueue.ts:1240-1342`
- Modify: `d:\Tiep\My\handle-tt\app\src\main\import\registerImport.ts:174-213`
- Modify: `d:\Tiep\My\handle-tt\app\src\preload\index.ts:33-49`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\main\queueManagement.test.ts`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\main\multiAccountIpc.test.ts`

**Interfaces:**
- Consumes: `ImportQueue` transaction/audit/nextSlot helpers.
- Produces:
  - `BulkCancelResult = { cancelledIds: number[]; skippedCount: number }`
  - `BulkRequeueResult = { requeuedIds: number[]; skippedCount: number }`
  - `ImportQueue.cancelBulk(ids: number[]): BulkCancelResult`
  - `ImportQueue.requeueReviewBulk(ids: number[], now?: Date): BulkRequeueResult`
  - `ImportQueue.reorderChannelItem(id: number, direction: 'up' | 'down'): QueueItem[]`
  - `ImportQueue.shuffleChannelQueue(channelId: string, randomFn?: () => number): number`
  - IPC handlers `import:cancelBulk`, `import:requeueReviewBulk`, `import:reorderChannelItem`, `import:shuffleChannelQueue` + matching `ImportApi` methods in `importTypes.ts` and `preload/index.ts`

- [ ] **Step 1: Write failing unit tests in `queueManagement.test.ts` and `multiAccountIpc.test.ts`**

  Add tests covering Review Focus #3:
  1. `cancelBulk`: cancels `scheduled` (including locked), `retry_wait`, `review`, `comment_failed`, and `comment_review` items; skips `publishing`, `commenting`, `completed`, and `cancelled` items; records 1 audit event.
  2. `requeueReviewBulk`: requeues multiple `review` items whose `remotePostId === null` into distinct sequential future slots without colliding with locked/scheduled items; skips `review` items where `remotePostId !== null` and non-review items; records audit event(s).
  3. `reorderChannelItem`: swaps `scheduledAt` between adjacent unlocked `scheduled` items of the same channel, ignores boundary no-ops, rejects `locked` (`Đặt tay`) or non-`scheduled` items, and does not alter `locked` items sitting chronologically between them.
  4. `shuffleChannelQueue`: shuffles slots exclusively among `scheduled && !locked` items on the channel with deterministic `randomFn`, leaves `locked` (`Đặt tay`) and `retry_wait` timestamps untouched, and records an audit event.
  5. `multiAccountIpc.test.ts`: validates Zod schemas and IPC routing for all 4 new handlers.

- [ ] **Step 2: Run targeted tests to verify failure**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run test:run -- tests/unit/main/queueManagement.test.ts tests/unit/main/multiAccountIpc.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `ImportQueue` methods, Zod IPC schemas, `ImportApi` types, and `preload` bindings**

  - Implement all 4 transactional methods cleanly in `importQueue.ts` using temporary `swap:${id}` updates inside `this.transaction(() => ...)` before assigning swapped/shuffled slots so the partial unique index `(channelId, scheduledAt)` never errors.
  - Register IPC handlers with strict Zod validation (`.array(z.number().int().positive()).min(1).max(500)`, `z.enum(['up', 'down'])`, channel string limits).
  - Expose `cancelBulk`, `requeueReviewBulk`, `reorderChannelItem`, `shuffleChannelQueue` on `ImportApi` and `preload/index.ts`.

- [ ] **Step 4: Run targeted tests, typecheck & lint**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx eslint --fix --max-warnings=0 src/shared/importTypes.ts src/main/import/importQueue.ts src/main/import/registerImport.ts src/preload/index.ts tests/unit/main/queueManagement.test.ts tests/unit/main/multiAccountIpc.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run -- tests/unit/main/queueManagement.test.ts tests/unit/main/multiAccountIpc.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit Task 3**

  ```powershell
  git add app/src/shared/importTypes.ts app/src/main/import/importQueue.ts app/src/main/import/registerImport.ts app/src/preload/index.ts app/tests/unit/main/queueManagement.test.ts app/tests/unit/main/multiAccountIpc.test.ts
  git commit -m "feat: add bulk queue mutations and unlocked queue reorder/shuffle IPC"
  ```

---

### Task 4: `handle-tt` QueuePage Multi-Select Bulk Bar & Reorder / Shuffle UI

**Files:**
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\App.tsx:282-338`
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\pages\QueuePage.tsx:28-575`
- Modify: `d:\Tiep\My\handle-tt\app\src\renderer\src\assets\workspace.css`
- Test: `d:\Tiep\My\handle-tt\app\tests\unit\renderer\QueuePage.test.tsx`

**Interfaces:**
- Consumes: `ImportApi.cancelBulk`, `requeueReviewBulk`, `reorderChannelItem`, `shuffleChannelQueue`.
- Produces: Optional `QueuePageProps` callbacks (`onCancelBulk`, `onRequeueReviewBulk`, `onReorderItem`, `onShuffleChannel`) wired in `App.tsx`.

- [ ] **Step 1: Write failing renderer tests in `QueuePage.test.tsx`**

  Add tests covering:
  1. Selecting rows on `Chờ đăng` shows bulk selection bar (`Đã chọn N mục`), disables selection for `publishing` rows (Review Focus #3), and invokes `onCancelBulk(selectedIds)` on Popconfirm confirm.
  2. Selecting rows on `Cần xử lý` offers `Xếp lại lịch đã chọn` and `Hủy đã chọn`, calling `onRequeueReviewBulk` / `onCancelBulk` and clearing selection afterwards.
  3. Switching to a single channel on `Chờ đăng` shows `Trộn thứ tự` button (confirmed via Popconfirm -> calls `onShuffleChannel(channelId)`) and per-row `↑` / `↓` buttons only for unlocked `scheduled` items (disabled for boundary first/last unlocked items, absent/disabled on `locked` items, triggering `onReorderItem(id, 'up' | 'down')` without opening `QueueItemDrawer`).

- [ ] **Step 2: Run `QueuePage.test.tsx` to verify failure**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run test:run -- tests/unit/renderer/QueuePage.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement `QueuePage` bulk selection bar, single-channel `↑ / ↓` + `Trộn thứ tự`, `App.tsx` wiring, and CSS**

  - Keep `QueuePage` table width budget clean (`scroll={{ x: selectedChannel ? 680 : 790 }}`, adjusting `Thao tác` column width to `132` only when single-channel reorder buttons appear or keeping compact `icon`-only buttons with `aria-label` `'Lên'` / `'Xuống'`, preserving `QueueItemDrawer` click isolation via `event.stopPropagation()`).
  - Clear `selectedRowKeys` whenever `selectedChannelId` or `activeTab` changes, and prune stale keys no longer present in `displayedItems`.
  - Wire all 4 callbacks cleanly in `App.tsx` with `refreshState(false)` + feedback notices.

- [ ] **Step 4: Run all `handle-tt` checks (typecheck, eslint, full unit tests, production build)**

  Run inside `d:\Tiep\My\handle-tt\app`:
  `npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx eslint --fix --max-warnings=0 src/renderer/src/App.tsx src/renderer/src/pages/QueuePage.tsx tests/unit/renderer/QueuePage.test.tsx; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx prettier --write src/renderer/src/assets/workspace.css; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run test:run; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run build`
  Expected: PASS (exit code 0 across all suites and build).

- [ ] **Step 5: Commit Task 4**

  ```powershell
  git add app/src/renderer/src/App.tsx app/src/renderer/src/pages/QueuePage.tsx app/src/renderer/src/assets/workspace.css app/tests/unit/renderer/QueuePage.test.tsx
  git commit -m "feat: add bulk queue selection actions and single-channel reorder/shuffle UI"
  ```

---

### Task 5: `batch-download` Backend `ExportTemplate` (Models, Excel Filtering & Injection, Re-scrape Preservation, FastAPI Endpoint)

**Files:**
- Modify: `D:\Tiep\My\batch-download\app\models.py:17-56`
- Modify: `D:\Tiep\My\batch-download\app\excel_exporter.py:87-371`
- Modify: `D:\Tiep\My\batch-download\app\ytdlp_service.py:659-697`
- Modify: `D:\Tiep\My\batch-download\app\api.py:46-310`
- Test: `D:\Tiep\My\batch-download\tests\test_excel_exporter.py`
- Test: `D:\Tiep\My\batch-download\tests\test_ytdlp_service.py`
- Test: `D:\Tiep\My\batch-download\tests\test_api.py`

**Interfaces:**
- Consumes: `load_settings`, `save_channel_metadata`, `export_channel_excel`.
- Produces:
  - `ExportTemplate` (`default_comment`, `description_suffix`, `extra_tags`, `max_duration_seconds`) on `AppSettings` and `ChannelMetadata.export_template: ExportTemplate | None`
  - `ChannelExportTemplateUpdate(BaseModel)` + `PUT /api/channels/{channel_key}/export-template` returning `{"metadata": ChannelMetadata, "excel_path": str | None, "excel_locked_message": str | None}`
  - Updated `build_handle_tt_fields(rec, template=None)`, `is_ready_mp4(rec, max_duration_seconds=None)`, `resolve_export_template(channel_template, default_template)`, and `export_channel_excel(channel_dir, metadata, default_template=None)`

- [ ] **Step 1: Write failing pytest tests in `test_excel_exporter.py`, `test_ytdlp_service.py`, and `test_api.py`**

  Add tests covering:
  1. `test_excel_exporter.py`:
     - Appends `description_suffix` with blank-line separation (`\n\n`) without corrupting short `title`, injects `default_comment` into `comment`, merges & deduplicates `extra_tags` case-insensitively while stripping `#`/`<`/`>` and enforcing 500-char YouTube limit (Review Focus #5).
     - Moves `.mp4` videos exceeding `max_duration_seconds` to `Skipped` sheet with reason `Vượt thời lượng tối đa (<d>s > <max>s)`.
     - Channel `export_template` overrides `default_template` when present; `None` falls back to `default_template`.
  2. `test_ytdlp_service.py`: Re-scraping a channel via `_persist_and_export` preserves existing `metadata.export_template` in `metadata.json` and passes global `default_template` from `settings.json` when `export_template` is `None` (Review Focus #4).
  3. `test_api.py`: `PUT /api/channels/{channel_key}/export-template` saves template (and resets to `null` cleanly), updates `.xlsx`, and when `export_channel_excel` raises `ExcelLockedError` returns HTTP 200 with persisted `metadata` + non-empty `excel_locked_message` (Review Focus #5).

- [ ] **Step 2: Run targeted pytest to verify failure**

  Run inside `D:\Tiep\My\batch-download`:
  `.\.venv\Scripts\python.exe -m pytest tests/test_excel_exporter.py tests/test_ytdlp_service.py tests/test_api.py -v --basetemp=.pytest_cache/tmp`
  Expected: FAIL.

- [ ] **Step 3: Implement `ExportTemplate` across `models.py`, `excel_exporter.py`, `ytdlp_service.py`, and `api.py`**

  - Inspect `ytdlp_service.py` where `output_dir` / `settings.json` are accessed so `_persist_and_export` loads `load_settings(self._settings_dir)` or `load_settings(channel_dir.parent)` accurately (match `api.py`'s `base_output_dir` convention or pass settings into `export_channel_excel` consistently).
  - Ensure `AppSettings` and `ChannelMetadata` load pre-existing JSON files cleanly without requiring `export_template` keys.

- [ ] **Step 4: Run full pytest suite to verify pass**

  Run inside `D:\Tiep\My\batch-download`:
  `.\.venv\Scripts\python.exe -m pytest -v --basetemp=.pytest_cache/tmp`
  Expected: PASS (0 failures).

- [ ] **Step 5: Commit Task 5**

  ```powershell
  Set-Location D:\Tiep\My\batch-download
  git add app/models.py app/excel_exporter.py app/ytdlp_service.py app/api.py tests/test_excel_exporter.py tests/test_ytdlp_service.py tests/test_api.py
  git commit -m "feat: add global and per-channel ExportTemplate filtering and injection"
  ```

---

### Task 6: `batch-download` Frontend UI & README Documentation

**Files:**
- Modify: `D:\Tiep\My\batch-download\frontend\src\types.ts:8-48`
- Modify: `D:\Tiep\My\batch-download\frontend\src\api.ts:49-137`
- Modify: `D:\Tiep\My\batch-download\frontend\src\App.tsx:36-46, 287-305`
- Modify: `D:\Tiep\My\batch-download\frontend\src\components\NewJobTab.tsx`
- Modify: `D:\Tiep\My\batch-download\frontend\src\components\ChannelsTab.tsx`
- Modify: `D:\Tiep\My\batch-download\frontend\src\components\__tests__\App.test.tsx`
- Modify: `D:\Tiep\My\batch-download\README.md`

**Interfaces:**
- Consumes: `GET/PUT /api/settings`, `PUT /api/channels/{channel_key}/export-template`.
- Produces: Global `ExportTemplate` form section in `NewJobTab` and per-channel `Mẫu xuất Excel` modal in `ChannelsTab`.

- [ ] **Step 1: Read `App.test.tsx` and write failing Vitest tests for global & per-channel `ExportTemplate` UI**

  Add tests verifying:
  1. `NewJobTab` displays **Mẫu xuất Excel mặc định** inputs (`Comment mặc định`, `Hậu tố mô tả`, `Tag bổ sung`, `Thời lượng tối đa (giây)`) and persists `export_template` on `Lưu mặc định`.
  2. `ChannelsTab` shows template indicator badge (`Đang dùng mẫu mặc định chung` vs `Mẫu riêng của kênh`), opens **Mẫu xuất Excel** modal, saves channel override via `PUT /api/channels/{channel_key}/export-template`, resets to global via **Dùng lại mẫu mặc định chung**, and shows locked-file banner when `excel_locked_message` is returned.

- [ ] **Step 2: Run frontend Vitest to verify failure**

  Run inside `D:\Tiep\My\batch-download\frontend`:
  `npm test -- --run`
  Expected: FAIL.

- [ ] **Step 3: Implement frontend types, API client, `NewJobTab` global template controls, `ChannelsTab` channel modal, and update `README.md`**

  - Include `DEFAULT_EXPORT_TEMPLATE` in `App.tsx` / `NewJobTab.tsx` and keep fallback safe if any older mocked `AppSettings` omits `export_template`.
  - Document the 5-column `Videos` sheet, `Skipped` sheet, and `ExportTemplate` settings in `D:\Tiep\My\batch-download\README.md`.

- [ ] **Step 4: Run full `batch-download` verification (pytest, Vitest, frontend build)**

  Run inside `D:\Tiep\My\batch-download`:
  `.\.venv\Scripts\python.exe -m pytest -v --basetemp=.pytest_cache/tmp; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; Push-Location frontend; npm test -- --run; if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }; npm run build; Pop-Location; exit $LASTEXITCODE`
  Expected: PASS (all backend & frontend tests pass, `frontend\dist\index.html` built cleanly).

- [ ] **Step 5: Commit Task 6**

  ```powershell
  Set-Location D:\Tiep\My\batch-download
  git add frontend/src/types.ts frontend/src/api.ts frontend/src/App.tsx frontend/src/components/NewJobTab.tsx frontend/src/components/ChannelsTab.tsx frontend/src/components/__tests__/App.test.tsx README.md
  git commit -m "feat: add global and per-channel ExportTemplate UI and update README"
  ```
