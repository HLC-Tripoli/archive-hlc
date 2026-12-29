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

before(async () => {
  context = await createTestContext();
  await ensureMigrated(context.pool);
});

beforeEach(async () => {
  await resetDatabase(context.pool);
  await createTestUser(context.pool, { username: 'admin', role: 'admin' });
  await createTestUser(context.pool, {
    username: 'employee',
    role: 'employee',
    permissions: ['view', 'create', 'edit', 'delete'],
  });
  adminClient = await loginClient(context.app, 'admin');
  employeeClient = await loginClient(context.app, 'employee');
  context.storage.objects.clear();
});

after(async () => {
  await disposeTestContext(context);
});

test('GET /version returns current application version and header', async () => {
  const res = await apiRequest(context.app, employeeClient, 'GET', '/version');
  assert.equal(res.statusCode, 200);
  const body = res.json() as { version: string };
  assert.equal(body.version, '1.0.74');
  assert.equal(res.headers['x-app-version'], '1.0.74');
});

test('GET /settings returns default uploadMaxMb', async () => {
  const res = await apiRequest(context.app, employeeClient, 'GET', '/settings');
  assert.equal(res.statusCode, 200);
  const body = res.json() as { uploadMaxMb: number };
  assert.equal(body.uploadMaxMb, context.config.uploadMaxMb);
});

test('PATCH /settings is restricted to admin and updates value', async () => {
  // Employee cannot change settings
  const forbidden = await apiRequest(context.app, employeeClient, 'PATCH', '/settings', {
    payload: { uploadMaxMb: 50 },
  });
  assert.equal(forbidden.statusCode, 403);

  // Admin updates setting
  const res = await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: { uploadMaxMb: 50 },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json() as { uploadMaxMb: number };
  assert.equal(body.uploadMaxMb, 50);

  // Verify updated value via GET
  const verify = await apiRequest(context.app, employeeClient, 'GET', '/settings');
  assert.equal(verify.statusCode, 200);
  assert.equal((verify.json() as { uploadMaxMb: number }).uploadMaxMb, 50);

  // Out of range rejected
  const invalid = await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: { uploadMaxMb: 200 },
  });
  assert.equal(invalid.statusCode, 400);
});

