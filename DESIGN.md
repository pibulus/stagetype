# StageType Design System (`DESIGN.md`)

> Hardware-grade Soft Neo-Toybrut rules for StageType (`presenter.html`, `demo.html`, `join.html`, `audience.html`, `mic.html`).
> Read this file before touching any layout, border, shadow, or theme token.

---

## 1. The 6 UI Laws

1. **Elevation = Pressability:** Offset bottom lips/shadows mean *"push me."* Immovable layout panels, headers, and passive status badges MUST NEVER cast hard offset shadows (`box-shadow: none`). Screens and text inputs sit *below* the faceplate (`inset` depth). Only clickable controls rise *above* the faceplate (`0 2px 0` lip + `:active` press travel).
2. **Strict Silhouette Vocabulary (Zero Pill Fatigue):** Shape communicates affordance before reading a word:
   - `999px` capsule → **Strictly passive status/telemetry badges** (`Ready · Laptop mic`, `Lobby open`, `14 reading`). Never clickable buttons.
   - `8px`–`9px` crisp keycap → **All interactive buttons, dropdowns, and segmented switches.**
   - `10px`–`12px` recessed bezel → **Stage monitors, QR pass plates, and text inputs.**
   - `13px`–`16px` hardware seam → **Outer console chassis and structural zones.**
3. **Viewport-Native App Grain (No Floating Postcards):** Application consoles inhabit the browser window (`100dvh`, zero desktop page scroll), using elastic flex/grid workspaces (`flex: 1; min-height: 0`) and `@container` queries—never disconnected boxes drifting in empty wallpaper.
4. **Whole-State Composition:** Never hide elements on state change if hiding them leaves a dead hollow container behind. Session setup (`Language`, `Engine`) lives inline inside the Top Transport Bar and gives way cleanly to live transport (`Pause`, `End`). Transient alerts (reload recovery, mic handoff, relay reconnect) belong in auto-dismissing floating toasts, never wedged into structural layout rows.
5. **Real State Over Symbolic Placeholders:** Never draw geometric CSS approximations of missing UI (such as fake corner checkboxes pretending to be a QR code). Mint a stateless pre-live pass (`/api/lobby/mint`) at `t=0` so the real scannable QR and 4-letter room code stand ready immediately.
6. **Single Home Per Concept:** Group controls strictly by blast radius—session/audio transport in the Top Bar, stage caption styling directly under the Stage Monitor, and audience room sharing in the Audience Pass Rail/Modal. Never duplicate status readouts that toolbar active states already show.

---

## 2. The 4 Locked Physical Primitives

Compose UI strictly from these four physical tiers (crisp warm hardware, never thick black comic boxes and never washed-out beige mush):

- **`.ui-zone` (Chassis & Structural Panels):** Layered warm faceplate/panel fill, `1px solid var(--seam)` (`~17%` warm ink), subtle `1px` top inner specular highlight (`inset 0 1px 0 var(--specular)`), `border-radius: 13px–16px`, zero drop shadow on inner panels.
- **`.ui-well` (Recessed Monitor & Inputs):** Recessed bezel (`1.5px` border + `inset 0 2px 4px` / `inset 0 3px 10px`), `border-radius: 10px–11px`. Zero neon double-outline offsets.
- **`.ui-keycap` (Every Interactive Button, Select & Menu Summary):** `1.5px solid var(--key-border)`, `border-radius: 8px`, `box-shadow: 0 2px 0 var(--key-shadow)`, `transition: transform 80ms, box-shadow 80ms`. Lifts `-1px` (`0 3px 0`) on `:hover`; presses flush (`translateY(2px)`, `0 0 0`) on `:active`. Differentiate primary (`Start captions`), active (`Pause`), and secondary (`End`, `Copy link`, `Project QR`, `Pair phone as lapel mic`) via fill color—never by stripping tactile depth off real buttons.
- **`.ui-pill` (Passive Telemetry Only):** `border-radius: 999px`, `1px solid var(--seam)`, `box-shadow: none`, `pointer-events: none`.

---

## 3. Strict 2-Layer Theme Architecture

- **Console Faceplate (`data-vibe` / `--vibe-*` & chassis tokens):** Skins the **presenter's hardware chassis** with two crisp themes—`Night Ink` (low-glare dark backstage lectern) and `Peach Sunset` (sunlit cream-to-peach)—honoring system `prefers-color-scheme` on first visit (defaulting to `Night Ink` when dark/unspecified) with a 1-click corner toggle.
- **Stage Projection Style (`#ticker[data-style]`):** Controls **only** the caption screen inside `.monitor-well` (and exported `/ticker/:id` / PiP windows). Pairs screen ground, text contrast, and active highlight (`Ink`, `Paper`, `Brut`, `Serif`), with custom accent overrides tucked inside `More`.

---

## 4. 4 Mandatory Viewport Geometries

Every UI change on `presenter.html` must pass visual inspection across all four real-world presenter geometries (Idle + Live):

1. **Wide Desktop (`>= 948px`, e.g. `1440×900`):** Unboxed, sunlit full-bleed two-state flow (`Lobby` → `Live` → `Wrap`) with zero outer shell cages. Cold open centers the typographic `StageType.` hero + chunky butter-yellow `Start captions` pill beside one floating rim-badged QRBuddy-style Room Ticket and a compact floating preview strip, with only `Language` + `Vibe` tucked top-right. Going live smoothly expands `#ticker` into a luminous floating center caption stage, docks the Room Ticket top-right as a collapsible popover (`▦ CODE · N reading`), and reveals one calm centered floating live dock (`#typed` with inline `wrong -> right` fix, Look pills, `Float over slides`, `Stage Output`). Secondary controls live in the `Options` modal (squishy circular fluro-pink `×` across all modals); bottom bar uses the whisper-quiet `made by pablo.` family footer + QRBuddy capsule + bright pink `Event Pass` pill.
2. **Split-Screen Presenter (`641px–947px`, e.g. `780×860` beside Keynote/OBS):** Lobby tightens gracefully; on going live the floating Room Ticket auto-collapses into the top-right `▦ CODE · N reading` pill so the live caption stage claims 100% width with a single unclipped dock row.
3. **Short Projector / Lectern Laptop (`max-height: 700px`, e.g. `1280×640`):** Vertical gaps, QR size, and caption strip height tighten via `clamp()`/`vh` so zero controls clip or scroll vertically.
4. **Mobile Portrait (`<= 640px`, e.g. `390×844`):** Centered single-column sunlit flow; floating Room Ticket collapses to the top `▦ CODE` pill while live.
