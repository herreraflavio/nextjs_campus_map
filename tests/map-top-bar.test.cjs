const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { ObjectId } = require('mongodb');

// Exercise the actual TypeScript modules without introducing a test framework.
function load(file, mocks = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  const localRequire = (name) => name in mocks ? mocks[name] :
    name.startsWith('@/app/types/') ? load('src/app/types/' + name.slice('@/app/types/'.length) + '.ts') : require(name);
  new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
  return module.exports;
}
const barModule = load('src/app/types/mapTopBar.ts');
const savedBar = { logoUrl: 'https://assets.example/logo.png', backgroundColor: '#002856' };
const sidebarModule = load('src/app/types/mapSidebar.ts');
const savedSidebar = { backgroundColor: '#182436', borderColor: '#556677', textColor: '#f1f5f9' };
const popupModule = load('src/app/types/mapPopup.ts');
const savedPopup = { backgroundColor: '#203040', borderColor: '#778899', textColor: '#ffffff' };

test('only missing tile settings get the legacy overlay in the builder and lite map', () => {
  const { normalizeMapTile, DEFAULT_MAP_TILE } = load('src/app/types/mapTile.ts');
  const { createLiteMapPayload } = load('src/lib/liteMap.ts');
  const custom = 'https://example.test/tiles/{level}/{col}/{row}.png';
  for (const [value, expected] of [
    [undefined, DEFAULT_MAP_TILE], ['', ''], ['   ', ''], [null, ''], ['  ' + custom + '  ', custom],
  ]) {
    assert.equal(normalizeMapTile(value), expected);
    assert.equal(createLiteMapPayload({ settings: { mapTile: value } }).settings.mapTile, expected);
  }
});

for (const [name, validate, normalize] of [
  ['sidebar', sidebarModule.isMapSidebarSettings, sidebarModule.normalizeMapSidebar],
  ['popup', popupModule.isMapPopupSettings, popupModule.normalizeMapPopup],
]) test(`${name} overrides validate all colors and missing settings preserve the legacy palette`, () => {
  for (const value of [undefined, null, {}, { ...savedSidebar, textColor: 'white' },
    { ...savedSidebar, borderColor: '#fff' }, { ...savedSidebar, backgroundColor: 'url(example)' }]) {
    assert.equal(validate(value), false);
    assert.equal(normalize(value), null);
  }
  assert.deepEqual(normalize({ ...savedSidebar, textColor: '#ABCDEF' }),
    { ...savedSidebar, textColor: '#abcdef' });
  assert.deepEqual(normalize(savedSidebar), savedSidebar);
});

test('missing settings get a visible default color and obsolete disabled flags cannot hide the header', () => {
  assert.deepEqual(barModule.normalizeMapTopBar(undefined), { logoUrl: null, backgroundColor: '#ffffff' });
  assert.deepEqual(barModule.normalizeMapTopBar({ ...savedBar, enabled: false }), savedBar);
  for (const bar of [null, {}, { ...savedBar, logoUrl: 'javascript:alert(1)' }, { ...savedBar, backgroundColor: 'red' }]) {
    assert.equal(barModule.isMapTopBarSettings(bar), false);
    assert.deepEqual(barModule.normalizeMapTopBar(bar), barModule.DEFAULT_MAP_TOP_BAR);
  }
  assert.deepEqual(barModule.normalizeMapTopBar({ ...savedBar, backgroundColor: '#AABBCC' }), { ...savedBar, backgroundColor: '#aabbcc' });
  assert.equal(barModule.isMapTopBarSettings({ ...savedBar, logoUrl: null }), true);
});

