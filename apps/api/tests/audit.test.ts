import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Append-only AuditLog enforcement', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('allows inserts and blocks every update and delete path', async () => {
    const created = await AuditLogModel.create({
      actorId: 'user-1',
      actorRole: 'admin',
      eventType: 'action.kill_switch',
      resourceType: 'system',
      resourceId: 'kill_switch',
      outcome: 'succeeded',
      metadata: { enabled: true },
    });

    await expect(
      AuditLogModel.updateOne({ _id: created._id }, { $set: { outcome: 'failed' } }),
    ).rejects.toThrow(/append-only/i);

    await expect(
      AuditLogModel.updateMany({}, { $set: { outcome: 'failed' } }),
    ).rejects.toThrow(/append-only/i);

    await expect(
      AuditLogModel.findOneAndUpdate({ _id: created._id }, { $set: { outcome: 'failed' } }),
    ).rejects.toThrow(/append-only/i);

    await expect(
      AuditLogModel.replaceOne({ _id: created._id }, { outcome: 'failed' }),
    ).rejects.toThrow(/append-only/i);

    await expect(AuditLogModel.deleteOne({ _id: created._id })).rejects.toThrow(/append-only/i);
    await expect(AuditLogModel.deleteMany({})).rejects.toThrow(/append-only/i);
    await expect(AuditLogModel.findOneAndDelete({ _id: created._id })).rejects.toThrow(
      /append-only/i,
    );

    await expect(created.deleteOne()).rejects.toThrow(/append-only/i);

    created.outcome = 'failed';
    await expect(created.save()).rejects.toThrow(/append-only/i);

    await expect(
      AuditLogModel.bulkWrite([
        {
          deleteOne: { filter: { _id: created._id } },
        },
      ]),
    ).rejects.toThrow(/append-only/i);

    // Record remains completely intact
    const found = await AuditLogModel.findById(created._id);
    expect(found?.outcome).toBe('succeeded');
  });
});
