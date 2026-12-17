const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/app', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(
    name => mocks[name] ?? (name.startsWith('@/app/types/') ? load(name.slice(6) + '.ts') : require(name)), module, module.exports);
  return module.exports;
}

const grid = load('types/pixelGrid.ts');
const west = {
  id: 'west', name: 'West', pixelSize: grid.DEFAULT_PIXEL_SIZE, cooldownSeconds: 60,
  vertices: [[0, -10], [20, -10], [20, 10], [0, 10]],
};
const east = {
  ...west, id: 'east', name: 'East', pixelSize: 10, cooldownSeconds: 0,
  vertices: west.vertices.map(([x, y]) => [x + 25, y]),
};

const print = load('helper/printPng.ts');
const rendering = load('components/map/pixels/drawPixelLayer.ts', { '@/app/types/pixelGrid': grid });
const geometry = load('components/map/print/geometry.ts', { '@/app/types/pixelGrid': grid });
const tiles = load('components/map/print/tiles.ts', { './geometry': geometry });
const settingsRef = { current: { constraints: null, center: { x: -120, y: 37 }, zoom: 16 } };
const source = load('components/map/print/source.ts', { './geometry': geometry, '../arcgisRefs': { settingsRef } });
const arcgis = load('components/map/print/arcgis.ts', { './source': source, './geometry': geometry });
const frames = load('components/map/print/frames.ts');
const sheet = load('components/map/print/sheet.ts', { './frames': frames });
const exporter = load('components/map/exportMap.ts', {
  '@/app/helper/printPng': print, './pixels/drawPixelLayer': rendering,
  './print/geometry': geometry, './print/tiles': tiles, './print/arcgis': arcgis, './print/sheet': sheet,
});

test('print filenames are safe and include the selected resolution', () => {
  assert.equal(exporter.mapFilename('  place  '), 'place-300ppi.png');
  assert.equal(exporter.mapFilename('../South:Gate?'), 'South Gate-300ppi.png');
  assert.equal(exporter.mapFilename(''), 'map-300ppi.png');
  assert.equal(exporter.mapFilename('place', 150), 'place-150ppi.png');
});

test('Pixel Loss records one PNG download on the correct site without sharing print or link details', t => {
  const { trackPixelLossDownload } = load('helper/pixelLossAnalytics.ts');
  const origin = 'https://mapbuilder.ucmercedhub.com';
  const id = '6b1f3b442a369ce142aef0a6';
  const events = [];
  const previous = global.window;
  t.after(() => {
    if (previous === undefined) delete global.window;
    else global.window = previous;
  });
  const win = global.window = { parent: {}, plausible: (...args) => events.push(args) };
  win.location = new URL(origin + '/share/' + id + '?embed=pixelloss');
  trackPixelLossDownload();
  assert.deepEqual(events, [['Pixel Loss PNG Download', { url: 'https://pixelloss.ucmercedhub.com/' }]]);

  win.parent = win;
  for (const route of ['/share/', '/page/']) {
    const url = origin + route + id;
    win.location = new URL(url + '?location=El+Portal#detail');
    trackPixelLossDownload();
    assert.deepEqual(events.at(-1), ['Pixel Loss PNG Download', { url }]);
  }
  for (const url of [origin + '/share/other', origin + '/maps/' + id, 'http://localhost:3000/share/' + id]) {
    win.location = new URL(url);
    trackPixelLossDownload();
  }
  assert.equal(events.length, 3);
  win.location = new URL(origin + '/share/' + id);
  delete win.plausible;
  assert.doesNotThrow(trackPixelLossDownload);
  win.plausible = () => { throw new Error('Tracker blocked'); };
  assert.doesNotThrow(trackPixelLossDownload);
});