test('image upload uses category API, credentials and returned URL; errors remain unresolved', async () => {
  const previous = global.fetch;
  const upload = load('src/app/helper/uploadImage.ts');
  try {
    let received;
    global.fetch = async (url, options) => {
      received = { url, options };
      return Response.json({ imageUrl: savedBar.logoUrl, key: 'images/logo.png' });
    };
    assert.equal(await upload.uploadImage(new File(['logo'], 'logo.png', { type: 'image/png' })), savedBar.logoUrl);
    assert.equal(received.url, '/api/upload');
    assert.equal(received.options.credentials, 'same-origin');
    assert.equal(received.options.body.get('file').name, 'logo.png');
    await assert.rejects(upload.uploadImage(new File(['text'], 'text.txt', { type: 'text/plain' })), /Only image/);
    global.fetch = async () => Response.json({});
    await assert.rejects(upload.uploadImage(new File(['logo'], 'logo.png', { type: 'image/png' })), /no image URL/);
    global.fetch = async () => new Response('', { status: 500 });
    await assert.rejects(upload.uploadImage(new File(['logo'], 'logo.png', { type: 'image/png' })), /500/);
  } finally { global.fetch = previous; }
});

test('empty maps save, queued category saves retain the new bar, and failed saves do not commit', async () => {
  const previous = global.fetch;
  const refs = {
    finalizedLayerRef: { current: null }, labelsLayerRef: { current: null },
    eventsLayerRef: { current: null }, eventsStore: { items: [] },
    settingsRef: { current: { topBar: { ...barModule.DEFAULT_MAP_TOP_BAR } } },
  };
  const saveModule = load('src/app/helper/saveMap.ts', {
    '@/app/components/map/arcgisRefs': refs,
    '@/app/components/map/categories/categoryStore': { getCategories: () => [] },
    '@/app/components/map/mapHydration': {
      getMapHydrationStatus: () => 'ready',
      waitForMapHydration: async () => true,
      captureMapHydrationGuard: () => () => true,
    },
    '@/app/types/mapTopBar': barModule,
    '@/app/types/myTypes': {},
  });
  const settings = { zoom: 15, center: [-120, 37], constraints: null, featureLayers: [] };
  try {
    const bodies = [];
    let release;
    global.fetch = async (_, options) => {
      bodies.push(JSON.parse(options.body));
      if (bodies.length === 1) await new Promise(resolve => { release = resolve; });
      return Response.json({});
    };
    const topBarSave = saveModule.saveMapToServer('map', 'owner@example.test', {
      ...settings, topBar: savedBar, sidebar: savedSidebar, popup: savedPopup,
    });
    const categorySave = saveModule.saveMapToServer('map', 'owner@example.test', settings);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(bodies.length, 1);
    const otherMapBar = { ...savedBar, backgroundColor: '#123456' };
    refs.settingsRef.current.topBar = otherMapBar;
    refs.settingsRef.current.sidebar = { ...savedSidebar, textColor: '#123456' };
    refs.settingsRef.current.popup = { ...savedPopup, textColor: '#123456' };
    release();
    assert.equal(await topBarSave, true);
    assert.equal(await categorySave, true);
    assert.deepEqual(bodies[1].settings.topBar, savedBar);
    assert.deepEqual(bodies[1].settings.sidebar, savedSidebar);
    assert.deepEqual(bodies[1].settings.popup, savedPopup);
    assert.deepEqual(bodies[0].polygons, []);
    // Finishing a save for an unmounted map must not change another map's refs.
    assert.deepEqual(refs.settingsRef.current.topBar, otherMapBar);
    refs.settingsRef.current.topBar = savedBar;
    refs.settingsRef.current.sidebar = savedSidebar;
    refs.settingsRef.current.popup = savedPopup;
    global.fetch = async () => new Response('', { status: 403 });
    assert.equal(await saveModule.saveMapToServer('map', 'owner@example.test', { ...settings,
      topBar: { ...savedBar, backgroundColor: '#ffffff' }, sidebar: { ...savedSidebar, textColor: '#ffffff' },
      popup: { ...savedPopup, textColor: '#000000' } }), false);
    assert.deepEqual(refs.settingsRef.current.topBar, savedBar);
    assert.deepEqual(refs.settingsRef.current.sidebar, savedSidebar);
    assert.deepEqual(refs.settingsRef.current.popup, savedPopup);
    global.fetch = async (_, options) => { bodies.push(JSON.parse(options.body)); return Response.json({}); };
    const reset = saveModule.saveMapToServer('map', 'owner@example.test', { ...settings, sidebar: null });
    const afterReset = saveModule.saveMapToServer('map', 'owner@example.test', settings);
    assert.deepEqual(await Promise.all([reset, afterReset]), [true, true]);
    assert.equal(bodies.at(-1).settings.sidebar, null, 'Queued saves preserve an explicit reset');
    assert.deepEqual(bodies.at(-1).settings.popup, savedPopup, 'Sidebar reset preserves popup colors');
    refs.settingsRef.current.sidebar = null;
    const popupReset = saveModule.saveMapToServer('map', 'owner@example.test', { ...settings, popup: null });
    const afterPopupReset = saveModule.saveMapToServer('map', 'owner@example.test', settings);
    assert.deepEqual(await Promise.all([popupReset, afterPopupReset]), [true, true]);
    assert.equal(bodies.at(-1).settings.popup, null, 'Queued saves preserve a popup reset');
  } finally { global.fetch = previous; }
});

