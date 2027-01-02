# Nucleus — Agent Handoff

> Concise operator notes for anyone (human or AI) picking up mid-project.
> For the Firebase/Firestore contract, read **[BRIDGE.md](BRIDGE.md)** first — it's authoritative.

## What this repo is

**Nucleus** (formerly Schedule Buddy) is a household shift-schedule + childcare-coverage app for **Gage** (admin) and **Kaylene** (partner). The Firebase project id, hosting URL, GitHub repo, iOS bundle id, and app group keep the `schedule-buddy` name on purpose — renaming those would create a new app. Three surfaces share one Firestore backend:

| Surface | Path | Deploy |
|---|---|---|
| Web PWA | `public/index.html` (single-file ~4k+ lines) | `firebase deploy --only hosting` |
| iOS app (TestFlight) | Capacitor wrapper in `ios/` — loads live URL via `capacitor.config.json` `server.url` | Web deploy hits iOS instantly. Only archive again for native/plugin/entitlement changes. |
| Mac desktop app (**Nucleus Manager**) | Electron/Vite in `desktop/` — installed to `/Applications` | Rebuild + `ditto` to ship (see [`desktop/README`] or ask user) |

Cloud Functions live in `functions/` (askClaude, **parseSchedule**, cleanSchedule, nowPlaying, piCommand, wallState, plus push triggers).

## Protection rules (permanent)

Three folders have owners. **Read `docs/nucleus-protection.md` before touching any of them.**

- `desktop/` is Nucleus Manager. `shared-ui/` is the protected shared library both apps compile. `wagonwheel/` is Nucleus Wagonwheel.
- **Work on Wagonwheel never changes `desktop/` or `shared-ui/`**: not components, CSS, theme, config, dependencies, build config or tests. Need something a shared component lacks? Write a wrapper or component inside `wagonwheel/`.
- A change to `shared-ui/` goes in its own pull request. CI then builds Nucleus from `main` and from the change and fails if the compiled CSS differs, lints and type-checks `shared-ui/`, and launches Nucleus to check its UI starts.
- CI rejects a pull request that changes `desktop/` or `shared-ui/` when the change is attributable to Wagonwheel (`scripts/guard-wagonwheel-isolation.mjs`).

## Brand (Nucleus)

Source of truth: the Nucleus brand board (Claude Design export). What is applied in code:

| Token | Value | Role |
|---|---|---|
| Teal | `#0F6E64` | The brand. Mark, primary buttons, links. White text passes at 6.1:1. |
| Teal Deep | `#0A4F48` | Pressed / hover. |
| Teal Light | `#56B7A9` | Mark + accent text on the **dark** ground only (7.0:1 on Ink). Never on Paper. |
| Teal Tint | `#D8E7E4` | Fill behind a scheduled shift. |
| Clay / Clay Light / Clay Tint | `#8A4B38` / `#D78F77` / `#EFDFDB` | Open shift, conflict, unfilled. Not yet wired into the calendar. |
| Paper / Surface / Line | `#F7F6F3` / `#FFFFFF` / `#E2E0DA` | Light ground, cards, rules. |
| Ink / Ink Muted | `#14201E` / `#5A6663` | Text, dark ground. |

