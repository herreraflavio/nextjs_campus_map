const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { ObjectId } = require('mongodb');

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
const { watchPixelClicks } = load('components/map/pixels/pixelClicks.ts');
const { highlightSketchBoundaries } = load('components/map/admin/sketchBoundaries.ts');
const guests = load('../lib/pixelGuest.ts');
process.env.NEXTAUTH_SECRET = 'local-pixel-tests-only';
const west = {
  id: 'west', name: 'West', pixelSize: grid.DEFAULT_PIXEL_SIZE, cooldownSeconds: 60,
  vertices: [[0, -10], [20, -10], [20, 10], [0, 10]],
};
const east = {
  ...west, id: 'east', name: 'East', pixelSize: 10, cooldownSeconds: 0,
  vertices: west.vertices.map(([x, y]) => [x + 25, y]),
};

test('drawing highlights only linked, borderless polygons and leaves their symbols untouched', async () => {
  const boundary = { attributes: { id: 'roof' }, geometry: { type: 'polygon' },
    symbol: { color: [0, 40, 86, 0], outline: { width: 0 } } };
  const original = structuredClone(boundary);
  const layer = { graphics: { toArray: () => [
    boundary, { ...boundary, attributes: { id: 'other' } }, { ...boundary, geometry: { type: 'point' } },
  ] } };
  const areas = [{ ...west, polygonId: 'roof', borderWidth: 0, needsSync: true },
    { ...east, polygonId: 'other', borderWidth: 2 }];
  const calls = [], styles = [];
  const view = {
    highlights: { some: fn => styles.some(fn), add: style => styles.push(style) },
    whenLayerView: async () => ({
      highlight(graphics, options) {
        calls.push({ graphics, name: options.name });
        return { remove: () => calls.push('removed') };
      },
    }),
  };
  const stop = highlightSketchBoundaries(view, layer, areas);
  await Promise.resolve();
  assert.equal(styles.length, 1);
  assert.deepEqual(calls, [{ graphics: [boundary], name: styles[0].name }]);
  assert.equal(calls[0].graphics[0], boundary);
  stop();
  assert.deepEqual(boundary, original);
  assert.equal(areas[0].borderWidth, 0);
  assert.equal(highlightSketchBoundaries(view, layer, [{ ...west, borderWidth: 0 }]), undefined);
  // Stopping before ArcGIS resolves the layer view must not leave a highlight.
  highlightSketchBoundaries(view, layer, areas)();
  await Promise.resolve();
  assert.deepEqual(calls.slice(1), ['removed']);
});

test('left clicks and taps select while a secondary mouse click paints its own point once', () => {
  const handlers = new Map(), picks = [], labels = [];
  const view = {
    on(name, handler) {
      handlers.set(name, handler);
      return { remove: () => handlers.delete(name) };
    },
  };
  function click(button, pointerType, x) {
    const event = { button, x, y: 3, native: { pointerType }, mapPoint: { x, y: -4 }, stopPropagation() {} };
    // A delayed click must not select again after an immediate placement.
    handlers.get('immediate-click')?.(event);
    handlers.get('click')?.(event);
  }
  const stop = watchPixelClicks(view, (point, action) => picks.push([point, action]), x => {
    if (x !== 12) return false;
    labels.push(x);
    return true;
  });
  click(0, 'mouse', 1);
  click(2, 'mouse', 33);
  click(0, 'touch', 4);
  click(0, 'mouse', 12);
  click(1, 'mouse', 6);
  click(2, 'touch', 7);
  click(2, 'pen', 8);
  assert.deepEqual(picks, [[[1, -4], 'select'], [[33, -4], 'place'], [[4, -4], 'select']]);
  assert.deepEqual(labels, [12]);
  stop();
  assert.equal(handlers.size, 0);

  const stopBrowsing = watchPixelClicks(view, null, x => { labels.push(x); return true; });
  assert.equal(handlers.has('immediate-click'), false);
  click(2, 'mouse', 5);
  click(0, 'mouse', 9);
  assert.deepEqual(labels, [12, 9]);
  stopBrowsing();
  assert.equal(handlers.size, 0);
});

test('a stable geographic grid uses each boundary’s size and corrects for latitude', () => {
  assert.equal(grid.DEFAULT_PIXEL_SIZE, 5);
  assert.equal(grid.pickCell(west, [1, -9]).key, '0_0');
  assert.equal(grid.pickCell(west, [6, -6]).key, '1_0');
  assert.equal(grid.pickCell(east, [31, -6]).key, '0_0');
  const y60 = 6378137 * Math.acosh(2);
  const north = { ...west, vertices: west.vertices.map(([x, y]) => [x, y + y60]) };
  assert.ok(Math.abs(grid.gridFor(north).step - 10) < 1e-8);
  assert.equal(grid.areaError(east, [west]), null);
});

test('only clicks and cell centers inside a valid boundary can be painted', () => {
  const concave = { ...west, vertices: [[0, -10], [20, -10], [20, -3], [7, -3], [7, 10], [0, 10]] };
  assert.equal(grid.areaError(concave, []), null);
  assert.equal(grid.pickCell(concave, [14, 6]), null);
  assert.equal(grid.pickCell(concave, [6, 4]), null, 'cell center falls outside');
  assert.ok(grid.pickCell(concave, [3, 4]));
  assert.equal(grid.pickCell(west, [-1, 0]), null);
  for (const vertices of [
    [[0, 1], [5, 5]], [[0, 0], [10, 10], [20, 20]],
    [[0, 0], [1, 0], [0, 1]], [[0, 0], [30, 30], [0, 30], [30, 0]],
    [[0, 0], [Infinity, 1], [1, 0]],
  ]) assert.ok(grid.areaError({ ...west, vertices }, []));
  assert.ok(grid.areaError({ ...west, cooldownSeconds: -1 }, []));
  assert.ok(grid.areaError({ ...west, pixelSize: 0 }, []));
  assert.ok(grid.areaError({ ...west, id: 'overlap' }, [west]));
  assert.equal(grid.areaError({ ...west, cooldownSeconds: 5 }, [west, east]), null);
});

test('resizing projects occupied centers onto the new grid without changing the original', () => {
  const colors = { '0_0': '#ff1122', '1_0': '#22ff11', '3_3': '#2211ff' };
  const next = grid.resizePaint(west, { ...west, pixelSize: 10 }, colors);
  assert.deepEqual(next, { '0_0': '#22ff11', '1_1': '#2211ff' });
  assert.equal(Object.keys(colors).length, 3);
});

