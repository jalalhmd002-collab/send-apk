// ==========================================
// تسجيل الدخول والخروج
// ==========================================
const SESSION_COOKIE_PHONE_KEY = 'pchat_session_phone';
const SESSION_COOKIE_USER_KEY = 'pchat_cached_user';

function setSessionCookie(name, value, days = 365) {
  try {
    const maxAge = days * 24 * 60 * 60;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
  } catch (e) {}
}

function getSessionCookie(name) {
  try {
    const prefix = `${name}=`;
    const parts = (document.cookie || '').split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (e) {}
  return null;
}

function deleteSessionCookie(name) {
  try {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`;
  } catch (e) {}
}

function saveCachedUserSession(userObj) {
  if (!userObj || !userObj.phone) return;
  const normPhone = normalizePhone(userObj.phone);
  if (!normPhone) return;
  const safeUser = {
    phone: normPhone,
    name: userObj.name || normPhone,
    role: userObj.role || 'member',
    avatar_url: userObj.avatar_url || null,
    status_text: userObj.status_text || '',
    is_suspended: Boolean(userObj.is_suspended)
  };
  const serialized = JSON.stringify(safeUser);
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, safeUser.phone);
    localStorage.setItem(CACHED_USER_STORAGE_KEY, serialized);
  } catch (e) {}
  setSessionCookie(SESSION_COOKIE_PHONE_KEY, safeUser.phone, 365);
  setSessionCookie(SESSION_COOKIE_USER_KEY, serialized, 365);
}

async function handleLogin() {
  const phoneInput = document.getElementById('phoneInput');
  const passInput = document.getElementById('passwordInput');
  const errEl = document.getElementById('loginError');
  const joinBtn = document.getElementById('joinBtn');

  const phone = normalizePhone(phoneInput.value);
  const password = passInput.value;

  if (!phone || !password) {
    errEl.textContent = 'يرجى إدخال رقم الهاتف وكلمة المرور';
    return;
  }

  errEl.textContent = '';
  joinBtn.disabled = true;
  joinBtn.textContent = 'جاري التحقق...';

  try {
    const client = await initializeSupabaseClient().catch(() => null);
    if (!client) {
      errEl.textContent = 'تعذر تحميل إعدادات الاتصال. حاول مرة أخرى.';
      return;
    }
    const { data, error } = await client
      .from('members')
      .select('*')
      .eq('phone', phone)
      .eq('password', password)
      .maybeSingle();

    if (error) {
      errEl.textContent = 'خطأ في الاتصال بقاعدة البيانات: ' + error.message;
      return;
    }

    if (!data) {
      errEl.textContent = 'رقم الهاتف أو كلمة المرور غير صحيحة';
      return;
    }

    if (data.is_suspended) {
      errEl.textContent = 'تم إيقاف هذا الحساب من قبل المشرف';
      return;
    }

    currentUser = { ...data };
    saveCachedUserSession(currentUser);
    passInput.value = '';
    document.getElementById('loginScreen').style.display = 'none';
    switchScreenView('HOME');

    ensureAudioContext();
    requestBrowserNotificationPermission();
    initPushNotifications();
    await Promise.all([
      startRealtimeAndPresence(),
      syncAll()
    ]);
  } catch (err) {
    errEl.textContent = 'حدث خطأ غير متوقع أثناء تسجيل الدخول';
  } finally {
    joinBtn.disabled = false;
    joinBtn.textContent = 'تسجيل الدخول';
  }
}

const handleJoin = handleLogin;

function openLogoutConfirmModal() {
  const input = document.getElementById('logoutConfirmInput');
  const confirmBtn = document.getElementById('confirmLogoutFinalBtn');
  if (input) input.value = '';
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.style.opacity = '0.45';
    confirmBtn.style.cursor = 'not-allowed';
  }
  document.getElementById('logoutConfirmModal').style.display = 'flex';
  if (input) setTimeout(() => input.focus(), 50);
}

function closeLogoutConfirmModal() {
  document.getElementById('logoutConfirmModal').style.display = 'none';
}

function handleLogoutInputCheck() {
  const input = document.getElementById('logoutConfirmInput');
  const confirmBtn = document.getElementById('confirmLogoutFinalBtn');
  if (!input || !confirmBtn) return;
  const isMatch = input.value.trim() === 'خروج';
  confirmBtn.disabled = !isMatch;
  confirmBtn.style.opacity = isMatch ? '1' : '0.45';
  confirmBtn.style.cursor = isMatch ? 'pointer' : 'not-allowed';
}

async function confirmAndLogout() {
  const input = document.getElementById('logoutConfirmInput');
  if (!input || input.value.trim() !== 'خروج') return;
  closeLogoutConfirmModal();
  await logoutUser();
}

async function logoutUser() {
  if (isLoggingOut) return;
  isLoggingOut = true;
  const phone = currentUser?.phone;
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem(CACHED_USER_STORAGE_KEY);
  } catch (e) {}
  deleteSessionCookie(SESSION_COOKIE_PHONE_KEY);
  deleteSessionCookie(SESSION_COOKIE_USER_KEY);
  if (typeof endCurrentCall === 'function') {
    endCurrentCall();
  } else if (typeof cleanupCallState === 'function') {
    cleanupCallState();
  }
  clearIncomingCallPush();
  const channels = [callSignalingChannel, realtimeChannel, presenceChannel].filter(Boolean);
  callSignalingChannel = null;
  realtimeChannel = null;
  presenceChannel = null;
  currentUser = null;
  resetMessageDrafts();
  switchScreenView('HOME');
  onlinePhones.clear();
  typingUsers = {};
  closeTopDropdown();
  closeLogoutConfirmModal();
  closeProfileModal();
  closeAdminModal();
  const [tokenCleared] = await Promise.all([
    clearFcmTokenOnLogout(phone),
    Promise.allSettled(channels.map(channel => supabaseClient.removeChannel(channel)))
  ]);
  isLoggingOut = false;
  if (!tokenCleared) {
    document.getElementById('loginError').textContent = 'تعذر إيقاف إشعارات هذا الجهاز.';
  }
  document.getElementById('loginScreen').style.display = 'flex';
}


function handleHeaderTap() {
  headerTapCount += 1;
  clearTimeout(headerTapTimer);
  headerTapTimer = setTimeout(() => {
    headerTapCount = 0;
  }, 1500);

  if (headerTapCount >= 5) {
    headerTapCount = 0;
    document.getElementById('adminPinInput').value = '';
    document.getElementById('adminPinError').textContent = '';
    document.getElementById('adminPinModal').style.display = 'flex';
    document.getElementById('adminPinInput').focus();
  }
}

function closeAdminPinModal() {
  document.getElementById('adminPinModal').style.display = 'none';
}

async function submitAdminPin() {
  const pin = document.getElementById('adminPinInput').value.trim();
  const errEl = document.getElementById('adminPinError');
  if (!pin) {
    errEl.textContent = 'أدخل الرمز';
    return;
  }
  if (!currentUser) {
    errEl.textContent = 'يجب تسجيل الدخول أولاً';
    return;
  }
  if (pin === '1234') {
    const { error } = await supabaseClient
      .from('members')
      .update({ role: 'admin' })
      .eq('phone', currentUser.phone);

    if (error) {
      errEl.textContent = error.message;
      return;
    }
    currentUser.role = 'admin';
    updateUserHeaderUI();
    closeAdminPinModal();
    await syncAll();
  } else {
    errEl.textContent = 'الرمز غير صحيح';
  }
}

// ==========================================
// إدارة الأعضاء
// ==========================================
let membersView = "list";
let membersPage = 0;
let selectedMemberPhone = null;
let pendingMemberAction = null;
let memberRequestPending = false;

function canManageMembers() {
  return currentUser?.role === "admin" && !isLoggingOut;
}

function getSelectedMember() {
  return members.find(member => member.phone === selectedMemberPhone);
}

function openAdminModal() {
  if (!currentUser) return;
  membersPage = 0;
  const modal = document.getElementById("adminPanelModal");
  showMembersView("list");
  if (!modal.open) modal.showModal();
  document.getElementById("membersListHeading").focus();
}

function closeAdminModal() {
  if (memberRequestPending && currentUser) return;
  const modal = document.getElementById("adminPanelModal");
  if (modal.open) modal.close();
  selectedMemberPhone = null;
  pendingMemberAction = null;
  resetAdminForm();
}

function showMembersView(view) {
  const modal = document.getElementById("adminPanelModal");
  const headingId = { list: "membersListHeading", detail: "memberDetailHeading", form: "adminFormHeading" }[view];
  membersView = view;
  for (const panel of modal.querySelectorAll("[data-members-view]")) {
    panel.hidden = panel.dataset.membersView !== view;
  }
  if (view === "list") renderAdminMembersList();
  modal.setAttribute("aria-labelledby", headingId);
  if (view === "form") updateMemberFormViewport();
  document.getElementById(headingId).focus();
}

function updateMemberFormViewport() {
  const viewport = window.visualViewport;
  if (membersView !== "form" || !viewport) return;
  const modal = document.getElementById("adminPanelModal");
  modal.style.setProperty("--member-viewport-height", `${viewport.height}px`);
  modal.style.setProperty("--member-viewport-top", `${viewport.offsetTop}px`);
}

function backMembersModal() {
  if (memberRequestPending) return;
  if (membersView === "list") {
    closeAdminModal();
  } else if (pendingMemberAction) {
    cancelMemberAction();
  } else if (membersView === "form" && editingPhoneTarget && getSelectedMember()) {
    resetAdminForm();
    showMembersView("detail");
  } else {
    resetAdminForm();
    showMembersView("list");
    const list = document.getElementById("adminMembersList");
    Array.from(list.querySelectorAll("button")).find(button => button.dataset.phone === selectedMemberPhone)?.focus();
  }
}

function resetAdminForm() {
  editingPhoneTarget = null;
  document.getElementById("adminMemberForm").reset();
  document.getElementById("adminFormError").textContent = "";
}

function openAddMemberForm() {
  if (!canManageMembers() || memberRequestPending) return;
  resetAdminForm();
  document.getElementById("adminFormHeading").textContent = "إضافة عضو";
  document.getElementById("adminPasswordLabel").textContent = "كلمة المرور";
  document.getElementById("adminUserPassword").required = true;
  document.getElementById("adminSaveUserBtn").textContent = "حفظ العضو";
  showMembersView("form");
}

function openMemberDetail(member) {
  selectedMemberPhone = member.phone;
  pendingMemberAction = null;
  document.getElementById("memberDetailError").textContent = "";
  document.getElementById("memberActionConfirm").hidden = true;
  renderMemberDetail(member);
  showMembersView("detail");
}

function renderMemberDetail(member) {
  document.getElementById("memberDetailAvatar").innerHTML = renderAvatarInnerHtml(member, member.name);
  document.getElementById("memberDetailName").textContent = member.name;
  document.getElementById("memberDetailPhone").textContent = member.phone;
  document.getElementById("memberDetailBadges").innerHTML = memberBadgesHtml(member, true);
  const status = document.getElementById("memberDetailStatus");
  status.textContent = member.status_text?.trim() || "";
  status.hidden = !status.textContent;
  const isSelf = normalizePhone(member.phone) === normalizePhone(currentUser?.phone);
  document.getElementById("memberDetailActions").hidden = !canManageMembers() || Boolean(pendingMemberAction);
  document.getElementById("memberSuspendBtn").hidden = isSelf;
  document.getElementById("memberSuspendBtn").textContent = member.is_suspended ? "إعادة تفعيل" : "إيقاف الحساب";
  const deleteButton = document.getElementById("memberDeleteBtn");
  deleteButton.disabled = isSelf;
  deleteButton.title = isSelf ? "لا يمكنك حذف حسابك الحالي" : "";
}

function startEditMember() {
  const member = getSelectedMember();
  if (!canManageMembers() || !member || memberRequestPending) return;
  resetAdminForm();
  editingPhoneTarget = member.phone;
  document.getElementById("adminFormHeading").textContent = "تعديل بيانات العضو";
  document.getElementById("adminUserName").value = member.name || "";
  document.getElementById("adminUserPhone").value = member.phone || "";
  document.getElementById("adminUserRole").value = member.role || "member";
  document.getElementById("adminPasswordLabel").textContent = "كلمة مرور جديدة (اختياري)";
  document.getElementById("adminUserPassword").required = false;
  document.getElementById("adminSaveUserBtn").textContent = "حفظ التعديلات";
  showMembersView("form");
}

async function saveAdminUser() {
  if (!canManageMembers() || membersView !== "form" || memberRequestPending) return;
  const name = document.getElementById("adminUserName").value.trim();
  const phone = normalizePhone(document.getElementById("adminUserPhone").value);
  const password = document.getElementById("adminUserPassword").value.trim();
  const role = document.getElementById("adminUserRole").value;
  const errEl = document.getElementById("adminFormError");
  const saveButton = document.getElementById("adminSaveUserBtn");
  const editPhone = editingPhoneTarget;
  const session = messageSession;

  if (!name || !phone || (!editPhone && !password)) {
    errEl.textContent = "يرجى إكمال البيانات المطلوبة";
    return;
  }

  errEl.textContent = "";
  memberRequestPending = saveButton.disabled = true;
  try {
    const fields = { phone, name, role };
    if (password) fields.password = password;
    const query = supabaseClient.from("members");
    const { data, error } = editPhone
      ? await query.update(fields).eq("phone", editPhone).select("phone").maybeSingle()
      : await query.insert([{ ...fields, is_suspended: false }]).select("phone").single();
    if (session !== messageSession || !currentUser) return;
    if (error) throw error;
    if (!data) throw new Error("تعذر العثور على العضو أو تحديث بياناته");

    const previousMember = members.find(member => member.phone === editPhone);
    const updatedMember = { ...previousMember, phone, name, role };
    if (editPhone) {
      members = members.map(member => member.phone === editPhone ? updatedMember : member);
      if (currentUser && normalizePhone(currentUser.phone) === normalizePhone(editPhone)) {
        Object.assign(currentUser, { phone, name, role });
        saveCachedUserSession(currentUser);
      }
    } else {
      members = [...members, updatedMember];
    }

    resetAdminForm();
    if (document.getElementById("adminPanelModal").open) {
      if (editPhone) openMemberDetail(updatedMember);
      else {
        membersPage = Math.floor((members.length - 1) / getMembersPageSize());
        showMembersView("list");
      }
    }
    await syncAll().catch(console.error);
  } catch (error) {
    if (session === messageSession) errEl.textContent = error.message || "تعذر حفظ بيانات العضو";
  } finally {
    memberRequestPending = saveButton.disabled = false;
  }
}

function confirmMemberAction(action) {
  const member = getSelectedMember();
  if (!canManageMembers() || !member || memberRequestPending ||
      normalizePhone(member.phone) === normalizePhone(currentUser.phone)) return;
  pendingMemberAction = action;
  const label = action === "delete" ? "حذف" : member.is_suspended ? "إعادة تفعيل" : "إيقاف";
  document.getElementById("memberActionPrompt").textContent = `هل تريد ${label} حساب «${member.name}»؟`;
  document.getElementById("memberActionConfirmBtn").textContent = label;
  document.getElementById("memberDetailError").textContent = "";
  document.getElementById("memberDetailActions").hidden = true;
  document.getElementById("memberActionConfirm").hidden = false;
  document.getElementById("memberActionCancelBtn").focus();
}

function cancelMemberAction() {
  if (memberRequestPending) return;
  const action = pendingMemberAction;
  pendingMemberAction = null;
  document.getElementById("memberActionConfirm").hidden = true;
  document.getElementById("memberDetailError").textContent = "";
  const member = getSelectedMember();
  if (member) renderMemberDetail(member);
  document.getElementById(action === "delete" ? "memberDeleteBtn" : "memberSuspendBtn").focus();
}

async function saveMemberAction() {
  const member = getSelectedMember();
  if (!canManageMembers() || !member || !pendingMemberAction || memberRequestPending ||
      normalizePhone(member.phone) === normalizePhone(currentUser.phone)) return;
  const remove = pendingMemberAction === "delete";
  const errEl = document.getElementById("memberDetailError");
  const confirmButton = document.getElementById("memberActionConfirmBtn");
  const session = messageSession;
  errEl.textContent = "";
  memberRequestPending = confirmButton.disabled = true;

  try {
    const query = supabaseClient.from("members");
    const { data, error } = await (remove ? query.delete() : query.update({ is_suspended: !member.is_suspended }))
      .eq("phone", member.phone).select("phone").maybeSingle();
    if (session !== messageSession || !currentUser) return;
    if (error) throw error;
    if (!data) throw new Error("تعذر العثور على العضو أو تنفيذ الإجراء");
    pendingMemberAction = null;
    document.getElementById("memberActionConfirm").hidden = true;
    if (remove) {
      members = members.filter(entry => entry.phone !== member.phone);
      selectedMemberPhone = null;
      showMembersView("list");
    } else {
      member.is_suspended = !member.is_suspended;
      renderMemberDetail(member);
      document.getElementById("memberSuspendBtn").focus();
    }
    if ((remove || member.is_suspended) && activeTargetId === member.phone && currentUser) {
      setActiveChatTarget("GROUP");
      goBackToChatList();
    }
    await syncAll().catch(console.error);
  } catch (error) {
    if (session === messageSession) errEl.textContent = error.message || "تعذر تنفيذ الإجراء";
  } finally {
    memberRequestPending = confirmButton.disabled = false;
  }
}

function getMembersPageSize() {
  return Math.max(1, Math.min(6, Math.floor((window.innerHeight - 200) / 62)));
}

function changeMembersPage(offset) {
  membersPage += offset;
  renderAdminMembersList();
}

function memberBadgesHtml(member, showRole = false) {
  const role = member.role === "admin" ? "مشرف" : showRole ? "عضو" : "";
  return (role ? `<span class="member-badge">${role}</span>` : "") +
    (member.is_suspended ? '<span class="member-badge suspended">موقوف</span>' : "");
}

function renderAdminMembersList() {
  const list = document.getElementById("adminMembersList");
  const focusedPhone = list.contains(document.activeElement) ? document.activeElement.dataset.phone : null;
  const pageSize = getMembersPageSize();
  const pageCount = Math.max(1, Math.ceil(members.length / pageSize));
  membersPage = Math.min(Math.max(0, membersPage), pageCount - 1);
  document.getElementById("adminAddMemberBtn").hidden = !canManageMembers();
  document.getElementById("membersCount").textContent = `العدد: ${members.length}`;
  document.getElementById("membersPagination").hidden = pageCount === 1;
  document.getElementById("membersPrevPage").disabled = membersPage === 0;
  document.getElementById("membersNextPage").disabled = membersPage === pageCount - 1;
  document.getElementById("membersPageIndicator").textContent = `${membersPage + 1} / ${pageCount}`;
  list.replaceChildren();
  if (!members.length) {
    const empty = document.createElement("div");
    empty.className = "member-empty";
    empty.textContent = "لا يوجد أعضاء مسجلون";
    list.appendChild(empty);
    return;
  }
  for (const member of members.slice(membersPage * pageSize, (membersPage + 1) * pageSize)) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "member-list-row";
    row.dataset.phone = member.phone;
    row.innerHTML = `
      <span class="admin-member-avatar" aria-hidden="true">${renderAvatarInnerHtml(member, member.name)}</span>
      <span class="member-list-text">
        <span class="member-list-name">${escapeHtml(member.name)}</span>
        <span class="member-phone" dir="ltr">${escapeHtml(member.phone)}</span>
      </span>
      <span class="member-list-badges">${memberBadgesHtml(member)}</span>
      <span class="member-list-chevron" aria-hidden="true">‹</span>`;
    row.onclick = () => openMemberDetail(member);
    list.appendChild(row);
    if (focusedPhone === member.phone) row.focus();
  }
}

function refreshMembersModal() {
  if (!document.getElementById("adminPanelModal").open) return;
  if (membersView === "list") renderAdminMembersList();
  if (membersView === "detail") {
    const member = getSelectedMember();
    if (member) renderMemberDetail(member);
    else showMembersView("list");
  }
}

window.addEventListener("resize", refreshMembersModal);
window.visualViewport?.addEventListener("resize", updateMemberFormViewport);
window.visualViewport?.addEventListener("scroll", updateMemberFormViewport);

// ==========================================
// الملف الشخصي للعضو
// ==========================================
function openProfileModal() {
  if (!currentUser) return;
  const avatarPrev = document.getElementById('profileAvatarPreview');
  if (avatarPrev) {
    avatarPrev.innerHTML = renderAvatarInnerHtml(currentUser, currentUser.name);
  }
  const avatarInput = document.getElementById('profileAvatarFileInput');
  if (avatarInput) avatarInput.value = '';
  document.getElementById('profilePhoneReadonly').value = currentUser.phone;
  document.getElementById('profileNameInput').value = currentUser.name;
  document.getElementById('profileStatusInput').value = currentUser.status_text || '';
  document.getElementById('profilePasswordInput').value = '';
  document.getElementById('profileError').textContent = '';
  document.getElementById('profileModal').style.display = 'flex';
}

function triggerAvatarPicker() {
  if (!currentUser) return;
  const input = document.getElementById('profileAvatarFileInput');
  if (input) {
    input.value = '';
    input.click();
  }
}

/**
 * ضغط وتصغير الصور مع الحفاظ على نسبة العرض إلى الارتفاع (للحالات والوسائط)
 * الأبعاد القصوى: 1080 بكسل بجودة 0.75 (WebP/JPEG) لتقليل حجم الملف مع الحفاظ على وضوح الشاشة
 */

async function handleAvatarFileSelected(event) {
  const file = event.target.files && event.target.files[0];
  if (!file || !currentUser) return;

  const errEl = document.getElementById('profileError');
  const btn = document.getElementById('changeAvatarBtn');
  errEl.textContent = '';

  if (!file.type.startsWith('image/')) {
    errEl.textContent = 'يرجى اختيار ملف صورة صالح';
    return;
  }
  if (file.size > MAX_MEDIA_BYTES) {
    errEl.textContent = 'حجم الصورة يتجاوز الحد الأقصى المسموح به (20 ميجابايت)';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'جاري ضغط ورفع الصورة...';

  try {
    const compressed = await compressAvatarToSquareBlob(file, 256, 0.75);
    const storagePath = `avatars/${currentUser.phone}_${Date.now()}.${compressed.ext}`;

    const { error: uploadErr } = await supabaseClient.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, compressed.blob, {
        contentType: compressed.contentType,
        upsert: true
      });

    if (uploadErr) {
      errEl.textContent = 'فشل رفع الصورة: ' + uploadErr.message;
      return;
    }

    const { data: pubData } = supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
    const newAvatarUrl = pubData.publicUrl;

    const { error: updateErr } = await supabaseClient
      .from('members')
      .update({ avatar_url: newAvatarUrl })
      .eq('phone', currentUser.phone);

    if (updateErr) {
      errEl.textContent = 'فشل حفظ رابط الصورة: ' + updateErr.message;
      return;
    }

    currentUser.avatar_url = newAvatarUrl;
    saveCachedUserSession(currentUser);
    const memberIdx = members.findIndex(m => m.phone === currentUser.phone);
    if (memberIdx !== -1) {
      members[memberIdx].avatar_url = newAvatarUrl;
    }

    const avatarPrev = document.getElementById('profileAvatarPreview');
    if (avatarPrev) {
      avatarPrev.innerHTML = renderAvatarInnerHtml(currentUser, currentUser.name);
    }

    updateUserHeaderUI();
    renderStoriesBar();
    renderDirectory();
  } catch (err) {
    errEl.textContent = (err && err.message) || 'حدث خطأ أثناء معالجة الصورة';
  } finally {
    btn.disabled = false;
    btn.textContent = 'تغيير الصورة 📷';
  }
}

function closeProfileModal() {
  document.getElementById('profileModal').style.display = 'none';
}

async function saveOwnProfile() {
  if (!currentUser) return;
  const newName = document.getElementById('profileNameInput').value.trim();
  const newStatus = document.getElementById('profileStatusInput').value.trim().slice(0, 60);
  const newPassword = document.getElementById('profilePasswordInput').value.trim();
  const errEl = document.getElementById('profileError');

  if (!newName) {
    errEl.textContent = 'الاسم لا يمكن أن يكون فارغاً';
    return;
  }

  const updates = { name: newName, status_text: newStatus };
  if (newPassword) updates.password = newPassword;

  const { error } = await supabaseClient
    .from('members')
    .update(updates)
    .eq('phone', currentUser.phone);

  if (error) {
    errEl.textContent = error.message;
    return;
  }

  currentUser.name = newName;
  currentUser.status_text = newStatus;
  if (newPassword) currentUser.password = newPassword;
  saveCachedUserSession(currentUser);
  updateUserHeaderUI();
  closeProfileModal();
  await syncAll();
}


function scheduleAfterFirstPaint(callback) {
  if (typeof callback !== 'function') return;
  if (document.hidden || typeof requestAnimationFrame !== 'function') {
    callback();
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(callback);
  });
}

// استعادة الجلسة عند فتح الصفحة
async function initApp() {
  initAppHistoryGuard();
  requestNativeNotificationPermissions();
  initPushNotifications();
  let savedPhone = null;
  let cachedUser = null;

  try {
    savedPhone = localStorage.getItem(SESSION_STORAGE_KEY);
  } catch (e) {}
  if (!savedPhone) {
    savedPhone = getSessionCookie(SESSION_COOKIE_PHONE_KEY);
  }
  savedPhone = normalizePhone(savedPhone);

  try {
    const raw = localStorage.getItem(CACHED_USER_STORAGE_KEY) || getSessionCookie(SESSION_COOKIE_USER_KEY);
    if (raw) cachedUser = JSON.parse(raw);
  } catch (e) {}

  const cachedPhone = cachedUser && cachedUser.phone ? normalizePhone(cachedUser.phone) : '';
  const sessionPhone = savedPhone || cachedPhone || '';

  if (sessionPhone) {
    currentUser =
      cachedUser && cachedPhone === sessionPhone
        ? { ...cachedUser, phone: sessionPhone }
        : { phone: sessionPhone, name: sessionPhone, role: 'member', avatar_url: null, status_text: '', is_suspended: false };

    // إعادة تثبيت النسخة الاحتياطية في localStorage والكوكيز
    saveCachedUserSession(currentUser);

    document.getElementById('loginScreen').style.display = 'none';
    switchScreenView('HOME');

    try {
      mutedChatsSet = loadMutedChatsFromStorage();
      pinnedChatsList = loadPinnedChatsFromStorage();
      isGlobalSoundEnabled = loadGlobalSoundSetting();
      if (isGlobalSoundEnabled && localStorage.getItem(GLOBAL_SOUND_STORAGE_KEY) === 'true') {
        ensureAudioContext();
      }
      updateNotificationButtonUI();
      updateUserHeaderUI();
      renderDirectory();
      requestBrowserNotificationPermission();
    } catch (e) {}

    // تأجيل رسم الحالات لما بعد الرسم الأول لقائمة المحادثات
    scheduleAfterFirstPaint(() => {
      if (currentUser && !isLoggingOut && typeof renderStoriesBar === 'function') {
        renderStoriesBar();
      }
    });

    // بدء تهيئة Supabase دون حجب الرسم الأول للواجهة
    let client = null;
    try {
      client = await initializeSupabaseClient();
    } catch (error) {
      console.warn('[Supabase] Startup configuration unavailable:', error.message);
      return;
    }

    if (!currentUser || isLoggingOut || !client) return;
    if (latestFcmToken) saveFcmTokenToSupabase(latestFcmToken);

    await Promise.allSettled([
      startRealtimeAndPresence(),
      syncAll()
    ]);
    return;
  }

  try {
    mutedChatsSet = loadMutedChatsFromStorage();
    pinnedChatsList = loadPinnedChatsFromStorage();
    isGlobalSoundEnabled = loadGlobalSoundSetting();
    updateNotificationButtonUI();
  } catch (e) {}
  document.getElementById('homeScreen').classList.remove('active');
  document.getElementById('loginScreen').style.display = 'flex';

  initializeSupabaseClient().catch(error => {
    console.warn('[Supabase] Startup configuration unavailable:', error.message);
    const errEl = document.getElementById('loginError');
    if (errEl && !currentUser) {
      errEl.textContent = 'تعذر تحميل إعدادات الاتصال. حاول مرة أخرى.';
    }
  });
}

// إتاحة دوال المصادقة والحساب عالمياً للواجهة
Object.assign(window, {
  handleLogin,
  handleJoin,
  openLogoutConfirmModal,
  closeLogoutConfirmModal,
  handleLogoutInputCheck,
  confirmAndLogout,
  logoutUser,
  handleHeaderTap,
  closeAdminPinModal,
  submitAdminPin,
  openAdminModal,
  closeAdminModal,
  backMembersModal,
  openAddMemberForm,
  changeMembersPage,
  startEditMember,
  saveAdminUser,
  confirmMemberAction,
  cancelMemberAction,
  saveMemberAction,
  openProfileModal,
  closeProfileModal,
  triggerAvatarPicker,
  handleAvatarFileSelected,
  saveOwnProfile,
  initApp,
  saveCachedUserSession
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
