import { describe, expect, it } from 'vitest';
import {
  ActionSchema,
  AgentStepEventSchema,
  AgentStepSchema,
  ApiKeySchema,
  AuditLogSchema,
  CreateSessionRequestSchema,
  DeploymentSchema,
  EvalRunSchema,
  EvidenceSchema,
  HypothesisSchema,
  IncidentCreatedEventSchema,
  IncidentSchema,
  KnowledgeDocSchema,
  PostmortemSchema,
  ServiceSchema,
  TypedActionParamsSchema,
  UserSchema,
  VerifyOtpRequestSchema,
} from '../src/index.js';
import {
  MOCK_ACTIONS,
  MOCK_AGENT_STEPS,
  MOCK_API_KEYS,
  MOCK_AUDIT_LOGS,
  MOCK_DEPLOYMENTS,
  MOCK_EVAL_RUNS,
  MOCK_EVIDENCE,
  MOCK_HYPOTHESES,
  MOCK_INCIDENTS,
  MOCK_KNOWLEDGE_DOCS,
  MOCK_POSTMORTEMS,
  MOCK_SERVICES,
  MOCK_USER,
} from '../src/contracts/fixtures.js';

describe('@opspilot/shared contract schemas', () => {
  it('validates all Wave 0 mock fixtures against canonical Zod schemas', () => {
    expect(() => UserSchema.parse(MOCK_USER)).not.toThrow();
    expect(() => ServiceSchema.array().parse(MOCK_SERVICES)).not.toThrow();
    expect(() => DeploymentSchema.array().parse(MOCK_DEPLOYMENTS)).not.toThrow();
    expect(() => IncidentSchema.array().parse(MOCK_INCIDENTS)).not.toThrow();
    expect(() => EvidenceSchema.array().parse(MOCK_EVIDENCE)).not.toThrow();
    expect(() => HypothesisSchema.array().parse(MOCK_HYPOTHESES)).not.toThrow();
    expect(() => AgentStepSchema.array().parse(MOCK_AGENT_STEPS)).not.toThrow();
    expect(() => ActionSchema.array().parse(MOCK_ACTIONS)).not.toThrow();
    expect(() => PostmortemSchema.array().parse(MOCK_POSTMORTEMS)).not.toThrow();
    expect(() => KnowledgeDocSchema.array().parse(MOCK_KNOWLEDGE_DOCS)).not.toThrow();
    expect(() => ApiKeySchema.array().parse(MOCK_API_KEYS)).not.toThrow();
    expect(() => AuditLogSchema.array().parse(MOCK_AUDIT_LOGS)).not.toThrow();
    expect(() => EvalRunSchema.array().parse(MOCK_EVAL_RUNS)).not.toThrow();
  });

  it('rejects free-form shell execution and unknown keys in remediation actions', () => {
    const shellAttempt = TypedActionParamsSchema.safeParse({
      type: 'shell',
      params: { cmd: 'rm -rf /' },
    });
    expect(shellAttempt.success).toBe(false);

    const extraKeyAttempt = TypedActionParamsSchema.safeParse({
      type: 'restart',
      params: { service: 'checkout', reason: 'high memory', extra: 'injected' },
    });
    expect(extraKeyAttempt.success).toBe(false);

    const validScale = TypedActionParamsSchema.safeParse({
      type: 'scale',
      params: { service: 'checkout', targetReplicas: 3 },
    });
    expect(validScale.success).toBe(true);
  });

  it('enforces 6-digit numeric OTP format', () => {
    expect(
      VerifyOtpRequestSchema.safeParse({ challengeId: 'c1', code: '123456' }).success,
    ).toBe(true);
    expect(
      VerifyOtpRequestSchema.safeParse({ challengeId: 'c1', code: '12345' }).success,
    ).toBe(false);
    expect(
      VerifyOtpRequestSchema.safeParse({ challengeId: 'c1', code: '12ab56' }).success,
    ).toBe(false);
  });

  it('validates Socket.IO event payloads and auth DTOs', () => {
    expect(
      CreateSessionRequestSchema.safeParse({ idToken: 'x'.repeat(24) }).success,
    ).toBe(true);
    expect(
      IncidentCreatedEventSchema.safeParse({
        incident: MOCK_INCIDENTS[0],
        timestamp: '2026-12-23T15:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      AgentStepEventSchema.safeParse({
        step: MOCK_AGENT_STEPS[0],
        timestamp: '2026-12-23T15:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
