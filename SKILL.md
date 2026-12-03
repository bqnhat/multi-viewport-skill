---
name: multi-viewport
description: Show one web screen at many phone and tablet sizes in one Browser pane tab (with the write-block hook), one size at a time or every size side by side in a grid whose frames share one set of API answers, and sweep size × page × scenario to measure cut-off buttons, horizontal scroll and vh overflow; the headless run also writes one contact-sheet image per case with every size labelled OK / NG. Use for any responsive or small-screen layout check, picking a frame size, or finding controls hidden below the fold (nhiều kích thước, nhiều khung hình một lần, màn hình nhỏ, nút bị cắt, スマホ表示, レイアウト確認). Needs a Vite dev server; use these scripts instead of writing a new frame page or measuring script.
---

# Multi-viewport viewer

One tab shows the app in an iframe at preset device sizes, with buttons for size, frame mode
(browser bars / full screen), page and scenario, a reload button and a status badge. Every new
iframe document gets a write-block hook and an inert Vite HMR socket before the app runs.
`viewport-sweep.js` walks size × frame × page × scenario in the same tab and records measurements.
`viewport-run.cjs` does the same headless and in parallel: every frame works through the cases at
the same time in its own browser context, each API response is fetched once and served to all
frames, every frame is measured and screenshotted, and the screenshots of a case are joined into
one labelled contact sheet.
Use the viewer to look at one screen (the grid view shows every size of it at once), and
`viewport-run.cjs` for any audit over many cases and for one image that shows every size.

Project specifics (app directory, ports, login, hook file, allow-list, `layoutPattern`, sample
pages and scenarios) live in `references/projects/<project>.md` (`example.md` shows the shape).
Read the one for the current repository first; if none exists, ask for the app directory, the
dev-server port and the write-block hook to use, and write that file. `scripts/write-block-hook.js`
is a generic write-block hook to start from.

## Limits

- **Vite dev server only.** The host page is served from `<app>/node_modules/vp-viewer/` as a
  plain file, and the HMR stub matches Vite's `vite-*` socket protocol. Vue CLI / webpack dev
  servers (and production builds) do not serve `node_modules` that way: use `resize_window` there.
- Same-origin only: the iframe loads the app from the host page's port.
- The browser-bar heights are **estimates**, not measurements (see Frame modes).
- The pane cannot show a real new tab or a password manager; check those on a real device.

## Frame modes

Each size is `[name, width, screenHeight, barsHeight, lvh]`, written upright (portrait). The
default set has 12 devices: 360×800 Android, 375×667 iPhone SE 2/3 (the smallest supported),
375×812 iPhone X / 13 mini, 390×844 iPhone 12–16, 402×874 iPhone 16 Pro, 412×915 large Android,
414×896 iPhone XR / 11, 430×932 Plus / Pro Max, 440×956 iPhone 16 Pro Max, 768×1024 iPad mini,
820×1180 iPad 10 / Air and 1024×1366 iPad Pro 12.9. Frames below the smallest supported size
(320×568) are left out. Pass `sizes` to use another set, ideally taken from the site's own
analytics (screen resolution / device model).

Every frame starts upright and has its own **⟳ Landscape** button (`rotate(size)`): it turns that
frame on its side in place, as turning a phone does, so the page keeps its state and nothing is
loaded again; the same button turns it back. A turned frame is `screenHeight` wide; its height is
the upright width minus the browser bars, taken as the upright bars capped at 50 px (390×844
becomes 844×340, full screen 844×390), and its `lvh` is the upright width.

- `bars` (default): the iframe is `width × barsHeight`, the web area a phone shows on first load
  while the address bar and toolbar are visible. `innerHeight`, `position: fixed`, `%`, `dvh` and
  `svh` behave as on the phone.
- `screen`: the iframe is the whole screen. Use it only to compare with older measurements.
- One gap remains in `bars`: inside the iframe `100vh` equals `barsHeight`, while Safari and Chrome
  resolve `vh` / `lvh` to the large viewport (`lvh`, bars hidden). A `max-height: 90vh` box that
  overflows on the phone fits in the frame. `ctx().vhRisk()` lists visible elements whose height,
  max-height or min-height uses `vh` / `lvh`, how many px they grow on the phone (`grows`) and how
  far their bottom would pass the visible area (`overflowOnPhone`). Read both: the frame for
  everything else, `vhRisk` for `vh`.
- A defect seen in `bars` is a real defect: users always meet the bars-visible state first.
- Calibrate a device by opening any page on the real phone right after load and reading
  `innerWidth`, `innerHeight` (→ `barsHeight`) and, after scrolling until the bars collapse,
  `innerHeight` again (→ `lvh`). Replace the row in `scripts/viewer/10-frame-sizes.js` and build
  the viewer again (see **Self-test**), or pass `sizes`.

## Setup

1. Write the host page into the app (once per tree, and after any script update):

   ```bash
   node ~/.claude/skills/multi-viewport/scripts/viewer-host.mjs <Vite app dir> --hook ~/.claude/skills/multi-viewport/scripts/write-block-hook.js
   ```

   It writes `<app>/node_modules/vp-viewer/index.htm` plus `viewport-viewer.txt`,
   `viewport-sweep.txt` and `write-block-hook.txt`. Never fetch the `.js` files through Vite or add
   `?raw`: Vite turns them into an ES module and `eval` fails with a SyntaxError.
2. In the Browser pane, open a new tab (`tabs_create`) and navigate it to
   `http://localhost:<port>/node_modules/vp-viewer/index.htm`. The tab that `preview_start` just
   opened is still loading the app, and navigating it then fails with "denied or failed" (the page
   left behind refuses `javascript_tool`); if a navigation fails that way, retry once in another new
   tab. Never host the viewer on a page that runs the app (no hook at top level, reloaded by every
   rebuild) or on `/package.json` (a reload leaves raw JSON). The viewer refuses any page without
   the host marker.
