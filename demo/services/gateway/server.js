import { createDemoService } from '../_shared/runtime.js';

const PORT = Number(process.env.PORT || 8100);
const CATALOG_URL = (process.env.CATALOG_URL || 'http://catalog:8101').replace(/\/+$/, '');
const CHECKOUT_URL = (process.env.CHECKOUT_URL || 'http://checkout:8102').replace(/\/+$/, '');

createDemoService({
  name: 'gateway',
  port: PORT,
  defaultVersion: 'v2.1.0',
  defaultCommitSha: '4c5d6e7f8a9b',
  defaultUpstreamTimeoutMs: 4000,
  defaultFeatureFlags: {
    checkout_retry: false,
    edge_rate_limit: true,
  },
  routes: async ({ method, pathname, state, callUpstream }) => {
    if (method === 'GET' && pathname === '/browse') {
      const catalogRes = await callUpstream('catalog', `${CATALOG_URL}/products`, {
        timeoutMs: 4000,
      });
      return {
        status: catalogRes.status,
        route: '/browse',
        body: {
          service: 'gateway',
          version: state.version,
          commitSha: state.commitSha,
          catalog: catalogRes.body,
        },
      };
    }

    if ((method === 'GET' || method === 'POST') && pathname === '/checkout') {
      const orderRes = await callUpstream('checkout', `${CHECKOUT_URL}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          itemId: 'item-1',
          quantity: 1,
          amountCents: 4900,
        }),
        timeoutMs: 4000,
      });
      return {
        status: orderRes.status,
        route: '/checkout',
        body: {
          service: 'gateway',
          version: state.version,
          commitSha: state.commitSha,
          order: orderRes.body,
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
