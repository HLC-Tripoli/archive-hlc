"use strict";
/*
  منطق واجهة الأرشيف الإلكتروني — هاتف ليبيا.
  - كل البيانات تُقرأ وتُكتب عبر واجهة الخادم /api/v1 (لا بيانات تجريبية محلية).
  - المصادقة بكوكي جلسة HttpOnly + رمز CSRF في الطلبات المتغيّرة.
  - الواجهة عربية RTL بالكامل، وتُظهر/تُخفي عناصر الإدارة حسب الدور،
    مع العلم أن الخادم يفرض الصلاحيات دائماً (إخفاء الواجهة ليس حماية).
*/
(function () {
  var api = window.HlcApi;

  /* ========================================================================
     ثوابت وتسميات
     ======================================================================== */
  function _t(key, params) {
    if (window.I18N && typeof window.I18N.t === "function") {
      return window.I18N.t(key, params);
    }
    return key;
  }

  var PAGE_TITLES = {
    dashboard: "الصفحة الرئيسية",
    incoming: "المراسلات الواردة",
    outgoing: "المراسلات الصادرة",
    other: "مستندات أخرى",
    other_attachments: "مستندات أخرى",
    archive: "الأرشيف الإلكتروني",
    departments: "الإدارات والأقسام",
    reports: "التقارير والإحصائيات",
    users: "إدارة المستخدمين",
    audit: "سجل التدقيق",
    settings: "إعدادات المنظومة",
    about: "حول المنظومة"
  };

  function getPageTitle(pageId) {
    if (pageId === "dashboard") {
      var dashTitle = _t("page_title_dashboard");
      if (dashTitle && dashTitle !== "page_title_dashboard") return dashTitle;
    }
    var key = "nav_" + pageId;
    var res = _t(key);
    return res !== key ? res : (PAGE_TITLES[pageId] || pageId);
  }

  var OTHER_GROUP_TYPES = [
    "other",
    "internal",
    "minutes",
    "proposal",
    "report",
    "plans",
    "bill_of_quantities",
    "final_handover",
    "costs",
    "field_visit_report"
  ];

  function isOtherGroupType(type) {
    return type === "other_attachments" || OTHER_GROUP_TYPES.indexOf(type) !== -1;
  }

  function getTypeLabel(type) {
    if (type === "incoming") return _t("type_incoming");
    if (type === "outgoing") return _t("type_outgoing");
    if (type === "other") return _t("type_other");
    if (type === "internal") return _t("type_internal");
    if (type === "other_attachments") return _t("type_other_attachments");
    if (type === "minutes") return _t("type_minutes");
    if (type === "proposal") return _t("type_proposal");
    if (type === "report") return _t("type_report");
    if (type === "plans") return _t("type_plans");
    if (type === "bill_of_quantities") return _t("type_bill_of_quantities");
    if (type === "final_handover") return _t("type_final_handover");
    if (type === "costs") return _t("type_costs");
    if (type === "field_visit_report") return _t("type_field_visit_report");
    return type || _t("none");
  }

  function getRoleLabel(role) {
    if (role === "admin") return _t("role_admin");
    if (role === "employee") return _t("role_employee");
    return role || _t("none");
  }

  var PREVIEWABLE_MIME_TYPES = {
    "application/pdf": true,
    "image/jpeg": true,
    "image/png": true,
    "image/webp": true,
    "image/gif": true,
    "image/bmp": true
  };

  var ACTION_KEY_MAP = {
    "auth.login.success": "action_login_success",
    "auth.login.failed": "action_login_failed",
    "auth.logout": "action_logout",
    "auth.password.changed": "action_password_changed",
    "document.created": "action_document_created",
    "document.updated": "action_document_updated",
    "document.edit_restored": "action_document_edit_restored",
    "document.deleted": "action_document_deleted",
    "document.restored": "action_document_restored",
    "file.uploaded": "action_file_uploaded",
    "file.downloaded": "action_file_downloaded",
    "file.viewed": "action_file_viewed",
    "file.deleted": "action_file_deleted",
    "file.archived": "action_file_archived",
    "file.replaced": "action_file_replaced",
    "file.restored": "action_file_restored",
    "file.purged": "action_file_purged",
    "user.created": "action_user_created",
    "user.updated": "action_user_updated",
    "user.password_reset": "action_user_password_reset",
    "department.created": "action_dept_created",
    "department.updated": "action_dept_updated",
    "department.deleted": "action_dept_deleted",
    "import.legacy": "action_import_legacy",
    "import.backup": "action_import_backup"
  };

  var ACTION_LABELS = {
    "auth.login.success": "دخول ناجح",
    "auth.login.failed": "محاولة دخول فاشلة",
    "auth.logout": "تسجيل خروج",
    "auth.password.changed": "تغيير كلمة المرور",
    "document.created": "تسجيل معاملة",
    "document.updated": "تعديل معاملة",
    "document.edit_restored": "استعادة تعديل سابق",
    "document.linked": "ربط في الدورة المستندية",
    "document.unlinked": "فك ربط الدورة المستندية",
    "file_type.batch_updated": "تحديث صيغ الملفات",
    "document.deleted": "حذف معاملة",
    "document.restored": "استعادة معاملة",
    "file.uploaded": "رفع مرفق",
    "file.downloaded": "تنزيل مرفق",
    "file.viewed": "عرض مرفق",
    "file.deleted": "حذف مرفق",
    "file.archived": "أرشفة مرفق",
    "file.replaced": "استبدال مرفق",
    "file.restored": "استعادة مرفق",
    "file.purged": "حذف مرفق نهائياً",
    "user.created": "إنشاء مستخدم",
    "user.updated": "تعديل مستخدم",
    "user.password_reset": "إعادة تعيين كلمة مرور",
    "department.created": "إضافة إدارة أو قسم",
    "department.updated": "تعديل إدارة أو قسم",
    "department.deleted": "حذف إدارة أو قسم",
    "setting.updated": "تعديل إعدادات المنظومة",
    "ticket.created": "فتح تذكرة دعم فني",
    "ticket.status_updated": "تحديث حالة تذكرة دعم",
    "ticket.message_added": "رد على تذكرة دعم",
    "notification.broadcast_sent": "إرسال إشعار جماعي",
    "notification.broadcast_deleted": "حذف إشعار جماعي",
    "notification.broadcast_batch_deleted": "حذف جماعي للإشعارات",
    "import.legacy": "ترحيل بيانات من المتصفح",
    "import.backup": "استيراد نسخة احتياطية"
  };

  function getActionLabel(action) {
    var key = ACTION_KEY_MAP[action];
    if (key) {
      var res = _t(key);
      if (res !== key) return res;
    }
    return ACTION_LABELS[action] || action;
  }
  var LEGACY_DOCUMENTS_KEY = "hl_archive_data_v1";
  var LEGACY_DEPARTMENTS_KEY = "hl_archive_departments_v1";

  var CURRENT_APP_VERSION = "1.0.74";

  var notificationPollTimer = null;
  var updateCheckTimer = null;

  function startBackgroundPollers() {
    if (notificationPollTimer) clearInterval(notificationPollTimer);
    notificationPollTimer = setInterval(function () {
      if (state.user) fetchNotifications();
    }, 25000);

    if (updateCheckTimer) clearInterval(updateCheckTimer);
    updateCheckTimer = setInterval(function () {
      if (state.user) checkForUpdates();
    }, 60000);
  }

  /* ========================================================================
     الحالة العامة
     ======================================================================== */
  function getDefaultViews() {
    return {
      dashboard: { page: 1, pageSize: 8, q: "", sort: "createdAt", order: "desc", total: 0 },
      incoming: { page: 1, pageSize: 10, q: "", sort: "date", order: "desc", total: 0 },
      outgoing: { page: 1, pageSize: 10, q: "", sort: "date", order: "desc", total: 0 },
      other: { page: 1, pageSize: 10, q: "", type: "", sort: "date", order: "desc", total: 0 },
      other_attachments: {
        page: 1,
        pageSize: 10,
        q: "",
        departmentId: "",
        dateFrom: "",
        dateTo: "",
        sort: "createdAt",
        order: "desc",
        total: 0
      },
      archive: {
        page: 1,
        pageSize: 10,
        q: "",
        type: "",
        departmentId: "",
        sender: "",
        recipient: "",
        dateFrom: "",
        dateTo: "",
        sort: "createdAt",
        order: "desc",
        includeDeleted: false,
        total: 0
      },
      users: { page: 1, pageSize: 10, q: "", role: "", departmentId: "", isActive: "", total: 0 },
      audit: { page: 1, pageSize: 20, q: "", dateFrom: "", dateTo: "", total: 0 }
    };
  }

  function resetViews() {
    state.views = getDefaultViews();
  }

  function getView(viewName) {
    if (!state.views || typeof state.views !== "object") {
      state.views = getDefaultViews();
    }
    if (!state.views[viewName]) {
      var defaults = getDefaultViews();
      state.views[viewName] = defaults[viewName] || {
        page: 1,
        pageSize: 10,
        q: "",
        sort: "createdAt",
        order: "desc",
        total: 0
      };
    }
    return state.views[viewName];
  }

  var state = {
    user: null,
    currentPage: "dashboard",
    uploadMaxMb: 25,
    systemSettings: {
      systemName: "هاتف ليبيا",
      systemSubtitle: "الأرشيف الإلكتروني",
      defaultLanguage: "ar",
      sessionTtlHours: 24,
      supportTicketsEnabled: true,
      uploadMaxMb: 25
    },
    selectedDocIds: new Set(),
    selectedFileTypeExts: new Set(),
    selectedBroadcastIds: new Set(),
    broadcasts: [],
    broadcastsFilter: { q: "", page: 1, pageSize: 10 },
    broadcastsTotal: 0,
    broadcastTargets: { departments: [], users: [] },
    broadcastDeptModes: {},
    broadcastSelectedUserIds: new Set(),
    broadcastUserSearch: "",
    broadcastUserDeptFilter: "",
    broadcastDraftAttachments: [],
    pendingPopupNotifications: [],
    activePopupNotificationId: null,
    scannedPages: [],
    activeTicketId: null,
    tickets: [],
    notifications: [],
    unreadNotificationsCount: 0,
    seenNotificationIds: new Set(),
    hasFetchedNotificationsOnce: false,
    departments: [],
    userFormDepartments: [],
    fileTypes: [],
    activeExtensions: [],
    fileTypesFilter: { q: "", category: "" },
    views: getDefaultViews(),
    editingDocumentId: null,
    editingUserId: null,
    detailDocumentId: null,
    // نية الإنشاء تُحدَّد من الزر الذي فتح النافذة، لا من حقل نموذج.
    documentType: "incoming",
    existingFilesCount: 0,
    pendingFiles: [],
    pendingCounter: 0,
    uploadingAttachments: false,
    replacingFileId: null,
    createTicketAttachment: null,
    replyTicketAttachment: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function isAdmin() {
    return Boolean(state.user && state.user.role === "admin");
  }

  function hasDepartmentPermission(perm) {
    if (!state.user) return false;
    if (state.user.role === "admin") return true;
    if (!Array.isArray(state.user.departmentPermissions)) return false;
    return state.user.departmentPermissions.indexOf(perm) !== -1;
  }

  function hasAnyOtherPermission() {
    return OTHER_GROUP_TYPES.some(function (perm) {
      return hasDepartmentPermission(perm);
    });
  }

  function setFieldLabel(node, text) {
    if (!node) return;
    if (window.I18N && typeof window.I18N.setLabelText === "function") {
      window.I18N.setLabelText(node, text);
      return;
    }
    var str = String(text || "");
    if (str.endsWith(" *")) {
      node.textContent = "";
      node.appendChild(document.createTextNode(str.slice(0, -1)));
      var star = document.createElement("span");
      star.className = "required-star";
      star.setAttribute("aria-hidden", "true");
      star.textContent = "*";
      node.appendChild(star);
    } else {
      node.textContent = str;
    }
  }

  function applySystemBranding() {
    var isEn = window.I18N && window.I18N.getLanguage() === "en";
    var sysName = (state.systemSettings && state.systemSettings.systemName) || _t("brand_name");
    var rawSub = (state.systemSettings && state.systemSettings.systemSubtitle) || _t("brand_sub");
    var sysSub = (isEn && rawSub === "الأرشيف الإلكتروني") ? _t("brand_sub") : rawSub;
    document.querySelectorAll("[data-system-name]").forEach(function (node) {
      node.textContent = sysName;
    });
    document.querySelectorAll("[data-system-subtitle]").forEach(function (node) {
      node.textContent = sysSub;
    });
    if (sysName) {
      document.title = sysName + " - " + sysSub;
    }
  }

  function hasPermission(perm) {
    if (!state.user) return false;
    if (state.user.role === "admin") return true;
    if (!Array.isArray(state.user.permissions)) return true;
    return state.user.permissions.includes(perm);
  }

  function isDepartmentBlocked() {
    return Boolean(
      state.user &&
        state.user.role === "employee" &&
        (!state.user.departmentId || state.user.departmentActive === false)
    );
  }

  function currentDepartmentName() {
    if (!state.user || !state.user.departmentId) return "";
    return state.user.departmentName || "الإدارة المعيّنة";
  }

  function departmentAccessMessage() {
    if (!state.user || state.user.role !== "employee") return "";
    if (!state.user.departmentId) {
      return "لم يتم تعيينك إلى أي إدارة بعد. يرجى مراجعة مدير النظام لتعيين إدارتك قبل الوصول إلى المعاملات أو التقارير أو المرفقات.";
    }
    if (state.user.departmentActive === false) {
      return (
        "الإدارة المرتبطة بحسابك («" +
        currentDepartmentName() +
        "») معطّلة. يرجى مراجعة مدير النظام لتفعيلها أو إعادة تعيينك إلى إدارة نشطة."
      );
    }
    return "";
  }

  /* ========================================================================
     أدوات عرض عامة
     ======================================================================== */
  function escapeHTML(value) {
    return String(value === undefined || value === null ? "" : value).replace(
      /[&<>"']/g,
      function (char) {
        return {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;"
        }[char];
      }
    );
  }

  function toast(message, kind) {
    var element = el("toast");
    element.textContent = message;
    element.classList.toggle("toast-error", kind === "error");
    element.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      element.classList.remove("show");
    }, kind === "error" ? 5200 : 3200);
  }

  function setBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalLabel) {
        button.dataset.originalLabel = button.textContent;
      }
      button.disabled = true;
      button.textContent = busyLabel || "جارٍ التنفيذ…";
    } else {
      button.disabled = false;
      if (button.dataset.originalLabel) {
        button.textContent = button.dataset.originalLabel;
        delete button.dataset.originalLabel;
      }
    }
  }

  function renderLoading(container, label) {
    container.innerHTML =
      '<div class="table-loading"><div class="spinner"></div><span>' +
      escapeHTML(label || "جارٍ التحميل…") +
      "</span></div>";
  }

  function renderEmpty(container, message) {
    container.innerHTML = '<div class="empty">' + escapeHTML(message) + "</div>";
  }

  function renderError(container, message) {
    container.innerHTML =
      '<div class="empty empty-error">⚠️ ' + escapeHTML(message) + "</div>";
  }

  function todayString() {
    var date = new Date();
    var pad = function (value) {
      return String(value).padStart(2, "0");
    };
    return (
      date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate())
    );
  }

  function parseDateInput(text) {
    if (!text || !text.trim()) {
      return { valid: true, iso: "", display: "" };
    }
    var trimmed = text.trim();
    var match = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (!match) {
      return {
        valid: false,
        error: "صيغة التاريخ غير صالحة. يرجى إدخال التاريخ بالصيغة: يوم/شهر/سنة (مثال: 20/10/2026)."
      };
    }
    var day = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var year = parseInt(match[3], 10);

    if (year < 1900 || year > 2100) {
      return { valid: false, error: "السنة المدخلة خارج النطاق المقبول (1900 - 2100)." };
    }
    if (month < 1 || month > 12) {
      return { valid: false, error: "الشهر غير صالح (يجب أن يكون بين 1 و 12)." };
    }
    var testDate = new Date(year, month - 1, day);
    if (
      testDate.getFullYear() !== year ||
      testDate.getMonth() !== month - 1 ||
      testDate.getDate() !== day
    ) {
      return { valid: false, error: "اليوم المحدد غير موجود في هذا الشهر." };
    }
    var pad = function (n) {
      return String(n).padStart(2, "0");
    };
    return {
      valid: true,
      iso: year + "-" + pad(month) + "-" + pad(day),
      display: pad(day) + "/" + pad(month) + "/" + year
    };
  }

  function formatDate(value) {
    if (!value) return "—";
    if (typeof value === "string") {
      var match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (match) {
        return match[3] + "/" + match[2] + "/" + match[1];
      }
    }
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    var pad = function (part) {
      return String(part).padStart(2, "0");
    };
    return (
      pad(date.getDate()) +
      "/" +
      pad(date.getMonth() + 1) +
      "/" +
      date.getFullYear()
    );
  }

  function formatDateTime(value) {
    if (!value) return "—";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    var pad = function (part) {
      return String(part).padStart(2, "0");
    };
    return (
      pad(date.getDate()) +
      "/" +
      pad(date.getMonth() + 1) +
      "/" +
      date.getFullYear() +
      " " +
      pad(date.getHours()) +
      ":" +
      pad(date.getMinutes())
    );
  }

  function formatBytes(bytes) {
    if (typeof bytes !== "number" || bytes <= 0) return "0";
    if (bytes < 1024) return bytes + " بايت";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " ك.ب";
    return (bytes / (1024 * 1024)).toFixed(1) + " م.ب";
  }

  function truncate(text, max) {
    var value = String(text === undefined || text === null ? "" : text);
    return value.length > max ? value.slice(0, max) + "…" : value;
  }

  var modalSnapshots = {};

  function serializeModalFormState(id) {
    var modal = el(id);
    if (!modal) return "";
    var parts = [];
    modal.querySelectorAll("input, textarea, select").forEach(function (field) {
      if (field.type === "file") {
        parts.push((field.id || field.name || "file") + ":files=" + (field.files ? field.files.length : 0));
      } else if (field.type === "checkbox" || field.type === "radio") {
        parts.push((field.id || field.name || field.dataset.deptModalPerm || "chk") + ":" + (field.checked ? "1" : "0"));
      } else {
        parts.push((field.id || field.name || "inp") + ":" + String(field.value || ""));
      }
    });
    return parts.join("|");
  }

  function isModalDirty(id) {
    if (id === "documentModal" && Array.isArray(state.pendingFiles) && state.pendingFiles.length > 0) {
      return true;
    }
    if (id === "scanModal" && Array.isArray(state.scannedPages) && state.scannedPages.length > 0) {
      return true;
    }
    if (!Object.prototype.hasOwnProperty.call(modalSnapshots, id)) return false;
    return serializeModalFormState(id) !== modalSnapshots[id];
  }

  function showModal(id) {
    var modal = el(id);
    if (!modal) return;
    modal.classList.add("show");
    modalSnapshots[id] = serializeModalFormState(id);
  }

  function hideModal(id) {
    var modal = el(id);
    if (!modal) return;
    modal.classList.remove("show");
    delete modalSnapshots[id];
  }

  function hideReferenceSuggestions() {
    var box = el("referenceSuggestions");
    if (box) {
      box.hidden = true;
      box.innerHTML = "";
    }
  }

  function hideReferenceWarning() {
    var warn = el("referenceSimilarityWarning");
    if (warn) {
      warn.hidden = true;
      warn.textContent = "";
      warn.removeAttribute("data-ref-doc-id");
      warn.classList.remove("is-clickable");
    }
  }

  var EMAIL_REFERENCE_VALUE = "البريد الإلكتروني";
  var NO_REFERENCE_VALUE = "لا يوجد إشاري";
  var NO_SEQUENCE_VALUE = "لا يوجد رقم تسلسلي";

  function isSpecialReferenceChecked() {
    var emailCb = el("referenceIsEmail");
    var noneCb = el("referenceNone");
    return Boolean((emailCb && emailCb.checked) || (noneCb && noneCb.checked));
  }

  function applyReferenceSpecialState(mode, options) {
    var refInput = el("reference");
    var emailCb = el("referenceIsEmail");
    var noneCb = el("referenceNone");
    var activeMode = mode === "email" || mode === "none" ? mode : "";
    if (emailCb) emailCb.checked = activeMode === "email";
    if (noneCb) noneCb.checked = activeMode === "none";
    if (!refInput) return;
    if (activeMode === "email" || activeMode === "none") {
      refInput.value = activeMode === "email" ? EMAIL_REFERENCE_VALUE : NO_REFERENCE_VALUE;
      refInput.readOnly = true;
      refInput.classList.add("is-email-locked");
      hideReferenceSuggestions();
      hideReferenceWarning();
    } else {
      refInput.readOnly = false;
      refInput.classList.remove("is-email-locked");
      var cur = refInput.value.trim();
      if (options && options.clearIfSpecial && (cur === EMAIL_REFERENCE_VALUE || cur === NO_REFERENCE_VALUE)) {
        refInput.value = "";
      }
      if (options && options.focus) {
        refInput.focus();
      }
    }
  }

  function applySequenceNoneState(isNone, options) {
    var seqInput = el("sequenceNumber");
    var cb = el("sequenceNone");
    if (cb) cb.checked = Boolean(isNone);
    if (!seqInput) return;
    if (isNone) {
      seqInput.value = NO_SEQUENCE_VALUE;
      seqInput.readOnly = true;
      seqInput.classList.add("is-email-locked");
    } else {
      seqInput.readOnly = false;
      seqInput.classList.remove("is-email-locked");
      if (options && options.clearIfNone && seqInput.value.trim() === NO_SEQUENCE_VALUE) {
        seqInput.value = "";
      }
      if (options && options.focus) {
        seqInput.focus();
      }
    }
  }

  function getSelectedDocumentYear() {
    var dateInput = el("date");
    var raw = dateInput ? String(dateInput.value || "").trim() : "";
    var isoMatch = raw.match(/^(\d{4})-\d{2}-\d{2}$/);
    if (isoMatch) return parseInt(isoMatch[1], 10);
    var dmyMatch = raw.match(/^\d{1,2}\/\d{1,2}\/(\d{4})$/);
    if (dmyMatch) return parseInt(dmyMatch[1], 10);
    return new Date().getFullYear();
  }

  function applyReferenceEmailState(isEmail, options) {
    applyReferenceSpecialState(isEmail ? "email" : "", {
      clearIfSpecial: Boolean(options && options.clearIfEmail),
      focus: Boolean(options && options.focus)
    });
  }

  var referenceHintSeq = 0;
  async function lookupReferenceHints(rawValue) {
    if (isSpecialReferenceChecked()) {
      hideReferenceSuggestions();
      hideReferenceWarning();
      return;
    }
    var val = String(rawValue || "").trim();
    var docType = el("documentType") ? el("documentType").value : state.documentType;
    var isOtherGroup = isOtherGroupType(docType);
    if (!val || isOtherGroup) {
      hideReferenceSuggestions();
      hideReferenceWarning();
      return;
    }
    var seq = ++referenceHintSeq;
    try {
      var data = await api.get("/documents/reference-hints", {
        q: val,
        excludeId: state.editingDocumentId || undefined,
        year: getSelectedDocumentYear()
      });
      if (seq !== referenceHintSeq) return;
      var hints = Array.isArray(data && data.hints) ? data.hints : [];
      var exact = data && data.exactNormalizedMatch ? data.exactNormalizedMatch : null;

      var warn = el("referenceSimilarityWarning");
      if (warn) {
        if (exact) {
          warn.textContent = _t("ref_similarity_warning", {
            ref: exact.reference,
            title: exact.title || "—",
            date: exact.date ? formatDate(exact.date) : "—"
          });
          warn.setAttribute("data-ref-doc-id", exact.id);
          warn.classList.add("is-clickable");
          warn.hidden = false;
        } else {
          hideReferenceWarning();
        }
      }

      var box = el("referenceSuggestions");
      if (box) {
        if (!hints.length) {
          hideReferenceSuggestions();
        } else {
          box.innerHTML =
            '<div class="ref-suggestions-head">' + escapeHTML(_t("ref_suggestions_header")) + "</div>" +
            hints.map(function (h) {
              return (
                '<button type="button" class="ref-suggestion-item ref-suggestion-btn' + (h.exactNormalized ? " is-exact-norm" : "") + '" data-ref-doc-id="' + escapeHTML(h.id) + '">' +
                '<div class="ref-suggestion-top">' +
                '<span class="ref-suggestion-code">' + escapeHTML(h.reference) + "</span>" +
                '<span class="ref-suggestion-meta">' + escapeHTML(getTypeLabel(h.type) + " — " + (h.date ? formatDate(h.date) : "—")) + "</span>" +
                "</div>" +
                '<div class="ref-suggestion-title">' + escapeHTML(h.title || "—") + "</div>" +
                "</button>"
              );
            }).join("");
          box.hidden = false;
        }
      }
    } catch (_) {
      if (seq === referenceHintSeq) {
        hideReferenceSuggestions();
        hideReferenceWarning();
      }
    }
  }

  function closeDocumentModal() {
    if (state.uploadingAttachments) {
      toast("انتظر انتهاء رفع المرفقات قبل إغلاق النافذة.", "error");
      return;
    }
    hideReferenceSuggestions();
    hideReferenceWarning();
    hideModal("documentModal");
  }

  function showFormError(id, message) {
    var node = el(id);
    if (!message) {
      node.hidden = true;
      node.textContent = "";
      return;
    }
    node.hidden = false;
    node.textContent = message;
  }

  function errorMessage(error) {
    if (error && error.issues && error.issues.length > 0) {
      var issues = error.issues
        .slice(0, 3)
        .map(function (issue) {
          return (issue.field ? issue.field + ": " : "") + issue.message;
        })
        .join(" — ");
      return (error.message || "البيانات المرسلة غير صالحة.") + " (" + issues + ")";
    }
    return (error && error.message) || "حدث خطأ غير متوقع. حاول مرة أخرى.";
  }

  function renderPager(container, view, onChange) {
    var totalPages = Math.max(1, Math.ceil(view.total / view.pageSize));
    if (view.total === 0) {
      container.innerHTML = "";
      return;
    }
    var infoText = _t("pager_info", { page: view.page, totalPages: totalPages, total: view.total });
    container.innerHTML =
      '<button type="button" class="small-button" data-pager="prev"' +
      (view.page <= 1 ? " disabled" : "") +
      ">" + escapeHTML(_t("pager_prev")) + "</button>" +
      '<span class="pager-info">' +
      escapeHTML(infoText) +
      "</span>" +
      '<button type="button" class="small-button" data-pager="next"' +
      (view.page >= totalPages ? " disabled" : "") +
      ">" + escapeHTML(_t("pager_next")) + "</button>";
    container.querySelectorAll("[data-pager]").forEach(function (button) {
      button.addEventListener("click", function () {
        onChange(button.dataset.pager === "next" ? 1 : -1);
      });
    });
  }

  /* ========================================================================
     نوافذ التأكيد والإدخال
     ======================================================================== */
  var promptResolver = null;
  var confirmResolver = null;

  function askText(options) {
    return new Promise(function (resolve) {
      promptResolver = resolve;
      el("promptTitle").textContent = options.title;
      el("promptLabel").textContent = options.label;
      var input = el("promptInput");
      input.type = options.type || "text";
      input.value = "";
      input.placeholder = options.placeholder || "";
      if (options.minLength) input.minLength = options.minLength;
      else input.removeAttribute("minlength");
      if (options.maxLength) input.maxLength = options.maxLength;
      else input.removeAttribute("maxlength");
      showFormError("promptError", "");
      showModal("promptModal");
      input.focus();
    });
  }

  function resolvePrompt(value, error) {
    if (!promptResolver) return;
    if (error) {
      showFormError("promptError", error);
      return;
    }
    hideModal("promptModal");
    var resolver = promptResolver;
    promptResolver = null;
    resolver(value);
  }

  function confirmDialog(message, confirmLabel) {
    return new Promise(function (resolve) {
      confirmResolver = resolve;
      el("confirmMessage").textContent = message;
      el("confirmOk").textContent = confirmLabel || _t("confirm");
      el("confirmCancel").textContent = _t("cancel");
      showModal("confirmModal");
    });
  }

  function resolveConfirm(value) {
    if (!confirmResolver) return;
    hideModal("confirmModal");
    var resolver = confirmResolver;
    confirmResolver = null;
    resolver(value);
  }

  /* ========================================================================
     المصادقة
     ======================================================================== */
  function showLogin() {
    el("loginScreen").classList.remove("is-hidden");
    if (el("setupScreen")) el("setupScreen").classList.add("is-hidden");
    el("app").hidden = true;
  }

  function showSetup() {
    el("loginScreen").classList.add("is-hidden");
    if (el("setupScreen")) el("setupScreen").classList.remove("is-hidden");
    el("app").hidden = true;
  }

  function showApp() {
    el("loginScreen").classList.add("is-hidden");
    if (el("setupScreen")) el("setupScreen").classList.add("is-hidden");
    el("app").hidden = false;
  }

  function applyRoleUI() {
    var admin = isAdmin();
    var blocked = isDepartmentBlocked();
    var canCreate = hasPermission("create");
    document.querySelectorAll(".admin-only").forEach(function (node) {
      node.classList.toggle("is-hidden", !admin);
    });
    var deptPerms = ["incoming", "outgoing"].concat(OTHER_GROUP_TYPES);
    deptPerms.forEach(function (perm) {
      var allowed = hasDepartmentPermission(perm);
      document.querySelectorAll(".dept-perm-" + perm).forEach(function (node) {
        node.classList.toggle("is-hidden", !allowed);
      });
    });
    var anyOtherAllowed = hasAnyOtherPermission();
    document.querySelectorAll(".dept-perm-any-other").forEach(function (node) {
      node.classList.toggle("is-hidden", !anyOtherAllowed);
    });
    var supportPanel = el("supportTicketsPanel");
    if (supportPanel) {
      var ticketsVisible = admin || Boolean(state.systemSettings && state.systemSettings.supportTicketsEnabled);
      supportPanel.classList.toggle("is-hidden", !ticketsVisible);
    }
    var sidebarVersion = el("sidebarVersion");
    if (sidebarVersion) {
      sidebarVersion.textContent = admin ? "v" + CURRENT_APP_VERSION : "v1.0";
    }
    document.querySelectorAll("[data-requires-department]").forEach(function (node) {
      node.disabled = blocked;
      node.title = blocked ? departmentAccessMessage() : "";
    });

    var createBtns = ["addIncomingButton", "addOutgoingButton", "addOtherButton"];
    createBtns.forEach(function (btnId) {
      var node = el(btnId);
      if (node) {
        node.style.display = canCreate ? "" : "none";
      }
    });
    document.querySelectorAll("[data-quick-add]").forEach(function (card) {
      var qType = card.dataset.quickAdd;
      var permitted = hasDepartmentPermission(qType);
      card.classList.toggle("is-hidden", !permitted || !canCreate);
    });

    el("userName").textContent = state.user.displayName;
    var roleLabel = getRoleLabel(state.user.role);
    if (state.user.role === "employee" && currentDepartmentName()) {
      roleLabel += " — " + currentDepartmentName();
    }
    el("userRoleLabel").textContent = roleLabel;
    var firstLetter = state.user.displayName.trim().charAt(0);
    el("userAvatar").textContent = firstLetter || _t("unknown");

    var dashboardGreeting = el("dashboardGreeting");
    if (dashboardGreeting) {
      var name = (state.user && (state.user.displayName || state.user.username))
        ? (state.user.displayName || state.user.username).trim()
        : "";
      dashboardGreeting.textContent = name
        ? (window.I18N && window.I18N.getLanguage() === "en"
            ? 'Welcome "' + name + '" to the Electronic Archive'
            : 'مرحبا بك "' + name + '" في الأرشيف الإلكتروني')
        : _t("dashboard_greeting");
    }

    var notice = el("departmentAccessNotice");
    var message = departmentAccessMessage();
    notice.hidden = !message;
    el("departmentAccessNoticeText").textContent = message;
  }

  async function loadSession() {
    var session = await api.get("/auth/session");
    api.setCsrfToken(session.csrfToken);
    state.user = session.user;
    resetViews();
    showApp();
    applyRoleUI();
    showPage("dashboard");
    loadActiveFileTypes();
    loadSystemSettings();
    checkForUpdates();
    fetchNotifications();
  }

  /**
   * يعيد قراءة حالة الموظف (الدور/التفعيل/الإدارة) من الخادم قبل تحميل أي
   * بيانات تشغيلية. قد يغيّر المدير إدارة الموظف أو حالتها أثناء جلسته،
   * فلا يجوز الاعتماد على نسخة تسجيل الدخول القديمة في الواجهة.
   */
  async function refreshSession() {
    try {
      var session = await api.get("/auth/session");
      api.setCsrfToken(session.csrfToken);
      state.user = session.user;
      applyRoleUI();
      return true;
    } catch (error) {
      return false;
    }
  }

  async function doSetupAdmin(event) {
    event.preventDefault();
    var button = el("setupSubmit");
    var message = el("setupMessage");
    message.textContent = "";

    var password = el("setupPassword").value;
    var confirmPassword = el("setupConfirmPassword").value;
    if (password !== confirmPassword) {
      message.textContent = "كلمتا المرور غير متطابقتين.";
      return;
    }

    setBusy(button, true, "جارٍ إنشاء الحساب…");
    try {
      var empNum = el("setupEmployeeNumber").value.trim();
      var payload = {
        username: el("setupUsername").value.trim(),
        displayName: el("setupDisplayName").value.trim(),
        password: password
      };
      if (empNum) payload.employeeNumber = empNum;

      var result = await api.post("/auth/setup-admin", payload);
      api.setCsrfToken(result.csrfToken);
      state.user = result.user;
      resetViews();
      el("setupPassword").value = "";
      el("setupConfirmPassword").value = "";
      showApp();
      applyRoleUI();
      showPage("dashboard");
      loadActiveFileTypes();
      loadSystemSettings();
      checkForUpdates();
      fetchNotifications();
      startBackgroundPollers();
      toast("تم إنشاء حساب المدير الأول بنجاح. مرحباً " + result.user.displayName + "!");
    } catch (error) {
      message.textContent = errorMessage(error);
    } finally {
      setBusy(button, false);
    }
  }

  async function doLogin(event) {
    event.preventDefault();
    var button = el("loginSubmit");
    var message = el("loginMessage");
    message.textContent = "";
    setBusy(button, true, "جارٍ تسجيل الدخول…");
    try {
      var result = await api.post("/auth/login", {
        identifier: el("loginUsername").value.trim(),
        password: el("loginPassword").value
      });
      api.setCsrfToken(result.csrfToken);
      state.user = result.user;
      resetViews();
      el("loginPassword").value = "";
      showApp();
      applyRoleUI();
      showPage("dashboard");
      loadActiveFileTypes();
      loadSystemSettings();
      checkForUpdates();
      fetchNotifications();
      startBackgroundPollers();
      toast("مرحباً " + result.user.displayName + "، تم تسجيل الدخول.");
    } catch (error) {
      message.textContent = errorMessage(error);
    } finally {
      setBusy(button, false);
    }
  }

  async function doLogout() {
    try {
      await api.post("/auth/logout");
    } catch (error) {
      /* حتى لو فشل الخروج، نعيد الواجهة إلى شاشة الدخول. */
    }
    if (notificationPollTimer) {
      clearInterval(notificationPollTimer);
      notificationPollTimer = null;
    }
    if (updateCheckTimer) {
      clearInterval(updateCheckTimer);
      updateCheckTimer = null;
    }
    state.user = null;
    state.notifications = [];
    state.seenNotificationIds = new Set();
    state.tickets = [];
    resetViews();
    state.departments = [];
    state.fileTypes = [];
    state.pendingFiles = [];
    api.setCsrfToken(null);
    el("loginPassword").value = "";
    el("loginUsername").value = "";
    var dashboardGreeting = el("dashboardGreeting");
    if (dashboardGreeting) {
      dashboardGreeting.textContent = "مرحباً بك في الأرشيف الإلكتروني";
    }
    showLogin();
    toast("تم تسجيل الخروج.");
  }

  /* ========================================================================
     الإدارات (تحميل مشترك + صفحة الإدارة)
     ======================================================================== */
  async function loadDepartmentsForSelects() {
    try {
      // المدير يحتاج الإدارات المعطّلة أيضاً عند تعديل ارتباط قديم، أما
      // الموظف فلا يعيد الخادم له إلا إدارته النشطة.
      var data = await api.get("/departments", {
        includeInactive: isAdmin() ? true : undefined
      });
      state.departments = data.items;
      fillDepartmentSelects();
    } catch (error) {
      /* الفلاتر تبقى فارغة عند تعذّر التحميل؛ لا نُفزع المستخدم برسالة. */
    }
  }

  function fillDepartmentSelects() {
    var archiveSelect = el("departmentFilter");
    var formSelect = el("department");
    if (!archiveSelect || !formSelect) return;

    if (!isAdmin()) {
      var own = null;
      if (state.user && state.user.departmentId) {
        own = {
          id: state.user.departmentId,
          name: state.user.departmentName || "إدارتي"
        };
      }
      archiveSelect.innerHTML = "";
      formSelect.innerHTML = "";
      if (own) {
        var ownFilter = document.createElement("option");
        ownFilter.value = own.id;
        ownFilter.textContent = own.name;
        archiveSelect.appendChild(ownFilter);
        var ownForm = document.createElement("option");
        ownForm.value = own.id;
        ownForm.textContent = own.name;
        formSelect.appendChild(ownForm);
        archiveSelect.value = own.id;
        formSelect.value = own.id;
      } else {
        archiveSelect.innerHTML = '<option value="">' + escapeHTML(_t("unspecified")) + '</option>';
        formSelect.innerHTML = '<option value="">' + escapeHTML(_t("unspecified")) + '</option>';
      }
      archiveSelect.disabled = true;
      formSelect.disabled = true;
      return;
    }

    var currentArchive = archiveSelect.value;
    var currentForm = formSelect.value;
    archiveSelect.disabled = false;
    formSelect.disabled = false;
    archiveSelect.innerHTML = '<option value="">' + escapeHTML(_t("all_departments")) + '</option>';
    formSelect.innerHTML = '<option value="">' + escapeHTML(_t("unspecified")) + '</option>';
    state.departments.forEach(function (department) {
      var filterOption = document.createElement("option");
      filterOption.value = department.id;
      filterOption.textContent =
        department.name + (department.isActive ? "" : " (" + _t("disabled") + ")");
      archiveSelect.appendChild(filterOption);
      formSelect.appendChild(filterOption.cloneNode(true));
    });
    archiveSelect.value = currentArchive;
    formSelect.value = currentForm;
    var usersDeptSelect = el("usersDepartmentFilter");
    if (usersDeptSelect) {
      var currentUsersDept = usersDeptSelect.value;
      usersDeptSelect.innerHTML =
        '<option value="">' + escapeHTML(_t("all_departments")) + "</option>" +
        '<option value="none">' + escapeHTML(_t("unassigned_dept")) + "</option>";
      state.departments.forEach(function (department) {
        var opt = document.createElement("option");
        opt.value = department.id;
        opt.textContent =
          department.name + (department.isActive ? "" : " (" + _t("disabled") + ")");
        usersDeptSelect.appendChild(opt);
      });
      usersDeptSelect.value = currentUsersDept;
    }
    var otherAttSelect = el("other_attachmentsDeptFilter") || el("otherAttachmentsDeptFilter");
    if (otherAttSelect) {
      var curVal = otherAttSelect.value;
      otherAttSelect.innerHTML = '<option value="">' + escapeHTML(_t("all_departments")) + '</option>';
      state.departments.forEach(function (department) {
        var opt = document.createElement("option");
        opt.value = department.id;
        opt.textContent = department.name + (department.isActive ? "" : " (" + _t("disabled") + ")");
        otherAttSelect.appendChild(opt);
      });
      otherAttSelect.value = curVal;
    }
  }

  async function loadDepartmentListPage() {
    var container = el("departmentList");
    var includeInactive = isAdmin() && el("includeInactiveDepartments").checked;
    renderLoading(container, _t("loading"));
    try {
      var data = await api.get("/departments", {
        includeInactive: includeInactive || undefined
      });
      state.departments = data.items;
      fillDepartmentSelects();
      renderDepartmentList(data.items);
    } catch (error) {
      renderError(container, errorMessage(error));
    }
  }

  function renderDepartmentList(items) {
    var container = el("departmentList");
    if (!items.length) {
      renderEmpty(container, _t("no_departments"));
      return;
    }
    container.innerHTML = items
      .map(function (department) {
        var actions = "";
        if (isAdmin()) {
          var toggleText = department.isActive
            ? (window.I18N && window.I18N.getLanguage() === "en" ? "Disable" : "تعطيل")
            : (window.I18N && window.I18N.getLanguage() === "en" ? "Enable" : "تفعيل");
          actions =
            '<button type="button" class="small-button" data-dept-action="rename" data-id="' +
            escapeHTML(department.id) +
            '">' + escapeHTML(_t("edit")) + '</button>' +
            '<button type="button" class="small-button" data-dept-action="toggle" data-id="' +
            escapeHTML(department.id) +
            '">' +
            escapeHTML(toggleText) +
            "</button>" +
            '<button type="button" class="small-button delete-button" data-dept-action="delete" data-id="' +
            escapeHTML(department.id) +
            '">' + escapeHTML(_t("delete")) + '</button>';
        }
        var countLabel = window.I18N && window.I18N.getLanguage() === "en" ? "Documents: " : "عدد المعاملات: ";
        return (
          '<div class="department-item">' +
          '<div class="department-meta">' +
          "<strong>" +
          escapeHTML(department.name) +
          "</strong>" +
          "<small>" + countLabel +
          escapeHTML(department.documentCount) +
          "</small>" +
          (department.isActive
            ? ""
            : ' <span class="badge badge-inactive">' + escapeHTML(_t("disabled")) + '</span>') +
          "</div>" +
          '<div class="action-buttons">' +
          actions +
          "</div>" +
          "</div>"
        );
      })
      .join("");
  }

  function openDepartmentModal(department) {
    if (!el("departmentModal")) return;
    showFormError("deptModalError", "");
    var isEdit = Boolean(department && department.id);
    if (el("deptModalTitle")) {
      el("deptModalTitle").textContent = _t(isEdit ? "dept_modal_edit" : "dept_modal_add");
    }
    el("deptModalId").value = isEdit ? department.id : "";
    el("deptModalName").value = isEdit ? (department.name || "") : "";
    var deptPerms = isEdit && Array.isArray(department.permissions) ? department.permissions : null;
    document.querySelectorAll("[data-dept-modal-perm]").forEach(function (input) {
      var key = input.dataset.deptModalPerm;
      // في وضع الإضافة الجديدة: تُفعَّل كافة الصلاحيات افتراضياً ليعدّلها المدير قبل الحفظ مباشرة.
      input.checked = isEdit ? (deptPerms ? deptPerms.indexOf(key) !== -1 : false) : true;
    });
    showModal("departmentModal");
    el("deptModalName").focus();
  }

  async function submitDepartmentEditForm(event) {
    event.preventDefault();
    var deptId = el("deptModalId").value;
    var name = el("deptModalName").value.trim();
    if (!name) {
      showFormError("deptModalError", "اسم الإدارة مطلوب.");
      return;
    }
    var permissions = [];
    document.querySelectorAll("[data-dept-modal-perm]").forEach(function (input) {
      if (input.checked && input.dataset.deptModalPerm) {
        permissions.push(input.dataset.deptModalPerm);
      }
    });
    var btn = el("saveDepartmentButton");
    setBusy(btn, true, _t("saving"));
    try {
      if (deptId) {
        await api.patch("/departments/" + deptId, { name: name, permissions: permissions });
        toast(_t("dept_perm_saved") || "تم تحديث بيانات وصلاحيات الإدارة بنجاح.");
      } else {
        await api.post("/departments", { name: name, permissions: permissions });
        toast(_t("dept_added_success") || "تمت إضافة الإدارة بنجاح.");
      }
      hideModal("departmentModal");
      loadDepartmentListPage();
    } catch (error) {
      showFormError("deptModalError", errorMessage(error));
    } finally {
      setBusy(btn, false);
    }
  }

  async function handleDepartmentAction(button) {
    var id = button.dataset.id;
    var action = button.dataset.deptAction;
    var department = state.departments.find(function (item) {
      return item.id === id;
    });
    if (!department) return;

    if (action === "rename") {
      openDepartmentModal(department);
      return;
    }

    if (action === "toggle") {
      try {
        await api.patch("/departments/" + id, { isActive: !department.isActive });
        toast(department.isActive ? "تم تعطيل الإدارة." : "تم تفعيل الإدارة.");
        loadDepartmentListPage();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
      return;
    }

    if (action === "delete") {
      var confirmed = await confirmDialog(
        "هل تريد حذف الإدارة «" + department.name + "»؟ لا يمكن الحذف إذا كانت مرتبطة بمعاملات."
      );
      if (!confirmed) return;
      try {
        await api.del("/departments/" + id);
        toast("تم حذف الإدارة.");
        loadDepartmentListPage();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    }
  }

  /* ========================================================================
     الجداول والتقارير
     ======================================================================== */
  function getDocColumns(isOtherAttachments) {
    var selectHeader = '<input type="checkbox" id="selectAllDocs" class="table-select-all" title="' + escapeHTML(_t("select_all") || "تحديد الكل") + '" aria-label="' + escapeHTML(_t("select_all") || "تحديد الكل") + '" />';
    if (isOtherAttachments) {
      return [
        selectHeader,
        _t("col_attachment_name") || "اسم المرفق / المستند",
        _t("field_created_at") || "تاريخ الإضافة",
        _t("col_added_by") || "أُضيف بواسطة",
        _t("col_modified_date") || "تاريخ آخر تعديل",
        _t("col_modified_by") || "آخر تعديل بواسطة",
        _t("doc_attachments_label") || "الملف",
        _t("actions") || "الإجراءات"
      ];
    }
    return [
      selectHeader,
      _t("col_ref"),
      _t("col_seq"),
      _t("col_title"),
      _t("col_user"),
      _t("col_type"),
      _t("col_date"),
      _t("col_party"),
      _t("actions")
    ];
  }

  function updateBatchActionBar() {
    var bar = el("batchActionBar");
    if (!bar) return;
    var countEl = el("batchSelectedCount");
    var deleteBtn = el("batchDeleteBtn");
    var restoreBtn = el("batchRestoreBtn");
    var purgeBtn = el("batchPurgeBtn");
    var selectAll = el("selectAllDocs");

    var count = state.selectedDocIds ? state.selectedDocIds.size : 0;
    if (countEl) countEl.textContent = count;

    if (count > 0) {
      bar.classList.remove("is-hidden");
      var isShowingDeleted = Boolean(getView("archive").includeDeleted);
      if (isAdmin() && isShowingDeleted) {
        if (restoreBtn) restoreBtn.classList.remove("is-hidden");
        if (purgeBtn) purgeBtn.classList.remove("is-hidden");
        if (deleteBtn) deleteBtn.classList.add("is-hidden");
      } else {
        if (restoreBtn) restoreBtn.classList.add("is-hidden");
        if (purgeBtn) purgeBtn.classList.add("is-hidden");
        if (deleteBtn) deleteBtn.classList.remove("is-hidden");
      }
    } else {
      bar.classList.add("is-hidden");
    }

    if (selectAll) {
      var checkboxes = document.querySelectorAll(".doc-select-checkbox");
      if (checkboxes.length === 0) {
        selectAll.checked = false;
        selectAll.indeterminate = false;
      } else {
        var checkedCount = 0;
        checkboxes.forEach(function (cb) {
          if (cb.checked) checkedCount++;
        });
        if (checkedCount === checkboxes.length) {
          selectAll.checked = true;
          selectAll.indeterminate = false;
        } else if (checkedCount > 0) {
          selectAll.checked = false;
          selectAll.indeterminate = true;
        } else {
          selectAll.checked = false;
          selectAll.indeterminate = false;
        }
      }
    }
  }

  function renderDocuments(container, items, viewName) {
    if (!items.length) {
      renderEmpty(container, _t("no_documents"));
      updateBatchActionBar();
      return;
    }
    var admin = isAdmin();
    var isOtherAttachments = viewName === "other_attachments" || (container && container.id === "otherAttachmentsTable");
    var rows = items
      .map(function (document) {
        var deleted = Boolean(document.deletedAt);
        var actions = [];
        if (isOtherAttachments) {
          actions.push(
            '<button type="button" class="small-button" data-doc-action="view" data-id="' +
              escapeHTML(document.id) +
              '">' + escapeHTML(_t("view")) + '</button>'
          );
          if (admin || hasPermission("attach_view")) {
            actions.push(
              '<button type="button" class="small-button action-preview-btn" data-doc-action="preview" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("preview")) + '</button>'
            );
            actions.push(
              '<button type="button" class="small-button" data-doc-action="download" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("download")) + '</button>'
            );
          }
          if (!deleted && (admin || hasPermission("share"))) {
            actions.push(
              '<button type="button" class="small-button action-share-btn" data-doc-action="share" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("share")) + '</button>'
            );
          }
          if (!deleted && hasPermission("edit")) {
            actions.push(
              '<button type="button" class="small-button" data-doc-action="edit-attachment" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("edit")) + '</button>'
            );
          }
          if (admin && deleted) {
            actions.push(
              '<button type="button" class="small-button" data-doc-action="restore" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("restore")) + '</button>'
            );
            actions.push(
              '<button type="button" class="small-button delete-button" data-doc-action="purge" data-id="' +
                escapeHTML(document.id) +
                '" title="' + escapeHTML(_t("permanent_delete") || "حذف نهائي") + '">' +
                '🗑️ ' + escapeHTML(_t("permanent_delete") || "حذف نهائي") + '</button>'
            );
          } else if (!deleted && (admin || hasPermission("delete"))) {
            actions.push(
              '<button type="button" class="small-button delete-button" data-doc-action="delete" data-id="' +
                escapeHTML(document.id) +
                '">' + escapeHTML(_t("delete")) + '</button>'
            );
          }
          var isChecked = Boolean(state.selectedDocIds && state.selectedDocIds.has(document.id));
          var selectTd = '<td class="col-select"><input type="checkbox" class="doc-select-checkbox" data-id="' + escapeHTML(document.id) + '"' + (isChecked ? ' checked' : '') + ' aria-label="' + escapeHTML(_t("select_row") || "تحديد") + '" /></td>';
          return (
            "<tr" +
            (deleted ? ' class="row-deleted"' : "") +
            ">" +
            selectTd +
            "<td><strong>" +
            escapeHTML(document.title || "—") +
            "</strong>" +
            (deleted ? ' <span class="badge badge-deleted">' + escapeHTML(_t("deleted_badge")) + '</span>' : "") +
            "</td><td>" +
            escapeHTML(formatDateTime(document.createdAt)) +
            "</td><td>" +
            escapeHTML(document.createdByName || "—") +
            "</td><td>" +
            escapeHTML(formatDateTime(document.updatedAt || document.createdAt)) +
            "</td><td>" +
            escapeHTML(document.updatedByName || document.createdByName || "—") +
            "</td><td>" +
            '<span class="badge">' + (document.filesCount || 0) + '</span>' +
            '</td><td><div class="action-buttons">' +
            actions.join("") +
            "</div></td></tr>"
          );
        }
        actions.push(
          '<button type="button" class="small-button" data-doc-action="view" data-id="' +
            escapeHTML(document.id) +
            '">' + escapeHTML(_t("view")) + '</button>'
        );
        if (!deleted && (admin || hasPermission("share"))) {
          actions.push(
            '<button type="button" class="small-button action-share-btn" data-doc-action="share" data-id="' +
              escapeHTML(document.id) +
              '">' + escapeHTML(_t("share")) + '</button>'
          );
        }
        if (!deleted && hasPermission("edit")) {
          var editAction = document.type === "other_attachments" ? "edit-attachment" : "edit";
          actions.push(
            '<button type="button" class="small-button" data-doc-action="' + editAction + '" data-id="' +
              escapeHTML(document.id) +
              '">' + escapeHTML(_t("edit")) + '</button>'
          );
        }
        if (admin && deleted) {
          actions.push(
            '<button type="button" class="small-button" data-doc-action="restore" data-id="' +
              escapeHTML(document.id) +
              '">' + escapeHTML(_t("restore")) + '</button>'
          );
          actions.push(
            '<button type="button" class="small-button delete-button" data-doc-action="purge" data-id="' +
              escapeHTML(document.id) +
              '" title="' + escapeHTML(_t("permanent_delete") || "حذف نهائي") + '">' +
              '🗑️ ' + escapeHTML(_t("permanent_delete") || "حذف نهائي") + '</button>'
          );
        } else if (!deleted && (admin || hasPermission("delete"))) {
          actions.push(
            '<button type="button" class="small-button delete-button" data-doc-action="delete" data-id="' +
              escapeHTML(document.id) +
              '">' + escapeHTML(_t("delete")) + '</button>'
          );
        }
        var isChecked = Boolean(state.selectedDocIds && state.selectedDocIds.has(document.id));
        var selectTd = '<td class="col-select"><input type="checkbox" class="doc-select-checkbox" data-id="' + escapeHTML(document.id) + '"' + (isChecked ? ' checked' : '') + ' aria-label="' + escapeHTML(_t("select_row") || "تحديد") + '" /></td>';
        return (
          "<tr" +
          (deleted ? ' class="row-deleted"' : "") +
          ">" +
          selectTd +
          "<td>" +
          escapeHTML(document.reference || "—") +
          "</td><td>" +
          escapeHTML(document.sequenceNumber || "—") +
          "</td><td>" +
          escapeHTML(document.title || "—") +
          (deleted ? ' <span class="badge badge-deleted">' + escapeHTML(_t("deleted_badge")) + '</span>' : "") +
          "</td><td>" +
          escapeHTML(document.createdByName || "—") +
          "</td><td>" +
          escapeHTML(getTypeLabel(document.type)) +
          "</td><td>" +
          escapeHTML(formatDate(document.date)) +
          "</td><td>" +
          escapeHTML(document.department ? document.department.name : _t("unspecified")) +
          '</td><td><div class="action-buttons">' +
          actions.join("") +
          "</div></td></tr>"
        );
      })
      .join("");
    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      getDocColumns(isOtherAttachments).map(function (column, idx) {
        var cls = idx === 0 ? ' class="col-select"' : '';
        return '<th' + cls + '>' + column + '</th>';
      }).join("") +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>";
    updateBatchActionBar();
  }

  function documentQuery(viewName) {
    var view = getView(viewName);
    var qVal = (view && typeof view.q === "string") ? view.q : "";
    var pageVal = (view && view.page) || 1;
    var pageSizeVal = (view && view.pageSize) || 10;
    if (viewName === "incoming" || viewName === "outgoing") {
      return {
        q: qVal,
        type: viewName,
        sort: (view && view.sort) || "date",
        order: (view && view.order) || "desc",
        page: pageVal,
        pageSize: pageSizeVal
      };
    }
    if (viewName === "other") {
      var otherQuery = {
        q: qVal,
        sort: (view && view.sort) || "date",
        order: (view && view.order) || "desc",
        page: pageVal,
        pageSize: pageSizeVal
      };
      if (view && view.type) {
        otherQuery.type = view.type;
      } else {
        var allowedOtherTypes = OTHER_GROUP_TYPES.filter(function (t) {
          return hasDepartmentPermission(t);
        });
        if (hasDepartmentPermission("other")) {
          allowedOtherTypes.push("other_attachments");
        }
        otherQuery.types = allowedOtherTypes.length ? allowedOtherTypes.join(",") : "other";
      }
      return otherQuery;
    }
    if (viewName === "other_attachments") {
      return {
        q: qVal,
        type: "other_attachments",
        departmentId: isAdmin() ? (view && view.departmentId) : undefined,
        dateFrom: (view && view.dateFrom) || undefined,
        dateTo: (view && view.dateTo) || undefined,
        sort: (view && view.sort) || "createdAt",
        order: (view && view.order) || "desc",
        page: pageVal,
        pageSize: pageSizeVal
      };
    }
    if (viewName === "dashboard") {
      return {
        q: qVal,
        sort: "createdAt",
        order: "desc",
        page: pageVal,
        pageSize: (view && view.pageSize) || 8
      };
    }
    return {
      q: qVal,
      type: (view && view.type) || undefined,
      // الموظف لا يرسل departmentId إطلاقاً: الخادم يشتق النطاق من
      // department_id الحالي في قاعدة البيانات، فلا تؤثر أي حالة قديمة
      // في المتصفح ولا يمكن فرض إدارة أخرى عبر المرشِّح.
      departmentId: isAdmin() ? (view && view.departmentId) : undefined,
      sender: (view && view.sender) || undefined,
      recipient: (view && view.recipient) || undefined,
      dateFrom: (view && view.dateFrom) || undefined,
      dateTo: (view && view.dateTo) || undefined,
      sort: (view && view.sort) || "createdAt",
      order: (view && view.order) || "desc",
      deletedOnly: isAdmin() && view && view.includeDeleted ? true : undefined,
      page: pageVal,
      pageSize: pageSizeVal
    };
  }

  async function loadDocumentsView(viewName) {
    var view = getView(viewName);
    var table = el(viewName + "Table") || el("otherAttachmentsTable");
    if (!table) return;
    renderLoading(table, "جارٍ تحميل المعاملات…");
    try {
      var data = await api.get("/documents", documentQuery(viewName));
      view.total = data.total;
      view.page = data.page;
      renderDocuments(table, data.items, viewName);
      var pager = el(viewName + "Pager") || el("otherAttachmentsPager");
      if (pager) {
        renderPager(pager, view, function (delta) {
          view.page = Math.max(1, view.page + delta);
          loadDocumentsView(viewName);
        });
      }
      if (viewName === "archive") {
        var emptyTrashBtn = el("emptyTrashButton");
        if (emptyTrashBtn) {
          if (isAdmin() && view.includeDeleted) {
            emptyTrashBtn.classList.remove("is-hidden");
          } else {
            emptyTrashBtn.classList.add("is-hidden");
          }
        }
      }
    } catch (error) {
      renderError(table, errorMessage(error));
    }
  }

  async function loadDashboardStats() {
    try {
      var stats = await api.get("/stats/dashboard");
      el("incomingCount").textContent = stats.incoming;
      el("outgoingCount").textContent = stats.outgoing;
      if (el("otherCount")) el("otherCount").textContent = stats.other || 0;
      if (el("otherOnlyCount")) el("otherOnlyCount").textContent = stats.otherOnly || 0;
      if (el("internalCount")) el("internalCount").textContent = stats.internal || 0;
      if (el("minutesCount")) el("minutesCount").textContent = stats.minutes || 0;
      if (el("proposalCount")) el("proposalCount").textContent = stats.proposal || 0;
      if (el("reportCount")) el("reportCount").textContent = stats.report || 0;
      if (el("plansCount")) el("plansCount").textContent = stats.plans || 0;
      if (el("billOfQuantitiesCount")) el("billOfQuantitiesCount").textContent = stats.billOfQuantities || 0;
      if (el("finalHandoverCount")) el("finalHandoverCount").textContent = stats.finalHandover || 0;
      if (el("costsCount")) el("costsCount").textContent = stats.costs || 0;
      if (el("fieldVisitReportCount")) el("fieldVisitReportCount").textContent = stats.fieldVisitReport || 0;
      el("totalCount").textContent = stats.activeDocuments;
      el("monthCount").textContent = stats.thisMonth || 0;
    } catch (error) {
      if (isDepartmentBlocked()) {
        el("incomingCount").textContent = "0";
        el("outgoingCount").textContent = "0";
        if (el("otherCount")) el("otherCount").textContent = "0";
        if (el("otherOnlyCount")) el("otherOnlyCount").textContent = "0";
        if (el("internalCount")) el("internalCount").textContent = "0";
        if (el("minutesCount")) el("minutesCount").textContent = "0";
        if (el("proposalCount")) el("proposalCount").textContent = "0";
        if (el("reportCount")) el("reportCount").textContent = "0";
        if (el("plansCount")) el("plansCount").textContent = "0";
        if (el("billOfQuantitiesCount")) el("billOfQuantitiesCount").textContent = "0";
        if (el("finalHandoverCount")) el("finalHandoverCount").textContent = "0";
        if (el("costsCount")) el("costsCount").textContent = "0";
        if (el("fieldVisitReportCount")) el("fieldVisitReportCount").textContent = "0";
        el("totalCount").textContent = "0";
        el("monthCount").textContent = "0";
      }
    }
  }

  function formatBreakdownMonthName(monthStr) {
    var parts = String(monthStr || "").split("-");
    var monthNum = parseInt(parts[1], 10);
    var isEn = window.I18N && window.I18N.getLanguage() === "en";
    var arMonths = [
      "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
      "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"
    ];
    var enMonths = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    ];
    if (monthNum >= 1 && monthNum <= 12) {
      return (isEn ? enMonths[monthNum - 1] : arMonths[monthNum - 1]) + " (" + monthNum + ")";
    }
    return monthStr;
  }

  async function openStatsBreakdownModal() {
    var body = el("statsBreakdownBody");
    if (!body) return;
    renderLoading(body, _t("loading"));
    showModal("statsBreakdownModal");
    try {
      var data = await api.get("/stats/breakdown");
      var years = Array.isArray(data.years) ? data.years : [];
      if (!years.length) {
        renderEmpty(body, _t("stats_breakdown_empty") || "لا توجد معاملات مسجلة لعرض تفاصيلها.");
        return;
      }
      var summaryHtml =
        '<div class="stats-breakdown-summary">' +
        "<strong>" + escapeHTML(_t("stats_breakdown_total_label") || "إجمالي المعاملات النشطة") + "</strong>" +
        '<span class="stats-year-total">' + escapeHTML(String(data.total || 0)) + "</span>" +
        "</div>";
      var yearsHtml = years
        .map(function (yr) {
          var yearTitle = _t("stats_year_label", { year: yr.year });
          var yearTotal = _t("stats_transactions_count", { count: yr.total });
          var monthsHtml = (yr.months || [])
            .map(function (m) {
              return (
                '<button type="button" class="stats-month-chip" data-breakdown-month="' + escapeHTML(m.month) + '">' +
                "<span>" + escapeHTML(formatBreakdownMonthName(m.month)) + "</span>" +
                "<strong>" + escapeHTML(String(m.count)) + "</strong>" +
                "</button>"
              );
            })
            .join("");
          return (
            '<div class="stats-year-card">' +
            '<div class="stats-year-header">' +
            "<h3>" + escapeHTML(yearTitle) + "</h3>" +
            '<span class="stats-year-total">' + escapeHTML(yearTotal) + "</span>" +
            "</div>" +
            '<div class="stats-months-grid">' + monthsHtml + "</div>" +
            "</div>"
          );
        })
        .join("");
      body.innerHTML = summaryHtml + '<div class="stats-breakdown-years">' + yearsHtml + "</div>";
    } catch (error) {
      renderError(body, errorMessage(error));
    }
  }

  /* ========================================================================
     المعاملات: النموذج والتفاصيل والحذف والاستعادة
     ======================================================================== */
  function canDeleteAttachments() {
    return Boolean(isAdmin() || (hasPermission("attach_delete") && !isDepartmentBlocked()));
  }

  function canReplaceAttachments() {
    return Boolean(
      !isDepartmentBlocked() &&
        (isAdmin() ||
          (hasPermission("attach_upload") &&
            (hasPermission("attach_delete") || hasPermission("edit"))))
    );
  }

  function attachmentActions(file, options) {
    var actions = [];
    var canView = isAdmin() || hasPermission("attach_view");
    if (canView) {
      if (PREVIEWABLE_MIME_TYPES[file.mimeType]) {
        actions.push(
          '<button type="button" class="small-button" data-file-action="view" data-id="' +
            escapeHTML(file.id) +
            '" data-name="' +
            escapeHTML(file.originalName || file.filename || '') +
            '" data-mime="' +
            escapeHTML(file.mimeType || '') +
            '">' + escapeHTML(_t("view")) + '</button>'
        );
      }
      actions.push(
        '<button type="button" class="small-button" data-file-action="download" data-id="' +
          escapeHTML(file.id) +
          '">' + escapeHTML(_t("download")) + '</button>'
      );
    }
    if (options && options.inEditModal && state.editingDocumentId && canReplaceAttachments()) {
      actions.push(
        '<button type="button" class="small-button secondary-button" data-file-action="replace" data-id="' +
          escapeHTML(file.id) +
          '"' +
          (state.uploadingAttachments ? " disabled" : "") +
          '>' + escapeHTML(_t("replace_file")) + '</button>'
      );
    }
    if (canDeleteAttachments()) {
      actions.push(
        '<button type="button" class="small-button delete-button" data-file-action="delete" data-id="' +
          escapeHTML(file.id) +
          '"' +
          (state.uploadingAttachments ? " disabled" : "") +
          '>' + escapeHTML(_t("delete")) + '</button>'
      );
    }
    return actions.join("");
  }

  function populateDocumentTypeOptions(type, allowOtherSelector) {
    var select = el("documentType");
    if (!select) return;
    select.innerHTML = "";
    if (allowOtherSelector) {
      var otherGroupTypes = OTHER_GROUP_TYPES;
      var opts = otherGroupTypes
        .filter(function (t) { return hasDepartmentPermission(t) || t === type; })
        .map(function (t) {
          return '<option value="' + escapeHTML(t) + '">' + escapeHTML(getTypeLabel(t)) + "</option>";
        });
      select.innerHTML = opts.join("");
    } else {
      select.innerHTML = '<option value="' + escapeHTML(type) + '">' + escapeHTML(getTypeLabel(type)) + "</option>";
    }
    select.value = type;
  }

  function updateDeliveredToVisibility(docType) {
    var field = el("deliveredToField");
    if (!field) return;
    var show = docType === "incoming" && hasDepartmentPermission("delivered_to");
    field.hidden = !show;
  }

  function updateDocumentFormLabels(type, isEdit) {
    var isOutgoing = type === "outgoing";
    var isIncoming = type === "incoming";
    var isOther = type === "other";
    var isInternal = type === "internal";
    var isOtherAttachments = type === "other_attachments";
    var isMinutes = type === "minutes";
    var isProposal = type === "proposal";
    var isReport = type === "report";
    var isOtherGroup = isOtherGroupType(type);
    var admin = isAdmin();

    if (isEdit) {
      el("formTitle").textContent = _t("edit_doc_title");
    } else if (isOutgoing) {
      el("formTitle").textContent = _t("create_outgoing_title");
    } else if (isIncoming) {
      el("formTitle").textContent = _t("create_incoming_title");
    } else if (isOtherAttachments) {
      el("formTitle").textContent = _t("create_other_attachments_title");
    } else if (isInternal) {
      el("formTitle").textContent = _t("create_internal_title");
    } else if (isMinutes) {
      el("formTitle").textContent = _t("create_minutes_title");
    } else if (isProposal) {
      el("formTitle").textContent = _t("create_proposal_title");
    } else if (isReport) {
      el("formTitle").textContent = _t("create_report_title");
    } else if (type === "plans") {
      el("formTitle").textContent = _t("create_plans_title");
    } else if (type === "bill_of_quantities") {
      el("formTitle").textContent = _t("create_bill_of_quantities_title");
    } else if (type === "final_handover") {
      el("formTitle").textContent = _t("create_final_handover_title");
    } else if (type === "costs") {
      el("formTitle").textContent = _t("create_costs_title");
    } else if (type === "field_visit_report") {
      el("formTitle").textContent = _t("create_field_visit_report_title");
    } else {
      el("formTitle").textContent = _t("create_other_title");
    }

    // إخفاء حقول المراسلات الرسمية عند اختيار أي نوع من "مستندات أخرى" والاقتصار على الحقول الـ 4
    if (el("referenceFieldGroup")) el("referenceFieldGroup").hidden = isOtherGroup;
    if (el("sequenceNumberFieldGroup")) el("sequenceNumberFieldGroup").hidden = isOtherGroup;
    if (el("senderFieldGroup")) el("senderFieldGroup").hidden = isOtherGroup;
    if (el("recipientFieldGroup")) el("recipientFieldGroup").hidden = isOtherGroup;
    if (isOtherGroup) {
      hideReferenceSuggestions();
      hideReferenceWarning();
    }
    updateDeliveredToVisibility(type);

    var dateLabel = document.querySelector('label[for="date"]');
    var refLabel = document.querySelector('label[for="reference"]');
    var titleLabel = document.querySelector('label[for="title"]');
    var notesLabel = document.querySelector('label[for="notes"]');
    var attachmentsHeading = el("attachmentsHeading");

    var dateText = _t("doc_date_label");
    var titleText = _t("doc_title_label");
    if (isOther || isOtherAttachments) {
      titleText = _t("doc_title_other_label");
    } else if (isInternal) {
      dateText = _t("doc_date_internal_label");
      titleText = _t("doc_title_internal_label");
    } else if (isMinutes) {
      dateText = _t("doc_date_minutes_label");
      titleText = _t("doc_title_minutes_label");
    } else if (isProposal) {
      dateText = _t("doc_date_proposal_label");
      titleText = _t("doc_title_proposal_label");
    } else if (isReport) {
      dateText = _t("doc_date_report_label");
      titleText = _t("doc_title_report_label");
    } else if (type === "plans") {
      dateText = _t("doc_date_plans_label");
      titleText = _t("doc_title_plans_label");
    } else if (type === "bill_of_quantities") {
      dateText = _t("doc_date_bill_of_quantities_label");
      titleText = _t("doc_title_bill_of_quantities_label");
    } else if (type === "final_handover") {
      dateText = _t("doc_date_final_handover_label");
      titleText = _t("doc_title_final_handover_label");
    } else if (type === "costs") {
      dateText = _t("doc_date_costs_label");
      titleText = _t("doc_title_costs_label");
    } else if (type === "field_visit_report") {
      dateText = _t("doc_date_field_visit_report_label");
      titleText = _t("doc_title_field_visit_report_label");
    }

    setFieldLabel(dateLabel, dateText);
    el("date").setAttribute("required", "required");

    setFieldLabel(titleLabel, titleText);
    el("title").setAttribute("required", "required");
    el("title").placeholder = _t("doc_title_placeholder");

    if (isOtherGroup) {
      setFieldLabel(refLabel, _t("doc_ref_label_optional"));
      el("reference").removeAttribute("required");
      applyReferenceEmailState(false);
    } else if (admin) {
      setFieldLabel(refLabel, _t("doc_ref_label_optional"));
      el("reference").removeAttribute("required");
      el("reference").placeholder = _t("doc_ref_placeholder_optional");
    } else {
      setFieldLabel(refLabel, _t("doc_ref_label"));
      el("reference").setAttribute("required", "required");
      el("reference").placeholder = isOutgoing
        ? (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. 2026/OUT/001" : "مثال: 2026/ص/001")
        : (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. 2026/IN/001" : "مثال: 2026/و/001");
    }

    // رقم التسلسل إلزامي في الوارد والصادر للمستخدم العادي فقط؛ المدير بلا قيود
    var seqLabel = document.querySelector('label[for="sequenceNumber"]');
    if (!isOtherGroup && !admin) {
      setFieldLabel(seqLabel, _t("doc_seq_label_required"));
      if (el("sequenceNumber")) el("sequenceNumber").setAttribute("required", "required");
    } else {
      setFieldLabel(seqLabel, _t("doc_seq_label"));
      if (el("sequenceNumber")) el("sequenceNumber").removeAttribute("required");
    }

    // المرفقات إلزامية للمستخدم العادي فقط؛ المدير بلا قيود
    if (attachmentsHeading) {
      setFieldLabel(attachmentsHeading, admin ? _t("doc_attachments_label_optional") : _t("doc_attachments_label"));
    }

    // الملاحظات إلزامية لـ "مستندات أخرى" للمستخدم العادي فقط؛ المدير بلا قيود
    if (isOtherGroup && !admin) {
      setFieldLabel(notesLabel, _t("doc_notes_label_required"));
      el("notes").setAttribute("required", "required");
    } else {
      setFieldLabel(notesLabel, _t("doc_notes_label"));
      el("notes").removeAttribute("required");
    }

    el("sender").placeholder = isOutgoing
      ? (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. Libya Telecom Company" : "مثال: شركة هاتف ليبيا")
      : (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. Administrative Affairs" : "مثال: إدارة الشؤون الإدارية");
    el("recipient").placeholder = isOutgoing
      ? (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. Ministry of Communications" : "مثال: وزارة الاتصالات")
      : (window.I18N && window.I18N.getLanguage() === "en" ? "e.g. Libya Telecom Company" : "مثال: شركة هاتف ليبيا");
  }

  function updateSenderFieldState(docType, isEdit, existingSender) {
    var senderInput = el("sender");
    var editBtn = el("senderEditButton");
    if (!senderInput || !editBtn) return;

    var isOutgoing = docType === "outgoing";
    if (isOutgoing) {
      editBtn.classList.remove("is-hidden");
      editBtn.textContent = _t("edit");
      editBtn.title = _t("edit");

      if (!isEdit) {
        if (state.user && state.user.departmentName) {
          senderInput.value = state.user.departmentName;
        }
      } else if (existingSender !== undefined) {
        senderInput.value = existingSender || "";
      }
      senderInput.readOnly = true;
      senderInput.classList.add("input-locked");
    } else {
      editBtn.classList.add("is-hidden");
      senderInput.readOnly = false;
      senderInput.classList.remove("input-locked");
    }
  }

  function handleSenderUnlock() {
    var senderInput = el("sender");
    var editBtn = el("senderEditButton");
    if (!senderInput || !editBtn) return;

    senderInput.readOnly = false;
    senderInput.classList.remove("input-locked");
    editBtn.classList.add("is-hidden");
    senderInput.focus();
  }

  function clearSelectedWorkflowParent() {
    if (el("workflowLinkedParentId")) el("workflowLinkedParentId").value = "";
    if (el("workflowParentSearch")) {
      el("workflowParentSearch").value = "";
      el("workflowParentSearch").hidden = false;
    }
    if (el("workflowSelectedParentChip")) {
      el("workflowSelectedParentChip").hidden = true;
      el("workflowSelectedParentChip").innerHTML = "";
    }
    if (el("workflowParentSuggestions")) {
      el("workflowParentSuggestions").hidden = true;
      el("workflowParentSuggestions").innerHTML = "";
    }
    if (el("workflowRelationNote")) {
      el("workflowRelationNote").hidden = true;
      el("workflowRelationNote").value = "";
    }
  }

  function setSelectedWorkflowParent(item, note) {
    if (!item || !item.id) return;
    if (el("workflowLinkedParentId")) el("workflowLinkedParentId").value = item.id;
    if (el("workflowParentSearch")) {
      el("workflowParentSearch").value = "";
      el("workflowParentSearch").hidden = true;
    }
    if (el("workflowParentSuggestions")) {
      el("workflowParentSuggestions").hidden = true;
      el("workflowParentSuggestions").innerHTML = "";
    }
    var chip = el("workflowSelectedParentChip");
    if (chip) {
      var label = (item.reference ? item.reference + " — " : "") + (item.title || "—");
      chip.innerHTML =
        "<span>" + escapeHTML(getTypeLabel(item.type) + ": " + label) + "</span>" +
        '<button type="button" class="small-button" id="clearWorkflowParentBtn" aria-label="إزالة">✕</button>';
      chip.hidden = false;
      var clearBtn = el("clearWorkflowParentBtn");
      if (clearBtn) {
        clearBtn.addEventListener("click", clearSelectedWorkflowParent);
      }
    }
    if (el("workflowRelationNote")) {
      el("workflowRelationNote").hidden = false;
      if (note) el("workflowRelationNote").value = note;
    }
  }

  var workflowParentSearchSeq = 0;
  async function lookupWorkflowParentCandidates(q) {
    var box = el("workflowParentSuggestions");
    if (!box) return;
    var trimmed = String(q || "").trim();
    if (!trimmed) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    var seq = ++workflowParentSearchSeq;
    try {
      var res = await api.get("/documents/link-candidates", { q: trimmed });
      if (seq !== workflowParentSearchSeq) return;
      var items = Array.isArray(res && res.items) ? res.items : [];
      if (!items.length) {
        box.hidden = true;
        box.innerHTML = "";
        return;
      }
      box.innerHTML = items
        .map(function (item) {
          return (
            '<button type="button" class="ref-suggestion-item ref-suggestion-btn" data-wf-pick-id="' +
            escapeHTML(item.id) +
            '">' +
            '<div class="ref-suggestion-top">' +
            '<span class="ref-suggestion-code">' +
            escapeHTML(item.reference || item.sequenceNumber || getTypeLabel(item.type)) +
            "</span>" +
            '<span class="ref-suggestion-meta">' +
            escapeHTML(getTypeLabel(item.type) + " — " + (item.date ? formatDate(item.date) : "—")) +
            "</span>" +
            "</div>" +
            '<div class="ref-suggestion-title">' +
            escapeHTML(item.title || "—") +
            "</div>" +
            "</button>"
          );
        })
        .join("");
      box.querySelectorAll("[data-wf-pick-id]").forEach(function (btn, idx) {
        btn.addEventListener("click", function () {
          setSelectedWorkflowParent(items[idx]);
        });
      });
      box.hidden = false;
    } catch (_) {
      if (seq === workflowParentSearchSeq) {
        box.hidden = true;
        box.innerHTML = "";
      }
    }
  }

  async function openDocumentForm(mode, documentId, defaultType, allowAll, workflowOptions) {
    if (state.uploadingAttachments) {
      toast("انتظر انتهاء رفع المرفقات قبل فتح نافذة أخرى.", "error");
      return;
    }
    if (isDepartmentBlocked()) {
      toast(departmentAccessMessage(), "error");
      return;
    }
    var doc = null;
    if (mode === "edit" && documentId) {
      try {
        var data = await api.get("/documents/" + documentId);
        doc = data.document;
      } catch (error) {
        toast(errorMessage(error), "error");
        return;
      }
    }
    state.editingDocumentId = doc ? doc.id : null;
    var defType = defaultType || "incoming";
    if (!doc && defType === "other_attachments") {
      defType = "other";
    }
    state.documentType = doc ? doc.type : defType;
    state.existingFilesCount = doc
      ? (Array.isArray(doc.files) ? doc.files.length : (doc.filesCount || 0))
      : 0;
    state.pendingFiles = [];
    state.pendingCounter = 0;
    state.uploadingAttachments = false;
    var form = el("documentForm");
    form.reset();
    hideReferenceSuggestions();
    hideReferenceWarning();
    clearSelectedWorkflowParent();
    if (el("workflowParentFieldGroup")) {
      el("workflowParentFieldGroup").hidden = Boolean(doc);
    }
    if (!doc && workflowOptions && workflowOptions.linkedParent) {
      setSelectedWorkflowParent(workflowOptions.linkedParent, workflowOptions.relationNote || "");
    }
    var showTypeSelector = !doc && Boolean(allowAll);
    if (el("documentTypeField")) {
      el("documentTypeField").hidden = !showTypeSelector;
    }
    populateDocumentTypeOptions(state.documentType, showTypeSelector);
    showFormError("documentFormError", "");
    await loadDepartmentsForSelects();

    updateDocumentFormLabels(state.documentType, Boolean(doc));
    var existingRef = doc ? (doc.reference || "") : "";
    var trimmedRef = existingRef.trim();
    el("reference").value = existingRef;
    var refMode = trimmedRef === EMAIL_REFERENCE_VALUE
      ? "email"
      : trimmedRef === NO_REFERENCE_VALUE
        ? "none"
        : "";
    applyReferenceSpecialState(refMode);
    var existingSeq = doc && doc.sequenceNumber ? doc.sequenceNumber : "";
    el("sequenceNumber").value = existingSeq;
    applySequenceNoneState(existingSeq.trim() === NO_SEQUENCE_VALUE);
    el("title").value = doc ? (doc.title || "") : "";
    el("date").value = doc ? (doc.date || "") : todayString();
    el("sender").value = doc ? (doc.sender || "") : "";
    updateSenderFieldState(state.documentType, Boolean(doc), doc ? doc.sender : undefined);
    el("recipient").value = doc ? doc.recipient : "";
    if (el("deliveredTo")) {
      el("deliveredTo").value = doc && doc.deliveredTo ? doc.deliveredTo : "";
    }
    el("department").value = doc && doc.department
      ? doc.department.id
      : isAdmin()
        ? ""
        : state.user && state.user.departmentId
          ? state.user.departmentId
          : "";
    el("notes").value = doc ? doc.notes : "";

    var attachmentsSection = el("attachmentsSection");
    var attachmentInput = el("attachmentInput");
    var attachmentHint = el("attachmentHint");
    var canAttachUpload = isAdmin() || hasPermission("attach_upload");
    var canAttachView = isAdmin() || hasPermission("attach_view");
    var uploadBox = attachmentsSection ? attachmentsSection.querySelector(".attachment-upload") : null;
    if (uploadBox) uploadBox.style.display = canAttachUpload ? "" : "none";
    if (attachmentHint) attachmentHint.style.display = canAttachUpload ? "" : "none";
    attachmentInput.value = "";
    attachmentInput.disabled = !canAttachUpload;
    if (el("chooseFilesButton")) el("chooseFilesButton").disabled = !canAttachUpload;
    if (el("scanAttachmentBtn")) el("scanAttachmentBtn").disabled = !canAttachUpload;
    attachmentsSection.hidden = false;
    if (doc) {
      updateUploadHints();
      if (canAttachView) {
        await refreshAttachmentList(doc.id);
      } else {
        renderEmpty(el("attachmentList"), window.I18N && window.I18N.getLanguage() === "en" ? "You do not have permission to view attachments." : "ليس لديك صلاحية عرض المرفقات.");
      }
    } else {
      // وضع الإنشاء: يختار المستخدم الملفات الآن وتُرفع تلقائياً بعد حفظ المراسلة.
      updateUploadHints();
      renderEmpty(el("attachmentList"), _t("no_saved_attachments"));
    }
    renderPendingAttachments();
    showModal("documentModal");
    if (el("referenceFieldGroup") && !el("referenceFieldGroup").hidden) {
      el("reference").focus();
    } else {
      el("title").focus();
    }
  }

  async function refreshAttachmentList(documentId) {
    var container = el("attachmentList");
    renderLoading(container, "جارٍ تحميل المرفقات…");
    try {
      var data = await api.get("/documents/" + documentId);
      var files = data.document.files || [];
      state.existingFilesCount = files.length;
      renderAttachmentList(files);
    } catch (error) {
      renderError(container, errorMessage(error));
    }
  }

  function renderAttachmentList(files) {
    var container = el("attachmentList");
    if (!files.length) {
      renderEmpty(container, _t("no_attachments"));
      return;
    }
    container.innerHTML = files
      .map(function (file) {
        return (
          '<div class="attachment-item">' +
          '<div class="attachment-meta"><strong>' +
          escapeHTML(file.originalName) +
          "</strong><small>" +
          escapeHTML(formatBytes(file.sizeBytes)) +
          " — " +
          escapeHTML(formatDateTime(file.createdAt)) +
          (file.uploadedByName
            ? " — بواسطة " + escapeHTML(file.uploadedByName)
            : "") +
          "</small></div>" +
          '<div class="action-buttons">' +
          attachmentActions(file, { inEditModal: Boolean(state.editingDocumentId) }) +
          "</div></div>"
        );
      })
      .join("");
  }

  function isPreviewableFile(file) {
    if (!file) return false;
    if (file.type && PREVIEWABLE_MIME_TYPES[file.type]) return true;
    var name = (file.name || "").toLowerCase();
    return (
      name.endsWith(".pdf") ||
      name.endsWith(".png") ||
      name.endsWith(".jpg") ||
      name.endsWith(".jpeg") ||
      name.endsWith(".webp") ||
      name.endsWith(".gif") ||
      name.endsWith(".bmp")
    );
  }

  function isImageAttachment(mime, name) {
    if (mime && mime.toLowerCase().startsWith("image/")) return true;
    var n = (name || "").toLowerCase();
    return (
      n.endsWith(".png") ||
      n.endsWith(".jpg") ||
      n.endsWith(".jpeg") ||
      n.endsWith(".webp") ||
      n.endsWith(".gif") ||
      n.endsWith(".bmp") ||
      n.endsWith(".svg")
    );
  }

  var currentPreviewObjectUrl = null;

  function closePreviewModal() {
    hideModal("previewModal");
    var body = el("previewModalBody");
    if (body) body.innerHTML = "";
    var modalBox = document.querySelector("#previewModal .preview-modal-box");
    if (modalBox) modalBox.classList.remove("is-maximized");
    var maxBtn = el("previewMaximizeBtn");
    if (maxBtn) maxBtn.textContent = "⛶ تكبير النافذة";
    var zoomBtn = el("previewZoomToggleBtn");
    if (zoomBtn) {
      zoomBtn.style.display = "none";
      zoomBtn.textContent = "🔍 الحجم الأصلي";
    }
    var dlBtn = el("previewDownloadBtn");
    if (dlBtn) dlBtn.style.display = "none";
    var printBtn = el("previewPrintBtn");
    if (printBtn) printBtn.style.display = "none";
    document.body.classList.remove("is-printing-preview-image");
    currentPreviewIsImage = false;
    currentPreviewUrl = null;
    if (currentPreviewObjectUrl) {
      try {
        URL.revokeObjectURL(currentPreviewObjectUrl);
      } catch (_) {}
      currentPreviewObjectUrl = null;
    }
  }

  var currentPreviewIsImage = false;
  var currentPreviewUrl = null;

  function printCurrentPreview() {
    if (!currentPreviewUrl) return;
    if (currentPreviewIsImage) {
      var cleanup = function () {
        document.body.classList.remove("is-printing-preview-image");
        window.removeEventListener("afterprint", cleanup);
      };
      document.body.classList.add("is-printing-preview-image");
      window.addEventListener("afterprint", cleanup);
      try {
        window.print();
      } catch (_) {
        cleanup();
        toast(_t("preview_print_failed"), "error");
      }
      return;
    }
    var iframe = document.querySelector("#previewModalBody .preview-frame");
    try {
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        return;
      }
    } catch (_) {}
    var win = window.open(currentPreviewUrl, "_blank", "noopener");
    if (!win) {
      toast(_t("preview_print_failed"), "error");
    }
  }

  function openPreviewModal(title, url, isImage) {
    el("previewModalTitle").textContent = title ? ("معاينة: " + title) : "معاينة المرفق";
    var body = el("previewModalBody");
    body.innerHTML = "";
    currentPreviewIsImage = Boolean(isImage);
    currentPreviewUrl = url || null;

    var modalBox = document.querySelector("#previewModal .preview-modal-box");
    if (modalBox) modalBox.classList.remove("is-maximized");
    var maxBtn = el("previewMaximizeBtn");
    if (maxBtn) maxBtn.textContent = "⛶ تكبير النافذة";

    var zoomBtn = el("previewZoomToggleBtn");
    var dlBtn = el("previewDownloadBtn");
    var printBtn = el("previewPrintBtn");
    if (dlBtn) {
      dlBtn.href = url;
      dlBtn.download = title || "attachment";
      dlBtn.style.display = "inline-flex";
    }
    if (printBtn) {
      printBtn.style.display = url ? "inline-flex" : "none";
    }

    if (isImage) {
      if (zoomBtn) {
        zoomBtn.style.display = "inline-flex";
        zoomBtn.textContent = "🔍 الحجم الأصلي";
      }
      var img = document.createElement("img");
      img.className = "preview-img";
      img.alt = title || "معاينة المرفق";
      img.src = url;
      img.title = "انقر للتكبير أو استعادة الحجم";

      var toggleZoom = function () {
        var zoomed = img.classList.toggle("is-zoomed");
        if (zoomBtn) {
          zoomBtn.textContent = zoomed ? "🔍 ملاءمة الشاشة" : "🔍 الحجم الأصلي";
        }
      };

      img.addEventListener("click", toggleZoom);
      if (zoomBtn) {
        zoomBtn.onclick = toggleZoom;
      }
      body.appendChild(img);
    } else {
      if (zoomBtn) zoomBtn.style.display = "none";
      var iframe = document.createElement("iframe");
      iframe.className = "preview-frame";
      iframe.title = title || "معاينة المستند";
      iframe.src = url;
      body.appendChild(iframe);
    }
    showModal("previewModal");
  }

  function previewPendingFile(key) {
    var entry = state.pendingFiles.find(function (item) {
      return item.key === key;
    });
    if (!entry || !entry.file) return;

    var file = entry.file;
    var mime = (file.type || "").toLowerCase();
    var name = (file.name || "").toLowerCase();
    var isImage = (mime.indexOf("image/") === 0) ||
      name.endsWith(".png") ||
      name.endsWith(".jpg") ||
      name.endsWith(".jpeg") ||
      name.endsWith(".webp") ||
      name.endsWith(".gif") ||
      name.endsWith(".bmp");

    if (currentPreviewObjectUrl) {
      try { URL.revokeObjectURL(currentPreviewObjectUrl); } catch (_) {}
      currentPreviewObjectUrl = null;
    }

    if (isImage) {
      var reader = new FileReader();
      reader.onload = function () {
        openPreviewModal(file.name, reader.result, true);
      };
      reader.readAsDataURL(file);
    } else {
      currentPreviewObjectUrl = URL.createObjectURL(file);
      openPreviewModal(file.name, currentPreviewObjectUrl, false);
    }
  }

  function pendingStatusText(entry) {
    if (entry.status === "uploading") return "جارٍ الرفع…";
    if (entry.status === "failed") return "تعذّر الرفع: " + (entry.error || "خطأ غير معروف");
    return state.editingDocumentId
      ? "بانتظار الرفع أو الحفظ"
      : "بانتظار حفظ المراسلة ثم الرفع تلقائياً";
  }

  /** يعرض الملفات المختارة غير المحفوظة بعد (إنشاء) أو الفاشلة (تعديل). */
  function renderPendingAttachments() {
    var section = el("pendingAttachmentsSection");
    var container = el("pendingAttachmentList");
    if (!state.pendingFiles.length) {
      section.hidden = true;
      container.innerHTML = "";
      return;
    }
    section.hidden = false;
    container.innerHTML = state.pendingFiles
      .map(function (entry) {
        var actions = "";
        if (entry.status !== "uploading") {
          if (isPreviewableFile(entry.file)) {
            actions +=
              '<button type="button" class="small-button" data-pending-action="view" data-key="' +
              entry.key +
              '">عرض</button>';
          }
          if (state.editingDocumentId && entry.status === "queued") {
            actions +=
              '<button type="button" class="small-button accent-button" data-pending-action="upload" data-key="' +
              entry.key +
              '">رفع</button>';
          }
          if (entry.status === "failed") {
            actions +=
              '<button type="button" class="small-button" data-pending-action="retry" data-key="' +
              entry.key +
              '">إعادة المحاولة</button>';
          }
          actions +=
            '<button type="button" class="small-button secondary-button" data-pending-action="remove" data-key="' +
            entry.key +
            '">إلغاء</button>';
        }
        var classes =
          "attachment-item" +
          (entry.status === "failed" ? " is-failed" : "") +
          (entry.status === "uploading" ? " is-uploading" : "");
        return (
          '<div class="' +
          classes +
          '">' +
          '<div class="attachment-meta"><strong>' +
          escapeHTML(entry.file.name) +
          "</strong><small>" +
          escapeHTML(formatBytes(entry.file.size)) +
          ' — <span class="attachment-status' +
          (entry.status === "failed" ? " is-error" : "") +
          '">' +
          escapeHTML(pendingStatusText(entry)) +
          "</span>" +
          (entry.status === "uploading"
            ? '<span class="attachment-progress" aria-hidden="true"><span></span></span>'
            : "") +
          "</small></div>" +
          '<div class="action-buttons">' +
          actions +
          "</div></div>"
        );
      })
      .join("");
  }

  async function computeFileSha256(file) {
    try {
      if (
        typeof crypto === "undefined" ||
        !crypto.subtle ||
        typeof crypto.subtle.digest !== "function"
      ) {
        return null;
      }
      var buf = await file.arrayBuffer();
      var hashBuffer = await crypto.subtle.digest("SHA-256", buf);
      var hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray
        .map(function (b) {
          return b.toString(16).padStart(2, "0");
        })
        .join("");
    } catch (error) {
      return null;
    }
  }

  async function checkDuplicateAttachment(file) {
    var checksumSha256 = await computeFileSha256(file);
    if (!checksumSha256) return true;
    try {
      var res = await api.post("/files/check-duplicate", {
        checksumSha256: checksumSha256
      });
      var duplicates = res && Array.isArray(res.duplicates) ? res.duplicates : [];
      if (!duplicates.length) return true;
      var lines = duplicates.slice(0, 5).map(function (dup) {
        return _t("duplicate_match_line", {
          reference: dup.reference || "—",
          title: dup.title || dup.fileName || "—"
        });
      });
      if (duplicates.length > 5) {
        lines.push("...");
      }
      var msg =
        _t("duplicate_file_warning_header", { fileName: file.name }) +
        "\n" +
        lines.join("\n") +
        "\n" +
        _t("duplicate_file_warning_footer");
      return await confirmDialog(msg);
    } catch (error) {
      return true;
    }
  }

  async function addPendingFiles(fileList) {
    var disabledTypesFound = [];
    var oversizedFound = [];
    var validFiles = [];
    var maxBytes = (state.uploadMaxMb || 25) * 1024 * 1024;
    Array.prototype.slice.call(fileList || []).forEach(function (file) {
      var ext = (file.name.split(".").pop() || "").toLowerCase();
      if (state.activeExtensions && state.activeExtensions.length && !state.activeExtensions.includes(ext)) {
        disabledTypesFound.push(ext);
        return;
      }
      if (file.size > maxBytes) {
        oversizedFound.push(file.name);
        return;
      }
      validFiles.push(file);
    });
    // تصفير الحقل يسمح باختيار الملف نفسه مرة أخرى دون استبدال القائمة.
    el("attachmentInput").value = "";
    if (disabledTypesFound.length) {
      toast(_t("file_type_disabled_alert", { ext: disabledTypesFound.join(", .") }), "error");
    }
    if (oversizedFound.length) {
      toast("تجاوزت بعض الملفات الحد الأقصى المسموح به (" + (state.uploadMaxMb || 25) + " م.ب): " + oversizedFound.join(", "), "error");
    }
    for (var i = 0; i < validFiles.length; i += 1) {
      var file = validFiles[i];
      var shouldAttach = await checkDuplicateAttachment(file);
      if (!shouldAttach) continue;
      state.pendingCounter += 1;
      state.pendingFiles.push({
        key: state.pendingCounter,
        file: file,
        status: "queued",
        error: null
      });
      renderPendingAttachments();
    }
  }

  function removePendingFile(key) {
    state.pendingFiles = state.pendingFiles.filter(function (entry) {
      return entry.key !== key;
    });
    renderPendingAttachments();
  }

  async function uploadPendingEntries(documentId, onlyKey) {
    if (!documentId || state.uploadingAttachments) return;
    var entries = state.pendingFiles.filter(function (entry) {
      if (onlyKey !== undefined) return entry.key === onlyKey;
      return entry.status === "queued" || entry.status === "failed";
    });
    if (!entries.length) return;

    state.uploadingAttachments = true;
    el("attachmentInput").disabled = true;
    if (el("chooseFilesButton")) el("chooseFilesButton").disabled = true;
    el("saveDocumentButton").disabled = true;
    var uploadedNames = [];
    var failedNames = [];
    try {
      for (var index = 0; index < entries.length; index += 1) {
        var entry = entries[index];
        entry.status = "uploading";
        entry.error = null;
        renderPendingAttachments();
        var formData = new FormData();
        formData.append("file", entry.file);
        try {
          await api.postForm("/documents/" + documentId + "/files", formData);
          state.pendingFiles = state.pendingFiles.filter(function (item) {
            return item.key !== entry.key;
          });
          uploadedNames.push(entry.file.name);
        } catch (uploadError) {
          entry.status = "failed";
          entry.error = errorMessage(uploadError);
          failedNames.push(entry.file.name);
        }
        renderPendingAttachments();
      }
    } finally {
      state.uploadingAttachments = false;
      el("attachmentInput").disabled = false;
      if (el("chooseFilesButton")) el("chooseFilesButton").disabled = false;
      el("saveDocumentButton").disabled = false;
      renderPendingAttachments();
    }

    await refreshAttachmentList(documentId);
    refreshDocumentsAndStats();
    if (failedNames.length) {
      toast(
        (uploadedNames.length ? "تم رفع " + uploadedNames.length + " ملفاً، " : "") +
          "وتعذّر رفع: " +
          failedNames.join("، ") +
          ". يمكنك إعادة المحاولة من قائمة الملفات.",
        "error"
      );
    } else if (uploadedNames.length) {
      toast(
        uploadedNames.length === 1
          ? "تم رفع المرفق."
          : "تم رفع " + uploadedNames.length + " مرفقات."
      );
    }
  }

  async function handleAttachmentSelection() {
    var input = el("attachmentInput");
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    await addPendingFiles(files);
  }

  async function submitDocumentForm(event) {
    event.preventDefault();
    var button = el("saveDocumentButton");
    showFormError("documentFormError", "");
    var docType = el("documentType") ? el("documentType").value : state.documentType;
    var admin = isAdmin();
    var isOtherGroup = isOtherGroupType(docType);
    var dateVal = el("date").value.trim();
    if (!dateVal) {
      showFormError(
        "documentFormError",
        "تاريخ الرسالة غير صالح. يرجى إدخال التاريخ بالصيغة: يوم/شهر/سنة (مثال: 20/10/2026)."
      );
      el("date").focus();
      return;
    }
    var refVal = isOtherGroup ? "" : el("reference").value.trim();
    var seqVal = isOtherGroup ? "" : (el("sequenceNumber") ? el("sequenceNumber").value.trim() : "");
    var titleVal = el("title").value.trim();
    var notesVal = el("notes").value.trim();
    if (!titleVal) {
      showFormError("documentFormError", "عنوان الموضوع مطلوب.");
      el("title").focus();
      return;
    }
    if (!admin && !isOtherGroup && !refVal) {
      showFormError(
        "documentFormError",
        "الرقم الإشاري وموضوع الرسالة حقول مطلوبة."
      );
      el("reference").focus();
      return;
    }
    if (!admin && !isOtherGroup && !seqVal) {
      showFormError("documentFormError", _t("missing_seq_error"));
      if (el("sequenceNumber")) el("sequenceNumber").focus();
      return;
    }
    if (!admin && isOtherGroup && !notesVal) {
      showFormError("documentFormError", _t("missing_notes_error"));
      el("notes").focus();
      return;
    }
    var createMode = !state.editingDocumentId;
    var canAttachUpload = admin || hasPermission("attach_upload");
    var totalAttachments = (createMode ? 0 : (state.existingFilesCount || 0)) + state.pendingFiles.length;
    if (!admin && totalAttachments === 0) {
      var attachMsg = !canAttachUpload && createMode
        ? _t("attachment_upload_permission_required")
        : _t("attachment_required_error");
      showFormError("documentFormError", attachMsg);
      var attachSec = el("attachmentsSection");
      if (attachSec && attachSec.scrollIntoView) {
        attachSec.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      if (canAttachUpload && (el("chooseFilesButton") || el("attachmentInput"))) {
        (el("chooseFilesButton") || el("attachmentInput")).focus();
      }
      return;
    }
    var payload = {
      title: titleVal,
      date: dateVal,
      notes: notesVal
    };
    if (!isOtherGroup) {
      payload.reference = refVal || null;
      payload.sequenceNumber = el("sequenceNumber").value.trim() || null;
      payload.sender = el("sender").value.trim();
      payload.recipient = el("recipient").value.trim();
    } else if (createMode) {
      payload.reference = null;
      payload.sequenceNumber = null;
      payload.sender = "";
      payload.recipient = "";
    }
    if (docType === "incoming" && hasDepartmentPermission("delivered_to") && el("deliveredTo")) {
      payload.deliveredTo = el("deliveredTo").value.trim() || null;
    }
    // نوع المراسلة نية إنشاء صريحة من القسم الذي فتح النافذة. في التعديل
    // لا نرسله إطلاقاً كي يبقى النوع المخزَّن دون تغيير.
    if (createMode) {
      payload.type = docType;
      var wfParentEl = el("workflowLinkedParentId");
      if (wfParentEl && wfParentEl.value) {
        payload.linkedParentId = wfParentEl.value;
        var wfNoteEl = el("workflowRelationNote");
        if (wfNoteEl && wfNoteEl.value.trim()) {
          payload.relationNote = wfNoteEl.value.trim();
        }
      }
    }
    // المدير وحده يختار الإدارة؛ أما الموظف فيفرض الخادم إدارته الحالية
    // من قاعدة البيانات، ولا نرسل قيمة محلية قد تكون قديمة.
    if (isAdmin()) payload.departmentId = el("department").value || null;
    // إغلاق النموذج مباشرة وفوراً عند الضغط على الحفظ واجتياز التحقق
    hideModal("documentModal");

    var queued = state.pendingFiles.length > 0;
    toast(createMode && queued ? "جارٍ الحفظ ورفع المرفقات…" : "جارٍ الحفظ…");
    setBusy(button, true, createMode && queued ? "جارٍ الحفظ ورفع المرفقات…" : "جارٍ الحفظ…");
    try {
      if (!createMode) {
        var editedId = state.editingDocumentId;
        await api.patch("/documents/" + editedId, payload);
        if (state.pendingFiles.length) {
          await uploadPendingEntries(editedId);
        } else {
          toast("تم تحديث المراسلة.");
        }
        state.editingDocumentId = null;
        refreshDocumentsAndStats();
        await openDocumentDetail(editedId);
      } else {
        var created = await api.post("/documents", payload);
        var newDocumentId =
          created && created.document && created.document.id ? created.document.id : null;
        if (!newDocumentId) throw new Error("تعذّر تحديد المراسلة المنشأة.");
        state.editingDocumentId = newDocumentId;
        refreshDocumentsAndStats();
        if (state.pendingFiles.length) {
          toast("تم تسجيل المراسلة بنجاح. جارٍ رفع المرفقات…");
          await uploadPendingEntries(newDocumentId);
        } else {
          toast("تم تسجيل المراسلة بنجاح.");
        }
      }
    } catch (error) {
      // في حال حدوث خطأ، إعادة إظهار النموذج لتمكين المستخدم من المتابعة دون فقدان البيانات
      showModal("documentModal");
      showFormError("documentFormError", errorMessage(error));
      toast(errorMessage(error), "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function downloadFile(fileId) {
    try {
      var result = await api.download("/files/" + fileId + "/download");
      api.saveBlob(result.blob, result.filename);
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  function previewFile(fileId, name, mime) {
    var url = api.url("/files/" + encodeURIComponent(fileId) + "/view");
    var isImage = isImageAttachment(mime, name);
    openPreviewModal(name || "مستند مرفق", url, isImage);
  }

  async function deleteFile(fileId) {
    if (state.uploadingAttachments) {
      toast("انتظر انتهاء رفع الملفات قبل حذف مرفق محفوظ.", "error");
      return;
    }
    var lastAttachmentWarning =
      state.editingDocumentId && (state.existingFilesCount || 0) <= 1 && state.pendingFiles.length === 0
        ? " (تنبيه: هذا المرفق الوحيد، ويجب إرفاق ملف بديل قبل حفظ التعديلات)"
        : "";
    var confirmed = await confirmDialog("هل تريد حذف هذا المرفق نهائياً؟" + lastAttachmentWarning);
    if (!confirmed) return;
    try {
      await api.del("/files/" + fileId);
      if (state.existingFilesCount > 0) state.existingFilesCount -= 1;
      toast("تم حذف المرفق.");
      if (state.editingDocumentId) await refreshAttachmentList(state.editingDocumentId);
      if (state.detailDocumentId && el("detailModal").classList.contains("show")) {
        await openDocumentDetail(state.detailDocumentId);
      }
      refreshDocumentsAndStats();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  function triggerReplaceFile(fileId) {
    if (!state.editingDocumentId || !canReplaceAttachments()) return;
    if (state.uploadingAttachments) {
      toast("انتظر انتهاء رفع الملفات قبل استبدال مرفق.", "error");
      return;
    }
    var replaceInput = el("replaceFileInput");
    if (!replaceInput) return;
    state.replacingFileId = fileId;
    replaceInput.value = "";
    replaceInput.click();
  }

  async function handleReplaceFileSelection() {
    var input = el("replaceFileInput");
    if (!input) return;
    var file = input.files && input.files[0];
    input.value = "";
    var fileId = state.replacingFileId;
    state.replacingFileId = null;
    if (!file || !fileId) return;

    var ext = (file.name.split(".").pop() || "").toLowerCase();
    if (state.activeExtensions && state.activeExtensions.length && !state.activeExtensions.includes(ext)) {
      toast(_t("file_type_disabled_alert", { ext: ext }), "error");
      return;
    }
    var maxBytes = (state.uploadMaxMb || 25) * 1024 * 1024;
    if (file.size > maxBytes) {
      toast("تجاوز الملف الحد الأقصى المسموح به (" + (state.uploadMaxMb || 25) + " م.ب): " + file.name, "error");
      return;
    }

    var shouldReplace = await checkDuplicateAttachment(file);
    if (!shouldReplace) return;

    state.uploadingAttachments = true;
    if (el("attachmentInput")) el("attachmentInput").disabled = true;
    if (el("chooseFilesButton")) el("chooseFilesButton").disabled = true;
    var replaceBtn = document.querySelector('#attachmentList [data-file-action="replace"][data-id="' + CSS.escape(String(fileId)) + '"]');
    if (replaceBtn) setBusy(replaceBtn, true, _t("replacing_file"));
    try {
      var formData = new FormData();
      formData.append("file", file);
      await api.postForm("/files/" + encodeURIComponent(fileId) + "/replace", formData);
      toast(_t("file_replaced_success"));
      if (state.editingDocumentId) await refreshAttachmentList(state.editingDocumentId);
      if (state.detailDocumentId && el("detailModal").classList.contains("show")) {
        await openDocumentDetail(state.detailDocumentId);
      }
      refreshDocumentsAndStats();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      state.uploadingAttachments = false;
      if (el("attachmentInput")) el("attachmentInput").disabled = !(isAdmin() || hasPermission("attach_upload"));
      if (el("chooseFilesButton")) el("chooseFilesButton").disabled = !(isAdmin() || hasPermission("attach_upload"));
      if (replaceBtn) setBusy(replaceBtn, false);
    }
  }

  async function purgeArchivedFile(fileId, documentId) {
    if (!isAdmin()) return;
    var confirmed = await confirmDialog(_t("confirm_purge_file"));
    if (!confirmed) return;
    try {
      await api.del("/files/" + encodeURIComponent(fileId) + "/permanent");
      toast(_t("file_purged_success"));
      var targetDocId = documentId || state.detailDocumentId;
      var historyPanel = el("detailHistoryPanel");
      if (historyPanel && targetDocId && state.detailDocumentId === targetDocId) {
        await loadDocumentHistory(targetDocId, historyPanel, true);
      }
      refreshDocumentsAndStats();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  async function restoreArchivedFileAction(fileId, documentId) {
    if (!isAdmin() && !hasPermission("attach_upload")) return;
    var confirmed = await confirmDialog(_t("confirm_restore_file"));
    if (!confirmed) return;
    try {
      await api.post("/files/" + encodeURIComponent(fileId) + "/restore", {});
      toast(_t("file_restored_success"));
      var targetDocId = documentId || state.detailDocumentId;
      if (targetDocId && state.detailDocumentId === targetDocId) {
        await openDocumentDetail(targetDocId, { activeTab: "history" });
      }
      refreshDocumentsAndStats();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  async function restoreDocumentEditAction(documentId, auditId, target) {
    if (!isAdmin() && !hasPermission("edit")) return;
    var mode = target === "point" ? "point" : target === "after" ? "after" : "before";
    var promptKey =
      mode === "point"
        ? "confirm_restore_edit_point"
        : mode === "after"
          ? "confirm_restore_edit_after"
          : "confirm_restore_edit_before";
    var confirmed = await confirmDialog(_t(promptKey));
    if (!confirmed) return;
    try {
      var res = await api.post(
        "/documents/" + encodeURIComponent(documentId) + "/history/" + encodeURIComponent(auditId) + "/restore",
        { target: mode }
      );
      if (res && res.status === "no_change") {
        toast(_t("edit_restore_no_change"), "info");
      } else {
        toast(_t(mode === "point" ? "edit_restored_point_success" : "edit_restored_success"));
      }
      if (state.detailDocumentId === documentId) {
        await openDocumentDetail(documentId, { activeTab: "history" });
      }
      refreshDocumentsAndStats();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  async function openDirectDocumentPreview(docId) {
    if (!isAdmin() && !hasPermission("attach_view")) {
      toast(window.I18N && window.I18N.getLanguage() === "en" ? "You do not have permission to view attachments." : "ليس لديك صلاحية عرض المرفقات.", "error");
      return;
    }
    try {
      var data = await api.get("/documents/" + docId);
      var doc = data.document;
      if (!doc || !doc.files || !doc.files.length) {
        toast("لا توجد مرفقات مخزنة في هذه المعاملة لمعاينتها.", "info");
        return;
      }
      var first = doc.files[0];
      previewFile(first.id, first.originalName, first.mimeType);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function directDownloadDocumentFiles(docId) {
    if (!isAdmin() && !hasPermission("attach_view")) {
      toast(window.I18N && window.I18N.getLanguage() === "en" ? "You do not have permission to view attachments." : "ليس لديك صلاحية تحميل المرفقات.", "error");
      return;
    }
    try {
      var data = await api.get("/documents/" + docId);
      var doc = data.document;
      if (!doc || !doc.files || !doc.files.length) {
        toast("لا توجد مرفقات مخزنة في هذه المعاملة لتنزيلها.", "info");
        return;
      }
      for (var i = 0; i < doc.files.length; i++) {
        await downloadFile(doc.files[i].id);
      }
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function openShareModal(docId) {
    if (!isAdmin() && !hasPermission("share")) {
      toast(window.I18N && window.I18N.getLanguage() === "en" ? "You do not have permission to share." : "ليس لديك صلاحية مشاركة المعاملات.", "error");
      return;
    }
    try {
      var data = await api.get("/documents/" + docId);
      var doc = data.document;
      if (!doc) return;
      var title = doc.title || doc.reference || ("معاملة #" + doc.id);
      el("shareDocTitle").textContent = title;
      var metaParts = [];
      if (doc.reference) metaParts.push("الرقم الإشاري: " + doc.reference);
      if (doc.createdAt) metaParts.push("تاريخ الإدخال: " + formatDateTime(doc.createdAt));
      if (doc.files && doc.files.length) {
        metaParts.push("المرفقات: " + doc.files.length);
      }
      el("shareDocMeta").textContent = metaParts.join(" | ");

      var origin = window.location.origin;
      var path = window.location.pathname;
      var url = origin + path + "#doc-" + encodeURIComponent(doc.id);
      el("shareLinkInput").value = url;

      var nativeRow = el("shareNativeRow");
      if (navigator.share) {
        nativeRow.style.display = "block";
        el("shareNativeBtn").onclick = function () {
          navigator.share({
            title: title,
            text: "معاملة ومرفق: " + title,
            url: url
          }).catch(function () {});
        };
      } else {
        nativeRow.style.display = "none";
      }
      showModal("shareModal");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  function closeShareModal() {
    hideModal("shareModal");
  }

  async function openEditAttachmentModal(documentId) {
    try {
      var data = await api.get("/documents/" + documentId);
      var doc = data.document;
      if (!doc) return;
      el("editAttachmentId").value = doc.id;
      el("editAttachmentName").value = doc.title || "";
      var errorEl = el("editAttachmentFormError");
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.style.display = "none";
      }
      var auditInfo = el("editAttachmentAuditInfo");
      if (auditInfo) {
        var addedBy = doc.createdByName || "—";
        var addedAt = formatDateTime(doc.createdAt);
        var auditHtml =
          "<div><strong>" + escapeHTML(_t("col_added_by") || "أُضيف بواسطة") + ": </strong>" +
          escapeHTML(addedBy) +
          " <span style='opacity:0.75;'>(" + escapeHTML(addedAt) + ")</span></div>";
        if (doc.hasEdits) {
          var modifiedBy = doc.lastEditedByName || doc.updatedByName || "—";
          var modifiedAt = formatDateTime(doc.lastEditedAt || doc.updatedAt);
          auditHtml +=
            "<div style='margin-top: 6px;'><strong>" + escapeHTML(_t("col_modified_by") || "آخر تعديل بواسطة") + ": </strong>" +
            escapeHTML(modifiedBy) +
            " <span style='opacity:0.75;'>(" + escapeHTML(modifiedAt) + ")</span></div>";
        }
        auditInfo.innerHTML = auditHtml;
      }
      showModal("editAttachmentModal");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  var HISTORY_FIELD_LABEL_MAP = {
    reference: "field_ref",
    sequenceNumber: "field_seq",
    title: "field_subject",
    type: "field_type",
    date: "field_date",
    sender: "field_sender",
    recipient: "field_recipient",
    deliveredTo: "field_delivered_to",
    departmentId: "field_dept",
    notes: "field_notes"
  };

  function getHistoryFieldLabel(field) {
    var key = HISTORY_FIELD_LABEL_MAP[field];
    return key ? _t(key) : field;
  }

  function resolveDepartmentNameById(deptId) {
    if (!deptId) return "—";
    var list = (state.departments || []).concat(state.userFormDepartments || []);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === deptId) return list[i].name;
    }
    return String(deptId);
  }

  function formatHistoryFieldValue(field, value) {
    if (value === null || value === undefined || value === "") return "—";
    if (field === "date") return formatDate(value);
    if (field === "type") return getTypeLabel(value);
    if (field === "departmentId") return resolveDepartmentNameById(value);
    return String(value);
  }

  function renderHistoryEventDetails(ev) {
    var details = ev && ev.details ? ev.details : null;
    if (!details) return "";
    if (
      (ev.action === "document.updated" || ev.action === "document.edit_restored") &&
      Array.isArray(details.changes) &&
      details.changes.length
    ) {
      var rows = details.changes
        .map(function (change) {
          var label = getHistoryFieldLabel(change.field);
          var beforeVal = formatHistoryFieldValue(change.field, change.before);
          var afterVal = formatHistoryFieldValue(change.field, change.after);
          return (
            '<div class="history-diff-row">' +
            '<span class="history-diff-field">' + escapeHTML(label) + "</span>" +
            '<div class="history-diff-values">' +
            '<span class="history-diff-before">' + escapeHTML(beforeVal) + "</span>" +
            '<span class="history-diff-arrow" aria-hidden="true">→</span>' +
            '<span class="history-diff-after">' + escapeHTML(afterVal) + "</span>" +
            "</div></div>"
          );
        })
        .join("");
      return '<div class="history-diff-list">' + rows + "</div>";
    }
    var fileNoteParts = [];
    if (details.previousName && details.newName) {
      fileNoteParts.push(details.previousName + " → " + details.newName);
    } else if (details.originalName || details.filename || details.name) {
      fileNoteParts.push(details.originalName || details.filename || details.name);
    }
    if (!fileNoteParts.length) return "";
    return '<div class="history-event-note">' + escapeHTML(fileNoteParts.join(" — ")) + "</div>";
  }

  async function loadArchivePartyOptions() {
    var senderSelect = el("senderFilter");
    var recipientSelect = el("recipientFilter");
    if (!senderSelect && !recipientSelect) return;
    try {
      var data = await api.get("/documents/party-options");
      var senders = Array.isArray(data && data.senders) ? data.senders : [];
      var recipients = Array.isArray(data && data.recipients) ? data.recipients : [];
      if (senderSelect) {
        var prevSender = senderSelect.value;
        senderSelect.innerHTML = '<option value="">' + escapeHTML(_t("all_senders")) + "</option>";
        senders.forEach(function (name) {
          var opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          senderSelect.appendChild(opt);
        });
        senderSelect.value = senders.indexOf(prevSender) !== -1 ? prevSender : "";
      }
      if (recipientSelect) {
        var prevRecipient = recipientSelect.value;
        recipientSelect.innerHTML = '<option value="">' + escapeHTML(_t("all_recipients")) + "</option>";
        recipients.forEach(function (name) {
          var opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          recipientSelect.appendChild(opt);
        });
        recipientSelect.value = recipients.indexOf(prevRecipient) !== -1 ? prevRecipient : "";
      }
    } catch (error) {
      /* تجاهل تعذّر جلب قوائم من/إلى */
    }
  }

  function renderHistoryEventActions(ev, documentId, docDeleted, index) {
    if (docDeleted) return "";
    if (!isAdmin() && !hasPermission("edit")) return "";
    // أحدث بطاقة (index === 0) لا تعرض زر استعادة؛ كل البطاقات الأقدم منها تعرض "استعادة إلى هذه النقطة".
    if (index === 0) return "";
    var isPointEvent =
      ev.action === "document.created" ||
      ev.action === "document.updated" ||
      ev.action === "document.edit_restored";
    if (!isPointEvent) return "";
    return (
      '<div class="history-event-actions">' +
      '<button type="button" class="small-button secondary-button" data-history-action="restore-edit" data-target="point" data-audit-id="' +
      escapeHTML(String(ev.id)) +
      '" data-doc-id="' +
      escapeHTML(String(documentId)) +
      '">' +
      escapeHTML(_t("restore_edit_point")) +
      "</button>" +
      "</div>"
    );
  }

  function groupDocumentHistoryEvents(rawEvents) {
    var list = Array.isArray(rawEvents) ? rawEvents : [];
    var createdIdx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].action === "document.created") {
        createdIdx = i;
        break;
      }
    }
    if (createdIdx === -1) return list;
    var createdEv = list[createdIdx];
    var createdTime = new Date(createdEv.createdAt).getTime();
    var createdActor = String(createdEv.actorUsername || createdEv.actorDisplayName || "");
    var mergedNames = [];
    var skipIds = {};
    for (var j = 0; j < list.length; j++) {
      if (j === createdIdx) continue;
      var ev = list[j];
      if (!ev || ev.action !== "file.uploaded") continue;
      var evActor = String(ev.actorUsername || ev.actorDisplayName || "");
      var evTime = new Date(ev.createdAt).getTime();
      var diff = evTime - createdTime;
      if (evActor === createdActor && diff >= 0 && diff <= 120000) {
        var det = ev.details || {};
        var fname = det.originalName || det.filename || det.name || "";
        if (fname) mergedNames.push(fname);
        skipIds[String(ev.id)] = true;
      }
    }
    if (!mergedNames.length) return list;
    var grouped = [];
    for (var k = 0; k < list.length; k++) {
      var item = list[k];
      if (skipIds[String(item.id)]) continue;
      if (k === createdIdx) {
        grouped.push(Object.assign({}, item, { _mergedFiles: mergedNames.reverse() }));
      } else {
        grouped.push(item);
      }
    }
    return grouped;
  }

  function renderArchivedFileActions(file, documentId, docDeleted) {
    var actions = [];
    var canView = isAdmin() || hasPermission("attach_view");
    if (canView) {
      if (PREVIEWABLE_MIME_TYPES[file.mimeType]) {
        actions.push(
          '<button type="button" class="small-button" data-file-action="view" data-id="' +
            escapeHTML(file.id) +
            '" data-name="' +
            escapeHTML(file.originalName || "") +
            '" data-mime="' +
            escapeHTML(file.mimeType || "") +
            '">' + escapeHTML(_t("view")) + "</button>"
        );
      }
      actions.push(
        '<button type="button" class="small-button" data-file-action="download" data-id="' +
          escapeHTML(file.id) +
          '">' + escapeHTML(_t("download")) + "</button>"
      );
    }
    if (!docDeleted && (isAdmin() || hasPermission("attach_upload"))) {
      actions.push(
        '<button type="button" class="small-button secondary-button" data-file-action="restore-file" data-id="' +
          escapeHTML(file.id) +
          '" data-doc-id="' +
          escapeHTML(documentId) +
          '">' + escapeHTML(_t("restore_file")) + "</button>"
      );
    }
    if (isAdmin()) {
      actions.push(
        '<button type="button" class="small-button delete-button" data-file-action="purge-file" data-id="' +
          escapeHTML(file.id) +
          '" data-doc-id="' +
          escapeHTML(documentId) +
          '">' + escapeHTML(_t("purge_file")) + "</button>"
      );
    }
    return actions.join("");
  }

  function renderDocumentHistoryContent(panel, documentId, data, docDeleted) {
    var events = groupDocumentHistoryEvents(data && Array.isArray(data.events) ? data.events : []);
    var archivedFiles = data && Array.isArray(data.archivedFiles) ? data.archivedFiles : [];

    var eventsHtml = events.length
      ? '<div class="history-timeline">' +
        events
          .map(function (ev, idx) {
            var actor = ev.actorDisplayName || ev.actorUsername || "—";
            var hasMergedFiles = Array.isArray(ev._mergedFiles) && ev._mergedFiles.length > 0;
            var actionTitle = hasMergedFiles
              ? _t("action_document_created_with_file")
              : getActionLabel(ev.action);
            var detailsHtml = hasMergedFiles
              ? '<div class="history-event-note">📎 ' + escapeHTML(ev._mergedFiles.join("، ")) + "</div>"
              : renderHistoryEventDetails(ev);
            return (
              '<div class="history-event-card">' +
              '<div class="history-event-header">' +
              '<span class="history-event-action">' + escapeHTML(actionTitle) + "</span>" +
              '<span class="history-event-time">' + escapeHTML(formatDateTime(ev.createdAt)) + "</span>" +
              "</div>" +
              '<div class="history-event-meta"><span class="history-event-actor">' +
              escapeHTML(actor) +
              "</span></div>" +
              detailsHtml +
              renderHistoryEventActions(ev, documentId, docDeleted, idx) +
              "</div>"
            );
          })
          .join("") +
        "</div>"
      : '<div class="empty">' + escapeHTML(_t("history_events_empty")) + "</div>";

    var archivedHtml = archivedFiles.length
      ? '<div class="attachment-list">' +
        archivedFiles
          .map(function (file) {
            var isReplaced = file.archivedReason === "replaced";
            var reasonLabel = isReplaced ? _t("history_reason_replaced") : _t("history_reason_removed");
            var reasonClass = isReplaced ? "is-replaced" : "is-removed";
            var uploadedInfo = _t("history_uploaded_info", {
              date: formatDateTime(file.createdAt),
              user: file.uploadedByName || "—"
            });
            var archivedInfo = _t("history_archived_info", {
              date: formatDateTime(file.archivedAt),
              user: file.archivedByName || "—"
            });
            return (
              '<div class="attachment-item history-archived-item">' +
              '<div class="attachment-meta">' +
              '<div class="history-archived-title-row">' +
              "<strong>" + escapeHTML(file.originalName || "—") + "</strong>" +
              '<span class="history-archived-badge ' + reasonClass + '">' + escapeHTML(reasonLabel) + "</span>" +
              "</div>" +
              "<small>" + escapeHTML(formatBytes(file.sizeBytes)) + " — " + escapeHTML(uploadedInfo) + "</small>" +
              '<span class="history-archived-meta">' + escapeHTML(archivedInfo) + "</span>" +
              "</div>" +
              '<div class="action-buttons">' +
              renderArchivedFileActions(file, documentId, docDeleted) +
              "</div></div>"
            );
          })
          .join("") +
        "</div>"
      : '<div class="empty">' + escapeHTML(_t("history_archived_files_empty")) + "</div>";

    panel.innerHTML =
      '<div class="history-section">' +
      '<h3 class="detail-subtitle">' + escapeHTML(_t("history_events_title")) + "</h3>" +
      eventsHtml +
      "</div>" +
      '<div class="history-section">' +
      '<h3 class="detail-subtitle">' + escapeHTML(_t("history_archived_files_title")) + "</h3>" +
      archivedHtml +
      "</div>";
  }

  async function loadDocumentHistory(documentId, panel, forceReload, docDeleted) {
    if (!panel) return;
    var isDeleted = typeof docDeleted === "boolean" ? docDeleted : Boolean(state.detailDocumentDeleted);
    if (!forceReload && panel.dataset.loadedFor === String(documentId)) return;
    renderLoading(panel, _t("history_loading"));
    try {
      var data = await api.get("/documents/" + encodeURIComponent(documentId) + "/history");
      if (state.detailDocumentId !== documentId) return;
      panel.dataset.loadedFor = String(documentId);
      renderDocumentHistoryContent(panel, documentId, data, isDeleted);
    } catch (error) {
      if (state.detailDocumentId !== documentId) return;
      delete panel.dataset.loadedFor;
      renderError(panel, errorMessage(error));
    }
  }

  async function openDocumentDetail(documentId, options) {
    var desiredTab = options && options.activeTab ? options.activeTab : "details";
    var container = el("detailContent");
    state.detailDocumentId = documentId;
    renderLoading(container, _t("loading"));
    el("detailActions").innerHTML = "";
    showModal("detailModal");
    try {
      var data = await api.get("/documents/" + documentId);
      var doc = data.document;
      var deleted = Boolean(doc.deletedAt);
      state.detailDocumentDeleted = deleted;
      var isOtherAtt = doc.type === "other_attachments";
      var detailTitlePrefix = window.I18N && window.I18N.getLanguage() === "en"
        ? (isOtherAtt ? "Attachment Details: " : "Document Details ")
        : (isOtherAtt ? "تفاصيل المرفق: " : "تفاصيل المراسلة ");
      var docIdentifier = doc.reference || doc.sequenceNumber || doc.title || "—";
      el("detailTitle").textContent = detailTitlePrefix + (isOtherAtt ? (doc.title || "—") : (doc.reference ? doc.reference : "(" + docIdentifier + ")"));

      var fields;
      if (isOtherAtt) {
        fields = [
          [_t("col_attachment_name") || "اسم المرفق / المستند", doc.title || "—"],
          [_t("field_dept"), doc.department ? doc.department.name : _t("unspecified")],
          [_t("field_created_at"), formatDateTime(doc.createdAt)],
          [_t("col_added_by") || "أُضيف بواسطة", doc.createdByName || "—"]
        ];
        if (doc.hasEdits) {
          fields.push([_t("col_modified_date") || "تاريخ آخر تعديل", formatDateTime(doc.lastEditedAt || doc.updatedAt)]);
          fields.push([_t("col_modified_by") || "آخر تعديل بواسطة", doc.lastEditedByName || doc.updatedByName || "—"]);
        }
      } else {
        var isOtherSimple = OTHER_GROUP_TYPES.indexOf(doc.type) !== -1;
        var subjectFieldLabel = _t("field_subject");
        var dateFieldLabel = _t("field_date");
        if (doc.type === "other" || doc.type === "other_attachments") {
          subjectFieldLabel = _t("doc_title_other_label").replace(/\s*\*$/, "");
        } else if (doc.type === "internal") {
          subjectFieldLabel = _t("doc_title_internal_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_internal_label").replace(/\s*\*$/, "");
        } else if (doc.type === "minutes") {
          subjectFieldLabel = _t("doc_title_minutes_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_minutes_label").replace(/\s*\*$/, "");
        } else if (doc.type === "proposal") {
          subjectFieldLabel = _t("doc_title_proposal_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_proposal_label").replace(/\s*\*$/, "");
        } else if (doc.type === "report") {
          subjectFieldLabel = _t("doc_title_report_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_report_label").replace(/\s*\*$/, "");
        } else if (doc.type === "plans") {
          subjectFieldLabel = _t("doc_title_plans_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_plans_label").replace(/\s*\*$/, "");
        } else if (doc.type === "bill_of_quantities") {
          subjectFieldLabel = _t("doc_title_bill_of_quantities_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_bill_of_quantities_label").replace(/\s*\*$/, "");
        } else if (doc.type === "final_handover") {
          subjectFieldLabel = _t("doc_title_final_handover_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_final_handover_label").replace(/\s*\*$/, "");
        } else if (doc.type === "costs") {
          subjectFieldLabel = _t("doc_title_costs_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_costs_label").replace(/\s*\*$/, "");
        } else if (doc.type === "field_visit_report") {
          subjectFieldLabel = _t("doc_title_field_visit_report_label").replace(/\s*\*$/, "");
          dateFieldLabel = _t("doc_date_field_visit_report_label").replace(/\s*\*$/, "");
        }
        fields = [];
        if (!isOtherSimple || doc.reference) {
          fields.push([_t("field_ref"), doc.reference || "—"]);
        }
        if (!isOtherSimple || doc.sequenceNumber) {
          fields.push([_t("field_seq"), doc.sequenceNumber || "—"]);
        }
        fields.push([subjectFieldLabel, doc.title || "—"]);
        fields.push([_t("field_type"), getTypeLabel(doc.type)]);
        fields.push([dateFieldLabel, doc.date ? formatDate(doc.date) : "—"]);
        fields.push([_t("field_dept"), doc.department ? doc.department.name : _t("unspecified")]);
        if (!isOtherSimple || doc.sender) {
          fields.push([_t("field_sender"), doc.sender || "—"]);
        }
        if (!isOtherSimple || doc.recipient) {
          fields.push([_t("field_recipient"), doc.recipient || "—"]);
        }
        if (doc.type === "incoming" && (doc.deliveredTo || hasDepartmentPermission("delivered_to"))) {
          fields.push([_t("field_delivered_to") || "سلمت إلى", doc.deliveredTo || "—"]);
        }
        fields = fields.concat([
          [_t("field_notes"), doc.notes || "—"],
          [_t("field_created_by"), doc.createdByName || "—"],
          [_t("field_created_at"), formatDateTime(doc.createdAt)]
        ]);
        if (doc.hasEdits) {
          fields.push([_t("field_updated_by"), doc.lastEditedByName || doc.updatedByName || "—"]);
          fields.push([_t("field_updated_at"), formatDateTime(doc.lastEditedAt || doc.updatedAt)]);
        }
      }
      if (deleted) {
        fields.push([_t("field_deleted_by"), doc.deletedByName || "—"]);
        fields.push([_t("field_deleted_at"), formatDateTime(doc.deletedAt)]);
      }
      var details = fields
        .map(function (field) {
          return (
            '<div class="detail-item"><span>' +
            escapeHTML(field[0]) +
            "</span><strong>" +
            escapeHTML(field[1]) +
            "</strong></div>"
          );
        })
        .join("");
      var files = doc.files || [];
      var attachments = files.length
        ? files
            .map(function (file) {
              return (
                '<div class="attachment-item"><div class="attachment-meta"><strong>' +
                escapeHTML(file.originalName) +
                "</strong><small>" +
                escapeHTML(formatBytes(file.sizeBytes)) +
                " — " +
                escapeHTML(formatDateTime(file.createdAt)) +
                '</small></div><div class="action-buttons">' +
                attachmentActions(file, { inEditModal: false }) +
                "</div></div>"
              );
            })
            .join("")
        : '<div class="empty">' + escapeHTML(_t("no_attachments")) + '</div>';
      container.innerHTML =
        '<div class="detail-tabs" role="tablist">' +
        '<button type="button" class="detail-tab-btn active" role="tab" aria-selected="true" data-detail-tab="details">' +
        escapeHTML(_t("detail_tab_details")) +
        "</button>" +
        '<button type="button" class="detail-tab-btn" role="tab" aria-selected="false" data-detail-tab="history">' +
        escapeHTML(_t("detail_tab_history")) +
        "</button>" +
        '<button type="button" class="detail-tab-btn" role="tab" aria-selected="false" data-detail-tab="workflow">' +
        escapeHTML(_t("detail_tab_workflow")) +
        "</button>" +
        "</div>" +
        '<div id="detailTabPanelDetails" class="detail-tab-panel" role="tabpanel">' +
        '<div class="detail-grid">' +
        details +
        '</div><h3 class="detail-subtitle">' + escapeHTML(_t("attachments_section")) + '</h3><div class="attachment-list">' +
        attachments +
        "</div></div>" +
        '<div id="detailHistoryPanel" class="detail-tab-panel" role="tabpanel" hidden></div>' +
        '<div id="detailWorkflowPanel" class="detail-tab-panel" role="tabpanel" hidden></div>';

      var tabButtons = container.querySelectorAll("[data-detail-tab]");
      var detailsPanel = el("detailTabPanelDetails");
      var historyPanel = el("detailHistoryPanel");
      var workflowPanel = el("detailWorkflowPanel");
      function activateDetailTab(targetTab) {
        tabButtons.forEach(function (btn) {
          var active = btn.dataset.detailTab === targetTab;
          btn.classList.toggle("active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        });
        if (detailsPanel) detailsPanel.hidden = targetTab !== "details";
        if (historyPanel) historyPanel.hidden = targetTab !== "history";
        if (workflowPanel) workflowPanel.hidden = targetTab !== "workflow";
        if (targetTab === "history") {
          loadDocumentHistory(documentId, historyPanel, desiredTab === "history", deleted);
        } else if (targetTab === "workflow") {
          loadDocumentWorkflow(documentId, workflowPanel, doc, deleted, false);
        }
      }
      tabButtons.forEach(function (tabBtn) {
        tabBtn.addEventListener("click", function () {
          activateDetailTab(tabBtn.dataset.detailTab);
        });
      });
      if (desiredTab && desiredTab !== "details") {
        activateDetailTab(desiredTab);
      }

      var actions = [];
      if (!deleted && (isAdmin() || hasPermission("share"))) {
        actions.push(
          '<button type="button" class="button secondary-button" id="detailShareButton">' + escapeHTML(_t("share")) + '</button>'
        );
      }
      if (!deleted && hasPermission("edit")) {
        actions.push(
          '<button type="button" class="button" id="detailEditButton">' + escapeHTML(_t("edit")) + '</button>'
        );
      }
      if (isAdmin() && deleted) {
        actions.push(
          '<button type="button" class="button" id="detailRestoreButton">' + escapeHTML(_t("restore")) + '</button>'
        );
        actions.push(
          '<button type="button" class="button danger-button" id="detailPurgeButton">' + '🗑️ ' + escapeHTML(_t("permanent_delete") || "حذف نهائي") + '</button>'
        );
      } else if (!deleted && (isAdmin() || hasPermission("delete"))) {
        actions.push(
          '<button type="button" class="button danger-button" id="detailDeleteButton">' + escapeHTML(_t("delete")) + '</button>'
        );
      }
      actions.push(
        '<button type="button" class="button secondary-button" id="detailCloseButton">' + escapeHTML(_t("close")) + '</button>'
      );
      el("detailActions").innerHTML = actions.join("");

      var shareButton = el("detailShareButton");
      if (shareButton) {
        shareButton.addEventListener("click", function () {
          openShareModal(documentId);
        });
      }
      var editButton = el("detailEditButton");
      if (editButton) {
        editButton.addEventListener("click", function () {
          hideModal("detailModal");
          if (doc.type === "other_attachments") {
            openEditAttachmentModal(documentId);
          } else {
            openDocumentForm("edit", documentId);
          }
        });
      }
      var deleteButton = el("detailDeleteButton");
      if (deleteButton) {
        deleteButton.addEventListener("click", async function () {
          var performed = await performDocumentAction("delete", documentId);
          if (performed) hideModal("detailModal");
        });
      }
      var restoreButton = el("detailRestoreButton");
      if (restoreButton) {
        restoreButton.addEventListener("click", async function () {
          await performDocumentAction("restore", documentId);
          hideModal("detailModal");
        });
      }
      var purgeButton = el("detailPurgeButton");
      if (purgeButton) {
        purgeButton.addEventListener("click", async function () {
          var performed = await performDocumentAction("purge", documentId);
          if (performed) hideModal("detailModal");
        });
      }
      el("detailCloseButton").addEventListener("click", function () {
        hideModal("detailModal");
      });
    } catch (error) {
      renderError(container, errorMessage(error));
    }
  }

  function renderWorkflowNodeCard(node, options) {
    options = options || {};
    var isCurrent = Boolean(options.isCurrent);
    var canUnlink = Boolean(options.canUnlink && node.depth === 1 && node.linkId);
    var refLabel = node.reference || node.sequenceNumber || getTypeLabel(node.type);
    var metaParts = [getTypeLabel(node.type)];
    if (node.date) metaParts.push(formatDate(node.date));
    if (node.departmentName) metaParts.push(node.departmentName);
    return (
      '<div class="workflow-node' + (isCurrent ? " is-current" : "") + '">' +
      '<button type="button" class="workflow-node-main"' +
      (isCurrent ? ' disabled aria-current="step"' : ' data-workflow-open-id="' + escapeHTML(node.id) + '"') +
      ">" +
      '<div class="workflow-node-top">' +
      '<span class="workflow-node-ref">' + escapeHTML(refLabel) + "</span>" +
      '<span class="workflow-node-meta">' + escapeHTML(metaParts.join(" — ")) + "</span>" +
      "</div>" +
      '<div class="workflow-node-title">' + escapeHTML(node.title || "—") + "</div>" +
      (node.relationNote
        ? '<div class="workflow-node-note">' + escapeHTML(node.relationNote) + "</div>"
        : "") +
      "</button>" +
      (canUnlink
        ? '<button type="button" class="small-button delete-button workflow-unlink-btn" data-workflow-unlink="' +
          escapeHTML(node.linkId) +
          '">' +
          escapeHTML(_t("workflow_unlink")) +
          "</button>"
        : "") +
      "</div>"
    );
  }

  async function loadDocumentWorkflow(documentId, container, currentDoc, deleted, force) {
    if (!container) return;
    if (!force && container.dataset.loaded === documentId) return;
    container.innerHTML = '<div class="loading">' + escapeHTML(_t("loading_workflow")) + "</div>";
    try {
      var wf = await api.get("/documents/" + documentId + "/workflow");
      container.dataset.loaded = documentId;
      var upstream = Array.isArray(wf && wf.upstream) ? wf.upstream : [];
      var downstream = Array.isArray(wf && wf.downstream) ? wf.downstream : [];
      var canCreate = !deleted && hasPermission("create");
      var canEdit = !deleted && (hasPermission("edit") || hasPermission("create"));
      var canUnlink = !deleted && hasPermission("edit");

      var toolbarActions = [];
      if (canCreate) {
        toolbarActions.push(
          '<button type="button" class="small-button" id="workflowAddFollowupBtn">' +
            escapeHTML(_t("workflow_add_followup")) +
            "</button>"
        );
      }
      if (canEdit) {
        toolbarActions.push(
          '<button type="button" class="small-button" id="workflowToggleLinkBoxBtn">' +
            escapeHTML(_t("workflow_link_existing")) +
            "</button>"
        );
      }

      var linkBoxHtml = canEdit
        ? '<div id="workflowLinkBox" class="workflow-link-box" hidden>' +
          '<div class="workflow-link-row">' +
          '<select id="workflowLinkDirection">' +
          '<option value="next">' + escapeHTML(_t("workflow_dir_next")) + "</option>" +
          '<option value="previous">' + escapeHTML(_t("workflow_dir_prev")) + "</option>" +
          "</select>" +
          '<input id="workflowExistingRelationNote" type="text" maxlength="200" placeholder="' +
          escapeHTML(_t("workflow_note_placeholder")) +
          '">' +
          "</div>" +
          '<div class="ref-autocomplete-wrap">' +
          '<input id="workflowExistingSearch" type="search" autocomplete="off" placeholder="' +
          escapeHTML(_t("workflow_search_placeholder")) +
          '">' +
          '<div id="workflowExistingSuggestions" class="ref-suggestions" hidden></div>' +
          "</div>" +
          "</div>"
        : "";

      var currentNode = {
        id: documentId,
        reference: currentDoc ? currentDoc.reference : (wf.current ? wf.current.reference : null),
        sequenceNumber: currentDoc ? currentDoc.sequenceNumber : (wf.current ? wf.current.sequenceNumber : null),
        title: currentDoc ? currentDoc.title : (wf.current ? wf.current.title : ""),
        type: currentDoc ? currentDoc.type : (wf.current ? wf.current.type : "incoming"),
        date: currentDoc ? currentDoc.date : (wf.current ? wf.current.date : ""),
        departmentName: currentDoc && currentDoc.department ? currentDoc.department.name : (wf.current ? wf.current.departmentName : null)
      };

      var chainHtml =
        '<div class="workflow-section">' +
        '<h4 class="workflow-section-title">' + escapeHTML(_t("workflow_upstream_title")) + " (" + upstream.length + ")</h4>" +
        (upstream.length
          ? '<div class="workflow-chain">' +
            upstream.map(function (n) { return renderWorkflowNodeCard(n, { canUnlink: canUnlink }); }).join("") +
            "</div>"
          : '<div class="workflow-empty-hint">—</div>') +
        "</div>" +
        '<div class="workflow-arrow" aria-hidden="true">↓</div>' +
        '<div class="workflow-section">' +
        '<h4 class="workflow-section-title">' + escapeHTML(_t("workflow_current_title")) + "</h4>" +
        renderWorkflowNodeCard(currentNode, { isCurrent: true }) +
        "</div>" +
        '<div class="workflow-arrow" aria-hidden="true">↓</div>' +
        '<div class="workflow-section">' +
        '<h4 class="workflow-section-title">' + escapeHTML(_t("workflow_downstream_title")) + " (" + downstream.length + ")</h4>" +
        (downstream.length
          ? '<div class="workflow-chain">' +
            downstream.map(function (n) { return renderWorkflowNodeCard(n, { canUnlink: canUnlink }); }).join("") +
            "</div>"
          : '<div class="workflow-empty-hint">' + escapeHTML(_t("workflow_empty")) + "</div>") +
        "</div>";

      container.innerHTML =
        '<div class="workflow-toolbar">' +
        '<div class="workflow-toolbar-actions">' + toolbarActions.join("") + "</div>" +
        "</div>" +
        linkBoxHtml +
        chainHtml;

      container.querySelectorAll("[data-workflow-open-id]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var targetId = btn.dataset.workflowOpenId;
          if (targetId) openDocumentDetail(targetId);
        });
      });

      container.querySelectorAll("[data-workflow-unlink]").forEach(function (btn) {
        btn.addEventListener("click", async function () {
          var linkId = btn.dataset.workflowUnlink;
          if (!linkId) return;
          var ok = await confirmDialog(_t("workflow_unlink_confirm"));
          if (!ok) return;
          try {
            await api.del("/documents/" + documentId + "/links/" + encodeURIComponent(linkId));
            toast(_t("workflow_unlinked_toast"));
            container.dataset.loaded = "";
            await loadDocumentWorkflow(documentId, container, currentDoc, deleted, true);
          } catch (err) {
            toast(errorMessage(err), "error");
          }
        });
      });

      var addFollowupBtn = el("workflowAddFollowupBtn");
      if (addFollowupBtn) {
        addFollowupBtn.addEventListener("click", function () {
          hideModal("detailModal");
          var suggestedType = currentNode.type === "incoming" ? "outgoing" : currentNode.type;
          openDocumentForm("create", null, suggestedType, true, {
            linkedParent: {
              id: currentNode.id,
              reference: currentNode.reference,
              title: currentNode.title,
              type: currentNode.type
            }
          });
        });
      }

      var toggleLinkBtn = el("workflowToggleLinkBoxBtn");
      var linkBox = el("workflowLinkBox");
      if (toggleLinkBtn && linkBox) {
        toggleLinkBtn.addEventListener("click", function () {
          linkBox.hidden = !linkBox.hidden;
          if (!linkBox.hidden && el("workflowExistingSearch")) {
            el("workflowExistingSearch").focus();
          }
        });
      }

      var existingSearch = el("workflowExistingSearch");
      var existingSuggestions = el("workflowExistingSuggestions");
      if (existingSearch && existingSuggestions) {
        var existingSeq = 0;
        var runExistingSearch = debounce(async function () {
          var q = existingSearch.value.trim();
          if (!q) {
            existingSuggestions.hidden = true;
            existingSuggestions.innerHTML = "";
            return;
          }
          var mySeq = ++existingSeq;
          try {
            var res = await api.get("/documents/link-candidates", { q: q, excludeId: documentId });
            if (mySeq !== existingSeq) return;
            var items = Array.isArray(res && res.items) ? res.items : [];
            if (!items.length) {
              existingSuggestions.hidden = true;
              existingSuggestions.innerHTML = "";
              return;
            }
            existingSuggestions.innerHTML = items
              .map(function (item) {
                return (
                  '<button type="button" class="ref-suggestion-item ref-suggestion-btn" data-link-target-id="' +
                  escapeHTML(item.id) +
                  '">' +
                  '<div class="ref-suggestion-top">' +
                  '<span class="ref-suggestion-code">' +
                  escapeHTML(item.reference || item.sequenceNumber || getTypeLabel(item.type)) +
                  "</span>" +
                  '<span class="ref-suggestion-meta">' +
                  escapeHTML(getTypeLabel(item.type) + " — " + (item.date ? formatDate(item.date) : "—")) +
                  "</span>" +
                  "</div>" +
                  '<div class="ref-suggestion-title">' + escapeHTML(item.title || "—") + "</div>" +
                  "</button>"
                );
              })
              .join("");
            existingSuggestions.querySelectorAll("[data-link-target-id]").forEach(function (pickBtn) {
              pickBtn.addEventListener("click", async function () {
                var targetId = pickBtn.dataset.linkTargetId;
                var dirEl = el("workflowLinkDirection");
                var noteEl = el("workflowExistingRelationNote");
                try {
                  await api.post("/documents/" + documentId + "/links", {
                    targetId: targetId,
                    direction: dirEl ? dirEl.value : "next",
                    relationNote: noteEl ? noteEl.value.trim() : ""
                  });
                  toast(_t("workflow_linked_toast"));
                  container.dataset.loaded = "";
                  await loadDocumentWorkflow(documentId, container, currentDoc, deleted, true);
                } catch (err) {
                  toast(errorMessage(err), "error");
                }
              });
            });
            existingSuggestions.hidden = false;
          } catch (_) {
            existingSuggestions.hidden = true;
            existingSuggestions.innerHTML = "";
          }
        }, 220);
        existingSearch.addEventListener("input", runExistingSearch);
      }
    } catch (err) {
      renderError(container, errorMessage(err));
    }
  }

  async function performDocumentAction(action, documentId) {
    try {
      if (action === "delete") {
        var isAttachmentView = state.currentPage === "other_attachments";
        var confirmMsg = isAttachmentView
          ? "هل تريد بالتأكيد حذف هذا المرفق؟ تُنقل المعاملة إلى المحذوفات ويمكن للمدير استعادتها لاحقاً."
          : "هل تريد حذف هذه المعاملة؟ تُنقل إلى المحذوفات ويمكن للمدير استعادتها لاحقاً.";
        var confirmed = await confirmDialog(confirmMsg);
        if (!confirmed) return false;
        await api.del("/documents/" + documentId);
        toast(isAttachmentView ? "تم حذف المرفق بنجاح." : "تم نقل المعاملة إلى المحذوفات.");
      }
      if (action === "restore") {
        await api.post("/documents/" + documentId + "/restore");
        toast("تمت استعادة المعاملة.");
      }
      if (action === "purge") {
        var confirmed = await confirmDialog(_t("confirm_permanent_delete") || "هل تريد حذف هذا المستند وملفاته نهائياً من القرص وقاعدة البيانات؟ لا يمكن التراجع عن هذا الإجراء.");
        if (!confirmed) return false;
        await api.del("/documents/" + documentId + "/permanent");
        toast(_t("document_purged_success") || "تم حذف المستند وجميع مرفقاته نهائياً.");
        if (state.selectedDocIds) state.selectedDocIds.delete(documentId);
        updateBatchActionBar();
      }
      refreshDocumentsAndStats();
      return true;
    } catch (error) {
      toast(errorMessage(error), "error");
      return false;
    }
  }

  function refreshDocumentsAndStats() {
    loadDashboardStats();
    var page = state.currentPage;
    if (page === "dashboard" || page === "incoming" || page === "outgoing" || page === "other" || page === "other_attachments" || page === "archive") {
      loadDocumentsView(page);
    }
  }

  /* ========================================================================
     المستخدمون (للمدير)
     ======================================================================== */
  async function loadUsers() {
    var view = getView("users");
    var table = el("usersTable");
    if (!table) return;
    renderLoading(table, "جارٍ تحميل المستخدمين…");
    try {
      var data = await api.get("/users", {
        q: (view && view.q) || undefined,
        role: (view && view.role) || undefined,
        departmentId: (view && view.departmentId) || undefined,
        isActive: !view || view.isActive === "" ? undefined : view.isActive,
        page: (view && view.page) || 1,
        pageSize: (view && view.pageSize) || 10
      });
      view.total = data.total;
      view.page = data.page;
      if (!view.q && !view.role && !view.departmentId && (view.isActive === "" || view.isActive === undefined)) {
        state.totalUsersCount = data.total;
      }
      var totalCountEl = el("usersTotalCount");
      if (totalCountEl) {
        totalCountEl.textContent = String(state.totalUsersCount !== undefined ? state.totalUsersCount : data.total);
      }
      renderUsersTable(table, data.items);
      renderPager(el("usersPager"), view, function (delta) {
        view.page = Math.max(1, view.page + delta);
        loadUsers();
      });
    } catch (error) {
      renderError(table, errorMessage(error));
    }
  }

  function renderUsersTable(container, items) {
    if (!items.length) {
      renderEmpty(container, _t("no_users"));
      return;
    }
    var rows = items
      .map(function (user) {
        var isSelf = state.user && user.id === state.user.id;
        var deleteText = window.I18N && window.I18N.getLanguage() === "en" ? "Delete" : "حذف";
        var toggleText = user.isActive
          ? (window.I18N && window.I18N.getLanguage() === "en" ? "Disable" : "تعطيل")
          : (window.I18N && window.I18N.getLanguage() === "en" ? "Enable" : "تفعيل");
        var resetPwText = window.I18N && window.I18N.getLanguage() === "en" ? "Reset Password" : "إعادة تعيين كلمة المرور";
        var actions = [
          '<button type="button" class="small-button" data-user-action="edit" data-id="' +
            escapeHTML(user.id) +
            '">' + escapeHTML(_t("edit")) + '</button>',
          '<button type="button" class="small-button" data-user-action="password" data-id="' +
            escapeHTML(user.id) +
            '">' + escapeHTML(resetPwText) + '</button>',
          '<button type="button" class="small-button" data-user-action="toggle" data-id="' +
            escapeHTML(user.id) +
            '"' +
            (isSelf ? " disabled" : "") +
            ">" +
            escapeHTML(toggleText) +
            "</button>",
          '<button type="button" class="small-button delete-button" data-user-action="delete" data-id="' +
            escapeHTML(user.id) +
            '"' +
            (isSelf ? " disabled" : "") +
            ">" +
            escapeHTML(deleteText) +
            "</button>"
        ];
        var employeeNumber = user.employeeNumber
          ? escapeHTML(user.employeeNumber)
          : '<span class="muted">' + escapeHTML(_t("unspecified")) + '</span>';
        var department = user.departmentId
          ? escapeHTML(user.departmentName || (window.I18N && window.I18N.getLanguage() === "en" ? "Deleted Department" : "إدارة محذوفة")) +
            (user.departmentActive === false
              ? ' <span class="badge badge-inactive">' + escapeHTML(_t("disabled")) + '</span>'
              : "")
          : '<span class="muted">' + escapeHTML(_t("unspecified")) + '</span>';
        var permsHtml = "";
        if (user.role === "admin") {
          permsHtml = '<span class="permission-badge badge-view" style="font-weight:700;">' + escapeHTML(_t("perm_all")) + '</span>';
        } else {
          var userPerms = Array.isArray(user.permissions) ? user.permissions : ["view", "create", "edit"];
          var badges = [];
          if (userPerms.includes("view")) badges.push('<span class="permission-badge badge-view">' + escapeHTML(_t("perm_view")) + '</span>');
          if (userPerms.includes("create")) badges.push('<span class="permission-badge badge-create">' + escapeHTML(_t("perm_create")) + '</span>');
          if (userPerms.includes("edit")) badges.push('<span class="permission-badge badge-edit">' + escapeHTML(_t("perm_edit")) + '</span>');
          if (userPerms.includes("delete")) badges.push('<span class="permission-badge badge-delete">' + escapeHTML(_t("perm_delete")) + '</span>');
          if (userPerms.includes("share")) badges.push('<span class="permission-badge badge-share">' + escapeHTML(_t("perm_share")) + '</span>');
          if (userPerms.includes("attach_view")) badges.push('<span class="permission-badge badge-attach_view">' + escapeHTML(_t("perm_attach_view")) + '</span>');
          if (userPerms.includes("attach_upload")) badges.push('<span class="permission-badge badge-attach_upload">' + escapeHTML(_t("perm_attach_upload")) + '</span>');
          if (userPerms.includes("attach_delete")) badges.push('<span class="permission-badge badge-attach_delete">' + escapeHTML(_t("perm_attach_delete")) + '</span>');
          permsHtml = badges.length ? badges.join(" ") : '<span class="muted">—</span>';
        }
        return (
          "<tr><td>" +
          escapeHTML(user.username) +
          "</td><td>" +
          employeeNumber +
          "</td><td>" +
          escapeHTML(user.displayName) +
          "</td><td>" +
          department +
          '</td><td><span class="badge badge-' +
          (user.role === "admin" ? "admin" : "employee") +
          '">' +
          escapeHTML(getRoleLabel(user.role)) +
          "</span></td><td>" +
          permsHtml +
          "</td><td>" +
          '<span class="badge badge-' +
          (user.isActive ? "active" : "inactive") +
          '">' +
          escapeHTML(user.isActive ? _t("active") : _t("disabled")) +
          "</span></td><td>" +
          escapeHTML(formatDateTime(user.createdAt)) +
          "</td><td>" +
          escapeHTML(user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "—") +
          '</td><td><div class="action-buttons">' +
          actions.join("") +
          "</div></td></tr>"
        );
      })
      .join("");
    var userColumns = [
      _t("login_username_label"),
      _t("col_user_emp_num"),
      _t("user_fullname_label"),
      _t("doc_dept_label"),
      _t("col_user_role"),
      _t("col_user_permissions"),
      _t("status"),
      _t("col_dept_created"),
      _t("col_user_last_login"),
      _t("actions")
    ];
    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      userColumns.map(function (c) { return "<th>" + escapeHTML(c) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>";
  }

  function fillUserDepartmentOptions(user) {
    var select = el("userDepartment");
    select.innerHTML = '<option value="">' + escapeHTML(_t("unspecified")) + '</option>';
    var departments = state.userFormDepartments || [];
    departments.forEach(function (department) {
      var option = document.createElement("option");
      option.value = department.id;
      option.textContent =
        department.name + (department.isActive ? "" : " (" + _t("disabled") + ")");
      select.appendChild(option);
    });
    if (user && user.departmentId && !departments.some(function (department) {
      return department.id === user.departmentId;
    })) {
      var stale = document.createElement("option");
      stale.value = user.departmentId;
      stale.textContent = user.departmentName || (window.I18N && window.I18N.getLanguage() === "en" ? "Unavailable Department" : "إدارة غير متاحة");
      select.appendChild(stale);
    }
    select.value = user && user.departmentId ? user.departmentId : "";
    updateUserDepartmentField();
  }

  function updateUserDepartmentField() {
    var roleEl = el("userRole");
    var deptEl = el("userDepartment");
    if (!roleEl || !deptEl) return;
    var employee = roleEl.value === "employee";
    deptEl.required = employee;
    var reqSpan = el("userDepartmentRequired");
    if (reqSpan) reqSpan.hidden = !employee;
    var hint = el("userDepartmentHint");
    if (hint) {
      hint.textContent = employee
        ? (window.I18N && window.I18N.getLanguage() === "en"
            ? "An employee requires an active department to access records."
            : "إدارة نشطة إلزامية للموظف. لا يمكن حفظ الحساب كموظف دون تعيين إدارة.")
        : (window.I18N && window.I18N.getLanguage() === "en"
            ? "Admins see all departments and can be left without an assigned department."
            : "المدير يرى جميع الإدارات، ويمكن تركه بلا إدارة.");
    }
    var blank = deptEl.querySelector('option[value=""]');
    if (blank) blank.disabled = employee;
    updateUserPermissionsCheckboxes();
  }

  function updateUserPermissionsCheckboxes() {
    var roleEl = el("userRole");
    if (!roleEl) return;
    var isAdminRole = roleEl.value === "admin";
    var checkboxes = [
      el("permView"),
      el("permCreate"),
      el("permEdit"),
      el("permDelete"),
      el("permAttachView"),
      el("permAttachUpload"),
      el("permAttachDelete")
    ];
    checkboxes.forEach(function (cb) {
      if (cb) {
        if (isAdminRole) {
          cb.checked = true;
          cb.disabled = true;
        } else {
          cb.disabled = false;
        }
      }
    });
    var hint = el("userPermissionsHint");
    if (hint) {
      hint.textContent = isAdminRole
        ? _t("user_permissions_hint")
        : (window.I18N && window.I18N.getLanguage() === "en"
            ? "Check permissions granted to this employee."
            : "حدد الصلاحيات الممنوحة لهذا الموظف.");
    }
  }

  async function openUserModal(mode, user) {
    state.editingUserId = mode === "edit" ? user.id : null;
    el("userModalTitle").textContent =
      mode === "edit" ? (window.I18N && window.I18N.getLanguage() === "en" ? "Edit User \"" + user.username + "\"" : "تعديل المستخدم «" + user.username + "»") : _t("user_modal_add");
    el("userUsernameField").style.display = mode === "edit" ? "none" : "";
    el("userPasswordField").style.display = mode === "edit" ? "none" : "";
    el("userUsername").required = mode !== "edit";
    el("userPassword").required = mode !== "edit";
    el("userUsername").value = mode === "edit" ? user.username : "";
    el("userEmployeeNumber").value =
      mode === "edit" && user.employeeNumber ? user.employeeNumber : "";
    el("userDisplayName").value = mode === "edit" ? user.displayName : "";
    el("userRole").value = mode === "edit" ? user.role : "employee";
    el("userPassword").value = "";
    showFormError("userFormError", "");

    var userPerms = user && Array.isArray(user.permissions)
      ? user.permissions
      : ["view", "create", "edit", "share", "attach_view", "attach_upload"];
    if (el("permView")) el("permView").checked = userPerms.includes("view");
    if (el("permCreate")) el("permCreate").checked = userPerms.includes("create");
    if (el("permEdit")) el("permEdit").checked = userPerms.includes("edit");
    if (el("permDelete")) el("permDelete").checked = userPerms.includes("delete");
    if (el("permShare")) el("permShare").checked = userPerms.includes("share");
    if (el("permAttachView")) el("permAttachView").checked = userPerms.includes("attach_view");
    if (el("permAttachUpload")) el("permAttachUpload").checked = userPerms.includes("attach_upload");
    if (el("permAttachDelete")) el("permAttachDelete").checked = userPerms.includes("attach_delete");

    try {
      var data = await api.get("/departments", { includeInactive: true });
      state.userFormDepartments = data.items;
    } catch (error) {
      state.userFormDepartments = state.departments.slice();
    }
    fillUserDepartmentOptions(mode === "edit" ? user : null);
    showModal("userModal");
    el("userDisplayName").focus();
  }

  async function submitUserForm(event) {
    event.preventDefault();
    var button = el("saveUserButton");
    showFormError("userFormError", "");
    setBusy(button, true, "جارٍ الحفظ…");
    try {
      var employeeNumber = el("userEmployeeNumber").value.trim();
      var role = el("userRole").value;
      var departmentId = el("userDepartment").value || null;
      if (role === "employee" && !departmentId) {
        showFormError("userFormError", window.I18N && window.I18N.getLanguage() === "en" ? "Active department is required for employee." : "يجب اختيار إدارة نشطة للموظف.");
        return;
      }
      var permissions = [];
      if (role === "admin") {
        permissions = ["view", "create", "edit", "delete", "share", "attach_view", "attach_upload", "attach_delete"];
      } else {
        if (el("permView") && el("permView").checked) permissions.push("view");
        if (el("permCreate") && el("permCreate").checked) permissions.push("create");
        if (el("permEdit") && el("permEdit").checked) permissions.push("edit");
        if (el("permDelete") && el("permDelete").checked) permissions.push("delete");
        if (el("permShare") && el("permShare").checked) permissions.push("share");
        if (el("permAttachView") && el("permAttachView").checked) permissions.push("attach_view");
        if (el("permAttachUpload") && el("permAttachUpload").checked) permissions.push("attach_upload");
        if (el("permAttachDelete") && el("permAttachDelete").checked) permissions.push("attach_delete");
        if (permissions.length === 0) {
          showFormError(
            "userFormError",
            window.I18N && window.I18N.getLanguage() === "en"
              ? "Select at least one permission for the employee."
              : "يجب اختيار صلاحية واحدة على الأقل للموظف."
          );
          return;
        }
      }
      if (state.editingUserId) {
        await api.patch("/users/" + state.editingUserId, {
          displayName: el("userDisplayName").value.trim(),
          employeeNumber: employeeNumber,
          departmentId: departmentId,
          role: role,
          permissions: permissions
        });
        toast(window.I18N && window.I18N.getLanguage() === "en" ? "User updated successfully." : "تم تحديث بيانات المستخدم.");
      } else {
        await api.post("/users", {
          username: el("userUsername").value.trim(),
          displayName: el("userDisplayName").value.trim(),
          employeeNumber: employeeNumber,
          departmentId: departmentId,
          role: role,
          permissions: permissions,
          password: el("userPassword").value
        });
        toast(window.I18N && window.I18N.getLanguage() === "en" ? "User created successfully." : "تم إنشاء المستخدم.");
      }
      hideModal("userModal");
      loadUsers();
    } catch (error) {
      showFormError("userFormError", errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  }

  async function handleUserAction(button) {
    var id = button.dataset.id;
    var action = button.dataset.userAction;
    var user = null;
    try {
      var data = await api.get("/users", { page: 1, pageSize: 100 });
      user = (data.items || []).find(function (item) {
        return item.id === id;
      });
    } catch (error) {
      toast(errorMessage(error), "error");
      return;
    }
    if (!user) return;

    if (action === "edit") {
      openUserModal("edit", user);
      return;
    }

    if (action === "password") {
      var password = await askText({
        title: "إعادة تعيين كلمة المرور",
        label: "كلمة المرور الجديدة للمستخدم «" + user.username + "»",
        type: "password",
        minLength: 8,
        maxLength: 200
      });
      if (!password) return;
      if (password.length < 8) {
        toast("كلمة المرور يجب ألا تقل عن 8 محارف.", "error");
        return;
      }
      try {
        await api.post("/users/" + id + "/password", { password: password });
        toast("تم إعادة تعيين كلمة المرور وإنهاء جلسات المستخدم.");
      } catch (error) {
        toast(errorMessage(error), "error");
      }
      return;
    }

    if (action === "delete") {
      var confirmMsg = _t("user_delete_confirm", { username: user.username });
      var confirmed = await confirmDialog(confirmMsg);
      if (!confirmed) return;
      try {
        await api.del("/users/" + id);
        toast(_t("user_deleted_success"));
        loadUsers();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
      return;
    }

    if (action === "toggle") {
      var confirmed = await confirmDialog(
        user.isActive
          ? "هل تريد تعطيل حساب «" + user.username + "»؟ ستنتهي جميع جلساته."
          : "هل تريد تفعيل حساب «" + user.username + "»؟"
      );
      if (!confirmed) return;
      try {
        await api.patch("/users/" + id, { isActive: !user.isActive });
        toast(user.isActive ? "تم تعطيل الحساب." : "تم تفعيل الحساب.");
        loadUsers();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    }
  }

  /* ========================================================================
     سجل التدقيق (للمدير)
     ======================================================================== */
  async function loadAudit() {
    var view = getView("audit");
    var table = el("auditTable");
    if (!table) return;
    renderLoading(table, "جارٍ تحميل السجل…");
    try {
      var data = await api.get("/audit", {
        q: (view && view.q) || undefined,
        dateFrom: (view && view.dateFrom) || undefined,
        dateTo: (view && view.dateTo) || undefined,
        page: (view && view.page) || 1,
        pageSize: (view && view.pageSize) || 20
      });
      view.total = data.total;
      view.page = data.page;
      renderAuditTable(table, data.items);
      renderPager(el("auditPager"), view, function (delta) {
        view.page = Math.max(1, view.page + delta);
        loadAudit();
      });
    } catch (error) {
      renderError(table, errorMessage(error));
    }
  }

  function buildAuditDocContext(entry, d) {
    var ref = (d && d.reference) || entry.documentReference || "";
    var title = (d && d.title) || entry.documentTitle || "";
    var parts = [];
    if (ref) parts.push("الرقم الإشاري: " + ref);
    if (title) parts.push("الموضوع: " + title);
    return parts.length ? " (" + parts.join(" — ") + ")" : "";
  }

  function formatAuditDescription(entry) {
    var act = entry.action || "";
    var d = entry.details || {};
    var docContext = buildAuditDocContext(entry, d);
    var fileName = d.name || d.originalName || d.filename || "";

    if (act === "auth.login.success") return "تسجيل دخول ناجح إلى النظام";
    if (act === "auth.login.failed") return "محاولة تسجيل دخول فاشلة" + (d.identifier ? " باسم (" + d.identifier + ")" : "");
    if (act === "auth.logout") return "تسجيل الخروج من النظام";
    if (act === "auth.password.changed") return "تغيير كلمة المرور الخاصة بالحساب";

    if (act === "document.created") {
      return "تسجيل معاملة جديدة" + docContext;
    }
    if (act === "document.updated") {
      var fieldNames = Array.isArray(d.changedFields) && d.changedFields.length
        ? " — الحقول: " + d.changedFields.map(getHistoryFieldLabel).join("، ")
        : "";
      return "تعديل بيانات المعاملة" + docContext + fieldNames;
    }
    if (act === "document.edit_restored") {
      var restoredFields = Array.isArray(d.changedFields) && d.changedFields.length
        ? " — الحقول: " + d.changedFields.map(getHistoryFieldLabel).join("، ")
        : "";
      return "استعادة تعديل سابق" + docContext + restoredFields;
    }
    if (act === "document.deleted") {
      return "حذف المعاملة" + docContext;
    }
    if (act === "document.restored") {
      return "استعادة المعاملة المحذوفة" + docContext;
    }
    if (act === "document.purged") {
      return "حذف المعاملة نهائياً" + docContext;
    }

    if (act === "file.uploaded") {
      return "رفع ملف مرفق جديد: " + (fileName || "ملف") + docContext;
    }
    if (act === "file.downloaded") {
      return "تنزيل ملف مرفق: " + (fileName || "ملف") + docContext;
    }
    if (act === "file.viewed") {
      return "عرض أو معاينة ملف مرفق: " + (fileName || "ملف") + docContext;
    }
    if (act === "file.replaced") {
      var pair = (d.oldName || d.previousName || "ملف") + " ← " + (d.newName || fileName || "ملف");
      return "استبدال ملف مرفق: " + pair + docContext;
    }
    if (act === "file.restored") {
      return "استعادة نسخة سابقة لمرفق: " + (fileName || "ملف") + docContext;
    }
    if (act === "file.archived" || act === "file.deleted") {
      return "أرشفة/حذف ملف مرفق: " + (fileName || "ملف") + docContext;
    }
    if (act === "file.purged") {
      return "حذف ملف مرفق نهائياً: " + (fileName || "ملف") + docContext;
    }

    if (act === "user.created" || act === "user.setup_admin") {
      return "إنشاء حساب مستخدم جديد: " + (d.username || d.displayName || d.name || "");
    }
    if (act === "user.updated") {
      return "تعديل بيانات المستخدم: " + (d.username || d.displayName || d.name || "");
    }
    if (act === "user.password_reset") {
      return "إعادة تعيين كلمة مرور المستخدم: " + (d.username || "");
    }
    if (act === "user.deleted") {
      return "حذف حساب المستخدم: " + (d.username || "");
    }

    if (act === "department.created") {
      return "إضافة إدارة أو قسم جديد: " + (d.name || entry.departmentName || "");
    }
    if (act === "department.updated") {
      var deptName = d.name || (d.changed && d.changed.name) || entry.departmentName || "";
      return "تعديل إدارة أو قسم" + (deptName ? ": " + deptName : "");
    }
    if (act === "department.deleted") {
      return "حذف إدارة أو قسم: " + (d.name || entry.departmentName || "");
    }

    if (act === "setting.updated") {
      var settingParts = [];
      if (d.uploadMaxMb !== undefined) settingParts.push("حد المرفقات: " + d.uploadMaxMb + " ميجابايت");
      if (d.systemName !== undefined) settingParts.push("اسم المنظومة: " + d.systemName);
      if (d.systemSubtitle !== undefined) settingParts.push("العنوان الفرعي: " + d.systemSubtitle);
      if (d.defaultLanguage !== undefined) settingParts.push("اللغة الافتراضية: " + d.defaultLanguage);
      if (d.sessionTtlHours !== undefined) settingParts.push("مدة الجلسة: " + d.sessionTtlHours + " ساعة");
      if (d.supportTicketsEnabled !== undefined) {
        settingParts.push("نظام التذاكر: " + (d.supportTicketsEnabled ? "مفعّل" : "معطّل"));
      }
      return settingParts.length
        ? "تعديل إعدادات النظام (" + settingParts.join(" — ") + ")"
        : "تعديل إعدادات النظام";
    }
    if (act === "document.linked") {
      return "ربط معاملة في الدورة المستندية" + (d.relationNote ? " (" + d.relationNote + ")" : "");
    }
    if (act === "document.unlinked") {
      return "فك ارتباط معاملة من الدورة المستندية";
    }
    if (act === "file_type.batch_updated") {
      var exts = Array.isArray(d.extensions) ? d.extensions.join(", ") : "";
      return "تحديث جماعي لصيغ الملفات (" + (d.action || "") + (exts ? ": " + exts : "") + ")";
    }

    if (act === "ticket.created") {
      return "فتح تذكرة دعم فني جديدة: " + (d.title || "");
    }
    if (act === "ticket.status_updated") {
      return "تحديث حالة تذكرة الدعم إلى: " + (d.status || "");
    }
    if (act === "ticket.message_added") {
      return "إضافة رد ومحادثة على تذكرة الدعم";
    }
    if (act === "notification.broadcast_sent") {
      return "إرسال إشعار جماعي: " + (d.title || "") + " (" + (d.recipientCount || 0) + " مستلم)";
    }
    if (act === "notification.broadcast_deleted") {
      return "حذف إشعار جماعي: " + (d.title || "");
    }
    if (act === "notification.broadcast_batch_deleted") {
      return "حذف جماعي لعدد " + (d.deletedCount || 0) + " إشعار";
    }

    var fallback = getActionLabel(act);
    var extra = [];
    if (d.title) extra.push(d.title);
    else if (d.name) extra.push(d.name);
    else if (d.reference) extra.push(d.reference);
    else if (d.filename) extra.push(d.filename);
    if (extra.length) fallback += " (" + extra.join(" - ") + ")";
    return fallback;
  }

  function renderAuditTable(container, items) {
    if (!items.length) {
      renderEmpty(container, _t("no_audit"));
      return;
    }
    var rows = items
      .map(function (entry) {
        var actionText = formatAuditDescription(entry);
        return (
          "<tr>" +
          "<td><strong style='color: var(--text-primary); font-size: 0.95rem;'>" + escapeHTML(actionText) + "</strong></td>" +
          "<td><span style='font-weight: 600;'>" + escapeHTML(entry.actorUsername || "—") + "</span></td>" +
          "<td>" + escapeHTML(formatDateTime(entry.createdAt)) + "</td>" +
          "<td><small dir='ltr' style='color: var(--text-secondary);'>" + escapeHTML(entry.ip || "—") + "</small></td>" +
          "</tr>"
        );
      })
      .join("");
    var auditColumns = [
      _t("col_audit_action"),
      _t("col_audit_user"),
      _t("col_audit_time"),
      _t("col_audit_ip")
    ];
    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      auditColumns.map(function (c) { return "<th>" + escapeHTML(c) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>";
  }

  /* ========================================================================
     الإعدادات: كلمة المرور وإعدادات رفع الملفات
     ======================================================================== */
  async function submitChangePassword(event) {
    event.preventDefault();
    showFormError("changePasswordError", "");
    var cur = el("currentPassword").value;
    var nw = el("newPassword").value;
    var confirm = el("confirmNewPassword") ? el("confirmNewPassword").value : "";

    if (confirm && nw !== confirm) {
      showFormError("changePasswordError", _t("passwords_do_not_match") || "كلمة المرور الجديدة وتأكيدها غير متطابقين.");
      return;
    }

    var button = event.submitter || event.target.querySelector("button[type=submit]");
    setBusy(button, true, "جارٍ التغيير…");
    try {
      await api.post("/auth/password", {
        currentPassword: cur,
        newPassword: nw,
        confirmPassword: confirm
      });
      el("currentPassword").value = "";
      el("newPassword").value = "";
      if (el("confirmNewPassword")) el("confirmNewPassword").value = "";
      toast("تم تغيير كلمة المرور وإنهاء الجلسات الأخرى.");
    } catch (error) {
      showFormError("changePasswordError", errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  }

  async function loadPublicSettings() {
    try {
      var data = await api.get("/settings/public");
      if (data) {
        if (data.systemName) state.systemSettings.systemName = data.systemName;
        if (data.systemSubtitle) state.systemSettings.systemSubtitle = data.systemSubtitle;
        if (data.defaultLanguage) state.systemSettings.defaultLanguage = data.defaultLanguage;
        if (window.I18N && window.I18N.applyDefaultLanguage && data.defaultLanguage) {
          window.I18N.applyDefaultLanguage(data.defaultLanguage);
        }
        applySystemBranding();
      }
    } catch (e) {
      applySystemBranding();
    }
  }

  async function loadSystemSettings() {
    try {
      var data = await api.get("/settings");
      state.uploadMaxMb = data.uploadMaxMb || 25;
      state.systemSettings = {
        uploadMaxMb: data.uploadMaxMb || 25,
        systemName: data.systemName || "هاتف ليبيا",
        systemSubtitle: data.systemSubtitle || "الأرشيف الإلكتروني",
        defaultLanguage: data.defaultLanguage || "ar",
        sessionTtlHours: data.sessionTtlHours || 24,
        supportTicketsEnabled: data.supportTicketsEnabled !== false
      };
      var sel = el("maxUploadSizeSelect");
      if (sel) sel.value = String(state.uploadMaxMb);
      if (el("settingSystemName")) el("settingSystemName").value = state.systemSettings.systemName;
      if (el("settingSystemSubtitle")) el("settingSystemSubtitle").value = state.systemSettings.systemSubtitle;
      if (el("settingDefaultLanguage")) el("settingDefaultLanguage").value = state.systemSettings.defaultLanguage;
      if (el("settingSessionHours")) el("settingSessionHours").value = String(state.systemSettings.sessionTtlHours);
      if (el("settingSupportTicketsEnabled")) {
        el("settingSupportTicketsEnabled").checked = Boolean(state.systemSettings.supportTicketsEnabled);
      }
      applySystemBranding();
      if (state.user) applyRoleUI();
      updateUploadHints();
    } catch (e) {
      /* ignore */
    }
  }

  async function saveSystemSettings() {
    var btn = el("saveUploadSettingsBtn");
    var val = parseInt(el("maxUploadSizeSelect").value, 10);
    setBusy(btn, true, "جارٍ الحفظ…");
    try {
      var res = await api.patch("/settings", { uploadMaxMb: val });
      state.uploadMaxMb = res.uploadMaxMb;
      updateUploadHints();
      toast(_t("upload_size_saved"));
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(btn, false);
    }
  }

  async function submitGeneralSettings(event) {
    event.preventDefault();
    var form = el("settingsForm");
    var submitBtn = form ? form.querySelector('button[type="submit"]') : null;
    var systemName = el("settingSystemName").value.trim();
    var systemSubtitle = el("settingSystemSubtitle") ? el("settingSystemSubtitle").value.trim() : "الأرشيف الإلكتروني";
    var defaultLanguage = el("settingDefaultLanguage").value;
    var sessionTtlHours = parseInt(el("settingSessionHours").value, 10);
    var supportTicketsEnabled = el("settingSupportTicketsEnabled")
      ? Boolean(el("settingSupportTicketsEnabled").checked)
      : true;
    if (!systemName || !systemSubtitle) return;
    if (submitBtn) setBusy(submitBtn, true, _t("saving"));
    try {
      var res = await api.patch("/settings", {
        systemName: systemName,
        systemSubtitle: systemSubtitle,
        defaultLanguage: defaultLanguage,
        sessionTtlHours: sessionTtlHours,
        supportTicketsEnabled: supportTicketsEnabled
      });
      state.systemSettings = {
        uploadMaxMb: res.uploadMaxMb || state.uploadMaxMb,
        systemName: res.systemName || systemName,
        systemSubtitle: res.systemSubtitle || systemSubtitle,
        defaultLanguage: res.defaultLanguage || defaultLanguage,
        sessionTtlHours: res.sessionTtlHours || sessionTtlHours,
        supportTicketsEnabled: res.supportTicketsEnabled !== false
      };
      applySystemBranding();
      applyRoleUI();
      toast(_t("general_settings_saved") || "تم حفظ الإعدادات العامة بنجاح.");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      if (submitBtn) setBusy(submitBtn, false);
    }
  }

  function updateUploadHints() {
    var maxMb = state.uploadMaxMb || 25;
    var hint = el("attachmentHint");
    if (hint) {
      hint.textContent = "اختر ملفاً أو أكثر (الحد الأقصى: " + maxMb + " ميجابايت للملف الواحد).";
    }
  }

  /* ========================================================================
     نظام تذاكر الدعم الفني والمحادثة
     ======================================================================== */
  function getTicketStatusBadge(status) {
    var label = _t("ticket_status_" + status) || status;
    return '<span class="ticket-status-badge status-' + escapeHTML(status) + '">' + escapeHTML(label) + '</span>';
  }

  async function loadSupportTickets() {
    var container = el("ticketsListContainer");
    if (!container) return;
    if (!isAdmin() && !(state.systemSettings && state.systemSettings.supportTicketsEnabled)) {
      container.innerHTML = "";
      return;
    }
    renderLoading(container, "جارٍ تحميل تذاكر الدعم الفني…");
    try {
      var data = await api.get("/tickets");
      state.tickets = data.items || [];
      renderSupportTicketsTable(container, state.tickets);
    } catch (err) {
      renderError(container, errorMessage(err));
    }
  }

  function renderSupportTicketsTable(container, items) {
    if (!items.length) {
      renderEmpty(container, _t("no_tickets"));
      return;
    }
    var admin = isAdmin();
    var rows = items
      .map(function (t, idx) {
        var actions = [];
        actions.push(
          '<button type="button" class="button small-button view-ticket-btn" data-id="' + escapeHTML(t.id) + '">' +
          escapeHTML(_t("view_chat")) +
          '</button>'
        );
        if (admin) {
          actions.push(
            '<button type="button" class="button small-button edit-ticket-btn" data-id="' + escapeHTML(t.id) + '" title="' + escapeHTML(_t("edit")) + '">' +
            '✏️ ' + escapeHTML(_t("edit")) +
            '</button>'
          );
          actions.push(
            '<button type="button" class="button small-button delete-button delete-ticket-btn" data-id="' + escapeHTML(t.id) + '" title="' + escapeHTML(_t("delete")) + '">' +
            '🗑️ ' + escapeHTML(_t("delete")) +
            '</button>'
          );
        }
        return (
          "<tr>" +
          "<td>#" + (idx + 1) + "</td>" +
          "<td><strong>" + escapeHTML(t.title) + "</strong></td>" +
          "<td>" + escapeHTML(t.creatorName || t.username || "—") + "</td>" +
          "<td>" + escapeHTML(t.departmentName || "—") + "</td>" +
          "<td>" + getTicketStatusBadge(t.status) + "</td>" +
          "<td>" + escapeHTML(formatDateTime(t.createdAt)) + "</td>" +
          "<td>" +
          '<div class="table-actions">' + actions.join(" ") + '</div>' +
          "</td>" +
          "</tr>"
        );
      })
      .join("");

    var cols = [
      _t("col_ticket_id"),
      _t("col_ticket_title"),
      _t("col_ticket_user"),
      _t("col_ticket_dept"),
      _t("col_ticket_status"),
      _t("col_ticket_date"),
      _t("col_ticket_actions")
    ];

    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      cols.map(function (c) { return "<th>" + escapeHTML(c) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>";

    container.querySelectorAll(".view-ticket-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.dataset.id;
        if (id) openTicketChat(id);
      });
    });

    container.querySelectorAll(".edit-ticket-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.dataset.id;
        var ticket = items.find(function (it) { return it.id === id; });
        if (ticket) openEditTicketModal(ticket);
      });
    });

    container.querySelectorAll(".delete-ticket-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.dataset.id;
        if (id) promptDeleteTicket(id);
      });
    });
  }

  function openEditTicketModal(ticket) {
    if (!isAdmin()) return;
    state.editingTicketChatOpen = (state.activeTicketId === ticket.id);
    hideModal("ticketChatModal");
    el("editTicketId").value = ticket.id;
    el("editTicketTitle").value = ticket.title || "";
    el("editTicketStatus").value = ticket.status || "open";
    showFormError("editTicketError", "");
    showModal("editTicketModal");
  }

  function closeEditTicketModalHandler() {
    hideModal("editTicketModal");
    if (state.editingTicketChatOpen && state.activeTicketId) {
      showModal("ticketChatModal");
    }
  }

  async function submitEditTicket(event) {
    event.preventDefault();
    if (!isAdmin()) return;
    showFormError("editTicketError", "");
    var id = el("editTicketId").value;
    var title = el("editTicketTitle").value.trim();
    var status = el("editTicketStatus").value;
    if (!id || !title) return;
    var btn = el("saveEditTicketBtn");
    setBusy(btn, true, "جارٍ الحفظ…");
    try {
      await api.patch("/tickets/" + id, { title: title, status: status });
      hideModal("editTicketModal");
      toast(_t("ticket_updated_success"));
      loadSupportTickets();
      if (state.editingTicketChatOpen && state.activeTicketId === id) {
        openTicketChat(id);
      }
    } catch (err) {
      showFormError("editTicketError", errorMessage(err));
    } finally {
      setBusy(btn, false);
    }
  }

  async function promptDeleteTicket(ticketId, closeChatOnSuccess) {
    if (!isAdmin()) return;
    var confirmed = await confirmDialog(_t("delete_ticket_confirm"));
    if (!confirmed) return;
    try {
      await api.del("/tickets/" + ticketId);
      toast(_t("ticket_deleted_success"));
      if (closeChatOnSuccess || state.activeTicketId === ticketId) {
        hideModal("ticketChatModal");
        state.activeTicketId = null;
      }
      loadSupportTickets();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function openTicketChat(ticketId) {
    try {
      var data = await api.get("/tickets/" + ticketId);
      var ticket = data.ticket || data;
      var messages = data.messages || [];
      state.activeTicketId = ticketId;
      el("ticketChatTitle").textContent = "🎫 " + (ticket.title || "");
      el("ticketChatStatusBadge").className = "ticket-status-badge status-" + ticket.status;
      el("ticketChatStatusBadge").textContent = _t("ticket_status_" + ticket.status) || ticket.status;

      var adminControl = el("ticketAdminStatusControl");
      if (adminControl) {
        adminControl.classList.toggle("is-hidden", !isAdmin());
        if (isAdmin()) {
          el("ticketStatusSelect").value = ticket.status;
        }
      }

      var chatEditBtn = el("chatEditTicketBtn");
      if (chatEditBtn) {
        chatEditBtn.classList.toggle("is-hidden", !isAdmin());
        chatEditBtn.onclick = function () {
          openEditTicketModal(ticket);
        };
      }

      var chatDeleteBtn = el("chatDeleteTicketBtn");
      if (chatDeleteBtn) {
        chatDeleteBtn.classList.toggle("is-hidden", !isAdmin());
        chatDeleteBtn.onclick = function () {
          promptDeleteTicket(ticket.id, true);
        };
      }

      var meta = el("ticketMetaInfo");
      if (meta) {
        meta.innerHTML =
          "<span>بواسطة: <strong>" + escapeHTML(ticket.creatorName || ticket.username || "—") + "</strong> (" + escapeHTML(ticket.departmentName || "غير محدد") + ")</span>" +
          " &nbsp;|&nbsp; <span>تاريخ الفتح: " + escapeHTML(formatDateTime(ticket.createdAt)) + "</span>";
      }

      renderTicketMessages(messages);
      showModal("ticketChatModal");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  function clearCreateTicketAttachment() {
    state.createTicketAttachment = null;
    var input = el("createTicketImageInput");
    if (input) input.value = "";
    var preview = el("createTicketAttachmentPreview");
    if (preview) preview.classList.add("is-hidden");
  }

  function clearReplyAttachment() {
    state.replyTicketAttachment = null;
    var input = el("ticketReplyImageInput");
    if (input) input.value = "";
    var preview = el("ticketReplyAttachmentPreview");
    if (preview) preview.classList.add("is-hidden");
  }

  function renderTicketMessages(messages) {
    var box = el("ticketMessagesContainer");
    if (!box) return;
    if (!messages.length) {
      box.innerHTML = '<div style="text-align: center; color: var(--text-secondary); margin: auto;">لا توجد رسائل بعد.</div>';
      return;
    }
    var currentUserId = state.user ? state.user.id : "";
    box.innerHTML = messages
      .map(function (m) {
        var isMine = m.senderId === currentUserId;
        var senderType = m.senderRole === "admin" ? "🛡️ الدعم الفني" : "👤 " + (m.senderUsername || "المستخدم");
        var attachmentHtml = "";
        if (m.hasAttachment) {
          var attachUrl = api.url("/tickets/" + state.activeTicketId + "/messages/" + m.id + "/attachment");
          attachmentHtml =
            '<div class="chat-attachment-wrap">' +
            '<a href="' + escapeHTML(attachUrl) + '" target="_blank" rel="noopener noreferrer" class="chat-attachment-link" title="' + escapeHTML(_t("view_image_full")) + '">' +
            '<img src="' + escapeHTML(attachUrl) + '" alt="' + escapeHTML(m.attachmentName || _t("image_attached")) + '" class="chat-attachment-img" loading="lazy" />' +
            '<div class="chat-attachment-caption">📎 ' + escapeHTML(m.attachmentName || _t("image_attached")) + (m.attachmentSizeBytes ? ' (' + formatBytes(m.attachmentSizeBytes) + ')' : '') + '</div>' +
            '</a>' +
            '</div>';
        }
        return (
          '<div class="chat-bubble-row ' + (isMine ? "mine" : "theirs") + '">' +
          '<div class="chat-bubble-meta">' +
          '<span class="chat-sender-badge">' + escapeHTML(senderType) + '</span>' +
          '<span>' + escapeHTML(formatDateTime(m.createdAt)) + '</span>' +
          '</div>' +
          '<div class="chat-bubble">' +
          escapeHTML(m.message) +
          attachmentHtml +
          '</div>' +
          '</div>'
        );
      })
      .join("");
    box.scrollTop = box.scrollHeight;
  }

  async function submitTicketReply(event) {
    event.preventDefault();
    if (!state.activeTicketId) return;
    var textarea = el("ticketReplyMessage");
    var msg = (textarea.value || "").trim();
    if (!msg && !state.replyTicketAttachment) return;
    var btn = el("sendTicketReplyBtn");
    setBusy(btn, true, "جارٍ الإرسال…");
    try {
      if (state.replyTicketAttachment) {
        var formData = new FormData();
        formData.append("message", msg);
        formData.append("image", state.replyTicketAttachment);
        await api.postForm("/tickets/" + state.activeTicketId + "/messages", formData);
      } else {
        await api.post("/tickets/" + state.activeTicketId + "/messages", { message: msg });
      }
      textarea.value = "";
      clearReplyAttachment();
      toast(_t("ticket_reply_success"));
      var updated = await api.get("/tickets/" + state.activeTicketId);
      renderTicketMessages(updated.messages || []);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(btn, false);
    }
  }

  async function updateTicketStatus(newStatus) {
    if (!state.activeTicketId || !isAdmin()) return;
    try {
      await api.patch("/tickets/" + state.activeTicketId + "/status", { status: newStatus });
      el("ticketChatStatusBadge").className = "ticket-status-badge status-" + newStatus;
      el("ticketChatStatusBadge").textContent = _t("ticket_status_" + newStatus) || newStatus;
      toast(_t("ticket_status_changed"));
      loadSupportTickets();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function submitCreateTicket(event) {
    event.preventDefault();
    showFormError("createTicketError", "");
    var title = el("newTicketTitle").value.trim();
    var message = el("newTicketMessage").value.trim();
    if (!title || !message) return;
    var btn = el("submitCreateTicketBtn");
    setBusy(btn, true, "جارٍ الإرسال…");
    try {
      if (state.createTicketAttachment) {
        var formData = new FormData();
        formData.append("title", title);
        formData.append("message", message);
        formData.append("image", state.createTicketAttachment);
        await api.postForm("/tickets", formData);
      } else {
        await api.post("/tickets", { title: title, message: message });
      }
      el("newTicketTitle").value = "";
      el("newTicketMessage").value = "";
      clearCreateTicketAttachment();
      hideModal("createTicketModal");
      toast(_t("ticket_created_success"));
      loadSupportTickets();
    } catch (err) {
      showFormError("createTicketError", errorMessage(err));
    } finally {
      setBusy(btn, false);
    }
  }

  /* ========================================================================
     التحديث التلقائي للنظام عند نشر إصدار جديد
     ======================================================================== */
  async function checkForUpdates() {
    try {
      var res = await api.get("/version");
      if (res && res.version && res.version !== CURRENT_APP_VERSION) {
        notifyUpdateAvailable(res.version);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function notifyUpdateAvailable(newVer) {
    if (el("versionUpdateBanner")) return;
    var banner = document.createElement("div");
    banner.id = "versionUpdateBanner";
    banner.className = "version-banner";
    banner.innerHTML =
      '<span>⚡ ' + escapeHTML(_t("new_version_available")) + ' (' + escapeHTML(newVer) + ')</span>' +
      '<button type="button" class="button small-button" id="versionReloadBtn" style="padding: 4px 12px; font-size: 0.85rem;">' +
      escapeHTML(_t("reload_now")) +
      '</button>';
    document.body.appendChild(banner);
    var reloadBtn = el("versionReloadBtn");
    if (reloadBtn) {
      reloadBtn.addEventListener("click", function () {
        window.location.reload(true);
      });
    }
    var activeEl = document.activeElement;
    var isTyping = activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.isContentEditable);
    var openModal = document.querySelector(".modal.active, .modal.is-open, .modal[style*='display: flex']");
    if (!isTyping && !openModal) {
      setTimeout(function () {
        window.location.reload(true);
      }, 4000);
    }
  }

  function loadSettingsPage() {
    var departmentInfo = el("settingsDepartmentInfo");
    if (state.user && state.user.role === "employee") {
      departmentInfo.textContent = state.user.departmentId
        ? _t("settings_dept_info") +
          currentDepartmentName() +
          (state.user.departmentActive === false ? " (" + _t("disabled") + ")" : " (" + _t("active") + ")")
        : _t("settings_dept_info") + _t("unspecified");
    } else {
      departmentInfo.textContent = _t("settings_dept_info") + _t("role_admin");
    }
    if (isAdmin()) {
      loadSystemSettings();
      loadSettingsFileTypes();
      loadBroadcastHistory();
    }
  }

  /* ========================================================================
     إدارة أنواع وصيغ الملفات المسموحة (للمدير)
     ======================================================================== */
  var COMMON_MIMES = {
    zip: { mime: "application/zip", cat: "archive", ar: "أرشيف مضغوط ZIP", en: "ZIP Archive" },
    rar: { mime: "application/vnd.rar", cat: "archive", ar: "أرشيف مضغوط RAR", en: "RAR Archive" },
    "7z": { mime: "application/x-7z-compressed", cat: "archive", ar: "أرشيف مضغوط 7-Zip", en: "7-Zip Archive" },
    tar: { mime: "application/x-tar", cat: "archive", ar: "أرشيف TAR", en: "TAR Archive" },
    gz: { mime: "application/gzip", cat: "archive", ar: "أرشيف مضغوط GZip", en: "GZip Archive" },
    mp4: { mime: "video/mp4", cat: "other", ar: "فيديو MP4", en: "MP4 Video" },
    mp3: { mime: "audio/mpeg", cat: "other", ar: "صوت MP3", en: "MP3 Audio" },
    wav: { mime: "audio/wav", cat: "other", ar: "صوت WAV", en: "WAV Audio" },
    dwg: { mime: "image/vnd.dwg", cat: "image", ar: "رسم هندسي DWG", en: "AutoCAD Drawing" },
    dxf: { mime: "image/vnd.dxf", cat: "image", ar: "رسم هندسي DXF", en: "DXF Drawing" },
    heic: { mime: "image/heic", cat: "image", ar: "صورة عالية الكفاءة HEIC", en: "HEIC Image" },
    psd: { mime: "image/vnd.adobe.photoshop", cat: "image", ar: "ملف فوتوشوب PSD", en: "Photoshop Document" },
    ai: { mime: "application/postscript", cat: "image", ar: "ملف إليستريتور AI", en: "Adobe Illustrator" },
    epub: { mime: "application/epub+zip", cat: "document", ar: "كتاب إلكتروني EPUB", en: "EPUB eBook" },
    json: { mime: "application/json", cat: "data", ar: "ملف بيانات JSON", en: "JSON Data File" },
    xml: { mime: "application/xml", cat: "data", ar: "ملف بيانات XML", en: "XML Data File" }
  };

  async function loadActiveFileTypes() {
    try {
      var data = await api.get("/file-types");
      state.activeExtensions = data.extensions || [];
      var acceptStr = data.acceptString || "";
      var attInput = el("attachmentInput");
      if (attInput) attInput.accept = acceptStr;
      var repInput = el("replaceFileInput");
      if (repInput) repInput.accept = acceptStr;
    } catch (e) {
      /* لا يعيق العمل إن لم يكن المستخدم مسجلاً بعد */
    }
  }

  async function loadSettingsFileTypes() {
    if (!isAdmin()) return;
    var container = el("fileTypesTable");
    if (!container) return;
    try {
      var data = await api.get("/settings/file-types");
      state.fileTypes = data.items || [];
      var existing = new Set(state.fileTypes.map(function (f) { return f.extension; }));
      state.selectedFileTypeExts.forEach(function (ext) {
        if (!existing.has(ext)) state.selectedFileTypeExts.delete(ext);
      });
      renderFileTypesTable();
    } catch (error) {
      renderError(container, errorMessage(error));
    }
  }

  function getCategoryLabel(category) {
    var key = "cat_" + category;
    return _t(key) !== key ? _t(key) : category;
  }

  function getCategoryIcon(category) {
    switch (category) {
      case "document": return "📄";
      case "image": return "🖼️";
      case "spreadsheet": return "📊";
      case "presentation": return "📽️";
      case "archive": return "🗜️";
      case "data": return "💾";
      default: return "📁";
    }
  }

  function updateFileTypesBatchBar() {
    var bar = el("fileTypesBatchBar");
    var countEl = el("fileTypesSelectedCount");
    if (!bar) return;
    var count = state.selectedFileTypeExts.size;
    bar.hidden = count === 0;
    bar.classList.toggle("is-hidden", count === 0);
    if (countEl) {
      countEl.textContent = String(count);
    }
  }

  function renderFileTypesTable() {
    var container = el("fileTypesTable");
    if (!container) return;
    var items = state.fileTypes || [];
    var q = (state.fileTypesFilter.q || "").toLowerCase().trim();
    var cat = state.fileTypesFilter.category || "";

    var filtered = items.filter(function (item) {
      if (cat && item.category !== cat) return false;
      if (q) {
        var matchExt = item.extension.toLowerCase().includes(q);
        var matchMime = item.mimeType.toLowerCase().includes(q);
        var matchAr = (item.labelAr || "").toLowerCase().includes(q);
        var matchEn = (item.labelEn || "").toLowerCase().includes(q);
        return matchExt || matchMime || matchAr || matchEn;
      }
      return true;
    });

    if (!filtered.length) {
      renderEmpty(container, _t("no_results_found"));
      updateFileTypesBatchBar();
      return;
    }

    var isEn = window.I18N && window.I18N.getLanguage() === "en";
    var allSelected = filtered.every(function (item) {
      return state.selectedFileTypeExts.has(item.extension);
    });
    var headers = [
      _t("col_extension"),
      _t("col_description"),
      _t("col_category"),
      _t("col_mime"),
      _t("col_status"),
      _t("col_actions")
    ];

    var rows = filtered
      .map(function (item) {
        var desc = isEn ? (item.labelEn || item.labelAr) : (item.labelAr || item.labelEn);
        var toggleLabel = item.isEnabled
          ? (isEn ? "Disable" : "تعطيل")
          : (isEn ? "Enable" : "تفعيل");
        var deleteLabel = isEn ? "Delete" : "حذف";
        var statusLabel = item.isEnabled ? _t("active") : _t("disabled");
        var statusBadgeClass = item.isEnabled ? "badge-active" : "badge-inactive";
        var isChecked = state.selectedFileTypeExts.has(item.extension) ? " checked" : "";

        var actions = [
          '<button type="button" class="small-button" data-file-type-action="toggle" data-ext="' +
            escapeHTML(item.extension) +
            '">' +
            escapeHTML(toggleLabel) +
            "</button>",
          '<button type="button" class="small-button delete-button" data-file-type-action="delete" data-ext="' +
            escapeHTML(item.extension) +
            '">' +
            escapeHTML(deleteLabel) +
            "</button>"
        ];

        return (
          "<tr>" +
          '<td class="col-select"><input type="checkbox" class="file-type-select-checkbox" data-ft-ext="' +
            escapeHTML(item.extension) +
            '" aria-label="select_' + escapeHTML(item.extension) + '"' + isChecked + "></td>" +
          '<td><span class="ext-badge">.' + escapeHTML(item.extension) + "</span></td>" +
          "<td>" + escapeHTML(desc) + "</td>" +
          '<td><span class="cat-badge">' + getCategoryIcon(item.category) + " " + escapeHTML(getCategoryLabel(item.category)) + "</span></td>" +
          "<td><code>" + escapeHTML(item.mimeType) + "</code></td>" +
          '<td><span class="badge ' + statusBadgeClass + '">' + escapeHTML(statusLabel) + "</span></td>" +
          '<td><div class="action-buttons">' + actions.join("") + "</div></td>" +
          "</tr>"
        );
      })
      .join("");

    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      '<th class="col-select"><input type="checkbox" id="selectAllFileTypes" class="table-select-all" aria-label="select_all_file_types"' +
      (allSelected ? " checked" : "") +
      "></th>" +
      headers.map(function (h) { return "<th>" + escapeHTML(h) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>";
    updateFileTypesBatchBar();
  }

  async function runFileTypesBatch(action) {
    var extensions = Array.from(state.selectedFileTypeExts);
    if (!extensions.length) return;
    if (action === "delete") {
      var confirmed = await confirmDialog(_t("file_types_batch_delete_confirm", { count: extensions.length }));
      if (!confirmed) return;
    }
    try {
      await api.post("/settings/file-types/batch", { extensions: extensions, action: action });
      state.selectedFileTypeExts.clear();
      toast(_t("file_types_batch_done"));
      await loadSettingsFileTypes();
      await loadActiveFileTypes();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function handleFileTypeAction(button) {
    var ext = button.dataset.ext;
    var action = button.dataset.fileTypeAction;
    if (!ext || !action) return;
    var item = (state.fileTypes || []).find(function (f) { return f.extension === ext; });
    if (!item) return;

    if (action === "toggle") {
      try {
        await api.patch("/settings/file-types/" + encodeURIComponent(ext), {
          isEnabled: !item.isEnabled
        });
        toast(_t("file_type_toggled"));
        await loadSettingsFileTypes();
        await loadActiveFileTypes();
      } catch (err) {
        toast(errorMessage(err), "error");
      }
      return;
    }

    if (action === "delete") {
      var confirmMsg = _t("file_type_delete_confirm", { ext: ext });
      var confirmed = await confirmDialog(confirmMsg);
      if (!confirmed) return;
      try {
        await api.del("/settings/file-types/" + encodeURIComponent(ext));
        toast(_t("file_type_deleted"));
        await loadSettingsFileTypes();
        await loadActiveFileTypes();
      } catch (err) {
        toast(errorMessage(err), "error");
      }
    }
  }

  async function handleResetFileTypes() {
    var confirmed = await confirmDialog(_t("restore_default_types_confirm"));
    if (!confirmed) return;
    try {
      await api.post("/settings/file-types/reset");
      toast(_t("file_types_restored"));
      await loadSettingsFileTypes();
      await loadActiveFileTypes();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  function openFileTypeModal() {
    el("newFileExtension").value = "";
    el("newFileMimeType").value = "";
    el("newFileCategory").value = "document";
    el("newFileLabelAr").value = "";
    el("newFileLabelEn").value = "";
    showFormError("fileTypeFormError", "");
    showModal("fileTypeModal");
    el("newFileExtension").focus();
  }

  async function submitFileTypeForm(event) {
    event.preventDefault();
    var button = el("saveFileTypeButton");
    showFormError("fileTypeFormError", "");
    setBusy(button, true, "جارٍ الحفظ…");
    try {
      var ext = el("newFileExtension").value.trim().toLowerCase().replace(/^\.+/, "");
      var mime = el("newFileMimeType").value.trim().toLowerCase();
      var category = el("newFileCategory").value;
      var labelAr = el("newFileLabelAr").value.trim();
      var labelEn = el("newFileLabelEn").value.trim();

      await api.post("/settings/file-types", {
        extension: ext,
        mimeType: mime,
        category: category,
        labelAr: labelAr || undefined,
        labelEn: labelEn || undefined,
        isEnabled: true
      });
      toast(_t("file_type_added"));
      hideModal("fileTypeModal");
      await loadSettingsFileTypes();
      await loadActiveFileTypes();
    } catch (err) {
      showFormError("fileTypeFormError", errorMessage(err));
    } finally {
      setBusy(button, false);
    }
  }

  /* ========================================================================
     التنقل بين الصفحات
     ======================================================================== */
  async function showPage(pageId) {
    if (state.selectedDocIds) {
      state.selectedDocIds.clear();
      updateBatchActionBar();
    }
    // حالة الدور/الإدارة تُقرأ من الخادم عند كل تنقّل، فلا تُبقي جلسة قائمة
    // واجهة إدارية قديمة بعد تغيير الدور أو تعطيل الحساب أو نقل الإدارة.
    if (state.user) await refreshSession();
    if (!PAGE_TITLES[pageId]) pageId = "dashboard";
    if (pageId === "other_attachments") pageId = "other";
    if (!isAdmin() && (pageId === "departments" || pageId === "users" || pageId === "audit")) {
      pageId = "dashboard";
    }
    if (pageId === "incoming" && !hasDepartmentPermission("incoming")) {
      pageId = "dashboard";
    }
    if (pageId === "outgoing" && !hasDepartmentPermission("outgoing")) {
      pageId = "dashboard";
    }
    if (pageId === "other" && !hasAnyOtherPermission()) {
      pageId = "dashboard";
    }
    state.currentPage = pageId;
    document.querySelectorAll(".page").forEach(function (page) {
      page.classList.toggle("active", page.id === pageId);
    });
    document.querySelectorAll(".menu").forEach(function (button) {
      button.classList.toggle("active", button.dataset.page === pageId);
    });
    el("pageTitle").textContent = getPageTitle(pageId);
    var backBtn = el("backToDashboardButton");
    if (backBtn) {
      backBtn.hidden = (pageId === "dashboard");
    }
    if (pageId === "dashboard") {
      loadDashboardStats();
      loadDocumentsView("dashboard");
    } else if (pageId === "incoming" || pageId === "outgoing") {
      loadDocumentsView(pageId);
    } else if (pageId === "other") {
      loadDashboardStats();
      loadDocumentsView("other");
    } else if (pageId === "archive") {
      loadDepartmentsForSelects();
      loadArchivePartyOptions();
      loadDocumentsView("archive");
    } else if (pageId === "departments") {
      loadDepartmentListPage();
    } else if (pageId === "users") {
      if (isAdmin()) {
        loadDepartmentsForSelects();
        loadUsers();
      }
    } else if (pageId === "audit") {
      if (isAdmin()) loadAudit();
    } else if (pageId === "settings") {
      loadSettingsPage();
    } else if (pageId === "about") {
      await loadSystemSettings();
      loadSupportTickets();
    }
  }

  function debounce(callback, delay) {
    var timer = null;
    return function () {
      var args = arguments;
      var context = this;
      clearTimeout(timer);
      timer = setTimeout(function () {
        callback.apply(context, args);
      }, delay);
    };
  }

  function setupDateControl(input) {
    if (!input || input.dataset.dateControlInitialized) return;
    input.dataset.dateControlInitialized = "true";

    var wrapper = input.closest(".date-field");
    var picker = wrapper ? wrapper.querySelector(".date-native-picker") : null;
    var pickerBtn = wrapper ? wrapper.querySelector(".date-picker-btn") : null;

    input.readOnly = true;
    input.style.cursor = "pointer";

    var openCalendar = function () {
      if (!picker) return;
      if (typeof picker.showPicker === "function") {
        try {
          picker.showPicker();
        } catch (e) {
          picker.click();
        }
      } else {
        picker.click();
      }
    };

    input.addEventListener("click", openCalendar);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        openCalendar();
      } else if (!input.hasAttribute("required") && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (e.key !== "Tab" && e.key !== "Escape") {
        e.preventDefault();
      }
    });

    var _isoValue = "";
    var protoDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");

    Object.defineProperty(input, "value", {
      get: function () {
        return _isoValue;
      },
      set: function (val) {
        if (!val) {
          _isoValue = "";
          if (protoDesc) protoDesc.set.call(input, "");
          if (picker) picker.value = "";
          input.setCustomValidity("");
          return;
        }
        var isoMatch = String(val).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoMatch) {
          _isoValue = isoMatch[1] + "-" + isoMatch[2] + "-" + isoMatch[3];
          var disp = isoMatch[3] + "/" + isoMatch[2] + "/" + isoMatch[1];
          if (protoDesc) protoDesc.set.call(input, disp);
          if (picker) picker.value = _isoValue;
          input.setCustomValidity("");
          return;
        }
        var parsed = parseDateInput(String(val));
        if (parsed.valid) {
          _isoValue = parsed.iso;
          if (protoDesc) protoDesc.set.call(input, parsed.display || val);
          if (picker) picker.value = parsed.iso;
          input.setCustomValidity("");
          return;
        }
        _isoValue = "";
        if (protoDesc) protoDesc.set.call(input, val);
        input.setCustomValidity(parsed.error || "تاريخ غير صالح");
      },
      configurable: true
    });

    var handleInputOrChange = function () {
      var raw = protoDesc ? protoDesc.get.call(input).trim() : input.value.trim();
      if (!raw) {
        _isoValue = "";
        if (picker) picker.value = "";
        input.setCustomValidity("");
        return;
      }
      var parsed = parseDateInput(raw);
      if (parsed.valid) {
        _isoValue = parsed.iso;
        if (picker) picker.value = parsed.iso;
        input.setCustomValidity("");
      } else {
        _isoValue = "";
        input.setCustomValidity(parsed.error || "تاريخ غير صالح");
      }
    };

    input.addEventListener("input", handleInputOrChange);
    input.addEventListener("change", function () {
      handleInputOrChange();
      var raw = protoDesc ? protoDesc.get.call(input).trim() : input.value.trim();
      if (raw) {
        var parsed = parseDateInput(raw);
        if (parsed.valid && protoDesc && parsed.display) {
          protoDesc.set.call(input, parsed.display);
        }
      }
    });

    if (pickerBtn) {
      pickerBtn.addEventListener("click", openCalendar);
    }

    if (picker) {
      picker.addEventListener("change", function () {
        if (picker.value) {
          input.value = picker.value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    }
  }

  function initDateControls() {
    ["date", "dateFromFilter", "dateToFilter", "auditDateFrom", "auditDateTo"].forEach(function (id) {
      var input = el(id);
      if (input) setupDateControl(input);
    });
  }

  /* ========================================================================
     نظام الإشعارات والتنبيهات (In-App & Browser Notifications)
     ======================================================================== */
  function formatRelativeTime(dateStr) {
    if (!dateStr) return "";
    var d = new Date(dateStr);
    var now = new Date();
    var diffMs = now - d;
    var diffSec = Math.floor(diffMs / 1000);
    var diffMin = Math.floor(diffSec / 60);
    var diffHours = Math.floor(diffMin / 60);
    var diffDays = Math.floor(diffHours / 24);

    if (diffMin < 1) return _t("notification_just_now");
    if (diffMin < 60) return _t("notification_minutes_ago").replace("{m}", diffMin);
    if (diffHours < 24) return _t("notification_hours_ago").replace("{h}", diffHours);
    return _t("notification_days_ago").replace("{d}", diffDays);
  }

  function getNotificationIcon(type) {
    switch (type) {
      case "ticket":
        return "🎫";
      case "broadcast":
        return "📢";
      case "document":
        return "📄";
      default:
        return "🔔";
    }
  }

  function isSafeMarkdownLinkUrl(rawUrl) {
    var trimmed = String(rawUrl || "").trim();
    if (!trimmed) return false;
    if (/^\/api\/v1\/notifications\/broadcast-images\/[0-9a-f-]{36}$/i.test(trimmed)) return true;
    return /^(https?:\/\/|mailto:)/i.test(trimmed);
  }

  function isSafeMarkdownImageUrl(rawUrl) {
    var trimmed = String(rawUrl || "").trim();
    if (!trimmed) return false;
    if (/^\/api\/v1\/notifications\/broadcast-images\/[0-9a-f-]{36}$/i.test(trimmed)) return true;
    return /^https?:\/\//i.test(trimmed);
  }

  function renderMarkdownInline(escapedText) {
    var tokens = [];
    var text = escapedText.replace(/`([^`\n]+)`/g, function (_, code) {
      var idx = tokens.length;
      tokens.push("<code>" + code + "</code>");
      return "\x00MDTOK" + idx + "\x00";
    });
    // Images: ![alt](url)
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (_, alt, rawUrl) {
      var unescapedUrl = rawUrl.replace(/&amp;/g, "&");
      if (!isSafeMarkdownImageUrl(unescapedUrl)) return alt || "";
      var idx = tokens.length;
      tokens.push(
        '<img src="' + escapeHTML(unescapedUrl) + '" alt="' + alt + '" class="md-inline-image" data-md-preview-img="1" data-md-img-name="' + alt + '" loading="lazy" />'
      );
      return "\x00MDTOK" + idx + "\x00";
    });
    // Links: [label](url)
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, rawUrl) {
      var unescapedUrl = rawUrl.replace(/&amp;/g, "&");
      if (!isSafeMarkdownLinkUrl(unescapedUrl)) return label;
      var idx = tokens.length;
      tokens.push(
        '<a href="' + escapeHTML(unescapedUrl) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>"
      );
      return "\x00MDTOK" + idx + "\x00";
    });
    text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
    text = text.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    text = text.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");
    return text.replace(/\x00MDTOK(\d+)\x00/g, function (_, i) {
      return tokens[Number(i)] || "";
    });
  }

  function renderMarkdownSafe(raw) {
    var src = String(raw || "").replace(/\r\n?/g, "\n");
    if (!src.trim()) return "";
    // Extract fenced code blocks before line parsing
    var codeBlocks = [];
    src = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_, lang, code) {
      var idx = codeBlocks.length;
      codeBlocks.push("<pre><code>" + escapeHTML(code.replace(/\n$/, "")) + "</code></pre>");
      return "\n\x00MDBLOCK" + idx + "\x00\n";
    });

    var lines = src.split("\n");
    var html = [];
    var i = 0;

    function isTableDivider(line) {
      return /^\|?[\s:|-]+\|[\s:|-]*$/.test(line.trim()) && line.indexOf("-") !== -1;
    }
    function splitTableRow(line) {
      var cleaned = line.trim().replace(/^\|/, "").replace(/\|$/, "");
      return cleaned.split("|").map(function (c) { return c.trim(); });
    }

    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }
      var blockMatch = trimmed.match(/^\x00MDBLOCK(\d+)\x00$/);
      if (blockMatch) {
        html.push(codeBlocks[Number(blockMatch[1])] || "");
        i += 1;
        continue;
      }
      // Horizontal rule
      if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
        html.push("<hr />");
        i += 1;
        continue;
      }
      // Heading
      var headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        var lvl = headingMatch[1].length;
        html.push("<h" + lvl + ">" + renderMarkdownInline(escapeHTML(headingMatch[2])) + "</h" + lvl + ">");
        i += 1;
        continue;
      }
      // Blockquote
      if (/^>\s?/.test(trimmed)) {
        var qLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(renderMarkdownInline(escapeHTML(lines[i].trim().replace(/^>\s?/, ""))));
          i += 1;
        }
        html.push("<blockquote>" + qLines.join("<br />") + "</blockquote>");
        continue;
      }
      // Table
      if (trimmed.indexOf("|") !== -1 && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
        var headers = splitTableRow(trimmed);
        i += 2;
        var thead = "<thead><tr>" + headers.map(function (h) {
          return "<th>" + renderMarkdownInline(escapeHTML(h)) + "</th>";
        }).join("") + "</tr></thead>";
        var tbodyRows = [];
        while (i < lines.length && lines[i].trim().indexOf("|") !== -1) {
          var cells = splitTableRow(lines[i].trim());
          tbodyRows.push("<tr>" + headers.map(function (_, colIdx) {
            return "<td>" + renderMarkdownInline(escapeHTML(cells[colIdx] || "")) + "</td>";
          }).join("") + "</tr>");
          i += 1;
        }
        html.push("<table>" + thead + "<tbody>" + tbodyRows.join("") + "</tbody></table>");
        continue;
      }
      // Unordered / task list
      if (/^[-*+]\s+/.test(trimmed)) {
        var ulItems = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          var content = lines[i].trim().replace(/^[-*+]\s+/, "");
          var taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            var checked = taskMatch[1].toLowerCase() === "x" ? " checked" : "";
            ulItems.push('<li><input type="checkbox" class="md-task-box" disabled' + checked + " />" + renderMarkdownInline(escapeHTML(taskMatch[2])) + "</li>");
          } else {
            ulItems.push("<li>" + renderMarkdownInline(escapeHTML(content)) + "</li>");
          }
          i += 1;
        }
        html.push("<ul>" + ulItems.join("") + "</ul>");
        continue;
      }
      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        var olItems = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          olItems.push("<li>" + renderMarkdownInline(escapeHTML(lines[i].trim().replace(/^\d+\.\s+/, ""))) + "</li>");
          i += 1;
        }
        html.push("<ol>" + olItems.join("") + "</ol>");
        continue;
      }
      // Paragraph
      var pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^\x00MDBLOCK(\d+)\x00$/.test(lines[i].trim()) &&
        !/^(#{1,6})\s+/.test(lines[i].trim()) &&
        !/^>\s?/.test(lines[i].trim()) &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !/^(?:---+|\*\*\*+|___+)$/.test(lines[i].trim())
      ) {
        pLines.push(renderMarkdownInline(escapeHTML(lines[i])));
        i += 1;
      }
      html.push("<p>" + pLines.join("<br />") + "</p>");
    }
    return html.join("");
  }

  function stripMarkdownPlain(raw) {
    return String(raw || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^[#>*\-+\d.]+\s+/gm, "")
      .replace(/[`*_~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function renderBroadcastGallery(galleryEl, bodyText, attachments) {
    if (!galleryEl) return;
    var list = Array.isArray(attachments) ? attachments : [];
    var text = String(bodyText || "");
    var nonInline = list.filter(function (att) {
      return att && att.url && text.indexOf(att.url) === -1;
    });
    if (!nonInline.length) {
      galleryEl.innerHTML = "";
      galleryEl.hidden = true;
      return;
    }
    galleryEl.innerHTML = nonInline
      .map(function (att) {
        return (
          '<img src="' + escapeHTML(att.url) + '" alt="' + escapeHTML(att.name || "") +
          '" class="notif-gallery-img" data-md-preview-img="1" data-md-img-name="' +
          escapeHTML(att.name || "") + '" loading="lazy" />'
        );
      })
      .join("");
    galleryEl.hidden = false;
  }

  function getBroadcastAudienceLabel(audience) {
    if (audience === "employees") return _t("broadcast_audience_employees");
    if (audience === "admins") return _t("broadcast_audience_admins");
    if (audience === "departments") return _t("broadcast_audience_departments");
    if (audience === "users") return _t("broadcast_audience_users");
    return _t("broadcast_audience_all");
  }

  function showAnnouncementPopupItem(item, totalPending) {
    var modal = el("announcementPopupModal");
    if (!modal || !item) return;
    state.activePopupNotificationId = item.id;
    if (el("announcementPopupTitle")) {
      el("announcementPopupTitle").textContent = item.title || _t("announcement_popup_badge");
    }
    var metaParts = [];
    if (item.actorName) {
      metaParts.push("<span>" + escapeHTML(_t("notif_sent_by", { name: item.actorName })) + "</span>");
    }
    if (item.metadata && item.metadata.audience) {
      metaParts.push('<span class="broadcast-audience-badge">' + escapeHTML(getBroadcastAudienceLabel(item.metadata.audience)) + "</span>");
    }
    if (item.createdAt) {
      metaParts.push("<span>" + escapeHTML(formatDateTime(item.createdAt)) + "</span>");
    }
    if (el("announcementPopupMeta")) {
      el("announcementPopupMeta").innerHTML = metaParts.join("");
      el("announcementPopupMeta").hidden = metaParts.length === 0;
    }
    if (el("announcementPopupBody")) {
      el("announcementPopupBody").innerHTML = renderMarkdownSafe(item.body || "");
    }
    renderBroadcastGallery(el("announcementPopupGallery"), item.body || "", item.attachments || []);
    var counter = el("announcementPopupCounter");
    if (counter) {
      if (totalPending > 1) {
        counter.textContent = _t("announcement_counter", { current: 1, total: totalPending });
        counter.hidden = false;
      } else {
        counter.hidden = true;
      }
    }
    showModal("announcementPopupModal");
  }

  function maybeShowNextAnnouncementPopup() {
    if (!state.user) return;
    var modal = el("announcementPopupModal");
    if (!modal) return;
    var queue = Array.isArray(state.pendingPopupNotifications) ? state.pendingPopupNotifications : [];
    if (!queue.length) {
      state.activePopupNotificationId = null;
      return;
    }
    if (modal.classList.contains("show") && state.activePopupNotificationId) {
      return;
    }
    showAnnouncementPopupItem(queue[0], queue.length);
  }

  async function dismissActiveAnnouncementPopup() {
    var activeId = state.activePopupNotificationId;
    if (!activeId) {
      hideModal("announcementPopupModal");
      return;
    }
    var btn = el("announcementPopupDismissBtn");
    if (btn) btn.disabled = true;
    try {
      var res = await api.post("/notifications/" + encodeURIComponent(activeId) + "/dismiss-popup");
      state.pendingPopupNotifications = (state.pendingPopupNotifications || []).filter(function (n) {
        return n.id !== activeId;
      });
      state.notifications = (state.notifications || []).map(function (n) {
        return n.id === activeId ? Object.assign({}, n, { isRead: true }) : n;
      });
      if (res && typeof res.unreadCount === "number") {
        state.unreadNotificationsCount = res.unreadCount;
      }
      var badge = el("notificationsBadge");
      if (badge) {
        if (state.unreadNotificationsCount > 0) {
          badge.textContent = state.unreadNotificationsCount > 99 ? "99+" : state.unreadNotificationsCount;
          badge.classList.remove("is-hidden");
        } else {
          badge.classList.add("is-hidden");
        }
      }
      renderNotificationsDropdown();
      state.activePopupNotificationId = null;
      hideModal("announcementPopupModal");
      maybeShowNextAnnouncementPopup();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function openNotificationViewModal(opts) {
    var modal = el("notificationViewModal");
    if (!modal) return;
    var dropdown = el("notificationsDropdown");
    var bellBtn = el("notificationsBellBtn");
    if (dropdown && !dropdown.classList.contains("is-hidden")) {
      dropdown.classList.add("is-hidden");
      if (bellBtn) bellBtn.setAttribute("aria-expanded", "false");
    }
    var icon = getNotificationIcon(opts.type || "broadcast");
    if (el("notifViewTitle")) {
      el("notifViewTitle").textContent = icon + " " + (opts.title || _t("notifications_title"));
    }
    var metaParts = [];
    if (opts.senderName) {
      metaParts.push("<span>" + escapeHTML(_t("notif_sent_by", { name: opts.senderName })) + "</span>");
    }
    if (opts.audience) {
      metaParts.push('<span class="broadcast-audience-badge">' + escapeHTML(getBroadcastAudienceLabel(opts.audience)) + "</span>");
    }
    if (opts.createdAt) {
      metaParts.push("<span>" + escapeHTML(formatDateTime(opts.createdAt)) + "</span>");
    }
    if (el("notifViewMeta")) {
      el("notifViewMeta").innerHTML = metaParts.join("");
      el("notifViewMeta").hidden = metaParts.length === 0;
    }
    if (el("notifViewBody")) {
      el("notifViewBody").innerHTML = renderMarkdownSafe(opts.body || "");
    }
    renderBroadcastGallery(el("notifViewGallery"), opts.body || "", opts.attachments || []);
    showModal("notificationViewModal");
  }

  function sendBrowserNotification(title, body, link) {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    try {
      var n = new Notification(title, {
        body: body,
        icon: "./img/logo.svg",
        badge: "./img/logo.svg"
      });
      n.onclick = function () {
        window.focus();
        if (link) {
          handleNotificationNavigation(link);
        }
        n.close();
      };
    } catch (e) {
      /* ignore */
    }
  }

  function handleNotificationNavigation(link) {
    if (!link) return;
    var dropdown = el("notificationsDropdown");
    if (dropdown) dropdown.classList.add("is-hidden");

    if (link.indexOf("#about") === 0) {
      showPage("about");
      var match = link.match(/ticket=([a-f0-9\-]+)/i);
      if (match && match[1]) {
        openTicketChat(match[1]);
      }
    } else if (link === "#incoming") {
      showPage("incoming");
    } else if (link === "#outgoing") {
      showPage("outgoing");
    } else if (link === "#archive") {
      showPage("archive");
    } else if (link.indexOf("#") === 0) {
      var pageName = link.slice(1);
      if (pageName) showPage(pageName);
    }
  }

  async function fetchNotifications() {
    if (!state.user) return;
    try {
      var res = await api.get("/notifications?limit=30");
      if (!res || !Array.isArray(res.items)) return;

      var newItems = res.items;
      var unreadCount = typeof res.unreadCount === "number" ? res.unreadCount : 0;
      state.unreadNotificationsCount = unreadCount;
      state.notifications = newItems;
      state.pendingPopupNotifications = Array.isArray(res.pendingPopups) ? res.pendingPopups : [];

      // Update Bell Badge
      var badge = el("notificationsBadge");
      if (badge) {
        if (unreadCount > 0) {
          badge.textContent = unreadCount > 99 ? "99+" : unreadCount;
          badge.classList.remove("is-hidden");
        } else {
          badge.classList.add("is-hidden");
        }
      }

      // Detect newly arrived unread notifications
      if (state.hasFetchedNotificationsOnce) {
        newItems.forEach(function (item) {
          if (!item.isRead && !state.seenNotificationIds.has(item.id)) {
            // Trigger native browser notification
            sendBrowserNotification(item.title, item.body, item.link);
            // Also show in-app toast
            toast(item.title + ": " + item.body);
          }
        });
      }
      state.hasFetchedNotificationsOnce = true;

      newItems.forEach(function (item) {
        state.seenNotificationIds.add(item.id);
      });

      renderNotificationsDropdown();
      maybeShowNextAnnouncementPopup();
    } catch (e) {
      /* ignore network poll errors */
    }
  }

  function renderNotificationsDropdown() {
    var listEl = el("notificationsList");
    if (!listEl) return;

    if (!state.notifications || state.notifications.length === 0) {
      listEl.innerHTML = '<div class="notifications-empty">' + escapeHTML(_t("no_notifications")) + '</div>';
      return;
    }

    var html = "";
    state.notifications.forEach(function (item) {
      var unreadClass = item.isRead ? "" : " unread";
      var icon = getNotificationIcon(item.type);
      var timeStr = formatRelativeTime(item.createdAt);
      var hasImages =
        (Array.isArray(item.attachments) && item.attachments.length > 0) ||
        Boolean(item.metadata && item.metadata.hasImages);
      var imgBadge = hasImages
        ? ' <span class="notif-img-badge" title="' + escapeHTML(_t("md_images_badge")) + '">📷</span>'
        : "";
      var plainBody = stripMarkdownPlain(item.body || "");
      html +=
        '<div class="notification-item' + unreadClass + '" data-id="' + escapeHTML(item.id) + '" data-link="' + escapeHTML(item.link || "") + '">' +
        '  <span class="notification-icon" aria-hidden="true">' + icon + '</span>' +
        '  <div class="notification-content">' +
        '    <div class="notification-item-title">' + escapeHTML(item.title) + imgBadge + '</div>' +
        '    <div class="notification-item-body">' + escapeHTML(plainBody) + '</div>' +
        '    <div class="notification-item-time">' + escapeHTML(timeStr) + '</div>' +
        '  </div>' +
        '  <div class="notification-item-actions">' +
        (!item.isRead ? '    <span class="notification-unread-dot" aria-hidden="true"></span>' : '') +
        '    <button type="button" class="notification-delete-btn" data-id="' + escapeHTML(item.id) + '" title="' + escapeHTML(_t("delete_notification")) + '" aria-label="' + escapeHTML(_t("delete_notification")) + '">✕</button>' +
        '  </div>' +
        '</div>';
    });

    listEl.innerHTML = html;

    // Attach delete button events
    var deleteBtns = listEl.querySelectorAll(".notification-delete-btn");
    deleteBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var id = btn.getAttribute("data-id");
        if (id) {
          deleteNotificationItem(id);
        }
      });
    });

    // Attach click events
    var itemEls = listEl.querySelectorAll(".notification-item");
    itemEls.forEach(function (itemEl) {
      itemEl.addEventListener("click", async function (e) {
        if (e.target.closest(".notification-delete-btn")) return;
        var id = itemEl.getAttribute("data-id");
        var link = itemEl.getAttribute("data-link");
        var itemObj = state.notifications.find(function (n) { return n.id === id; });
        if (id) {
          try {
            await api.patch("/notifications/" + id + "/read");
            if (itemObj) itemObj.isRead = true;
            if (state.unreadNotificationsCount > 0) {
              state.unreadNotificationsCount--;
              var badge = el("notificationsBadge");
              if (badge) {
                if (state.unreadNotificationsCount > 0) {
                  badge.textContent = state.unreadNotificationsCount > 99 ? "99+" : state.unreadNotificationsCount;
                  badge.classList.remove("is-hidden");
                } else {
                  badge.classList.add("is-hidden");
                }
              }
            }
            itemEl.classList.remove("unread");
            var dot = itemEl.querySelector(".notification-unread-dot");
            if (dot) dot.remove();
          } catch (err) {
            /* ignore */
          }
        }
        if (link) {
          handleNotificationNavigation(link);
        } else if (itemObj) {
          openNotificationViewModal({
            type: itemObj.type,
            title: itemObj.title,
            body: itemObj.body,
            attachments: itemObj.attachments || [],
            senderName: itemObj.actorName || null,
            audience: itemObj.metadata && itemObj.metadata.audience ? itemObj.metadata.audience : null,
            createdAt: itemObj.createdAt
          });
        }
      });
    });
  }

  async function deleteNotificationItem(id) {
    try {
      var itemObj = state.notifications.find(function (n) { return n.id === id; });
      var wasUnread = itemObj && !itemObj.isRead;
      await api.del("/notifications/" + id);
      state.notifications = state.notifications.filter(function (n) { return n.id !== id; });
      if (wasUnread && state.unreadNotificationsCount > 0) {
        state.unreadNotificationsCount--;
        var badge = el("notificationsBadge");
        if (badge) {
          if (state.unreadNotificationsCount > 0) {
            badge.textContent = state.unreadNotificationsCount > 99 ? "99+" : state.unreadNotificationsCount;
            badge.classList.remove("is-hidden");
          } else {
            badge.classList.add("is-hidden");
          }
        }
      }
      renderNotificationsDropdown();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  async function clearAllNotificationsHandler() {
    if (!state.notifications || state.notifications.length === 0) return;
    try {
      await api.del("/notifications");
      state.notifications = [];
      state.unreadNotificationsCount = 0;
      var badge = el("notificationsBadge");
      if (badge) badge.classList.add("is-hidden");
      renderNotificationsDropdown();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  async function markAllNotificationsReadHandler() {
    try {
      await api.post("/notifications/read-all");
      state.unreadNotificationsCount = 0;
      state.notifications.forEach(function (item) {
        item.isRead = true;
      });
      var badge = el("notificationsBadge");
      if (badge) badge.classList.add("is-hidden");
      renderNotificationsDropdown();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  function updateBroadcastsBatchBar() {
    var bar = el("broadcastsBatchBar");
    var countEl = el("broadcastsSelectedCount");
    var size = state.selectedBroadcastIds.size;
    if (countEl) countEl.textContent = String(size);
    if (bar) bar.hidden = size === 0;
  }

  function collectBroadcastTargetSelection() {
    var audience = el("broadcastAudience") ? el("broadcastAudience").value : "all";
    var departmentIds = [];
    var userIds = [];
    if (audience === "departments") {
      Object.keys(state.broadcastDeptModes || {}).forEach(function (deptId) {
        if (state.broadcastDeptModes[deptId] === "all") {
          departmentIds.push(deptId);
        }
      });
      state.broadcastSelectedUserIds.forEach(function (uid) {
        userIds.push(uid);
      });
    } else if (audience === "users") {
      state.broadcastSelectedUserIds.forEach(function (uid) {
        userIds.push(uid);
      });
    }
    return {
      audience: audience,
      departmentIds: departmentIds,
      userIds: userIds
    };
  }

  function updateBroadcastTargetSummary() {
    var summaryEl = el("broadcastTargetSummary");
    if (!summaryEl) return;
    var sel = collectBroadcastTargetSelection();
    if (sel.audience !== "departments" && sel.audience !== "users") {
      summaryEl.textContent = "";
      return;
    }
    var users = (state.broadcastTargets && state.broadcastTargets.users) || [];
    var deptSet = new Set(sel.departmentIds);
    var userSet = new Set(sel.userIds);
    var matchedCount = 0;
    users.forEach(function (u) {
      if (userSet.has(u.id) || (u.departmentId && deptSet.has(u.departmentId))) {
        matchedCount += 1;
      }
    });
    summaryEl.textContent = _t("broadcast_target_summary", { count: matchedCount });
  }

  function renderBroadcastTargetPicker() {
    var picker = el("broadcastTargetPicker");
    var deptWrap = el("broadcastDeptPickerWrap");
    var userWrap = el("broadcastUserPickerWrap");
    var audienceEl = el("broadcastAudience");
    if (!picker || !audienceEl) return;
    var audience = audienceEl.value;
    var showDept = audience === "departments";
    var showUsers = audience === "users";
    picker.hidden = !showDept && !showUsers;
    if (deptWrap) deptWrap.hidden = !showDept;
    if (userWrap) userWrap.hidden = !showUsers;

    var depts = (state.broadcastTargets && state.broadcastTargets.departments) || [];
    var users = (state.broadcastTargets && state.broadcastTargets.users) || [];

    if (showDept && el("broadcastDeptPickerList")) {
      if (!depts.length) {
        el("broadcastDeptPickerList").innerHTML = '<div class="empty">' + escapeHTML(_t("broadcast_no_targets_found")) + "</div>";
      } else {
        el("broadcastDeptPickerList").innerHTML = depts
          .map(function (dept) {
            var mode = state.broadcastDeptModes[dept.id] || "";
            var isChecked = mode === "all" || mode === "specific";
            var deptUsers = users.filter(function (u) {
              return u.departmentId === dept.id;
            });
            var usersHtml = "";
            if (mode === "specific") {
              usersHtml = deptUsers.length
                ? '<div class="broadcast-dept-users">' +
                  deptUsers
                    .map(function (u) {
                      var checked = state.broadcastSelectedUserIds.has(u.id) ? " checked" : "";
                      return (
                        '<label class="broadcast-user-item">' +
                        '<input type="checkbox" data-broadcast-user-check="' + escapeHTML(u.id) + '"' + checked + " />" +
                        "<span>" + escapeHTML(u.displayName) + "</span>" +
                        "</label>"
                      );
                    })
                    .join("") +
                  "</div>"
                : '<div class="broadcast-dept-users"><small>' + escapeHTML(_t("broadcast_no_targets_found")) + "</small></div>";
            }
            return (
              '<div class="broadcast-dept-card">' +
              '<div class="broadcast-dept-card-head">' +
              '<label class="broadcast-dept-check">' +
              '<input type="checkbox" data-broadcast-dept-check="' + escapeHTML(dept.id) + '"' + (isChecked ? " checked" : "") + " />" +
              "<span>" + escapeHTML(dept.name) + " (" + deptUsers.length + ")</span>" +
              "</label>" +
              (isChecked
                ? '<div class="broadcast-dept-mode">' +
                  '<button type="button" class="broadcast-dept-mode-btn' + (mode === "all" ? " active" : "") + '" data-broadcast-dept-mode="all" data-dept-id="' + escapeHTML(dept.id) + '">' + escapeHTML(_t("broadcast_dept_mode_all")) + "</button>" +
                  '<button type="button" class="broadcast-dept-mode-btn' + (mode === "specific" ? " active" : "") + '" data-broadcast-dept-mode="specific" data-dept-id="' + escapeHTML(dept.id) + '">' + escapeHTML(_t("broadcast_dept_mode_specific")) + "</button>" +
                  "</div>"
                : "") +
              "</div>" +
              usersHtml +
              "</div>"
            );
          })
          .join("");
      }
    }

    if (showUsers && el("broadcastUserPickerList")) {
      var deptFilterSelect = el("broadcastUserPickerDeptFilter");
      if (deptFilterSelect) {
        var prevDept = state.broadcastUserDeptFilter || "";
        deptFilterSelect.innerHTML =
          '<option value="">' + escapeHTML(_t("all_departments")) + "</option>" +
          depts
            .map(function (d) {
              return '<option value="' + escapeHTML(d.id) + '">' + escapeHTML(d.name) + "</option>";
            })
            .join("");
        deptFilterSelect.value = prevDept;
      }
      var search = (state.broadcastUserSearch || "").trim().toLowerCase();
      var deptFilter = state.broadcastUserDeptFilter || "";
      var filtered = users.filter(function (u) {
        if (deptFilter && u.departmentId !== deptFilter) return false;
        if (search) {
          var hay = ((u.displayName || "") + " " + (u.username || "") + " " + (u.departmentName || "")).toLowerCase();
          if (hay.indexOf(search) === -1) return false;
        }
        return true;
      });
      el("broadcastUserPickerList").innerHTML = filtered.length
        ? filtered
            .map(function (u) {
              var checked = state.broadcastSelectedUserIds.has(u.id) ? " checked" : "";
              return (
                '<label class="broadcast-user-item">' +
                '<input type="checkbox" data-broadcast-user-check="' + escapeHTML(u.id) + '"' + checked + " />" +
                "<span>" + escapeHTML(u.displayName) + "</span>" +
                "<small>" + escapeHTML(u.departmentName || "—") + "</small>" +
                "</label>"
              );
            })
            .join("")
        : '<div class="empty">' + escapeHTML(_t("broadcast_no_targets_found")) + "</div>";
    }

    updateBroadcastTargetSummary();
  }

  async function loadBroadcastTargets() {
    if (!isAdmin() || !el("broadcastAudience")) return;
    try {
      var res = await api.get("/notifications/broadcast-targets");
      state.broadcastTargets = {
        departments: Array.isArray(res && res.departments) ? res.departments : [],
        users: Array.isArray(res && res.users) ? res.users : []
      };
      renderBroadcastTargetPicker();
    } catch (_) {
      /* ignore target fetch error */
    }
  }

  function formatBroadcastTargetDetail(item) {
    var parts = [];
    if (Array.isArray(item.targetDepartmentNames) && item.targetDepartmentNames.length) {
      parts.push(item.targetDepartmentNames.join("، "));
    }
    if (Array.isArray(item.targetUserNames) && item.targetUserNames.length) {
      var shown = item.targetUserNames.slice(0, 3).join("، ");
      if (item.targetUserNames.length > 3) {
        shown += " (+" + (item.targetUserNames.length - 3) + ")";
      }
      parts.push(shown);
    }
    return parts.join(" — ");
  }

  function renderBroadcastHistory() {
    var container = el("broadcastsTable");
    var pager = el("broadcastsPager");
    if (!container) return;

    var items = state.broadcasts || [];
    if (!items.length) {
      container.innerHTML = '<div class="empty">' + escapeHTML(_t("broadcast_empty")) + "</div>";
      if (pager) pager.innerHTML = "";
      updateBroadcastsBatchBar();
      return;
    }

    var allChecked = items.every(function (item) {
      return state.selectedBroadcastIds.has(item.id);
    });

    var rowsHtml = items
      .map(function (item) {
        var checked = state.selectedBroadcastIds.has(item.id) ? " checked" : "";
        var popupBadge = item.isPopup
          ? '<span class="broadcast-popup-badge">📢 ' + escapeHTML(_t("broadcast_popup_badge")) + "</span>"
          : "";
        var imgCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
        var imgBadge = imgCount
          ? '<span class="notif-img-badge" title="' + escapeHTML(_t("md_images_badge")) + '"> 📷 ' + imgCount + "</span>"
          : "";
        var targetDetail = formatBroadcastTargetDetail(item);
        return (
          "<tr>" +
          '<td class="col-select"><input type="checkbox" class="broadcast-select-checkbox" data-id="' + escapeHTML(item.id) + '" aria-label="select"' + checked + " /></td>" +
          "<td><strong>" + escapeHTML(item.title) + "</strong>" + popupBadge + imgBadge + "</td>" +
          '<td><span class="broadcast-audience-badge">' + escapeHTML(getBroadcastAudienceLabel(item.audience)) + "</span>" +
          (targetDetail ? '<span class="broadcast-target-detail">' + escapeHTML(targetDetail) + "</span>" : "") +
          "</td>" +
          "<td>" + escapeHTML(String(item.recipientCount || 0)) + "</td>" +
          "<td>" + escapeHTML(item.sentByName || "—") + "</td>" +
          "<td>" + escapeHTML(formatDateTime(item.createdAt)) + "</td>" +
          '<td><div class="action-buttons">' +
          '<button type="button" class="small-button" data-broadcast-action="view" data-id="' + escapeHTML(item.id) + '">' + escapeHTML(_t("view")) + "</button>" +
          '<button type="button" class="small-button delete-button" data-broadcast-action="delete" data-id="' + escapeHTML(item.id) + '">' + escapeHTML(_t("delete")) + "</button>" +
          "</div></td>" +
          "</tr>"
        );
      })
      .join("");

    container.innerHTML =
      '<div class="table-wrap"><table><thead><tr>' +
      '<th class="col-select"><input type="checkbox" id="selectAllBroadcasts" class="table-select-all" aria-label="select all"' + (allChecked ? " checked" : "") + " /></th>" +
      "<th>" + escapeHTML(_t("broadcast_col_title")) + "</th>" +
      "<th>" + escapeHTML(_t("broadcast_col_audience")) + "</th>" +
      "<th>" + escapeHTML(_t("broadcast_col_recipients")) + "</th>" +
      "<th>" + escapeHTML(_t("broadcast_col_sender")) + "</th>" +
      "<th>" + escapeHTML(_t("broadcast_col_date")) + "</th>" +
      "<th>" + escapeHTML(_t("col_actions")) + "</th>" +
      "</tr></thead><tbody>" +
      rowsHtml +
      "</tbody></table></div>";

    if (pager) {
      var f = state.broadcastsFilter;
      var totalPages = Math.max(1, Math.ceil((state.broadcastsTotal || 0) / f.pageSize));
      pager.innerHTML =
        '<button type="button" class="small-button" data-broadcast-pager="prev"' + (f.page <= 1 ? " disabled" : "") + ">" + escapeHTML(_t("pager_prev")) + "</button>" +
        '<span class="pager-info">' + escapeHTML(_t("pager_info", { page: f.page, totalPages: totalPages, total: state.broadcastsTotal || 0 })) + "</span>" +
        '<button type="button" class="small-button" data-broadcast-pager="next"' + (f.page >= totalPages ? " disabled" : "") + ">" + escapeHTML(_t("pager_next")) + "</button>";
    }

    updateBroadcastsBatchBar();
  }

  async function loadBroadcastHistory() {
    if (!isAdmin() || !el("broadcastsTable")) return;
    loadBroadcastTargets();
    try {
      var f = state.broadcastsFilter;
      var res = await api.get("/notifications/broadcasts", {
        q: f.q || undefined,
        page: f.page,
        pageSize: f.pageSize
      });
      state.broadcasts = Array.isArray(res.items) ? res.items : [];
      state.broadcastsTotal = typeof res.total === "number" ? res.total : 0;
      renderBroadcastHistory();
    } catch (err) {
      renderEmpty(el("broadcastsTable"), errorMessage(err));
    }
  }

  function insertTextAtCursor(textarea, snippet) {
    if (!textarea) return;
    var start = textarea.selectionStart != null ? textarea.selectionStart : textarea.value.length;
    var end = textarea.selectionEnd != null ? textarea.selectionEnd : textarea.value.length;
    textarea.value = textarea.value.slice(0, start) + snippet + textarea.value.slice(end);
    var pos = start + snippet.length;
    textarea.selectionStart = pos;
    textarea.selectionEnd = pos;
    textarea.focus();
  }

  function applyBroadcastMdAction(action) {
    var ta = el("broadcastBody");
    if (!ta) return;
    var start = ta.selectionStart != null ? ta.selectionStart : 0;
    var end = ta.selectionEnd != null ? ta.selectionEnd : 0;
    var selected = ta.value.slice(start, end);
    var replacement = selected;
    if (action === "heading") replacement = "## " + (selected || "عنوان");
    else if (action === "bold") replacement = "**" + (selected || "نص عريض") + "**";
    else if (action === "italic") replacement = "*" + (selected || "نص مائل") + "*";
    else if (action === "strike") replacement = "~~" + (selected || "نص") + "~~";
    else if (action === "quote") replacement = "> " + (selected || "اقتباس");
    else if (action === "ul") replacement = "- " + (selected || "عنصر");
    else if (action === "ol") replacement = "1. " + (selected || "عنصر");
    else if (action === "code") replacement = selected.indexOf("\n") !== -1 ? "```\n" + selected + "\n```" : "`" + (selected || "كود") + "`";
    else if (action === "link") replacement = "[" + (selected || "نص الرابط") + "](https://)";
    ta.value = ta.value.slice(0, start) + replacement + ta.value.slice(end);
    ta.focus();
    ta.selectionStart = start;
    ta.selectionEnd = start + replacement.length;
  }

  function setBroadcastEditorTab(tab) {
    var isPreview = tab === "preview";
    var ta = el("broadcastBody");
    var preview = el("broadcastBodyPreview");
    document.querySelectorAll("#broadcastMdEditor .md-tab-btn").forEach(function (btn) {
      var active = btn.dataset.mdTab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (ta) ta.hidden = isPreview;
    if (preview) {
      preview.hidden = !isPreview;
      if (isPreview) {
        var html = renderMarkdownSafe(ta ? ta.value : "");
        preview.innerHTML = html || '<div class="empty">' + escapeHTML(_t("md_preview_empty")) + "</div>";
      }
    }
  }

  function renderBroadcastDraftAttachments() {
    var container = el("broadcastDraftAttachments");
    if (!container) return;
    var list = state.broadcastDraftAttachments || [];
    if (!list.length) {
      container.innerHTML = "";
      container.hidden = true;
      return;
    }
    container.innerHTML = list
      .map(function (att) {
        return (
          '<div class="broadcast-draft-chip">' +
          '<img src="' + escapeHTML(att.url) + '" alt="' + escapeHTML(att.name) + '" class="broadcast-draft-thumb" data-md-preview-img="1" data-md-img-name="' + escapeHTML(att.name) + '" />' +
          '<div class="broadcast-draft-meta">' +
          "<strong>" + escapeHTML(att.name) + "</strong>" +
          "<small>" + escapeHTML(formatBytes(att.sizeBytes)) + "</small>" +
          "</div>" +
          '<div class="broadcast-draft-actions">' +
          '<button type="button" class="small-button secondary-button" data-draft-img-action="insert" data-id="' + escapeHTML(att.id) + '">' + escapeHTML(_t("md_insert_image")) + "</button>" +
          '<button type="button" class="small-button delete-button" data-draft-img-action="remove" data-id="' + escapeHTML(att.id) + '" aria-label="remove">✕</button>' +
          "</div></div>"
        );
      })
      .join("");
    container.hidden = false;
  }

  async function uploadBroadcastImages(fileList, insertInline) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return f && /^image\/(png|jpeg|webp|gif)$/i.test(f.type || "");
    });
    if (!files.length) return;
    toast(_t("md_uploading_image"));
    var uploadedCount = 0;
    for (var i = 0; i < files.length; i += 1) {
      var fd = new FormData();
      fd.append("file", files[i]);
      try {
        var res = await api.postForm("/notifications/broadcast-images", fd);
        if (res && res.id) {
          state.broadcastDraftAttachments.push(res);
          uploadedCount += 1;
          if (insertInline) {
            var alt = String(res.name || "image").replace(/[\[\]]/g, "");
            insertTextAtCursor(el("broadcastBody"), "\n![" + alt + "](" + res.url + ")\n");
          }
        }
      } catch (err) {
        toast(errorMessage(err), "error");
      }
    }
    renderBroadcastDraftAttachments();
    if (uploadedCount > 0) {
      toast(_t("md_image_uploaded"));
    }
  }

  async function submitBroadcastForm(event) {
    event.preventDefault();
    if (!isAdmin()) return;
    showFormError("broadcastFormError", "");
    var sel = collectBroadcastTargetSelection();
    var audience = sel.audience;
    var title = el("broadcastTitle").value.trim();
    var body = el("broadcastBody").value.trim();
    var isPopup = Boolean(el("broadcastIsPopup") && el("broadcastIsPopup").checked);
    var attachmentIds = (state.broadcastDraftAttachments || []).map(function (a) { return a.id; });
    if (!title || !body) {
      showFormError("broadcastFormError", "عنوان الإشعار ونص الرسالة مطلوبان.");
      return;
    }
    if ((audience === "departments" || audience === "users") && !sel.departmentIds.length && !sel.userIds.length) {
      showFormError("broadcastFormError", _t("broadcast_target_required"));
      return;
    }
    var btn = el("sendBroadcastBtn");
    if (btn) btn.disabled = true;
    try {
      var created = await api.post("/notifications/broadcasts", {
        audience: audience,
        title: title,
        body: body,
        isPopup: isPopup,
        departmentIds: sel.departmentIds,
        userIds: sel.userIds,
        attachmentIds: attachmentIds
      });
      el("broadcastTitle").value = "";
      el("broadcastBody").value = "";
      if (el("broadcastIsPopup")) el("broadcastIsPopup").checked = false;
      state.broadcastDeptModes = {};
      state.broadcastSelectedUserIds.clear();
      state.broadcastDraftAttachments = [];
      renderBroadcastDraftAttachments();
      setBroadcastEditorTab("write");
      renderBroadcastTargetPicker();
      if (created.recipientCount > 0) {
        toast(_t("broadcast_sent_toast", { count: created.recipientCount }));
      } else {
        toast(_t("broadcast_sent_zero_toast"));
      }
      state.broadcastsFilter.page = 1;
      await loadBroadcastHistory();
    } catch (err) {
      showFormError("broadcastFormError", errorMessage(err));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function initBroadcastAdminPanel() {
    var form = el("broadcastForm");
    if (form) form.addEventListener("submit", submitBroadcastForm);

    var audienceEl = el("broadcastAudience");
    if (audienceEl) {
      audienceEl.addEventListener("change", function () {
        if (!state.broadcastTargets.departments.length && !state.broadcastTargets.users.length) {
          loadBroadcastTargets();
        }
        renderBroadcastTargetPicker();
      });
    }

    var deptListEl = el("broadcastDeptPickerList");
    if (deptListEl) {
      deptListEl.addEventListener("change", function (event) {
        var deptCheck = event.target.closest("[data-broadcast-dept-check]");
        if (deptCheck) {
          var deptId = deptCheck.dataset.broadcastDeptCheck;
          if (deptCheck.checked) {
            state.broadcastDeptModes[deptId] = "all";
          } else {
            delete state.broadcastDeptModes[deptId];
            ((state.broadcastTargets && state.broadcastTargets.users) || []).forEach(function (u) {
              if (u.departmentId === deptId) state.broadcastSelectedUserIds.delete(u.id);
            });
          }
          renderBroadcastTargetPicker();
          return;
        }
        var userCheck = event.target.closest("[data-broadcast-user-check]");
        if (userCheck) {
          var uid = userCheck.dataset.broadcastUserCheck;
          if (userCheck.checked) state.broadcastSelectedUserIds.add(uid);
          else state.broadcastSelectedUserIds.delete(uid);
          updateBroadcastTargetSummary();
        }
      });
      deptListEl.addEventListener("click", function (event) {
        var modeBtn = event.target.closest("[data-broadcast-dept-mode]");
        if (!modeBtn) return;
        var deptId = modeBtn.dataset.deptId;
        var nextMode = modeBtn.dataset.broadcastDeptMode;
        state.broadcastDeptModes[deptId] = nextMode;
        if (nextMode === "all") {
          ((state.broadcastTargets && state.broadcastTargets.users) || []).forEach(function (u) {
            if (u.departmentId === deptId) state.broadcastSelectedUserIds.delete(u.id);
          });
        }
        renderBroadcastTargetPicker();
      });
    }

    var userListEl = el("broadcastUserPickerList");
    if (userListEl) {
      userListEl.addEventListener("change", function (event) {
        var userCheck = event.target.closest("[data-broadcast-user-check]");
        if (!userCheck) return;
        var uid = userCheck.dataset.broadcastUserCheck;
        if (userCheck.checked) state.broadcastSelectedUserIds.add(uid);
        else state.broadcastSelectedUserIds.delete(uid);
        updateBroadcastTargetSummary();
      });
    }

    if (el("broadcastUserPickerSearch")) {
      el("broadcastUserPickerSearch").addEventListener("input", function (event) {
        state.broadcastUserSearch = event.target.value || "";
        renderBroadcastTargetPicker();
      });
    }
    if (el("broadcastUserPickerDeptFilter")) {
      el("broadcastUserPickerDeptFilter").addEventListener("change", function (event) {
        state.broadcastUserDeptFilter = event.target.value || "";
        renderBroadcastTargetPicker();
      });
    }
    if (el("broadcastClearTargetsBtn")) {
      el("broadcastClearTargetsBtn").addEventListener("click", function () {
        state.broadcastDeptModes = {};
        state.broadcastSelectedUserIds.clear();
        renderBroadcastTargetPicker();
      });
    }
    if (el("broadcastClearUsersBtn")) {
      el("broadcastClearUsersBtn").addEventListener("click", function () {
        state.broadcastSelectedUserIds.clear();
        renderBroadcastTargetPicker();
      });
    }

    if (el("announcementPopupDismissBtn")) {
      el("announcementPopupDismissBtn").addEventListener("click", function () {
        dismissActiveAnnouncementPopup();
      });
    }

    var mdEditor = el("broadcastMdEditor");
    if (mdEditor) {
      mdEditor.addEventListener("click", function (event) {
        var tabBtn = event.target.closest("[data-md-tab]");
        if (tabBtn) {
          setBroadcastEditorTab(tabBtn.dataset.mdTab);
          return;
        }
        var toolBtn = event.target.closest("[data-md-action]");
        if (toolBtn) {
          setBroadcastEditorTab("write");
          applyBroadcastMdAction(toolBtn.dataset.mdAction);
        }
      });
      mdEditor.addEventListener("dragover", function (event) {
        if (event.dataTransfer && event.dataTransfer.types && Array.prototype.indexOf.call(event.dataTransfer.types, "Files") !== -1) {
          event.preventDefault();
          mdEditor.classList.add("is-dragover");
        }
      });
      mdEditor.addEventListener("dragleave", function () {
        mdEditor.classList.remove("is-dragover");
      });
      mdEditor.addEventListener("drop", function (event) {
        mdEditor.classList.remove("is-dragover");
        if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
          var dropped = Array.prototype.slice.call(event.dataTransfer.files);
          var hasImg = dropped.some(function (f) { return /^image\/(png|jpeg|webp|gif)$/i.test(f.type || ""); });
          if (hasImg) {
            event.preventDefault();
            uploadBroadcastImages(dropped, true);
          }
        }
      });
    }

    if (el("broadcastBody")) {
      el("broadcastBody").addEventListener("paste", function (event) {
        var items = event.clipboardData && event.clipboardData.items ? Array.prototype.slice.call(event.clipboardData.items) : [];
        var imgFiles = items
          .filter(function (it) { return it.kind === "file" && /^image\/(png|jpeg|webp|gif)$/i.test(it.type || ""); })
          .map(function (it) { return it.getAsFile(); })
          .filter(Boolean);
        if (imgFiles.length) {
          event.preventDefault();
          uploadBroadcastImages(imgFiles, true);
        }
      });
    }

    if (el("broadcastUploadMdBtn") && el("broadcastMdFileInput")) {
      el("broadcastUploadMdBtn").addEventListener("click", function () {
        el("broadcastMdFileInput").value = "";
        el("broadcastMdFileInput").click();
      });
      el("broadcastMdFileInput").addEventListener("change", function (event) {
        var file = event.target.files && event.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          setBroadcastEditorTab("write");
          var content = String(reader.result || "");
          if (el("broadcastBody")) {
            el("broadcastBody").value = content;
          }
          toast(_t("md_file_loaded", { name: file.name }));
        };
        reader.readAsText(file, "UTF-8");
      });
    }

    if (el("broadcastUploadImageBtn") && el("broadcastImageInput")) {
      el("broadcastUploadImageBtn").addEventListener("click", function () {
        el("broadcastImageInput").value = "";
        el("broadcastImageInput").click();
      });
      el("broadcastImageInput").addEventListener("change", function (event) {
        uploadBroadcastImages(event.target.files, false);
      });
    }

    var draftContainer = el("broadcastDraftAttachments");
    if (draftContainer) {
      draftContainer.addEventListener("click", async function (event) {
        var btn = event.target.closest("[data-draft-img-action]");
        if (!btn) return;
        var id = btn.dataset.id;
        var att = (state.broadcastDraftAttachments || []).find(function (a) { return a.id === id; });
        if (!att) return;
        if (btn.dataset.draftImgAction === "insert") {
          setBroadcastEditorTab("write");
          var alt = String(att.name || "image").replace(/[\[\]]/g, "");
          insertTextAtCursor(el("broadcastBody"), "\n![" + alt + "](" + att.url + ")\n");
        } else if (btn.dataset.draftImgAction === "remove") {
          try {
            await api.del("/notifications/broadcast-images/" + encodeURIComponent(id));
          } catch (_) {
            /* ignore */
          }
          state.broadcastDraftAttachments = (state.broadcastDraftAttachments || []).filter(function (a) { return a.id !== id; });
          if (el("broadcastBody") && att.url) {
            var escapedUrl = att.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            el("broadcastBody").value = el("broadcastBody").value.replace(new RegExp("\\n?!\\[[^\\]]*\\]\\(" + escapedUrl + "\\)\\n?", "g"), "\n").trim();
          }
          renderBroadcastDraftAttachments();
        }
      });
    }

    document.addEventListener("click", function (event) {
      var img = event.target.closest("[data-md-preview-img]");
      if (!img) return;
      var src = img.getAttribute("src");
      if (!src) return;
      openPreviewModal(img.dataset.mdImgName || img.getAttribute("alt") || "صورة", src, true);
    });

    var refreshBtn = el("broadcastHistoryRefreshBtn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", function () {
        loadBroadcastHistory();
      });
    }

    var searchInput = el("broadcastHistorySearch");
    if (searchInput) {
      var bTimer = null;
      searchInput.addEventListener("input", function () {
        clearTimeout(bTimer);
        bTimer = setTimeout(function () {
          state.broadcastsFilter.q = searchInput.value.trim();
          state.broadcastsFilter.page = 1;
          loadBroadcastHistory();
        }, 250);
      });
    }

    var table = el("broadcastsTable");
    if (table) {
      table.addEventListener("change", function (event) {
        if (event.target.id === "selectAllBroadcasts") {
          var checked = event.target.checked;
          (state.broadcasts || []).forEach(function (item) {
            if (checked) state.selectedBroadcastIds.add(item.id);
            else state.selectedBroadcastIds.delete(item.id);
          });
          renderBroadcastHistory();
          return;
        }
        if (event.target.classList.contains("broadcast-select-checkbox")) {
          var id = event.target.dataset.id;
          if (!id) return;
          if (event.target.checked) state.selectedBroadcastIds.add(id);
          else state.selectedBroadcastIds.delete(id);
          updateBroadcastsBatchBar();
        }
      });

      table.addEventListener("click", async function (event) {
        var btn = event.target.closest("[data-broadcast-action]");
        if (!btn) return;
        var action = btn.dataset.broadcastAction;
        var id = btn.dataset.id;
        var item = (state.broadcasts || []).find(function (b) { return b.id === id; });
        if (action === "view" && item) {
          openNotificationViewModal({
            type: "broadcast",
            title: item.title,
            body: item.body,
            attachments: item.attachments || [],
            senderName: item.sentByName || null,
            audience: item.audience,
            createdAt: item.createdAt
          });
        }
        if (action === "delete" && id) {
          var ok = await confirmDialog(_t("broadcast_confirm_delete"), _t("delete"));
          if (!ok) return;
          try {
            await api.del("/notifications/broadcasts/" + id);
            state.selectedBroadcastIds.delete(id);
            toast(_t("broadcast_deleted_toast"));
            await loadBroadcastHistory();
            await fetchNotifications();
          } catch (err) {
            toast(errorMessage(err), "error");
          }
        }
      });
    }

    var pager = el("broadcastsPager");
    if (pager) {
      pager.addEventListener("click", function (event) {
        var btn = event.target.closest("[data-broadcast-pager]");
        if (!btn || btn.disabled) return;
        if (btn.dataset.broadcastPager === "prev" && state.broadcastsFilter.page > 1) {
          state.broadcastsFilter.page -= 1;
          loadBroadcastHistory();
        } else if (btn.dataset.broadcastPager === "next") {
          state.broadcastsFilter.page += 1;
          loadBroadcastHistory();
        }
      });
    }

    var clearBtn = el("broadcastBatchClearBtn");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        state.selectedBroadcastIds.clear();
        renderBroadcastHistory();
      });
    }

    var batchDelBtn = el("broadcastBatchDeleteBtn");
    if (batchDelBtn) {
      batchDelBtn.addEventListener("click", async function () {
        var ids = Array.from(state.selectedBroadcastIds);
        if (!ids.length) return;
        var ok = await confirmDialog(
          _t("broadcast_confirm_batch_delete", { count: ids.length }),
          _t("broadcast_delete_selected")
        );
        if (!ok) return;
        try {
          var res = await api.post("/notifications/broadcasts/batch-delete", { ids: ids });
          state.selectedBroadcastIds.clear();
          toast(_t("broadcast_batch_deleted_toast", { count: res.deletedCount || ids.length }));
          await loadBroadcastHistory();
          await fetchNotifications();
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      });
    }
  }

  function initNotificationSystem() {
    var bellBtn = el("notificationsBellBtn");
    var dropdown = el("notificationsDropdown");
    var markAllBtn = el("markAllNotificationsReadBtn");
    var clearAllBtn = el("clearAllNotificationsBtn");
    var enableBrowserBtn = el("enableBrowserNotifBtn");
    var browserBanner = el("browserNotifBanner");

    if (el("closeNotificationViewModal")) {
      el("closeNotificationViewModal").addEventListener("click", function () {
        hideModal("notificationViewModal");
      });
    }
    if (el("closeNotificationViewModalBtn")) {
      el("closeNotificationViewModalBtn").addEventListener("click", function () {
        hideModal("notificationViewModal");
      });
    }
    if (el("notificationViewModal")) {
      el("notificationViewModal").addEventListener("click", function (event) {
        if (event.target === el("notificationViewModal")) {
          hideModal("notificationViewModal");
        }
      });
    }

    if (bellBtn && dropdown) {
      bellBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        var isHidden = dropdown.classList.contains("is-hidden");
        if (isHidden) {
          dropdown.classList.remove("is-hidden");
          bellBtn.setAttribute("aria-expanded", "true");
        } else {
          dropdown.classList.add("is-hidden");
          bellBtn.setAttribute("aria-expanded", "false");
        }
      });

      document.addEventListener("click", function (e) {
        if (!dropdown.classList.contains("is-hidden")) {
          var wrap = el("notificationsWrap");
          if (wrap && !wrap.contains(e.target)) {
            dropdown.classList.add("is-hidden");
            bellBtn.setAttribute("aria-expanded", "false");
          }
        }
      });

      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !dropdown.classList.contains("is-hidden")) {
          e.preventDefault();
          e.stopPropagation();
          dropdown.classList.add("is-hidden");
          bellBtn.setAttribute("aria-expanded", "false");
        }
      });
    }

    if (markAllBtn) {
      markAllBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        markAllNotificationsReadHandler();
      });
    }

    if (clearAllBtn) {
      clearAllBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        clearAllNotificationsHandler();
      });
    }

    // Check browser notification permission banner
    if (browserBanner && enableBrowserBtn) {
      if ("Notification" in window) {
        if (Notification.permission === "default") {
          browserBanner.classList.remove("is-hidden");
        } else {
          browserBanner.classList.add("is-hidden");
        }

        enableBrowserBtn.addEventListener("click", async function (e) {
          e.stopPropagation();
          try {
            var perm = await Notification.requestPermission();
            if (perm === "granted") {
              browserBanner.classList.add("is-hidden");
              toast(_t("notifications_enabled_toast"));
              sendBrowserNotification(
                _t("notifications_title"),
                _t("notifications_enabled_toast")
              );
            } else if (perm === "denied") {
              browserBanner.classList.add("is-hidden");
              toast(_t("browser_notifications_denied"), "error");
            }
          } catch (err) {
            /* ignore */
          }
        });
      } else {
        browserBanner.classList.add("is-hidden");
      }
    }

    // Polling setup: notifications & app updates
    startBackgroundPollers();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.user) {
        fetchNotifications();
        checkForUpdates();
      }
    });
    window.addEventListener("focus", function () {
      if (state.user) {
        fetchNotifications();
        checkForUpdates();
      }
    });
  }

  /* ========================================================================
     الربط بالأحداث
     ======================================================================== */
  function bindEvents() {
    initDateControls();
    initNotificationSystem();
    if (el("setupForm")) {
      el("setupForm").addEventListener("submit", doSetupAdmin);
    }
    el("loginForm").addEventListener("submit", doLogin);
    el("logoutButton").addEventListener("click", doLogout);

    var langToggleBtn = el("langToggle");
    if (langToggleBtn && window.I18N) {
      langToggleBtn.addEventListener("click", function () {
        window.I18N.toggleLanguage();
      });
    }
    var loginLangToggleBtn = el("loginLangToggle");
    if (loginLangToggleBtn && window.I18N) {
      loginLangToggleBtn.addEventListener("click", function () {
        window.I18N.toggleLanguage();
      });
    }

    window.addEventListener("archive:languagechange", function () {
      applySystemBranding();
      el("today").textContent = _t("today_prefix") + formatDate(todayString());
      el("pageTitle").textContent = getPageTitle(state.currentPage);
      fillDepartmentSelects();
      if (state.user) {
        applyRoleUI();
        if (state.currentPage === "dashboard") {
          loadDashboardStats();
          loadDocumentsView("dashboard");
        } else if (state.currentPage === "incoming" || state.currentPage === "outgoing" || state.currentPage === "other" || state.currentPage === "other_attachments" || state.currentPage === "archive") {
          loadDocumentsView(state.currentPage);
        } else if (state.currentPage === "departments") {
          loadDepartmentListPage();
        } else if (state.currentPage === "users") {
          loadUsers();
        } else if (state.currentPage === "audit") {
          loadAudit();
        } else if (state.currentPage === "settings") {
          loadSettingsPage();
        }
      }
    });

    var sidebarToggleBtn = el("sidebarToggle");
    var appContainer = el("app");
    if (sidebarToggleBtn && appContainer) {
      function setSidebarCollapsed(collapsed) {
        appContainer.classList.toggle("sidebar-collapsed", collapsed);
        sidebarToggleBtn.setAttribute("aria-expanded", String(!collapsed));
        sidebarToggleBtn.title = collapsed ? _t("sidebar_toggle_show") : _t("sidebar_toggle_hide");
        sidebarToggleBtn.setAttribute("aria-label", collapsed ? _t("sidebar_toggle_show") : _t("sidebar_toggle_hide"));
        try {
          localStorage.setItem("archive_sidebar_collapsed", String(collapsed));
        } catch (_) {}
      }

      sidebarToggleBtn.addEventListener("click", function () {
        var isCollapsed = appContainer.classList.contains("sidebar-collapsed");
        setSidebarCollapsed(!isCollapsed);
      });

      try {
        var savedPreference = localStorage.getItem("archive_sidebar_collapsed");
        if (savedPreference === "true") {
          setSidebarCollapsed(true);
        }
      } catch (_) {}
    }

    document.querySelectorAll(".menu").forEach(function (button) {
      button.addEventListener("click", function () {
        showPage(button.dataset.page);
        if (window.innerWidth <= 760 && appContainer) {
          appContainer.classList.add("sidebar-collapsed");
          if (sidebarToggleBtn) {
            sidebarToggleBtn.setAttribute("aria-expanded", "false");
            sidebarToggleBtn.title = _t("sidebar_toggle_show");
            sidebarToggleBtn.setAttribute("aria-label", _t("sidebar_toggle_show"));
          }
        }
      });
    });

    document.querySelectorAll(".stat-card[data-page]").forEach(function (card) {
      function navigate() {
        var page = card.dataset.page;
        if (page) showPage(page);
      }
      card.addEventListener("click", navigate);
      card.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          navigate();
        }
      });
    });

    var monthStatCard = el("monthStatCard");
    if (monthStatCard) {
      monthStatCard.addEventListener("click", openStatsBreakdownModal);
      monthStatCard.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openStatsBreakdownModal();
        }
      });
    }
    if (el("closeStatsBreakdownModal")) {
      el("closeStatsBreakdownModal").addEventListener("click", function () {
        hideModal("statsBreakdownModal");
      });
    }
    if (el("closeStatsBreakdownModalBtn")) {
      el("closeStatsBreakdownModalBtn").addEventListener("click", function () {
        hideModal("statsBreakdownModal");
      });
    }
    if (el("statsBreakdownBody")) {
      el("statsBreakdownBody").addEventListener("click", function (event) {
        var chip = event.target.closest("[data-breakdown-month]");
        if (!chip) return;
        var monthStr = chip.dataset.breakdownMonth || "";
        var parts = monthStr.split("-");
        var year = parseInt(parts[0], 10);
        var month = parseInt(parts[1], 10);
        if (!year || !month) return;
        var mm = String(month).padStart(2, "0");
        var lastDay = new Date(year, month, 0).getDate();
        var dateFrom = year + "-" + mm + "-01";
        var dateTo = year + "-" + mm + "-" + String(lastDay).padStart(2, "0");

        if (el("archiveSearch")) el("archiveSearch").value = "";
        if (el("typeFilter")) el("typeFilter").value = "";
        if (el("departmentFilter")) el("departmentFilter").value = "";
        if (el("senderFilter")) el("senderFilter").value = "";
        if (el("recipientFilter")) el("recipientFilter").value = "";
        if (el("includeDeletedFilter")) el("includeDeletedFilter").checked = false;
        if (el("emptyTrashButton")) el("emptyTrashButton").classList.add("is-hidden");
        if (el("sortFilter")) el("sortFilter").value = "date:desc";
        if (el("dateFromFilter")) el("dateFromFilter").value = dateFrom;
        if (el("dateToFilter")) el("dateToFilter").value = dateTo;
        if (state.selectedDocIds) state.selectedDocIds.clear();
        updateBatchActionBar();

        var view = getView("archive");
        view.page = 1;
        view.q = "";
        view.type = "";
        view.departmentId = "";
        view.includeDeleted = false;
        view.sort = "date";
        view.order = "desc";
        view.dateFrom = dateFrom;
        view.dateTo = dateTo;

        hideModal("statsBreakdownModal");
        showPage("archive");
      });
    }
    if (el("statsBreakdownModal")) {
      el("statsBreakdownModal").addEventListener("click", function (event) {
        if (event.target === el("statsBreakdownModal")) hideModal("statsBreakdownModal");
      });
    }

    document.querySelectorAll("[data-quick-add]").forEach(function (card) {
      function openQuickAdd() {
        var docType = card.dataset.quickAdd;
        if (docType) openDocumentForm("create", null, docType);
      }
      card.addEventListener("click", openQuickAdd);
      card.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openQuickAdd();
        }
      });
    });

    var backToDashboardBtn = el("backToDashboardButton");
    if (backToDashboardBtn) {
      backToDashboardBtn.addEventListener("click", function () {
        showPage("dashboard");
      });
    }

    el("addIncomingButton").addEventListener("click", function () {
      openDocumentForm("create", null, "incoming");
    });
    el("addOutgoingButton").addEventListener("click", function () {
      openDocumentForm("create", null, "outgoing");
    });
    if (el("addOtherButton")) {
      el("addOtherButton").addEventListener("click", function () {
        var allowedOther = OTHER_GROUP_TYPES.filter(function (t) {
          return hasDepartmentPermission(t);
        });
        openDocumentForm("create", null, allowedOther[0] || "other", true);
      });
    }
    if (el("editAttachmentForm")) {
      el("editAttachmentForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        var id = el("editAttachmentId").value;
        var newTitle = el("editAttachmentName").value.trim();
        var errorEl = el("editAttachmentFormError");
        if (!newTitle) {
          if (errorEl) {
            errorEl.textContent = "يرجى إدخال اسم المرفق أو المستند.";
            errorEl.style.display = "block";
          }
          return;
        }
        var saveBtn = el("saveEditAttachmentBtn");
        if (saveBtn) saveBtn.disabled = true;
        try {
          await api.patch("/documents/" + id, { title: newTitle });
          hideModal("editAttachmentModal");
          toast("تم تعديل المرفق بنجاح.");
          loadDocumentsView(state.currentPage === "other" ? "other" : (state.currentPage || "other"));
          refreshDocumentsAndStats();
        } catch (err) {
          if (errorEl) {
            errorEl.textContent = errorMessage(err);
            errorEl.style.display = "block";
          }
        } finally {
          if (saveBtn) saveBtn.disabled = false;
        }
      });
    }
    if (el("closeEditAttachmentModal")) {
      el("closeEditAttachmentModal").addEventListener("click", function () {
        hideModal("editAttachmentModal");
      });
    }
    if (el("closeEditAttachmentModalBtn")) {
      el("closeEditAttachmentModalBtn").addEventListener("click", function () {
        hideModal("editAttachmentModal");
      });
    }

    if (el("closeShareModal")) {
      el("closeShareModal").addEventListener("click", closeShareModal);
    }
    if (el("closeShareModalBtn")) {
      el("closeShareModalBtn").addEventListener("click", closeShareModal);
    }
    if (el("copyShareLinkBtn")) {
      el("copyShareLinkBtn").addEventListener("click", function () {
        var input = el("shareLinkInput");
        input.select();
        input.setSelectionRange(0, 99999);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(input.value).then(function () {
            toast(_t("link_copied"));
          }).catch(function () {
            document.execCommand("copy");
            toast(_t("link_copied"));
          });
        } else {
          document.execCommand("copy");
          toast(_t("link_copied"));
        }
      });
    }
    var shModal = el("shareModal");
    if (shModal) {
      shModal.addEventListener("click", function (event) {
        if (event.target === shModal) closeShareModal();
      });
    }
    if (el("documentType")) {
      el("documentType").addEventListener("change", function () {
        state.documentType = el("documentType").value;
        updateDocumentFormLabels(state.documentType, Boolean(state.editingDocumentId));
        updateSenderFieldState(state.documentType, Boolean(state.editingDocumentId), el("sender").value);
      });
    }

    if (el("reference")) {
      el("reference").addEventListener(
        "input",
        debounce(function () {
          lookupReferenceHints(el("reference").value);
        }, 220)
      );
      el("reference").addEventListener("focus", function () {
        if (el("reference").value.trim()) lookupReferenceHints(el("reference").value);
      });
    }
    if (el("referenceIsEmail")) {
      el("referenceIsEmail").addEventListener("change", function () {
        var checked = el("referenceIsEmail").checked;
        applyReferenceSpecialState(checked ? "email" : "", { clearIfSpecial: true, focus: !checked });
      });
    }
    if (el("referenceNone")) {
      el("referenceNone").addEventListener("change", function () {
        var checked = el("referenceNone").checked;
        applyReferenceSpecialState(checked ? "none" : "", { clearIfSpecial: true, focus: !checked });
      });
    }
    if (el("sequenceNone")) {
      el("sequenceNone").addEventListener("change", function () {
        var checked = el("sequenceNone").checked;
        applySequenceNoneState(checked, { clearIfNone: true, focus: !checked });
      });
    }
    if (el("date")) {
      el("date").addEventListener("change", function () {
        if (el("reference") && el("reference").value.trim() && !isSpecialReferenceChecked()) {
          lookupReferenceHints(el("reference").value);
        }
      });
    }
    if (el("referenceSuggestions")) {
      el("referenceSuggestions").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-ref-doc-id]");
        hideReferenceSuggestions();
        if (btn && btn.dataset.refDocId) {
          openDocumentDetail(btn.dataset.refDocId);
        }
      });
    }
    if (el("referenceSimilarityWarning")) {
      el("referenceSimilarityWarning").addEventListener("click", function () {
        var docId = el("referenceSimilarityWarning").dataset.refDocId;
        if (docId) openDocumentDetail(docId);
      });
    }
    if (el("workflowParentSearch")) {
      el("workflowParentSearch").addEventListener(
        "input",
        debounce(function () {
          lookupWorkflowParentCandidates(el("workflowParentSearch").value);
        }, 220)
      );
    }
    if (el("senderEditButton")) {
      el("senderEditButton").addEventListener("click", handleSenderUnlock);
    }

    el("documentForm").addEventListener("submit", submitDocumentForm);
    el("closeDocumentModal").addEventListener("click", closeDocumentModal);
    el("cancelDocumentButton").addEventListener("click", closeDocumentModal);
    if (el("chooseFilesButton")) {
      el("chooseFilesButton").addEventListener("click", function () {
        var att = el("attachmentInput");
        if (att && !att.disabled) att.click();
      });
    }
    if (el("scanAttachmentBtn")) {
      el("scanAttachmentBtn").addEventListener("click", openScanModal);
    }
    if (el("closeScanModal")) {
      el("closeScanModal").addEventListener("click", closeScanModal);
    }
    if (el("cancelScanModalBtn")) {
      el("cancelScanModalBtn").addEventListener("click", closeScanModal);
    }
    if (el("scanRetryBridgeBtn")) {
      el("scanRetryBridgeBtn").addEventListener("click", checkScanBridge);
    }
    if (el("scanCapturePageBtn")) {
      el("scanCapturePageBtn").addEventListener("click", captureScanPage);
    }
    if (el("scanAttachPdfBtn")) {
      el("scanAttachPdfBtn").addEventListener("click", attachScannedPagesAsPdf);
    }
    if (el("scanPagesGrid")) {
      el("scanPagesGrid").addEventListener("click", function (event) {
        var rmBtn = event.target.closest("[data-scan-remove-idx]");
        if (rmBtn) {
          var idx = parseInt(rmBtn.dataset.scanRemoveIdx, 10);
          if (!isNaN(idx)) {
            state.scannedPages.splice(idx, 1);
            renderScanPages();
          }
          return;
        }
        var mvBtn = event.target.closest("[data-scan-move]");
        if (mvBtn) {
          var fromIdx = parseInt(mvBtn.dataset.scanIdx, 10);
          var dir = mvBtn.dataset.scanMove === "up" ? -1 : 1;
          var toIdx = fromIdx + dir;
          if (toIdx >= 0 && toIdx < state.scannedPages.length) {
            var tmp = state.scannedPages[fromIdx];
            state.scannedPages[fromIdx] = state.scannedPages[toIdx];
            state.scannedPages[toIdx] = tmp;
            renderScanPages();
          }
        }
      });
    }
    el("attachmentInput").addEventListener("change", handleAttachmentSelection);
    if (el("replaceFileInput")) {
      el("replaceFileInput").addEventListener("change", handleReplaceFileSelection);
    }

    el("closeDetailModal").addEventListener("click", function () {
      hideModal("detailModal");
    });
    el("detailModal").addEventListener("click", function (event) {
      if (event.target === el("detailModal")) hideModal("detailModal");
    });

    var closePrevX = el("closePreviewModal");
    if (closePrevX) closePrevX.addEventListener("click", closePreviewModal);
    var closePrevBtn = el("closePreviewModalBtn");
    if (closePrevBtn) closePrevBtn.addEventListener("click", closePreviewModal);
    var printPrevBtn = el("previewPrintBtn");
    if (printPrevBtn) printPrevBtn.addEventListener("click", printCurrentPreview);
    var maxBtn = el("previewMaximizeBtn");
    if (maxBtn) {
      maxBtn.addEventListener("click", function () {
        var modalBox = document.querySelector("#previewModal .preview-modal-box");
        if (modalBox) {
          var isMax = modalBox.classList.toggle("is-maximized");
          maxBtn.textContent = isMax ? "❐ استعادة الحجم" : "⛶ تكبير النافذة";
        }
      });
    }
    var prevModal = el("previewModal");
    if (prevModal) {
      prevModal.addEventListener("click", function (event) {
        if (event.target === prevModal) closePreviewModal();
      });
    }

    el("userForm").addEventListener("submit", submitUserForm);
    el("userRole").addEventListener("change", updateUserDepartmentField);
    el("closeUserModal").addEventListener("click", function () {
      hideModal("userModal");
    });
    el("cancelUserButton").addEventListener("click", function () {
      hideModal("userModal");
    });
    el("addUserButton").addEventListener("click", function () {
      openUserModal("create", null);
    });

    if (el("addFileTypeButton")) {
      el("addFileTypeButton").addEventListener("click", openFileTypeModal);
    }
    if (el("resetFileTypesButton")) {
      el("resetFileTypesButton").addEventListener("click", handleResetFileTypes);
    }
    if (el("closeFileTypeModal")) {
      el("closeFileTypeModal").addEventListener("click", function () {
        hideModal("fileTypeModal");
      });
    }
    if (el("cancelFileTypeButton")) {
      el("cancelFileTypeButton").addEventListener("click", function () {
        hideModal("fileTypeModal");
      });
    }
    if (el("fileTypeForm")) {
      el("fileTypeForm").addEventListener("submit", submitFileTypeForm);
    }
    if (el("newFileExtension")) {
      el("newFileExtension").addEventListener("input", function () {
        var val = el("newFileExtension").value.trim().toLowerCase().replace(/^\.+/, "");
        var found = COMMON_MIMES[val];
        if (found) {
          if (!el("newFileMimeType").value) el("newFileMimeType").value = found.mime;
          if (found.cat) el("newFileCategory").value = found.cat;
          if (!el("newFileLabelAr").value) el("newFileLabelAr").value = found.ar;
          if (!el("newFileLabelEn").value) el("newFileLabelEn").value = found.en;
        }
      });
    }
    if (el("fileTypesSearch")) {
      el("fileTypesSearch").addEventListener("input", function () {
        state.fileTypesFilter.q = el("fileTypesSearch").value;
        renderFileTypesTable();
      });
    }
    if (el("fileTypesCategoryFilter")) {
      el("fileTypesCategoryFilter").addEventListener("change", function () {
        state.fileTypesFilter.category = el("fileTypesCategoryFilter").value;
        renderFileTypesTable();
      });
    }
    if (el("fileTypesTable")) {
      el("fileTypesTable").addEventListener("click", function (event) {
        var btn = event.target.closest("[data-file-type-action]");
        if (btn) handleFileTypeAction(btn);
      });
      el("fileTypesTable").addEventListener("change", function (event) {
        var target = event.target;
        if (!target) return;
        if (target.id === "selectAllFileTypes") {
          var checkboxes = el("fileTypesTable").querySelectorAll(".file-type-select-checkbox");
          checkboxes.forEach(function (cb) {
            var ext = cb.dataset.ftExt;
            if (!ext) return;
            cb.checked = target.checked;
            if (target.checked) state.selectedFileTypeExts.add(ext);
            else state.selectedFileTypeExts.delete(ext);
          });
          updateFileTypesBatchBar();
          return;
        }
        if (target.classList.contains("file-type-select-checkbox")) {
          var ftExt = target.dataset.ftExt;
          if (ftExt) {
            if (target.checked) state.selectedFileTypeExts.add(ftExt);
            else state.selectedFileTypeExts.delete(ftExt);
            var allBoxes = Array.prototype.slice.call(
              el("fileTypesTable").querySelectorAll(".file-type-select-checkbox")
            );
            var selectAllBox = el("selectAllFileTypes");
            if (selectAllBox && allBoxes.length) {
              selectAllBox.checked = allBoxes.every(function (cb) { return cb.checked; });
            }
            updateFileTypesBatchBar();
          }
        }
      });
    }
    if (el("ftBatchEnableBtn")) {
      el("ftBatchEnableBtn").addEventListener("click", function () { runFileTypesBatch("enable"); });
    }
    if (el("ftBatchDisableBtn")) {
      el("ftBatchDisableBtn").addEventListener("click", function () { runFileTypesBatch("disable"); });
    }
    if (el("ftBatchDeleteBtn")) {
      el("ftBatchDeleteBtn").addEventListener("click", function () { runFileTypesBatch("delete"); });
    }
    if (el("ftBatchClearBtn")) {
      el("ftBatchClearBtn").addEventListener("click", function () {
        state.selectedFileTypeExts.clear();
        renderFileTypesTable();
      });
    }

    el("promptForm").addEventListener("submit", function (event) {
      event.preventDefault();
      var input = el("promptInput");
      var value = input.type === "password" ? input.value : input.value.trim();
      if (!value) {
        resolvePrompt(null, "القيمة مطلوبة.");
        return;
      }
      if (input.minLength > 0 && value.length < input.minLength) {
        resolvePrompt(null, "القيمة أقصر من الحد الأدنى (" + input.minLength + ").");
        return;
      }
      resolvePrompt(value);
    });
    el("promptCancel").addEventListener("click", function () {
      resolvePrompt(null);
    });
    el("promptCancelX").addEventListener("click", function () {
      resolvePrompt(null);
    });

    el("confirmOk").addEventListener("click", function () {
      resolveConfirm(true);
    });
    el("confirmCancel").addEventListener("click", function () {
      resolveConfirm(false);
    });
    el("confirmCancelX").addEventListener("click", function () {
      resolveConfirm(false);
    });

    var ESC_MODAL_ORDER = [
      "confirmModal",
      "promptModal",
      "previewModal",
      "scanModal",
      "notificationViewModal",
      "detailModal",
      "shareModal",
      "editAttachmentModal",
      "fileTypeModal",
      "departmentModal",
      "userModal",
      "createTicketModal",
      "editTicketModal",
      "ticketChatModal",
      "statsBreakdownModal",
      "documentModal"
    ];

    var FORM_MODALS_WITH_DIRTY_CHECK = {
      documentModal: true,
      userModal: true,
      departmentModal: true,
      fileTypeModal: true,
      promptModal: true,
      editAttachmentModal: true,
      createTicketModal: true,
      editTicketModal: true,
      ticketChatModal: true,
      scanModal: true
    };

    function getTopVisibleModalId() {
      for (var i = 0; i < ESC_MODAL_ORDER.length; i++) {
        var modalId = ESC_MODAL_ORDER[i];
        var node = el(modalId);
        if (node && node.classList.contains("show")) return modalId;
      }
      return null;
    }

    async function closeModalByEscape(modalId) {
      if (modalId === "confirmModal") {
        if (confirmResolver) resolveConfirm(false);
        return;
      }
      if (modalId === "documentModal" && state.uploadingAttachments) {
        toast("انتظر انتهاء رفع المرفقات قبل إغلاق النافذة.", "error");
        return;
      }
      if (FORM_MODALS_WITH_DIRTY_CHECK[modalId] && isModalDirty(modalId)) {
        var ok = await confirmDialog(_t("confirm_discard_changes"), _t("discard_btn"));
        if (!ok) return;
      }
      if (modalId === "promptModal") {
        if (promptResolver) resolvePrompt(null);
      } else if (modalId === "previewModal") {
        closePreviewModal();
      } else if (modalId === "scanModal") {
        closeScanModal();
      } else if (modalId === "shareModal") {
        closeShareModal();
      } else if (modalId === "documentModal") {
        closeDocumentModal();
      } else if (modalId === "editTicketModal") {
        closeEditTicketModalHandler();
      } else {
        hideModal(modalId);
      }
    }

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      var topModalId = getTopVisibleModalId();
      if (!topModalId) return;
      event.preventDefault();
      closeModalByEscape(topModalId);
    });

    document.addEventListener("click", function (event) {
      var documentButton = event.target.closest("[data-doc-action]");
      if (documentButton) {
        var action = documentButton.dataset.docAction;
        var id = documentButton.dataset.id;
        if (action === "view") openDocumentDetail(id);
        if (action === "preview") openDirectDocumentPreview(id);
        if (action === "download") directDownloadDocumentFiles(id);
        if (action === "share") openShareModal(id);
        if (action === "edit") openDocumentForm("edit", id);
        if (action === "edit-attachment") openEditAttachmentModal(id);
        if (action === "delete") performDocumentAction("delete", id);
        if (action === "restore") performDocumentAction("restore", id);
        if (action === "purge") performDocumentAction("purge", id);
        return;
      }
      var pendingButton = event.target.closest("[data-pending-action]");
      if (pendingButton) {
        var pendingKey = Number(pendingButton.dataset.key);
        var pendingAction = pendingButton.dataset.pendingAction;
        if (pendingAction === "view") previewPendingFile(pendingKey);
        if (pendingAction === "upload" && state.editingDocumentId) {
          uploadPendingEntries(state.editingDocumentId, pendingKey);
        }
        if (pendingAction === "remove") removePendingFile(pendingKey);
        if (pendingAction === "retry" && state.editingDocumentId) {
          uploadPendingEntries(state.editingDocumentId, pendingKey);
        }
        return;
      }
      var historyButton = event.target.closest("[data-history-action]");
      if (historyButton && historyButton.dataset.historyAction === "restore-edit") {
        restoreDocumentEditAction(
          historyButton.dataset.docId,
          historyButton.dataset.auditId,
          historyButton.dataset.target
        );
        return;
      }
      var fileButton = event.target.closest("[data-file-action]");
      if (fileButton) {
        if (fileButton.dataset.fileAction === "view") {
          previewFile(fileButton.dataset.id, fileButton.dataset.name, fileButton.dataset.mime);
        }
        if (fileButton.dataset.fileAction === "download") downloadFile(fileButton.dataset.id);
        if (fileButton.dataset.fileAction === "delete") deleteFile(fileButton.dataset.id);
        if (fileButton.dataset.fileAction === "replace") triggerReplaceFile(fileButton.dataset.id);
        if (fileButton.dataset.fileAction === "restore-file") {
          restoreArchivedFileAction(fileButton.dataset.id, fileButton.dataset.docId);
        }
        if (fileButton.dataset.fileAction === "purge-file") {
          purgeArchivedFile(fileButton.dataset.id, fileButton.dataset.docId);
        }
        return;
      }
      var departmentButton = event.target.closest("[data-dept-action]");
      if (departmentButton) {
        handleDepartmentAction(departmentButton);
        return;
      }
      var userButton = event.target.closest("[data-user-action]");
      if (userButton) {
        handleUserAction(userButton);
      }
    });

    var searchBindings = [
      ["dashboardSearch", "dashboard"],
      ["incomingSearch", "incoming"],
      ["outgoingSearch", "outgoing"],
      ["otherSearch", "other"],
      ["other_attachmentsSearch", "other_attachments"],
      ["otherAttachmentsSearch", "other_attachments"],
      ["archiveSearch", "archive"],
      ["usersSearch", "users"]
    ];
    searchBindings.forEach(function (binding) {
      var elem = el(binding[0]);
      if (!elem) return;
      elem.addEventListener(
        "input",
        debounce(function () {
          var view = getView(binding[1]);
          view.q = elem.value.trim();
          view.page = 1;
          if (binding[1] === "users") loadUsers();
          else loadDocumentsView(binding[1]);
        }, 300)
      );
    });

    var archiveSelects = [
      ["typeFilter", "type"],
      ["departmentFilter", "departmentId"],
      ["senderFilter", "sender"],
      ["recipientFilter", "recipient"],
      ["dateFromFilter", "dateFrom"],
      ["dateToFilter", "dateTo"],
      ["sortFilter", "sort"]
    ];
    archiveSelects.forEach(function (binding) {
      var filterEl = el(binding[0]);
      if (!filterEl) return;
      filterEl.addEventListener("change", function () {
        var view = getView("archive");
        var value = filterEl.value;
        if (binding[1] === "sort") {
          var parts = value.split(":");
          view.sort = parts[0];
          view.order = parts[1] || "desc";
        } else {
          view[binding[1]] = value;
        }
        view.page = 1;
        loadDocumentsView("archive");
      });
    });
    if (el("otherTypeFilter")) {
      el("otherTypeFilter").addEventListener("change", function () {
        var view = getView("other");
        view.type = el("otherTypeFilter").value;
        view.page = 1;
        loadDocumentsView("other");
      });
    }
    [
      ["incomingSortFilter", "incoming"],
      ["outgoingSortFilter", "outgoing"],
      ["otherSortFilter", "other"]
    ].forEach(function (binding) {
      var sortSelect = el(binding[0]);
      if (!sortSelect) return;
      sortSelect.addEventListener("change", function () {
        var view = getView(binding[1]);
        var parts = sortSelect.value.split(":");
        view.sort = parts[0] || "date";
        view.order = parts[1] || "desc";
        view.page = 1;
        loadDocumentsView(binding[1]);
      });
    });
    if (el("includeDeletedFilter")) {
      el("includeDeletedFilter").addEventListener("change", function () {
        var view = getView("archive");
        view.includeDeleted = el("includeDeletedFilter").checked;
        view.page = 1;
        if (state.selectedDocIds) state.selectedDocIds.clear();
        updateBatchActionBar();
        loadDocumentsView("archive");
      });
    }

    var otherAttDept = el("other_attachmentsDeptFilter") || el("otherAttachmentsDeptFilter");
    if (otherAttDept) {
      otherAttDept.addEventListener("change", function () {
        var view = getView("other_attachments");
        view.departmentId = otherAttDept.value;
        view.page = 1;
        loadDocumentsView("other_attachments");
      });
    }
    if (el("clearArchiveFilters")) {
      el("clearArchiveFilters").addEventListener("click", function () {
        el("archiveSearch").value = "";
        el("typeFilter").value = "";
        el("departmentFilter").value = "";
        if (el("senderFilter")) el("senderFilter").value = "";
        if (el("recipientFilter")) el("recipientFilter").value = "";
        el("dateFromFilter").value = "";
        el("dateToFilter").value = "";
        el("sortFilter").value = "date:desc";
        if (el("includeDeletedFilter")) el("includeDeletedFilter").checked = false;
        if (el("emptyTrashButton")) el("emptyTrashButton").classList.add("is-hidden");
        if (state.selectedDocIds) state.selectedDocIds.clear();
        updateBatchActionBar();
        var view = getView("archive");
        view.page = 1;
        view.pageSize = 10;
        view.q = "";
        view.type = "";
        view.departmentId = "";
        view.sender = "";
        view.recipient = "";
        view.dateFrom = "";
        view.dateTo = "";
        view.sort = "date";
        view.order = "desc";
        view.includeDeleted = false;
        view.total = 0;
        loadDocumentsView("archive");
      });
    }

    document.addEventListener("change", function (event) {
      if (event.target && event.target.id === "selectAllDocs") {
        var isChecked = event.target.checked;
        var checkboxes = document.querySelectorAll(".doc-select-checkbox");
        checkboxes.forEach(function (cb) {
          cb.checked = isChecked;
          var docId = cb.dataset.id;
          if (docId) {
            if (isChecked) {
              state.selectedDocIds.add(docId);
            } else {
              state.selectedDocIds.delete(docId);
            }
          }
        });
        updateBatchActionBar();
      } else if (event.target && event.target.classList.contains("doc-select-checkbox")) {
        var docId = event.target.dataset.id;
        if (docId) {
          if (event.target.checked) {
            state.selectedDocIds.add(docId);
          } else {
            state.selectedDocIds.delete(docId);
          }
        }
        updateBatchActionBar();
      }
    });

    if (el("batchClearBtn")) {
      el("batchClearBtn").addEventListener("click", function () {
        if (state.selectedDocIds) state.selectedDocIds.clear();
        document.querySelectorAll(".doc-select-checkbox").forEach(function (cb) {
          cb.checked = false;
        });
        updateBatchActionBar();
      });
    }

    if (el("batchDeleteBtn")) {
      el("batchDeleteBtn").addEventListener("click", async function () {
        if (!state.selectedDocIds || state.selectedDocIds.size === 0) return;
        var msg = (_t("confirm_batch_delete") || "هل تريد نقل المعاملات المحددة ({count}) إلى المحذوفات؟")
          .replace("{count}", state.selectedDocIds.size);
        var confirmed = await confirmDialog(msg);
        if (!confirmed) return;
        try {
          var ids = Array.from(state.selectedDocIds);
          await api.post("/documents/batch-delete", { ids: ids });
          toast(_t("batch_delete_success") || "تم نقل المعاملات المحددة إلى المحذوفات.");
          state.selectedDocIds.clear();
          updateBatchActionBar();
          refreshDocumentsAndStats();
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      });
    }

    if (el("batchRestoreBtn")) {
      el("batchRestoreBtn").addEventListener("click", async function () {
        if (!state.selectedDocIds || state.selectedDocIds.size === 0) return;
        var msg = (_t("confirm_batch_restore") || "هل تريد استعادة المعاملات المحددة ({count})؟")
          .replace("{count}", state.selectedDocIds.size);
        var confirmed = await confirmDialog(msg);
        if (!confirmed) return;
        try {
          var ids = Array.from(state.selectedDocIds);
          await api.post("/documents/batch-restore", { ids: ids });
          toast(_t("batch_restore_success") || "تمت استعادة المعاملات المحددة بنجاح.");
          state.selectedDocIds.clear();
          updateBatchActionBar();
          refreshDocumentsAndStats();
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      });
    }

    if (el("batchPurgeBtn")) {
      el("batchPurgeBtn").addEventListener("click", async function () {
        if (!state.selectedDocIds || state.selectedDocIds.size === 0) return;
        var msg = (_t("confirm_batch_purge") || "تحذير: هل أنت متأكد من حذف المعاملات المحددة ({count}) وجميع ملفاتها نهائياً؟")
          .replace("{count}", state.selectedDocIds.size);
        var confirmed = await confirmDialog(msg);
        if (!confirmed) return;
        try {
          var ids = Array.from(state.selectedDocIds);
          await api.post("/documents/batch-purge", { ids: ids });
          toast(_t("batch_purge_success") || "تم حذف المعاملات المحددة نهائياً.");
          state.selectedDocIds.clear();
          updateBatchActionBar();
          refreshDocumentsAndStats();
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      });
    }

    if (el("emptyTrashButton")) {
      el("emptyTrashButton").addEventListener("click", async function () {
        var confirmed = await confirmDialog(_t("confirm_empty_trash") || "هل تريد بالتأكيد إفراغ سلة المحذوفات وحذف كافة المعاملات المحذوفة نهائياً من القرص وقاعدة البيانات؟ هذا الإجراء لا يمكن التراجع عنه.");
        if (!confirmed) return;
        try {
          await api.post("/documents/purge-all");
          toast(_t("trash_emptied_success") || "تم إفراغ سلة المحذوفات وحذف جميع الملفات بنجاح.");
          if (state.selectedDocIds) state.selectedDocIds.clear();
          updateBatchActionBar();
          refreshDocumentsAndStats();
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      });
    }

    if (el("exportArchiveCsvButton")) {
      el("exportArchiveCsvButton").addEventListener("click", function () {
        exportDocumentsCsv(false);
      });
    }

    if (el("addDepartmentButton")) {
      el("addDepartmentButton").addEventListener("click", function () {
        openDepartmentModal(null);
      });
    }
    el("includeInactiveDepartments").addEventListener("change", function () {
      loadDepartmentListPage();
    });
    if (el("departmentEditForm")) {
      el("departmentEditForm").addEventListener("submit", submitDepartmentEditForm);
    }
    if (el("closeDepartmentModal")) {
      el("closeDepartmentModal").addEventListener("click", function () {
        hideModal("departmentModal");
      });
    }
    if (el("cancelDepartmentButton")) {
      el("cancelDepartmentButton").addEventListener("click", function () {
        hideModal("departmentModal");
      });
    }

    if (el("usersRoleFilter")) {
      el("usersRoleFilter").addEventListener("change", function () {
        var view = getView("users");
        view.role = el("usersRoleFilter").value;
        view.page = 1;
        loadUsers();
      });
    }
    if (el("usersDepartmentFilter")) {
      el("usersDepartmentFilter").addEventListener("change", function () {
        var view = getView("users");
        view.departmentId = el("usersDepartmentFilter").value;
        view.page = 1;
        loadUsers();
      });
    }
    if (el("usersStatusFilter")) {
      el("usersStatusFilter").addEventListener("change", function () {
        var view = getView("users");
        view.isActive = el("usersStatusFilter").value;
        view.page = 1;
        loadUsers();
      });
    }

    var auditInputs = [
      ["auditActionFilter", "q"],
      ["auditDateFrom", "dateFrom"],
      ["auditDateTo", "dateTo"]
    ];
    auditInputs.forEach(function (binding) {
      var auditEl = el(binding[0]);
      if (!auditEl) return;
      var handler = function () {
        var view = getView("audit");
        view[binding[1]] = auditEl.value.trim();
        view.page = 1;
        loadAudit();
      };
      if (binding[1] === "q") {
        auditEl.addEventListener("input", debounce(handler, 300));
      } else {
        auditEl.addEventListener("change", handler);
      }
    });
    el("auditRefreshButton").addEventListener("click", loadAudit);

    el("changePasswordForm").addEventListener("submit", submitChangePassword);
    if (el("settingsForm")) {
      el("settingsForm").addEventListener("submit", submitGeneralSettings);
    }

    var saveUploadBtn = el("saveUploadSettingsBtn");
    if (saveUploadBtn) {
      saveUploadBtn.addEventListener("click", saveSystemSettings);
    }

    initBroadcastAdminPanel();

    var openTicketBtn = el("openCreateTicketBtn");
    if (openTicketBtn) {
      openTicketBtn.addEventListener("click", function () {
        showModal("createTicketModal");
      });
    }
    var closeTicketBtn = el("closeCreateTicketModal");
    if (closeTicketBtn) {
      closeTicketBtn.addEventListener("click", function () {
        clearCreateTicketAttachment();
        hideModal("createTicketModal");
      });
    }
    var closeTicketBtn2 = el("closeCreateTicketModalBtn");
    if (closeTicketBtn2) {
      closeTicketBtn2.addEventListener("click", function () {
        clearCreateTicketAttachment();
        hideModal("createTicketModal");
      });
    }
    var createTicketForm = el("createTicketForm");
    if (createTicketForm) {
      createTicketForm.addEventListener("submit", submitCreateTicket);
    }

    var createAttachBtn = el("createTicketAttachBtn");
    var createImageInput = el("createTicketImageInput");
    var createRemoveAttachBtn = el("createTicketRemoveAttachmentBtn");
    if (createAttachBtn && createImageInput) {
      createAttachBtn.addEventListener("click", function () {
        createImageInput.click();
      });
      createImageInput.addEventListener("change", function () {
        var file = createImageInput.files && createImageInput.files[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
          toast("يُسمح برفع الصور فقط (PNG, JPG, WEBP, GIF).", "error");
          createImageInput.value = "";
          return;
        }
        state.createTicketAttachment = file;
        var nameSpan = el("createTicketAttachmentName");
        if (nameSpan) {
          nameSpan.textContent = file.name + " (" + formatBytes(file.size) + ")";
        }
        var preview = el("createTicketAttachmentPreview");
        if (preview) preview.classList.remove("is-hidden");
      });
    }
    if (createRemoveAttachBtn) {
      createRemoveAttachBtn.addEventListener("click", clearCreateTicketAttachment);
    }

    var closeEditTicketBtn = el("closeEditTicketModal");
    if (closeEditTicketBtn) {
      closeEditTicketBtn.addEventListener("click", closeEditTicketModalHandler);
    }
    var closeEditTicketBtn2 = el("closeEditTicketModalBtn");
    if (closeEditTicketBtn2) {
      closeEditTicketBtn2.addEventListener("click", closeEditTicketModalHandler);
    }
    var editTicketForm = el("editTicketForm");
    if (editTicketForm) {
      editTicketForm.addEventListener("submit", submitEditTicket);
    }

    var closeChatBtn = el("closeTicketChatModal");
    if (closeChatBtn) {
      closeChatBtn.addEventListener("click", function () {
        clearReplyAttachment();
        hideModal("ticketChatModal");
      });
    }
    var ticketReplyForm = el("ticketReplyForm");
    if (ticketReplyForm) {
      ticketReplyForm.addEventListener("submit", submitTicketReply);
    }

    var replyAttachBtn = el("ticketReplyAttachBtn");
    var replyImageInput = el("ticketReplyImageInput");
    var replyRemoveAttachBtn = el("ticketReplyRemoveAttachmentBtn");
    if (replyAttachBtn && replyImageInput) {
      replyAttachBtn.addEventListener("click", function () {
        replyImageInput.click();
      });
      replyImageInput.addEventListener("change", function () {
        var file = replyImageInput.files && replyImageInput.files[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
          toast("يُسمح برفع الصور فقط (PNG, JPG, WEBP, GIF).", "error");
          replyImageInput.value = "";
          return;
        }
        state.replyTicketAttachment = file;
        var nameSpan = el("ticketReplyAttachmentName");
        if (nameSpan) {
          nameSpan.textContent = file.name + " (" + formatBytes(file.size) + ")";
        }
        var preview = el("ticketReplyAttachmentPreview");
        if (preview) preview.classList.remove("is-hidden");
      });
    }
    if (replyRemoveAttachBtn) {
      replyRemoveAttachBtn.addEventListener("click", clearReplyAttachment);
    }
    var ticketStatusSelect = el("ticketStatusSelect");
    if (ticketStatusSelect) {
      ticketStatusSelect.addEventListener("change", function () {
        updateTicketStatus(ticketStatusSelect.value);
      });
    }
  }

  async function exportDocumentsCsv(fromReports) {
    try {
      var result = await api.download("/reports/documents.csv");
      api.saveBlob(result.blob, result.filename);
      toast("تم استخراج ملف إكسل بنجاح.");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }

  /* ========================================================================
     الماسح الضوئي (Windows WIA Local Bridge -> PDF)
     ======================================================================== */
  var SCAN_BRIDGE_URL = "http://127.0.0.1:17920";

  function openScanModal() {
    state.scannedPages = [];
    renderScanPages();
    showModal("scanModal");
    checkScanBridge();
  }

  function closeScanModal() {
    hideModal("scanModal");
  }

  function isDesktopApp() {
    return Boolean(window.HLCDesktop && window.HLCDesktop.isDesktop);
  }

  async function checkScanBridge() {
    var statusEl = el("scanBridgeStatus");
    var setupBox = el("scanBridgeSetupBox");
    var controlsBox = el("scanControlsBox");
    var selectEl = el("scanDeviceSelect");
    var captureBtn = el("scanCapturePageBtn");
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = "alert alert-warning";
      statusEl.textContent = _t("scan_checking");
    }
    if (setupBox) setupBox.hidden = true;
    if (controlsBox) controlsBox.hidden = true;
    try {
      var scanners = [];
      if (isDesktopApp()) {
        var deskRes = await window.HLCDesktop.listScanners();
        scanners = Array.isArray(deskRes && deskRes.scanners) ? deskRes.scanners : [];
      } else {
        var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 3500) : null;
        var res = await fetch(SCAN_BRIDGE_URL + "/scanners", {
          method: "GET",
          signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) throw new Error("bridge_error");
        var data = await res.json();
        scanners = Array.isArray(data && data.scanners) ? data.scanners : [];
      }
      if (!scanners.length) {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = "alert alert-warning";
          statusEl.textContent = _t("scan_no_scanners");
        }
        if (setupBox) setupBox.hidden = isDesktopApp();
        if (controlsBox) controlsBox.hidden = true;
        return;
      }
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "alert alert-success";
        statusEl.textContent = _t("scan_connected") + " (" + scanners.length + ")";
      }
      if (selectEl) {
        selectEl.innerHTML = scanners
          .map(function (s) {
            return '<option value="' + escapeHTML(s.id || s.name) + '">' + escapeHTML(s.name || s.id) + "</option>";
          })
          .join("");
      }
      if (setupBox) setupBox.hidden = true;
      if (controlsBox) controlsBox.hidden = false;
      if (captureBtn) captureBtn.disabled = false;
    } catch (err) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = "alert alert-warning";
        statusEl.textContent = isDesktopApp()
          ? (_t("scan_no_scanners") + (err && err.message ? " — " + err.message : ""))
          : _t("scan_no_bridge");
      }
      if (setupBox) setupBox.hidden = isDesktopApp();
      if (controlsBox) controlsBox.hidden = true;
    }
  }

  async function captureScanPage() {
    var btn = el("scanCapturePageBtn");
    var deviceId = el("scanDeviceSelect") ? el("scanDeviceSelect").value : "";
    var dpi = parseInt(el("scanDpiSelect") ? el("scanDpiSelect").value : "150", 10) || 150;
    var colorMode = el("scanColorSelect") ? el("scanColorSelect").value : "color";
    var feeder = Boolean(el("scanFeederCheckbox") && el("scanFeederCheckbox").checked);
    if (!deviceId) return;
    if (btn) setBusy(btn, true, _t("scan_capturing"));
    try {
      var pages = [];
      if (isDesktopApp()) {
        var deskData = await window.HLCDesktop.scanPages({
          deviceId: deviceId,
          dpi: dpi,
          colorMode: colorMode,
          feeder: feeder
        });
        var rawPages = Array.isArray(deskData && deskData.pages) ? deskData.pages : [];
        rawPages.forEach(function (p) {
          var b64 = typeof p === "string" ? p : (p && p.base64 ? p.base64 : "");
          if (b64) pages.push(b64);
        });
      } else {
        var res = await fetch(SCAN_BRIDGE_URL + "/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId: deviceId, dpi: dpi, color: colorMode, feeder: feeder })
        });
        var data = await res.json();
        if (!res.ok) {
          throw new Error((data && data.message) || "فشل المسح الضوئي.");
        }
        pages = Array.isArray(data && data.pages) ? data.pages : [];
      }
      pages.forEach(function (b64) {
        if (typeof b64 === "string" && b64.length > 0) {
          state.scannedPages.push({ base64: b64, dataUrl: "data:image/jpeg;base64," + b64 });
        }
      });
      renderScanPages();
      if (pages.length) {
        toast("تم مسح " + pages.length + " صفحة بنجاح.");
      }
    } catch (err) {
      toast((err && err.message) || "تعذّر المسح الضوئي. تأكد من جاهزية الماسح.", "error");
    } finally {
      if (btn) setBusy(btn, false);
    }
  }

  function renderScanPages() {
    var section = el("scanPreviewSection");
    var grid = el("scanPagesGrid");
    var titleEl = el("scanPagesTitle");
    var attachBtn = el("scanAttachPdfBtn");
    var count = state.scannedPages.length;
    if (attachBtn) attachBtn.disabled = count === 0;
    if (!section || !grid) return;
    if (!count) {
      section.hidden = true;
      grid.innerHTML = "";
      return;
    }
    section.hidden = false;
    if (titleEl) titleEl.textContent = _t("scan_pages_title", { count: count });
    grid.innerHTML = state.scannedPages
      .map(function (page, idx) {
        return (
          '<div class="scan-page-card">' +
          '<img src="' + page.dataUrl + '" alt="Page ' + (idx + 1) + '">' +
          '<div class="scan-page-footer">' +
          "<span>" + escapeHTML(String(idx + 1)) + "</span>" +
          '<div class="scan-page-actions">' +
          '<button type="button" class="small-button" data-scan-move="up" data-scan-idx="' + idx + '"' + (idx === 0 ? " disabled" : "") + ">↑</button>" +
          '<button type="button" class="small-button" data-scan-move="down" data-scan-idx="' + idx + '"' + (idx === count - 1 ? " disabled" : "") + ">↓</button>" +
          '<button type="button" class="small-button delete-button" data-scan-remove-idx="' + idx + '">✕</button>' +
          "</div></div></div>"
        );
      })
      .join("");
  }

  function parseJpegDimensions(bytes) {
    var i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      var marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return {
          height: (bytes[i + 5] << 8) | bytes[i + 6],
          width: (bytes[i + 7] << 8) | bytes[i + 8]
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      var segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2) break;
      i += 2 + segLen;
    }
    return { width: 1240, height: 1754 };
  }

  function buildPdfFromJpegBase64Pages(pages) {
    var encoder = new TextEncoder();
    var parts = [];
    var byteLen = 0;
    var offsets = [0];

    function pushStr(str) {
      var u8 = encoder.encode(str);
      parts.push(u8);
      byteLen += u8.length;
    }
    function pushBytes(u8) {
      parts.push(u8);
      byteLen += u8.length;
    }

    pushStr("%PDF-1.4\n");
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    var pageObjIds = [];
    var nextId = 3;

    var decoded = pages.map(function (page) {
      var bin = atob(page.base64);
      var bytes = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j += 1) bytes[j] = bin.charCodeAt(j);
      var dims = parseJpegDimensions(bytes);
      var isLand = dims.width > dims.height;
      var pageW = isLand ? 841.89 : 595.28;
      var pageH = isLand ? 595.28 : 841.89;
      var scale = Math.min(pageW / dims.width, pageH / dims.height);
      var drawW = dims.width * scale;
      var drawH = dims.height * scale;
      var x = (pageW - drawW) / 2;
      var y = (pageH - drawH) / 2;
      var pId = nextId++;
      var cId = nextId++;
      var iId = nextId++;
      pageObjIds.push(pId);
      return {
        bytes: bytes,
        pxW: dims.width,
        pxH: dims.height,
        pageW: pageW.toFixed(2),
        pageH: pageH.toFixed(2),
        drawW: drawW.toFixed(2),
        drawH: drawH.toFixed(2),
        x: x.toFixed(2),
        y: y.toFixed(2),
        pId: pId,
        cId: cId,
        iId: iId
      };
    });

    offsets[1] = byteLen;
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    offsets[2] = byteLen;
    pushStr(
      "2 0 obj\n<< /Type /Pages /Kids [" +
        pageObjIds.map(function (id) { return id + " 0 R"; }).join(" ") +
        "] /Count " +
        decoded.length +
        " >>\nendobj\n"
    );

    decoded.forEach(function (p, idx) {
      var imName = "/Im" + (idx + 1);
      var contentStr = "q " + p.drawW + " 0 0 " + p.drawH + " " + p.x + " " + p.y + " cm " + imName + " Do Q\n";
      var contentBytes = encoder.encode(contentStr);

      offsets[p.pId] = byteLen;
      pushStr(
        p.pId +
          " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
          p.pageW +
          " " +
          p.pageH +
          "] /Resources << /XObject << " +
          imName +
          " " +
          p.iId +
          " 0 R >> >> /Contents " +
          p.cId +
          " 0 R >>\nendobj\n"
      );

      offsets[p.cId] = byteLen;
      pushStr(p.cId + " 0 obj\n<< /Length " + contentBytes.length + " >>\nstream\n");
      pushBytes(contentBytes);
      pushStr("\nendstream\nendobj\n");

      offsets[p.iId] = byteLen;
      pushStr(
        p.iId +
          " 0 obj\n<< /Type /XObject /Subtype /Image /Width " +
          p.pxW +
          " /Height " +
          p.pxH +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
          p.bytes.length +
          " >>\nstream\n"
      );
      pushBytes(p.bytes);
      pushStr("\nendstream\nendobj\n");
    });

    var xrefOffset = byteLen;
    var totalObjs = nextId;
    pushStr("xref\n0 " + totalObjs + "\n");
    pushStr("0000000000 65535 f \n");
    for (var k = 1; k < totalObjs; k += 1) {
      var offStr = String(offsets[k] || 0).padStart(10, "0");
      pushStr(offStr + " 00000 n \n");
    }
    pushStr(
      "trailer\n<< /Size " + totalObjs + " /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF"
    );

    var out = new Uint8Array(byteLen);
    var pos = 0;
    for (var n = 0; n < parts.length; n += 1) {
      out.set(parts[n], pos);
      pos += parts[n].length;
    }
    return out;
  }

  async function attachScannedPagesAsPdf() {
    if (!state.scannedPages.length) return;
    var pdfBytes = buildPdfFromJpegBase64Pages(state.scannedPages);
    var stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    var fileName = "scan_" + stamp + ".pdf";
    var pdfFile = new File([pdfBytes], fileName, { type: "application/pdf" });
    await addPendingFiles([pdfFile]);
    closeScanModal();
    toast(_t("scan_attached_toast"));
  }

  function checkUrlHash() {
    var hash = window.location.hash || "";
    if (hash.indexOf("#doc-") === 0) {
      var id = decodeURIComponent(hash.replace("#doc-", ""));
      if (id && state.user) {
        openDocumentDetail(id);
      }
    }
  }

  /* ========================================================================
     الإقلاع
     ======================================================================== */
  async function boot() {
    el("today").textContent = _t("today_prefix") + formatDate(todayString());
    api.setUnauthorizedHandler(function () {
      if (state.user) {
        toast(_t("session_expired"), "error");
      }
      state.user = null;
      api.setCsrfToken(null);
      resetViews();
      showLogin();
    });
    bindEvents();
    window.addEventListener("hashchange", checkUrlHash);
    await loadPublicSettings();
    try {
      await loadSession();
      checkUrlHash();
    } catch (error) {
      try {
        var setupStatus = await api.get("/auth/setup-status");
        if (setupStatus && setupStatus.needsSetup) {
          showSetup();
        } else {
          showLogin();
        }
      } catch (setupError) {
        showLogin();
      }
    } finally {
      el("bootScreen").classList.add("is-hidden");
    }
  }

  boot();
})();