function fixture() {
  const owner = new ObjectId(), visitor = new ObjectId();
  const map = { _id: new ObjectId(), ownerId: owner, isPrivate: false };
  const board = { areas: [west, east], version: 7, configVersion: 3,
    paint: { west: { '0_0': '#eeeeee' } }, last: { [owner]: { west: Date.now() } } };
  const writes = [];
  const boards = {
    findOne: async () => board,
    updateOne: async (filter, update) => {
      writes.push({ filter, update });
      return { matchedCount: 1 };
    },
  };
  const snapshots = new Map();
  const archive = {
    updateOne: async ({ _id }, update) => snapshots.set(_id,
      { ...(snapshots.get(_id) || structuredClone(update.$setOnInsert)), ...update.$set }),
    findOne: async ({ _id }) => snapshots.get(_id),
    find: () => ({ sort: () => ({ toArray: async () => [...snapshots.values()].map(({ paint, ...info }) => info) }) }),
  };
  const db = { collection: name => name === 'maps' ? { findOne: async () => map }
    : name === 'mapPixelSnapshots' ? archive : boards };
  let account;
  const route = load('api/maps/[id]/pixels/route.ts', {
    '@/lib/auth': { auth: async () => account && { user: { email: 'fixture@example.test' } } },
    '@/lib/mongodb': { getMongoClient: async () => ({ db: () => db }) },
    '@/lib/userModel': { findUserByEmail: async () => ({ _id: account }) },
    '@/lib/pixelGuest': guests,
    '@/app/types/pixelGrid': grid,
  });
  async function call(as, method = 'GET', data = {}, search = '', guestKey) {
    account = as;
    return route[method](new Request('http://localhost/pixels' + search, {
      headers: guestKey ? { 'X-Pixel-Guest': guestKey } : {},
      method, body: method === 'GET' ? undefined : JSON.stringify({ configVersion: 3, ...data }),
    }), { params: Promise.resolve({ id: map._id.toString() }) });
  }
  return { call, owner, visitor, map, board, writes, boards };
}

const turn = { areaId: 'west', point: [1, -9], color: '#ABCDEF' };

test('public reads omit account data and the server checks ownership and privacy', async () => {
  const { call, visitor, owner, map, writes } = fixture();
  const publicView = await (await call(null)).json();
  assert.equal(publicView.canManage, false);
  assert.equal(publicView.nextAt.west, 0);
  assert.ok(!JSON.stringify(publicView).includes(String(owner)));
  assert.equal((await call(null, 'POST', turn)).status, 401);
  assert.equal((await call(visitor, 'PATCH', { action: 'remove', areaId: 'west' })).status, 403);
  map.isPrivate = true;
  assert.equal((await call(visitor)).status, 403);
  assert.equal((await call(visitor, 'POST', turn)).status, 403);
  assert.equal((await (await call(owner)).json()).canManage, true);
  assert.equal(writes.length, 0);
});

test('only the owner can enable guest painting on a public map without creating an event', async () => {
  const { call, board, map, owner, visitor, writes } = fixture();
  const enable = { action: 'boardGuests', allowGuests: true };
  const initial = await call(null);
  assert.equal(initial.headers.has('X-Pixel-Guest'), false);
  assert.equal((await initial.json()).allowGuests, false);
  assert.equal((await call(null, 'PATCH', enable)).status, 403);
  assert.equal((await call(visitor, 'PATCH', enable)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...enable, allowGuests: 'true' })).status, 400);
  assert.equal((await call(owner, 'PATCH', { ...enable, configVersion: 2 })).status, 409);
  map.isPrivate = true;
  assert.equal((await call(owner, 'PATCH', enable)).status, 400);
  map.isPrivate = false;
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', enable)).status, 200);
  assert.deepEqual(writes[0].update, { $set: { allowGuests: true }, $inc: { configVersion: 1, version: 1 } });
  board.allowGuests = true;
  const response = await call(null);
  const key = response.headers.get('X-Pixel-Guest');
  const state = await response.json();
  assert.ok(key && state.allowGuests);
  assert.equal(state.event, undefined);
  assert.equal(state.canManage, false);
  map.isPrivate = true;
  assert.equal((await call(null, 'POST', turn, '', key)).status, 403);
  map.isPrivate = false;
  assert.equal((await call(owner, 'PATCH', { ...enable, allowGuests: false })).status, 200);
  board.allowGuests = false;
  assert.equal((await call(null, 'POST', turn, '', key)).status, 401);
});

test('only the owner can show guides on load, independently of guest access and paint', async () => {
  const { call, board, map, owner, visitor, writes } = fixture();
  const enable = { action: 'boardGrid', showGridOnLoad: true };
  assert.equal((await (await call(null)).json()).showGridOnLoad, false);
  assert.equal((await call(null, 'PATCH', enable)).status, 403);
  assert.equal((await call(visitor, 'PATCH', enable)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...enable, showGridOnLoad: 'true' })).status, 400);
  assert.equal((await call(owner, 'PATCH', { ...enable, configVersion: 2 })).status, 409);
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', enable)).status, 200);
  assert.deepEqual(writes[0], {
    filter: { _id: map._id, configVersion: 3 },
    update: { $set: { showGridOnLoad: true }, $inc: { configVersion: 1, version: 1 } },
  });
  Object.assign(board, writes[0].update.$set);
  const state = await (await call(null)).json();
  assert.equal(state.showGridOnLoad, true);
  assert.equal(state.allowGuests, false);
  assert.equal(state.event, undefined);
  assert.deepEqual(state.paint, board.paint);
  map.isPrivate = true;
  assert.equal((await call(owner, 'PATCH', { ...enable, showGridOnLoad: false })).status, 200);
  assert.deepEqual(writes[1].update.$set, { showGridOnLoad: false });
});

test('owners can opt in before creating the first painting area', async () => {
  const { call, boards, owner, map } = fixture();
  boards.findOne = async () => null;
  let created;
  boards.insertOne = async doc => { created = doc; };
  const enable = { action: 'boardGuests', allowGuests: true, configVersion: 0 };
  assert.equal((await call(owner, 'PATCH', enable)).status, 200);
  assert.deepEqual(created, { _id: map._id, areas: [], allowGuests: true, version: 1, configVersion: 1 });
  assert.equal((await call(owner, 'PATCH', { action: 'boardGrid', showGridOnLoad: true, configVersion: 0 })).status, 200);
  assert.deepEqual(created, { _id: map._id, areas: [], allowGuests: false, showGridOnLoad: true, version: 1, configVersion: 1 });
  boards.insertOne = async () => { throw Object.assign(new Error('conflict'), { code: 11000 }); };
  assert.equal((await call(owner, 'PATCH', enable)).status, 409);
});