test('Support tickets workflow: create, list, chat message, status update', async () => {
  // 1. Employee creates a ticket
  const createRes = await apiRequest(context.app, employeeClient, 'POST', '/tickets', {
    payload: {
      title: 'مشكلة في تحميل المرفقات',
      message: 'لا أستطيع تحميل ملف بحجم 30 ميجابايت',
    },
  });
  assert.equal(createRes.statusCode, 201);
  const created = createRes.json() as { id: string; title: string; status: string };
  assert.ok(created.id);
  assert.equal(created.title, 'مشكلة في تحميل المرفقات');
  assert.equal(created.status, 'open');

  // Verify details
  const getCreated = await apiRequest(context.app, employeeClient, 'GET', `/tickets/${created.id}`);
  assert.equal(getCreated.statusCode, 200);
  const detail = getCreated.json() as { ticket: { id: string; title: string; status: string }; messages: any[] };
  assert.equal(detail.ticket.title, 'مشكلة في تحميل المرفقات');
  assert.equal(detail.ticket.status, 'open');
  assert.equal(detail.messages.length, 1);
  assert.equal(detail.messages[0].message, 'لا أستطيع تحميل ملف بحجم 30 ميجابايت');

  // 2. Listing tickets
  // Employee sees own ticket
  const empList = await apiRequest(context.app, employeeClient, 'GET', '/tickets');
  assert.equal(empList.statusCode, 200);
  const empTickets = empList.json() as { items: any[] };
  assert.equal(empTickets.items.length, 1);

  // Admin sees all tickets
  const adminList = await apiRequest(context.app, adminClient, 'GET', '/tickets');
  assert.equal(adminList.statusCode, 200);
  const adminTickets = adminList.json() as { items: any[] };
  assert.equal(adminTickets.items.length, 1);

  // 3. Admin replies to ticket
  const replyRes = await apiRequest(context.app, adminClient, 'POST', `/tickets/${created.id}/messages`, {
    payload: {
      message: 'تم زيادة الحد الأقصى للمرفقات إلى 50 ميجابايت، يرجى المحاولة الآن.',
    },
  });
  assert.equal(replyRes.statusCode, 201);

  // 4. Fetch ticket details and verify 2 messages
  const detailRes = await apiRequest(context.app, employeeClient, 'GET', `/tickets/${created.id}`);
  assert.equal(detailRes.statusCode, 200);
  const detail2 = detailRes.json() as { messages: any[] };
  assert.equal(detail2.messages.length, 2);
  assert.equal(detail2.messages[1].senderRole, 'admin');

  // 5. Admin updates status to resolved
  const statusRes = await apiRequest(context.app, adminClient, 'PATCH', `/tickets/${created.id}/status`, {
    payload: {
      status: 'resolved',
    },
  });
  assert.equal(statusRes.statusCode, 200);
  const updatedTicket = statusRes.json() as { status: string };
  assert.equal(updatedTicket.status, 'resolved');

  // Employee cannot change status to in_progress (only admin can)
  const empStatus = await apiRequest(context.app, employeeClient, 'PATCH', `/tickets/${created.id}/status`, {
    payload: {
      status: 'in_progress',
    },
  });
  assert.equal(empStatus.statusCode, 403);

  // 6. Employee cannot edit ticket via PATCH /tickets/:id
  const empEdit = await apiRequest(context.app, employeeClient, 'PATCH', `/tickets/${created.id}`, {
    payload: { title: 'عنوان معدل من موظف' },
  });
  assert.equal(empEdit.statusCode, 403);

  // 7. Admin edits ticket via PATCH /tickets/:id
  const adminEdit = await apiRequest(context.app, adminClient, 'PATCH', `/tickets/${created.id}`, {
    payload: { title: 'عنوان معدل من المدير', status: 'closed' },
  });
  assert.equal(adminEdit.statusCode, 200);
  const editBody = adminEdit.json() as { ticket: { title: string; status: string } };
  assert.equal(editBody.ticket.title, 'عنوان معدل من المدير');
  assert.equal(editBody.ticket.status, 'closed');

  // 8. Employee cannot delete ticket
  const empDel = await apiRequest(context.app, employeeClient, 'DELETE', `/tickets/${created.id}`);
  assert.equal(empDel.statusCode, 403);

  // 9. Admin deletes ticket
  const adminDel = await apiRequest(context.app, adminClient, 'DELETE', `/tickets/${created.id}`);
  assert.equal(adminDel.statusCode, 200);

  // 10. Verify ticket is gone
  const verifyGone = await apiRequest(context.app, adminClient, 'GET', `/tickets/${created.id}`);
  assert.equal(verifyGone.statusCode, 404);
});

