import type { Pool } from 'pg';
import { withTransaction } from '../db/pool.js';
import { containsPattern } from '../lib/sql.js';

export type BroadcastAudience = 'all' | 'employees' | 'admins' | 'departments' | 'users';

export interface BroadcastAttachmentRecord {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface NotificationBroadcastRecord {
  id: string;
  title: string;
  body: string;
  audience: BroadcastAudience;
  isPopup: boolean;
  targetDepartmentIds: string[];
  targetUserIds: string[];
  targetDepartmentNames: string[];
  targetUserNames: string[];
  attachments: BroadcastAttachmentRecord[];
  sentBy: string | null;
  sentByName: string | null;
  recipientCount: number;
  createdAt: string;
}

export interface BroadcastTargetOptions {
  departments: Array<{ id: string; name: string }>;
  users: Array<{
    id: string;
    displayName: string;
    username: string;
    role: string;
    departmentId: string | null;
    departmentName: string | null;
  }>;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  actorUserId: string | null;
  actorName?: string | null;
  title: string;
  body: string;
  type: string;
  link: string | null;
  metadata: Record<string, unknown> | null;
  attachments?: BroadcastAttachmentRecord[];
  isRead: boolean;
  dismissedAt: string | null;
  createdAt: string;
}

function toAttachmentUrl(id: string): string {
  return `/api/v1/notifications/broadcast-images/${id}`;
}

async function loadAttachmentsByBroadcastIds(
  pool: Pool,
  broadcastIds: string[],
): Promise<Map<string, BroadcastAttachmentRecord[]>> {
  const map = new Map<string, BroadcastAttachmentRecord[]>();
  const uniqueIds = Array.from(new Set(broadcastIds.filter(Boolean)));
  if (uniqueIds.length === 0) return map;
  const res = await pool.query<{
    id: string;
    broadcast_id: string;
    original_name: string;
    mime_type: string;
    size_bytes: string | number;
  }>(
    `SELECT id, broadcast_id, original_name, mime_type, size_bytes
       FROM notification_broadcast_attachments
      WHERE broadcast_id = ANY($1::uuid[])
      ORDER BY created_at ASC`,
    [uniqueIds],
  );
  for (const row of res.rows) {
    const list = map.get(row.broadcast_id) ?? [];
    list.push({
      id: row.id,
      name: row.original_name,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      url: toAttachmentUrl(row.id),
    });
    map.set(row.broadcast_id, list);
  }
  return map;
}

export async function createBroadcastAttachmentDraft(
  pool: Pool,
  input: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    uploadedBy: string;
  },
): Promise<BroadcastAttachmentRecord> {
  await pool.query(
    `INSERT INTO notification_broadcast_attachments
      (id, broadcast_id, original_name, mime_type, size_bytes, storage_key, uploaded_by)
     VALUES ($1::uuid, NULL, $2, $3, $4, $5, $6::uuid)`,
    [
      input.id,
      input.originalName,
      input.mimeType,
      input.sizeBytes,
      input.storageKey,
      input.uploadedBy,
    ],
  );
  return {
    id: input.id,
    name: input.originalName,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    url: toAttachmentUrl(input.id),
  };
}

export async function getBroadcastAttachmentForUser(
  pool: Pool,
  attachmentId: string,
  userId: string,
  isAdmin: boolean,
): Promise<{
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
} | null> {
  const res = await pool.query<{
    id: string;
    broadcast_id: string | null;
    original_name: string;
    mime_type: string;
    size_bytes: string | number;
    storage_key: string;
    can_view: boolean;
  }>(
    `SELECT a.id, a.broadcast_id, a.original_name, a.mime_type, a.size_bytes, a.storage_key,
            (
              $3::boolean
              OR (
                a.broadcast_id IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM notifications n
                   WHERE n.broadcast_id = a.broadcast_id
                     AND n.user_id = $2::uuid
                )
              )
            ) AS can_view
       FROM notification_broadcast_attachments a
      WHERE a.id = $1::uuid
      LIMIT 1`,
    [attachmentId, userId, isAdmin],
  );
  const row = res.rows[0];
  if (!row || !row.can_view) return null;
  return {
    id: row.id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    storageKey: row.storage_key,
  };
}

export async function deleteDraftBroadcastAttachment(
  pool: Pool,
  attachmentId: string,
): Promise<{ deleted: boolean; storageKey?: string }> {
  const res = await pool.query<{ storage_key: string }>(
    `DELETE FROM notification_broadcast_attachments
      WHERE id = $1::uuid AND broadcast_id IS NULL
      RETURNING storage_key`,
    [attachmentId],
  );
  const row = res.rows[0];
  if (!row) return { deleted: false };
  return { deleted: true, storageKey: row.storage_key };
}

