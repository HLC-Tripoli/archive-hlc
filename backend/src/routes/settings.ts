import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { ApiError } from '../lib/errors.js';
import type { AuthGuards } from '../plugins/auth.js';
import { writeAudit, type AuditContext } from '../services/audit.js';
import {
  getAllSettings,
  getDefaultLanguage,
  getSystemName,
  getSystemSubtitle,
  setSetting,
} from '../services/settings.js';

export interface SettingsRoutesDeps {
  pool: Pool;
  guards: AuthGuards;
  defaultUploadMaxMb: number;
  defaultSessionTtlHours: number;
}

function extractAuditContext(request: FastifyRequest): AuditContext {
  return {
    ip: request.ip,
    userAgent: (request.headers['user-agent'] ?? '') || null,
  };
}

export function registerSettingsRoutes(app: FastifyInstance, deps: SettingsRoutesDeps): void {
  const { pool, guards, defaultUploadMaxMb, defaultSessionTtlHours } = deps;

  // إعدادات عامة مرئية قبل تسجيل الدخول (اسم المنظومة والوصف الفرعي واللغة الافتراضية)
  app.get('/settings/public', async () => {
    const [systemName, systemSubtitle, defaultLanguage] = await Promise.all([
      getSystemName(pool),
      getSystemSubtitle(pool),
      getDefaultLanguage(pool),
    ]);
    return { systemName, systemSubtitle, defaultLanguage };
  });

  // استرجاع الإعدادات العامة (متاح لجميع المستخدمين المسجلين لعرض قيود الرفع وحالة التذاكر)
  app.get('/settings', { preHandler: guards.requireAuth }, async () => {
    return getAllSettings(pool, {
      uploadMaxMb: defaultUploadMaxMb,
      sessionTtlHours: defaultSessionTtlHours,
    });
  });

  // تعديل الإعدادات العامة (للمدير فقط)
  app.patch(
    '/settings',
    {
      preHandler: [guards.requireAuth, guards.requireAdmin],
      schema: {
        body: {
          type: 'object',
          properties: {
            uploadMaxMb: { type: 'integer', minimum: 5, maximum: 100 },
            systemName: { type: 'string', minLength: 1, maxLength: 120 },
            systemSubtitle: { type: 'string', minLength: 1, maxLength: 120 },
            defaultLanguage: { type: 'string', enum: ['ar', 'en'] },
            sessionTtlHours: { type: 'integer', minimum: 1, maximum: 720 },
            supportTicketsEnabled: { type: 'boolean' },
          },
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      const body = request.body as {
        uploadMaxMb?: number;
        systemName?: string;
        systemSubtitle?: string;
        defaultLanguage?: 'ar' | 'en';
        sessionTtlHours?: number;
        supportTicketsEnabled?: boolean;
      };
      const changed: Record<string, unknown> = {};

      if (body.uploadMaxMb !== undefined) {
        if (!Number.isInteger(body.uploadMaxMb) || body.uploadMaxMb < 5 || body.uploadMaxMb > 100) {
          throw ApiError.badRequest('invalid_upload_max', 'يجب أن يكون الحد الأقصى بين 5 و 100 ميجابايت.');
        }
        await setSetting(pool, 'upload_max_mb', String(body.uploadMaxMb));
        changed.uploadMaxMb = body.uploadMaxMb;
      }

      if (body.systemName !== undefined) {
        const trimmedName = body.systemName.trim();
        if (!trimmedName) {
          throw ApiError.badRequest('invalid_system_name', 'اسم المنظومة مطلوب.');
        }
        await setSetting(pool, 'system_name', trimmedName);
        changed.systemName = trimmedName;
      }

      if (body.systemSubtitle !== undefined) {
        const trimmedSubtitle = body.systemSubtitle.trim();
        if (!trimmedSubtitle) {
          throw ApiError.badRequest('invalid_system_subtitle', 'الوصف الفرعي للمنظومة مطلوب.');
        }
        await setSetting(pool, 'system_subtitle', trimmedSubtitle);
        changed.systemSubtitle = trimmedSubtitle;
      }

      if (body.defaultLanguage !== undefined) {
        await setSetting(pool, 'default_language', body.defaultLanguage);
        changed.defaultLanguage = body.defaultLanguage;
      }

      if (body.sessionTtlHours !== undefined) {
        if (
          !Number.isInteger(body.sessionTtlHours) ||
          body.sessionTtlHours < 1 ||
          body.sessionTtlHours > 720
        ) {
          throw ApiError.badRequest(
            'invalid_session_ttl',
            'يجب أن تكون مدة الجلسة بين 1 و 720 ساعة.',
          );
        }
        await setSetting(pool, 'session_ttl_hours', String(body.sessionTtlHours));
        changed.sessionTtlHours = body.sessionTtlHours;
      }

      if (body.supportTicketsEnabled !== undefined) {
        await setSetting(
          pool,
          'support_tickets_enabled',
          body.supportTicketsEnabled ? 'true' : 'false',
        );
        changed.supportTicketsEnabled = body.supportTicketsEnabled;
      }

      if (Object.keys(changed).length > 0) {
        await writeAudit(
          pool,
          {
            actorUserId: request.authUser!.id,
            actorUsername: request.authUser!.username,
            action: 'setting.updated',
            entityType: 'setting',
            entityId: 'system_settings',
            details: changed,
          },
          extractAuditContext(request),
        );
      }

      return getAllSettings(pool, {
        uploadMaxMb: defaultUploadMaxMb,
        sessionTtlHours: defaultSessionTtlHours,
      });
    },
  );
}