test('Support ticket image attachments: upload on create, download, reply with image', async () => {
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);

  function makeMultipart(fields: Record<string, string>, file?: { filename: string; contentType: string; content: Buffer }) {
    const boundary = '----hlcTestBoundary' + Date.now();
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`, 'utf8'));
    }
    if (file) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`, 'utf8'));
      parts.push(file.content);
      parts.push(Buffer.from('\r\n', 'utf8'));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    return {
      payload: Buffer.concat(parts),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
  }

  // 1. Employee creates a ticket with an attached screenshot
  const mpCreate = makeMultipart(
    {
      title: 'خطأ عند فتح شاشة الأرشيف',
      message: 'تظهر لي هذه الرسالة كما في لقطة الشاشة المرفقة',
    },
    {
      filename: 'error-screen.png',
      contentType: 'image/png',
      content: pngBytes,
    },
  );

  const createRes = await apiRequest(context.app, employeeClient, 'POST', '/tickets', {
    payload: mpCreate.payload,
    headers: mpCreate.headers,
  });
  assert.equal(createRes.statusCode, 201);
  const created = createRes.json() as { id: string; title: string; hasAttachment: boolean };
  assert.ok(created.id);
  assert.equal(created.hasAttachment, true);

  // 2. Fetch ticket details and inspect initial message attachment
  const detailRes = await apiRequest(context.app, employeeClient, 'GET', `/tickets/${created.id}`);
  assert.equal(detailRes.statusCode, 200);
  const detail = detailRes.json() as {
    ticket: { id: string; title: string };
    messages: Array<{
      id: string;
      message: string;
      attachmentName?: string;
      attachmentMimeType?: string;
      hasAttachment?: boolean;
    }>;
  };
  assert.equal(detail.messages.length, 1);
  const firstMsg = detail.messages[0]!;
  assert.equal(firstMsg.hasAttachment, true);
  assert.equal(firstMsg.attachmentName, 'error-screen.png');
  assert.equal(firstMsg.attachmentMimeType, 'image/png');

  // 3. Download/stream the attached image
  const attachRes = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    `/tickets/${created.id}/messages/${firstMsg.id}/attachment`,
  );
  assert.equal(attachRes.statusCode, 200);
  assert.equal(attachRes.headers['content-type'], 'image/png');
  assert.deepEqual(attachRes.rawPayload, pngBytes);

  // Admin can also view the attachment
  const adminAttachRes = await apiRequest(
    context.app,
    adminClient,
    'GET',
    `/tickets/${created.id}/messages/${firstMsg.id}/attachment`,
  );
  assert.equal(adminAttachRes.statusCode, 200);
  assert.deepEqual(adminAttachRes.rawPayload, pngBytes);

  // 4. Admin replies with an image
  const mpReply = makeMultipart(
    {
      message: 'يرجى مراجعة هذا الإعداد للتأكد من حله',
    },
    {
      filename: 'solution-guide.png',
      contentType: 'image/png',
      content: pngBytes,
    },
  );

  const replyRes = await apiRequest(context.app, adminClient, 'POST', `/tickets/${created.id}/messages`, {
    payload: mpReply.payload,
    headers: mpReply.headers,
  });
  assert.equal(replyRes.statusCode, 201);
  const replyBody = replyRes.json() as {
    message: { id: string; message: string; hasAttachment: boolean; attachmentName: string };
  };
  assert.equal(replyBody.message.hasAttachment, true);
  assert.equal(replyBody.message.attachmentName, 'solution-guide.png');

  // 5. Cleanup: Admin deletes ticket
  const delRes = await apiRequest(context.app, adminClient, 'DELETE', `/tickets/${created.id}`);
  assert.equal(delRes.statusCode, 200);
});

test('General settings and support tickets toggle work properly and restrict non-admins when disabled', async () => {
  const pubRes = await context.app.inject({ method: 'GET', url: '/api/v1/settings/public' });
  assert.equal(pubRes.statusCode, 200);
  const pubBody = pubRes.json() as { systemName: string; defaultLanguage: string };
  assert.ok(pubBody.systemName.length > 0);
  assert.ok(['ar', 'en'].includes(pubBody.defaultLanguage));

  const patchRes = await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: {
      systemName: 'منظومة الاختبار',
      defaultLanguage: 'en',
      sessionTtlHours: 48,
      supportTicketsEnabled: false,
    },
  });
  assert.equal(patchRes.statusCode, 200);
  const patchBody = patchRes.json() as {
    systemName: string;
    defaultLanguage: string;
    sessionTtlHours: number;
    supportTicketsEnabled: boolean;
  };
  assert.equal(patchBody.systemName, 'منظومة الاختبار');
  assert.equal(patchBody.defaultLanguage, 'en');
  assert.equal(patchBody.sessionTtlHours, 48);
  assert.equal(patchBody.supportTicketsEnabled, false);

  // Employee is blocked from /tickets while disabled
  const empBlocked = await apiRequest(context.app, employeeClient, 'GET', '/tickets');
  assert.equal(empBlocked.statusCode, 403);

  // Admin can still access /tickets
  const adminOk = await apiRequest(context.app, adminClient, 'GET', '/tickets');
  assert.equal(adminOk.statusCode, 200);

  // Restore defaults
  const restoreRes = await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: {
      systemName: 'هاتف ليبيا',
      defaultLanguage: 'ar',
      sessionTtlHours: 24,
      supportTicketsEnabled: true,
    },
  });
  assert.equal(restoreRes.statusCode, 200);

  const empRestored = await apiRequest(context.app, employeeClient, 'GET', '/tickets');
  assert.equal(empRestored.statusCode, 200);
});