test('regular guests can replace colors but cannot erase, manage, or bypass area cooldowns', async () => {
  const { call, board, map, visitor, writes } = fixture();
  board.allowGuests = true;
  const key = (await call(null)).headers.get('X-Pixel-Guest');
  const id = guests.guestPlayerId(String(map._id), key);
  const post = data => call(null, 'POST', data, '', key);
  assert.equal((await call(null, 'POST', turn)).status, 401);
  assert.equal((await call(null, 'POST', turn, '', guests.newGuestKey('other-map'))).status, 401);
  assert.equal((await call(null, 'PATCH', { action: 'remove', areaId: west.id }, '', key)).status, 403);
  assert.equal((await post({ ...turn, action: 'erase', color: '#eeeeee' })).status, 403);
  assert.equal((await post({ ...turn, point: [45, 45] })).status, 403);
  assert.equal(writes.length, 0);
  const { serverTime, nextAt } = await (await post(turn)).json();
  assert.equal(nextAt, serverTime + 60000);
  assert.deepEqual(writes[0].update.$set, { ['last.' + id + '.west']: serverTime, 'paint.west.0_0': '#abcdef' });
  board.last[id] = { west: serverTime };
  const reload = await (await call(null, 'GET', {}, '', key)).json();
  assert.equal(reload.nextAt.west, nextAt);
  assert.equal(reload.last, undefined);
  assert.equal((await post(turn)).status, 429);
  const freeTurn = { ...turn, areaId: east.id, point: [31, -6] };
  assert.equal((await post(freeTurn)).status, 200);
  assert.equal((await post({ ...freeTurn, color: '#ff22cc' })).status, 200);
  assert.deepEqual(writes.at(-1).update.$set, { 'paint.east.0_0': '#ff22cc' });
  const other = (await call(null)).headers.get('X-Pixel-Guest');
  assert.equal((await call(null, 'POST', turn, '', other)).status, 200);
  assert.equal((await call(visitor, 'POST', turn, '', key)).status, 200);
  assert.ok(writes.at(-1).update.$set['last.' + visitor + '.west']);
});

test('turns enforce area and account cooldowns, reject stale grids and allow overwrites', async () => {
  const { call, visitor, owner, writes, boards } = fixture();
  assert.equal((await call(visitor, 'POST', { ...turn, configVersion: 1 })).status, 409);
  assert.equal((await call(visitor, 'POST', { ...turn, point: [31, -6] })).status, 403);
  assert.equal((await call(visitor, 'POST', { ...turn, color: 'red' })).status, 400);
  const wait = await call(owner, 'POST', turn);
  assert.equal(wait.status, 429);
  const { nextAt, serverTime } = await wait.json();
  assert.ok(nextAt > serverTime);
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'POST', { ...turn, areaId: 'east', point: [31, -6] })).status, 200);
  assert.equal((await call(visitor, 'POST', turn)).status, 200);
  const { filter, update } = writes.at(-1);
  const timer = 'last.' + visitor + '.west';
  assert.equal(filter.configVersion, 3);
  assert.equal(update.$set['paint.west.0_0'], '#abcdef');
  assert.equal(filter.$or[1][timer].$lte, update.$set[timer] - 60000);
  boards.updateOne = async () => ({ matchedCount: 0 });
  assert.equal((await call(visitor, 'POST', turn)).status, 429, 'a concurrent turn already won');
});

test('erasing removes a single confirmed color and shares painting permissions and timers', async () => {
  const { call, owner, visitor, writes } = fixture();
  const erase = { ...turn, action: 'erase', color: '#EEEEEE' };
  assert.equal((await call(null, 'POST', erase)).status, 401);
  assert.equal((await call(visitor, 'POST', { ...erase, point: [31, -6] })).status, 403);
  assert.equal((await call(visitor, 'POST', { ...erase, color: null })).status, 400);
  assert.equal((await call(visitor, 'POST', { ...erase, configVersion: 1 })).status, 409);
  assert.equal((await call(owner, 'POST', erase)).status, 429);
  assert.equal(writes.length, 0);

  const response = await call(visitor, 'POST', erase);
  assert.equal(response.status, 200);
  const { color, key, nextAt, serverTime } = await response.json();
  assert.equal(key, '0_0');
  assert.equal(color, null);
  assert.equal(nextAt - serverTime, 60000);
  const { filter, update } = writes[0];
  assert.equal(filter['paint.west.0_0'], '#eeeeee');
  assert.deepEqual(update.$unset, { 'paint.west.0_0': '' });
  assert.deepEqual(update.$set, { ['last.' + visitor + '.west']: serverTime });
});

test('empty or repainted pixels cannot consume a turn, and disabled cooldowns stay off for erasing', async () => {
  const { call, visitor, board, boards, writes } = fixture();
  const erase = { ...turn, action: 'erase', color: '#eeeeee' };
  const write = boards.updateOne;
  boards.updateOne = (filter, update) => board.paint.west['0_0'] === filter['paint.west.0_0']
    ? write(filter, update) : { matchedCount: 0 };
  board.paint.west['0_0'] = '#ffffff';
  assert.equal((await call(visitor, 'POST', erase)).status, 409);
  delete board.paint.west['0_0'];
  assert.equal((await call(visitor, 'POST', erase)).status, 409);
  assert.equal(writes.length, 0);
  board.areas[0] = { ...west, cooldownEnabled: false };
  board.paint.west['0_0'] = erase.color;
  const response = await call(visitor, 'POST', erase);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).nextAt, 0);
  assert.equal(writes[0].update.$set, undefined);
  assert.deepEqual(writes[0].update.$unset, { 'paint.west.0_0': '' });
});

