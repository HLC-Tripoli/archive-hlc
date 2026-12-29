import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import {
  apiRequest,
  createTestContext,
  createTestUser,
  disposeTestContext,
  ensureMigrated,
  loginClient,
  resetDatabase,
  type AuthedClient,
  type TestContext,
} from './helpers.js';

let context: TestContext;
let adminClient: AuthedClient;
let employeeClient: AuthedClient;
let employeeDepartmentId: string;

before(async () => {
  context = await createTestContext();
  await ensureMigrated(context.pool);
});

beforeEach(async () => {
  await resetDatabase(context.pool);
  await createTestUser(context.pool, { username: 'admin', role: 'admin' });
  await createTestUser(context.pool, { username: 'employee', role: 'employee' });
  const employeeRow = await context.pool.query<{ department_id: string }>(
    "SELECT department_id FROM users WHERE username = 'employee'",
  );
  employeeDepartmentId = employeeRow.rows[0]!.department_id;
  adminClient = await loginClient(context.app, 'admin');
  employeeClient = await loginClient(context.app, 'employee');
});

after(async () => {
  await disposeTestContext(context);
});

async function createDocument(
  payload: Record<string, unknown>,
  client: AuthedClient = employeeClient,
): Promise<{ id: string; reference: string }> {
  const isOther =
    payload.type === 'other' ||
    payload.type === 'internal' ||
    payload.type === 'minutes' ||
    payload.type === 'proposal' ||
    payload.type === 'report' ||
    payload.type === 'other_attachments';
  const finalPayload =
    client === employeeClient && !isOther && payload.sequenceNumber === undefined
      ? { sequenceNumber: `SQ-${String(payload.reference ?? 'AUTO')}`, ...payload }
      : payload;
  const response = await apiRequest(context.app, client, 'POST', '/documents', { payload: finalPayload });
  assert.equal(response.statusCode, 201, response.body);
  return (response.json() as { document: { id: string; reference: string } }).document;
}

async function createDepartment(name: string): Promise<string> {
  const response = await apiRequest(context.app, adminClient, 'POST', '/departments', {
    payload: { name },
  });
  assert.equal(response.statusCode, 201, response.body);
  return (response.json() as { department: { id: string } }).department.id;
}

async function seedDocuments(departmentId: string, count = 25): Promise<void> {
  for (let index = 1; index <= count; index += 1) {
    const payload: Record<string, unknown> = {
      reference: `DOC-${String(index).padStart(3, '0')}`,
      title: `معاملة تجريبية ${index}`,
      type: index % 2 === 0 ? 'outgoing' : 'incoming',
      date: `2026-0${(index % 3) + 1}-${String(index).padStart(2, '0')}`,
    };
    if (index % 2 === 0) payload.departmentId = departmentId;
    await createDocument(payload);
  }
}

