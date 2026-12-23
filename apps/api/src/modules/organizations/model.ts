import mongoose, {
  Schema,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
  type Types,
} from 'mongoose';
import type { Organization, Role } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 64,
      match: /^[a-z0-9-]+$/,
    },
    allowCloudLlm: { type: Boolean, default: false },
    killSwitchEnabled: { type: Boolean, default: false },
    killSwitchReason: { type: String, maxlength: 500, default: 'Kill switch inactive (default)' },
    killSwitchUpdatedBy: { type: String, maxlength: 160, default: 'system' },
    killSwitchUpdatedAt: { type: Date, default: () => new Date(0) },
    customRedactionPatterns: { type: [String], default: [] },
  },
  {
    collection: 'organizations',
    timestamps: true,
    versionKey: false,
  },
);

organizationSchema.index({ slug: 1 }, { unique: true });

export type OrganizationDoc = InferSchemaType<typeof organizationSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const OrganizationModel: Model<OrganizationDoc> =
  (mongoose.models['Organization'] as Model<OrganizationDoc> | undefined) ??
  mongoose.model<OrganizationDoc>('Organization', organizationSchema);

export function toOrganizationDto(doc: OrganizationDoc): Organization {
  return {
    id: doc.slug,
    name: doc.name,
    slug: doc.slug,
    allowCloudLlm: Boolean(doc.allowCloudLlm),
    killSwitchEnabled: Boolean(doc.killSwitchEnabled),
    customRedactionPatterns: [...(doc.customRedactionPatterns ?? [])],
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}

/** Membership links a User to an Organization with a scoped Role. */
const membershipSchema = new Schema(
  {
    orgId: { type: String, required: true, maxlength: 128 },
    userId: { type: String, required: true, maxlength: 128 },
    role: {
      type: String,
      enum: ['viewer', 'operator', 'responder', 'approver', 'admin'],
      required: true,
      default: 'viewer',
    },
  },
  {
    collection: 'memberships',
    timestamps: true,
    versionKey: false,
  },
);

membershipSchema.index({ orgId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

export type MembershipDoc = InferSchemaType<typeof membershipSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const MembershipModel: Model<MembershipDoc> =
  (mongoose.models['Membership'] as Model<MembershipDoc> | undefined) ??
  mongoose.model<MembershipDoc>('Membership', membershipSchema);

export interface MembershipDto {
  id: string;
  orgId: string;
  userId: string;
  role: Role;
  createdAt: string;
  updatedAt: string;
}

export function toMembershipDto(doc: MembershipDoc): MembershipDto {
  return {
    id: docId(doc._id),
    orgId: doc.orgId,
    userId: doc.userId,
    role: doc.role,
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}

/** Single-use organization invitation with 48-hour TTL expiration. */
const invitationSchema = new Schema(
  {
    orgId: { type: String, required: true, maxlength: 128 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    role: {
      type: String,
      enum: ['viewer', 'operator', 'responder', 'approver', 'admin'],
      required: true,
      default: 'viewer',
    },
    /** Peppered SHA-256 hash — plaintext invite token is NEVER stored. */
    tokenHash: { type: String, required: true },
    invitedBy: { type: String, required: true, maxlength: 160 },
    usedAt: { type: Date, default: null },
    usedBy: { type: String, maxlength: 160, default: null },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 48 * 60 * 60 * 1000),
    },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'invitations',
    timestamps: false,
    versionKey: false,
  },
);

invitationSchema.index({ tokenHash: 1 }, { unique: true });
invitationSchema.index({ orgId: 1, email: 1 });
invitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type InvitationDoc = InferSchemaType<typeof invitationSchema> & {
  _id: Types.ObjectId;
};

export const InvitationModel: Model<InvitationDoc> =
  (mongoose.models['Invitation'] as Model<InvitationDoc> | undefined) ??
  mongoose.model<InvitationDoc>('Invitation', invitationSchema);

export interface InvitationDto {
  id: string;
  orgId: string;
  email: string;
  role: Role;
  invitedBy: string;
  usedAt: string | null;
  usedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

export function toInvitationDto(doc: InvitationDoc): InvitationDto {
  return {
    id: docId(doc._id),
    orgId: doc.orgId,
    email: doc.email,
    role: doc.role,
    invitedBy: doc.invitedBy,
    usedAt: toIso(doc.usedAt),
    usedBy: doc.usedBy ?? null,
    expiresAt: toIsoRequired(doc.expiresAt),
    createdAt: toIsoRequired(doc.createdAt),
  };
}

/** Ensures an organization document exists for a given orgId/slug. */
export async function ensureOrganization(
  orgId: string,
  defaults: { name?: string } = {},
): Promise<HydratedDocument<OrganizationDoc>> {
  const slug = orgId.toLowerCase();
  const existing = await OrganizationModel.findOne({ slug });
  if (existing) return existing;
  return OrganizationModel.findOneAndUpdate(
    { slug },
    {
      $setOnInsert: {
        slug,
        name: defaults.name ?? (slug === 'org-default' ? 'Default Organization' : slug),
        allowCloudLlm: false,
        killSwitchEnabled: false,
        killSwitchReason: 'Kill switch inactive (default)',
        killSwitchUpdatedBy: 'system',
        killSwitchUpdatedAt: new Date(0),
        customRedactionPatterns: [],
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
}