test('map API validates, authorizes, persists, reloads, and preserves settings for legacy saves', async () => {
  const ownerId = new ObjectId();
  const mapId = new ObjectId();
  const sourceTabs = [{ url: 'https://events.example/feed', tabName: 'Activities' }];
  const map = { _id: mapId, title: 'Campus', ownerId, isPrivate: false, settings: { topBar: savedBar, sidebar: savedSidebar, popup: savedPopup,
    apiSources: [sourceTabs[0].url], apiSourceTabs: sourceTabs } };
  let session = { user: { email: 'owner@example.test' } };
  let user = { _id: ownerId };
  let writes = 0;
  const collection = {
    findOne: async () => map,
    updateOne: async (_, update) => { writes++; Object.assign(map, update.$set); return { matchedCount: 1 }; },
  };
  const route = load('src/app/api/maps/[id]/route.ts', {
    '@/lib/auth': { auth: async () => session },
    '@/lib/mongodb': { getMongoClient: async () => ({ db: () => ({ collection: () => collection }) }) },
    '@/lib/userModel': { findUserByEmail: async () => user },
    '@/app/types/mapTopBar': barModule,
  });
  const context = { params: Promise.resolve({ id: String(mapId) }) };
  const body = { userEmail: 'owner@example.test', polygons: [], labels: [], events: [], categories: [], settings: { zoom: 15, center: [-120, 37], constraints: null, featureLayers: [] } };
  const post = (value) => route.POST(new Request('http://localhost/api/maps/map', { method: 'POST', body: JSON.stringify(value) }), context);
  const saveIcons = mapIcons => post({ ...body, settings: { ...body.settings, mapIcons } });
  assert.equal((await saveIcons({ calendar: 'false', directions: true })).status, 400);
  assert.equal((await post({ ...body, settings: { ...body.settings, topBar: { ...savedBar, backgroundColor: 'invalid' } } })).status, 400);
  assert.equal((await post({ ...body, settings: { ...body.settings, sidebar: { ...savedSidebar, borderColor: 'invalid' } } })).status, 400);
  assert.equal((await post({ ...body, settings: { ...body.settings, popup: { ...savedPopup, textColor: 'invalid' } } })).status, 400);
  session = null;
  assert.equal((await post(body)).status, 401);
  session = { user: { email: 'other@example.test' } };
  user = { _id: new ObjectId() };
  assert.equal((await post(body)).status, 403);
  assert.equal(writes, 0);
  user = { _id: ownerId };
  assert.equal((await post(body)).status, 200);
  assert.deepEqual(map.settings.mapIcons, { calendar: true, directions: true });
  const icons = { calendar: false, directions: true };
  assert.equal((await saveIcons(icons)).status, 200);
  assert.deepEqual(map.settings.topBar, savedBar);
  assert.deepEqual(map.settings.sidebar, savedSidebar);
  assert.deepEqual(map.settings.popup, savedPopup);
  const cleared = { ...savedBar, logoUrl: null, backgroundColor: '#ABCDEF' };
  assert.equal((await post({ ...body, settings: { ...body.settings, topBar: cleared } })).status, 200);
  const reloaded = await (await route.GET(new Request('http://localhost/api/maps/map'), context)).json();
  assert.equal(reloaded.title, 'Campus');
  assert.equal(reloaded.isPrivate, false);
  assert.equal('ownerId' in reloaded, false);
  assert.deepEqual(reloaded.settings.topBar, { ...cleared, backgroundColor: '#abcdef' });
  assert.deepEqual(reloaded.settings.sidebar, savedSidebar);
  assert.deepEqual(reloaded.settings.mapIcons, icons, 'Unrelated saves preserve the icon switches');
  assert.deepEqual(reloaded.settings.popup, savedPopup);
  assert.equal((await post({ ...body, settings: { ...body.settings, popup: { ...savedPopup, textColor: '#ABCDEF' } } })).status, 200);
  assert.equal(map.settings.popup.textColor, '#abcdef');
  const lite = load('src/lib/liteMap.ts').createLiteMapPayload(map);
  assert.deepEqual(lite.settings.popup, map.settings.popup);
  assert.deepEqual(lite.settings.mapIcons, icons);
  assert.equal((await post({ ...body, settings: { ...body.settings, popup: null } })).status, 200);
  assert.equal(map.settings.popup, null);
  assert.deepEqual(map.settings.sidebar, savedSidebar, 'Popup reset preserves sidebar colors');
  assert.equal((await post({ ...body, settings: { ...body.settings, sidebar: { ...savedSidebar, textColor: '#ABCDEF' } } })).status, 200);
  assert.equal(map.settings.sidebar.textColor, '#abcdef');
  assert.equal((await post({ ...body, settings: { ...body.settings, sidebar: null } })).status, 200);
  assert.equal(map.settings.sidebar, null);
  assert.deepEqual(reloaded.settings.apiSources, [sourceTabs[0].url]);
  assert.deepEqual(reloaded.settings.apiSourceTabs, sourceTabs);
  const updatedTabs = [{ ...sourceTabs[0], tabName: 'Campus Events', dateFilter: 'past30' }];
  assert.equal((await post({ ...body, settings: { ...body.settings, apiSources: [sourceTabs[0].url], apiSourceTabs: updatedTabs } })).status, 200);
  assert.deepEqual(map.settings.apiSourceTabs, updatedTabs);
  assert.equal((await post({ ...body, settings: { ...body.settings, apiSourceTabs: [{ ...updatedTabs[0], dateFilter: 'bogus' }] } })).status, 400);
  assert.equal((await post({ ...body, settings: { ...body.settings, apiSourceTabs: [{ url: sourceTabs[0].url, tabName: 123 }] } })).status, 400);
  const saveTile = mapTile => post({ ...body, settings: { ...body.settings, mapTile } });
  const custom = 'https://example.test/tiles/MapServer';
  assert.equal((await saveTile(custom)).status, 200);
  assert.equal(map.settings.mapTile, custom);
  assert.equal(map.settings.mapTileVisible, true);
  const imagery = { ...body.settings, mapTile: custom, baseMap: 'arcgis/imagery/standard', mapTileVisible: false };
  assert.equal((await post({ ...body, settings: { ...imagery, mapTileVisible: 'false' } })).status, 400);
  assert.equal((await post({ ...body, settings: imagery })).status, 200);
  assert.equal((await post(body)).status, 200); // Unrelated edits may omit the layer defaults.
  const satellite = await (await route.GET(new Request('http://localhost/api/maps/map'), context)).json();
  for (const { settings } of [satellite, load('src/lib/liteMap.ts').createLiteMapPayload(map)]) {
    assert.equal(settings.baseMap, imagery.baseMap);
    assert.equal(settings.mapTile, custom);
    assert.equal(settings.mapTileVisible, false);
  }
  assert.equal((await post({ ...body, settings: { ...imagery, mapTileVisible: true } })).status, 200);
  assert.equal(map.settings.mapTileVisible, true);
  assert.equal((await saveTile('')).status, 200);
  assert.equal((await post(body)).status, 200); // Older clients may omit mapTile.
  const afterClear = await (await route.GET(new Request('http://localhost/api/maps/map'), context)).json();
  assert.equal(afterClear.settings.mapTile, '');
  assert.deepEqual(afterClear.settings.apiSourceTabs, updatedTabs);
});
