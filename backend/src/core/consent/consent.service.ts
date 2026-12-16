import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry } from '../kernel/extension-points';
import { ApiException } from '../kernel/http/api.exception';
import { currentIp, currentRequestId } from '../kernel/http/request-context';
import { auditIpHash } from '../kernel/security/hash';
import { FieldEncryptionService } from './field-encryption.service';
import { DeletionBridge } from './deletion-bridge';
import { addCalendarDays, compareSemver } from './time';
import { zipStored } from './zip';

export const MANDATORY_DOCUMENTS = ['user_agreement', 'privacy_policy', 'children_privacy'] as const;
export const SENSITIVE_CATEGORIES = ['location', 'health_device', 'id_number'] as const;
export type SensitiveCategory = (typeof SENSITIVE_CATEGORIES)[number];
export type DocumentId = (typeof MANDATORY_DOCUMENTS)[number];

interface DocumentRow {
  document_id: string;
  version: string;
  locale: string;
  title: string;
  body_md: string;
  material_change: boolean;
  effective_at: Date;
  published_at: Date;
}

@Injectable()
export class ConsentService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(FieldEncryptionService) private readonly encryption: FieldEncryptionService,
    @Inject(DeletionBridge) private readonly deletion: DeletionBridge,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDataExport({
      moduleId: 'consent',
      exportForUser: (userId) => this.exportUser(userId),
    });
    this.events.subscribe({
      id: 'consent.deletion-scheduled',
      moduleId: 'consent',
      event: 'identity.account_deletion_scheduled',
      handle: async (payload, _event, client) => {
        const body = payload as { userId?: string; executeAt?: string };
        if (!body.userId || !body.executeAt) return;
        const open = await client.query(
          `SELECT id FROM core_consent.dsr_requests WHERE user_id = $1 AND type = 'deletion' AND status IN ('pending', 'processing')`,
          [body.userId],
        );
        if ((open.rowCount ?? 0) > 0) return;
        await client.query(
          `INSERT INTO core_consent.dsr_requests (id, user_id, type, status, due_at, checkpoints)
           VALUES ($1, $2, 'deletion', 'pending', $3, $4::jsonb)`,
          [randomUUID(), body.userId, new Date(body.executeAt), JSON.stringify({ linked: 'identity.account_deletion_scheduled' })],
        );
      },
    });
    this.events.subscribe({
      id: 'consent.account-deleted',
      moduleId: 'consent',
      event: 'identity.account_deleted',
      handle: async (payload, _event, client) => {
        const body = payload as { userId?: string };
        if (!body.userId) return;
        const db = client as unknown as PoolClient;
        const rows = await db.query<{ id: string }>(
          `UPDATE core_consent.dsr_requests
           SET status = 'completed', completed_at = now(), checkpoints = checkpoints || '{"erasure": true}'::jsonb
           WHERE user_id = $1 AND type = 'deletion' AND status <> 'completed'
           RETURNING id`,
          [body.userId],
        );
        for (const row of rows.rows) {
          await this.events.publish('consent.dsr_deletion_completed', { requestId: row.id, userId: body.userId }, db);
        }
      },
    });
  }

  async publishDocument(input: {
    documentId: DocumentId;
    version: string;
    materialChange: boolean;
    effectiveAt: string;
    locales: { locale: 'zh' | 'en'; title: string; bodyMd: string }[];
    publishedBy: string;
  }): Promise<{ documentId: string; version: string; webPath: string }> {
    if (!/^\d+\.\d+\.\d+$/.test(input.version)) throw new ApiException(400, 'VALIDATION_FAILED');
    const locales = new Set(input.locales.map((item) => item.locale));
    if (!locales.has('zh') || !locales.has('en')) throw new ApiException(400, 'VALIDATION_FAILED');
    await withTransaction(this.pool, async (client) => {
      for (const locale of input.locales) {
        await client.query(
          `INSERT INTO core_consent.legal_documents
            (document_id, version, locale, title, body_md, material_change, effective_at, published_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [input.documentId, input.version, locale.locale, locale.title, locale.bodyMd, input.materialChange, new Date(input.effectiveAt), input.publishedBy],
        );
      }
      await this.events.publish(
        'consent.document_published',
        { documentId: input.documentId, version: input.version, materialChange: input.materialChange, effectiveAt: new Date(input.effectiveAt).toISOString() },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId: input.publishedBy,
        action: 'consent.document_published',
        targetType: 'legal_document',
        targetId: `${input.documentId}:${input.version}`,
        metadata: { materialChange: input.materialChange },
        client,
      });
    });
    return { documentId: input.documentId, version: input.version, webPath: `/legal/${input.documentId}/${input.version}` };
  }

  async currentDocuments(): Promise<{
    documents: { documentId: string; version: string; materialChange: boolean; effectiveAt: string; webPath: string }[];
  }> {
    const rows = await this.loadDocuments();
    const latest = new Map<string, DocumentRow>();
    for (const row of rows) {
      if (row.locale !== 'zh') continue;
      const current = latest.get(row.document_id);
      if (!current || compareSemver(row.version, current.version) > 0) latest.set(row.document_id, row);
    }
    return {
      documents: [...latest.values()].map((row) => ({
        documentId: row.document_id,
        version: row.version,
        materialChange: row.material_change,
        effectiveAt: new Date(row.effective_at).toISOString(),
        webPath: `/legal/${row.document_id}/${row.version}`,
      })),
    };
  }

  async documentVersion(documentId: string, version: string, locale: 'zh' | 'en'): Promise<{
    documentId: string;
    version: string;
    locale: string;
    title: string;
    bodyMd: string;
    materialChange: boolean;
    effectiveAt: string;
    webPath: string;
  }> {
    const rows = await this.pool.query<DocumentRow>(
      `SELECT document_id, version, locale, title, body_md, material_change, effective_at, published_at
       FROM core_consent.legal_documents WHERE document_id = $1 AND version = $2 AND locale = $3`,
      [documentId, version, locale],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'DOCUMENT_VERSION_NOT_FOUND');
    return {
      documentId: row.document_id,
      version: row.version,
      locale: row.locale,
      title: row.title,
      bodyMd: row.body_md,
      materialChange: row.material_change,
      effectiveAt: new Date(row.effective_at).toISOString(),
      webPath: `/legal/${row.document_id}/${row.version}`,
    };
  }

  async recordAcceptances(userId: string, acceptances: { documentId: string; version: string; locale?: 'zh' | 'en' }[]): Promise<{ recorded: true }> {
    await withTransaction(this.pool, async (client) => {
      for (const acceptance of acceptances) {
        const found = await client.query(
          'SELECT 1 FROM core_consent.legal_documents WHERE document_id = $1 AND version = $2',
          [acceptance.documentId, acceptance.version],
        );
        if (found.rowCount === 0) throw new ApiException(404, 'DOCUMENT_VERSION_NOT_FOUND');
        await this.appendLedger(client, {
          userId,
          documentId: acceptance.documentId,
          version: acceptance.version,
          action: 'accept',
          locale: acceptance.locale ?? 'zh',
          category: null,
          memberId: null,
        });
        await this.events.publish(
          'consent.recorded',
          { userId, memberId: null, documentId: acceptance.documentId, version: acceptance.version, action: 'accept' },
          client,
        );
      }
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'consent.recorded',
        targetType: 'user',
        targetId: userId,
        metadata: { count: acceptances.length },
        client,
      });
    });
    return { recorded: true };
  }

  async status(userId: string): Promise<{ requiredPending: { documentId: string; version: string }[]; sensitivePending: string[] }> {
    const requiredPending = await this.pendingMaterial(userId);
    const grants = await this.pool.query<{ category: string }>(
      `SELECT category FROM core_consent.sensitive_consents WHERE user_id = $1 AND withdrawn_at IS NULL`,
      [userId],
    );
    const granted = new Set(grants.rows.map((row) => row.category));
    return {
      requiredPending,
      sensitivePending: SENSITIVE_CATEGORIES.filter((category) => !granted.has(category)),
    };
  }

  async pendingMaterial(userId: string): Promise<{ documentId: string; version: string }[]> {
    const required = await this.requiredVersions();
    if (required.length === 0) return [];
    const accepts = await this.pool.query<{ document_id: string; document_version: string }>(
      `SELECT document_id, document_version FROM core_consent.consent_ledger
       WHERE subject_user_id = $1 AND action = 'accept'`,
      [userId],
    );
    const accepted = new Set(accepts.rows.map((row) => `${row.document_id}:${row.document_version}`));
    return required.filter((item) => !accepted.has(`${item.documentId}:${item.version}`));
  }

  async grantGuardianChild(input: {
    guardianUserId: string;
    childMemberId: string;
    childrenPrivacyVersion: string;
    acceptances: { documentId: string; version: string }[];
  }): Promise<{ granted: true }> {
    const matched = input.acceptances.some(
      (item) => item.documentId === 'children_privacy' && item.version === input.childrenPrivacyVersion,
    );
    if (!matched) throw new ApiException(403, 'GUARDIAN_CONSENT_REQUIRED');
    const published = await this.pool.query(
      `SELECT 1 FROM core_consent.legal_documents WHERE document_id = 'children_privacy' AND version = $1`,
      [input.childrenPrivacyVersion],
    );
    if (published.rowCount === 0) throw new ApiException(404, 'DOCUMENT_VERSION_NOT_FOUND');
    const member = await this.pool.query<{ guardian_id: string }>(
      `SELECT h.primary_guardian_account_id AS guardian_id
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = $1`,
      [input.childMemberId],
    );
    const household = member.rows[0];
    if (!household) throw new ApiException(404, 'MEMBER_NOT_FOUND');
    if (household.guardian_id !== input.guardianUserId) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    await withTransaction(this.pool, async (client) => {
      let ledgerId = 0;
      for (const acceptance of input.acceptances) {
        const id = await this.appendLedger(client, {
          userId: input.guardianUserId,
          documentId: acceptance.documentId,
          version: acceptance.version,
          action: 'accept',
          locale: 'zh',
          category: null,
          memberId: input.childMemberId,
        });
        if (acceptance.documentId === 'children_privacy') ledgerId = id;
      }
      try {
        const inserted = await client.query(
          `INSERT INTO core_consent.guardian_child_consents (id, guardian_user_id, child_member_id, ledger_id)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), input.guardianUserId, input.childMemberId, ledgerId],
        );
        if ((inserted.rowCount ?? 0) === 0) throw new ApiException(409, 'CONFLICT');
      } catch (error) {
        if (isUniqueViolation(error)) throw new ApiException(409, 'CONFLICT');
        throw error;
      }
      const occurredAt = new Date().toISOString();
      await this.events.publish(
        'consent.guardian_child_granted',
        { guardianUserId: input.guardianUserId, childMemberId: input.childMemberId, occurredAt },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId: input.guardianUserId,
        action: 'consent.guardian_child_granted',
        targetType: 'member',
        targetId: input.childMemberId,
        metadata: {},
        client,
      });
    });
    return { granted: true };
  }

  async assertChildCreationAllowed(input: { childMemberId: string; ageYears: number }): Promise<void> {
    if (input.ageYears >= 14) return;
    const allowed = await this.hasGuardianChildConsent(input.childMemberId);
    if (!allowed) throw new ApiException(403, 'GUARDIAN_CONSENT_REQUIRED');
  }

  async hasGuardianChildConsent(childMemberId: string): Promise<boolean> {
    const rows = await this.pool.query('SELECT 1 FROM core_consent.guardian_child_consents WHERE child_member_id = $1', [childMemberId]);
    return (rows.rowCount ?? 0) > 0;
  }

  async memberFlags(callerId: string, memberId: string, roles: readonly string[]): Promise<{
    isMinor: boolean;
    under14: boolean;
    guardianConsentAt: string | null;
  }> {
    const rows = await this.pool.query<{ guardian_user_id: string; created_at: Date }>(
      'SELECT guardian_user_id, created_at FROM core_consent.guardian_child_consents WHERE child_member_id = $1',
      [memberId],
    );
    const row = rows.rows[0];
    if (!row) return { isMinor: false, under14: false, guardianConsentAt: null };
    const privileged = roles.includes('platform_admin') || roles.includes('ops');
    if (row.guardian_user_id !== callerId && !privileged) throw new ApiException(403, 'FORBIDDEN');
    return { isMinor: true, under14: true, guardianConsentAt: new Date(row.created_at).toISOString() };
  }

  async grantSensitive(userId: string, category: SensitiveCategory, memberId: string | null): Promise<{ granted: true }> {
    await this.pool.query(
      `INSERT INTO core_consent.sensitive_consents (user_id, member_id, category, granted_at, withdrawn_at)
       VALUES ($1, $2, $3, now(), NULL)
       ON CONFLICT (user_id, category) DO UPDATE SET granted_at = now(), withdrawn_at = NULL, member_id = EXCLUDED.member_id`,
      [userId, memberId, category],
    );
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'consent.sensitive_granted',
      targetType: 'sensitive_consent',
      targetId: category,
      metadata: {},
    });
    return { granted: true };
  }

  async assertSensitiveConsent(userId: string, category: SensitiveCategory): Promise<void> {
    const rows = await this.pool.query(
      `SELECT 1 FROM core_consent.sensitive_consents WHERE user_id = $1 AND category = $2 AND withdrawn_at IS NULL`,
      [userId, category],
    );
    if (rows.rowCount === 0) throw new ApiException(403, 'SENSITIVE_CONSENT_REQUIRED', category);
  }

  async withdraw(userId: string, category: SensitiveCategory, memberId: string | null): Promise<{ withdrawn: true; purgeDueAt: string | null }> {
    const existing = await this.pool.query(
      'SELECT 1 FROM core_consent.sensitive_consents WHERE user_id = $1 AND category = $2',
      [userId, category],
    );
    if (existing.rowCount === 0) throw new ApiException(404, 'NOT_FOUND');
    const purgeDue = category === 'health_device' ? addCalendarDays(new Date(), 15) : null;
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE core_consent.sensitive_consents SET withdrawn_at = now() WHERE user_id = $1 AND category = $2`,
        [userId, category],
      );
      await this.appendLedger(client, {
        userId,
        documentId: 'sensitive',
        version: '0.0.0',
        action: 'withdraw',
        locale: 'zh',
        category,
        memberId,
      });
      if (purgeDue) {
        await client.query(
          `INSERT INTO core_consent.device_data_purges (id, user_id, member_id, purge_due_at) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), userId, memberId, purgeDue],
        );
      }
      await this.events.publish('consent.withdrawn', { userId, memberId, category }, client);
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'consent.withdrawn',
        targetType: 'sensitive_consent',
        targetId: category,
        metadata: {},
        client,
      });
    });
    return { withdrawn: true, purgeDueAt: purgeDue ? purgeDue.toISOString() : null };
  }

  async requestExport(userId: string): Promise<{ id: string; status: string; dueAt: string; artifactUrl: string | null }> {
    const open = await this.pool.query(
      `SELECT id FROM core_consent.dsr_requests WHERE user_id = $1 AND type = 'export' AND status IN ('pending', 'processing')`,
      [userId],
    );
    if ((open.rowCount ?? 0) > 0) throw new ApiException(409, 'DSR_ALREADY_OPEN');
    const id = randomUUID();
    const dueAt = addCalendarDays(new Date(), 15);
    await this.pool.query(
      `INSERT INTO core_consent.dsr_requests (id, user_id, type, status, due_at) VALUES ($1, $2, 'export', 'pending', $3)`,
      [id, userId, dueAt],
    );
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'consent.dsr_export_requested',
      targetType: 'dsr_request',
      targetId: id,
      metadata: {},
    });
    await this.completeExport(id, userId);
    return this.getRequest(userId, id);
  }

  async requestDeletion(userId: string): Promise<{ id: string; status: string; dueAt: string }> {
    const open = await this.pool.query(
      `SELECT id FROM core_consent.dsr_requests WHERE user_id = $1 AND type = 'deletion' AND status IN ('pending', 'processing')`,
      [userId],
    );
    if ((open.rowCount ?? 0) > 0) throw new ApiException(409, 'DSR_ALREADY_OPEN');
    const scheduled = await this.deletion.existing(userId);
    if (!scheduled) throw new ApiException(409, 'CONFLICT');
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO core_consent.dsr_requests (id, user_id, type, status, due_at, checkpoints)
       VALUES ($1, $2, 'deletion', 'pending', $3, $4::jsonb)`,
      [id, userId, new Date(scheduled.executeAt), JSON.stringify({ linked: 'identity.account_deletion_scheduled' })],
    );
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'consent.dsr_deletion_requested',
      targetType: 'dsr_request',
      targetId: id,
      metadata: {},
    });
    return { id, status: 'pending', dueAt: scheduled.executeAt };
  }

  async getRequest(userId: string, requestId: string): Promise<{ id: string; type: string; status: string; dueAt: string; completedAt: string | null; artifactUrl: string | null }> {
    const rows = await this.pool.query<{
      id: string;
      type: string;
      status: string;
      due_at: Date;
      completed_at: Date | null;
      artifact_url: string | null;
      user_id: string;
    }>('SELECT id, user_id, type, status, due_at, completed_at, artifact_url FROM core_consent.dsr_requests WHERE id = $1', [requestId]);
    const row = rows.rows[0];
    if (!row || row.user_id !== userId) throw new ApiException(404, 'NOT_FOUND');
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      dueAt: new Date(row.due_at).toISOString(),
      completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
      artifactUrl: row.artifact_url,
    };
  }

  async downloadArtifact(requestId: string, expires: string, signature: string): Promise<Buffer> {
    const exp = Number(expires);
    if (!Number.isFinite(exp) || exp < Date.now()) throw new ApiException(403, 'FORBIDDEN');
    const expected = signDownload(this.env.JWT_ACCESS_SECRET, requestId, exp);
    if (!safeEqual(signature, expected)) throw new ApiException(403, 'FORBIDDEN');
    const rows = await this.pool.query<{ ciphertext: Buffer; key_id: string; nonce: Buffer }>(
      'SELECT ciphertext, key_id, nonce FROM core_consent.dsr_artifacts WHERE request_id = $1',
      [requestId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    return this.encryption.decryptBytes({ ciphertext: row.ciphertext, keyId: row.key_id, nonce: row.nonce }, 'dsr_export');
  }

  private async completeExport(requestId: string, userId: string): Promise<void> {
    const files = [];
    for (const provider of this.extensions.listDataExports()) {
      const body = await provider.exportForUser(userId);
      files.push({ name: `${provider.moduleId}.json`, data: Buffer.from(JSON.stringify(body)) });
    }
    const archive = zipStored(files);
    const blob = this.encryption.encryptBytes(archive, 'dsr_export');
    const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const signature = signDownload(this.env.JWT_ACCESS_SECRET, requestId, expires);
    const artifactUrl = `/v1/consent/dsr/${requestId}/artifact?expires=${expires}&sig=${signature}`;
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core_consent.dsr_artifacts (request_id, ciphertext, key_id, nonce) VALUES ($1, $2, $3, $4)`,
        [requestId, blob.ciphertext, blob.keyId, blob.nonce],
      );
      await client.query(
        `UPDATE core_consent.dsr_requests SET status = 'completed', completed_at = now(), artifact_url = $2 WHERE id = $1`,
        [requestId, artifactUrl],
      );
      await this.events.publish('consent.dsr_export_completed', { requestId, userId }, client);
      await this.audit.append({
        actorType: 'system',
        actorId: 'consent.export',
        action: 'consent.dsr_export_completed',
        targetType: 'dsr_request',
        targetId: requestId,
        metadata: {},
        client,
      });
    });
  }

  private async requiredVersions(): Promise<{ documentId: string; version: string }[]> {
    const rows = await this.loadDocuments();
    const pending: { documentId: string; version: string }[] = [];
    const now = Date.now();
    for (const documentId of MANDATORY_DOCUMENTS) {
      const material = rows.filter(
        (row) => row.document_id === documentId && row.locale === 'zh' && row.material_change && new Date(row.effective_at).getTime() <= now,
      );
      if (material.length === 0) continue;
      material.sort((left, right) => compareSemver(right.version, left.version));
      const latest = material[0];
      if (latest) pending.push({ documentId, version: latest.version });
    }
    return pending;
  }

  private async loadDocuments(): Promise<DocumentRow[]> {
    const rows = await this.pool.query<DocumentRow>(
      `SELECT document_id, version, locale, title, body_md, material_change, effective_at, published_at FROM core_consent.legal_documents`,
    );
    return rows.rows;
  }

  private async appendLedger(
    client: PoolClient,
    input: {
      userId: string;
      documentId: string;
      version: string;
      action: 'accept' | 'withdraw';
      locale: string;
      category: string | null;
      memberId: string | null;
    },
  ): Promise<number> {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO core_consent.consent_ledger
        (subject_user_id, subject_member_id, document_id, document_version, action, category, locale, ip_hash, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        input.userId,
        input.memberId,
        input.documentId,
        input.version,
        input.action,
        input.category,
        input.locale,
        auditIpHash(currentIp(), this.env.IP_HASH_SALT),
        currentRequestId(),
      ],
    );
    return Number(inserted.rows[0]?.id ?? 0);
  }

  private async exportUser(userId: string): Promise<Record<string, unknown>> {
    const ledger = await this.pool.query(
      `SELECT document_id, document_version, action, category, locale, created_at FROM core_consent.consent_ledger WHERE subject_user_id = $1 ORDER BY id`,
      [userId],
    );
    const sensitive = await this.pool.query(
      'SELECT category, granted_at, withdrawn_at FROM core_consent.sensitive_consents WHERE user_id = $1',
      [userId],
    );
    const requests = await this.pool.query(
      'SELECT id, type, status, due_at, completed_at FROM core_consent.dsr_requests WHERE user_id = $1',
      [userId],
    );
    return { ledger: ledger.rows, sensitive: sensitive.rows, requests: requests.rows };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505';
}

function signDownload(secret: string, requestId: string, expires: number): string {
  return createHmac('sha256', secret).update(`${requestId}.${expires}`).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