test('whole map includes offscreen art, visible drawings and configured bounds, excluding edits', () => {
  const point = (x, y, visible = true) => ({
    visible, geometry: { type: 'point', x, y }, clone() { return { ...this }; },
  });
  const layers = [
    { id: 'editing', visible: true, type: 'graphics', graphics: { toArray: () => [point(900, 900)] } },
    { id: 'finalized', visible: true, type: 'graphics', graphics: { toArray: () => [point(430, 90), point(700, 1000, false)] } },
  ];
  const view = { map: { findLayerById() {}, layers: { toArray: () => layers } },
    extent: { xmin: 1, xmax: 5, ymin: 2, ymax: 7 } };
  settingsRef.current.constraints = { xmin: -250, xmax: 250, ymin: -100, ymax: 80 };
  const snap = source.snapshot(view, { areas: [west, east], paint: {} });
  assert.deepEqual(snap.extents.whole, { xmin: -250, xmax: 430, ymin: -100, ymax: 90 });
  assert.deepEqual(snap.extents.art, { xmin: 0, xmax: 45, ymin: -10, ymax: 10 });
  assert.deepEqual(snap.extents.view, view.extent);
  assert.equal(snap.available.tiles, false);
  assert.equal(snap.graphics.get('finalized').length, 1);
  assert.equal(snap.graphics.has('editing'), false);
  const layout = geometry.defaultLayout(snap);
  assert.equal(layout.coverage, 'whole');
  for (const coverage of ['whole', 'art', 'view']) {
    const b = snap.extents[coverage];
    const fit = geometry.pageFor(snap, { ...layout, coverage, center: geometry.midpoint(b) }, 'pine');
    assert.ok(fit.bounds.xmin <= b.xmin && fit.bounds.xmax >= b.xmax);
    assert.ok(fit.bounds.ymin <= b.ymin && fit.bounds.ymax >= b.ymax);
  }
  settingsRef.current.constraints = null;
});

test('exports follow the viewed basemap and respect campus tile visibility without changing the owner settings', () => {
  const previous = settingsRef.current;
  const url = 'https://example.test/{level}/{col}/{row}.png';
  const saved = { ...previous, baseMap: 'arcgis/light-gray', mapTile: url };
  settingsRef.current = Object.freeze(saved);
  try {
    const campus = { id: 'campus-xyz', type: 'web-tile', visible: true };
    const map = { basemap: {}, layers: { toArray: () => [campus] },
      findLayerById(id) { return id === campus.id ? campus : undefined; } };
    const view = { map, extent: { xmin: 1, xmax: 5, ymin: 2, ymax: 7 } };
    const capture = () => source.snapshot(view, { areas: [west], paint: {} });
    for (const id of [null, 'arcgis/dark-gray', 'osm/standard', 'arcgis/imagery/standard']) {
      map.basemap = id ? { style: { id } } : {};
      for (const visible of [true, false]) {
        campus.visible = visible;
        const preview = capture();
        assert.equal(preview.basemap, id ?? saved.baseMap);
        assert.equal(preview.template, visible ? url : null);
        assert.equal(geometry.defaultLayout(preview).layers.tiles, visible);
        assert.ok(preview.available.pixels);
      }
    }
    assert.equal(settingsRef.current, saved);
  } finally {
    settingsRef.current = previous;
  }
});

test('a satellite default keeps the campus graphic out of downloads until the viewer enables it', () => {
  const previous = settingsRef.current;
  const saved = { ...previous, baseMap: 'arcgis/imagery/standard', mapTileVisible: false,
    mapTile: 'https://example.test/{level}/{col}/{row}.png' };
  settingsRef.current = Object.freeze(saved);
  try {
    for (const id of ['campus-xyz', 'campus-tiles']) {
      const campus = { id, visible: saved.mapTileVisible };
      const map = { basemap: {}, layers: { toArray: () => [campus] },
        findLayerById: name => name === id ? campus : undefined };
      const view = { map, extent: { xmin: 0, ymin: 0, xmax: 50, ymax: 50 } };
      const capture = () => source.snapshot(view, { areas: [west], paint: { west: { '1_0': '#445566' } } });
      const original = capture();
      assert.equal(original.basemap, saved.baseMap);
      assert.equal(original.template, null);
      const { layers } = geometry.defaultLayout(original);
      assert.ok(layers.base && layers.pixels && !layers.tiles);
      campus.visible = true;
      assert.equal(geometry.defaultLayout(capture()).layers.tiles, true);
      assert.equal(original.available.tiles, false);
    }
  } finally {
    settingsRef.current = previous;
  }
});

