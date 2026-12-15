// Read-only launch planner. Building IDs refer to the existing polygons on place.
// Run with node scripts/pixel-loss.cjs to inspect the waves without writing to Mongo.
const { MongoClient, ObjectId } = require("mongodb");
const mapId = "6b1f3b442a369ce142aef0a6";
const day = 86_400_000;
const endAt = Date.parse("2026-12-22T12:00:00-08:00");
const startAt = Date.parse("2026-12-14T20:00:00-08:00");
const whiteAt = endAt - day;
const waveSizes = [1, 5, 12, 22, 36, 54];
const opener = "place-building-30"; // El Portal

// Original game identities and drawing prompts. These are not official
// nicknames or claims about the historical origins of the building names.
const stories = {
  15: ["The Lantern", "The first light on campus. Draw a glowing window, an open book or a tiny midnight reader."],
  10: ["The Margins", "Fill the edges of a page with paper planes and doodles."],
  11: ["Chalk Cliffs", "Build a cliff from white chalk marks. Leave a ledge for the next artist."],
  49: ["Echo Canyon", "Answer a shape on Chalk Cliffs with its mirror image."],
  22: ["The Loom", "Weave a ribbon of color through a grid of code."],
  60: ["Orbit Garden", "Draw a galaxy small enough to fit inside a cell."],
  12: ["Copper Ridge", "Lay copper circuit trails and link them with glowing nodes."],
  13: ["Circuit Falls", "Send a waterfall of blue pixels down from Copper Ridge."],
  7: ["The Commons", "Start a skyline of little houses, one neighbor at a time."],
  21: ["Solar Orchard", "Plant a row of sunflowers with solar panels for leaves."],
  30: ["El Portal · The Gate", "Frame a road through the canyon in an arch of gold. What waits on the other side?"],
  20: ["Glacier Point · The Lookout", "Build a sunset above Half Dome, as seen from the Yosemite overlook."],
  18: ["Granite Pass · The Crossing", "Trace a path between two granite peaks and mark the summit with a flag."],
  19: ["Sentinel Rock · The Watch", "Place a silver moon above a tall granite sentinel. Give it a night sky."],
  34: ["Calaveras · The Grove", "Stack russet trunks, then join the crowns into one sequoia canopy."],
  66: ["Cathedral · The Spires", "Give Cathedral Peak a stained-glass sky in violet, gold and blue."],
  24: ["Fresno · Blossom Trail", "Run a trail of pink blossoms through rows of green."],
  63: ["Half Dome · The Summit", "Build the unmistakable half-curve in granite gray and catch the last orange light."],
  26: ["Kern · Whitewater", "Thread a whitewater river between dark rocks. Add a tiny raft."],
  25: ["Kings · The Canyon", "Cut a blue river through layered canyon walls, one bend at a time."],
  27: ["Madera · The Timberline", "Lay a patchwork of pine silhouettes against the last light of day."],
  14: ["Mariposa · The Monarchs", "Join two orange wings with a black spine and scatter white spots along the edges."],
  33: ["Merced · Riverkeepers", "Follow the Merced River in blue. Build a bridge where two sections meet."],
  23: ["San Joaquin · The Delta", "Branch one waterway into dozens of channels, with green islands in between."],
  17: ["Stanislaus · The Rapids", "Alternate cyan and white to make the river tumble across the roof."],
  67: ["Tenaya · The Mirror", "Reflect the Sierra skyline in the still blue of Tenaya Lake."],
  16: ["Tulare · The Lakebed", "Fill a dry basin with bands of blue. Leave a small island for the birds."],
  35: ["Tuolumne · The Meadows", "Lay down a green meadow and invite a different wildflower into every gap."],
  31: ["Clock Tower", "Build a clock face and set its hands to noon."],
  32: ["The Round Table", "Seat a council of tiny creatures around a circular table."],
  44: ["Crayon Hill", "Use chunky blocks of primary colors to draw a favorite toy."],
  106: ["East Star", "Make a constellation with a bright star at its eastern edge."],
  9: ["The Compass", "Draw a compass rose that points the way to the library."],
  78: ["Switchback Road", "Wind a yellow line between a row of tiny parked cars."],
  6: ["Beacon Hill", "Make concentric rings of light around a single blue dot."],
  40: ["The Front Porch", "Roll out a welcome mat with a message for the next visitor."],
  39: ["The Blue Lagoon", "Set out lane lines, then add a school of fish swimming against the flow."],
  37: ["Victory Peak", "Make a medal with a ribbon in campus colors."],
  81: ["Bento Bay", "Divide the roof into compartments and fill them with tiny lunches."],
  36: ["Bobcat Bluff", "Build a giant paw print with four little toe pads."],
  5: ["The Dynamo", "Set a bright bolt of lightning against a dark sky."],
  46: ["Firefly Field", "Scatter pinpricks of yellow light in a field of deep green."],
  77: ["Brass Works", "Start a brass gear and leave room for its neighbor to turn."],
  4: ["The Workshop", "Fit a second gear against the first and give it a silver rim."],
  45: ["Glass Garden", "Grow curling green vines under a little glass roof."],
  103: ["North Bowl", "Fill a bowl with stars and tip them into the night sky."],
  100: ["High Tide", "Paint the crest of a rising wave in sea green."],
  101: ["Low Tide", "Leave a line of shells where the water ran back out."],
  3: ["The Archive", "Stack glowing server lights into a pattern that repeats."],
  105: ["Dawn Lab", "Send a beam of white light through a rainbow prism."],
  104: ["The Signal", "Transmit a pattern of dots and dashes across the roof."],
  102: ["Spark Hollow", "Fan an orange spark into a spiral of glowing embers."],
  29: ["The Courtyard", "Tile a courtyard with a pattern that neighboring halls can continue."],
  28: ["Midnight Diner", "Build a neon sign and a stack of pancakes for the late shift."],
};