test('the owner can pause one cooldown and restore its duration without reviving old timers', async () => {
  const { call, owner, visitor, board, writes } = fixture();
  const edit = { action: 'save', areaId: west.id, name: west.name, pixelSize: west.pixelSize };
  const disable = { ...edit, cooldownEnabled: false };
  assert.equal((await call(visitor, 'PATCH', disable)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...disable, cooldownEnabled: 'false' })).status, 400);
  assert.equal((await call(owner, 'POST', { ...turn, cooldownEnabled: false })).status, 429);
  assert.equal((await call(owner, 'PATCH', disable)).status, 200);
  assert.equal(writes[0].filter.configVersion, 3);
  board.areas = writes[0].update.$set.areas;
  assert.deepEqual(board.areas, [{ ...west, cooldownEnabled: false }, east]);
  assert.equal((await (await call(owner)).json()).nextAt.west, 0);
  assert.equal((await call(owner, 'POST', { ...turn, point: [31, -6] })).status, 403);
  for (const color of ['#111111', '#222222']) {
    const response = await call(owner, 'POST', { ...turn, color });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).nextAt, 0);
    assert.equal(writes.at(-1).filter.$or, undefined);
    assert.deepEqual(writes.at(-1).update.$set, { 'paint.west.0_0': color });
  }
  board.last[owner].west = Date.now() - 5000;
  assert.equal((await call(owner, 'PATCH', { ...edit, cooldownEnabled: true })).status, 200);
  board.areas = writes.at(-1).update.$set.areas;
  assert.equal(grid.cooldownSecondsFor(board.areas[0]), 60);
  assert.equal((await (await call(owner)).json()).nextAt.west, 0);
  const first = await call(owner, 'POST', turn);
  assert.equal(first.status, 200);
  const { serverTime, nextAt } = await first.json();
  assert.equal(nextAt - serverTime, 60000);
  board.last[owner].west = serverTime;
  assert.equal((await call(owner, 'POST', turn)).status, 429);
});

test('legacy zero-second areas accept rapid placements without writing timers', async () => {
  const { call, owner, writes, boards } = fixture();
  assert.equal(grid.cooldownSecondsFor(east), 0);
  const place = { ...turn, areaId: east.id, point: [29, 1] };
  const results = await Promise.all(Array.from({ length: 50 }, () => call(owner, 'POST', place)));
  assert.ok(results.every(response => response.status === 200));
  assert.equal(writes.length, 50);
  assert.ok(writes.every(({ filter }) => !filter.$or && filter.configVersion === 3));
  boards.updateOne = async () => ({ matchedCount: 0 });
  assert.equal((await call(owner, 'POST', place)).status, 409);
});

test('the owner can change one area without resetting its neighbor or losing cells silently', async () => {
  const { call, owner, board, writes } = fixture();
  board.paint.west['1_0'] = '#bb1111';
  const change = { action: 'save', areaId: 'west', name: 'Lawn', pixelSize: 10, cooldownSeconds: 30 };
  assert.equal((await call(owner, 'PATCH', change)).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', { ...change, confirmResize: true })).status, 200);
  const { filter, update } = writes[0];
  assert.equal(filter.version, 7);
  assert.deepEqual(update.$set.areas, [{ ...west, name: 'Lawn', pixelSize: 10, cooldownSeconds: 30 }, east]);
  assert.deepEqual(update.$set['paint.west'], { '0_0': '#bb1111' });
  assert.equal(update.$inc.configVersion, 1);
});

test('label and black border edits leave paint, grid and active cooldowns intact', async () => {
  const { call, owner, writes, board } = fixture();
  const label = { text: 'Sunset', fontSize: 16.5, offsetX: 12, offsetY: -7, rotation: 40, referenceResolution: .75 };
  const save = { action: 'save', areaId: west.id, name: west.name, pixelSize: 5, cooldownSeconds: 60, label, borderWidth: 3 };
  for (const patch of [{ borderWidth: -2 }, { borderWidth: 14 }, { label: { ...label, text: '' } },
    { label: { ...label, referenceResolution: -1 } }, { label: { ...label, fontSize: 0 } },
    { label: { ...label, rotation: 361 } }, { label: { ...label, offsetX: '12' } }]) {
    assert.equal((await call(owner, 'PATCH', { ...save, ...patch })).status, 400);
  }
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', save)).status, 200);
  const { filter, update } = writes.at(-1);
  assert.equal(filter.configVersion, 3);
  assert.deepEqual(Object.keys(update.$set), ['areas']);
  assert.deepEqual(update.$set.areas[0], { ...west, label, borderWidth: 3 });
  board.areas = update.$set.areas;
  const result = await (await call(owner)).json();
  assert.deepEqual(result.paint, board.paint);
  assert.ok(result.nextAt.west > Date.now());
  assert.equal((await call(owner, 'PATCH', { ...save, label: null, borderWidth: 0 })).status, 200);
  assert.deepEqual(writes.at(-1).update.$set.areas[0], { ...west, borderWidth: 0 });
});

test('polygon conversion handles lon/lat, closing points and equivalent ring orientation, and rejects holes', () => {
  const geometry = { type: 'polygon', rings: [[...west.vertices, west.vertices[0]]], spatialReference: { wkid: 3857 } };
  assert.deepEqual(grid.polygonVertices(geometry), west.vertices);
  assert.ok(grid.sameBoundary(west.vertices, [...west.vertices].reverse()));
  assert.ok(grid.sameBoundary(west.vertices, [...west.vertices.slice(1), west.vertices[0]]));
  assert.equal(grid.polygonVertices({ ...geometry, rings: [west.vertices, east.vertices] }), null);
  assert.equal(grid.polygonVertices({ ...geometry, type: 'polyline' }), null);
  assert.equal(grid.polygonVertices({ ...geometry, spatialReference: { wkid: 26910 } }), null);
  const geographic = grid.polygonVertices({ ...geometry, spatialReference: { wkid: 4326 } });
  assert.ok(Math.abs(geographic[1][0] - 2226389.82) < .1);
  assert.ok(Math.abs(geographic[1][1] + 1118889.97) < .1);
});

test('linked pixel grids follow saved polygons and require owner review after shape changes', async () => {
  const { owner, visitor, map, board, writes, call } = fixture();
  const vertices = west.vertices.map(([x, y]) => [x + 60, y]);
  const polygon = { attributes: { id: 'hall', name: 'Lodge' }, geometry: {
    type: 'polygon', rings: [[...vertices, vertices[0]]], spatialReference: { wkid: 3857 },
  } };
  map.polygons = [polygon];
  const save = { action: 'save', name: 'Lodge', polygonId: 'hall', vertices, pixelSize: 5, cooldownSeconds: 0 };
  assert.equal((await call(visitor, 'PATCH', save)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...save, vertices: east.vertices })).status, 409);
  assert.equal((await call(owner, 'PATCH', { ...save, polygonId: 'missing' })).status, 400);
  assert.equal((await call(owner, 'PATCH', save)).status, 200);
  board.areas = writes.at(-1).update.$set.areas;
  const linked = board.areas.at(-1);
  assert.equal(linked.polygonId, 'hall');
  assert.deepEqual(linked.vertices, vertices);
  assert.equal((await call(owner, 'PATCH', save)).status, 400);
  const place = { ...turn, areaId: linked.id, point: [63, -7] };
  assert.equal((await call(visitor, 'POST', place)).status, 200);
  board.paint[linked.id] = { '0_0': '#00cc22' };
  polygon.attributes.name = 'New hall';
  assert.equal((await (await call(visitor)).json()).areas.at(-1).name, 'New hall');
  polygon.attributes.adminVisible = false;
  assert.equal((await (await call(visitor)).json()).paint[linked.id], undefined);
  assert.equal((await call(visitor, 'POST', place)).status, 409);
  polygon.attributes.adminVisible = true;
  const changed = vertices.map(([x, y]) => [x + 10, y]);
  polygon.geometry.rings = [changed];
  assert.equal((await call(visitor, 'POST', place)).status, 409);
  const paused = await (await call(owner)).json();
  assert.ok(paused.areas.at(-1).needsSync);
  assert.deepEqual(paused.paint[linked.id], board.paint[linked.id]);
  const update = { ...save, areaId: linked.id, vertices: changed };
  assert.equal((await call(owner, 'PATCH', update)).status, 400);
  assert.equal((await call(owner, 'PATCH', { ...update, confirmShape: true })).status, 400);
  assert.equal((await call(owner, 'PATCH', { ...update, confirmShape: true, confirmResize: true })).status, 200);
  assert.equal(writes.at(-1).filter.version, board.version);
  assert.deepEqual(writes.at(-1).update.$set['paint.' + linked.id], {});
  map.polygons = [];
  assert.equal((await call(visitor, 'POST', place)).status, 409);
  assert.equal((await call(owner, 'PATCH', { action: 'detach', areaId: linked.id })).status, 200);
  assert.deepEqual(Object.keys(writes.at(-1).update.$set), ['areas']);
  assert.equal(writes.at(-1).update.$set.areas.at(-1).polygonId, undefined);
  assert.deepEqual(writes.at(-1).update.$set.areas.at(-1).vertices, vertices);
});