3. Run one `javascript_tool` call on the host page. Keep the config as a source string so the host
   page can start it again after a reload (functions in it must not use outer variables):

   ```js
   const get = (f) => fetch(`/node_modules/vp-viewer/${f}.txt`, { cache: 'no-store' }).then((r) => r.text());
   const [vpSrc, hookSrc] = await Promise.all([get('viewport-viewer'), get('write-block-hook')]);
   const strip = (s) => s.trim().replace(/;\s*$/, '');
   const boot = `({
     label: 'Checkout dialog',
     initial: { size: '375x667', frame: 'bars', page: 'Home', scenario: 'Dialog' },
     pages: [{ name: 'Home', path: '/home' }],
     scenarios: [{
       name: 'Dialog',
       run: async (c) => {
         const open = c.find('button', { text: 'Open' });
         if (!open) return 'no dialog at this size';
         await c.click(open);
         return 'dialog open';
       },
     }],
   })`;
   localStorage.setItem('__vpViewerSrc', strip(vpSrc));
   localStorage.setItem('__vpHookSrc', strip(hookSrc));
   localStorage.setItem('__vpBoot', boot);
   JSON.stringify(await (0, eval)(strip(vpSrc))((0, eval)(boot)));
   ```

4. Expect `installed: true`, `hook: true`, `late: false`, `hmrStubbed: 1` and the scenario's note.
   With `loginPath` set, a note starting with `not logged in` means the user logs in first.

localStorage is per port, so each server keeps its own config. On any reload of the host page the
viewer restarts from the newest `viewport-viewer.txt` and `write-block-hook.txt` beside it (so a
plain reload after `viewer-host.mjs` runs the new script; the stored `__vpViewerSrc` /
`__vpHookSrc` are the fallback), `__vpBoot` and the last selection
(`__vpSel`); wait for `window.__vpViewer` (`window.__vpBootResult` appears after the first render)
instead of running step 3 again.

Config keys: `label`, `sizes`, `initial` (`size`, `frame`, `page`, `scenario`, and for the grid
`view: 'grid'`, `sizes: [...]`, `zoom`, `frameZoom`, `focus`), `gridSizes`, `shareSkip` and `gridParallel` (see Grid view), `pages[]` (`name`, `path`, optional `tab` = text of a
`[role="tab"]` to click, `ready` = selector to wait for), `scenarios[]` (`name`, `run(c)` returning
the caption note; must be safe to run again on an open page), `hookConfig` (passed to
the hook), `ready` (default `#app > *, #root > *`), `loginPath`, `layoutPattern` (regex source
matched against Vue component names, reported by `layout()`), `hideScrollbars`, `dragScroll`, `blockHmr`,
`syncOverlay` and `syncScrollAreas` (see Sync).

## Grid view (every size at once)

Press **▦ Grid** (or `select({ view: 'grid' })`, or `initial: { view: 'grid' }`) to show every
selected size side by side, each a live iframe with its own write-block hook. In the grid the size
buttons switch sizes on and off (one switched on loads only its own frame, at the URL the others
show; one switched off just closes), **Zoom** cycles fit / 50 / 75 / 100 % for every frame, and each
frame's caption holds its Landscape button, its own zoom (**−**, the percentage, **+**), **⤢**, size,
device and scenario note. **−** / **+** step that frame alone through 25–150 % (`zoomFrame`); its
percentage turns blue, and clicking it hands the frame back to the grid zoom. **⤢** shows only that
frame, fitted as large as the pane allows (`focus`); **✕** on it or Esc (with the focus outside the
frame) returns to the grid. Neither reloads a frame or changes its page size: the other frames stay
loaded off-screen, and no API call is sent.

The grid opens with 5 of the 12 sizes, one per risk for Vuetify-style breakpoints (`sm` 600, `md`
960): 360×800 (narrowest phone), 375×667 (shortest phone), 430×932 (widest phone), 768×1024
(narrowest `sm`) and 1024×1366 (narrowest `md`). Every other size stays one click away on its size
button; `gridSizes` in the config, or `initial.sizes`, picks another opening set. A saved selection
wins over the opening set, as for every other key. The frame of the selected size starts
first; as soon as its hook is in, all the others load at the same time (`gridParallel` caps how
many at once; default 4, since 12 Vite dev frames at once ran out of browser resources and left
frames blank). A page button alone moves every loaded frame to that page with the app's Vue
router, without reloading (about 1–2 s for 12 frames), and runs the page's tab and scenario; when a
frame has no router or hook, the grid reloads every frame instead. What the app keeps across
routes (an open dialog, typed text) stays; **⟳ Reload page** gives clean frames.

The frames share their network traffic, so N frames do not load the server N times:

- **API calls.** A layer under the hook in every frame keys each XHR / fetch by method + URL + body
  and keeps the answers on the host page. The first frame that asks sends the request; every other
  frame, and every later identical call, gets a copy (status, headers, body; the `date` header moved
  forward by the time since it was received). Shared: GET / HEAD without a body, and other methods
  with no body or a string body, when the XHR `responseType` is `''`, `text` or `json` or the fetch
  answer is text-like. Writes never get there: the hook above the layer blocks them, and its
  `patch` still runs once per frame on the copy.
- **Not shared**, sent by every frame and counted under `share.passed`: paths matching `shareSkip`
  (default `(^|/)(login|download-[\w-]+)$`), bodies that are not strings (FormData, Blob), a fetch
  given a `Request` with a body, binary or streamed answers, and synchronous XHR.
