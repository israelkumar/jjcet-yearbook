## Accessibility Audit: cinematic yearbook redesign
**Standard:** WCAG 2.1 AA | **Date:** 2026-12-11
**Method:** axe-core automated scan on 9 pages (login, home, class reel, class grid, profile, booklet, admin, accounts, new account), keyboard walk-through, contrast calculation. Not yet tested with a real screen reader.

### Summary
**Issues found:** 3 | **Critical:** 0 | **Major:** 1 | **Minor:** 2. All 3 fixed; the re-scan reports 0 violations.

### Findings (all fixed)
| # | Issue | WCAG Criterion | Severity | Fix |
|---|---|---|---|---|
| 1 | Carousel slides were list items with role=group, which breaks list semantics | 1.3.1 Info and relationships | 🟡 Major | Slides are now divs with role=group and aria-roledescription="slide" |
| 2 | Same as 1, role not allowed on li | 4.1.2 Name, role, value | 🟢 Minor | Same fix |
| 3 | Empty header cell on the accounts table | 1.3.1 | 🟢 Minor | Added a screen-reader-only "Actions" label |

### Built in from the start
- Autoplay pauses with a visible Pause button (2.2.2), on hover over the photos, and whenever keyboard focus is inside the carousel. It is off entirely for people who set "reduce motion".
- Caption is announced politely when the slideshow is paused, silent while it plays (WAI carousel pattern).
- Arrow, Home and End keys move the carousel; arrow keys move between profile pages.
- Skip-to-content link, visible gold focus ring, 44 to 48 px buttons and links.
- Without JavaScript the carousel becomes a scrollable strip.

### Color Contrast Check (on the #0b0908 stage)
| Element | Foreground | Ratio | Required | Pass? |
|---|---|---|---|---|
| Body text | #f4ece1 | 17.0:1 | 4.5:1 | ✅ |
| Secondary text | #c9bcac | 10.7:1 | 4.5:1 | ✅ |
| Muted labels | #a39584 | 6.8:1 | 4.5:1 | ✅ |
| Gold accent and links | #e3b964 | 10.8:1 | 4.5:1 | ✅ |
| Button text on gold | #1b1308 on #d6a24a | 8.0:1 | 4.5:1 | ✅ |
| Error text | #ff9aa5 | 9.9:1 | 4.5:1 | ✅ |

### Remaining recommendation
Test once with NVDA (Windows) or VoiceOver (iPhone) before launch.
