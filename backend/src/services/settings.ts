import type { Pool } from 'pg';

export async function getSetting(pool: Pool, key: string, defaultValue: string): Promise<string> {
  const { rows } = await pool.query<{ value: string }>(
    'SELECT value FROM system_settings WHERE key = $1',
    [key],
  );
  return rows[0]?.value ?? defaultValue;
}

export async function setSetting(pool: Pool, key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value],
  );
}

export async function getUploadMaxMb(pool: Pool, fallbackMb: number): Promise<number> {
  try {
    const raw = await getSetting(pool, 'upload_max_mb', String(fallbackMb));
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMb;
  } catch {
    return fallbackMb;
  }
}

export async function getSystemName(pool: Pool, fallbackName: string = 'هاتف ليبيا'): Promise<string> {
  try {
    const raw = (await getSetting(pool, 'system_name', fallbackName)).trim();
    return raw.length > 0 ? raw : fallbackName;
  } catch {
    return fallbackName;
  }
}

export async function getSystemSubtitle(
  pool: Pool,
  fallbackSubtitle: string = 'الأرشيف الإلكتروني',
): Promise<string> {
  try {
    const raw = (await getSetting(pool, 'system_subtitle', fallbackSubtitle)).trim();
    return raw.length > 0 ? raw : fallbackSubtitle;
  } catch {
    return fallbackSubtitle;
  }
}

export async function getDefaultLanguage(pool: Pool): Promise<'ar' | 'en'> {
  try {
    const raw = await getSetting(pool, 'default_language', 'ar');
    return raw === 'en' ? 'en' : 'ar';
  } catch {
    return 'ar';
  }
}

export async function getSessionTtlHours(pool: Pool, fallbackHours: number): Promise<number> {
  try {
    const raw = await getSetting(pool, 'session_ttl_hours', String(fallbackHours));
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 720 ? parsed : fallbackHours;
  } catch {
    return fallbackHours;
  }
}

export async function isSupportTicketsEnabled(pool: Pool): Promise<boolean> {
  try {
    const raw = await getSetting(pool, 'support_tickets_enabled', 'true');
    return raw !== 'false';
  } catch {
    return true;
  }
}

export interface AllSettingsSnapshot {
  uploadMaxMb: number;
  systemName: string;
  systemSubtitle: string;
  defaultLanguage: 'ar' | 'en';
  sessionTtlHours: number;
  supportTicketsEnabled: boolean;
}

export async function getAllSettings(
  pool: Pool,
  defaults: { uploadMaxMb: number; sessionTtlHours: number },
): Promise<AllSettingsSnapshot> {
  const [
    uploadMaxMb,
    systemName,
    systemSubtitle,
    defaultLanguage,
    sessionTtlHours,
    supportTicketsEnabled,
  ] = await Promise.all([
    getUploadMaxMb(pool, defaults.uploadMaxMb),
    getSystemName(pool),
    getSystemSubtitle(pool),
    getDefaultLanguage(pool),
    getSessionTtlHours(pool, defaults.sessionTtlHours),
    isSupportTicketsEnabled(pool),
  ]);
  return {
    uploadMaxMb,
    systemName,
    systemSubtitle,
    defaultLanguage,
    sessionTtlHours,
    supportTicketsEnabled,
  };
}