const game = load('types/pixelEvent.ts');

test('the map loads with the first or currently open roofs framed before paint is fetched', async () => {
  const { map, board, event, now } = eventFixture();
  const drawing = { attributes: { id: 'opening' }, geometry: { type: 'polygon', rings: [west.vertices] } };
  map.polygons = [drawing];
  map.settings = { center: [-120, 37], zoom: 15 };
  board.areas = [east, { ...west, polygonId: 'opening' }];
  const db = { collection: name => name === 'maps' ? { findOne: async () => map } : {
    findOne: async (_, { projection }) => {
      assert.ok(projection['areas.vertices'] && projection['event.unlocks']);
      assert.ok(!projection.paint && !projection.last && !projection.turns);
      return board;
    },
  } };
  const route = load('api/maps/[id]/route.ts', {
    '@/lib/auth': {}, '@/lib/userModel': {},
    '@/lib/mongodb': { getMongoClient: async () => ({ db: () => db }) },
  });
  const read = async () => (await route.GET(new Request('http://localhost/map'),
    { params: Promise.resolve({ id: String(map._id) }) })).json();
  const first = { xmin: -6.5, xmax: 26.5, ymin: -16.5, ymax: 16.5 };
  assert.deepEqual((await read()).initialPixelExtent, first);
  event.startAt = event.unlocks.west = now + 10000;
  const waiting = await read();
  assert.deepEqual(waiting.initialPixelExtent, first);
  assert.deepEqual(waiting.settings, map.settings);
  assert.equal(waiting.paint, undefined);
  drawing.attributes.adminVisible = false;
  assert.equal((await read()).initialPixelExtent, undefined);
  drawing.attributes.adminVisible = true;
  drawing.geometry.rings = [east.vertices];
  assert.equal((await read()).initialPixelExtent, undefined, 'ignore unsynced outlines');
  drawing.geometry.rings = [west.vertices];
  event.startAt = event.unlocks.west = now - game.HOUR;
  event.unlocks.east = now;
  assert.deepEqual((await read()).initialPixelExtent, { xmin: -5.625, xmax: 50.625, ymin: -12.5, ymax: 12.5 });
  delete board.event;
  assert.equal((await read()).initialPixelExtent, undefined);
});

function eventFixture() {
  const f = fixture();
  const now = Date.now();
  const event = { name: 'Pixel Loss', startAt: now - game.HOUR, endAt: now + 2 * game.DAY,
    whiteAt: now + game.DAY, limit: 10, seconds: 30, unlocks: { west: now - game.HOUR, east: now + game.HOUR } };
  f.board.event = event;
  return { ...f, event, now };
}

test('an event keeps control of guest access and grid visibility', async () => {
  const { call, board, map, owner, writes } = eventFixture();
  board.allowGuests = true;
  const state = await call(null);
  assert.equal(state.headers.has('X-Pixel-Guest'), false);
  assert.equal((await state.json()).allowGuests, false);
  assert.equal((await call(null, 'POST', { ...turn, color: '#ff4500' }, '', guests.newGuestKey(String(map._id)))).status, 401);
  assert.equal((await call(owner, 'PATCH', { action: 'boardGuests', allowGuests: true })).status, 409);
  assert.equal((await call(owner, 'PATCH', { action: 'boardGrid', showGridOnLoad: true })).status, 409);
  assert.equal(writes.length, 0);
});

test('only the owner can opt a public event into guest painting without changing its schedule', async () => {
  const { call, map, owner, visitor, event, writes } = eventFixture();
  const enable = { action: 'eventGuests', allowGuests: true };
  const action = { ...turn, color: '#ff4500' };
  assert.equal((await call(null)).headers.has('X-Pixel-Guest'), false);
  assert.equal((await call(null, 'POST', action)).status, 401);
  assert.equal((await call(null, 'PATCH', enable)).status, 403);
  assert.equal((await call(visitor, 'PATCH', enable)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...enable, allowGuests: 'true' })).status, 400);
  map.isPrivate = true;
  assert.equal((await call(owner, 'PATCH', enable)).status, 400);
  map.isPrivate = false;
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', enable)).status, 200);
  assert.deepEqual(writes[0].update, { $set: { 'event.allowGuests': true }, $inc: { configVersion: 1, version: 1 } });
  event.allowGuests = true;
  const key = (await call(null)).headers.get('X-Pixel-Guest');
  assert.ok(key);
  assert.equal((await call(owner, 'PATCH', { ...enable, allowGuests: false })).status, 200);
  event.allowGuests = false;
  assert.equal((await call(null, 'POST', action, '', key)).status, 401);
  assert.equal((await call(visitor, 'POST', action, '', key)).status, 200);
  assert.ok(writes.at(-1).update.$set['turns.' + visitor]);
});