test('print resolution and paper orientation are independent of the screen and preserve framing', () => {
  const snap = { extents: { whole: { xmin: -2000, xmax: 2000, ymin: -1000, ymax: 1000 } } };
  const layout = { ...geometry.defaultLayout(snap), aspect: 'photo' };
  const page = geometry.pageFor(snap, layout, 'pine');
  const preview = geometry.pageFor(snap, layout, 'pine', true);
  const portrait = geometry.pageFor(snap, { ...layout, dpi: 150, portrait: true }, 'none');
  assert.deepEqual([page.width, page.height, portrait.width, portrait.height], [3600, 2400, 1200, 1800]);
  assert.equal(preview.width, 1024);
  assert.ok(Math.abs(preview.bounds.ymax - page.bounds.ymax) < preview.resolution * 2);
  assert.equal(geometry.pageFor(snap, { ...layout, zoom: 1 }, 'pine').resolution, page.resolution / 2);
  assert.deepEqual(geometry.pan(page, [12, 30]), { x: -12 * page.resolution, y: 30 * page.resolution });
  const tooLarge = geometry.pageFor(snap, { ...layout, dpi: 600, inches: 24 }, 'none');
  assert.match(exporter.printError(tooLarge, null), /smaller size/);
  assert.ok(geometry.tileRange(tooLarge, geometry.autoLevel(tooLarge)).count <= geometry.MAX_TILES);
  assert.match(exporter.printError(page, 23), /Auto/);
  assert.ok(geometry.autoLevel(page) > geometry.autoLevel(preview));
  const finest = geometry.tileLevel(page, 'finest');
  assert.ok(geometry.tileRange(page, finest).count <= geometry.MAX_TILES);
  assert.ok(geometry.tileRange(page, finest + 1).count > geometry.MAX_TILES);
  assert.equal(geometry.tileLevel(page, 15), 15);
  assert.equal(geometry.sourceLevel({ resolution: 0.0001 }), 23);
});

test('tile requests share exact edges, preserve sparse coverage and release decoded images', async () => {
  const { WORLD } = geometry;
  const page = { bounds: { xmin: -WORLD / 2, xmax: WORLD / 2, ymin: -WORLD / 2, ymax: WORLD / 2 },
    resolution: WORLD / 501 };
  assert.equal(tiles.tileUrl('https://{subDomain}.test/{z}/{x}/{y}', 1, 0, 1), 'https://b.test/1/0/1');
  const originalFetch = global.fetch, originalBitmap = global.createImageBitmap;
  const calls = [], draws = [];
  let closed = 0;
  global.fetch = async (url) => {
    calls.push(url);
    return new Response('tile', { status: url === '/1/1/1' ? 403 : 200 });
  };
  global.createImageBitmap = async () => ({ close() { closed++; } });
  try {
    const ctx = { drawImage(bitmap, ...args) { draws.push(args); } };
    const run = signal => tiles.stitchTiles(ctx, '/{level}/{col}/{row}', page, 1, signal, () => {});
    assert.deepEqual(await run(new AbortController().signal), { missing: 1, count: 4 });
    assert.deepEqual(calls.sort(), ['/1/0/0', '/1/0/1', '/1/1/0', '/1/1/1']);
    assert.deepEqual(draws.sort(), [[0, 0, 251, 251], [0, 251, 251, 250], [251, 0, 250, 251]]);
    assert.equal(closed, 3);
    await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' });
    assert.equal(calls.length, 4);
  } finally {
    global.fetch = originalFetch;
    if (originalBitmap) global.createImageBitmap = originalBitmap;
    else delete global.createImageBitmap;
  }
});