test('Department permissions, incoming deliveredTo field, and /stats/breakdown enforce and track accurately', async () => {
  // Get employee's department id
  const deptsRes = await apiRequest(context.app, employeeClient, 'GET', '/departments');
  assert.equal(deptsRes.statusCode, 200);
  const deptId = (deptsRes.json() as { items: Array<{ id: string }> }).items[0]!.id;

  // Custody is disabled system-wide and cannot be created
  const custodyDisabled = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'custody', title: 'عهدة معطلة' },
  });
  assert.equal(custodyDisabled.statusCode, 400);
  assert.equal((custodyDisabled.json() as { error: { code: string } }).error.code, 'custody_disabled');

  // Newly created department has all permissions (including delivered_to) enabled by default
  const initialDeptsRes = await apiRequest(context.app, adminClient, 'GET', `/departments`);
  const initialDept = (initialDeptsRes.json() as { items: Array<{ id: string; permissions: string[] }> }).items.find(
    (d) => d.id === deptId,
  );
  assert.ok(initialDept && initialDept.permissions.includes('delivered_to'));

  // Admin disables delivered_to, then employee cannot set deliveredTo
  await apiRequest(context.app, adminClient, 'PATCH', `/departments/${deptId}`, {
    payload: { permissions: ['incoming', 'outgoing', 'other', 'internal', 'proposal', 'minutes', 'report'] },
  });

  const deliveredDenied = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'incoming',
      reference: 'IN-DELIV-DENIED',
      sequenceNumber: '1',
      title: 'وارد غير مسموح بتسليمه',
      date: '2026-12-09',
      deliveredTo: 'مكتب المدير',
    },
  });
  assert.equal(deliveredDenied.statusCode, 403);

  // Admin disables outgoing & report on employee's department, enables delivered_to
  const permPatch = await apiRequest(context.app, adminClient, 'PATCH', `/departments/${deptId}`, {
    payload: { permissions: ['incoming', 'other', 'delivered_to'] },
  });
  assert.equal(permPatch.statusCode, 200);

  const reportDenied = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { type: 'report', title: 'تقرير غير مسموح', notes: 'ملاحظات' },
  });
  assert.equal(reportDenied.statusCode, 403);

  const outgoingDenied = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'outgoing',
      reference: 'OUT-DENIED',
      sequenceNumber: '2',
      title: 'صادر غير مسموح',
      date: '2026-12-09',
    },
  });
  assert.equal(outgoingDenied.statusCode, 403);

  // Admin re-enables report and employee creates report with required notes
  await apiRequest(context.app, adminClient, 'PATCH', `/departments/${deptId}`, {
    payload: { permissions: ['incoming', 'other', 'report', 'delivered_to'] },
  });
  const missingNotes = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { type: 'report', title: 'تقرير بدون ملاحظات' },
  });
  assert.equal(missingNotes.statusCode, 400);
  assert.equal((missingNotes.json() as { error: { code: string } }).error.code, 'missing_notes');

  const reportOk = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: { type: 'report', title: 'تقرير شهري معتمد', notes: 'تفاصيل التقرير الشهري' },
  });
  assert.equal(reportOk.statusCode, 201);

  // Admin can create incoming without reference and report without notes (unrestricted)
  const adminUnrestrictedIn = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'incoming', title: 'وارد من المدير بدون رقم إشاري', departmentId: deptId },
  });
  assert.equal(adminUnrestrictedIn.statusCode, 201);

  const adminUnrestrictedReport = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'report', title: 'تقرير من المدير بدون ملاحظات', departmentId: deptId },
  });
  assert.equal(adminUnrestrictedReport.statusCode, 201);

  // Now deliveredTo succeeds
  const deliveredOk = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'incoming',
      reference: 'IN-DELIV-OK',
      sequenceNumber: '3',
      title: 'معاملة مسلّمة',
      date: '2026-12-09',
      deliveredTo: 'قسم الشبكات',
    },
  });
  assert.equal(deliveredOk.statusCode, 201);
  const createdDoc = (deliveredOk.json() as { document: { id: string; deliveredTo: string } }).document;
  assert.equal(createdDoc.deliveredTo, 'قسم الشبكات');

  // Search by deliveredTo works
  const searchRes = await apiRequest(context.app, employeeClient, 'GET', '/documents?q=الشبكات');
  assert.equal(searchRes.statusCode, 200);
  const searchItems = (searchRes.json() as { items: Array<{ id: string }> }).items;
  assert.ok(searchItems.some((item) => item.id === createdDoc.id));

  // Breakdown endpoint returns yearly/monthly stats
  const breakdownRes = await apiRequest(context.app, employeeClient, 'GET', '/stats/breakdown');
  assert.equal(breakdownRes.statusCode, 200);
  const breakdown = breakdownRes.json() as {
    total: number;
    years: Array<{ year: number; total: number; months: Array<{ month: string; count: number }> }>;
  };
  assert.ok(breakdown.total >= 2);
  assert.ok(breakdown.years.length >= 1);

  // Restore standard permissions on department
  await apiRequest(context.app, adminClient, 'PATCH', `/departments/${deptId}`, {
    payload: { permissions: ['incoming', 'outgoing', 'other', 'proposal', 'minutes', 'report'] },
  });
});