test('guest balances survive reloads, span roofs, and stay separate from accounts and other browsers', async () => {
  const { call, map, event, board, writes, visitor } = eventFixture();
  event.allowGuests = true;
  event.limit = 2;
  event.unlocks.east = event.startAt;
  const first = await call(null);
  const key = first.headers.get('X-Pixel-Guest');
  const second = (await call(null, 'GET', {}, '?since=7')).headers.get('X-Pixel-Guest');
  assert.ok(key && second && key !== second);
  assert.match(first.headers.get('cache-control'), /no-store/);
  assert.ok(!(await first.text()).includes(key));
  const id = guests.guestPlayerId(String(map._id), key);
  assert.match(id, /^guest_[a-f0-9]{32}$/);
  const action = { ...turn, color: '#ff4500' };
  const replace = await call(null, 'POST', action, '', key);
  assert.equal(replace.status, 200);
  assert.equal((await replace.json()).allowance.remaining, 1);
  assert.equal(writes[0].update.$set['paint.west.0_0'], action.color);
  board.turns = { [id]: writes[0].update.$set['turns.' + id] };
  const otherRoof = { ...action, areaId: 'east', point: [31, -6] };
  const place = await call(null, 'POST', otherRoof, '', key);
  assert.equal((await place.json()).allowance.remaining, 0);
  board.turns[id] = writes[1].update.$set['turns.' + id];
  const reload = await call(null, 'GET', {}, '?since=7', key);
  assert.equal(reload.headers.has('X-Pixel-Guest'), false);
  const state = await reload.json();
  assert.equal(state.allowance.remaining, 0);
  assert.equal(state.allowance.nextAt, board.turns[id][0] + 30000);
  assert.equal(state.turns, undefined);
  assert.equal((await call(null, 'POST', action, '', key)).status, 429);
  assert.equal((await call(null, 'POST', action, '', second)).status, 200);
  assert.equal((await call(visitor, 'POST', action, '', key)).status, 200);
  assert.ok(writes.at(-1).update.$set['turns.' + visitor]);
  board.turns[id][0] = Date.now() - 31000;
  assert.equal((await call(null, 'POST', action, '', key)).status, 200);
});

test('guests have no owner rights and obey private maps, event phases, palette and roof checks', async () => {
  const { call, map, board, owner, event, now, writes } = eventFixture();
  event.allowGuests = true;
  const key = (await call(null)).headers.get('X-Pixel-Guest');
  const action = { ...turn, color: '#ff4500' };
  const post = data => call(null, 'POST', data, '', key);
  for (const invalid of [null, String(owner), key.slice(0, -1), guests.newGuestKey('other-map'),
    (key.startsWith('a') ? 'b' : 'a') + key.slice(1)]) {
    assert.equal((await call(null, 'POST', { ...action, userId: String(owner) }, '', invalid)).status, 401);
  }
  assert.equal((await call(null, 'PATCH', { action: 'snapshot' }, '', key)).status, 403);
  assert.equal((await call(null, 'GET', {}, '?history=list', key)).status, 403);
  assert.equal((await post({ ...action, action: 'erase' })).status, 403);
  assert.equal((await post({ ...action, point: [99, 99] })).status, 403);
  assert.equal((await post({ ...action, areaId: 'east', point: [31, -6] })).status, 403);
  assert.equal((await post(turn)).status, 403);
  map.isPrivate = true;
  assert.equal((await call(null)).status, 403);
  assert.equal((await post(action)).status, 403);
  map.isPrivate = false;
  event.startAt = now + 10000;
  assert.equal((await post(action)).status, 403);
  event.startAt = now - game.HOUR;
  event.whiteAt = now - 1;
  assert.equal((await post(action)).status, 403);
  assert.equal(writes.length, 0);
  const white = { ...action, color: '#ffffff' };
  assert.equal((await post(white)).status, 200);
  event.endAt = now;
  assert.equal((await post(white)).status, 403);
  delete board.event;
  assert.equal((await post(action)).status, 401);
  assert.equal(writes.length, 1);
});

test('Pixel Loss opens and closes at noon Pacific including its player-led white day', () => {
  const startAt = Date.parse('2026-12-15T12:00:00-08:00');
  const endAt = Date.parse('2026-12-22T12:00:00-08:00');
  const event = { startAt, endAt, whiteAt: endAt - game.DAY };
  assert.equal(endAt - startAt, 7 * game.DAY);
  assert.equal(game.phaseAt(event, startAt - 1), 'waiting');
  assert.equal(game.phaseAt(event, startAt), 'color');
  assert.equal(game.phaseAt(event, event.whiteAt - 1), 'color');
  assert.equal(game.phaseAt(event, event.whiteAt), 'white');
  assert.equal(game.phaseAt(event, endAt - 1), 'white');
  assert.equal(game.phaseAt(event, endAt), 'closed');
  assert.equal(game.countdown(7 * game.DAY), '7d 00:00:00');
  assert.equal(game.countdown(-1), '00:00:00');
  assert.match(game.eventDate(endAt), /Dec 22.*12:00 PM PST/);
  assert.equal(new Set(game.EVENT_COLORS).size, 32);
});

test('event quota is map-wide, isolates accounts, and recharges one action at a time', async () => {
  const { board, event, visitor, owner, call, writes, now } = eventFixture();
  const action = { ...turn, color: '#FF4500' };
  event.unlocks.east = event.startAt;
  board.turns = { [visitor]: Array.from({ length: 9 }, (_, i) => now - (9 - i) * 1000) };
  const old = [...board.turns[visitor]];
  const reply = await (await call(visitor, 'POST', action)).json();
  assert.equal(reply.allowance.remaining, 0);
  assert.equal(reply.nextAt, old[0] + 30000);
  const key = 'turns.' + visitor;
  assert.deepEqual(writes[0].filter[key], old, 'check the previous quota during the pixel write');
  board.turns[visitor] = writes[0].update.$set[key];
  const eastAction = { ...action, areaId: 'east', point: [31, -6] };
  assert.equal((await call(visitor, 'POST', eastAction)).status, 429);
  assert.equal((await call(owner, 'POST', eastAction)).status, 200);
  const later = game.allowanceAt(event, board.turns[visitor], reply.nextAt);
  assert.equal(later.allowance.remaining, 1);
  assert.equal(later.allowance.refills[0], old[1] + 30000);
  const anonymous = await (await call(null)).json();
  assert.equal(anonymous.allowance.remaining, 10);
  assert.equal(anonymous.turns, undefined);
  assert.equal(anonymous.last, undefined);
});

