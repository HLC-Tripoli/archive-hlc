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

test('Notifications workflow: list, unread-count, read, read-all, and triggers', async () => {
  // 1. Initially notifications list is empty
  const initialRes = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal(initialRes.statusCode, 200);
  const initialBody = initialRes.json() as { items: unknown[]; unreadCount: number };
  assert.equal(initialBody.items.length, 0);
  assert.equal(initialBody.unreadCount, 0);

  // 1b. Creating a document does NOT generate any notification
  const docRes = await apiRequest(context.app, adminClient, 'POST', '/documents', {
    payload: {
      reference: 'REF-NOTIF-001',
      type: 'incoming',
      title: 'معاملة تجريبية لا تصدر إشعار',
      date: '2026-01-01',
    },
  });
  assert.equal(docRes.statusCode, 201);
  const afterDocEmpNotifs = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((afterDocEmpNotifs.json() as { items: unknown[] }).items.length, 0);
  const afterDocAdminNotifs = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal((afterDocAdminNotifs.json() as { items: unknown[] }).items.length, 0);

  // 2. Employee creates a ticket -> triggers notification for admin
  const ticketRes = await apiRequest(context.app, employeeClient, 'POST', '/tickets', {
    payload: {
      title: 'طلب صيانة طابعة',
      message: 'الطابعة لا تستجيب للأمر.',
    },
  });
  assert.equal(ticketRes.statusCode, 201);
  const ticketData = ticketRes.json() as { id: string };

  // 3. Admin checks notifications
  const adminNotifsRes = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal(adminNotifsRes.statusCode, 200);
  const adminNotifs = adminNotifsRes.json() as { items: Array<{ id: string; title: string; isRead: boolean }>; unreadCount: number };
  assert.equal(adminNotifs.unreadCount, 1);
  assert.equal(adminNotifs.items.length, 1);
  assert.equal(adminNotifs.items[0]?.title, 'تذكرة دعم جديدة');
  assert.equal(adminNotifs.items[0]?.isRead, false);

  // 4. Admin checks unread-count endpoint
  const countRes = await apiRequest(context.app, adminClient, 'GET', '/notifications/unread-count');
  assert.equal(countRes.statusCode, 200);
  assert.equal((countRes.json() as { unreadCount: number }).unreadCount, 1);

  // 5. Admin marks notification as read
  const notifId = adminNotifs.items[0]!.id;
  const readRes = await apiRequest(context.app, adminClient, 'PATCH', `/notifications/${notifId}/read`);
  assert.equal(readRes.statusCode, 200);
  assert.equal((readRes.json() as { success: boolean; unreadCount: number }).unreadCount, 0);

  // 6. Admin replies to ticket -> triggers notification for employee
  const replyRes = await apiRequest(context.app, adminClient, 'POST', `/tickets/${ticketData.id}/messages`, {
    payload: {
      message: 'جاري فحص اتصال الكابل بالطابعة.',
    },
  });
  assert.equal(replyRes.statusCode, 201);

  // 7. Employee checks notifications
  const empNotifsRes = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal(empNotifsRes.statusCode, 200);
  const empNotifs = empNotifsRes.json() as { items: Array<{ id: string; title: string; isRead: boolean }>; unreadCount: number };
  assert.equal(empNotifs.unreadCount, 1);
  assert.equal(empNotifs.items.length, 1);
  assert.equal(empNotifs.items[0]?.title, 'رد جديد على تذكرة الدعم');

  // 8. Employee marks all as read
  const readAllRes = await apiRequest(context.app, employeeClient, 'POST', '/notifications/read-all');
  assert.equal(readAllRes.statusCode, 200);
  assert.equal((readAllRes.json() as { unreadCount: number }).unreadCount, 0);

  const empNotifsAfter = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empNotifsAfter.json() as { unreadCount: number }).unreadCount, 0);

  // 9. Employee deletes single notification
  const empNotifId = empNotifs.items[0]!.id;
  const delRes = await apiRequest(context.app, employeeClient, 'DELETE', `/notifications/${empNotifId}`);
  assert.equal(delRes.statusCode, 200);

  const empNotifsAfterDel = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empNotifsAfterDel.json() as { items: unknown[] }).items.length, 0);

  // 10. Admin clears all notifications
  const clearRes = await apiRequest(context.app, adminClient, 'DELETE', '/notifications');
  assert.equal(clearRes.statusCode, 200);
  assert.equal((clearRes.json() as { success: boolean; unreadCount: number }).unreadCount, 0);

  const adminNotifsAfterClear = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal((adminNotifsAfterClear.json() as { items: unknown[] }).items.length, 0);
});