function center(area) {
  return [0, 1].map(i => {
    const values = area.vertices.map(p => p[i]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });
}

// The existing icon field accepts local SVG views as well as owner uploads.
// Only the launch draft gets the game artwork.
function sidebarIcon(item) {
  if (item.iconUrl?.trim() || !/^place-(building-\d+|roofs-[0-4])$/.test(item.id)) return item;
  return { ...item, iconUrl: "/assets/icons/pixel-loss.svg#" + item.id };
}

function prepare(map, board) {
  if (String(map._id) !== mapId || String(board._id) !== mapId || board.event ||
      board.areas.length !== waveSizes.at(-1) || map.polygons.length !== board.areas.length) {
    throw new Error("The source map or board changed. Review the launch plan.");
  }
  const first = board.areas.find(a => a.polygonId === opener);
  if (!first) throw new Error("Missing opening roof.");
  const [x, y] = center(first);
  const distance = area => {
    const [cx, cy] = center(area);
    return Math.hypot(cx - x, cy - y);
  };
  const ordered = [...board.areas].sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id));
  const unlocks = Object.fromEntries(ordered.map((a, i) => [a.id, startAt + waveSizes.findIndex(n => i < n) * day]));
  const event = { name: "Pixel Loss", startAt, whiteAt, endAt, seconds: 30, limit: 10, unlocks,
    credit: "UC Merced Library GIS Center, University of California, Merced" };
  const polygons = map.polygons.map(p => {
    const id = p.attributes.id;
    const area = ordered.find(a => a.polygonId === id);
    const story = stories[id.replace("place-building-", "")];
    if (!area || !story || area.pixelSize !== 0.8) throw new Error("Check building " + id);
    const prompt = "<p><strong>" + story[0] + "</strong></p><p>" + story[1] +
      "</p><p>Tap the Pixel Loss timer for opening times.</p>";
    const old = p.attributes.description ?? "";
    const keep = old === "<p>Choose <strong>Paint a pixel</strong> and zoom in to paint this roof.</p>" ? "" : old;
    return { ...p, attributes: { ...sidebarIcon(p.attributes), description: prompt + keep } };
  });
  const categories = map.categories.map(sidebarIcon);
  return { title: event.name, polygons, categories, event, ordered };
}

async function readSource() {
  require("@next/env").loadEnvConfig(process.cwd());
  const client = new MongoClient(process.env.MONGODB_URI);
  try {
    const db = client.db("campusmap");
    const _id = new ObjectId(mapId);
    const map = await db.collection("maps").findOne({ _id });
    const board = await db.collection("mapPixelBoards").findOne({ _id }, {
      projection: { areas: 1, version: 1, configVersion: 1, event: 1 },
    });
    // Once scheduled, report the owner's saved waves without reapplying the draft.
    const plan = board?.event ? {
      title: map.title, polygons: map.polygons, categories: map.categories,
      event: board.event, ordered: board.areas,
    } : prepare(map, board);
    return { map, board, plan };
  } finally { await client.close(); }
}

module.exports = { readSource, prepare, sidebarIcon };
if (require.main === module) readSource().then(({ plan: { event, ordered } }) => {
  for (const at of [...new Set(Object.values(event.unlocks))].sort((a, b) => a - b)) {
    const names = ordered.filter(a => event.unlocks[a.id] === at).map(a => a.name);
    console.log(new Date(at).toISOString(), "+" + names.length, names.join(", "));
  }
  console.log("White only", new Date(event.whiteAt).toISOString(), "Close", new Date(event.endAt).toISOString());
}).catch(e => { console.error(e.message); process.exitCode = 1; });