test('employee creates a document in the assigned department; invalid payloads are rejected with Arabic validation errors', async () => {
  const created = await createDocument({
    reference: 'REF-001',
    title: 'معاملة واردة أولى',
    type: 'incoming',
    date: '2026-05-20',
    sender: 'جهة مرسلة',
    recipient: 'هاتف ليبيا',
    departmentId: employeeDepartmentId,
    notes: 'ملاحظة',
  });
  const detail = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}`);
  assert.equal(detail.statusCode, 200);
  const document = (detail.json() as {
    document: { department: { name: string }; notes: string; status?: unknown };
  }).document;
  assert.equal(document.status, undefined);
  assert.ok(document.department.name);
  assert.equal(document.notes, 'ملاحظة');

  const missingTitle = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { reference: 'REF-002', type: 'incoming', date: '2026-05-20' },
  });
  assert.equal(missingTitle.statusCode, 400);
  const missingTitleError = missingTitle.json() as { error: { code: string } };
  assert.equal(missingTitleError.error.code, 'missing_fields');

  const badDate = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { reference: 'REF-003', title: 'تاريخ خاطئ', type: 'incoming', date: '2026-13-45' },
  });
  assert.equal(badDate.statusCode, 400);
  assert.equal((badDate.json() as { error: { code: string } }).error.code, 'invalid_date');

  const badType = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { reference: 'REF-004', title: 'نوع خاطئ', type: 'memo', date: '2026-05-20' },
  });
  assert.equal(badType.statusCode, 400);
  assert.equal((badType.json() as { error: { code: string } }).error.code, 'validation_error');

  const unknownDepartment = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      reference: 'REF-005',
      title: 'إدارة غير موجودة',
      type: 'incoming',
      date: '2026-05-20',
      departmentId: '00000000-0000-4000-8000-000000000000',
    },
  });
  assert.equal(unknownDepartment.statusCode, 400);
  assert.equal(
    (unknownDepartment.json() as { error: { code: string } }).error.code,
    'invalid_department',
  );

  const audit = await context.pool.query("SELECT 1 FROM audit_log WHERE action = 'document.created'");
  assert.equal(audit.rows.length, 1);
});

test('admin may create and clear a document department; an employee cannot choose null or another department', async () => {
  const adminCreated = await createDocument(
    {
      reference: 'REF-NULL-DEPT',
      title: 'بدون إدارة',
      type: 'incoming',
      date: '2026-05-20',
      departmentId: null,
    },
    adminClient,
  );
  const detail = await apiRequest(context.app, adminClient, 'GET', `/documents/${adminCreated.id}`);
  assert.equal(detail.statusCode, 200);
  assert.equal((detail.json() as { document: { department: unknown } }).document.department, null);

  const employeeNull = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'REF-EMP-NULL',
      sequenceNumber: 'EMP-NULL-1',
      title: 'محاولة بدون إدارة',
      type: 'incoming',
      date: '2026-05-20',
      departmentId: null,
    },
  });
  assert.equal(employeeNull.statusCode, 403);
  assert.equal(
    (employeeNull.json() as { error: { code: string } }).error.code,
    'department_forbidden',
  );

  const otherDepartmentId = await createDepartment('إدارة أخرى');
  const employeeOther = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'REF-EMP-OTHER',
      sequenceNumber: 'EMP-OTHER-1',
      title: 'محاولة إدارة أخرى',
      type: 'incoming',
      date: '2026-05-20',
      departmentId: otherDepartmentId,
    },
  });
  assert.equal(employeeOther.statusCode, 403);
  assert.equal(
    (employeeOther.json() as { error: { code: string } }).error.code,
    'department_forbidden',
  );

  const ownDocument = await createDocument({ reference: 'REF-OWN', title: 'مع إدارتي', type: 'incoming', date: '2026-05-20' });
  const attemptMove = await apiRequest(
    context.app,
    employeeClient,
    'PATCH',
    `/documents/${ownDocument.id}`,
    { payload: { departmentId: otherDepartmentId } },
  );
  assert.equal(attemptMove.statusCode, 403);
  assert.equal(
    (attemptMove.json() as { error: { code: string } }).error.code,
    'department_forbidden',
  );

  const attemptClear = await apiRequest(
    context.app,
    employeeClient,
    'PATCH',
    `/documents/${ownDocument.id}`,
    { payload: { departmentId: null } },
  );
  assert.equal(attemptClear.statusCode, 403);

  const adminCleared = await apiRequest(
    context.app,
    adminClient,
    'PATCH',
    `/documents/${ownDocument.id}`,
    { payload: { departmentId: null } },
  );
  assert.equal(adminCleared.statusCode, 200, adminCleared.body);
  assert.equal((adminCleared.json() as { document: { department: unknown } }).document.department, null);
});

test('duplicate reference is allowed when fields differ, but exact duplicate entry is rejected for employees', async () => {
  await createDocument({
    reference: 'INV-100',
    sequenceNumber: '10',
    title: 'مرجع فريد',
    type: 'incoming',
    date: '2026-01-10',
    sender: 'شركة هاتف ليبيا',
    recipient: 'الشؤون الإدارية',
    notes: 'ملاحظة أولى',
  });

  // Same reference (even different case) with different date/title/sequence IS allowed (e.g. email or next year)
  const sameRefDifferentFields = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'inv-100',
      sequenceNumber: '11',
      title: 'مراسلة أخرى بنفس الرقم الإشاري',
      type: 'incoming',
      date: '2027-01-11',
    },
  });
  assert.equal(sameRefDifferentFields.statusCode, 201, sameRefDifferentFields.body);

  // Exact match across all fields is rejected for employees
  const exactDuplicate = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'inv-100',
      sequenceNumber: '10',
      title: 'مرجع فريد',
      type: 'incoming',
      date: '2026-01-10',
      sender: 'شركة هاتف ليبيا',
      recipient: 'الشؤون الإدارية',
      notes: 'ملاحظة أولى',
    },
  });
  assert.equal(exactDuplicate.statusCode, 409);
  assert.equal((exactDuplicate.json() as { error: { code: string } }).error.code, 'duplicate_document');

  // Admin can bypass exact duplicate check
  const adminBypass = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      reference: 'INV-100',
      sequenceNumber: '10',
      title: 'مرجع فريد',
      type: 'incoming',
      date: '2026-01-10',
      sender: 'شركة هاتف ليبيا',
      recipient: 'الشؤون الإدارية',
      notes: 'ملاحظة أولى',
      departmentId: employeeDepartmentId,
    },
  });
  assert.equal(adminBypass.statusCode, 201, adminBypass.body);
});

test('sequence number is mandatory for employees on incoming/outgoing, optional for admins, and sorts numerically', async () => {
  const created = await createDocument({
    reference: 'SEQ-001',
    sequenceNumber: '  0012/A  ',
    title: 'مراسلة برقم تسلسل',
    type: 'incoming',
    date: '2026-02-01',
  });
  const detail = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}`);
  assert.equal(detail.statusCode, 200);
  assert.equal(
    (detail.json() as { document: { sequenceNumber: string | null } }).document.sequenceNumber,
    '0012/A',
  );

  // Employee cannot omit sequence number on incoming/outgoing
  const empBlank = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'SEQ-EMP-BLANK',
      sequenceNumber: '   ',
      title: 'محاولة بدون رقم تسلسل',
      type: 'incoming',
      date: '2026-02-02',
    },
  });
  assert.equal(empBlank.statusCode, 400);

  // Admin can create incoming without sequence number
  const blank = await createDocument(
    {
      reference: 'SEQ-002',
      sequenceNumber: '   ',
      title: 'مراسلة بلا رقم تسلسل',
      type: 'incoming',
      date: '2026-02-02',
      departmentId: employeeDepartmentId,
    },
    adminClient,
  );
  const blankDetail = await apiRequest(context.app, employeeClient, 'GET', `/documents/${blank.id}`);
  assert.equal(
    (blankDetail.json() as { document: { sequenceNumber: string | null } }).document.sequenceNumber,
    null,
  );

  const tooLong = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      reference: 'SEQ-003',
      sequenceNumber: '0'.repeat(101),
      title: 'رقم تسلسل طويل',
      type: 'incoming',
      date: '2026-02-03',
    },
  });
  assert.equal(tooLong.statusCode, 400);

  const padded = await createDocument({
    reference: 'SEQ-010',
    sequenceNumber: '0007',
    title: 'أصفار بادئة',
    type: 'outgoing',
    date: '2026-02-04',
  });

  await createDocument({
    reference: 'SEQ-011',
    sequenceNumber: '2',
    title: 'رقم غير مسبوق بأصفار 2',
    type: 'incoming',
    date: '2026-02-05',
  });

  await createDocument({
    reference: 'SEQ-012',
    sequenceNumber: '10',
    title: 'رقم غير مسبوق بأصفار 10',
    type: 'incoming',
    date: '2026-02-06',
  });

  await createDocument({
    reference: 'SEQ-013',
    sequenceNumber: '136',
    title: 'رقم غير مسبوق بأصفار 136',
    type: 'outgoing',
    date: '2026-02-07',
  });

  const bySequence = await apiRequest(context.app, employeeClient, 'GET', '/documents?q=0012');
  const bySequenceBody = bySequence.json() as { items: Array<{ reference: string }>; total: number };
  assert.equal(bySequenceBody.total, 1);
  assert.equal(bySequenceBody.items[0]!.reference, 'SEQ-001');

  const byLetters = await apiRequest(context.app, employeeClient, 'GET', '/documents?q=0012/A');
  assert.equal((byLetters.json() as { total: number }).total, 1);

  const sorted = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?sort=sequenceNumber&order=asc',
  );
  const sortedBody = sorted.json() as { items: Array<{ reference: string; sequenceNumber: string | null }> };
  assert.deepEqual(
    sortedBody.items.map((item) => item.sequenceNumber),
    ['2', '0007', '10', '0012/A', '136', null],
  );
  assert.deepEqual(
    sortedBody.items.map((item) => item.reference),
    ['SEQ-011', 'SEQ-010', 'SEQ-012', 'SEQ-001', 'SEQ-013', 'SEQ-002'],
  );

  const sortedDesc = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?sort=sequenceNumber&order=desc',
  );
  const sortedDescBody = sortedDesc.json() as {
    items: Array<{ reference: string; sequenceNumber: string | null }>;
  };
  assert.deepEqual(
    sortedDescBody.items.map((item) => item.sequenceNumber),
    ['136', '0012/A', '10', '0007', '2', null],
  );
  assert.deepEqual(
    sortedDescBody.items.map((item) => item.reference),
    ['SEQ-013', 'SEQ-001', 'SEQ-012', 'SEQ-010', 'SEQ-011', 'SEQ-002'],
  );

  // Employee cannot clear sequenceNumber on incoming/outgoing; Admin can
  const empCleared = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${padded.id}`, {
    payload: { sequenceNumber: '   ' },
  });
  assert.equal(empCleared.statusCode, 400);
  assert.equal((empCleared.json() as { error: { code: string } }).error.code, 'invalid_sequence_number');

  const cleared = await apiRequest(context.app, adminClient, 'PATCH', `/documents/${padded.id}`, {
    payload: { sequenceNumber: '   ' },
  });
  assert.equal(cleared.statusCode, 200);
  assert.equal(
    (cleared.json() as { document: { sequenceNumber: string | null } }).document.sequenceNumber,
    null,
  );
});

test('listing supports filters, Arabic search, sorting, and pagination within the employee department', async () => {
  await seedDocuments(employeeDepartmentId);

  const page = await apiRequest(context.app, employeeClient, 'GET', '/documents?page=1&pageSize=10');
  assert.equal(page.statusCode, 200);
  const pageBody = page.json() as { items: unknown[]; total: number; page: number; pageSize: number };
  assert.equal(pageBody.total, 25);
  assert.equal(pageBody.items.length, 10);
  assert.equal(pageBody.page, 1);

  // الحالة متقاعدة: تمريرها للتوافق لا يغيّر النتائج ولا يعيدها في العناصر.
  const retiredStatus = await apiRequest(context.app, employeeClient, 'GET', '/documents?status=new');
  assert.equal((retiredStatus.json() as { total: number }).total, 25);
  const retiredItems = (retiredStatus.json() as { items: Array<{ status?: unknown }> }).items;
  assert.ok(retiredItems.every((item) => item.status === undefined));

  const byType = await apiRequest(context.app, employeeClient, 'GET', '/documents?type=outgoing');
  assert.equal((byType.json() as { total: number }).total, 12);

  const byDepartment = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    `/documents?departmentId=${employeeDepartmentId}`,
  );
  assert.equal((byDepartment.json() as { total: number }).total, 25);

  const byDate = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?dateFrom=2026-01-01&dateTo=2026-01-31',
  );
  assert.equal((byDate.json() as { total: number }).total, 8);

  const badDateFrom = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?dateFrom=2026-13-01',
  );
  assert.equal(badDateFrom.statusCode, 400);
  assert.equal((badDateFrom.json() as { error: { code: string } }).error.code, 'invalid_date_from');

  const badDateTo = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?dateTo=2026-13-40',
  );
  assert.equal(badDateTo.statusCode, 400);
  assert.equal((badDateTo.json() as { error: { code: string } }).error.code, 'invalid_date_to');

  const byReference = await apiRequest(context.app, employeeClient, 'GET', '/documents?q=DOC-013');
  const referenceBody = byReference.json() as { items: Array<{ reference: string }>; total: number };
  assert.equal(referenceBody.total, 1);
  assert.equal(referenceBody.items[0]!.reference, 'DOC-013');

  const arabicSearch = await apiRequest(context.app, employeeClient, 'GET', '/documents?q=تجريبية 7');
  assert.equal((arabicSearch.json() as { total: number }).total, 1);

  const sorted = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?sort=reference&order=asc&page=2&pageSize=10',
  );
  const sortedBody = sorted.json() as { items: Array<{ reference: string }> };
  assert.equal(sortedBody.items.length, 10);
  assert.equal(sortedBody.items[0]!.reference, 'DOC-011');

  const descending = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?sort=reference&order=desc',
  );
  const descendingBody = descending.json() as { items: Array<{ reference: string }> };
  assert.equal(descendingBody.items[0]!.reference, 'DOC-025');
});

test('updates report changed fields and reject empty or unknown payloads', async () => {
  const created = await createDocument({
    reference: 'UPD-1',
    title: 'قابلة للتعديل',
    type: 'incoming',
    date: '2026-04-01',
  });

  const updated = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: { sequenceNumber: '  0012/A  ', recipient: 'إدارة الأرشيف' },
  });
  assert.equal(updated.statusCode, 200);
  const updatedBody = updated.json() as {
    document: { status?: unknown; sequenceNumber: string | null; recipient: string };
    changedFields: string[];
  };
  assert.equal(updatedBody.document.status, undefined);
  assert.equal(updatedBody.document.sequenceNumber, '0012/A');
  assert.equal(updatedBody.document.recipient, 'إدارة الأرشيف');
  assert.ok(updatedBody.changedFields.includes('sequenceNumber'));
  assert.ok(updatedBody.changedFields.includes('recipient'));

  const empty = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: {},
  });
  assert.equal(empty.statusCode, 400);

  const unknownField = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: { bogus: 'x' },
  });
  assert.equal(unknownField.statusCode, 400);

  const unknownId = await apiRequest(
    context.app,
    employeeClient,
    'PATCH',
    '/documents/00000000-0000-4000-8000-000000000000',
    { payload: { title: 'غير موجود' } },
  );
  assert.equal(unknownId.statusCode, 404);

  const audit = await context.pool.query("SELECT 1 FROM audit_log WHERE action = 'document.updated'");
  assert.equal(audit.rows.length, 1);
});

test('soft delete hides the document from employees; admin can list and restore it', async () => {
  const created = await createDocument({
    reference: 'DEL-1',
    title: 'معاملة للحذف',
    type: 'incoming',
    date: '2026-06-01',
  });

  const anonymous = await apiRequest(context.app, null, 'GET', '/documents');
  assert.equal(anonymous.statusCode, 401);

  const employeeDelete = await apiRequest(context.app, employeeClient, 'DELETE', `/documents/${created.id}`);
  assert.equal(employeeDelete.statusCode, 403);

  const adminDelete = await apiRequest(context.app, adminClient, 'DELETE', `/documents/${created.id}`);
  assert.equal(adminDelete.statusCode, 200);
  assert.equal((adminDelete.json() as { outcome: string }).outcome, 'deleted');

  const employeeList = await apiRequest(context.app, employeeClient, 'GET', '/documents');
  assert.equal((employeeList.json() as { total: number }).total, 0);

  const employeeHidden = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}`);
  assert.equal(employeeHidden.statusCode, 404);

  const editDeleted = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: { title: 'محاولة تعديل محذوفة' },
  });
  assert.equal(editDeleted.statusCode, 404);

  const adminList = await apiRequest(context.app, adminClient, 'GET', '/documents?includeDeleted=true');
  const adminBody = adminList.json() as { items: Array<{ deletedAt: string | null }>; total: number };
  assert.equal(adminBody.total, 1);
  assert.ok(adminBody.items[0]!.deletedAt);

  const adminDetail = await apiRequest(context.app, adminClient, 'GET', `/documents/${created.id}`);
  assert.equal(adminDetail.statusCode, 200);

  const restored = await apiRequest(
    context.app,
    adminClient,
    'POST',
    `/documents/${created.id}/restore`,
  );
  assert.equal(restored.statusCode, 200);
  assert.equal((restored.json() as { outcome: string }).outcome, 'restored');

  const employeeVisible = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}`);
  assert.equal(employeeVisible.statusCode, 200);

  const doubleRestore = await apiRequest(
    context.app,
    adminClient,
    'POST',
    `/documents/${created.id}/restore`,
  );
  assert.equal(doubleRestore.statusCode, 409);

  const audit = await context.pool.query(
    `SELECT action FROM audit_log WHERE action IN ('document.deleted', 'document.restored') ORDER BY id ASC`,
  );
  assert.deepEqual(
    audit.rows.map((row) => row.action),
    ['document.deleted', 'document.restored'],
  );
});

test('restoring a deleted document conflicts while an active document uses the same reference', async () => {
  const original = await createDocument({
    reference: 'CONFLICT-1',
    title: 'الأصلية',
    type: 'incoming',
    date: '2026-07-01',
  });
  const deleted = await apiRequest(context.app, adminClient, 'DELETE', `/documents/${original.id}`);
  assert.equal(deleted.statusCode, 200);

  await createDocument({ reference: 'conflict-1', title: 'البديلة', type: 'incoming', date: '2026-07-02' });

  const blocked = await apiRequest(context.app, adminClient, 'POST', `/documents/${original.id}/restore`);
  assert.equal(blocked.statusCode, 409);
  assert.equal((blocked.json() as { error: { code: string } }).error.code, 'restore_conflict');

  const replacement = await context.pool.query<{ id: string }>(
    "SELECT id FROM documents WHERE lower(reference) = 'conflict-1' AND deleted_at IS NULL",
  );
  await apiRequest(context.app, adminClient, 'DELETE', `/documents/${replacement.rows[0]!.id}`);

  const restored = await apiRequest(context.app, adminClient, 'POST', `/documents/${original.id}/restore`);
  assert.equal(restored.statusCode, 200);
});

test('additional document types (other, minutes, proposal, report) allow optional fields and partial saves', async () => {
  // عنوان الموضوع إلزامي لجميع المعاملات
  const missingTitle = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'other',
      notes: 'مراسلة أخرى بدون موضوع',
    },
  });
  assert.equal(missingTitle.statusCode, 400);
  assert.equal((missingTitle.json() as { error: { code: string } }).error.code, 'missing_title');

  // إنشاء مراسلة أخرى بحقول جزئية مع عنوان موضوع فقط
  const otherRes = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'other',
      title: 'مراسلة أخرى بدون رقم إشاري وبموضوع إلزامي',
      notes: 'مراسلة أخرى بدون رقم إشاري',
    },
  });
  assert.equal(otherRes.statusCode, 201);
  const otherDoc = (otherRes.json() as { document: { id: string; type: string; reference: string | null; title: string | null } }).document;
  assert.equal(otherDoc.type, 'other');
  assert.equal(otherDoc.reference, null);
  assert.equal(otherDoc.title, 'مراسلة أخرى بدون رقم إشاري وبموضوع إلزامي');

  // إنشاء مراسلة داخلية ومحضر اجتماع ومقترح وتقرير بحقول جزئية مع عنوان موضوع فقط
  for (const t of ['internal', 'minutes', 'proposal', 'report', 'plans', 'bill_of_quantities', 'final_handover', 'costs', 'field_visit_report'] as const) {
    const res = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
      payload: {
        type: t,
        title: `مستند ${t} بحقول جزئية`,
        notes: `مستند ${t} بحقول جزئية`,
      },
    });
    assert.equal(res.statusCode, 201);
    const data = (res.json() as { document: { type: string; reference: string | null } }).document;
    assert.equal(data.type, t);
    assert.equal(data.reference, null);
  }

  // الملاحظات إلزامية للمستخدم العادي عند إنشاء مراسلة داخلية أو أي من الأنواع الخمسة الجديدة
  const internalMissingNotes = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'internal',
      title: 'مراسلة داخلية بدون ملاحظات',
    },
  });
  assert.equal(internalMissingNotes.statusCode, 400);
  assert.equal(
    (internalMissingNotes.json() as { error: { code: string } }).error.code,
    'missing_notes',
  );

  const plansMissingNotes = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'plans',
      title: 'مخطط بدون ملاحظات',
    },
  });
  assert.equal(plansMissingNotes.statusCode, 400);
  assert.equal(
    (plansMissingNotes.json() as { error: { code: string } }).error.code,
    'missing_notes',
  );

  // التحقق من الاستعلام بـ types المتعددة لصفحة مستندات أخرى
  const multiRes = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?types=other,internal,minutes,proposal,report,plans,bill_of_quantities,final_handover,costs,field_visit_report',
  );
  assert.equal(multiRes.statusCode, 200);
  const multiItems = (multiRes.json() as { items: Array<{ type: string }> }).items;
  const returnedTypes = new Set(multiItems.map((i) => i.type));
  assert.ok(returnedTypes.has('other'));
  assert.ok(returnedTypes.has('internal'));
  assert.ok(returnedTypes.has('plans'));
  assert.ok(returnedTypes.has('bill_of_quantities'));
  assert.ok(returnedTypes.has('final_handover'));
  assert.ok(returnedTypes.has('costs'));
  assert.ok(returnedTypes.has('field_visit_report'));

  // التحقق من ظهور العدادات الخمسة الجديدة في إحصائيات لوحة التحكم
  const statsRes = await apiRequest(context.app, employeeClient, 'GET', '/stats/dashboard');
  assert.equal(statsRes.statusCode, 200);
  const statsBody = statsRes.json() as {
    plans: number;
    billOfQuantities: number;
    finalHandover: number;
    costs: number;
    fieldVisitReport: number;
  };
  assert.equal(statsBody.plans, 1);
  assert.equal(statsBody.billOfQuantities, 1);
  assert.equal(statsBody.finalHandover, 1);
  assert.equal(statsBody.costs, 1);
  assert.equal(statsBody.fieldVisitReport, 1);
  assert.ok(returnedTypes.has('minutes'));
  assert.ok(returnedTypes.has('proposal'));
  assert.ok(returnedTypes.has('report'));

  // التحقق من إحصاءات لوحة المعلومات للنوع الداخلي ضمن مستندات أخرى
  const statsRes = await apiRequest(context.app, employeeClient, 'GET', '/stats/dashboard');
  assert.equal(statsRes.statusCode, 200);
  const dashStats = statsRes.json() as { other: number; internal: number };
  assert.ok(dashStats.internal >= 1);
  assert.ok(dashStats.other >= dashStats.internal);

  // التحقق من البحث في حقل الملاحظات (notes)
  const searchRes = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    '/documents?q=مراسلة+أخرى+بدون+رقم+إشاري',
  );
  assert.equal(searchRes.statusCode, 200);
  const searchItems = (searchRes.json() as { items: Array<{ id: string }> }).items;
  assert.ok(searchItems.some((i) => i.id === otherDoc.id));
});

test('batch actions, permanent deletion, and purge-all work properly', async () => {
  const doc1 = await createDocument({
    reference: 'REF-BATCH-1',
    title: 'وثيقة مجمعة 1',
    type: 'incoming',
    date: '2026-11-20',
  });
  const doc2 = await createDocument({
    reference: 'REF-BATCH-2',
    title: 'وثيقة مجمعة 2',
    type: 'incoming',
    date: '2026-11-20',
  });
  const doc3 = await createDocument({
    reference: 'REF-BATCH-3',
    title: 'وثيقة مجمعة 3',
    type: 'incoming',
    date: '2026-11-20',
  });

  // 1. Batch soft-delete
  const batchDelRes = await apiRequest(context.app, adminClient, 'POST', '/documents/batch-delete', {
    payload: { ids: [doc1.id, doc2.id] },
  });
  assert.equal(batchDelRes.statusCode, 200);
  assert.equal((batchDelRes.json() as { deletedCount: number }).deletedCount, 2);

  // Verify employee cannot see doc1 or doc2
  const listAfterDel = await apiRequest(context.app, employeeClient, 'GET', '/documents');
  const items = (listAfterDel.json() as { items: Array<{ id: string }> }).items;
  assert.ok(!items.some((i) => i.id === doc1.id));
  assert.ok(!items.some((i) => i.id === doc2.id));
  assert.ok(items.some((i) => i.id === doc3.id));

  // 2. Batch restore doc1
  const batchRestRes = await apiRequest(context.app, adminClient, 'POST', '/documents/batch-restore', {
    payload: { ids: [doc1.id] },
  });
  assert.equal(batchRestRes.statusCode, 200);
  assert.equal((batchRestRes.json() as { restoredCount: number }).restoredCount, 1);

  // 3. Single permanent delete doc2
  const permDelRes = await apiRequest(context.app, adminClient, 'DELETE', `/documents/${doc2.id}/permanent`);
  assert.equal(permDelRes.statusCode, 200);

  // Verify doc2 is completely gone from DB
  const checkDoc2 = await context.pool.query('SELECT id FROM documents WHERE id = $1', [doc2.id]);
  assert.equal(checkDoc2.rows.length, 0);

  // 4. Soft-delete doc3 then purge-all
  await apiRequest(context.app, adminClient, 'DELETE', `/documents/${doc3.id}`);
  const purgeAllRes = await apiRequest(context.app, adminClient, 'POST', '/documents/purge-all');
  assert.equal(purgeAllRes.statusCode, 200);
  assert.equal((purgeAllRes.json() as { purgedCount: number }).purgedCount, 1);

  const checkDoc3 = await context.pool.query('SELECT id FROM documents WHERE id = $1', [doc3.id]);
  assert.equal(checkDoc3.rows.length, 0);
});

test('PATCH /documents/:id records field diffs in audit_log and GET /documents/:id/history enforces isolation', async () => {
  const created = await createDocument({
    reference: 'HIST-001',
    sequenceNumber: '001',
    title: 'عنوان أولي',
    type: 'incoming',
    date: '2026-05-01',
    notes: 'ملاحظة ثابتة',
  });

  const patchRes = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: {
      sequenceNumber: '002',
      title: 'عنوان محدث',
      notes: 'ملاحظة ثابتة',
      type: 'incoming',
    },
  });
  assert.equal(patchRes.statusCode, 200, patchRes.body);

  const noOpPatch = await apiRequest(context.app, employeeClient, 'PATCH', `/documents/${created.id}`, {
    payload: {
      title: 'عنوان محدث',
    },
  });
  assert.equal(noOpPatch.statusCode, 200, noOpPatch.body);

  const auditRows = await context.pool.query<{
    details: { changedFields: string[]; changes: Array<{ field: string; before: string | null; after: string | null }> };
  }>("SELECT details FROM audit_log WHERE action = 'document.updated' AND entity_id = $1", [created.id]);
  assert.equal(auditRows.rows.length, 1);
  const changes = auditRows.rows[0]!.details.changes;
  assert.deepEqual(changes, [
    { field: 'title', before: 'عنوان أولي', after: 'عنوان محدث' },
    { field: 'sequenceNumber', before: '001', after: '002' },
  ]);

  const empHistory = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}/history`);
  assert.equal(empHistory.statusCode, 200, empHistory.body);
  const empBody = empHistory.json() as {
    events: Array<{
      id: string | number;
      action: string;
      actorUsername: string | null;
      actorDisplayName: string | null;
      details: Record<string, unknown>;
      createdAt: string;
      ip?: unknown;
      userAgent?: unknown;
    }>;
    archivedFiles: unknown[];
  };
  assert.equal(empBody.archivedFiles.length, 0);
  assert.equal(empBody.events.length, 2);
  assert.deepEqual(
    empBody.events.map((e) => e.action),
    ['document.updated', 'document.created'],
  );
  for (const event of empBody.events) {
    assert.equal(event.actorDisplayName, 'employee');
    assert.equal(Object.prototype.hasOwnProperty.call(event, 'ip'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(event, 'userAgent'), false);
  }
  assert.deepEqual(empBody.events[0]!.details.changes, [
    { field: 'title', before: 'عنوان أولي', after: 'عنوان محدث' },
    { field: 'sequenceNumber', before: '001', after: '002' },
  ]);

  const adminHistory = await apiRequest(context.app, adminClient, 'GET', `/documents/${created.id}/history`);
  assert.equal(adminHistory.statusCode, 200, adminHistory.body);
  assert.equal((adminHistory.json() as { events: unknown[] }).events.length, 2);

  // أحداث عرض وتنزيل المرفقات لا تظهر في سجل المعاملة (تبقى في سجل التدقيق فقط)، بينما يظهر رفع المرفق
  await context.pool.query(
    `INSERT INTO audit_log (actor_username, action, entity_type, entity_id, details)
     VALUES
       ('employee', 'file.uploaded', 'document_file', '00000000-0000-4000-8000-000000000101', $1::jsonb),
       ('employee', 'file.viewed', 'document_file', '00000000-0000-4000-8000-000000000101', $1::jsonb),
       ('employee', 'file.downloaded', 'document_file', '00000000-0000-4000-8000-000000000101', $1::jsonb)`,
    [JSON.stringify({ documentId: created.id, name: 'sample.pdf' })],
  );
  const afterViewHistory = await apiRequest(context.app, employeeClient, 'GET', `/documents/${created.id}/history`);
  assert.equal(afterViewHistory.statusCode, 200, afterViewHistory.body);
  const actionsAfterView = (afterViewHistory.json() as { events: Array<{ action: string }> }).events.map(
    (e) => e.action,
  );
  assert.equal(actionsAfterView.includes('file.uploaded'), true);
  assert.equal(actionsAfterView.includes('file.viewed'), false);
  assert.equal(actionsAfterView.includes('file.downloaded'), false);

  // عزل الإدارات: موظف من إدارة أخرى يحصل على 404
  const otherDepartmentId = await createDepartment('إدارة معزولة للسجل');
  await createTestUser(context.pool, {
    username: 'other-emp',
    role: 'employee',
    departmentId: otherDepartmentId,
  });
  const otherClient = await loginClient(context.app, 'other-emp');
  const forbiddenHistory = await apiRequest(context.app, otherClient, 'GET', `/documents/${created.id}/history`);
  assert.equal(forbiddenHistory.statusCode, 404);
});