test('Broadcast notifications: audience targeting, sender exclusion, history search, and cascading single/bulk delete', async () => {
  await createTestUser(context.pool, { username: 'admin2', role: 'admin' });
  const admin2Client = await loginClient(context.app, 'admin2');

  // Employee cannot access admin broadcast endpoints
  const forbiddenList = await apiRequest(context.app, employeeClient, 'GET', '/notifications/broadcasts');
  assert.equal(forbiddenList.statusCode, 403);
  const forbiddenSend = await apiRequest(context.app, employeeClient, 'POST', '/notifications/broadcasts', {
    payload: { audience: 'all', title: 'اختبار', body: 'رسالة غير مصرح بها' },
  });
  assert.equal(forbiddenSend.statusCode, 403);

  // 1. Send to ALL -> employee & admin2 get it, sending admin does NOT
  const allRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts', {
    payload: { audience: 'all', title: 'صيانة مجدولة', body: 'ستتوقف المنظومة لمدة 10 دقائق.' },
  });
  assert.equal(allRes.statusCode, 201);
  const allBroadcast = allRes.json() as { id: string; recipientCount: number; audience: string };
  assert.equal(allBroadcast.audience, 'all');
  assert.equal(allBroadcast.recipientCount, 2);

  const senderNotifs = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal((senderNotifs.json() as { items: unknown[] }).items.length, 0);

  const empNotifs1 = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empNotifs1.json() as { unreadCount: number; items: Array<{ type: string; title: string }> }).unreadCount, 1);
  assert.equal((empNotifs1.json() as { items: Array<{ type: string; title: string }> }).items[0]?.type, 'broadcast');

  const admin2Notifs1 = await apiRequest(context.app, admin2Client, 'GET', '/notifications');
  assert.equal((admin2Notifs1.json() as { unreadCount: number }).unreadCount, 1);

  // 2. Send to EMPLOYEES only -> employee gets it, admin2 does NOT
  const empOnlyRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts', {
    payload: { audience: 'employees', title: 'تنبيه للموظفين', body: 'يرجى تحديث الملفات.' },
  });
  assert.equal(empOnlyRes.statusCode, 201);
  const empBroadcast = empOnlyRes.json() as { id: string; recipientCount: number };
  assert.equal(empBroadcast.recipientCount, 1);

  // 3. Send to ADMINS only -> admin2 gets it, employee & sender do NOT
  const admOnlyRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts', {
    payload: { audience: 'admins', title: 'اجتماع المديرين', body: 'الساعة 10 صباحاً.' },
  });
  assert.equal(admOnlyRes.statusCode, 201);
  const admBroadcast = admOnlyRes.json() as { id: string; recipientCount: number };
  assert.equal(admBroadcast.recipientCount, 1);

  const empAfter3 = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empAfter3.json() as { items: unknown[] }).items.length, 2);
  const adm2After3 = await apiRequest(context.app, admin2Client, 'GET', '/notifications');
  assert.equal((adm2After3.json() as { items: unknown[] }).items.length, 2);
  const senderAfter3 = await apiRequest(context.app, adminClient, 'GET', '/notifications');
  assert.equal((senderAfter3.json() as { items: unknown[] }).items.length, 0);

  // 4. History listing & search
  const histRes = await apiRequest(context.app, adminClient, 'GET', '/notifications/broadcasts?q=صيانة');
  assert.equal(histRes.statusCode, 200);
  const histBody = histRes.json() as { items: Array<{ id: string }>; total: number };
  assert.equal(histBody.total, 1);
  assert.equal(histBody.items[0]?.id, allBroadcast.id);

  // 5. Single delete cascades to recipients' bells
  const delOneRes = await apiRequest(context.app, adminClient, 'DELETE', `/notifications/broadcasts/${allBroadcast.id}`);
  assert.equal(delOneRes.statusCode, 200);

  const empAfterDel = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empAfterDel.json() as { items: unknown[] }).items.length, 1);
  const adm2AfterDel = await apiRequest(context.app, admin2Client, 'GET', '/notifications');
  assert.equal((adm2AfterDel.json() as { items: unknown[] }).items.length, 1);

  // 6. Bulk delete cascades remaining broadcasts
  const batchRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts/batch-delete', {
    payload: { ids: [empBroadcast.id, admBroadcast.id] },
  });
  assert.equal(batchRes.statusCode, 200);
  assert.equal((batchRes.json() as { deletedCount: number }).deletedCount, 2);

  const histEmpty = await apiRequest(context.app, adminClient, 'GET', '/notifications/broadcasts');
  assert.equal((histEmpty.json() as { total: number }).total, 0);
  const empFinal = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  assert.equal((empFinal.json() as { items: unknown[] }).items.length, 0);
  const adm2Final = await apiRequest(context.app, admin2Client, 'GET', '/notifications');
  assert.equal((adm2Final.json() as { items: unknown[] }).items.length, 0);
});

