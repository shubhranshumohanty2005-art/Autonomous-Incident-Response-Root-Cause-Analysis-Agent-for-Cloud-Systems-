import { createDemoService } from '../_shared/runtime.js';

const PORT = Number(process.env.PORT || 8102);
const PAYMENT_URL = (process.env.PAYMENT_URL || 'http://payment:8103').replace(/\/+$/, '');

createDemoService({
  name: 'checkout',
  port: PORT,
  defaultVersion: 'v1.4.1',
  defaultCommitSha: '1a2b3c4d5e6f',
  defaultUpstreamTimeoutMs: 1500,
  defaultFeatureFlags: {
    strict_payment_timeout: false,
  },
  routes: async ({ req, method, pathname, state, callUpstream, readJsonBody }) => {
    if (method === 'POST' && pathname === '/orders') {
      let payload = { itemId: 'item-1', quantity: 1, amountCents: 4900 };
      try {
        const parsed = await readJsonBody(req);
        if (parsed && typeof parsed === 'object') {
          payload = { ...payload, ...parsed };
        }
      } catch {
        // Use default payload if request body was empty or invalid.
      }
      const payRes = await callUpstream('payment', `${PAYMENT_URL}/charge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderId: `ord-${Date.now()}`,
          amountCents: payload.amountCents,
        }),
      });
      return {
        status: payRes.ok ? 201 : payRes.status,
        route: '/orders',
        body: {
          service: 'checkout',
          version: state.version,
          commitSha: state.commitSha,
          payment: payRes.body,
        },
      };
    }

    if (method === 'GET' && pathname === '/orders') {
      return {
        status: 200,
        route: '/orders',
        body: {
          service: 'checkout',
          version: state.version,
          commitSha: state.commitSha,
          previousSha: state.previousSha,
          orders: [],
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