test('GET /documents supports normalized separator search, uploader/file/type/date search', async () => {
  const deptId = await createDepartment('إدارة البحث الشامل');
  await createTestUser(context.pool, {
    username: 'search-creator',
    displayName: 'خالد المرسل',
    role: 'employee',
    departmentId: deptId,
    permissions: ['view', 'create', 'edit', 'attach_upload'],
  });
  await createTestUser(context.pool, {
    username: 'search-uploader',
    displayName: 'فاطمة الرافعة',
    role: 'employee',
    departmentId: deptId,
    permissions: ['view', 'attach_upload'],
  });
  const creatorClient = await loginClient(context.app, 'search-creator');
  const uploaderRes = await context.pool.query<{ id: string }>(
    "SELECT id FROM users WHERE username = 'search-uploader'",
  );
  const uploaderId = uploaderRes.rows[0]!.id;

  const createRes = await apiRequest(context.app, creatorClient, 'POST', '/documents', {
    payload: {
      reference: 'ش ه ل 113/5/21',
      sequenceNumber: 'SQ-2026/099',
      title: 'مذكرة تطوير الخدمات الداخلية',
      type: 'outgoing',
      date: '2026-12-15',
      sender: 'مكتب المدير',
      recipient: 'الشؤون الإدارية',
      notes: 'ملاحظة خاصة للبحث',
    },
  });
  assert.equal(createRes.statusCode, 201, createRes.body);
  const createdDetail = (createRes.json() as { document: { id: string; hasEdits: boolean; lastEditedAt: string | null } }).document;
  const docId = createdDetail.id;
  assert.equal(createdDetail.hasEdits, false);
  assert.equal(createdDetail.lastEditedAt, null);

  await context.pool.query(
    `INSERT INTO document_files
       (document_id, original_name, mime_type, size_bytes, storage_provider, storage_key, uploaded_by)
     VALUES ($1, 'decision-scan-42.pdf', 'application/pdf', 123, 'memory', $2, $3)`,
    [docId, `documents/${docId}/search-test.pdf`, uploaderId],
  );

  for (const q of [
    '113-5-21',
    '113.5.21',
    '113/5/21',
    'sq.2026-099',
    'خالد المرسل',
    'search-creator',
    'فاطمة الرافعة',
    'search-uploader',
    'decision-scan-42',
    'صادر',
    'outgoing',
    '2026-12-15',
    '15/12/2026',
  ]) {
    const res = await apiRequest(
      context.app,
      creatorClient,
      'GET',
      `/documents?q=${encodeURIComponent(q)}`,
    );
    assert.equal(res.statusCode, 200, `q=${q}: ${res.body}`);
    const body = res.json() as { items: Array<{ id: string }>; total: number };
    assert.equal(body.total, 1, `expected total=1 for q=${q}, got ${body.total}`);
    assert.equal(body.items[0]?.id, docId, `expected doc match for q=${q}`);
  }
});

