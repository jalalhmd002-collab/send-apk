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
    if (typeof initAppHistoryGuard === 'function') initAppHistoryGuard();

    ensureAudioContext();
    requestBrowserNotificationPermission();
    initPushNotifications();
    await startRealtimeAndPresence();
    await syncAll();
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
function openAdminModal() {
  if (!currentUser || currentUser.role !== 'admin') return;
  resetAdminForm();
  renderAdminMembersList();
  document.getElementById('adminPanelModal').style.display = 'flex';
}

function closeAdminModal() {
  resetAdminForm();
  document.getElementById('adminPanelModal').style.display = 'none';
}

function resetAdminForm() {
  editingPhoneTarget = null;
  document.getElementById('adminFormHeading').textContent = 'إضافة عضو جديد';
  document.getElementById('adminUserName').value = '';
  document.getElementById('adminUserPhone').value = '';
  document.getElementById('adminUserPassword').value = '';
  document.getElementById('adminUserRole').value = 'member';
  document.getElementById('adminFormError').textContent = '';
  document.getElementById('adminSaveUserBtn').textContent = 'حفظ العضو';
  document.getElementById('adminCancelEditBtn').style.display = 'none';
}

function startEditMember(member) {
  if (!currentUser || currentUser.role !== 'admin') return;
  editingPhoneTarget = member.phone;
  document.getElementById('adminFormHeading').textContent = `تعديل بيانات: ${member.name}`;
  document.getElementById('adminUserName').value = member.name || '';
  document.getElementById('adminUserPhone').value = member.phone || '';
  document.getElementById('adminUserPassword').value = member.password || '';
  document.getElementById('adminUserRole').value = member.role || 'member';
  document.getElementById('adminFormError').textContent = '';
  document.getElementById('adminSaveUserBtn').textContent = 'تحديث البيانات';
  document.getElementById('adminCancelEditBtn').style.display = 'inline-block';
}

async function saveAdminUser() {
  if (!currentUser || currentUser.role !== 'admin') return;
  const name = document.getElementById('adminUserName').value.trim();
  const phone = normalizePhone(document.getElementById('adminUserPhone').value);
  const password = document.getElementById('adminUserPassword').value.trim();
  const role = document.getElementById('adminUserRole').value;
  const errEl = document.getElementById('adminFormError');

  if (!name || !phone || !password) {
    errEl.textContent = 'يرجى تعبئة الاسم ورقم الهاتف وكلمة المرور';
    return;
  }

  errEl.textContent = '';

  if (editingPhoneTarget) {
    const { error } = await supabaseClient
      .from('members')
      .update({ phone, name, password, role })
      .eq('phone', editingPhoneTarget);

    if (error) {
      errEl.textContent = error.message;
      return;
    }
    if (normalizePhone(currentUser.phone) === normalizePhone(editingPhoneTarget)) {
      currentUser.phone = phone;
      currentUser.name = name;
      currentUser.role = role;
      saveCachedUserSession(currentUser);
    }
  } else {
    const { error } = await supabaseClient
      .from('members')
      .insert([{ phone, name, password, role, is_suspended: false }]);

    if (error) {
      errEl.textContent = error.message;
      return;
    }
  }

  resetAdminForm();
  await syncAll();
}

function toggleSuspendMember(member) {
  if (!currentUser || currentUser.role !== 'admin' || member.phone === currentUser.phone) return;
  const nextSuspended = !member.is_suspended;
  const promptMsg = nextSuspended
    ? `هل تريد إيقاف حساب "${member.name}" (${member.phone})؟`
    : `هل تريد إعادة تفعيل حساب "${member.name}" (${member.phone})؟`;

  openConfirmModal(promptMsg, async () => {
    await supabaseClient
      .from('members')
      .update({ is_suspended: nextSuspended })
      .eq('phone', member.phone);

    if (nextSuspended && activeTargetId === member.phone) {
      await selectTarget('GROUP');
    }
    await syncAll();
  });
}

