# ViKara Wedding — Startup Workflow Fix Report

## 1. Confirmed Root Cause

The startup page state was already correct. In `src/App.tsx`, the view state starts as `"karaoke"` on every launch:

```ts
const [view, setView] = useState<ViewKey>("karaoke");
```

The view is not saved to localStorage or SQLite. No startup effect restores Settings. The QR server does not start at launch, and the QR callback (`handleQrServerChange`) only updates the LAN IP and port. It does not change the view.

The automatic Settings navigation came from one effect in `src/desktop/DesktopModeShell.tsx`:

```ts
useEffect(() => {
  if (databaseStatus !== "recovery-required") return;
  setSettingsSection("system");
  onNavigateView("settings");
}, [databaseStatus, onNavigateView]);
```

When SQLite startup found a saved recovery marker (for example, after a previous SQLite write failure), `databaseStatus` became `"recovery-required"`. That effect then forced the operator into Settings → System. This is why Settings opened by itself "sometimes" on launch.

## 2. Files Changed

| File | Change |
| --- | --- |
| `src/desktop/DesktopModeShell.tsx` | Removed the effect that automatically set the settings section to `"system"` and called `onNavigateView("settings")` when `databaseStatus === "recovery-required"`. |

No other source files changed. The recovery panel in Settings is still present. The existing startup message in `src/App.tsx` still tells the operator to choose the browser or SQLite copy in Settings. The operator now opens Settings by hand to do that.

## 3. Startup Behavior Before and After

| Scenario | Before | After |
| --- | --- | --- |
| Fresh launch | Karaoke Stage in most cases. Settings opened automatically when the SQLite recovery marker existed. | Always opens Karaoke Stage. |
| Restart after closing while in Settings | View is not persisted, so Karaoke Stage opens. | Karaoke Stage opens. |
| Restart while QR server state exists or was used before | View is not persisted. Server does not auto-start. | Karaoke Stage opens. No QR server starts. |
| Manual open of Settings | Works from the top navigation button or sidebar. | Unchanged. Works. |
| Leave Settings | "Back to stage", Esc, or sidebar returns to Karaoke. | Unchanged. Returns to Karaoke Stage. |
| Start or stop QR in Settings | QR callback only updates IP and port. | Unchanged. Active page does not change. |
| External / TV Mode | Separate render branch and `TvDisplayWindow` startup. | Unchanged. |

Settings only opens through an operator action:

- Desktop top bar button "Cài đặt".
- External / TV sidebar "Cài đặt".
- Screen status buttons in the desktop top bar and sidebar (operator clicks).

## 4. Regression Checks

Automated checks run on 2026-12-16:

| Check | Result |
| --- | --- |
| `npm run typecheck` (`tsc --noEmit`) | Pass |
| `npm test` (`vitest run`) | Pass — 5 files, 41 tests |
| `npm run build` (`tsc && vite build`) | Pass — build succeeded with only existing chunk-size and dynamic-import warnings |

The existing tests do not include a UI test for `DesktopModeShell` startup navigation. The startup behavior list in section 3 is based on source inspection, not on a test run.

## 5. Remaining Limitations

- Real Tauri / Windows application launch was not run in this check. The fresh launch, restart while in Settings, restart with QR state, and recovery-marker launch still need a manual check in the Windows app.
- External / TV hardware display was not checked.
- The SQLite recovery case now stays on Karaoke Stage and shows the existing toast message. The recovery actions are available only after opening Settings by hand. If a stronger reminder is wanted later, it must not navigate automatically.