test('GET /audit enriches documentReference, documentTitle, and departmentName for readability', async () => {
  const deptsRes = await apiRequest(context.app, adminClient, 'GET', '/departments');
  const dept = (deptsRes.json() as { items: Array<{ id: string; name: string }> }).items[0]!;

  await apiRequest(context.app, adminClient, 'PATCH', `/departments/${dept.id}`, {
    payload: { name: dept.name },
  });

  const createdDocRes = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      type: 'incoming',
      reference: 'AUDIT-REF-1',
      title: 'Audit Readable Title',
      date: '2026-12-10',
      departmentId: dept.id,
    },
  });
  assert.equal(createdDocRes.statusCode, 201);

  const auditRes = await apiRequest(context.app, adminClient, 'GET', '/audit?pageSize=20');
  assert.equal(auditRes.statusCode, 200);
  const auditBody = auditRes.json() as {
    items: Array<{
      action: string;
      entityType: string | null;
      documentReference: string | null;
      documentTitle: string | null;
      departmentName: string | null;
    }>;
  };
  const deptAudit = auditBody.items.find((row) => row.action === 'department.updated');
  assert.ok(deptAudit);
  assert.equal(deptAudit.departmentName, dept.name);

  const docAudit = auditBody.items.find((row) => row.action === 'document.created');
  assert.ok(docAudit);
  assert.equal(docAudit.documentReference, 'AUDIT-REF-1');
  assert.equal(docAudit.documentTitle, 'Audit Readable Title');
});

