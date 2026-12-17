# Map controls and pixel painting

Run `node --test tests/*.test.cjs` with the repository's installed dependencies.
The pixel tests exercise grid sizing at different latitudes, boundary validation,
map privacy, overwrite behavior, per-account cooldowns, and owner edits.

For a browser check, use a disposable map and two accounts. Area changes and
pixel placements save immediately, independently of the builder's autosave.

1. In **Settings → Map icons**, toggle each control and click **Apply All Edits**.
   Reload the builder and the shared view to check that both reflect the change.
2. As the owner, open **Settings → Manage pixel areas → Draw boundary**.
   Choose three or more corners and finish the shape. Save the default 5 m
   pixels and 60 second wait. Draw a second, separate area with 10 m pixels
   and switch **Use cooldown** off.
3. In the shared view, open the pencil, select a color and a cell, then sign
   in or create an account. Verify that the selection survives sign-in.
   Place a pixel, reload, and check that the first area still shows the
   countdown. The second area should allow immediate placement and replacement.
   Turn **Use cooldown** back on in the second area and verify that the saved
   duration returns. The first new placement should start the countdown.
4. Try a point outside both areas. Confirm that placing is disabled. Change
   the second area's size as the owner and check that the first is unchanged.
   Resizing should request confirmation if cells would merge or disappear.
5. Choose **Eraser** beside the custom color and tap a painted cell.
   Select **Remove pixel** and reload. Verify that the cell is empty, its
   neighbors are intact, and the area's cooldown applies. Empty cells should
   disable removal. Choosing any color should return to painting.
6. Set the black border to zero. In **Manage pixel areas**, enable **Show
   boundary and grid on load**. Reload the shared map with the pencil closed.
   Check that the blue outline and grid follow the area as you zoom. Confirm
   the preview and downloaded PNG show the artwork without either guide.
   Turn the setting off and reload to check that the guides disappear.

## Polygon labels and painting boundaries

For exterior labels, turn on **Scale with map** and **Show at every zoom**.
Set offsets so the text sits beside a roof. Double the zoom scale, rotate
the view and compare with a north-up print. Size, halo and gap should stay
proportional to the roof. Save at the new zoom and reload to check the
original measurements. Labels with scaling off keep fixed screen sizes.

1. Edit an existing polygon in a nested category. Set custom label text,
   a 24 px size, offsets of −38 and 35 px, and a 34° rotation. Save and
   reload. Verify the label moved left and up, and rotated clockwise.
2. Choose **Save & use as pixel boundary**. Save a 2 m grid with a 3 px
   border and no cooldown. Paint a cell, then check the single label above
   the artwork in the live view and print preview.
3. In both sidebars search for the custom text and filter by **Polygons**
   and **Pixel areas**. The linked item appears once in either filter.
   Check that hiding the parent category hides its artwork and label.
4. In **Manage pixel areas**, edit an older standalone area. Enable its
   label, set the border to zero, save, and reload. Existing cells should
   stay in place. Check that searching for the label finds the area.
5. Choose **Draw with polygon tool** and finish a new polygon, then
   **Stop Drawing**. Check that the grid setup opens after the map saves.
   Reshape a painted polygon and confirm painting pauses until review.
   Try cancelling a resize that would remove cells, then choose
   **Unlink and keep artwork** and check the original grid.

## Sharing and print checks

In **Change basemap**, switch between **Current**, **Dark gray**,
**OpenStreetMap** and **Satellite imagery**. The campus graphic, camera,
artwork, building labels and any selected pixel should stay in place.
Turn off **Campus map graphic** and switch backgrounds again, including
**Current**. The graphic should stay hidden until switched back on.
Check both states in print preview. Reloading should restore the owner's
defaults. Maps with a blank tile URL should omit the switch. If a style
fails to load the old view should stay usable.

Run `node --test tests/map-print.test.cjs tests/map-locations.test.cjs` for
URL handling, geographic fits, tile selection and stitching, clipping, label
visibility, filenames, output limits and PNG density. The tile tests use
mock responses, including a missing tile and an aborted request.

For a read-only browser check, open a map with a known extent, drawings,
labels and painted areas. Use the same map on desktop and mobile.

1. **Share map** should copy a viewer link. Check that a builder URL leads
   to the shared view and that only supported location or event parameters
   survive. A private map should still require its owner.