test('POST /documents/:id/history/:auditId/restore rewinds document state and deletes newer edits', async () => {
  const deptA = await createDepartment('إدارة الاستعادة أ');
  const deptB = await createDepartment('إدارة الاستعادة ب');
  await createTestUser(context.pool, {
    username: 'restore-editor',
    role: 'employee',
    departmentId: deptA,
    permissions: ['view', 'create', 'edit'],
  });
  await createTestUser(context.pool, {
    username: 'restore-viewer',
    role: 'employee',
    departmentId: deptA,
    permissions: ['view'],
  });
  await createTestUser(context.pool, {
    username: 'restore-other-dept',
    role: 'employee',
    departmentId: deptB,
    permissions: ['view', 'edit'],
  });
  const editorClient = await loginClient(context.app, 'restore-editor');
  const viewerClient = await loginClient(context.app, 'restore-viewer');
  const otherClient = await loginClient(context.app, 'restore-other-dept');

  const createRes = await apiRequest(context.app, editorClient, 'POST', '/documents', {
    payload: {
      reference: 'REST-EDIT-1',
      sequenceNumber: 'RE-1',
      title: 'العنوان الأول',
      type: 'outgoing',
      date: '2026-12-10',
      sender: 'إدارة الموارد',
      recipient: 'شركة هاتف ليبيا',
      notes: 'ملاحظة أولى',
    },
  });
  assert.equal(createRes.statusCode, 201, createRes.body);
  const createdDetail = (createRes.json() as { document: { id: string; hasEdits: boolean; lastEditedAt: string | null } }).document;
  const docId = createdDetail.id;
  assert.equal(createdDetail.hasEdits, false);
  assert.equal(createdDetail.lastEditedAt, null);

  // Verify party-options & sender/recipient exact filtering
  const partiesRes = await apiRequest(context.app, editorClient, 'GET', '/documents/party-options');
  assert.equal(partiesRes.statusCode, 200);
  const parties = partiesRes.json() as { senders: string[]; recipients: string[] };
  assert.ok(parties.senders.includes('إدارة الموارد'));
  assert.ok(parties.recipients.includes('شركة هاتف ليبيا'));

  const filteredSender = await apiRequest(
    context.app,
    editorClient,
    'GET',
    `/documents?sender=${encodeURIComponent('إدارة الموارد')}&recipient=${encodeURIComponent('شركة هاتف ليبيا')}`,
  );
  assert.equal(filteredSender.statusCode, 200);
  assert.equal((filteredSender.json() as { total: number }).total, 1);

  const patch1 = await apiRequest(context.app, editorClient, 'PATCH', `/documents/${docId}`, {
    payload: { title: 'العنوان الثاني' },
  });
  assert.equal(patch1.statusCode, 200, patch1.body);

  const patch2 = await apiRequest(context.app, editorClient, 'PATCH', `/documents/${docId}`, {
    payload: { notes: 'ملاحظة معدلة أحدث' },
  });
  assert.equal(patch2.statusCode, 200, patch2.body);

  const histBefore = await apiRequest(context.app, editorClient, 'GET', `/documents/${docId}/history`);
  assert.equal(histBefore.statusCode, 200, histBefore.body);
  const updatedEvents = (histBefore.json() as { events: Array<{ id: string; action: string }> }).events.filter(
    (e) => e.action === 'document.updated',
  );
  assert.equal(updatedEvents.length, 2);
  // Oldest edit (patch1) is the last in DESC order
  const firstEdit = updatedEvents[updatedEvents.length - 1]!;

  // Viewer without edit permission gets 403; other department gets 404
  const forbiddenRes = await apiRequest(
    context.app,
    viewerClient,
    'POST',
    `/documents/${docId}/history/${firstEdit.id}/restore`,
    { payload: { target: 'before' } },
  );
  assert.equal(forbiddenRes.statusCode, 403);

  const isolatedRes = await apiRequest(
    context.app,
    otherClient,
    'POST',
    `/documents/${docId}/history/${firstEdit.id}/restore`,
    { payload: { target: 'before' } },
  );
  assert.equal(isolatedRes.statusCode, 404);

  // Rewind to before patch1 -> reverts BOTH patch2's notes and patch1's title, deletes both edit rows
  const restoreBefore = await apiRequest(
    context.app,
    editorClient,
    'POST',
    `/documents/${docId}/history/${firstEdit.id}/restore`,
    { payload: { target: 'before' } },
  );
  assert.equal(restoreBefore.statusCode, 200, restoreBefore.body);
  const beforeBody = restoreBefore.json() as {
    status: string;
    deletedEventsCount: number;
    document: { title: string; notes: string };
  };
  assert.equal(beforeBody.status, 'restored');
  assert.equal(beforeBody.deletedEventsCount, 2);
  assert.equal(beforeBody.document.title, 'العنوان الأول');
  assert.equal(beforeBody.document.notes, 'ملاحظة أولى');
  assert.equal((beforeBody.document as { hasEdits?: boolean }).hasEdits, false);

  const histAfter = await apiRequest(context.app, editorClient, 'GET', `/documents/${docId}/history`);
  const eventsAfter = (histAfter.json() as { events: Array<{ id: string; action: string }> }).events;
  assert.equal(eventsAfter.filter((e) => e.action === 'document.updated').length, 0);
  assert.equal(eventsAfter.filter((e) => e.action === 'document.edit_restored').length, 0);
  assert.equal(eventsAfter.filter((e) => e.action === 'document.created').length, 1);

  // Users department filter check
  const deptUsersRes = await apiRequest(context.app, adminClient, 'GET', `/users?departmentId=${deptA}`);
  assert.equal(deptUsersRes.statusCode, 200);
  assert.equal((deptUsersRes.json() as { total: number }).total, 2);
  const unassignedRes = await apiRequest(context.app, adminClient, 'GET', '/users?departmentId=none');
  assert.equal(unassignedRes.statusCode, 200);
  assert.ok((unassignedRes.json() as { total: number }).total >= 1);

  // Verify target: 'point' restores to creation point cleanly and deletes newer edits
  const p1 = await apiRequest(context.app, editorClient, 'PATCH', `/documents/${docId}`, {
    payload: { title: 'نقطة 1' },
  });
  assert.equal(p1.statusCode, 200);
  const p2 = await apiRequest(context.app, editorClient, 'PATCH', `/documents/${docId}`, {
    payload: { title: 'نقطة 2' },
  });
  assert.equal(p2.statusCode, 200);
  const histPoint = await apiRequest(context.app, editorClient, 'GET', `/documents/${docId}/history`);
  const histEvents = (histPoint.json() as { events: Array<{ id: string; action: string }> }).events;
  const createdEvent = histEvents.find((e) => e.action === 'document.created')!;
  const editsDesc = histEvents.filter((e) => e.action === 'document.updated');
  assert.equal(editsDesc.length, 2);

  // Restore to point 1 (older edit) -> removes only point 2
  const restoreToEdit1 = await apiRequest(
    context.app,
    editorClient,
    'POST',
    `/documents/${docId}/history/${editsDesc[1]!.id}/restore`,
    { payload: { target: 'point' } },
  );
  assert.equal(restoreToEdit1.statusCode, 200, restoreToEdit1.body);
  assert.equal((restoreToEdit1.json() as { deletedEventsCount: number }).deletedEventsCount, 1);
  assert.equal((restoreToEdit1.json() as { document: { title: string; hasEdits: boolean } }).document.title, 'نقطة 1');
  assert.equal((restoreToEdit1.json() as { document: { hasEdits: boolean } }).document.hasEdits, true);

  // Restore to creation point -> removes remaining edit and clears hasEdits
  const restoreToCreated = await apiRequest(
    context.app,
    editorClient,
    'POST',
    `/documents/${docId}/history/${createdEvent.id}/restore`,
    { payload: { target: 'point' } },
  );
  assert.equal(restoreToCreated.statusCode, 200, restoreToCreated.body);
  assert.equal((restoreToCreated.json() as { deletedEventsCount: number }).deletedEventsCount, 1);
  assert.equal((restoreToCreated.json() as { document: { title: string; hasEdits: boolean } }).document.title, 'العنوان الأول');
  assert.equal((restoreToCreated.json() as { document: { hasEdits: boolean } }).document.hasEdits, false);
});
