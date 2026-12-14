// Browser fixtures use synthetic map IDs. Keep their polling local too.
module.exports = route => route.fulfill({
  json: { areas: [], configVersion: 0, paint: {}, nextAt: {}, canManage: false, serverTime: Date.now() },
});