- **Wordmark:** `nucleus` — always lowercase, Sora 600, `letter-spacing: -0.02em`. Desktop: `nucleus` 600 + ` manager` 400 muted. Never re-set in another face, never stretched.
- **Mark:** the block-knot path (`M40 25 … Z` in a 100×100 box, stroke 9, round caps/joins). Stroke thickens as it shrinks: 9 @ 48px+, 10 @ 32, 11 @ 24, 13 @ 16. Lives inline in `public/index.html` (splash, auth, header), `desktop/src/components/BrandMark.tsx`, and the SVG/PNG icons.
- **Icons:** `public/icons/icon.svg` (web tile, radius 22%), `icon-desktop.svg` (macOS tile inset 100px, radius 22.5%). PNGs (`icon-192/512`, `icon-desktop-1024`, iOS `AppIcon-512@2x.png`, iOS `Splash.imageset`, `desktop/build/icon.png`) were rasterized from the same geometry with headless Chromium — mark at 55% of the tile, one flat Teal, no gradient/shadow. The iOS app also carries `ios/App/App/AppIcon.icon`, a copy of the Mac's Icon Composer document (below): iOS 26+ uses it for the Liquid Glass, dark and tinted icons, and the PNG stays as the fallback. Edit the Mac one, then copy it over.
- **Mac app icon (Liquid Glass):** the source is the Icon Composer document `desktop/build/NM Glass icon.icon` (layer `Assets/icon.svg` is the mark alone; background Teal; dark look uses Teal Light). `desktop/scripts/afterPackIcon.cjs` (electron-builder `afterPack`) compiles it with Xcode's `actool` into the app's `Assets.car` and sets `CFBundleIconName`, which is what macOS 26+ needs to avoid the grey "icon plate"; it needs Xcode. The Dock icon while the app runs comes from `desktop/build/icon.png` / `icon-dark.png` (`electron/main.ts`): after editing the `.icon`, re-render them — light from the installed app's `NSWorkspace` icon, dark with `Icon Composer.app/Contents/Executables/ictool … --rendition Dark --width 824 --height 824`, padded onto a transparent 1024 canvas with a 100 px inset.
- **Glass look (Mac/Windows desktop app):** `desktop/src/index.css` "Glass" section. A coloured ambient backdrop (`--glass-ambient`, on the app root) sits behind three inset, rounded `.glass-panel`s (sidebar, calendar, right rail); cards on them are `.glass-card` or use `var(--glass-fill-soft)`; day cells and shift chips use `--glass-cell` / `--glass-chip`. Modals are matched by their `nucleus-modal-` animation name (every modal spreads `mm.panel`), anchored popovers by `.glass-pop` on their card, tooltips and shadcn popovers by `.glass-tip`. Gotcha: `backdrop-filter` blurs nothing if an ancestor is a "backdrop root", and an element with a *finished animation that still fills forwards* is one, so the entrance animations in `lib/modalMotion.tsx` fill `backwards` only. `prefers-reduced-transparency` swaps every fill for a solid and drops the blur. Fills stay dense enough that text contrast never depends on the blur.
- **Frosted Mac window:** `electron/main.ts` opens the window with `vibrancy: "under-window"` and a clear background on macOS; `src/main.tsx` adds `html.vibrant` (Mac in Electron only), which makes the page background transparent and thins `--glass-ambient` to a wash in `index.css`, so the desktop's blur shows through the gutters and panels. The renderer sends its Light/Dark/System choice with `appearance:set` and main sets `nativeTheme.themeSource` from it, so the material matches the app rather than the OS. `CSS backdrop-filter` can't see the native material, only page pixels. Windows has no equivalent yet (`backgroundMaterial: "mica"` would be the route).
- **Admin Console layout (Mac):** `FamilyConsole.tsx` + `ConsoleNav.tsx`. The left column (`ConsoleNav`, after a 21st.dev sidebar-nav pattern; no switcher/search/collapse) is grouped Household (General, People + member-count pill) / Display (Wall display, which opens to Display · Photos · Occasions, lifted from the old sub-tab bar so `wallSub` lives in FamilyConsole) / Connections (Integrations), then Sign out and Leave household (moved out of General's footer, which now only shows the version), then the Appearance switch, caption and Piper Locke button. General = Household (plain, name locks once saved) + a `ui/accordion.tsx` (ddoemonn's 21st.dev Accordion, re-skinned to the shadcn tokens, hairlines, `glass-card`) with **Commute** and **Sharing** (invite code, caregiver invite, web/ICS link). Integrations = AI provider key (its "Where do I get an API key?" link sits in the section header) + an accordion with **Email inboxes** and **ICS Data** (`IcsFeedsSection.tsx`: the .ics/webcal feeds in `households/{hid}/icsFeeds`, admin-only; `syncHealthCalendar` imports every feed, and copies the old `HEALTH_CAL_URL` secret in as the `health` feed once). Appearance is `ui/theme.tsx` (designali-in's 21st.dev `Theme`, tabs variant only, controlled by `themePref`), stretched to the Piper Locke button's width by the `width:0; min-width:100%` trick (the button alone sizes that stack; the `md` size is tuned to fit three icon+label tabs in ~170px, tabs are `flex-auto`). Accordion panels clip while animating and let overflow out once open, so the address suggestions aren't cut off.
- **Neighbouring-month days** in the Mac month grid are plain grey: the ordinary cell faded to 40% opacity (`MonthGrid.tsx`, `cellOpacity`). Frosted, Liquid Glass and one-piece glass versions of these were built and tried; the user preferred the plain grey, so don't bring them back unasked.
- **No flat panels:** surfaces on the glass panels use the glass tokens, not `t.bgElev`/`t.bg` solids. The calendar's legend strip is `--glass-cell`, the commute card is `.glass-card`, the rail's tab-bar track is `--glass-cell`, and the strip behind the tab bar is `.glass-foot` (a fading backdrop blur, so cards scrolling under it frost out; it goes solid under reduced transparency). `.glass-panel` and `.glass-card` also carry a faint edge glow: a quieter rim along the bottom/right (`--glass-rim-low`) and a soft inner glow (`--glass-inner-glow`) layered into their `box-shadow`. The user was asked and chose to keep it, so leave it.
- **Sidebar cards (Mac):** Found in email, Packages and the schedule to-dos open one at a time (`Sidebar.tsx` holds `openCard`; each card takes `open` / `onOpenChange`). Until one is clicked, the to-dos are open if there are any, else Packages if anything is on its way. The sidebar's scroll column keeps its scrollbar room (`scrollbar-gutter: stable`, pushed into the panel edge), so opening a card never narrows the column.
- **Right rail (Mac):** `Inspector.tsx`. The Month tab's "This week vs 8-week average" half folds under its heading (`MonthWeekDeltas`, a `grid-template-rows` 1fr/0fr ease like ConsoleNav; state lives in `Inspector` and is remembered in `localStorage` `sbm.rail.weekOpen`). The rail is `overflow-y: auto`, so it only scrolls when it must; the commute `RouteMap` is the one part that gives way first (map 200 → 72px, card floor 166px, so the Month tab fits without scrolling until the week half is opened; and it re-fits the routes on resize). The route map shows on the Month tab only, not Childcare or Life. When both Gage and Kaylene have a commute, the two cards are one stack (`CommuteStack` in `RouteMap.tsx`): whoever leaves first on top, the other's edge showing under it; a click or Enter on the top card's header brings up the next card (the map itself still drags to pan). A new day starts the stack over. The **day card slides**: `DayCard` for the selected day, then one for the day after it (headed "Tomorrow", or "Today" when the selection is yesterday), in a `.day-pager` scroll-snap row (`index.css`), so a two-finger trackpad swipe drags it; the corner button ("Tomorrow ›" / "‹ Today") does the same for mouse and keyboard (focus follows to the arriving card; the other card is `inert`). The strip's height is set from the card in view (ResizeObserver), and the route maps, schedule block and appointments under it stay on the selected day while the cards slide (the user chose that over having them follow the card). Picking another date resets to the first card (state is keyed by `selected`).
- **Holiday labels (Mac month grid):** centred on the bottom row of the cell, in flow under the chips and footer (`MonthGrid.tsx`, `holidayRow`). It takes one chip row, and the corner marks (care check, on-call, stretch, game logo) ride up by `markBottom` to clear it; on a no-childcare day it also clears the dashed pill (`noCareLift`).
- **Phone themes** (`public/index.html`): one design on two grounds. The base `:root` is the dark default, **Nucleus Ink**, with the same values as the Mac's `themeTokens(true)` (page `#0E1715`, cards on Ink `#15201E`, track `#1D2A27`, hairline `#2A3733`, text `#F1F0EC` / `#A9B3B0` / `#8A9693`); `@media (prefers-color-scheme: light)` overrides the tokens with **Nucleus Paper**. Structure (flat tab bar, segmented control, round floating buttons, hairline cards) is shared, so a rule belongs in a light-only block only if it is a colour that cannot be a token.
- **Phone colour tokens:** a person owns a hue, and it lightens on the dark ground: `--person-g` / `--color-g` Teal → Teal Light, `--person-k` Clay → Clay Light, `--person-d` Ink-Muted → Grey, "both" Ink → the text colour. `--brand`, `--ok`, `--covered` follow Teal; `--clay`, `--ot` follow Clay (no red token; `--stretch-red` is the one deliberate exception, shared with the Mac). **Anything carrying white text uses a fill token** that stays deep on both grounds: `--brand-fill`, `--clay-fill`, `--person-*-fill`. Never put white text on `--brand`, `--clay` or a `--person-*` colour: in dark they are light. Tints are `color-mix(in srgb, var(--token) N%, transparent)`, not literal `rgba()` of the deep hues.
- **Phone layout (Liquid Glass):** `public/index.html`, the "LIQUID GLASS (phone)" CSS block and the `lg*` functions. Source: the Claude Design export "Nucleus iOS — Liquid Glass". Chrome floats and is `.glass` (frosted top bar `#lgTop` with the account button, the tab pill Today / Month / Requests, the round "+" `#parseFab`, menus, the month card); content sits on paper (`.lg-card`, hairlines). Glass never carries state. `prefers-reduced-transparency` swaps every glass fill for `--glass-solid`. Tab keys are `today`, `schedule` (Month), `childcare` (Requests) and `profile` (opened from the account button, not a tab). **Today** (`renderTodayPane`): who works, coverage line, commute cards (`commuteCardHTML`, route drawn from the commute doc's polyline) and "The whole day" timeline (`lgDayRows` + `lgRowsHTML`, shared with the Month day card). **Month** (`renderQuietMonth`): cells tinted `--lg-tint-g/k/both`, the selected day is a Teal goo blob (`.qm-goo` + SVG filter `#lg-goo`, placed by `_placeMonthGoo`), today is a ring; then the life-events strip (`renderLifeStrip`) and the day card (`renderMonthDayCard`). **Requests** (`renderManagerChildcare`): "Coming up" / "Earlier" groups of `.rq-row`, one month dropdown, no status filter; these styles apply at every width. Agenda does not render on the phone. nucleusAI opens from the "+" menu (`#addMenuAsk`). Family Members and Post to Wall Display are rows in Profile.
- **Liquid Glass limits:** no lens refraction. The design's SVG displacement `backdrop-filter` does not work in WKWebView, so glass is blur + saturate only. The wordmark stays lowercase `nucleus` with the block-knot mark (the mock showed another glyph). "Declined" is Clay, not red. A "Recovering" row shows only when yesterday's overnight shift type has `sleepHours`.
- **Phone date picker and motion:** Add Event (life events and schedule blocks) picks its date with `createDatePicker` (a plain-JS build of 21st.dev's DatePickerCompact, `dp-*` CSS, Teal not violet). One tap is one day; a second tap makes a range. `caregiverAction` takes one day per call, so a range sends one call per day (31 days at most). Tab changes slide the pane in (`_animatePane`, `.lg-pane-in`) and the tab highlight slides (`#btInd`, `_placeTabInd`); the Month day card eases in when the day changes (`.lg-swap`). Sheet close buttons (`.as-close`, `.parse-close`, `.cgr-close`, `.wbp-close`) share one 36px round style with a drawn X. The phone month cells carry no on-call phone mark; on-call shows as the chip on the day card, with Kaylene's streak badge beside it. All of it stops under Reduce Motion.
- **Scroll bars (Mac app, every platform):** `index.css` styles them thin with no track, and the thumb shows only while the pointer is over the area that scrolls. `.scrollbar-hide` and `.day-pager` keep none at all.
- **Typography:** Source Sans 3 for body, Sora for display (headings, key numbers, the wordmark), IBM Plex Mono for mono, via `--font` / `--font-display` / `--font-mono`.

## Recent additions (this session)

- **Day view** in the calendar layout picker (Month / Week / **Day** / Agenda) — single-date hour rail (6a–12a) with shifts, overnight tails, coverage, events, now-line. `renderDayView()` + `state.ui.viewDayDate`.
- **Swipe navigation** — swipe left/right on Month/Week/Day changes the period (`initCalendarSwipeNav`, `shiftViewWeek/Month/Day`). Agenda excluded.
- **Agenda life-event pills** — life events render as themed pills (person color + avatar + leaf) on the right of each agenda row; tap → bottom sheet (`openEventSheet` / `#eventSheet`), swipe-down or tap-above to dismiss.
- **Brand wordmark** never stacks on mobile (`clamp()` sizing + `white-space:nowrap`).
- **Import schedule from photo** — static "+" FAB above the Claude square (`#parseFab`, Schedule-tab only) → `#parseModal`. Picks a photo, calls the **`parseSchedule`** vision Cloud Function, shows a preview (per-row shift-type dropdown auto-mapped by hours; **unmatched hours auto-create a "＋ New" shift type** materialized on confirm). Function returns parsed shifts only — client writes via `saveState()`.
  - **Gage** imports add directly (overrides).
  - **Kaylene / Daisy** imports land as **pending** (`pending:true` + `importId` on partner.shifts / dependents.daisy.shifts) and render **yellow "(pending)"** across month/week/day/agenda. A record (photo + days) goes to `state.imports`.
  - **Approve / Reject** live in **Profile → Manager** section (`renderManagerRequests`): shows the original photo + parsed days. Approve clears the pending flags → confirmed; Reject removes the pending entries + any unreferenced auto-created shift types. `state.imports` (allowlisted top-level array) holds the pending records incl. a downscaled photo dataURL.
  - Verified end-to-end in the simulator (Gage direct + Kaylene pending + Manager approve/reject).
  - NOTE: one stray shift type ("6:45PM-7:15AM") from an early test may linger in Settings → Shift Types; safe to delete.
- **Timeline view (Nucleus Manager)** — `timeline` tab in the calendar layout picker (`desktop/src/components/TimelineView.tsx`, math in `desktop/src/lib/timelineAxis.ts`). One horizontal axis; zoom is pixels-per-day. Day / Week / Month presets glide, pinch or ⌘-scroll zooms around the cursor, drag/scroll pans, double-click a day header zooms to it. The centre of the view is the selected day (panning selects on stop). Lanes: Gage, Kaylene, Daisy (school + shifts), Coverage, Events. Builds its own shift window from `state` — App's `shifts` only covers the visible month. Desktop only; the web/iOS app is unchanged.

## Scope (decided Oct 2026)

Nucleus is a **fixed Gage / Kaylene / Daisy household app**. The any-household data model (people/shifts records, setup wizard, create-household, migration, edit log, the phone's `NucleusModel` bundle) was built and then **removed**; state lives in `households/{id}/state/main` and the code reads and writes it directly. Joining by invite code stays (a new device or account for one of the three).

Also cut in the same pass: the phone's Insights pane and Monthly Changes, the fatigue and couple-time heatmap views, the retired phone Week/Day views, the weekly-template and alternating-weekend editors on the phone, Preview & Export, overtime opportunities and their approval flow, in-basket chat (phone, Mac Chat Manager, `onChatMessageCreate`, `chat`/`chatRead`/`feedback`/`otApprovals` rules), the schedule cleaner (Mac + `cleanSchedule` function), the Mac Year view, and the Mac console's placeholder tabs (Notifications, Billing, fake connectors and feeds).

Kept on purpose: kitchen wall display (+ Pi keypad, now playing, photos, occasions), WVU football, "leave by" commute alerts, health calendar sync, public share link + ICS feed (redesign is on the distant to-do list: `docs/TODO.md`), the improvements light-bulb.

**Mac schedule upload** (sidebar → a person's row) takes an `.xlsx` only and *compares* it with what the app already has for that person (`lib/compareSchedule.ts`), listing days that differ, are only on the sheet, or are only in the app (plus Kaylene's on-call asterisks). Each row is set to Sheet or App; Apply writes the Sheet rows in one go (`applyScheduleComparison`). The photo/vision upload was removed from the Mac modal (the phone still has its own `parseSchedule` import).

**On call** (the asterisk on Kaylene's schedule) is `state.partner.onCall = [{date, pending?, importId?}]`: a day-level mark independent of her shifts. Photo import (`parseSchedule` and the Mac's vision call) and the Mac `.xlsx` reader detect asterisks; nucleusAI has `add_partner_on_call` / `remove_partner_on_call`.

## Public site and text alerts (Dec 2026)

- **Public site** lives in `site/` (static HTML, no build), served by a second Hosting site: target `site` → `nucleus-household` in `.firebaserc` (the app is target `app`). Pages: `/` overview, `/sms`, `/privacy`, `/terms`. The hero is a port of 21st.dev "Phone Scroll Hero" (ruixen.ui), the overview a port of "Feature Overview Bento" (Hirael, MIT). `scripts/check-site.mjs` (its predeploy) fails while any `{{PLACEHOLDER}}` is left, which also stops `firebase deploy --only hosting`. Staging has no `site` target: deploy staging with `--only hosting:app`.
- **Text alerts opt-in** (phone Profile → Text Alerts) writes `households/{hid}/smsOptIns/{uid}` (self-only rules; app may set `pending`/`off`, a function sets `verified`). Nothing sends texts yet. The opt-in screenshots on `/sms` (`site/img/optin-*.png`) are carrier evidence: retake them if the screen changes. The consent text lives in the markup and `TA_CONSENT_TEXT`; keep them identical.

## Package tracking (Dec 2026)

- `functions/src/packages.ts`: `dailyPackageScan` (7 AM ET) has Claude read every linked inbox (Gmail + iCloud, same links as the weekly email scan) for shipping emails, then asks the USPS tracking API; `uspsPackageCheck` (1 PM ET) is the carriers only; `mailDigestCheck` (every 30 min, 7:15 AM–5:45 PM ET) reads only the labelled mail for today's Informed Delivery digest (it comes ~7:20–7:45, after the 7 AM scan) and the "Your Mail Was Delivered" notice (`isMailDelivered` → `mail/{date}.deliveredAt`; the phone shows "3 pieces of mail, delivered 1:36 PM"), and stops for the day once `deliveredAt` is set; `scanPackagesNow` is the on-demand run. One doc per tracking number in `households/{hid}/packages/{tracking}`. A package must cite an email the model read, and its number must appear in that email. On Gmail inboxes, every message labelled **Nucleus Package Review** (Gage's filter for USPS Informed Delivery digests) in the scan window is read in full first (up to 7, 15k chars each; `REVIEW_LABEL` in `shared/packages.ts`). Logic (merge, carrier detection, USPS parsing, which calendar day) is `shared/packages.ts`; the phone mirrors `calendarDay` / `packageName` / `arrivalText` in `public/index.html` (PACKAGES section).
- Apps may change only `label` and `hidden` (firestore.rules); scans never write those. Mac: sidebar "Packages" card (`PackagesMenu.tsx`, label inline, refresh = scan now: it spins while the scan runs, then shows a Teal check for 2.5 s; no "Checking…" line). Clicking a row's carrier line opens the **Shipping Board** (`ShippingBoard.tsx`, a `.glass-pop` beside the card, portalled to `<body>` because the card's backdrop-filter would hold a fixed child): every active package with sender/label, item, carrier + last 4, Shipped (`shippedOn`, the earliest day an email gives; else "Not given · found <first seen>"), Estimated/Delivered (click → that calendar day), Status (`statusLine`, pill from `STATUS_TEXT`), then one line **API [mark] Email [mark]** (`components/ui/status-glyphs.tsx`, icons Gage supplied; colours he asked for: green = Teal `accent-foreground`, red `#DC2626`/`#F87171`, yellow `#B7791F`/`#FACC15`). API: check = carrier answered, X = it failed (e.g. USPS 403), ? = carrier doesn't know the number yet or not asked (`apiState` in `shared/packages.ts`), – = no API for that carrier. Email: check when the package owner has an active linked inbox, X when none or all need reconnecting. The error text is in the tooltip. Card: "Updated Dec 14, 8:00 PM" under the header is `meta/packageScan.lastRun.at` (`lib/mail.ts`); the box icon is a button (tooltip "Open Shipping Board"); the card header shows just "Packages"; the counts live on the Shipping Board's tabs (package count in a square, today's mail in a circle: `NumberSquareIcon` / `NumberCircleIcon` in `ui/status-glyphs.tsx`, the frames of the Phosphor icons Gage supplied with the number set in Sora so any count fits; the circle hides when there is no digest for today); one click on a name opens the board, a double click (or F2) edits the label. Board header: an info button (only when an API or inbox has a problem) drops a status popover from the top (per carrier, per inbox; spring in, fade only under Reduce Motion; Escape or a click elsewhere closes it, not the board), then a close X; a Packages / Today's mail toggle shows the USPS digest days (`households/{hid}/mail`: count, one sender list (`from`, then the optional `scanned` senders read off envelope images, not marked apart), Earlier days) + box mark in month cells (`PackageMark.tsx`; two or more packages show their count as a Teal badge on the box. The cell has no item count: it was removed, Gage's call, Dec 2026). Phone: box mark in month cells, "Package" rows in Today and the Month day card, tap a row for the label sheet.
- Secret `USPS_TRACKING_KEY` = `ConsumerKey:ConsumerSecret` (same format as the local `.usps.key`). Without it the scan still runs, email dates only.
- **iCloud review folder:** iCloud has no labels, so the scan reads a real IMAP folder named **Nucleus Package Track** (or Nucleus Package Review; `REVIEW_FOLDERS`, case and spaces ignored) the same way (`searchFolder` in `icloudMail.ts`; folder message ids are `f<n>-<uid>`). An Apple Mail Smart Mailbox is local to the Mac and invisible to the server: an iCloud.com Mail rule must move the mail into the folder. The folder is read over the last 14 days (up to 15 emails, 15k chars each) whatever the inbox's 2-day lookback, because a rule can file mail days late; the scan log `package scan: inbox` gives `folderFound`, `folderTotal`, the server's `mailboxes`, and `refused` (each turned-down `record_package`: reason + last 4 digits). iCloud mail text starts with any tracking numbers found only in its track links (`trackingFromLinks` in `shared/packages.ts`), so they count for the must-appear-in-the-email check. Store notices (eBay etc.) map Label Created → shipped, With Carrier / In Transit → transit, Out for Delivery → out, Delivered → delivered, with the email's own words kept in `statusLine`.
- Labelled/folder mail is read **HTML first** (`read(id, max, preferHtml)`): a USPS digest's plain-text part is only a stub.
- **Today's mail:** `shared/mailDigest.ts` parses each Informed Delivery digest (no model) into `households/{hid}/mail/{YYYY-MM-DD}` = `{count, from[], missingImages, packagesToday}`; kept 14 days; functions write it, admin/partner read it. Where USPS names fewer senders than pieces, Claude vision reads the digest's envelope scans (attachments named `<digits>-<digits>.jpg`, `isMailpieceScan`; the `content-…` images are ads) once per day and count; new names go in `scanned` (`readEnvelopeSenders` in `functions/src/packages.ts`, `MailClient.images`). Phone: the Today card "Mail & packages" opens a sheet (`openPostSheet`, reuses `#eventSheet`) with a Today's mail / Packages toggle; `scanned` names are listed with `from` as one list (Gage asked not to mark which is which).
- The wall's Post Buddy page still reads the static `post-buddy-data.json`; it does not use the packages collection yet.

## Kitchen wall display (Jan 2027)

- `public/wall.html` (no build; runs on the Pi) has three scenes, each a fixed 2560×1440 canvas scaled by `--fit`: dashboard, two-week calendar, photos. Nucleus tokens, Paper by day and Ink 8 PM–6 AM (`body.wall-night`). Smallest text is 24 canvas px. Parts are plain-JS ports of 21st.dev components, credited at the top of the file.
- **Commute cards** lead the dashboard, one per person. `personNow()` picks the state: `leave` (leave-by time, arrival if you leave now, window bar), `soon`, `work` / `home` ("Home about"), `rest`. Going in uses the `commute/{date}_{who}` result; the drive **home is an estimate** (shift end + 10 min + the usual drive), labelled so, because Google is only asked about the way in. Photos and calendar don't rotate in from 30 min before someone's window until their latest time, and the night dim lifts too.
- `getWallState` sends `commutes` through `shared/wallCommute.ts`, which turns routes into a 0–1000 drawing: the wall link has no sign-in, so **never send it polylines or coordinates** (they start at the front door). Shifts come from the shared `buildShiftMap`.
- **Mac preview** (`WallPreview.tsx`, Admin Console → Wall display → Display): the live `/wall` page in a look-only iframe, laid out at 1920×1080 and scaled down. It is its own copy, not the Pi's screen. It stays `inert`, because the page's music controls reach the kitchen speaker.
- **Mac controls** (`PiControls.tsx`, `lib/piRemote.ts`, under the preview): the same `sendPiCommand` commands as the phone page `/remote`. The endpoint holds one command and the wall and Pi poll every ~3 s, so presses queue 3.5 s apart or the first is lost. A command being sent does not mean the Pi ran it: nothing reports back. The Pi's own watcher script is not in this repo.
- Preview without a token: `/wall?demo=1` (leaving soon + on shift; `&heavy=1` for traffic), `demo=2` (tomorrow + driving home), `demo=3` (both off).

## nucleusAI edit history and package tools (Dec 2026)

- **Edit log:** `logStateEdits` (`functions/src/editLog.ts`, an `onDocumentWrittenWithAuthContext` trigger on `state/main`) writes one `households/{hid}/editLog` doc per save that changed the schedule: item-level diff of the dated lists (shifts, on call, events, childcare, coverage, goals...) and a few whole settings (`functions/src/editLogic.ts`, `TRACKED_LISTS` / `TRACKED_FIELDS`), with who (`app` = signed-in user from the auth context; `nucleusAI` = matched to the reply's `nucleusChanges` record; `server` = other jobs). View fields and `imports` are never logged. Kept 45 days. Clients can't read it (no rule = deny); only the functions do.
- **nucleusAI tools:** `list_recent_edits` and `undo_edit` (item-level undo, refuses with a list of conflicts if anything it touched changed since; `changeIndexes` for part of an entry). `list_packages`, `todays_mail`, `refresh_packages` (carriers only, or `includeEmail` = the full scan), `search_email` / `read_email` (only the caller's own linked inboxes: admin → G links, partner → K). askClaude now carries the Gmail and carrier secrets and a 300 s timeout; both apps call it with a 300 s client timeout. Tests: `tests/editLogic.test.mjs`.

## Firebase

- **Project ID:** `schedule-buddy-dd2cf`
- **Console:** https://console.firebase.google.com/project/schedule-buddy-dd2cf
- **Live URL:** https://schedule-buddy-dd2cf.web.app
- Auth providers: Apple, Google, Email/Password. iOS uses `@capacitor-firebase/authentication` with `skipNativeAuth: true` (native sheets → `signInWithCredential`).
- Security rules: `firestore.rules` (households, state/main, caregiverView, inviteCodes, …) and `storage.rules`

## Repo layout

```
schedule-buddy/
├── public/
│   ├── index.html          ← THE WEB + iOS APP (single-file)
│   ├── assets/wvu.png      ← WVU Flying WV overlay
│   ├── wvu-football.json   ← Static schedule baked from wvusports.com RSS
│   ├── manifest.json, sw.js, icons/
├── desktop/                ← Mac Electron app (React/Vite)
│   ├── src/                 ← DayView, WeekView, MonthGrid, Inspector, App.tsx
│   └── public/              ← Shares WVU assets/schedule with web
├── ios/                    ← Capacitor Xcode project
├── functions/              ← Cloud Functions (TypeScript)
│   └── src/{index,askClaude,cleanSchedule,nowPlaying,piCommand,wallState}.ts
├── k-schedule/, scripts/, docs/
├── firebase.json, firestore.rules, storage.rules, .firebaserc
├── capacitor.config.json   ← server.url → live Firebase URL (KEY DETAIL)
├── BRIDGE.md               ← Firebase contract (READ FIRST)
└── CLAUDE.md               ← this file
```

## Deploy commands

### Web (also updates iOS app on next launch)
```bash
firebase deploy --only hosting
```

### Firestore rules only
```bash
firebase deploy --only firestore:rules
```

### Cloud Functions
```bash
firebase deploy --only functions
# or a single function:
firebase deploy --only functions:askClaude
```

### iOS TestFlight rebuild (only for native/plugin/entitlement/config changes)
```bash
npx cap sync ios
npx cap open ios
# Xcode: bump Build number → Any iOS Device (arm64) → Product → Archive
# → Organizer → Distribute App → TestFlight & App Store → Upload
```

### Mac desktop rebuild
**Always rebuild and install after any change under `desktop/`** — don't wait to be asked or leave it for the user. They run the installed `/Applications` build, not the dev server, so an edit isn't done until it's installed:
```bash
cd desktop && npm run dist                      # tsc + vite + electron-builder → release/mac-arm64/
osascript -e 'tell application "Nucleus Manager" to quit'
ditto "release/mac-arm64/Nucleus Manager.app" "/Applications/Nucleus Manager.app"
open "/Applications/Nucleus Manager.app"
```
Typecheck (`npx tsc --noEmit -p .`) first; say in the reply that the app was rebuilt and relaunched.

## Key gotchas (from user memory)

- **iOS is fed by `firebase deploy --only hosting`** — the Capacitor app loads live URL. Do not assume you need to re-archive for JS/CSS/HTML changes.
- **New top-level `state.main` fields must be added to iOS's allowlist** or they're dropped (contract-check blocks deploy). Nested fields are safe. `public/index.html` IS the iOS app.
- **Web sign-in bounces** — known bug. iOS sign-in works fine.
- **Weekly template is PAUSED going forward** — `TEMPLATE_PAUSED` flag in state; new schedules use dated entries only.
- **WVU football icon** — transparent Flying WV on game days. Data is static in `public/wvu-football.json` (baked from wvusports.com RSS, NOT live). To refresh: paste new RSS, redeploy hosting + rebuild Mac.
- **Wall keypad** — physical 3-key pad on wall display: F7 cycle scenes, F8 refresh, F9 (OS-level) YouTube Music.
- **Improvements log** — Nucleus Manager light-bulb logs ideas to `userData/improvements.json` (now `~/Library/Application Support/Nucleus Manager/`; the file is copied from the old `Schedule Buddy Manager` folder on first launch). Read when asked to "update the app". The Anthropic API key in the Mac app must be re-entered once after the rename (macOS ties the safeStorage keychain entry to the app name).
- **Day detail sheet** — iOS/web day card is a redesigned bottom sheet; opens on `touchend` (iOS `:hover` causes double-tap). Don't revert to click-only.
- **Calendar people** — Daisy is a first-class person alongside Gage/Kaylene with her own cells and school-schedule coverage timeline.
- **Billing** — if wall shows "Network error" + all functions 503, project fell off Blaze to Spark; fix is re-upgrade to Blaze (user-only). Hosting stays up.
- **iOS shell uses the scene life cycle** — anything built with the iOS 27 SDK (Xcode 27) crashes at launch without it. `ios/App/App/SceneDelegate.swift` makes the window with `MainViewController` (in `WidgetBridge.swift`; it registers the WidgetBridge plugin and paints the launch ground behind the web view), `Info.plist` has the scene manifest and no main-storyboard key, and `Main.storyboard` is no longer loaded. Needs Capacitor ≥ 8.5 (`SceneDelegateProxy`; the repo is on 8.6). URL opens and foreground/background changes arrive in SceneDelegate, not AppDelegate.
- **iOS launch screen and the web splash are a pair** — `LaunchScreen.storyboard` is the ground (`LaunchGround` colour set: Paper, Ink in dark) with the mark (`LaunchMark`) at 168pt, 53pt above centre, which is exactly where `.splash-mark` sits in `public/index.html`; the splash's grounds match too. `SplashScreen.launchShowDuration: 600` holds the launch screen over the web view while the page loads, so the mark never blinks. Change one side, change the other. `ios.backgroundColor` is left unset on purpose (it can't hold a light/dark pair).
- **iOS build number comes from App Store Connect**, not the repo — ask before setting `CURRENT_PROJECT_VERSION` (the repo said 5 when the next upload had to be 8). App and widget targets must carry the same number.
- **Simulator test builds must be signed** — with `CODE_SIGNING_ALLOWED=NO` the simulator refuses the launch storyboard's resources and shows a black launch screen that looks like a bug.

## Where the current session picked up

The user's uncommitted changes are:
```
modified:  public/index.html
modified:  desktop/{App.tsx, package.json, components/{DayView,WeekView,MonthGrid,Inspector}.tsx}
untracked: public/assets/wvu.png, public/wvu-football.json
           desktop/public/assets/wvu.png, desktop/public/wvu-football.json
           desktop/src/hooks/useWvuGames.ts, desktop/src/lib/wvuSchedule.ts
```

The user asked to "bake the new changes into iOS." Since `capacitor.config.json` uses `server.url`, the answer is:

```bash
firebase deploy --only hosting
```

That's it. iOS pulls from live URL on next app open. No Capacitor sync, no Xcode archive, no TestFlight upload. For desktop, they rebuild separately (their workflow).

## Older session context (Apr–Aug 2026)

We built the app from scratch in an earlier session:
1. Started as macOS drag-drop `.ics` generator (Python + AppleScript droplet — see sibling `schedule2ics.py`)
2. Pivoted to standalone HTML with `localStorage`
3. Grew into full household dashboard (calendar views, tooltips, analysis, tabs)
4. Migrated to Firebase (Auth + Firestore real-time sync + PWA)
5. Wrapped in Capacitor → TestFlight
6. Added Apple + Google sign-in (native via `@capacitor-firebase/authentication`)
7. Added Cloud Functions, desktop Mac app, WVU game-day icon, wall display, etc.

The single-file HTML pattern is deliberate — one file is what iOS + web both render. The desktop app is a separate React/Vite build that shares Firestore state via the same rules.
