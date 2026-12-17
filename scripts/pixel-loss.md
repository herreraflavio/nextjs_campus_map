# Pixel Loss · December 2026

Pixel Loss uses the existing [public map](https://mapbuilder.ucmercedhub.com/share/6b1f3b442a369ce142aef0a6), originally named `place`. Run `node scripts/pixel-loss.cjs` to read its saved opening schedule in UTC. Before scheduling, the same command previews the proposed waves. It never changes the map.

## Schedule

The following times are Pacific. The [UC Merced registrar](https://registrar.ucmerced.edu/grade-deadlines) lists the final grade deadline for December 22, 2026 at noon.

| Pacific date and time | Change | Total open roofs |
| --- | --- | ---: |
| December 14, 8 PM | Open El Portal | 1 |
| December 15, 8 PM | Add Sentinel Rock, Administration Building, Granite Pass and Conference Center | 5 |
| December 16, 8 PM | Add seven roofs | 12 |
| December 17, 8 PM | Add ten roofs | 22 |
| December 18, 8 PM | Add fourteen roofs, including Kolligian Library | 36 |
| December 19, 8 PM | Add the remaining eighteen | 54 |
| December 21, noon | Players can paint only white | 54 |
| December 22, noon | Close painting and keep the final artwork available for export | 0 |

Roofs open in order of distance from the center of El Portal's bounding box. The configured grid size remains 0.8 m. The first view fits the open roofs, or El Portal alone before the event. A shared link to a specific location takes priority. Tap the timer for the schedule and a button to fit the current wave.

## Player rules

The information button beside the timer shows the current rules and a link to roof openings. Play as a guest or sign in from the profile icon. Tap the pencil, choose a color, tap inside an open roof, then place or replace the selected pixel. The pencil shows the current allowance and refill interval. Each pixel refills separately. There are 32 colors until the white-only phase. White paint covers the previous color and stays on the canvas. The event never erases the artwork automatically.

The rules and exported maps acknowledge the [UC Merced Library GIS Center](https://libguides.ucmerced.edu/GIS-Center/welcome), University of California, Merced. Print exports also retain the source layer credits.

## Owner controls

On a public event, open the pencil and **Event settings & history** to switch **Allow guest painting** on or off. It saves immediately and defaults to off for existing events. A guest shares a balance across roofs and tabs in the same browser. When browser storage is unavailable, the balance follows the current tab until reload. Signing in uses the account’s balance.

On a public map without an event, the owner can enable **Allow guest painting** under **Manage pixel areas**. This separate setting defaults to off. Guests can place or replace pixels inside the boundaries and follow each area's cooldown per browser. Erasing requires sign-in. Starting an event uses the event's own guest setting.

In the builder, choose the pencil and **Event settings & history**. Enter the opening, start of white-only painting, and closing in Pacific time. For a one-day finale, set the closing time first and select **Use the last 24 hours for white only**. **Save schedule** immediately redistributes the six roof groups at equal intervals across the color phase, replacing the 8 PM daily openings above. Changing the schedule can reopen or lock roofs and preserves the artwork and snapshot history.

The pixel count and refill interval apply to all buildings. The eraser is available only to the map owner and uses the same allowance. Once the event closes, painting and erasing stop for everyone.

**Save snapshot** records the current version. Selecting an earlier version shows its artwork without changing the active board. **Download map** uses the selected version. **Return to live canvas** resumes viewing current work. History is private to the owner. It preserves the last artwork from each hour with edits when the next hour's first edit arrives. The first whiteout edit also preserves the final full-color version. The most recent state stays on the board even if nobody paints again.

The history covers pixel colors. Keep the linked outlines and grid sizes stable during the event. Polygon names, popup text, and label placement come from the current map. The event uses original drawing prompts inspired by [campus housing](https://housing.ucmerced.edu/node/60), [the Lantern](https://hsri.ucmerced.edu/walking_meetings) and [Yosemite landmarks](https://www.nps.gov/yose/learn/nature/natural-resource-statistics.htm). The game identities are fictional.

## Launch review

The preview and production are separate. The preview selector jumps among simulated days with sample paintings. Use **Live clock** for the actual countdown. Each preview stage has its own isolated board.

El Portal starts with **The Gate**, a golden arch and a canyon road made from 705 ordinary pixels. The owner can view the original in the first manual snapshot. Players can paint over it once the roof opens. The other 53 roofs start blank.

The launch planner fills empty icon fields for the five categories and 54 buildings. Owner uploads take precedence. Keep the existing map ID, labels, geometry, and tiles. Verify that the public viewer and owner view show the correct phase. Keep simulated clocks and test paintings local.