function extractInlineBroadcastImageIds(body: string): string[] {
  const ids: string[] = [];
  const regex = /\/api\/v1\/notifications\/broadcast-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    if (match[1]) ids.push(match[1].toLowerCase());
  }
  return ids;
}

export interface CreateNotificationInput {
  userId: string;
  actorUserId?: string | null;
  title: string;
  body: string;
  type?: string;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
}

export async function createNotification(
  pool: Pool,
  input: CreateNotificationInput,
): Promise<NotificationRecord> {
  const res = await pool.query<{
    id: string;
    user_id: string;
    actor_user_id: string | null;
    title: string;
    body: string;
    type: string;
    link: string | null;
    metadata: Record<string, unknown> | null;
    is_read: boolean;
    created_at: Date;
  }>(
    `INSERT INTO notifications (user_id, actor_user_id, title, body, type, link, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, user_id, actor_user_id, title, body, type, link, metadata, is_read, created_at`,
    [
      input.userId,
      input.actorUserId || null,
      input.title.trim(),
      input.body.trim(),
      input.type || 'system',
      input.link || null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );

  const row = res.rows[0];
  if (!row) {
    throw new Error('Failed to insert notification');
  }
  return {
    id: row.id,
    userId: row.user_id,
    actorUserId: row.actor_user_id,
    title: row.title,
    body: row.body,
    type: row.type,
    link: row.link,
    metadata: row.metadata,
    isRead: row.is_read,
    dismissedAt: null,
    createdAt: row.created_at.toISOString(),
  };
}

export async function notifyAdmins(
  pool: Pool,
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<void> {
  const adminsRes = await pool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE role = 'admin' AND is_active = true
       AND ($1::uuid IS NULL OR id != $1::uuid)`,
    [input.actorUserId || null],
  );

  for (const admin of adminsRes.rows) {
    await createNotification(pool, {
      ...input,
      userId: admin.id,
    });
  }
}

export async function notifyDepartmentUsers(
  pool: Pool,
  departmentId: string | null,
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<void> {
  const usersRes = await pool.query<{ id: string }>(
    `SELECT id FROM users
     WHERE is_active = true
       AND ($1::uuid IS NULL OR id != $1::uuid)
       AND (role = 'admin' OR ($2::uuid IS NOT NULL AND department_id = $2::uuid))`,
    [input.actorUserId || null, departmentId || null],
  );

  for (const user of usersRes.rows) {
    await createNotification(pool, {
      ...input,
      userId: user.id,
    });
  }
}

export async function listUserNotifications(
  pool: Pool,
  userId: string,
  options: { limit?: number; offset?: number; unreadOnly?: boolean } = {},
): Promise<{ items: NotificationRecord[]; unreadCount: number; pendingPopups: NotificationRecord[] }> {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const offset = Math.max(0, options.offset ?? 0);

  const unreadRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text as count FROM notifications WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  const unreadCount = parseInt(unreadRes.rows[0]?.count || '0', 10);

  let query = `
    SELECT n.id, n.user_id, n.actor_user_id, n.title, n.body, n.type, n.link, n.metadata, n.broadcast_id, n.is_read, n.dismissed_at, n.created_at,
           u.display_name AS actor_name
    FROM notifications n
    LEFT JOIN users u ON u.id = n.actor_user_id
    WHERE n.user_id = $1 AND n.type IN ('ticket', 'broadcast')
  `;
  const params: unknown[] = [userId];

  if (options.unreadOnly) {
    query += ` AND n.is_read = false`;
  }

  query += ` ORDER BY n.created_at DESC LIMIT $2 OFFSET $3`;
  params.push(limit, offset);

  const itemsRes = await pool.query<{
    id: string;
    user_id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    title: string;
    body: string;
    type: string;
    link: string | null;
    metadata: Record<string, unknown> | null;
    broadcast_id: string | null;
    is_read: boolean;
    dismissed_at: Date | null;
    created_at: Date;
  }>(query, params);

  const popupsRes = await pool.query<(typeof itemsRes.rows)[number]>(
    `SELECT n.id, n.user_id, n.actor_user_id, n.title, n.body, n.type, n.link, n.metadata, n.broadcast_id, n.is_read, n.dismissed_at, n.created_at,
            u.display_name AS actor_name
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_user_id
       JOIN notification_broadcasts b ON b.id = n.broadcast_id
      WHERE n.user_id = $1
        AND n.type = 'broadcast'
        AND b.is_popup = true
        AND n.dismissed_at IS NULL
      ORDER BY n.created_at DESC
      LIMIT 10`,
    [userId],
  );

  const allBroadcastIds = [
    ...itemsRes.rows.map((r) => r.broadcast_id).filter((v): v is string => Boolean(v)),
    ...popupsRes.rows.map((r) => r.broadcast_id).filter((v): v is string => Boolean(v)),
  ];
  const attachMap = await loadAttachmentsByBroadcastIds(pool, allBroadcastIds);

  const mapRow = (row: (typeof itemsRes.rows)[number]): NotificationRecord => ({
    id: row.id,
    userId: row.user_id,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    title: row.title,
    body: row.body,
    type: row.type,
    link: row.link,
    metadata: row.metadata,
    attachments: row.broadcast_id ? attachMap.get(row.broadcast_id) ?? [] : [],
    isRead: row.is_read,
    dismissedAt: row.dismissed_at ? row.dismissed_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  });

  const items: NotificationRecord[] = itemsRes.rows.map(mapRow);
  return { items, unreadCount, pendingPopups: popupsRes.rows.map(mapRow) };
}

export async function dismissPopupNotification(
  pool: Pool,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE notifications
        SET dismissed_at = COALESCE(dismissed_at, now()),
            is_read = true
      WHERE id = $1::uuid AND user_id = $2::uuid`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function listBroadcastTargets(
  pool: Pool,
  actorUserId: string,
): Promise<BroadcastTargetOptions> {
  const [deptsRes, usersRes] = await Promise.all([
    pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM departments WHERE is_active = true ORDER BY name ASC`,
    ),
    pool.query<{
      id: string;
      display_name: string;
      username: string;
      role: string;
      department_id: string | null;
      department_name: string | null;
    }>(
      `SELECT u.id, u.display_name, u.username, u.role::text AS role,
              u.department_id, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.is_active = true
          AND u.id <> $1::uuid
        ORDER BY coalesce(d.name, ''), u.display_name ASC`,
      [actorUserId],
    ),
  ]);

  return {
    departments: deptsRes.rows.map((d) => ({ id: d.id, name: d.name })),
    users: usersRes.rows.map((u) => ({
      id: u.id,
      displayName: u.display_name,
      username: u.username,
      role: u.role,
      departmentId: u.department_id,
      departmentName: u.department_name,
    })),
  };
}

export async function getUnreadCount(pool: Pool, userId: string): Promise<number> {
  const res = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text as count FROM notifications WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return parseInt(res.rows[0]?.count || '0', 10);
}

export async function markNotificationRead(
  pool: Pool,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markAllNotificationsRead(
  pool: Pool,
  userId: string,
): Promise<number> {
  const res = await pool.query(
    `UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return res.rowCount ?? 0;
}

export async function deleteNotification(
  pool: Pool,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM notifications WHERE id = $1 AND user_id = $2`,
    [notificationId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function clearAllNotifications(
  pool: Pool,
  userId: string,
): Promise<number> {
  const res = await pool.query(
    `DELETE FROM notifications WHERE user_id = $1 AND type IN ('ticket', 'broadcast')`,
    [userId],
  );
  return res.rowCount ?? 0;
}

export async function createBroadcast(
  pool: Pool,
  input: {
    title: string;
    body: string;
    audience: BroadcastAudience;
    isPopup?: boolean;
    departmentIds?: string[];
    userIds?: string[];
    attachmentIds?: string[];
    actorUserId: string;
  },
): Promise<NotificationBroadcastRecord> {
  const title = input.title.trim();
  const body = input.body.trim();
  const isPopup = Boolean(input.isPopup);
  const deptIds = Array.from(new Set(input.departmentIds ?? []));
  const userIds = Array.from(new Set(input.userIds ?? []));
  const candidateAttachmentIds = Array.from(
    new Set([
      ...(input.attachmentIds ?? []).map((id) => id.toLowerCase()),
      ...extractInlineBroadcastImageIds(body),
    ]),
  );

  return withTransaction(pool, async (client) => {
    let recipientsRes: { rows: Array<{ id: string }> };
    if (input.audience === 'departments' || input.audience === 'users') {
      recipientsRes = await client.query<{ id: string }>(
        `SELECT id FROM users
          WHERE is_active = true
            AND id <> $1::uuid
            AND (
              (cardinality($2::uuid[]) > 0 AND department_id = ANY($2::uuid[]))
              OR (cardinality($3::uuid[]) > 0 AND id = ANY($3::uuid[]))
            )`,
        [input.actorUserId, deptIds, userIds],
      );
    } else {
      const roleClause =
        input.audience === 'employees'
          ? `AND role = 'employee'`
          : input.audience === 'admins'
            ? `AND role = 'admin'`
            : '';

      recipientsRes = await client.query<{ id: string }>(
        `SELECT id FROM users
          WHERE is_active = true
            AND id <> $1::uuid
            ${roleClause}`,
        [input.actorUserId],
      );
    }
    const recipientIds = recipientsRes.rows.map((r) => r.id);

    const insertedRes = await client.query<{
      id: string;
      title: string;
      body: string;
      audience: BroadcastAudience;
      is_popup: boolean;
      target_department_ids: string[];
      target_user_ids: string[];
      sent_by: string | null;
      recipient_count: number;
      created_at: Date;
    }>(
      `INSERT INTO notification_broadcasts (title, body, audience, is_popup, target_department_ids, target_user_ids, sent_by, recipient_count)
       VALUES ($1, $2, $3, $4, $5::uuid[], $6::uuid[], $7, $8)
       RETURNING id, title, body, audience, is_popup, target_department_ids, target_user_ids, sent_by, recipient_count, created_at`,
      [title, body, input.audience, isPopup, deptIds, userIds, input.actorUserId, recipientIds.length],
    );
    const row = insertedRes.rows[0];
    if (!row) throw new Error('Failed to insert broadcast');

    let linkedAttachments: BroadcastAttachmentRecord[] = [];
    if (candidateAttachmentIds.length > 0) {
      const linkRes = await client.query<{
        id: string;
        original_name: string;
        mime_type: string;
        size_bytes: string | number;
      }>(
        `UPDATE notification_broadcast_attachments
            SET broadcast_id = $1::uuid
          WHERE id = ANY($2::uuid[])
            AND broadcast_id IS NULL
          RETURNING id, original_name, mime_type, size_bytes`,
        [row.id, candidateAttachmentIds],
      );
      linkedAttachments = linkRes.rows.map((a) => ({
        id: a.id,
        name: a.original_name,
        mimeType: a.mime_type,
        sizeBytes: Number(a.size_bytes),
        url: toAttachmentUrl(a.id),
      }));
    }

    if (recipientIds.length > 0) {
      const metadata = JSON.stringify({
        audience: input.audience,
        broadcastId: row.id,
        isPopup,
        hasImages: linkedAttachments.length > 0,
        imageCount: linkedAttachments.length,
        targetDepartmentCount: deptIds.length,
        targetUserCount: userIds.length,
      });
      await client.query(
        `INSERT INTO notifications (user_id, actor_user_id, title, body, type, link, metadata, broadcast_id)
         SELECT uid, $2::uuid, $3, $4, 'broadcast', NULL, $5::jsonb, $6::uuid
           FROM unnest($1::uuid[]) AS uid`,
        [recipientIds, input.actorUserId, title, body, metadata, row.id],
      );
    }

    const [senderRes, deptNamesRes, userNamesRes] = await Promise.all([
      client.query<{ display_name: string }>(
        `SELECT display_name FROM users WHERE id = $1::uuid`,
        [input.actorUserId],
      ),
      deptIds.length
        ? client.query<{ name: string }>(
            `SELECT name FROM departments WHERE id = ANY($1::uuid[]) ORDER BY name ASC`,
            [deptIds],
          )
        : Promise.resolve({ rows: [] as Array<{ name: string }> }),
      userIds.length
        ? client.query<{ display_name: string }>(
            `SELECT display_name FROM users WHERE id = ANY($1::uuid[]) ORDER BY display_name ASC`,
            [userIds],
          )
        : Promise.resolve({ rows: [] as Array<{ display_name: string }> }),
    ]);

    return {
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      isPopup: row.is_popup,
      targetDepartmentIds: row.target_department_ids ?? [],
      targetUserIds: row.target_user_ids ?? [],
      targetDepartmentNames: deptNamesRes.rows.map((d) => d.name),
      targetUserNames: userNamesRes.rows.map((u) => u.display_name),
      attachments: linkedAttachments,
      sentBy: row.sent_by,
      sentByName: senderRes.rows[0]?.display_name ?? null,
      recipientCount: row.recipient_count,
      createdAt: row.created_at.toISOString(),
    };
  });
}

export async function listBroadcasts(
  pool: Pool,
  options: { q?: string; page?: number; pageSize?: number } = {},
): Promise<{ items: NotificationBroadcastRecord[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, Math.min(options.pageSize ?? 20, 100));
  const offset = (page - 1) * pageSize;

  const conditions: string[] = [];
  const params: unknown[] = [];
  const q = (options.q ?? '').trim();
  if (q) {
    params.push(containsPattern(q));
    const p = `$${params.length}`;
    conditions.push(
      `(b.title ILIKE ${p} ESCAPE '\\' OR b.body ILIKE ${p} ESCAPE '\\' OR coalesce(u.display_name, '') ILIKE ${p} ESCAPE '\\')`,
    );
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRes = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM notification_broadcasts b
       LEFT JOIN users u ON u.id = b.sent_by
       ${where}`,
    params,
  );
  const total = countRes.rows[0]?.total ?? 0;

  params.push(pageSize, offset);
  const limitParam = `$${params.length - 1}`;
  const offsetParam = `$${params.length}`;

  const rowsRes = await pool.query<{
    id: string;
    title: string;
    body: string;
    audience: BroadcastAudience;
    is_popup: boolean;
    target_department_ids: string[] | null;
    target_user_ids: string[] | null;
    target_department_names: string[] | null;
    target_user_names: string[] | null;
    sent_by: string | null;
    sent_by_name: string | null;
    recipient_count: number;
    created_at: Date;
  }>(
    `SELECT b.id, b.title, b.body, b.audience, b.is_popup,
            b.target_department_ids, b.target_user_ids,
            COALESCE(
              (SELECT array_agg(d.name ORDER BY d.name) FROM departments d WHERE d.id = ANY(b.target_department_ids)),
              '{}'
            ) AS target_department_names,
            COALESCE(
              (SELECT array_agg(tu.display_name ORDER BY tu.display_name) FROM users tu WHERE tu.id = ANY(b.target_user_ids)),
              '{}'
            ) AS target_user_names,
            b.sent_by, u.display_name AS sent_by_name,
            b.recipient_count, b.created_at
       FROM notification_broadcasts b
       LEFT JOIN users u ON u.id = b.sent_by
       ${where}
      ORDER BY b.created_at DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}`,
    params,
  );

  const attachMap = await loadAttachmentsByBroadcastIds(
    pool,
    rowsRes.rows.map((r) => r.id),
  );

  return {
    items: rowsRes.rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      isPopup: Boolean(row.is_popup),
      targetDepartmentIds: row.target_department_ids ?? [],
      targetUserIds: row.target_user_ids ?? [],
      targetDepartmentNames: row.target_department_names ?? [],
      targetUserNames: row.target_user_names ?? [],
      attachments: attachMap.get(row.id) ?? [],
      sentBy: row.sent_by,
      sentByName: row.sent_by_name,
      recipientCount: row.recipient_count,
      createdAt: row.created_at.toISOString(),
    })),
    total,
    page,
    pageSize,
  };
}

export async function deleteBroadcast(
  pool: Pool,
  id: string,
): Promise<{ deleted: boolean; title?: string; recipientCount?: number; storageKeys: string[] }> {
  const keysRes = await pool.query<{ storage_key: string }>(
    `SELECT storage_key FROM notification_broadcast_attachments WHERE broadcast_id = $1::uuid`,
    [id],
  );
  const res = await pool.query<{ title: string; recipient_count: number }>(
    `DELETE FROM notification_broadcasts
      WHERE id = $1::uuid
      RETURNING title, recipient_count`,
    [id],
  );
  const row = res.rows[0];
  if (!row) return { deleted: false, storageKeys: [] };
  return {
    deleted: true,
    title: row.title,
    recipientCount: row.recipient_count,
    storageKeys: keysRes.rows.map((r) => r.storage_key),
  };
}

export async function deleteBroadcastsBatch(
  pool: Pool,
  ids: string[],
): Promise<{ deletedCount: number; titles: string[]; storageKeys: string[] }> {
  if (ids.length === 0) return { deletedCount: 0, titles: [], storageKeys: [] };
  const keysRes = await pool.query<{ storage_key: string }>(
    `SELECT storage_key FROM notification_broadcast_attachments WHERE broadcast_id = ANY($1::uuid[])`,
    [ids],
  );
  const res = await pool.query<{ title: string }>(
    `DELETE FROM notification_broadcasts
      WHERE id = ANY($1::uuid[])
      RETURNING title`,
    [ids],
  );
  return {
    deletedCount: res.rowCount ?? 0,
    titles: res.rows.map((r) => r.title),
    storageKeys: keysRes.rows.map((r) => r.storage_key),
  };
}