- **Bad answers** (HTML, 5xx, 429) are dropped after 10 s and a failed request at once, so they are
  asked again; the frames waiting on them get the same answer.
- **WebSockets.** The app's socket is opened once on the host page per URL + protocols; every frame
  gets a stand-in that receives the same events. Only the first frame's `send` goes out, and a
  frame that joins late is given `open` and the messages received so far (last 200). The real
  socket closes when its last frame closes it.
- **Lifetime.** The answers live until **⟳ Reload page** (`reload()`), a change of page, or leaving
  the grid. Changing frame mode or scenario rebuilds the frames from the stored answers and sends
  no API call (the socket reconnects once); a size switched on loads only its own frame from them. Data in the grid is therefore as old
  as the last reload: polling calls return their first answer.
- **Images** are ordinary browser requests the layer cannot see. Frames after the first take them
  from the browser's HTTP cache when the server lets them be cached; this is not measured for
  cross-origin images.

`state()` in the grid adds `focus`, `cells[]` (`size`, `frameSize`, `landscape`, `zoom` (set by
hand, else null), `scale`, `shown`, `hook`, `late`, `loaded`, `note`) and
`share`: `calls` (distinct calls), `sent` (requests really sent), `reused`, `repeated` (calls sent
more than once, after a failed or bad answer), `passed` and `sockets: { real, attached }`. The head
line shows the same numbers. `sent === calls` with an empty `passed` means every call reached the
server once. Single view is unchanged: one frame, nothing shared.

## Sync (move one frame, the others follow)

Three toggles in the grid bar, each off by default and kept in `__vpSel` (`select({ sync: { scroll,
url, act } })` sets any of them without reloading). Two roles, both taken only by trusted
events, never by replayed ones, and open to any frame: the frame last scrolled, touched, clicked or
typed in leads **⇅ Scroll**; the frame last clicked or typed in (not merely scrolled) leads
**☝ Actions** and focus. So a wheel over another frame scrolls every frame from there and leaves
the field you are typing in, and its copies in the other frames, as they are. A press on a
scrollbar and a touch that moves (a swipe) count as scrolling; a tap takes over when the finger
lifts.

- **⇅ Scroll**: the page's vertical scroll and every inner scroll area. Page: the leader's top
  element is found by sampling points below any fixed or sticky header and outside every inner
  scroll area; each other frame is scrolled so the element with the same key sits at the same
  height. With no anchor, or no twin in a frame, that frame scrolls to the same share of its page.
  Inner areas (dialog and sheet bodies, lists, sideways tables, carousels): the twin is the area
  matching the same entry of `syncScrollAreas` (default `.v-navigation-drawer__content`,
  `.v-table__wrapper`, `.v-slide-group__container`, `.v-overlay--active .v-card-text`,
  `.v-overlay--active .v-list`, `[data-sync-scroll]`; else the tag plus its classes without digits
  or `--`), inside or outside an open overlay, at the same position among visible areas that
  overflow. On each axis the item at the leading edge of the leader's area (same key, counted
  inside the area) is put at the same offset in the twin, so every frame shows the same row, column
  or card first; with no such item the twin scrolls to the same share.
  Frames shown off-screen by **⤢** follow too. `scrollAll(ratio | { y }, size?)` scrolls one frame
  (default the selected size) and the others with it, toggle or not.
- **☝ Actions**: trusted clicks, value changes of text-like inputs, textareas and selects, and
  Enter / Esc are replayed in every other frame, in order, one queue per frame.
  - **Key.** An element's key is its role (or tag, plus `type` for inputs), its name (`aria-label`,
    label, placeholder or text; `title` or `href` when it has no text) and its position among
    visible matches inside or outside an open overlay (`syncOverlay`, default Vuetify overlays,
    dialogs, menus, listboxes). A frame with a single match takes it only when the leader's element
    was the first or only one, so the third row of a wide frame never presses the only row of a
    narrow one. For a text field alone: when no match exists on that side of the overlay and
    exactly one exists on the other (a field inside a search layer on phones, inline in the header
    on wide frames), that one is used.
  - **Clicks.** Replayed as pointerdown, mousedown, pointerup, mouseup, click (Vuetify selects need
    the mousedown). A click on a `<label>` with a control is not replayed; the click the browser
    forwards to the control is, and when that control is hidden (a custom switch) the label is
    pressed instead. A checkbox or radio takes the state the leader ended in: a frame already in
    that state is left alone. Untrusted clicks (scenarios, `c.click`) are not replayed.
    A click on a carousel arrow (`syncScrollControls`, default `.v-slide-group__next,
    .v-slide-group__prev`) is not replayed while **⇅** is on: the other frames follow the scroll
    it causes, so they move the same way and stop at the same card.
  - **Pointer.** The element your pointer rests on is hovered in every other frame too: its twin
    gets `pointerover` / `mouseover` and `pointerenter` / `mouseenter`, then `mouseout` /
    `mouseleave` when your pointer moves on or leaves the frame. The twin is found through the
    nearest control: the element's own key, or the first control inside it plus the number of
    parents up to it. So a button an app shows only while the pointer is over its field shows in
    every frame and can be pressed there. `mousemove` is not replayed and CSS `:hover` styles do
    not apply in the other frames.
  - **Typing.** Values queued one right after the other for the same field collapse to the newest;
    a value followed by another action (Enter, a click) is always applied first. A `change` whose
    field is already gone in a frame is skipped at once.
  - **Enter / Esc.** Sent to the twin of the focused element, or to the frame's own focused element
    (else `body`) when it has no twin. Enter in a form without a submit button calls
    `requestSubmit()` unless the page cancelled the key; with a submit button the browser's own
    click on that button is what gets replayed, once.
  - **Focus.** Keyboard focus stays in the frame you act in. In every other frame `focus()` called
    by the app (an autofocus field in a layer the replay opened) or by the replay is simulated.
    The other frames mirror your focus: whatever your frame focuses (a click, Tab, the app), its
    twin is focused there, and a click that moves or drops focus does so between its mousedown
    and its click, as the browser does, so a field that keeps its buttons open while you press
    inside its row keeps them open in every frame. Simulated means: the element gets `focus` / `focusin`, counts as focused for the app and opens what
    depends on focus (a suggestion list), and real focus never leaves your frame, so your field
    gets no blur. Focus the browser moves by itself (`showModal()`, the `autofocus` attribute)
    within 1.5 s of a replay in that frame is handed straight back; your field then sees one blur
    and focus pair. Real focus that reaches another frame at any other time (Tab, a script driving
    that frame) makes that frame the leader. The simulated focus ends with `blur` / `focusout`
    when your field loses focus, when focus leaves your frame, when you click in another
    frame that has no copy of it, or when **☝** turns off. A click in a frame that has the copy
    turns it into real focus there, and the frame you left keeps its state as a copy, so buttons
    of one field can be pressed in one frame after another. A frame that does not have the focus your frame had when you
    pressed the mouse (its field appeared late, the app dropped it) gets it before that click is
    replayed. `document.activeElement` in the other frames is not changed.
  - **Waiting.** A frame waits up to 2 s for its twin (not again for 10 s after a miss); without one
    its caption says `missing: <key>` and the other frames go on. Each replayed element flashes a
    blue outline, and the caption shows the last action.
  - **Writes** stay blocked by every frame's hook, a plain `<form method="post">` submit included.
    When any frame loses its hook, **☝** turns itself off and the head line says why. Turning **☝**
    off (or any reload of the frames) drops the replays still queued.
