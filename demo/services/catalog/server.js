import { createDemoService } from '../_shared/runtime.js';

const PORT = Number(process.env.PORT || 8101);

const PRODUCTS = [
  { id: 'item-1', sku: 'OPS-PRO', name: 'OpsPilot Pro Sensor', priceCents: 4900, stock: 42 },
  { id: 'item-2', sku: 'OPS-CORE', name: 'Telemetry Collector Node', priceCents: 8900, stock: 19 },
  { id: 'item-3', sku: 'OPS-EDGE', name: 'Edge Health Probe', priceCents: 2900, stock: 108 },
];

createDemoService({
  name: 'catalog',
  port: PORT,
  defaultVersion: 'v1.8.0',
  defaultCommitSha: '2b3c4d5e6f7a',
  defaultFeatureFlags: {
    catalog_cache: false,
  },
  routes: async ({ method, pathname, state, simulateDbQuery }) => {
    if (method === 'GET' && pathname === '/products') {
      const db = await simulateDbQuery('select_products', 12, 35);
      return {
        status: 200,
        route: '/products',
        body: {
          service: 'catalog',
          version: state.version,
          commitSha: state.commitSha,
          dbDurationMs: db.durationMs,
          cached: db.cached,
          items: PRODUCTS,
        },
      };
    }

    if (method === 'GET' && pathname.startsWith('/products/')) {
      const id = pathname.slice('/products/'.length);
      const db = await simulateDbQuery('select_product_by_id', 8, 25);
      const found = PRODUCTS.find((p) => p.id === id);
      if (!found) {
        return {
          status: 404,
          route: '/products/:id',
          body: { error: 'product_not_found', id },
        };
      }
      return {
        status: 200,
        route: '/products/:id',
        body: {
          service: 'catalog',
          version: state.version,
          dbDurationMs: db.durationMs,
          cached: db.cached,
          item: found,
        },
      };
    }

    return {
      status: 404,
      route: 'not_found',
      body: { error: 'not_found', path: pathname },
    };
  },
});
