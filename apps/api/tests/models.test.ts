import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ActionModel } from '../src/modules/actions/model.js';
import { AgentStepModel } from '../src/modules/agentsteps/model.js';
import { AlertModel } from '../src/modules/alerts/model.js';
import { ApiKeyModel } from '../src/modules/apikeys/model.js';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { ChatMessageModel } from '../src/modules/chat/model.js';
import { DeploymentModel } from '../src/modules/deployments/model.js';
import { EvalRunModel } from '../src/modules/eval/model.js';
import { EvidenceModel } from '../src/modules/evidence/model.js';
import { HypothesisModel } from '../src/modules/hypotheses/model.js';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { KnowledgeDocModel } from '../src/modules/knowledge/model.js';
import { PostmortemModel } from '../src/modules/postmortems/model.js';
import { ServiceModel } from '../src/modules/services/model.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

const ALL_MODELS = [
  UserModel,
  ServiceModel,
  DeploymentModel,
  AlertModel,
  IncidentModel,
  EvidenceModel,
  HypothesisModel,
  AgentStepModel,
  ActionModel,
  PostmortemModel,
  KnowledgeDocModel,
  ChatMessageModel,
  ApiKeyModel,
  AuditLogModel,
  EvalRunModel,
];

describe('MongoDB 15 collections indexes and TTL policies', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
    await Promise.all(ALL_MODELS.map((m) => m.init()));
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('registers all 15 collections matching docs/architecture/mongodb-indexes.md', () => {
    const names = ALL_MODELS.map((m) => m.collection.collectionName).sort();
    expect(names).toEqual([
      'actions',
      'agentsteps',
      'alerts',
      'apikeys',
      'auditlogs',
      'chatmessages',
      'deployments',
      'evalruns',
      'evidences',
      'hypotheses',
      'incidents',
      'knowledgedocs',
      'postmortems',
      'services',
      'users',
    ]);
  });

  it('creates required TTL indexes on deployments, alerts, evidences, agentsteps, chatmessages', async () => {
    const checkTtl = async (
      model: (typeof ALL_MODELS)[number],
      field: string,
      expectedSeconds: number,
    ) => {
      const indexes = await model.collection.indexes();
      const ttl = indexes.find(
        (idx) =>
          idx.key &&
          Object.keys(idx.key).length === 1 &&
          idx.key[field] === 1 &&
          typeof idx.expireAfterSeconds === 'number',
      );
      expect(ttl, `Missing TTL index on ${model.collection.collectionName}.${field}`).toBeDefined();
      expect(ttl?.expireAfterSeconds).toBe(expectedSeconds);
    };

    await checkTtl(DeploymentModel, 'deployedAt', 90 * 24 * 60 * 60);
    await checkTtl(AlertModel, 'startsAt', 30 * 24 * 60 * 60);
    await checkTtl(EvidenceModel, 'createdAt', 90 * 24 * 60 * 60);
    await checkTtl(AgentStepModel, 'startedAt', 60 * 24 * 60 * 60);
    await checkTtl(ChatMessageModel, 'createdAt', 90 * 24 * 60 * 60);
  });

  it('creates required unique constraints across collections', async () => {
    const hasUnique = async (model: (typeof ALL_MODELS)[number], key: Record<string, number>) => {
      const indexes = await model.collection.indexes();
      const match = indexes.find(
        (idx) => idx.unique === true && JSON.stringify(idx.key) === JSON.stringify(key),
      );
      expect(
        match,
        `Missing unique index ${JSON.stringify(key)} on ${model.collection.collectionName}`,
      ).toBeDefined();
    };

    await hasUnique(UserModel, { firebaseUid: 1 });
    await hasUnique(UserModel, { email: 1 });
    await hasUnique(ServiceModel, { name: 1 });
    await hasUnique(DeploymentModel, { service: 1, commitSha: 1 });
    await hasUnique(PostmortemModel, { incidentId: 1 });
    await hasUnique(KnowledgeDocModel, { sourcePath: 1 });
    await hasUnique(ApiKeyModel, { keyHash: 1 });
  });
});