test('Broadcast department/user targeting and popup announcement dismiss flow', async () => {
  const deptARes = await apiRequest(context.app, adminClient, 'POST', '/departments', { payload: { name: 'قسم الشبكات' } });
  const deptBRes = await apiRequest(context.app, adminClient, 'POST', '/departments', { payload: { name: 'قسم المالية' } });
  const deptA = (deptARes.json() as { department: { id: string } }).department.id;
  const deptB = (deptBRes.json() as { department: { id: string } }).department.id;

  const userAId = await createTestUser(context.pool, { username: 'net_emp', role: 'employee', departmentId: deptA });
  const userB1Id = await createTestUser(context.pool, { username: 'fin_emp1', role: 'employee', departmentId: deptB });
  await createTestUser(context.pool, { username: 'fin_emp2', role: 'employee', departmentId: deptB });

  const netClient = await loginClient(context.app, 'net_emp');
  const fin1Client = await loginClient(context.app, 'fin_emp1');
  const fin2Client = await loginClient(context.app, 'fin_emp2');

  // Employee cannot fetch broadcast targets
  const targetsForbidden = await apiRequest(context.app, netClient, 'GET', '/notifications/broadcast-targets');
  assert.equal(targetsForbidden.statusCode, 403);

  const targetsRes = await apiRequest(context.app, adminClient, 'GET', '/notifications/broadcast-targets');
  assert.equal(targetsRes.statusCode, 200);
  const targets = targetsRes.json() as { departments: Array<{ id: string }>; users: Array<{ id: string }> };
  assert.ok(targets.departments.some((d) => d.id === deptA));
  assert.ok(targets.users.some((u) => u.id === userAId));

  // Send popup broadcast to all of Dept A + only fin_emp1 from Dept B
  const sendRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts', {
    payload: {
      audience: 'departments',
      title: 'إعلان تحديث كبير',
      body: 'تم تفعيل ميزات جديدة اليوم.',
      isPopup: true,
      departmentIds: [deptA],
      userIds: [userB1Id],
    },
  });
  assert.equal(sendRes.statusCode, 201, sendRes.body);
  const sent = sendRes.json() as {
    recipientCount: number;
    isPopup: boolean;
    targetDepartmentNames: string[];
    targetUserNames: string[];
  };
  assert.equal(sent.recipientCount, 2);
  assert.equal(sent.isPopup, true);
  assert.deepEqual(sent.targetDepartmentNames, ['قسم الشبكات']);
  assert.equal(sent.targetUserNames.length, 1);

  // net_emp and fin_emp1 see pending popup; fin_emp2 does NOT
  const netNotifs = await apiRequest(context.app, netClient, 'GET', '/notifications');
  const netBody = netNotifs.json() as { pendingPopups: Array<{ id: string }>; unreadCount: number };
  assert.equal(netBody.pendingPopups.length, 1);
  assert.equal(netBody.unreadCount, 1);

  const fin1Notifs = await apiRequest(context.app, fin1Client, 'GET', '/notifications');
  assert.equal((fin1Notifs.json() as { pendingPopups: unknown[] }).pendingPopups.length, 1);

  const fin2Notifs = await apiRequest(context.app, fin2Client, 'GET', '/notifications');
  assert.equal((fin2Notifs.json() as { items: unknown[]; pendingPopups: unknown[] }).items.length, 0);
  assert.equal((fin2Notifs.json() as { pendingPopups: unknown[] }).pendingPopups.length, 0);

  // Dismiss popup for net_emp -> clears pendingPopups and marks read, stays in bell list
  const dismissRes = await apiRequest(
    context.app,
    netClient,
    'POST',
    `/notifications/${netBody.pendingPopups[0]!.id}/dismiss-popup`,
  );
  assert.equal(dismissRes.statusCode, 200);
  assert.equal((dismissRes.json() as { unreadCount: number }).unreadCount, 0);

  const netAfter = await apiRequest(context.app, netClient, 'GET', '/notifications');
  const netAfterBody = netAfter.json() as { items: unknown[]; pendingPopups: unknown[]; unreadCount: number };
  assert.equal(netAfterBody.pendingPopups.length, 0);
  assert.equal(netAfterBody.unreadCount, 0);
  assert.equal(netAfterBody.items.length, 1);
});