test('event gates are enforced even with an old client or custom color', async () => {
  const { board, call, event, visitor, owner, writes, now } = eventFixture();
  const read = await (await call(null)).json();
  assert.deepEqual(read.areas.map(a => a.locked), [false, true]);
  const action = { ...turn, color: '#ff4500' };
  assert.equal((await call(visitor, 'POST', turn)).status, 403);
  assert.equal((await call(visitor, 'POST', { ...action, areaId: 'east', point: [31, -6] })).status, 403);
  assert.equal((await call(visitor, 'POST', { ...turn, action: 'erase', color: '#eeeeee' })).status, 403);
  event.startAt = now + 60000;
  assert.equal((await call(visitor, 'POST', action)).status, 403);
  assert.equal(writes.length, 0);
  event.startAt = now - game.DAY;
  assert.equal((await call(owner, 'POST', { ...turn, action: 'erase', color: '#eeeeee' })).status, 200);
  assert.equal(writes.at(-1).filter['paint.west.0_0'], '#eeeeee');
  event.whiteAt = now - 1;
  assert.equal((await call(visitor, 'POST', action)).status, 403);
  const white = { ...turn, color: '#FFFFFF' };
  assert.equal((await call(visitor, 'POST', white)).status, 200);
  assert.equal(writes.at(-1).update.$set['paint.west.0_0'], '#ffffff');
  event.endAt = now;
  assert.equal((await call(visitor, 'POST', white)).status, 403);
  assert.equal((await call(owner, 'POST', white)).status, 403);
  assert.equal(writes.length, 2);
  assert.deepEqual((await (await call(null)).json()).paint, board.paint, 'no automatic erasure');
});

test('only the owner can tune map-wide capacity without altering artwork or reopening the board', async () => {
  const { call, visitor, owner, writes } = eventFixture();
  const change = { action: 'eventRate', limit: 3, seconds: 120 };
  assert.equal((await call(visitor, 'PATCH', change)).status, 403);
  for (const bad of [{ limit: 0 }, { limit: 2.5 }, { seconds: -1 }, { seconds: '20' }]) {
    assert.equal((await call(owner, 'PATCH', { ...change, ...bad })).status, 400);
  }
  assert.equal((await call(owner, 'PATCH', change)).status, 200);
  assert.deepEqual(writes[0].update.$set, { 'event.limit': 3, 'event.seconds': 120 });
  assert.equal(writes[0].update.$inc.configVersion, 1);
  assert.equal((await call(owner, 'PATCH', { action: 'remove', areaId: west.id })).status, 409);
});

test('players arriving at the same hourly snapshot can still take their turns', async () => {
  const { boards, board, visitor, call, writes, now } = eventFixture();
  board.lastPaintAt = now - game.HOUR;
  const write = boards.updateOne;
  boards.updateOne = async (filter, update) => {
    if (filter.version === 7) {
      board.lastPaintAt = now;
      board.version++;
      return { matchedCount: 0 };
    }
    return write(filter, update);
  };
  const reply = await call(visitor, 'POST', { ...turn, color: '#ff4500' });
  assert.equal(reply.status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].filter.version, undefined);
  assert.equal(writes[0].update.$set['turns.' + visitor].length, 1);
});

test('a stale snapshot read rechecks the allowance and retries at most once', async () => {
  for (const spent of [false, true]) {
    const { boards, board, visitor, call, writes, now } = eventFixture();
    board.lastPaintAt = now - game.HOUR;
    delete board.paint;
    let attempts = 0;
    boards.findOne = async filter => {
      if (filter.version == null) return board;
      attempts++;
      if (spent) board.turns = { [visitor]: Array(10).fill(now) };
      return null;
    };
    const reply = await call(visitor, 'POST', { ...turn, color: '#ff4500' });
    assert.equal(reply.status, spent ? 429 : 409);
    assert.equal(attempts, spent ? 1 : 2);
    assert.equal(writes.length, 0);
  }
});

test('archived colors survive whiteout and remain private to the owner', async () => {
  const { call, event, board, now, visitor, owner } = eventFixture();
  event.whiteAt = now - 1000;
  board.lastPaintAt = now - 5000;
  assert.equal(game.checkpointDue(event, board.lastPaintAt, now), 'color');
  assert.equal(game.checkpointDue(event, now, now + game.HOUR), 'hourly');
  assert.equal(game.checkpointDue(event, now, now + 7), null);
  assert.equal((await call(visitor, 'PATCH', { action: 'snapshot' })).status, 403);
  assert.equal((await call(owner, 'PATCH', { action: 'snapshot' })).status, 200);
  assert.equal((await call(visitor, 'POST', { ...turn, color: '#ffffff' })).status, 200);
  board.paint.west['0_0'] = '#ffffff';
  const archive = async (account, what) => call(account, 'GET', {}, '?history=' + what);
  assert.equal((await archive(visitor, 'list')).status, 403);
  assert.equal((await archive(null, 7)).status, 403);
  assert.equal((await archive(owner, 42)).status, 404);
  const list = await (await archive(owner, 'list')).json();
  assert.deepEqual(list.items, [{ version: 7, at: board.lastPaintAt, kind: 'color' }]);
  const item = await (await archive(owner, 7)).json();
  assert.equal(item.paint.west['0_0'], '#eeeeee');
  assert.equal(board.paint.west['0_0'], '#ffffff');
});

test('the rotated and offset label hit target follows the painted text at different scales', () => {
  const { paintLabel, hitsLabel } = load('types/mapLabel.ts');
  const ctx = { save() {}, restore() {}, translate() {}, rotate() {},
    fillText() {}, strokeText() {}, measureText() { return { width: 60 }; } };
  const label = { text: 'Library', fontSize: 12, offsetX: 50, offsetY: 5, rotation: 30, referenceResolution: 2 };
  let box;
  paintLabel(ctx, label, 100, 100, 1, 1, 60, b => { box = b; });
  assert.ok(Math.abs(box.angle - Math.PI / 2) < 1e-9);
  assert.ok(hitsLabel(box, box.x, box.y + 24));
  assert.ok(!hitsLabel(box, box.x + 25, box.y));
  assert.ok(!hitsLabel(box, 100, 100));
  paintLabel(ctx, label, 100, 100, 1, 2, 0, b => { box = b; });
  assert.deepEqual([box.x, box.y], [150, 95]);
});