test('print labels scale with physical size and respect parent visibility and zoom', () => {
  const label = (parentId, showAtZoom) => ({
    attributes: { parentId, showAtZoom, text: 'Library', fontSize: 12 },
    geometry: { x: 0, y: 0, spatialReference: { isGeographic: true } },
  });
  const snap = { view: { zoom: 17, resolution: 1 }, graphics: new Map([
    ['finalized', [{ attributes: { id: 'show' } }]],
    ['labels', [label('hidden', 16), label('show', 18), label('show', 16)]],
  ]) };
  const text = [];
  const positions = [];
  const ctx = { save() {}, restore() {}, strokeText() {}, translate(x, y) { positions.push([x, y]); },
    rotate(angle) { assert.equal(angle, 0); }, fillText(...args) { text.push(args); } };
  arcgis.renderLabels(ctx, snap, { inches: 12 }, { width: 3600, height: 1800, resolution: .32,
    bounds: { xmin: -32, ymax: 64 } });
  assert.deepEqual(text, [['Library', 0, 0]]);
  assert.deepEqual(positions, [[100, 200]]);
  assert.match(ctx.font, /50px/);
});

test('a print sets a single 300 ppi PNG density chunk without changing image data', async () => {
  // A 1 × 1 image with a preexisting 1000 pixels/metre pHYs chunk.
  const input = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVR4nGNgEFQCAABIADRkkDkIAAAAAElFTkSuQmCC', 'base64');
  const offset = input.indexOf('pHYs') - 4;
  const header = input.subarray(0, offset);
  const pixels = input.subarray(offset + 21);
  // 11811 pixels/metre on both axes, unit 1, followed by the CRC.
  const expected = Buffer.concat([header, Buffer.from('000000097048597300002e2300002e230178a53f76', 'hex'), pixels]);
  for (const original of [input, Buffer.concat([header, pixels]), expected]) {
    const result = await print.withPrintDensity(new Blob([original]));
    assert.equal(result.type, 'image/png');
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), expected);
  }
  for (const dpi of [96, 150, 200, 450, 600]) {
    const png = Buffer.from(await (await print.withPrintDensity(new Blob([input]), dpi)).arrayBuffer());
    assert.equal(png.readUInt32BE(offset + 8), Math.round(dpi / .0254));
    assert.equal(png.readUInt32BE(offset + 12), Math.round(dpi / .0254));
    assert.deepEqual(png.subarray(offset + 21), pixels);
  }
  await assert.rejects(print.withPrintDensity(new Blob(['not a PNG'])), /Invalid PNG/);
});

test('empty areas show the same clipped blue grid before and during painting, never in print', () => {
  const area = { ...west, borderWidth: 0 };
  const editing = { draft: [], point: null };
  function strokes(cellSize, options, roof = area) {
    const resolution = grid.gridFor(roof).step / cellSize;
    const frame = { center: { x: 0, y: 0 }, screen: { x: 30, y: 30 }, resolution, rotation: 0,
      extent: { xmin: -1, ymin: -11, xmax: 21, ymax: 11 } };
    let clipped = false, starts;
    const result = [];
    const ctx = {
      save() {}, restore() { clipped = false; }, translate() {}, rotate() {}, scale() {}, fill() {},
      getTransform: () => ({ a: 1 / resolution, d: -1 / resolution, e: 30, f: 30 }),
      beginPath() { starts = []; }, closePath() {}, clip() { clipped = true; },
      moveTo(x, y) { starts.push([x, y]); }, lineTo() {},
      stroke() { result.push({ clipped, starts, color: this.strokeStyle, width: this.lineWidth / resolution }); },
    };
    rendering.drawPixelLayer(ctx, frame, { areas: [roof], paint: {}, showGridOnLoad: !!options.showGrid }, options);
    return result;
  }
  for (const size of [1.68, 3.37, 12]) {
    const [lines, outline] = strokes(size, { showGrid: true });
    const [active] = strokes(size, { showGrid: true, editing });
    assert.equal(lines.clipped, true);
    assert.deepEqual(lines.starts, [[0, -10], [5, -10], [10, -10], [15, -10], [0, -10], [0, -5], [0, 0], [0, 5]]);
    assert.deepEqual(active.starts, lines.starts);
    assert.ok(lines.width <= 1);
    assert.equal(outline.clipped, false);
    assert.equal(outline.color, '#145fc4');
    assert.deepEqual(strokes(size, {}), []);
    assert.deepEqual(strokes(size, { showGrid: true, editing, print: true }), []);
    assert.deepEqual(strokes(size, { showGrid: true }, { ...area, locked: true }), []);
  }
  assert.deepEqual(strokes(.84, { showGrid: true })[0].starts, [[0, -10], [10, -10], [0, -10], [0, 0]]);
  assert.equal(strokes(3.37, { editing }).length, 1);
  assert.equal(strokes(7, { editing }).length, 2);
});

