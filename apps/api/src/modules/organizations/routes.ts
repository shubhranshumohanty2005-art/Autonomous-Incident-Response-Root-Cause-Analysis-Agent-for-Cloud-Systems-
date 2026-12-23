import { Router, type Request, type Response } from 'express';
import { OrganizationSchema, RoleSchema } from '@opspilot/shared';
import { trusted } from 'mongoose';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { generateOpaqueToken, hashWithPepper } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { validateCustomRedactionPattern } from '../../lib/redaction.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { UserModel } from '../users/model.js';
import {
  ensureOrganization,
  InvitationModel,
  MembershipModel,
  OrganizationModel,
  toInvitationDto,
  toMembershipDto,
  toOrganizationDto,
} from './model.js';

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

const UpdateOrgSettingsSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  allowCloudLlm: z.boolean().optional(),
  customRedactionPatterns: z.array(z.string().min(1).max(256)).max(25).optional(),
});

const CreateInvitationSchema = z.object({
  email: z.email().max(254),
  role: RoleSchema.default('viewer'),
});

const AcceptInvitationSchema = z.object({
  token: z.string().min(20).max(256),
});

export function createOrganizationsRouter(
  env: Pick<AppEnv, 'SESSION_HMAC_SECRET'>,
  logger?: Logger,
): Router {
  const router = Router();

  router.get('/current', async (req: Request, res: Response) => {
    const org = await ensureOrganization(req.auth!.orgId);
    res.status(200).json(OrganizationSchema.parse(toOrganizationDto(org)));
  });

  router.patch(
    '/current',
    requireRole('admin'),
    validateRequest({ body: UpdateOrgSettingsSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof UpdateOrgSettingsSchema>;
      const org = await ensureOrganization(req.auth!.orgId);

      if (body.customRedactionPatterns !== undefined) {
        for (const pattern of body.customRedactionPatterns) {
          const check = validateCustomRedactionPattern(pattern);
          if (!check.ok) {
            throw Errors.badRequest(
              `Invalid custom redaction pattern: ${check.reason}`,
              'INVALID_REDACTION_PATTERN',
            );
          }
        }
        org.customRedactionPatterns = body.customRedactionPatterns;
      }

      if (body.name !== undefined) org.name = body.name;
      if (body.allowCloudLlm !== undefined) org.allowCloudLlm = body.allowCloudLlm;
      await org.save();

      await recordAudit(
        {
          orgId: req.auth!.orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'org.settings.updated',
          resourceType: 'organization',
          resourceId: org.slug,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: {
            allowCloudLlm: org.allowCloudLlm,
            customRedactionPatternCount: org.customRedactionPatterns.length,
          },
        },
        logger,
      );

      res.status(200).json(OrganizationSchema.parse(toOrganizationDto(org)));
    },
  );

  router.get('/members', requireRole('admin'), async (req: Request, res: Response) => {
    const docs = await MembershipModel.find({ orgId: req.auth!.orgId }).sort({ createdAt: -1 });
    res.status(200).json({ items: docs.map(toMembershipDto) });
  });

  router.get('/invitations', requireRole('admin'), async (req: Request, res: Response) => {
    const docs = await InvitationModel.find({ orgId: req.auth!.orgId }).sort({ createdAt: -1 });
    res.status(200).json({ items: docs.map(toInvitationDto) });
  });

  router.post(
    '/invitations',
    requireRole('admin'),
    validateRequest({ body: CreateInvitationSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof CreateInvitationSchema>;
      const rawToken = `inv_${generateOpaqueToken(24)}`;
      const tokenHash = hashWithPepper(`${env.SESSION_HMAC_SECRET}:invite`, rawToken);
      const expiresAt = new Date(Date.now() + FORTY_EIGHT_HOURS_MS);

      const doc = await InvitationModel.create({
        orgId: req.auth!.orgId,
        email: body.email.toLowerCase(),
        role: body.role,
        tokenHash,
        invitedBy: req.auth!.email,
        usedAt: null,
        usedBy: null,
        expiresAt,
        createdAt: new Date(),
      });

      await recordAudit(
        {
          orgId: req.auth!.orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'org.invitation.created',
          resourceType: 'invitation',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { role: body.role },
        },
        logger,
      );

      res.status(201).json({
        invitation: toInvitationDto(doc),
        /** Returned strictly once on creation. */
        token: rawToken,
      });
    },
  );

  router.delete('/invitations/:id', requireRole('admin'), async (req: Request, res: Response) => {
    const id = String(req.params['id']);
    const deleted = await InvitationModel.findOneAndDelete({
      _id: id,
      orgId: req.auth!.orgId,
    });
    if (!deleted) {
      throw Errors.notFound('Invitation not found', 'INVITATION_NOT_FOUND');
    }

    await recordAudit(
      {
        orgId: req.auth!.orgId,
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        eventType: 'org.invitation.revoked',
        resourceType: 'invitation',
        resourceId: id,
        outcome: 'succeeded',
        ip: req.ip,
        requestId: req.requestId,
      },
      logger,
    );

    res.status(200).json({ ok: true });
  });

  router.post(
    '/invitations/accept',
    validateRequest({ body: AcceptInvitationSchema }),
    async (req: Request, res: Response) => {
      const { token } = req.validatedBody as z.infer<typeof AcceptInvitationSchema>;
      const tokenHash = hashWithPepper(`${env.SESSION_HMAC_SECRET}:invite`, token);

      const claimed = await InvitationModel.findOneAndUpdate(
        {
          tokenHash,
          usedAt: null,
          expiresAt: trusted({ $gt: new Date() }),
        },
        {
          $set: {
            usedAt: new Date(),
            usedBy: req.auth!.userId,
          },
        },
        { returnDocument: 'after' },
      );

      if (!claimed) {
        throw Errors.unauthorized(
          'Invitation is invalid, expired, or has already been used',
          'INVITATION_INVALID',
        );
      }

      if (claimed.email !== req.auth!.email.toLowerCase()) {
        // Revert single-use claim if wrong email attempted
        await InvitationModel.updateOne(
          { _id: claimed._id },
          { $set: { usedAt: null, usedBy: null } },
        );
        throw Errors.forbidden(
          'This invitation was issued for a different email address',
          'INVITATION_EMAIL_MISMATCH',
        );
      }

      await MembershipModel.findOneAndUpdate(
        { orgId: claimed.orgId, userId: req.auth!.userId },
        { $set: { role: claimed.role } },
        { upsert: true, returnDocument: 'after' },
      );

      const org = await OrganizationModel.findOne({ slug: claimed.orgId });
      await UserModel.updateOne(
        { _id: req.auth!.userId },
        { $set: { orgId: claimed.orgId, role: claimed.role } },
      );

      await recordAudit(
        {
          orgId: claimed.orgId,
          actorId: req.auth!.userId,
          actorRole: claimed.role,
          eventType: 'org.invitation.accepted',
          resourceType: 'invitation',
          resourceId: claimed._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
        },
        logger,
      );

      res.status(200).json({
        orgId: claimed.orgId,
        role: claimed.role,
        organization: org ? toOrganizationDto(org) : null,
      });
    },
  );

  return router;
}