2. Zoom in so only part of the artwork is visible, then open **Download map**.
   **Whole map** should include the saved bounds and visible content. Without
   bounds the fit uses the content or the saved center and zoom. Compare
   **Artwork** and **Current view**. Drag the print, zoom and reset.
3. In **Layers**, toggle each available layer. The editor should leave the
   live map alone. Check level selection on a map with a custom XYZ source.
   **Auto** matches the print resolution and **Finest** chooses the highest
   level up to 23 that fits within 1,024 tile positions. A missing edge tile
   should show the underlying basemap. Tile servers must allow CORS.
4. Select **Photo**, landscape, 12 inches and 300 DPI. Pick a frame, add
   emoji text and a signature, then drag each to a clear part of the print.
   Start a render, cancel it and retry. Compare **View full size** with the
   downloaded PNG. Its dimensions should be 3,600 × 2,400 pixels with 11,811
   pixels per metre on each axis. Check for seams at tile and section edges.
5. Change to portrait and 150 DPI. The old download should disappear and
   the next PNG should measure 1,200 × 1,800 pixels. A 24 inch print at
   600 DPI should show the 8,192 pixel or 36 megapixel limit before rendering.
   Close the dialog and confirm the original zoom, layers and artwork remain.

## Map top bar checks

Run the regression checks with the repository's installed dependencies:

```sh
node --test tests/map-top-bar.test.cjs
```

These exercise settings validation, visible legacy defaults and obsolete disabled
settings, category image upload behavior,
empty-map saves, queued saves, failed persistence, API ownership checks, and reloads.
The database and network responses are mocked; no real assets or maps are modified.

For browser checks, run the Next.js development server and provide a Playwright
installation via `PLAYWRIGHT_MODULE` (or install Playwright locally). Then run:

```sh
node tests/verify-map-top-bar.cjs
```

Optional environment variables:

- `VERIFY_BASE_URL`: development server URL; defaults to `http://localhost:3000`.
- `PLAYWRIGHT_MODULE`: absolute path to an available Playwright package.
- `CHROME_PATH`: Chrome executable path; defaults to the standard Windows location.

The browser runner briefly creates `src/app/top-bar-verification-fixture/page.tsx`
and removes it in `finally`. It renders the actual builder components and `/share`
route with fixture API responses, while using the real ArcGIS runtime. It also reads
the Share Map button's generated URL and loads that route inside a real iframe.
It checks that the server-rendered header is visible before map data loads,
that both sidebar/map columns start below it, and that header settings previously
saved as disabled cannot hide it. It also checks
desktop/mobile bounds, editor drafts and Cancel, upload/replacement/clearing,
upload and save failures, color inputs, category editing, reload, map view/layer/
center/zoom preservation, and editor visibility in the builder, share document,
and desktop/mobile iframe. Screenshots and results are
written under `tools/top-bar-verification`.

## Sidebar and popup colors

Map Settings → Appearance provides **Edit Sidebar Colors** and **Edit Popup Colors**
for background, border, and text colors with a preview. Save persists them for the builder and shared maps;
Cancel discards drafts, and Reset defaults restores the original palette.
Appearance saves retain the same MapView and preserve colors during unrelated
map edits. Popup colors also apply to native headers/actions and event field dividers.
The map-top-bar and map-hydration tests also cover appearance validation,
save failures, queued saves, reloads, and explicit resets.

## Map loading checks

The top bar and sidebar use subtle gray skeletons while map configuration loads.
The viewport keeps its own skeleton until the SDK is ready, independently of
optional layers and event feeds. The pulse respects reduced-motion preferences;
configuration errors clear the placeholders and retain the existing error UI.

```sh
node --test tests/graphics-hydration.test.cjs tests/map-hydration.test.cjs tests/map-top-bar.test.cjs
node tests/verify-map-loading.cjs
node tests/profile-map-initialization.cjs
```

The loading browser runner uses the same environment variables and real ArcGIS
runtime as the header runner. It temporarily creates and removes
`src/app/loading-verification-fixture/page.tsx`; all map/API responses are fixtures.
It holds configuration and optional layer responses to verify that SDK readiness
reveals the map independently of secondary resources, samples every rendered frame, and checks
initial load, refresh, background updates, map switching, stale requests, reopening,
configuration errors, and the actual `/share` document in an iframe. It also checks
saved graphics/header restoration and unhandled browser errors. Screenshots and
results are written under `tools/loading-verification`.