test('Broadcast Markdown body and image attachments: upload, access control, inline link, and cleanup on delete', async () => {
  const outsiderId = await createTestUser(context.pool, { username: 'outsider_emp', role: 'employee' });
  assert.ok(outsiderId);
  const outsiderClient = await loginClient(context.app, 'outsider_emp');

  // Minimal valid 1x1 PNG buffer
  const pngBuffer = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  );
  const boundary = '----hlc-md-test-boundary';
  const buildMultipart = (name: string, mime: string, buf: Buffer) =>
    Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`,
      ),
      buf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

  // Employee cannot upload broadcast images
  const empUpload = await apiRequest(context.app, employeeClient, 'POST', '/notifications/broadcast-images', {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: buildMultipart('test.png', 'image/png', pngBuffer),
  });
  assert.equal(empUpload.statusCode, 403);

  // Admin uploads a valid PNG
  const uploadRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcast-images', {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: buildMultipart('announcement.png', 'image/png', pngBuffer),
  });
  assert.equal(uploadRes.statusCode, 201, uploadRes.body);
  const uploaded = uploadRes.json() as { id: string; url: string; mimeType: string };
  assert.equal(uploaded.mimeType, 'image/png');
  assert.equal(uploaded.url, `/api/v1/notifications/broadcast-images/${uploaded.id}`);
  assert.equal(context.storage.objects.size, 1);

  // Non-admin cannot view draft image before broadcast is sent
  const imgPath = `/notifications/broadcast-images/${uploaded.id}`;
  const empDraftView = await apiRequest(context.app, employeeClient, 'GET', imgPath);
  assert.equal(empDraftView.statusCode, 404);

  // Send Markdown broadcast targeting only employeeClient with inline image reference
  const empRow = await context.pool.query<{ id: string }>("SELECT id FROM users WHERE username = 'employee'");
  const empId = empRow.rows[0]!.id;
  const mdBody = `# تحديث جديد\n\n- نقطة مهمة\n\n![توضيح](${uploaded.url})`;
  const sendRes = await apiRequest(context.app, adminClient, 'POST', '/notifications/broadcasts', {
    payload: {
      audience: 'users',
      title: 'إعلان مصور',
      body: mdBody,
      isPopup: true,
      userIds: [empId],
      attachmentIds: [uploaded.id],
    },
  });
  assert.equal(sendRes.statusCode, 201, sendRes.body);
  const sent = sendRes.json() as { id: string; attachments: Array<{ id: string; url: string }> };
  assert.equal(sent.attachments.length, 1);
  assert.equal(sent.attachments[0]!.id, uploaded.id);

  // Recipient gets attachment in notification list and can fetch the image
  const empNotifs = await apiRequest(context.app, employeeClient, 'GET', '/notifications');
  const empItems = (empNotifs.json() as { items: Array<{ attachments: Array<{ id: string }>; metadata: { hasImages: boolean } }> }).items;
  assert.equal(empItems[0]!.attachments.length, 1);
  assert.equal(empItems[0]!.metadata.hasImages, true);

  const empImgRes = await apiRequest(context.app, employeeClient, 'GET', imgPath);
  assert.equal(empImgRes.statusCode, 200);
  assert.equal(empImgRes.headers['content-type'], 'image/png');
  assert.equal(empImgRes.headers['x-content-type-options'], 'nosniff');

  // Non-recipient outsider still gets 404
  const outsiderImgRes = await apiRequest(context.app, outsiderClient, 'GET', imgPath);
  assert.equal(outsiderImgRes.statusCode, 404);

  // Deleting broadcast removes both DB row and stored image file
  const delRes = await apiRequest(context.app, adminClient, 'DELETE', `/notifications/broadcasts/${sent.id}`);
  assert.equal(delRes.statusCode, 200);
  assert.equal(context.storage.objects.size, 0);
});