test('panning only paints visible cells and picks up replacements and erases on the next frame', () => {
  const colors = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    translate() {}, rotate() {}, scale() {}, clip() {}, fillRect() { colors.push(this.fillStyle); },
  };
  const draw = (paint, xmin) => {
    colors.length = 0;
    const frame = { center: { x: xmin + 2, y: -8 }, screen: { x: 10, y: 10 }, resolution: .2,
      rotation: 0, extent: { xmin, xmax: xmin + 4, ymin: -10, ymax: -6 } };
    rendering.drawPixelLayer(ctx, frame, { areas: [{ ...west, borderWidth: 0 }], paint: { west: paint } });
    return colors;
  };
  const first = { '0_0': '#112233', '2_0': '#445566', '0_2': '#abcdef' };
  assert.deepEqual(draw(first, 3), ['#112233']);
  assert.deepEqual(draw(first, 11), ['#445566']);
  assert.deepEqual(draw({ ...first, '2_0': '#000000' }, 11), ['#000000']);
  assert.deepEqual(draw({}, 11), []);
});

test('print pixels use frozen map coordinates, clip to roofs and omit the editor and offscreen areas', () => {
  const view = {
    width: 100, height: 80, resolution: 1, rotation: 0, center: { x: 10, y: 0 },
    extent: { xmin: 0, ymin: -10, xmax: 20, ymax: 10 }, toScreen: () => ({ x: 50, y: 40 }),
  };
  const frame = rendering.pixelFrame(view);
  view.center.x = 500;
  view.extent.xmax = 500;
  const colors = [], strokes = [];
  let clips = 0;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    translate(x, y) { assert.deepEqual([x, y], [50, 40]); },
    rotate() {}, scale() {}, stroke() { strokes.push(this.strokeStyle); }, clip() { clips++; },
    getTransform: () => ({ a: 3.25, d: -3.25, e: 50, f: 40 }),
    fillRect(x, y, width) { colors.push({ x, width, color: this.fillStyle }); },
  };
  rendering.drawPixelLayer(ctx, frame, {
    areas: [west, east], paint: { west: { '0_0': '#112233', '1_0': '#445566' }, east: { '0_0': '#abcdef' } },
  }, { print: true, showGrid: true, editing: { draft: [[1, 2], [3, 4]], point: [2, 2], selectedId: 'west' } });
  assert.equal(clips, 1);
  assert.deepEqual(strokes, ['#000']);
  assert.deepEqual(colors.map(cell => cell.color), ['#112233', '#445566']);
  assert.equal(colors[0].x + colors[0].width, colors[1].x);
  assert.equal(colors[0].x * 3.25 + 50, 18);
  for (const options of [{}, { print: true, showGrid: true, editing: { draft: [], point: null } }]) {
    strokes.length = colors.length = 0;
    rendering.drawPixelLayer(ctx, frame, {
      areas: [{ ...west, polygonId: 'roof', borderWidth: 0 }], paint: { west: { '0_0': '#112233' } }, showGridOnLoad: true,
    }, options);
    assert.deepEqual(strokes, []);
    assert.deepEqual(colors.map(cell => cell.color), ['#112233']);
  }
});