test('owner times round-trip in Pacific time, including seconds and daylight saving changes', () => {
  for (const [local, utc] of [['2026-12-22T12:00', '2026-12-22T20:00:00Z'],
    ['2026-06-10T00:00:20', '2026-06-10T07:00:20Z']]) {
    assert.equal(game.parsePacific(local), Date.parse(utc));
    assert.equal(game.pacificInput(Date.parse(utc)), local.length === 16 ? local + ':00' : local);
  }
  for (const bad of ['2026-03-08T02:30', '2026-11-01T01:30', '2026-02-30T23:00', '']) {
    assert.equal(game.parsePacific(bad), null);
  }
});

test('only the owner can reschedule, preserving groups, settings, paint and private history', async () => {
  const { call, event, board, now, visitor, owner, writes } = eventFixture();
  event.unlocks.annex = event.unlocks.east;
  const body = { action: 'eventSchedule', startAt: now, whiteAt: now + 120000, endAt: now + 140000,
    limit: 99, unlocks: { west: 1 } };
  assert.equal((await call(owner, 'PATCH', { action: 'snapshot' })).status, 200);
  assert.equal((await call(visitor, 'PATCH', body)).status, 403);
  assert.equal((await call(owner, 'PATCH', { ...body, configVersion: 2 })).status, 409);
  for (const invalid of [{ startAt: String(now) }, { startAt: body.whiteAt }, { whiteAt: body.endAt },
    { endAt: null }, { endAt: 1e30 }, { whiteAt: now + 1 }]) {
    assert.equal((await call(owner, 'PATCH', { ...body, ...invalid })).status, 400);
  }
  assert.equal(writes.length, 0);
  assert.equal((await call(owner, 'PATCH', body)).status, 200);
  const { update, filter } = writes[0];
  assert.equal(filter.configVersion, board.configVersion);
  assert.deepEqual(update.$inc, { configVersion: 1, version: 1 });
  assert.deepEqual(update.$set, { event: { ...event, archiveStartAt: event.startAt,
    startAt: now, whiteAt: body.whiteAt, endAt: body.endAt,
    unlocks: { west: now, east: now + 60000, annex: now + 60000 } } });
  board.event = game.rescheduleEvent(update.$set.event, now + 1, body.whiteAt, body.endAt);
  assert.equal(board.event.archiveStartAt, event.startAt);
  const snapshot = await call(owner, 'GET', {}, '?history=' + board.version);
  assert.deepEqual((await snapshot.json()).paint, board.paint);
});

test('a two-minute color window retains all six unlock waves and a twenty-second white phase', () => {
  const { event, now } = eventFixture();
  event.unlocks = Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['roof' + i, now + game.DAY * i]));
  const revised = game.rescheduleEvent(event, now, now + 120000, now + 140000);
  assert.deepEqual(Object.values(revised.unlocks).map(t => t - now), [0, 20000, 40000, 60000, 80000, 100000]);
  assert.equal(game.phaseAt(revised, now + 119999), 'color');
  assert.equal(game.phaseAt(revised, now + 120000), 'white');
  assert.equal(game.phaseAt(revised, now + 140000), 'closed');
});

function presenceFixture({ privateMap = false, event = true } = {}) {
  const owner = new ObjectId(), mapId = new ObjectId(), rows = new Map();
  const live = {
    createIndexes: async indexes => assert.equal(indexes[0].expireAfterSeconds, 0),
    updateOne: async ({ _id }, update) => rows.set(_id, { _id, ...update.$set }),
    deleteOne: async ({ _id, tab }) => { if (rows.get(_id)?.tab === tab) rows.delete(_id); },
    find: ({ mapId: target, expires }) => ({ sort: () => ({ limit: n => ({ toArray: async () =>
      [...rows.values()].filter(v => v.mapId.equals(target) && v.expires > expires.$gt).slice(0, n) }) }) }),
  };
  const db = { collection: name => ({
    maps: { findOne: async () => ({ ownerId: owner, isPrivate: privateMap }) },
    mapPixelBoards: { findOne: async () => event ? { version: 42 } : null },
    mapPixelPresence: live,
  })[name] };
  let account;
  const route = load('api/maps/[id]/pixels/presence/route.ts', {
    '@/lib/auth': { auth: async () => account && { user: { email: 'fixture@example.test' } } },
    '@/lib/mongodb': { getMongoClient: async () => ({ db: () => db }) },
    '@/lib/userModel': { findUserByEmail: async () => ({ _id: account }) },
  });
  const call = (data, user) => {
    account = user;
    const method = data ? 'POST' : 'GET';
    const req = new Request('http://localhost/presence', { method, headers: { 'Content-Type': 'application/json' },
      body: data && JSON.stringify(data) });
    return route[method](req, { params: Promise.resolve({ id: String(mapId) }) });
  };
  return { call, owner, rows, mapId };
}

const hover = { key: 'a'.repeat(32), tab: 'b'.repeat(32), point: [12.2345, -3.123] };
test('presence streams only live anonymous viewers on this event and deduplicates tabs', async () => {
  const { call, rows, mapId } = presenceFixture();
  const { id } = await (await call(hover)).json();
  assert.notEqual(id, hover.key);
  const tab = 'c'.repeat(32);
  assert.equal((await (await call({ ...hover, tab })).json()).id, id);
  await call({ ...hover, leave: true, point: null });
  assert.equal(rows.size, 1, 'a stale tab cannot evict a newer one');
  rows.set('old', { _id: 'old', expires: new Date(0), mapId });
  rows.set('other', { _id: 'other', expires: new Date(Date.now() + 30000), mapId: new ObjectId() });
  const response = await call();
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body.getReader();
  const text = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  const frame = JSON.parse(text.split('data: ')[1]);
  assert.deepEqual(frame, { version: 42, online: 1, peers: [{ id, point: [12.25, -3] }] });
  await call({ ...hover, tab, leave: true, point: null });
  assert.equal(rows.has(id), false);
});

test('private maps, non-events and invalid hover coordinates cannot publish public presence', async () => {
  const { call, owner, rows } = presenceFixture({ privateMap: true });
  assert.equal((await call()).status, 404);
  assert.equal((await call(hover, new ObjectId())).status, 404);
  assert.equal(rows.size, 0);
  assert.equal((await call(hover, owner)).status, 200);
  assert.equal((await presenceFixture({ event: false }).call(hover)).status, 404);
  for (const data of [{ key: 'bad' }, { tab: {} }, { point: [0] }, { point: ['1', 1] }, { point: [1e8, 0] }]) {
    assert.equal((await call({ ...hover, ...data }, owner)).status, 400);
  }
});
