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
    name => mocks[name] ?? require(name), module, module.exports);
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
  const db = { collection: name => name === 'maps' ? { findOne: async () => map } : boards };
  let account;
  const route = load('api/maps/[id]/pixels/route.ts', {
    '@/lib/auth': { auth: async () => account && { user: { email: 'fixture@example.test' } } },
    '@/lib/mongodb': { getMongoClient: async () => ({ db: () => db }) },
    '@/lib/userModel': { findUserByEmail: async () => ({ _id: account }) },
    '@/app/types/pixelGrid': grid,
  });
  async function call(as, method = 'GET', data = {}) {
    account = as;
    return route[method](new Request('http://localhost/pixels', {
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
