# Accessibility and typography

StageType exists so the people at the back, the people who can't hear the speaker, and the people who process text better than speech all get the talk. Every ratio below is computed directly from the active sRGB tokens in `audience.html`, `presenter.html`, `ticker.html`, `join.html`, `mic.html`, and `demo.html`.

| Surface & theme | Primary caption text | Earlier lines | Secondary UI / muted |
| :--- | :--- | :--- | :--- |
| Reader · Cream (`#1e1714` on `#fbf1e4`) | 15.8:1 (AAA) | 9.3:1 (AAA, 82% opacity) | 6.2:1 (AA, 70% ink) |
| Reader · Espresso (`#fbf1e4` on `#1e1714`) | 15.8:1 (AAA) | 9.3:1 (AAA, 82% opacity) | 6.2:1 (AA, 70% ink) |
| Reader · High contrast (`#1e1714` on `#fff0a8`) | 15.4:1 (AAA) | 9.2:1 (AAA, 82% opacity) | 6.1:1 (AA, 70% ink) |
| Reader · Night (`#fff0a8` on `#1e1714`) | 15.4:1 (AAA) | 9.2:1 (AAA, 82% opacity) | 6.1:1 (AA, 70% ink) |
| Stage & Standalone ticker · Ink (`#fffdf5` on `#1e1714`) | 17.5:1 (AAA) | 7.4–7.7:1 (AAA, 64–66% opacity) | — |
| Stage & Standalone ticker · Paper (`#1e1714` on `#fffdf7`) | 17.5:1 (AAA) | 8.8–9.4:1 (AAA, 80–82% opacity) | — |
| Stage & Standalone ticker · Yellow Brut (`#1e1714` on `#f6c445`) | 10.9:1 (AAA) | 7.0–7.2:1 (AAA, 80–82% opacity) | — |
| Stage & Standalone ticker · Hemingway (`#2c221e` on `#f7ecdc`) | 13.7:1 (AAA) | 7.1–7.5:1 (AAA, 80–82% opacity) | Interim `#724c27` ≥ 5.5:1 (AA) |
| Lapel Mic (`#fbf1e4` on `#1e1714`) | 15.8:1 (AAA) | — | 8.3:1 (`rgba(251,241,228,.72)`) |

Beyond colour:
- **Screen-reader live announcements:** Alternating dual polite announcers on the reader, standalone ticker, and demo announce finalized sentences only — including consecutive repeated lines — without spamming interim keystrokes or flooding late-joiner backlogs. The lapel mic echo intentionally omits `aria-live` so VoiceOver never feeds back into the microphone.
- **Keyboard & focus management:** High-contrast focus rings (`#b81d79` ≥ 5:1 on Peach Sunset, `#ffc74d` 11.4:1 on Night Ink, `var(--ink)` on Reader/Join); `role="dialog" aria-modal="true"` with `inert` background locking, focus trapping, and focus restoration across all modals and lightboxes; separate non-nested sibling Keep buttons beside caption links; keyboard kept-quote reordering (`↑`/`↓`) with focus preservation; and global shortcuts that never hijack focused buttons or modals.
- **Reading comfort, High Contrast & RTL:** 14–56 px text scale, loose dyslexic spacing mode (with Arabic/Persian/Urdu cursive letter-joining preserved), `lang` broadcast + `dir="rtl"`/`auto` with BiDi isolation (`unicode-bidi: isolate`) and logical inline-start borders, `@media (prefers-contrast: more)` and `@media (forced-colors: active)` across all surfaces, Screen Wake Lock while live, `prefers-reduced-motion` honoured in CSS and JS, and clean `.md` / print-PDF exports.

## Typography, curated

Five faces, all SIL Open Font License, vendored in `vendor/fonts/` so they load on venue wifi with no internet. Both readers (in the `Aa` panel) and presenters (in the stage face picker) can choose their typeface, and every stage style preset carries its own default face, weight, and frame accent.

| Face | Why it's here |
| :--- | :--- |
| System (Helvetica / SF) | Zero bytes, crisp Swiss sans |
| Inter | Clean humanist grotesk, tall x-height, variable weight |
| Atkinson Hyperlegible | Designed by the Braille Institute for low-vision readers; unmistakable letterforms (default on Ink stage) |
| Fraunces | Warm soft serif (`SOFT: 100`), default on Hemingway stage |
| JetBrains Mono | For the dev talk, where captions read like the code on screen |

Readers choose weight (Regular, Medium, Bold) and **flow**: *Live words* streams the in-progress fragment; *Settled* shows finished sentences only. Note: Atkinson Hyperlegible ships weights `400` and `700`; Inter, Fraunces, and JetBrains Mono are variable fonts. Webfonts cover Latin and Latin Extended; other scripts fall through to the system stack.
