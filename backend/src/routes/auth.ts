import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import {
  hashPassword,
  validatePassword,
  verifyDummyPassword,
  verifyPassword,
} from '../lib/security.js';
import type { AuthGuards } from '../plugins/auth.js';
import { writeAudit } from '../services/audit.js';
import { getSessionTtlHours } from '../services/settings.js';
import {
  createSession,
  destroySession,
  destroyUserSessions,
  SESSION_COOKIE_NAME,
} from '../services/sessions.js';
import {
  countActiveAdmins,
  createUser,
  findUserByIdentifier,
  getUserById,
  setUserPassword,
  touchLastLogin,
} from '../services/users.js';

export interface AuthRoutesDeps {
  pool: Pool;
  config: AppConfig;
  guards: AuthGuards;
}

// يقبل الطلب معرّفاً واحداً: identifier (الواجهة الحالية) أو username (عملاء قدامى).
// anyOf يضمن وجود أحدهما، وadditionalProperties: false يمنع أي حقول غير متوقعة.
const LOGIN_BODY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['password'],
  anyOf: [{ required: ['identifier'] }, { required: ['username'] }],
  properties: {
    identifier: { type: 'string', minLength: 1, maxLength: 128 },
    username: { type: 'string', minLength: 1, maxLength: 64 },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const { pool, config, guards } = deps;

  app.get('/auth/setup-status', async () => {
    const adminCount = await countActiveAdmins(pool);
    return { needsSetup: adminCount === 0 };
  });

  app.post(
    '/auth/setup-admin',
    {
      config: { rateLimit: { max: config.rateLimits.loginMax, timeWindow: '5 minutes' } },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['username', 'displayName', 'password'],
          properties: {
            username: { type: 'string', minLength: 2, maxLength: 64 },
            displayName: { type: 'string', minLength: 2, maxLength: 120 },
            employeeNumber: { type: 'string', maxLength: 64 },
            password: { type: 'string', minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        username: string;
        displayName: string;
        employeeNumber?: string;
        password: string;
      };
      const auditContext = {
        ip: request.ip,
        userAgent: (request.headers['user-agent'] ?? '') || null,
      };

      validatePassword(body.password);
      const passwordHash = await hashPassword(body.password);

      const ttlHours = await getSessionTtlHours(pool, config.sessionTtlHours);

      const created = await withTransaction(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(918273645)');
        const adminCount = await countActiveAdmins(client);
        if (adminCount > 0) {
          throw new ApiError(
            409,
            'SETUP_ALREADY_COMPLETED',
            'تم إعداد حساب المدير مسبقاً ولا يمكن إعادة تشغيل الإعداد.',
          );
        }

        const user = await createUser(client, {
          username: body.username.trim(),
          displayName: body.displayName.trim(),
          employeeNumber: body.employeeNumber?.trim() || null,
          role: 'admin',
          passwordHash,
        });

        await writeAudit(
          client,
          {
            actorUserId: user.id,
            actorUsername: user.username,
            action: 'user.setup_admin',
            entityType: 'user',
            entityId: user.id,
            details: { username: user.username, role: 'admin' },
          },
          auditContext,
        );

        const session = await createSession(client, user.id, {
          ttlHours,
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });
        return { user, session };
      });

      reply.setCookie(SESSION_COOKIE_NAME, created.session.token, {
        ...guards.sessionCookieOptions,
        maxAge: ttlHours * 3600,
      });
      return reply.code(201).send({
        user: created.user,
        csrfToken: created.session.csrfToken,
      });
    },
  );

  app.post(
    '/auth/login',
    {
      config: { rateLimit: { max: config.rateLimits.loginMax, timeWindow: '5 minutes' } },
      schema: { body: LOGIN_BODY_SCHEMA },
    },
    async (request, reply) => {
      const body = request.body as {
        identifier?: string;
        username?: string;
        password: string;
      };

      // عند إرسال الحقلين معاً يجب أن يشيرا إلى المعرّف نفسه، وإلا نرفض الطلب
      // بدل اختيار أحد الحسابين المحتملين.
      if (body.identifier !== undefined && body.username !== undefined) {
        if (body.identifier.trim().toLowerCase() !== body.username.trim().toLowerCase()) {
          throw ApiError.badRequest(
            'identifier_mismatch',
            'أرسل معرّف دخول واحداً فقط: identifier أو username.',
          );
        }
      }

      const identifier = (body.identifier ?? body.username ?? '').trim();
      const auditContext = {
        ip: request.ip,
        userAgent: (request.headers['user-agent'] ?? '').slice(0, 500) || null,
      };

      const lookup = await findUserByIdentifier(pool, identifier);
      const user = lookup.user;
      const passwordOk = user
        ? await verifyPassword(user.passwordHash, body.password)
        : await verifyDummyPassword(body.password);

      if (!user || !passwordOk || !user.isActive) {
        await writeAudit(
          pool,
          {
            actorUserId: user?.id ?? null,
            actorUsername: identifier || null,
            action: 'auth.login.failed',
            details: {
              reason: lookup.ambiguous
                ? 'ambiguous_identifier'
                : !user
                  ? 'unknown_user'
                  : !passwordOk
                    ? 'bad_password'
                    : 'inactive_account',
            },
          },
          auditContext,
        );
        // رسالة عامة واحدة لكل حالات الفشل: لا تكشف وجود الحساب ولا سبب الرفض.
        throw ApiError.unauthorized('اسم المستخدم أو كلمة المرور غير صحيحة.');
      }

      const ttlHours = await getSessionTtlHours(pool, config.sessionTtlHours);
      const session = await createSession(pool, user.id, {
        ttlHours,
        ip: auditContext.ip,
        userAgent: auditContext.userAgent,
      });
      await touchLastLogin(pool, user.id);
      await writeAudit(
        pool,
        { actorUserId: user.id, actorUsername: user.username, action: 'auth.login.success' },
        auditContext,
      );

      reply.setCookie(SESSION_COOKIE_NAME, session.token, {
        ...guards.sessionCookieOptions,
        maxAge: ttlHours * 3600,
      });
      return {
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          isActive: user.isActive,
          departmentId: user.departmentId,
          departmentName: user.departmentName,
          departmentActive: user.departmentActive,
          departmentPermissions: user.departmentPermissions,
          permissions: user.permissions,
        },
        csrfToken: session.csrfToken,
      };
    },
  );

  app.post('/auth/logout', { preHandler: guards.requireAuth }, async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (token) await destroySession(pool, token);
    guards.clearSessionCookie(reply);
    await writeAudit(
      pool,
      {
        actorUserId: request.authUser!.id,
        actorUsername: request.authUser!.username,
        action: 'auth.logout',
      },
      { ip: request.ip, userAgent: (request.headers['user-agent'] ?? '') || null },
    );
    return { ok: true };
  });

  app.get('/auth/session', async (request) => {
    if (!request.authUser || !request.authSession) {
      throw ApiError.unauthorized();
    }
    return { user: request.authUser, csrfToken: request.authSession.csrfToken };
  });

  app.post(
    '/auth/password',
    {
      preHandler: guards.requireAuth,
      config: { rateLimit: { max: config.rateLimits.sensitiveMax, timeWindow: '15 minutes' } },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string', minLength: 1, maxLength: 200 },
            newPassword: { type: 'string', minLength: 8, maxLength: 200 },
            confirmPassword: { type: 'string', minLength: 8, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { currentPassword: string; newPassword: string; confirmPassword?: string };
      if (body.confirmPassword !== undefined && body.newPassword !== body.confirmPassword) {
        throw ApiError.badRequest('password_mismatch', 'كلمتا المرور الجديدتان غير متطابقتين.');
      }
      validatePassword(body.newPassword);
      const user = await getUserById(pool, request.authUser!.id);
      if (!user) throw ApiError.unauthorized();
      const currentOk = await verifyPassword(user.passwordHash, body.currentPassword);
      if (!currentOk) {
        throw ApiError.badRequest('invalid_current_password', 'كلمة المرور الحالية غير صحيحة.');
      }
      const passwordHash = await hashPassword(body.newPassword);
      const revoked = await withTransaction(pool, async (client) => {
        await setUserPassword(client, user.id, passwordHash);
        return await destroyUserSessions(client, user.id, {
          exceptToken: request.cookies[SESSION_COOKIE_NAME],
        });
      });
      await writeAudit(
        pool,
        {
          actorUserId: user.id,
          actorUsername: user.username,
          action: 'auth.password.changed',
          entityType: 'user',
          entityId: user.id,
          details: { revokedSessions: revoked },
        },
        { ip: request.ip, userAgent: (request.headers['user-agent'] ?? '') || null },
      );
      return { ok: true };
    },
  );
}
