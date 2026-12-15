# Pixel Loss · December 2026

This draft uses the existing `place` map. Running `node scripts/pixel-loss.cjs` reads the source and prints the proposed waves. It does not activate the event or change the map.

## Schedule

The proposed schedule uses noon in Los Angeles for each change. The [UC Merced registrar](https://registrar.ucmerced.edu/grade-deadlines) lists the final grade deadline for December 22, 2026 at noon.

| Pacific date | Change | Total open roofs |
| --- | --- | ---: |
| December 15 | Open Kolligian Library | 1 |
| December 16 | Add four neighboring roofs | 5 |
| December 17 | Add seven roofs | 12 |
| December 18 | Add ten roofs | 22 |
| December 19 | Add fourteen roofs | 36 |
| December 20 | Add the remaining eighteen | 54 |
| December 21 | Players can paint only white | 54 |
| December 22 | Close painting and keep the final artwork available for export | 0 |

Roofs open in order of distance from the center of the library's bounding box. The configured grid size remains 0.8 m. The first view fits the open roofs, or the library alone before the event. A shared link to a specific location takes priority. Tap the timer for the schedule and a button to fit the current wave.

## Player rules

The information button beside the timer shows the current rules and a link to roof openings. Sign in and choose a color, tap inside an open roof, then place or replace the selected pixel. Everyone has a personal pool of ten pixels shared by all roofs. Each placement returns to that pool 30 seconds later. There are 32 colors until the white-only phase. White paint covers the previous color and stays on the canvas. The event never erases the artwork automatically.

The rules and exported maps acknowledge the [UC Merced Library GIS Center](https://libguides.ucmerced.edu/GIS-Center/welcome), University of California, Merced. Print exports also retain the source layer credits.

## Owner controls

In the builder, choose the pencil and **Event settings & history**. Enter the opening, start of white-only painting, and closing in Pacific time. For a one-day finale, set the closing time first and select **Use the last 24 hours for white only**. **Save schedule** updates the event immediately. The six existing roof groups open at equal intervals during the color phase. Changing the schedule can reopen or lock roofs and preserves the artwork and snapshot history.

The pixel count and refill interval apply to all buildings. The eraser is available only to the map owner and uses the same allowance. Once the event closes, painting and erasing stop for everyone.

**Save snapshot** records the current version. Selecting an earlier version shows its artwork without changing the active board. **Download map** uses the selected version. **Return to live canvas** resumes viewing current work. History is private to the owner. It preserves the last artwork from each hour with edits when the next hour's first edit arrives. The first whiteout edit also preserves the final full-color version. The most recent state stays on the board even if nobody paints again.

The history covers pixel colors. Keep the linked outlines and grid sizes stable during the event. Polygon names, popup text, and label placement come from the current map. The event uses original drawing prompts inspired by [campus housing](https://housing.ucmerced.edu/node/60), [the Lantern](https://hsri.ucmerced.edu/walking_meetings) and [Yosemite landmarks](https://www.nps.gov/yose/learn/nature/natural-resource-statistics.htm). The game identities are fictional.

## Launch review

The preview and production are separate. The preview selector jumps among simulated days with sample paintings. Use **Live clock** for the actual countdown. Each preview stage has its own isolated board.

After approval, recheck the source configuration and polygon geometry, archive the source board and map, deploy the event-aware code, and apply the reviewed title, popup descriptions, sidebar icons, and event configuration to `place`. The launch planner fills empty icon fields for the five categories and 54 buildings. Owner uploads take precedence. Start the event with a blank pixel layer. Keep the existing map ID, labels, geometry, and tiles. Verify that the public viewer and owner view show the correct phase. A preview stage's synthetic data and simulated clock must stay local.