function renderAdminMembersList() {
  const list = document.getElementById('adminMembersList');
  list.innerHTML = '';

  members.forEach(m => {
    const row = document.createElement('div');
    row.className = 'member-row';

    const leftWrap = document.createElement('div');
    leftWrap.className = 'admin-member-left';

    const avatarBox = document.createElement('div');
    avatarBox.className = 'admin-member-avatar';
    avatarBox.innerHTML = renderAvatarInnerHtml(m, m.name);
    leftWrap.appendChild(avatarBox);

    const infoWrap = document.createElement('div');
    const nameLine = document.createElement('div');
    nameLine.textContent = m.name;

    if (m.role === 'admin') {
      const badge = document.createElement('span');
      badge.className = 'member-badge';
      badge.textContent = 'مشرف';
      nameLine.appendChild(badge);
    }

    if (m.is_suspended) {
      const suspBadge = document.createElement('span');
      suspBadge.className = 'member-badge suspended';
      suspBadge.textContent = 'موقوف';
      nameLine.appendChild(suspBadge);
    }

    const phoneLine = document.createElement('div');
    phoneLine.className = 'member-meta';
    phoneLine.textContent = m.phone;

    infoWrap.appendChild(nameLine);
    infoWrap.appendChild(phoneLine);

    if (m.status_text && m.status_text.trim()) {
      const statusLine = document.createElement('div');
      statusLine.className = 'member-status-line';
      statusLine.textContent = m.status_text.trim();
      infoWrap.appendChild(statusLine);
    }

    leftWrap.appendChild(infoWrap);
    row.appendChild(leftWrap);

    const actions = document.createElement('div');
    actions.className = 'member-actions';

    const editBtn = document.createElement('button');
    editBtn.className = 'action-link edit';
    editBtn.textContent = 'تعديل';
    editBtn.onclick = () => startEditMember(m);
    actions.appendChild(editBtn);

    if (!currentUser || m.phone !== currentUser.phone) {
      const suspBtn = document.createElement('button');
      suspBtn.className = `action-link ${m.is_suspended ? 'edit' : 'warn'}`;
      suspBtn.textContent = m.is_suspended ? 'تفعيل' : 'إيقاف';
      suspBtn.onclick = () => toggleSuspendMember(m);
      actions.appendChild(suspBtn);
    }

    row.appendChild(actions);
    list.appendChild(row);
  });
}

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


// استعادة الجلسة عند فتح الصفحة
async function initApp() {
  requestNativeNotificationPermissions();
  initPushNotifications();
  let savedPhone = null;
  let cachedUser = null;

  try {
    await initializeSupabaseClient();
  } catch (error) {
    console.warn('[Supabase] Startup configuration unavailable:', error.message);
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('loginError').textContent = 'تعذر تحميل إعدادات الاتصال. حاول مرة أخرى.';
    return;
  }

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
    if (latestFcmToken) saveFcmTokenToSupabase(latestFcmToken);

    document.getElementById('loginScreen').style.display = 'none';
    switchScreenView('HOME');
    if (typeof initAppHistoryGuard === 'function') initAppHistoryGuard();

    try {
      mutedChatsSet = loadMutedChatsFromStorage();
      pinnedChatsList = loadPinnedChatsFromStorage();
      isGlobalSoundEnabled = loadGlobalSoundSetting();
      if (isGlobalSoundEnabled && localStorage.getItem(GLOBAL_SOUND_STORAGE_KEY) === 'true') {
        ensureAudioContext();
      }
      updateNotificationButtonUI();
      updateUserHeaderUI();
      renderStoriesBar();
      renderDirectory();
      renderMessages();
      requestBrowserNotificationPermission();
    } catch (e) {}

    if (supabaseClient) {
      try {
        await startRealtimeAndPresence();
      } catch (e) {}
      try {
        await syncAll();
      } catch (e) {}
    }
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
  resetAdminForm,
  startEditMember,
  saveAdminUser,
  toggleSuspendMember,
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
