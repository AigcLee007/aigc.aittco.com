const assert = require('node:assert/strict');
const test = require('node:test');
const { initializeCatalogOnce } = require('./imageCatalogInitialization.cjs');

const createConnection = ({ initialCount = 0, markerExists = false } = {}) => {
  const state = { count: initialCount, markerExists, insertedRows: 0, initialized: false };
  return {
    state,
    async execute(sql, params) {
      if (sql.includes('INSERT IGNORE INTO image_catalog_initialization')) {
        if (state.markerExists) return [{ affectedRows: 0 }];
        state.markerExists = true;
        state.catalogName = params[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('SELECT COUNT(*) AS total FROM image_routes')) {
        return [[{ total: state.count }]];
      }
      if (sql.includes('UPDATE image_catalog_initialization')) {
        state.initialized = true;
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
};

test('an empty catalog imports defaults once and retains deletion after initialization', async () => {
  const connection = createConnection();
  let seedCount = 0;

  await initializeCatalogOnce(connection, {
    catalogName: 'image-routes',
    countSql: 'SELECT COUNT(*) AS total FROM image_routes',
    seed: async () => {
      seedCount += 1;
      connection.state.count = 3;
    },
  });
  connection.state.count = 0;

  await initializeCatalogOnce(connection, {
    catalogName: 'image-routes',
    countSql: 'SELECT COUNT(*) AS total FROM image_routes',
    seed: async () => { seedCount += 1; },
  });

  assert.equal(seedCount, 1);
  assert.equal(connection.state.initialized, true);
  assert.equal(connection.state.count, 0);
});

test('an existing catalog is marked initialized without importing missing defaults', async () => {
  const connection = createConnection({ initialCount: 4 });
  let seedCount = 0;

  await initializeCatalogOnce(connection, {
    catalogName: 'image-models',
    countSql: 'SELECT COUNT(*) AS total FROM image_routes',
    seed: async () => { seedCount += 1; },
  });

  assert.equal(seedCount, 0);
  assert.equal(connection.state.initialized, true);
});

test('an existing initialization marker prevents another application instance from seeding', async () => {
  const connection = createConnection({ markerExists: true });
  let seedCount = 0;

  await initializeCatalogOnce(connection, {
    catalogName: 'image-routes',
    countSql: 'SELECT COUNT(*) AS total FROM image_routes',
    seed: async () => { seedCount += 1; },
  });

  assert.equal(seedCount, 0);
  assert.equal(connection.state.initialized, false);
});

test('a one-time reconciliation can run against an existing populated catalog', async () => {
  const connection = createConnection({ initialCount: 4 });
  let seedCount = 0;
  await initializeCatalogOnce(connection, {
    catalogName: 'image-models-reconcile',
    seedAlways: true,
    seed: async () => { seedCount += 1; },
  });
  assert.equal(seedCount, 1);
  assert.equal(connection.state.initialized, true);
});

const db = require('./db.cjs');
const routeStores = [
  { store: './imageRouteStore.cjs', table: 'image_routes', getCatalog: 'getImageRouteCatalog',
    route: { route_id: 'gpt-image-2.5-sunburst-native', model_family: 'gpt-image-2.5-sunburst',
      size_overrides: '{"2k":{"upstreamModel":"gpt-image-2.5-sunburst-2k"}}' } },
  { store: './videoRouteStore.cjs', table: 'video_routes', getCatalog: 'getVideoRouteCatalog',
    route: { route_id: 'grok-imagine-video-1.5-mouxihub', route_family: 'grok-imagine-video',
      allow_user_api_key_without_login: 0 } },
];

const mockRouteDatabase = (t, table, initialRows) => {
  let tableExists = initialRows !== null;
  let marker;
  const rows = initialRows || [];
  const routeWrites = [];
  const connection = {
    async execute(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim();
      if (statement.startsWith('CREATE TABLE IF NOT EXISTS')) {
        if (statement.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`)) tableExists = true;
        return [{}];
      }
      if (statement.startsWith('SHOW COLUMNS')) return [[{ Type: 'decimal(10,1)' }]];
      if (statement.startsWith('ALTER TABLE')) return [{}];
      if (statement.startsWith('INSERT IGNORE INTO image_catalog_initialization')) {
        if (marker !== undefined) return [{ affectedRows: 0 }];
        marker = tableExists ? 'initialized' : null;
        return [{ affectedRows: 1 }];
      }
      if (statement.startsWith('SELECT initialized_at FROM image_catalog_initialization')) {
        return [[{ initialized_at: marker }]];
      }
      if (statement.startsWith('UPDATE image_catalog_initialization')) {
        marker = 'initialized';
        return [{ affectedRows: 1 }];
      }
      if (statement.startsWith('SELECT COUNT(*) AS total')) return [[{ total: rows.length }]];
      if (statement.startsWith('SELECT')) return [rows.filter(row => !statement.includes('WHERE route_id = ?') || row.route_id === params[0])];
      routeWrites.push({ statement, params });
      const insert = statement.match(new RegExp(`^INSERT(?: IGNORE)? INTO ${table} \\(([^)]+)\\)`));
      if (insert && !rows.some((row) => row.route_id === params[0])) {
        const columns = insert[1].split(',').map((column) => column.trim());
        assert.equal(columns.length, params.length);
        rows.push(Object.fromEntries(columns.map((column, index) => [column, params[index]])));
      }
      return [{ affectedRows: 1 }];
    },
  };
  t.mock.method(db, 'isMySqlConfigured', () => true);
  t.mock.method(db, 'getPool', async () => connection);
  t.mock.method(db, 'withTransaction', async (runner) => runner(connection));
  return { rows, routeWrites };
};

for (const { store, table, getCatalog, route } of routeStores) {
  const loadStore = () => {
    delete require.cache[require.resolve(store)];
    return require(store);
  };

  test(`${table} preserves custom rows and deleted defaults on application restart`, async (t) => {
    const storedRoute = { ...route, label: 'Server custom route', api_key: 'server-key',
      point_cost: 8.5, is_active: 0, is_default_route: 1, sort_order: 42 };
    const { routeWrites } = mockRouteDatabase(t, table, [storedRoute]);

    const catalog = await loadStore()[getCatalog]({ includeInactive: true, includeSecrets: true });

    assert.deepEqual(routeWrites, []);
    assert.equal(catalog.routes.length, 1);
    assert.equal(catalog.routes[0].id, storedRoute.route_id);
    assert.equal(catalog.routes[0].label, storedRoute.label);
    assert.equal(catalog.routes[0].apiKey, storedRoute.api_key);
    assert.equal(catalog.routes[0].pointCost, storedRoute.point_cost);
    assert.equal(catalog.routes[0].isActive, false);
    assert.equal(catalog.routes[0].isDefaultRoute, true);
    assert.equal(catalog.routes[0].sortOrder, 42);
  });

  test(`${table} preserves an existing empty catalog on first upgrade`, async (t) => {
    const { routeWrites } = mockRouteDatabase(t, table, []);

    assert.deepEqual((await loadStore()[getCatalog]()).routes, []);
    assert.deepEqual(routeWrites, []);
  });

  test(`${table} seeds a fresh catalog once and preserves later deletions`, async (t) => {
    const { rows, routeWrites } = mockRouteDatabase(t, table, null);

    assert.ok((await loadStore()[getCatalog]()).routes.length > 0);
    assert.ok(routeWrites.length > 0);
    assert.ok(routeWrites.some(({ statement }) => statement.startsWith('INSERT')));

    rows.length = 0;
    routeWrites.length = 0;
    assert.deepEqual((await loadStore()[getCatalog]()).routes, []);
    assert.deepEqual(routeWrites, []);
  });
}
