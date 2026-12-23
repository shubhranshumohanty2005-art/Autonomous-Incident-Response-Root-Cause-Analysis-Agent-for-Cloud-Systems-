import { createDemoService } from '../_shared/runtime.js';

const PORT = Number(process.env.PORT || 8103);

createDemoService({
  name: 'payment',
  port: PORT,
  defaultVersion: 'v3.0.4',
  defaultCommitSha: '7d6e5f4a3b2c',
  defaultFeatureFlags: {
    fraud_check_strict: true,
  },
  routes: async ({ method, pathname, state, simulateDbQuery }) => {
    if (method === 'POST' && pathname === '/charge') {
      // Realistic payment authorization latency (75-120ms) so checkout's
      // 50ms bad_deploy timeout regression deterministically triggers 504 timeouts.
      const db = await simulateDbQuery('authorize_payment', 75, 120);
      return {
        status: 200,
        route: '/charge',
        body: {
          service: 'payment',
          version: state.version,
          commitSha: state.commitSha,
          authorized: true,
          transactionId: `txn-${Date.now()}`,
          processingMs: db.durationMs,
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
