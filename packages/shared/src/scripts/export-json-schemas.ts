import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  ActionSchema,
  AgentStepSchema,
  AlertSchema,
  ApiErrorSchema,
  ApiKeySchema,
  AuditLogSchema,
  ChatMessageSchema,
  DeploymentSchema,
  EvalRunSchema,
  EvidenceSchema,
  HypothesisSchema,
  IncidentSchema,
  KnowledgeDocSchema,
  PostmortemSchema,
  ServiceSchema,
  TypedActionParamsSchema,
  UserSchema,
} from '../schemas/index.js';
import {
  ActionPendingEventSchema,
  ActionUpdatedEventSchema,
  AgentStepEventSchema,
  ChatTokenEventSchema,
  IncidentCreatedEventSchema,
  IncidentUpdatedEventSchema,
} from '../contracts/sockets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../../json-schemas');
mkdirSync(outDir, { recursive: true });

const SCHEMAS: Record<string, z.ZodType> = {
  User: UserSchema,
  Service: ServiceSchema,
  Deployment: DeploymentSchema,
  Alert: AlertSchema,
  Incident: IncidentSchema,
  Evidence: EvidenceSchema,
  Hypothesis: HypothesisSchema,
  AgentStep: AgentStepSchema,
  Action: ActionSchema,
  TypedActionParams: TypedActionParamsSchema,
  Postmortem: PostmortemSchema,
  KnowledgeDoc: KnowledgeDocSchema,
  ChatMessage: ChatMessageSchema,
  ApiKey: ApiKeySchema,
  AuditLog: AuditLogSchema,
  EvalRun: EvalRunSchema,
  ApiError: ApiErrorSchema,
  IncidentCreatedEvent: IncidentCreatedEventSchema,
  IncidentUpdatedEvent: IncidentUpdatedEventSchema,
  AgentStepEvent: AgentStepEventSchema,
  ChatTokenEvent: ChatTokenEventSchema,
  ActionPendingEvent: ActionPendingEventSchema,
  ActionUpdatedEvent: ActionUpdatedEventSchema,
};

for (const [name, schema] of Object.entries(SCHEMAS)) {
  const jsonSchema = z.toJSONSchema(schema, { target: 'draft-2020-12' });
  writeFileSync(
    resolve(outDir, `${name}.schema.json`),
    `${JSON.stringify(jsonSchema, null, 2)}\n`,
    'utf-8',
  );
}

console.info(`Exported ${Object.keys(SCHEMAS).length} JSON Schemas to ${outDir}`);