test('GET /documents/reference-hints finds partial matches and separator-normalized duplicates', async () => {
  const deptsRes = await apiRequest(context.app, employeeClient, 'GET', '/departments');
  const deptId = (deptsRes.json() as { items: Array<{ id: string }> }).items[0]!.id;

  const created = await apiRequest(context.app, employeeClient, 'POST', '/documents', {
    payload: {
      type: 'incoming',
      reference: '0026/011/014',
      sequenceNumber: '14',
      title: 'شحن رصيد للهواتف',
      date: '2026-11-11',
      departmentId: deptId,
    },
  });
  assert.equal(created.statusCode, 201);
  const createdId = (created.json() as { document: { id: string } }).document.id;

  // Partial query finds the existing reference in the same year (2026)
  const partialRes = await apiRequest(context.app, employeeClient, 'GET', '/documents/reference-hints?q=0026&year=2026');
  assert.equal(partialRes.statusCode, 200);
  const partialBody = partialRes.json() as {
    hints: Array<{ id: string; reference: string; exactNormalized: boolean }>;
    exactNormalizedMatch: { id: string; reference: string } | null;
  };
  assert.ok(partialBody.hints.some((h) => h.reference === '0026/011/014'));
  assert.equal(partialBody.exactNormalizedMatch, null);

  // Yearly reset: querying for 2027 hides 2026 references
  const nextYearRes = await apiRequest(context.app, employeeClient, 'GET', '/documents/reference-hints?q=0026&year=2027');
  assert.equal(nextYearRes.statusCode, 200);
  const nextYearBody = nextYearRes.json() as { hints: unknown[]; exactNormalizedMatch: unknown };
  assert.equal(nextYearBody.hints.length, 0);
  assert.equal(nextYearBody.exactNormalizedMatch, null);

  // Variant separators (dots/dashes instead of slashes) match normalized index in same year
  const variantRes = await apiRequest(context.app, employeeClient, 'GET', '/documents/reference-hints?q=0026.011.014&year=2026');
  assert.equal(variantRes.statusCode, 200);
  const variantBody = variantRes.json() as {
    hints: Array<{ id: string; reference: string; exactNormalized: boolean }>;
    exactNormalizedMatch: { id: string; reference: string } | null;
  };
  assert.ok(variantBody.exactNormalizedMatch);
  assert.equal(variantBody.exactNormalizedMatch.reference, '0026/011/014');

  // Exclude self when editing
  const excludeSelfRes = await apiRequest(
    context.app,
    employeeClient,
    'GET',
    `/documents/reference-hints?q=0026.011.014&excludeId=${createdId}&year=2026`,
  );
  assert.equal(excludeSelfRes.statusCode, 200);
  const excludeBody = excludeSelfRes.json() as { exactNormalizedMatch: unknown };
  assert.equal(excludeBody.exactNormalizedMatch, null);
});

test('GET /documents?deletedOnly=true returns only deleted rows, and GET /audit?q searches universally', async () => {
  const activeRes = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'incoming', reference: 'ACT-ONLY-1', title: 'معاملة نشطة للاختبار' },
  });
  assert.equal(activeRes.statusCode, 201);
  const activeId = (activeRes.json() as { document: { id: string } }).document.id;

  const toDeleteRes = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'incoming', reference: 'DEL-ONLY-1', title: 'معاملة محذوفة للاختبار' },
  });
  assert.equal(toDeleteRes.statusCode, 201);
  const deletedId = (toDeleteRes.json() as { document: { id: string } }).document.id;

  const delRes = await apiRequest(context.app, adminClient, 'DELETE', `/documents/${deletedId}`);
  assert.equal(delRes.statusCode, 200);

  const deletedOnlyList = await apiRequest(
    context.app,
    adminClient,
    'GET',
    '/documents?deletedOnly=true&pageSize=50',
  );
  assert.equal(deletedOnlyList.statusCode, 200);
  const deletedBody = deletedOnlyList.json() as {
    items: Array<{ id: string; deletedAt: string | null }>;
  };
  assert.ok(deletedBody.items.some((i) => i.id === deletedId));
  assert.ok(!deletedBody.items.some((i) => i.id === activeId));
  assert.ok(deletedBody.items.every((i) => i.deletedAt !== null));

  // Search audit log by reference, Arabic title, and Arabic action label
  const auditByRef = await apiRequest(
    context.app,
    adminClient,
    'GET',
    `/audit?q=${encodeURIComponent('DEL-ONLY-1')}`,
  );
  assert.equal(auditByRef.statusCode, 200);
  const byRefItems = (auditByRef.json() as { items: Array<{ documentReference: string | null }> }).items;
  assert.ok(byRefItems.some((row) => row.documentReference === 'DEL-ONLY-1'));

  const auditByArabicAction = await apiRequest(
    context.app,
    adminClient,
    'GET',
    `/audit?q=${encodeURIComponent('حذف المعاملة')}`,
  );
  assert.equal(auditByArabicAction.statusCode, 200);
  const byActionItems = (auditByArabicAction.json() as { items: Array<{ action: string }> }).items;
  assert.ok(byActionItems.some((row) => row.action === 'document.deleted'));
});

