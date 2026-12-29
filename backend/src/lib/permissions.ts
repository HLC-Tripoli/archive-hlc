import type { SessionUserInfo } from '../services/sessions.js';
import { ApiError } from './errors.js';

export const VALID_PERMISSIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'share',
  'attach_view',
  'attach_upload',
  'attach_delete',
] as const;
export type Permission = (typeof VALID_PERMISSIONS)[number];

export function hasPermission(user: SessionUserInfo, permission: Permission): boolean {
  if (user.role === 'admin') return true;
  if (!Array.isArray(user.permissions)) return false;
  return user.permissions.includes(permission);
}

export function assertPermission(user: SessionUserInfo, permission: Permission): void {
  if (!hasPermission(user, permission)) {
    throw new ApiError(403, 'permission_denied', `ليس لديك صلاحية ${permission}.`);
  }
}

export const DEPARTMENT_PERMISSIONS = [
  'incoming',
  'outgoing',
  'other',
  'internal',
  'proposal',
  'minutes',
  'report',
  'plans',
  'bill_of_quantities',
  'final_handover',
  'costs',
  'field_visit_report',
  'delivered_to',
] as const;
export type DepartmentPermission = (typeof DEPARTMENT_PERMISSIONS)[number];

export const DEFAULT_DEPARTMENT_PERMISSIONS: readonly DepartmentPermission[] = [
  'incoming',
  'outgoing',
  'other',
  'internal',
  'proposal',
  'minutes',
  'report',
  'plans',
  'bill_of_quantities',
  'final_handover',
  'costs',
  'field_visit_report',
  'delivered_to',
];

export function docTypeToDeptPerm(type: string): DepartmentPermission {
  if (type === 'other_attachments' || type === 'custody') return 'other';
  if ((DEPARTMENT_PERMISSIONS as readonly string[]).includes(type)) {
    return type as DepartmentPermission;
  }
  return 'other';
}

export function hasDepartmentPermission(
  user: SessionUserInfo,
  permission: DepartmentPermission,
): boolean {
  if (user.role === 'admin') return true;
  if (!Array.isArray(user.departmentPermissions)) return false;
  return user.departmentPermissions.includes(permission);
}

export function assertDepartmentPermission(
  user: SessionUserInfo,
  permission: DepartmentPermission,
): void {
  if (!hasDepartmentPermission(user, permission)) {
    throw new ApiError(
      403,
      'department_permission_denied',
      'إدارتك لا تملك صلاحية الوصول إلى هذا القسم أو الميزة.',
    );
  }
}