- **↪ URL**: when the leader's URL changes (`pushState`, `replaceState`, `popstate`), every other
  frame moves there through the app's router (`#app.__vue_app__` or `__vue__`; a full load
  otherwise), each after its own replayed actions have finished, so a click that already moved a
  frame does not move it twice and one slow frame does not hold the others. A move still waiting
  when you click, type or scroll in another frame is dropped unless its frame still leads one of
  the two roles, so the newest navigation wins. A frame moved this
  way that still has more open overlays than the leader gets Esc for each extra one. Never to
  `loginPath`.

`state()` in the grid adds `sync: { scroll, url, act, reason }` and `cells[].sync` (the caption's
last action). A change of size, frame mode or page rebuilds the frames at the page's own path, not
at the URL the sync reached.

Not covered: drag and swipe; CSS `:hover` styles in the frames you are not pointing at; IME composition (partial text is replayed as typed); a scroll
that keeps moving more than 1.5 s after the last input (a long fling, a scrollbar drag); virtual
lists whose leading row is not in another frame's DOM (that frame falls back to the same share);
right-to-left sideways areas; sticky headers of different heights (the anchor lands at the
leader's height); an app whose router is not on `#app` (frames follow with a full load); an
element the app replaces between mousedown and click; a click on empty space to close a menu
(with no twin it is replayed as a click on `body`, which closes most menus; use Esc otherwise).

## Badge and hook

In the grid the badge shows the worst frame, and a frame without its hook gets its own shield.
Green `WRITE-BLOCK ON`; amber `HOOK LATE` (installed after the app started: read `report()` and
localStorage `__writeBlockLog`); red `HOOK LOST` with a shield over the iframe. Hot updates are off
inside the iframe, so press **⟳ Reload page** (`__vpViewer.reload()`) after a code change. When
Vite sends a full reload, or comes back after a restart, the viewer reloads every frame on the page
it shows, without running the page's tab or scenario again. Style updates still reach every frame:
UnoCSS / Tailwind add the classes of a route on its first visit through an update, and without it
that page shows unstyled links and fallback fonts.

## API (`window.__vpViewer`)

| Call | Does |
|---|---|
| `select({ size: '320x568', frame: 'bars', page: 'Home', scenario: 'Dialog' })` | fresh iframe + page + scenario, resolves to `state()`; names or indexes, omitted keys stay; `page` alone moves loaded frames with the Vue router instead of reloading them |
| `select({ view: 'grid', sizes: ['375x667', '820x1180'], zoom: 'fit' })` | grid of those sizes (`view: 'single'` goes back); `size` picks the frame that loads first and that `ctx()` reads |
| `state()` / `selection()` | current state (incl. `view`, `frame`, `frameSize`; `cells` and `share` in the grid) / current selection |
| `rotate(size?)` / `select({ rotated: ['390x844'] })` | turn one frame between upright and landscape in place (default: the selected size) / set the whole list of turned frames; neither reloads |
| `zoomFrame(size, '+' \| '-' \| 75 \| null)` / `select({ frameZoom: { '375x667': 100 } })` | zoom one frame a step up or down, to a percentage, or back to the grid zoom / set every frame's own zoom; neither reloads |
| `focus(size \| null)` / `select({ focus: '375x667' })` | show that frame alone (calling it again with the same size, or `null`, returns to the grid); no reload |
| `select({ sync: { scroll: true, url: true, act: false } })` / `scrollAll(0.5 \| { y: 800 }, size?)` | turn sync toggles on or off, no reload / scroll one frame and every other frame with it (see Sync) |
| `rerun()` / `reload()` | scenario again on the open page (every frame) / fresh iframes and fresh API answers |
| `report(size?)` | the hook's `blocked` and `held` log of that frame (default: the selected size) |
| `ctx(size?)` | helpers for that frame's document (default: the selected size) |

`ctx()` gives `d`, `w`, `device`, `W`, `H` (frame height), `screenH`, `lvh`, `landscape`, `frame`,
`find(sel, { text, within, notWithin, hidden })`, `waitFor`, `click` (waits, clicks, waits for the
network to go quiet), `tab`, `quiet`, `alive` (throws `hook lost`), `visible`, `rect`, `clipOf`,
`cut`, `textRect`, `layout`, `hScroll` and `vhRisk`. `cut(el)` is the px of `el` hidden on each
side by ancestors that really clip it (containing-block aware) and by the iframe viewport.

## Sweep

With the viewer running in the same tab and that tab fronted (`tabs_select`; a hidden tab is
throttled and refused), read `scripts/viewport-sweep.js` (or fetch `viewport-sweep.txt`) and run
`(<sweep>)({ sizes, frames, pages, scenarios, measure: (c, state) => ({ ... }) })`. Omitted lists
mean all of them; `frames` defaults to the current frame mode. A sweep always measures in single
view (one fresh frame per case) and puts the grid back afterwards. It returns `{ started: true, total }`
at once and walks the cases in the viewer, about 6 s each, so poll:

```js
for (let i = 0; i < 38 && !window.__vpSweep?.finished; i++) await new Promise((r) => setTimeout(r, 1000));
JSON.stringify({ done: window.__vpSweep.done, total: window.__vpSweep.total, errors: window.__vpSweep.errors });
```

Each result holds `size`, `frame`, `frameSize`, `page`, `scenario`, `note`, `layout`, `hScroll`,
the `measure` fields and the `blocked` writes; `late` or `hidden` marks a case to measure again.
The run stays in `window.__vpSweep` and localStorage `__vpSweepResult`; `window.__vpSweep.stop = true`
ends it early, and the viewer returns to its previous selection at the end. Put `c.vhRisk()` in
`measure` when the screen uses `vh`. Copy results out with `get_page_text`-sized chunks or save them
from the tool result into a file before summarising.

## Headless run (all frames at once)

```bash
node ~/.claude/skills/multi-viewport/scripts/viewport-run.cjs <config.cjs> [--only a,b] [--frames bars,screen] [--sizes 375x667,390x844|all] [--landscape 390x844,820x1180|all|none] [--no-shots] [--no-contact] [--static <built app dir>] [--reuse] [--fast] [--api live|record|replay] [--no-lanes] [--cases-at-once N] [--no-rerun] [--no-warmup] [--stale-ok]
```

For a full audit use `--static <dir> --reuse --fast`, with `run_in_background`. The config's
`playwright()` returns the Playwright module (e.g. `() => require('playwright')`).

**Sizes.** Without `sizes` in the config the runner takes six upright sizes of the viewer's set
(360×800, 375×667, 390×844, 412×915, 430×932, 820×1180) plus 390×844 turned to landscape
(844×390), in both frame modes: 14 frames. `--sizes all` runs all 12 upright sizes, `--sizes a,b`
only the named ones (a landscape frame is named by its turned size, `844x390`).
`--landscape a,b|all|none` (config `landscape`) chooses which upright sizes also run turned, by
the same rule as the viewer's Landscape button; a config with its own `sizes` runs exactly those
and turns none unless `landscape` names them.

**Contact sheet (one image with every size).** After the cases the runner writes `contact.html`
(every case, one row per frame mode, each screenshot at `contactScale` (0.5) with its size, device
and verdict), `contact/<case>.png` (that case's block as one image, ready for a PR or an issue) and
`contact.png` (the whole page, left out when it is taller than 8000 px). A frame is `NG` with its
reasons when the row has an `error`, `NOT-OPEN`, `hScroll` > 0, a `vh` overflow, or anything the
config's `problems(row)` returns (a string or a list; the place for project measures such as cut
buttons); `UNSURE` when the row is unsure (see Rerun pass), never `OK`; a failed frame shows its
`-error.png`. The sheet is rendered from the saved PNG files in a context without routes, so it
sends nothing to any server. `--no-contact`, `--no-shots` or `contact: false` skip it; the final
JSON line has `contact` (`sheet`, `images`, `ok`, `ng`, `unsure`).

**Lanes (default).** Every frame (sizes × frame modes, 14 by default) has its own browser context,
so localStorage and dialogs-seen flags never leak between frames, and one long-lived page. Each
frame works through all case groups on its own instead of waiting for the slowest frame at every
case; a group's console line is printed when its last frame finishes, with the time from its first
frame's start to its last frame's end. Every group starts with a fresh `goto`, so app state resets.
A crashed page is replaced before the next case, and its row gets `crashed` (rerun). `--no-lanes` (or `--cases-at-once N` > 1) goes back to one group at a
time with a new page per frame per group.

**API traffic.** One route handler shared by every context answers xhr / fetch requests to
`apiOrigin` from an in-memory cache keyed by method + URL + body; in-flight requests are shared,
so each distinct call reaches the server once per run. Rules:

- Writes: a non-GET/HEAD request matching `apiPattern`, of any resource type (xhr, fetch, beacon,
  form), is stubbed (`stubBody` for xhr / fetch, 204 otherwise) and listed in `blocked`, unless it
  is xhr / fetch on `apiOrigin` and its path matches `allow`; a non-GET to `apiOrigin` outside
  `/api/` gets 204. `OPTIONS` falls through to Playwright. Only xhr / fetch are cached, so
  dev-server modules such as `/src/api/*.ts` pass untouched.
- WebSockets (`ws://`, `wss://`) are mocked in every mode: the page sees an open socket that never
  receives a message, and no handshake reaches the server. `api.wsMocked` counts them.
- At most `stgConcurrency` (6) API requests in flight, at most `maxStgRequests` (400) per run
  (then the run stops, exit 4), and optional pacing `stgRate: { limit, ms }`, taken when a slot is
  free.
- An HTML, 5xx or 429 answer to an API request opens a **circuit breaker**: every request to
  `apiOrigin` (API and assets) waits 2 s, then exactly one goes out as the probe (a waiting API
  request before an asset); requests already queued for a slot go back to wait. A good answer to an
  API probe closes the breaker, and so does a good answer to an asset probe while no API request is
  waiting; a bad API probe doubles the pause (up to `stgPauseMaxMs`, 30 s). Answers to requests
  sent before the breaker opened never close it, and a probe that fails or throws always hands the
  probe on. A key keeps retrying for up to 60 s (`stgRetryWindowMs`); when API probes keep failing
  for `stgOutageMs` (180 s) in a row the run stops (exit 4). Other 4xx answers are final and not
  retried.
- A bad final answer stays cached for 10 s so frames in that window do not start new chains.
- GET requests to `apiOrigin` outside `/api/` (images such as `/images/*.png`) and to
  `assetOrigins` (e.g. an image bucket) are fetched once per URL and
  shared by all frames. For assets only HTML, 5xx and 429 count as bad (`apiBad`); a 404 image is
  served and recorded as it is. `assetOrigins` hosts skip the
  breaker, the retries and the `maxStgRequests` budget, and have their own cap `assetConcurrency`
  (6); the final line counts them under `external`.
- Every API attempt is logged to `stg-trail.txt` (time, path, attempt, status, `html`, ms; breaker
  open / close; evictions). No headers, bodies or query values are written anywhere except the
  snapshot file.

**Readiness and waits.** After `goto` the runner waits for `ready` (default `#app > *`; use a
selector such as `.main-content > *` so an empty app shell does not count) or the
login path, and restarts the quiet clock at that point. The wait is 30 s, extended while API
requests are held by an open breaker, to at most 150 s. A page whose boot API already failed stops
waiting at once (`api failed before the page was ready`). `readyWhen: { '<path>': () => boolean }`
waits up to 5 s more for an app signal (e.g. a `dataLayer` push on
`/home`) and sets `readyMiss` when it does not come. "Quiet" means no request of a `quietTypes`
type (document, script, stylesheet, xhr, fetch) for 500 ms (300 with `--fast`), ignoring
`quietIgnore` (Vite's `__uno.css` / `/@vite/client`; add video and ad hosts whose polling would
otherwise hold every wait until its timeout). Not `networkidle`: in dev, UnoCSS refetches `__uno.css` every 100–300 ms, and
counting only xhr / fetch let the wait end while the app's modules were still loading. On timeout
the still-pending paths are kept in `row.pending`; a failed frame keeps its `pageerror` /
`console.error` texts in `row.pageErrors` (`token=`, `sid=` and `authorization=` values redacted);
each row keeps per-phase times in `t`. Element waits
inside steps time out after `stepTimeout` (15 s).

Instead of a fixed `settle`, the runner waits for a **gate** (up to `gateMs`, 2 s): no tracked
request for 150 ms, `document.fonts` loaded, every visible image inside an active overlay complete,
and the overlay rectangles plus `scrollWidth` unchanged for 3 animation frames. A gate that runs out
sets `gateTimeout`. A case's own `settle` (or `cfg.settle`) still sleeps instead, and `gate: false`
restores the fixed `waits.settle`. Steps can use the same gate: `['overlayReady', ms]` (with
images), `['idle', ms]` (without), and `['gone', selector, ms]` waits until no visible match.

**Rerun pass.** Rows with `apiBad` (served a bad or missing answer during their own page load),
`apiPending` / `pendingApi` (an `apiOrigin` request still in flight when measured or when the row
failed), `gateTimeout`, `readyMiss` or `crashed` are run once more after the main pass as fresh
single loads on their frame, after the bad answers still cached are dropped. The new row (with
`rerun: true`) replaces the old one unless the rerun failed while the old row had a measurement;
then the old row stays with `rerunError`. The final line reports `rerun.stillUnsure` and
`rerun.keptOriginal`. Do not read the measurements of rows that are still unsure.

**Other behaviour.** Before the cases a login probe loads the first case's path (or `probePath`) and
exits 3 when the app lands on `loginPath`. A tripwire stops the run (exit 4) when 14 of the last 28
rows failed without an API cause (crashed pages count). The helper and `measureScript` are installed as init scripts, so
they exist in every document from the start. With `--static`, a `vp-stamp.json` in the build folder
(written by `viewport-stamp.cjs`) is checked against the checkout's HEAD, the uncommitted changes
and untracked file contents in the source paths (`VP_STAMP_SOURCES`, comma-separated; default
`src`, `public`, `index.html`, `package.json` and the lock files), and the files of any prebuilt
library listed in `VP_STAMP_PREBUILT` (`source:dist,...`); a stale build, or a stamp whose
worktree is gone, exits 5 unless `--stale-ok`, and a build without a stamp prints a warning.
`viewport-stamp.cjs` itself refuses to stamp (exit 5) when a prebuilt library source is newer than
its dist bundle files (`dist/types` from a type check does not count), or the bundle is newer than
the app's `index.html`, because the app bundles that dist: rebuild the library, then the app. The final
JSON line adds `mainS`, `rerun`, `stg` (API attempts, retries,
`htmlFirst`, breaker opens and seconds, max in flight, slowest endpoints), `pages` (open / close
cost), `cpu` (average and peak busy share), `images` per host, `sha` of the runner, config and
`index.html`, `stamp` and `snapshot`.

**Record once, replay (`--api record` / `--api replay`).** `record` is a live run that also stores
every good API and asset answer (status, content type, body; no headers) in
`%LOCALAPPDATA%\claude-viewport-api\<api host>\<config name>\snapshot.json`; it refuses a folder
inside a git work tree. It saves only a complete recording, after `results.json` is written: not
with `--only`, `--sizes` or `--frames`, not when the run stopped, and not when any request it saw
has no recorded answer (4xx answers are recorded; HTML, 5xx and 429 are not). Otherwise `snapshot.note` says why and the run exits 6, so a blocked or
partial recording never replaces a good snapshot. `replay` serves every API, asset and
`assetOrigins` request from that file; with WebSockets mocked it sends nothing to the API server (third-party
hosts such as analytics or video still load). A request with no recorded answer gets 504, `apiBad` and a
`MISS` entry in `failures`, and the run exits 6. Snapshots older than `snapshotTtlMs` (2 h) are refused. Use replay
to compare runner changes on identical data and to keep repeated audits off the server; record again after
the data that matters changes. Keys use the canonical JSON body, so a request whose body carries a
timestamp or random id always misses.

**Self-test.** After any change to the runner, run
`bash ~/.claude/skills/multi-viewport/scripts/selftest/run.sh` (about 2 min). It drives a tiny static
app against a fake API on `127.0.0.1:4598`, so nothing goes to a real server, in 11 scenarios: healthy
(with the contact sheet), record, replay with the API down, a partial record, a 7 s block, a 7 s
block while images load first, record and replay with images, a full outage, a full outage while
image-only pages wait (asset probes), and `grid`: the viewer's grid view on 3 frames, checking on
the server that each XHR / fetch call, the WebSocket and each image arrived once, that the blocked
write never arrived, that changing sizes or frame mode sends nothing, and the sync toggles with
real Playwright input (wheel on the page, an inner list and a sideways table, click, typing, label, Escape, a field that focuses itself with a suggestion list, focus leaving the frame or reaching another one, a browser-focused modal field, rows and dialog buttons only one size has, a hidden checkbox, Enter in a form, a plain form POST, a carousel arrow, a click that blurs a field mid-press, a control missing at one size, an icon
link, a route change, two frames navigating in a row, and **☝** turning itself off when a frame loses its hook).
`bash ~/.claude/skills/multi-viewport/scripts/selftest/run.sh grid` runs one scenario (about 90 s);
run it after any change to the viewer.
The runner is `scripts/viewport-run.cjs` plus its modules in `scripts/run/`; `sha.runner` in the
final JSON line hashes them and `scripts/viewer/35-page-tools.js`, which the runner's page helpers
also load, so a change there needs the full self-test.
The viewer's source is the part files in `scripts/viewer/`, joined in file-name order;
`scripts/viewport-viewer.js` is generated from them. Edit a part, never the generated file, then
write it again: `node ~/.claude/skills/multi-viewport/scripts/viewer/build.cjs`.
Each scenario prints PASS or FAIL with the failed checks: exit code, errors, writes and WebSocket
handshakes that reached the server, URLs fetched more than once, an `assetOrigins` host and 404
images that must not mark rows, snapshot saved or refused, probe spacing, and an outage stop within
60 s.

**Use a build, not the dev server.** With 14 frames on the Vite dev server every page still had
hundreds of modules pending after 8 s and rendered blank. Build once and pass `--static <dir>`: the
build is served from memory on the `baseUrl` origin (SPA fallback to `index.html`), so no server has
to run, and `baseUrl` can be any free localhost port (cookies for `localhost` still apply). Build
with a mode whose env points at the intended API and check the API host in the output before
running. If the app builds relative asset paths in some modes, the in-memory server answers them
with `index.html`: pick the mode whose asset URLs match what a browser on the real server sees.
Stamp the build right after building; rebuild after edits. Without `--static` a warm-up opens every distinct path once (4
at a time) so a cold Vite server transforms its modules first (without it the first cases render
blank for more than 16 s); with `--static` it is off unless the config sets `warmup: true` (it cost
14–83 s and saved ~17 s).

**`--reuse`: one load per path.** Cases with the same `path` run one after another on the same page.
After a case the runner presses Escape until the number of open overlays (`openSelector`, default
active Vuetify overlay content and active navigation drawers) is back to what it was before the
case's first `click`, blurs focus, scrolls to the top and waits for quiet; if that fails within 2 s,
or the case threw, the next case reloads. A case loads alone when it has no steps, has `respond`, or
sets `reuse: false`. Cases whose steps change the page (`tab`, `state`, `clickAll`, or
`dirty: true`) run last in their group and the case after them reloads. On a reused page an optional
`text` step waits 300 ms instead of 5 s. Rows get `reused` and a `close` phase time.

**`--fast`: shorter fixed waits.** preWait 600 → 200 ms, after-click 300 → 100, quiet idle 500 → 300,
wait after closing a reused case 200 → 100 (and settle 400 → 150 when the gate is off). A case's own
`preWait` / `settle` and the config's `afterClickMs` still win; `waits: { preWait, settle,
afterClickMs, reuseWait, idle }` overrides any of them.

Config (`module.exports`):

| Key | Meaning |
| --- | --- |
| `baseUrl`, `cases` | required; each case is `{ name, path, steps, respond?, expect?, settle?, preWait?, ready?, frames?, reuse?, dirty? }`; `frames: (f) => boolean` limits a case to some frames (e.g. `f.width < 600` when the control exists only on phones) |
| `playwright` | function returning the Playwright module |
| `storageState` | path or object (login cookies) |
| `out` | folder for `results.json`, `summary.txt`, `stg-trail.txt`, `shots/<case>/<W>x<H>-<frame>.png`, `contact.html`, `contact.png`, `contact/<case>.png` |
| `problems`, `contact`, `contactScale`, `contactTitle` | `(row) => string \| string[] \| null` extra NG reasons for the contact sheet; `false` to skip the sheet; thumbnail scale (0.5); heading (default: the config name) |
| `apiOrigin` | origin whose xhr / fetch requests are cached, whose writes may pass `allow`, and whose other GETs are shared assets |
| `assetOrigins` | more origins whose GETs are shared assets, recorded and replayed (e.g. an image bucket) |
| `allow`, `stubBody` | RegExp on the API path for non-GET calls that may reach the server; body for blocked xhr / fetch writes (default `{}`) |
| `apiPattern` | route glob for the API (default `**/api/**`) |
| `respond` | per case, `{ '<path RegExp>': body }` fixed JSON answers (stub content without touching the server) |
| `ready`, `readyWhen`, `loginPath`, `probePath` | readiness selector, per-path app signal, login redirect target, login probe path |
| `resetStoragePrefixes` | localStorage keys removed before the app runs on every load |
| `measureScript`, `measure` | init script, and the function evaluated for `measure` |
| `summarize` | `(row) => string` for `summary.txt` |
| `staticDir` | built app folder served in memory (same as `--static`) |
| `reuse`, `waits`, `openSelector` | same as `--reuse`; fixed-wait table; selector counted to tell that a reused page is back to its state |
| `gate`, `gateMs`, `stepTimeout` | gate on/off, gate bound, element-wait bound inside steps |
| `stgConcurrency`, `maxStgRequests`, `stgRate`, `stgRetryWindowMs`, `stgPauseMaxMs`, `stgOutageMs` | API traffic limits (defaults 6, 400, none, 60 s, 30 s, 180 s) |
| `assetConcurrency` | in-flight cap for `assetOrigins` requests (default 6) |
| `api`, `snapshotDir`, `snapshotTtlMs` | default `--api` mode (`live`), snapshot folder, snapshot age limit |
| `sizes`, `landscape`, `frames`, `expect`, `settle`, `preWait`, `afterClickMs`, `scale`, `casesAtOnce`, `quietTypes`, `quietIgnore`, `warmup` | overrides |

Steps are data, run in the page: `['click', selector]`, `['text', selector, exactText]` (skipped
when absent), `['clickAll', selector, count]` (every visible match in order, fails below `count`),
`['tab', name]`, `['wait', ms]`, `['state', setupStateKey, value]`, `['overlayReady', ms]`,
`['idle', ms]`, `['gone', selector, ms]`. `state` needs a dev build: production Vue exposes neither
`__vue_app__` nor `<script setup>` bindings, so with a production build reach the state through
real clicks on stubbed data (`respond`) instead. After the steps the runner waits for `expect`
(default an active Vuetify overlay) and records `note` `open` / `NOT-OPEN`, `hScroll`, `vh`
(elements sized in `vh` that grow past the frame on a real phone, from the frame's `lvh`) and
`measure`. Sizes come from `viewport-viewer.js`, so both tools use one set. Transitions are frozen
the same way as in the viewer.

## Pitfalls

- Measure only in a visible iframe of the fronted tab. A hidden tab, or an iframe shrunk to 10×10
  at opacity 0.01, is throttled and measures wrong.
- `javascript_tool` dies at 45 s while the page keeps running. Start long jobs without awaiting
  them (the sweep does) and poll; a lost tool result is not a failed job.
- `offsetParent` is `null` for `position: fixed`; measure with `getBoundingClientRect` and clip only
  by transformed ancestors and the viewport (`cut` does this). A rotated element's centre is
  `rect.width / 2`, not `offsetWidth / 2`.
- `cut.b > 0` also counts content below the fold that the page can scroll to. Read `cut` together
  with whether the container scrolls.
- The pane can report `visibilityState: 'visible'` while it paints nothing (`requestAnimationFrame`
  0/s). Vue / Vuetify transitions then stall at their start state: bottom sheets
  measure ~500px below the frame and buttons fail hit tests. The viewer therefore sets
  transitions and animations to 0s in the iframe, finishes every `Element.animate()` at once
  (Vuetify's dialog transition uses it and keeps `pointer-events: none` until it ends) and backs
  `requestAnimationFrame` with a 32 ms timer (`freezeMotion`, on by default). Turn it off only to look at a transition itself.
- Scrollbars are hidden in the iframe (`hideScrollbars`) so that widths match a phone, which leaves
  a mouse nothing to grab in a sideways scroll area (a card row, a wide table). Drag inside it
  sideways to scroll it, as a swipe does on the phone (`dragScroll`, on by default; a drag that
  scrolled does not click). Shift + wheel also scrolls it.
- Functions in `hookConfig` (`patch[].fn`, `onBlocked`) are created on the host page, so
  `window` / `location` inside them are the host's, not the iframe's. To vary a stub per case, read
  `window.__vpViewer.selection()` there.
- Do not call `ctx()` in the same script right after starting a sweep: the sweep is already loading
  a fresh iframe and `ctx()` throws `hook lost`. Poll `window.__vpSweep` instead.
- Pane localStorage can be empty on a new day (`__vpHookSrc` gone). The viewer then refuses to start
  until `hook` is passed again (step 3), and the user may have to log in again.
- The first visit to a route whose imports are not pre-bundled makes Vite reload the page
  (`optimized dependencies changed. reloading` in `preview_logs`). Until the reload, that visit runs
  two copies of Vue and fails (`Cannot read properties of undefined (reading 'path')`); the viewer
  then reloads each frame on that page (a frame on the login page or without its hook goes back to
  the start page). Recheck the page after the reload, and plain tabs.