test('systemSubtitle setting, batch file types, and document workflow chain work end to end', async () => {
  // 1. systemSubtitle updates public and authenticated settings
  const patchSubtitle = await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: { systemName: 'هاتف ليبيا', systemSubtitle: 'نظام الأرشيف المتكامل' },
  });
  assert.equal(patchSubtitle.statusCode, 200);
  assert.equal((patchSubtitle.json() as { systemSubtitle: string }).systemSubtitle, 'نظام الأرشيف المتكامل');

  const pubRes = await context.app.inject({ method: 'GET', url: '/api/v1/settings/public' });
  assert.equal(pubRes.statusCode, 200);
  assert.equal((pubRes.json() as { systemSubtitle: string }).systemSubtitle, 'نظام الأرشيف المتكامل');

  await apiRequest(context.app, adminClient, 'PATCH', '/settings', {
    payload: { systemSubtitle: 'الأرشيف الإلكتروني' },
  });

  // 2. Batch file types disable & re-enable
  const batchDisable = await apiRequest(context.app, adminClient, 'POST', '/settings/file-types/batch', {
    payload: { action: 'disable', extensions: ['bmp', 'gif'] },
  });
  assert.equal(batchDisable.statusCode, 200);
  assert.equal((batchDisable.json() as { affectedCount: number }).affectedCount, 2);

  const batchEnable = await apiRequest(context.app, adminClient, 'POST', '/settings/file-types/batch', {
    payload: { action: 'enable', extensions: ['bmp', 'gif'] },
  });
  assert.equal(batchEnable.statusCode, 200);
  assert.equal((batchEnable.json() as { affectedCount: number }).affectedCount, 2);

  // 3. Document workflow (الدورة المستندية): link step 1 -> step 2 -> step 3, reject cycle, unlink
  const deptsRes = await apiRequest(context.app, adminClient, 'GET', '/departments');
  const deptId = (deptsRes.json() as { items: Array<{ id: string }> }).items[0]!.id;

  const step1 = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: { type: 'incoming', reference: 'WF-1', title: 'رسالة واردة أولى', departmentId: deptId },
  });
  assert.equal(step1.statusCode, 201);
  const id1 = (step1.json() as { document: { id: string } }).document.id;

  const step2 = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      type: 'outgoing',
      reference: 'WF-2',
      title: 'رد صادر مرتبط بالواردة',
      departmentId: deptId,
      linkedParentId: id1,
      relationNote: 'رد على الوارد',
    },
  });
  assert.equal(step2.statusCode, 201);
  const id2 = (step2.json() as { document: { id: string } }).document.id;

  const step3 = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      type: 'report',
      title: 'تقرير متابعة للدورة',
      departmentId: deptId,
    },
  });
  assert.equal(step3.statusCode, 201);
  const id3 = (step3.json() as { document: { id: string } }).document.id;

  const link2to3 = await apiRequest(context.app, adminClient, 'POST', `/documents/${id2}/links`, {
    payload: { targetId: id3, direction: 'next', relationNote: 'استكمال' },
  });
  assert.equal(link2to3.statusCode, 201);
  const linkId2to3 = (link2to3.json() as { linkId: string }).linkId;

  // Cycle check: linking step 1 as next of step 3 (3 -> 1) must be rejected with 409
  const cycleRes = await apiRequest(context.app, adminClient, 'POST', `/documents/${id3}/links`, {
    payload: { targetId: id1, direction: 'next' },
  });
  assert.equal(cycleRes.statusCode, 409);

  // Workflow on step 2 should show step 1 in previous/upstream and step 3 in next/downstream
  const wf2Res = await apiRequest(context.app, adminClient, 'GET', `/documents/${id2}/workflow`);
  assert.equal(wf2Res.statusCode, 200);
  const wf2 = wf2Res.json() as {
    previous: Array<{ id: string }>;
    next: Array<{ id: string }>;
  };
  assert.ok(wf2.previous.some((n) => n.id === id1));
  assert.ok(wf2.next.some((n) => n.id === id3));

  // Unlink 2 -> 3
  const unlinkRes = await apiRequest(context.app, adminClient, 'DELETE', `/documents/${id2}/links/${linkId2to3}`);
  assert.equal(unlinkRes.statusCode, 200);
});
