# Windows publishing acceptance results

**Date:** 2026-12-11 (Vietnam time)  
**Environment:** Windows 10 x64 (10.0.19045), Electron 39.8.10, Graph v26.0.  
**Verdict:** Packaged publishing flow passed on both platforms. The installed build passed tray, Windows startup registration and native notification checks. A full Windows sign-out/sign-in remains untested.

The unsigned per-user NSIS installer is `app/dist/app-1.0.0-setup.exe`. SHA-256 is `7309A92BE3E16F8FA4D080E751C5D67937FE6CD225F37C6AFA2A19407B9DD9D5`. The packaged executable generated alongside it ran in an isolated test profile. The archive listing contained no `.env`, test workbook, video, queue database or diagnostic script.

1. Imported a workbook with one row and a local 10-second vertical MP4. The file picker was automated with the test inputs.
2. Confirmed two queue items, one per channel. Both remained scheduled before 11:34 Vietnam time.
3. Set both to 11:34 and enabled the scheduler. Each item published a Reel, persisted its remote ID and posted one comment.
4. Read the resulting posts and comments from Meta and checked the unique test caption and comment text. Reopened the profile and confirmed that another scheduler tick left both completed rows and IDs unchanged.

| Platform | Reel | Comment ID |
|---|---|---|
| Facebook | [Reel](https://www.facebook.com/reel/2234084817142218/) | `122133201843026257_4213549285610468` |
| Instagram | [Reel](https://www.instagram.com/reel/Dgy4ZCOO3wY/) | `18115500242244631` |

The run made one scheduled publication per channel and performed no publish retries. The earlier user queue was left intact. This run did not cover a fresh OAuth connection. Unit tests (37), lint and build passed.

## Installed Windows desktop checks

The per-user NSIS installer completed with exit code 0. The installed app hid its window on close with tray mode enabled and restored it through the existing-instance activation path. Windows reported the registered login item as enabled, and launching the installed app with that registration's argument started it in the tray. A real sign-out/sign-in was not performed.

The native notification emitted Electron's `show` event for a scheduler pause, with no failure event. The existing queue rows matched before and after the checks. The original tray, notification and startup preferences were restored after testing, with automatic publication left paused. No additional Reel or comment was submitted.