test('polygon symbols and boundary labels share CSS pixel offsets, clockwise rotation and print scaling', () => {
  const { labelSymbol } = load('types/mapLabel.ts');
  const label = { text: 'North', offsetX: -8, offsetY: 10, rotation: 45, fontSize: 18 };
  const symbol = labelSymbol(label);
  assert.deepEqual([symbol.xoffset, symbol.yoffset, symbol.angle, symbol.font.size], [-6, 7.5, 45, 18]);
  const calls = [];
  const ctx = { save() {}, restore() {}, strokeText() {},
    translate(x, y) { calls.push([x, y]); }, rotate(a) { calls.push(a); }, fillText(text) { calls.push(text); } };
  const frame = { center: { x: 10, y: 0 }, screen: { x: 100, y: 50 }, rotation: 0, resolution: .5 };
  rendering.drawAreaLabels(ctx, frame, { areas: [{ ...west, label }] }, 2);
  assert.deepEqual(calls, [[84, 30], Math.PI / 4, 'North']);
  assert.match(ctx.font, /48px/);
});

test('map-scaled labels rotate with the map and keep the same proportions across zoom, preview and export', () => {
  const { labelSymbol } = load('types/mapLabel.ts');
  const label = { parentId: 'hall', text: 'Fresno', fontSize: 9, haloSize: 1.5, rotation: -90,
    offsetX: 30, offsetY: 4, referenceResolution: .5, showAtZoom: null, hideAtZoom: null };
  const symbol = labelSymbol(label, .25, 90);
  assert.equal(symbol.font.size, 18);
  assert.equal(symbol.haloSize, 3);
  assert.equal(symbol.angle, 0);
  assert.ok(Math.abs(symbol.xoffset - 6) < 1e-6);
  assert.equal(symbol.yoffset, -45);
  const fixed = labelSymbol({ ...label, referenceResolution: undefined }, .25, 90);
  assert.deepEqual([fixed.font.size, fixed.xoffset, fixed.yoffset, fixed.angle], [9, 22.5, 3, -90]);

  const calls = [];
  const ctx = { save() {}, restore() {}, strokeText() {}, fillText(text) { calls.push(text); },
    translate(x, y) { calls.push([x, y]); }, rotate(a) { calls.push(a); } };
  const frame = { center: { x: 0, y: 0 }, screen: { x: 100, y: 100 }, rotation: 90, resolution: .25 };
  const board = { areas: [{ ...west, polygonId: 'hall' }] };
  const linked = new Map([['hall', { point: [0, 0], label }]]);
  rendering.drawAreaLabels(ctx, frame, board, 1, linked);
  assert.deepEqual(calls.splice(0), [[108, 160], 0, 'Fresno']);
  assert.match(ctx.font, /24px/);

  const snap = { view: { zoom: 10, resolution: 80 }, graphics: new Map([
    ['finalized', [{ attributes: { id: 'hall' } }]],
    ['labels', [{ attributes: label, geometry: { x: 0, y: 0, spatialReference: {} } }]],
  ]) };
  for (const [width, resolution, inches] of [[900, 1, 12], [3600, .25, 12], [3600, .25, 24]]) {
    arcgis.renderLabels(ctx, snap, { inches }, { width, height: width / 2, resolution, bounds: { xmin: -50, ymax: 40 } });
    assert.deepEqual(calls.splice(0), [[65 / resolution, 38 / resolution], -Math.PI / 2, 'Fresno']);
    assert.equal(ctx.font, 'bold ' + 6 / resolution + 'px Arial, sans-serif');
    assert.equal(ctx.lineWidth, 2 / resolution);
  }
});
