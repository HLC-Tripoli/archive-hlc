import type { AppConfig } from '../config.js';

export function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

export interface OriginCheckInput {
  origin?: string | undefined;
  referer?: string | undefined;
  host?: string | undefined;
  protocol: string;
}

/**
 * فحص المصدر للطلبات المتغيّرة (POST/PUT/PATCH/DELETE):
 *   * إذا حُدد PUBLIC_ORIGIN في الإعدادات فهو المرجع الوحيد المقبول.
 *   * وإلا يقارن مع ترويسة Host الحالية (مع البروتوكول بعد الوكيل العكسي).
 *   * غياب ترويستي Origin و Referer يعني عميلاً غير متصفح؛ لا يُرفض الطلب،
 *     بينما تبقى حماية CSRF مطبَّقة على كل الطلبات المرتبطة بجلسة.
 */
export function isOriginAllowed(
  input: OriginCheckInput,
  config: Pick<AppConfig, 'publicOrigin' | 'publicOrigins'>,
): boolean {
  const configured =
    config.publicOrigins && config.publicOrigins.length > 0
      ? config.publicOrigins
      : config.publicOrigin
        ? [config.publicOrigin]
        : [];
  const expectedList =
    configured.length > 0
      ? configured
      : input.host
        ? [`${input.protocol}://${input.host}`]
        : [];
  if (expectedList.length === 0) return false;
  if (input.origin !== undefined && input.origin !== '') {
    const origin = normalizeOrigin(input.origin);
    return origin !== null && expectedList.includes(origin);
  }
  if (input.referer !== undefined && input.referer !== '') {
    const referer = normalizeOrigin(input.referer);
    return referer !== null && expectedList.includes(referer);
  }
  return true;
}