The profiler uses 600 saved polygons and labels, saved events, concurrent fast/slow
event feeds, and a controlled three-second optional FeatureLayer network stall.
It records browser User Timing and Resource Timing entries for configuration,
sidebar readiness, SDK modules, view creation/readiness, basemap rendering,
saved graphic hydration, live events and visible map content. It verifies partial
graphics at reveal, complete distinct records afterward, stable view identity,
category visibility, sidebar navigation and popups in builder/reload/iframe.
Results and screenshots are under `tools/initial-loading-profile`.

Initialization marks are available in the browser Performance panel with prefix
`logit-map:<mapId>:<loadNumber>`. The `:elapsed` measures are durations from load
start. They are diagnostic only and never determine loading visibility. In
particular, `first-basemap-render` observes basemap layer views without waiting
for operational layers, while `map-visible` records the UI's committed SDK-ready
state. Saves independently wait for `saved-data-ready` to prevent partial exports.

## Location links and visibility locks

Append `?location=Recreation%20Field` (or an alias such as `?location=RF`) to a
map URL, including `/share/<map-id>`. Names, aliases, partial names and IDs use
the navigation search. The target zooms to level 18, selects its polygon and
opens a popup docked to the right; navigation starts with that destination.
Other categories and drawings start hidden. Removing the parameter restores
normal visibility; an unrecognized location leaves the normal map available.

Each sidebar item has a **Copy link** button in both the editor and public map.
It copies the public `/share/<map-id>?location=<location-name>` URL and confirms
when copied. Existing links that use item IDs continue to work. Popups also have
a **Share** action that copies the corresponding location or event link.

Category and item editors offer **Always remain visible** alongside **Visible
to users**. This setting overrides location filtering and user visibility
switches. Categories apply the setting to their descendants. Independent item
locks also survive hiding their category. Labels retain their zoom limits.
These settings persist; URL filtering and user switches do not.

```sh
node --test tests/*.test.cjs
node tests/verify-map-locations.cjs
```

The browser runner uses the real ArcGIS SDK against a running dev server, with
fixture map/API responses. It covers aliases, destination defaults, nested
sidebar switches, docked popup content, changing/removing/invalid query values,
admin edits, save/reload, and a mobile shared iframe. It accepts
`PLAYWRIGHT_MODULE`, `CHROME_PATH` and `VERIFY_BASE_URL` and removes its temporary
fixture route when finished. Screenshots and results are written under
`tools/location-verification`.

## API records, event sharing and sidebar tabs

In Map Settings, each API source has a **Tab name** input. Existing sources
default to **Events**. Sources with the same name share a tab; **Home** is reserved
for categories and drawings. Labels persist independently of source order and
apply immediately without replacing the MapView.
Additional tabs are created only from configured API sources. Maps without any
API sources display Home only.

Each tab has **Hide all** and **Show all** controls for its own content. Home
controls all nested categories and drawings while honoring admin visibility
locks. Source-tab controls also apply to records that finish loading later.
Calendar filters compose with these switches.

Each API source also has a **Default date filter**. Existing sources start with
**All dates**. Rolling windows include today in Pacific time. In a source tab,
search and try a custom range with the same start and end date. Check that the
list and pins update without another feed request and that **Reset** restores
the saved default. Sources with different defaults in a shared tab use **Map
defaults** until a visitor chooses a range. Undated records appear under **All
dates**. Expand a **No map pin** result to read the details for a record whose
location could not be resolved.

Event links use `/share/<map-id>?event=<record-id>&source=<source-key>`. The source
key distinguishes identical record IDs from different APIs. The map fetches its
configured sources, finds the record, and uses its **location** field to resolve
the building. **location_at** remains display detail. The event and its building
stay visible, the building is highlighted, navigation defaults to that location,
and a docked popup contains the event's details. Selecting the building opens
its own popup content separately. Undated API records are also
supported. Unavailable records and source failures produce a status message.

```sh
node --test tests/*.test.cjs
node tests/verify-api-sharing.cjs
```

The browser runner checks readable and legacy links, popup sharing, API record
mapping, duplicate source IDs, tabs and bulk visibility, calendar composition,
live settings and persistence, and mobile iframe behavior using the real ArcGIS
SDK. Screenshots and results are under `tools/api-sharing-verification`.
