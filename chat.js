async function copySingleMessageText(msg) {
  if (!msg) return;
  const { cleanContent } = parseForwardedContent(msg.content);
  const trimmed = cleanContent.trim();
  if (!trimmed) return;
  const copied = await copyTextToClipboardSafe(trimmed);
  if (copied) {
    showCopyToast('تم نسخ الرسالة');
  }
}

async function copySelectedMessagesText() {
  if (!isSelectionMode || selectedMessageIds.size === 0) return;
  const selectedMsgs = getSelectedMessagesChronological();
  const texts = selectedMsgs
    .map(m => parseForwardedContent(m.content).cleanContent.trim())
    .filter(Boolean);

  if (!texts.length) return;
  const joined = texts.join('\n');
  const copied = await copyTextToClipboardSafe(joined);
  if (copied) {
    showCopyToast(texts.length > 1 ? 'تم نسخ الرسائل' : 'تم نسخ الرسالة');
  }
  exitSelectionMode();
}


// ==========================================
// الصوت والإشعارات وكتم المحادثات
// ==========================================
function normalizeMuteStorageKey(targetId) {
  return !targetId || targetId === 'GROUP' || targetId === 'public_group'
    ? 'public_group'
    : String(targetId).trim();
}

function loadMutedChatsFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(MUTED_CHATS_STORAGE_KEY) || '[]');
    if (Array.isArray(raw)) {
      return new Set(raw.map(normalizeMuteStorageKey));
    }
  } catch (_) {}
  return new Set();
}

function saveMutedChatsToStorage() {
  try {
    localStorage.setItem(MUTED_CHATS_STORAGE_KEY, JSON.stringify(Array.from(mutedChatsSet)));
  } catch (_) {}
}

function isChatMuted(targetId) {
  return mutedChatsSet.has(normalizeMuteStorageKey(targetId));
}

function toggleMuteForChat(targetId) {
  const key = normalizeMuteStorageKey(targetId);
  if (mutedChatsSet.has(key)) {
    mutedChatsSet.delete(key);
  } else {
    mutedChatsSet.add(key);
  }
  saveMutedChatsToStorage();
  updateUserHeaderUI();
  renderDirectory();
}

function loadPinnedChatsFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_CHATS_STORAGE_KEY) || '[]');
    if (Array.isArray(raw)) {
      return Array.from(new Set(raw.map(normalizeMuteStorageKey)));
    }
  } catch (_) {}
  return [];
}

function savePinnedChatsToStorage() {
  try {
    localStorage.setItem(PINNED_CHATS_STORAGE_KEY, JSON.stringify(pinnedChatsList));
  } catch (_) {}
}

function isChatPinned(targetId) {
  return pinnedChatsList.includes(normalizeMuteStorageKey(targetId));
}

function togglePinForChat(targetId) {
  const key = normalizeMuteStorageKey(targetId);
  const existingIdx = pinnedChatsList.indexOf(key);
  if (existingIdx !== -1) {
    pinnedChatsList.splice(existingIdx, 1);
  } else {
    if (pinnedChatsList.length >= MAX_PINNED_CHATS) {
      openConfirmModal(`يمكنك تثبيت ${MAX_PINNED_CHATS} محادثات كحد أقصى. يرجى إلغاء تثبيت محادثة أولاً.`, () => {});
      return;
    }
    pinnedChatsList.unshift(key);
  }
  savePinnedChatsToStorage();
  updateUserHeaderUI();
  renderDirectory();
}

function loadGlobalSoundSetting() {
  try {
    const saved = localStorage.getItem(GLOBAL_SOUND_STORAGE_KEY);
    if (saved === 'false') return false;
    if (saved === 'true') return true;
  } catch (_) {}
  return true;
}

function saveGlobalSoundSetting(enabled) {
  isGlobalSoundEnabled = Boolean(enabled);
  try {
    localStorage.setItem(GLOBAL_SOUND_STORAGE_KEY, isGlobalSoundEnabled ? 'true' : 'false');
  } catch (_) {}
}

function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function playNotificationChime() {
  if (!isGlobalSoundEnabled) return;
  try {
    ensureAudioContext();
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const notes = [587.33, 880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.35);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.38);
    });
  } catch (_) {}
}

function updateNotificationButtonUI() {
  const btn = document.getElementById('enableNotifBtn');
  if (!btn) return;
  const notifGranted = 'Notification' in window && Notification.permission === 'granted';
  const soundSaved = localStorage.getItem(GLOBAL_SOUND_STORAGE_KEY) === 'true';
  if (notifGranted || soundSaved) {
    btn.innerHTML = '<span>التنبيهات مفعّلة 🔔</span>';
    btn.classList.add('enabled');
  } else {
    btn.innerHTML = '<span>تفعيل التنبيهات 🔔</span>';
    btn.classList.remove('enabled');
  }
}

function requestBrowserNotificationPermission() {
  requestNativeNotificationPermissions();
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().then(() => updateNotificationButtonUI()).catch(() => {});
  } else {
    updateNotificationButtonUI();
  }
}

function enableNotificationsAndAudio() {
  saveGlobalSoundSetting(true);
  ensureAudioContext();
  playNotificationChime();
  requestNativeNotificationPermissions();
  if ('Notification' in window) {
    Notification.requestPermission().then(() => updateNotificationButtonUI()).catch(() => {});
  } else {
    updateNotificationButtonUI();
  }
}

function startTitleFlash(label) {
  if (titleFlashInterval) return;
  let toggle = false;
  titleFlashInterval = setInterval(() => {
    document.title = toggle ? originalDocTitle : `🔔 ${label || 'رسالة جديدة'}`;
    toggle = !toggle;
  }, 1100);
}

function stopTitleFlash() {
  if (titleFlashInterval) {
    clearInterval(titleFlashInterval);
    titleFlashInterval = null;
  }
  document.title = originalDocTitle;
}

window.addEventListener('focus', stopTitleFlash);

function showIncomingToast(msg) {
  const isPrivateGroup = isPrivateGroupTarget(msg.chat_id);
  const privateGroupObj = isPrivateGroup ? getPrivateGroupByTarget(msg.chat_id) : null;
  if (isPrivateGroup && (!privateGroupObj || !currentUser || !isUserInPrivateGroup(privateGroupObj, currentUser.phone))) {
    return;
  }
  const isPublicGroup = !isPrivateGroup && !msg.receiver_phone;
  const chatKey = isPrivateGroup ? msg.chat_id : isPublicGroup ? 'GROUP' : msg.sender_phone;
  if (isChatMuted(chatKey)) return;

  const senderMember = members.find(m => m.phone === msg.sender_phone);
  const senderName = (senderMember && senderMember.name) || msg.sender_name || msg.sender_phone;
  const parsedContent = parseForwardedContent(msg.content);
  const preview = parsedContent.cleanContent
    ? parsedContent.cleanContent
    : msg.media_type === 'image'
      ? '📷 صورة'
      : msg.media_type === 'video'
        ? '🎬 فيديو'
        : msg.media_type === 'audio'
          ? '🎤 رسالة صوتية'
          : `📄 ${msg.media_name || 'مرفق'}`;

  toastJumpTarget = chatKey;
  document.getElementById('toastAvatar').textContent = senderName.trim().slice(0, 2) || '؟';
  document.getElementById('toastSenderName').textContent = senderName;
  document.getElementById('toastContextBadge').textContent = isPrivateGroup
    ? privateGroupObj.name
    : isPublicGroup
      ? 'المجموعة العامة'
      : 'رسالة خاصة';
  document.getElementById('toastPreviewText').textContent = preview;

  const toastEl = document.getElementById('messageToast');
  toastEl.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 5000);

  playNotificationChime();
  startTitleFlash(senderName);

  const ctxLabel = isPrivateGroup ? privateGroupObj.name : isPublicGroup ? 'المجموعة العامة' : 'خاص';
  scheduleNativeLocalNotification(`${senderName} (${ctxLabel})`, preview, {
    extra: { target: chatKey }
  });

  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(`${senderName} (${ctxLabel})`, {
        body: preview
      });
      n.onclick = () => {
        window.focus();
        selectTarget(toastJumpTarget);
        n.close();
      };
    } catch (_) {}
  }
}

function showReactionToast(msg, reactorPhone, emoji) {
  if (!msg || !reactorPhone || !emoji) return;
  const isGroup = !msg.receiver_phone;
  const chatKey = isGroup ? 'GROUP' : reactorPhone;
  if (isChatMuted(chatKey)) return;

  const reactorMember = members.find(m => m.phone === reactorPhone);
  const reactorName = (reactorMember && reactorMember.name) || reactorPhone;
  const parsedContent = parseForwardedContent(msg.content);
  const rawSnippet = parsedContent.cleanContent
    ? parsedContent.cleanContent
    : msg.media_type === 'image'
      ? '📷 صورة'
      : msg.media_type === 'video'
        ? '🎬 فيديو'
        : msg.media_type === 'audio'
          ? '🎤 رسالة صوتية'
          : `📄 ${msg.media_name || 'مرفق'}`;
  const trimmedSnippet = rawSnippet.length > 35 ? `${rawSnippet.slice(0, 35)}...` : rawSnippet;
  const preview = `تفاعل بـ ${emoji} على: "${trimmedSnippet}"`;

  toastJumpTarget = chatKey;
  document.getElementById('toastAvatar').textContent = reactorName.trim().slice(0, 2) || '؟';
  document.getElementById('toastSenderName').textContent = reactorName;
  document.getElementById('toastContextBadge').textContent = isGroup ? 'المجموعة العامة' : 'رسالة خاصة';
  document.getElementById('toastPreviewText').textContent = preview;

  const toastEl = document.getElementById('messageToast');
  toastEl.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 5000);

  playNotificationChime();
  startTitleFlash(reactorName);

  if (document.hidden || activeView !== 'CHAT' || activeTargetId !== chatKey) {
    scheduleNativeLocalNotification(
      `${reactorName} (${isGroup ? 'المجموعة العامة' : 'خاص'})`,
      preview,
      { extra: { target: chatKey } }
    );
  }

  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(`${reactorName} (${isGroup ? 'المجموعة العامة' : 'خاص'})`, {
        body: preview
      });
      n.onclick = () => {
        window.focus();
        selectTarget(toastJumpTarget);
        n.close();
      };
    } catch (_) {}
  }
}

function handleToastClick() {
  const toastEl = document.getElementById('messageToast');
  toastEl.classList.remove('show');
  stopTitleFlash();
  if (toastJumpTarget) {
    selectTarget(toastJumpTarget);
  }
}


// ==========================================
// التنقل بين الشاشة الرئيسية وشاشة المحادثة والقائمة المنسدلة
// ==========================================
function switchScreenView(viewName) {
  if (viewName !== 'CHAT') cancelMessageEdit(false);
  activeView = viewName;
  const homeEl = document.getElementById('homeScreen');
  const chatEl = document.getElementById('chatScreen');
  if (homeEl) homeEl.classList.toggle('active', viewName === 'HOME');
  if (chatEl) chatEl.classList.toggle('active', viewName === 'CHAT');
}

function goBackToChatList() {
  closeTopDropdown();
  exitSelectionMode();
  if (presenceChannel && currentUser) {
    presenceChannel
      .track({
        phone: currentUser.phone,
        name: currentUser.name,
        typing_to: null,
        online_at: new Date().toISOString()
      })
      .catch(() => {});
  }
  switchScreenView('HOME');
  renderDirectory();
}

function toggleTopDropdown(event) {
  if (event) event.stopPropagation();
  closeChatDropdown();
  const menu = document.getElementById('topDropdownMenu');
  if (!menu || !currentUser) return;
  if (menu.open) {
    closeTopDropdown();
    return;
  }
  document.getElementById('homeMenuBtn').setAttribute('aria-expanded', 'true');
  menu.showModal();
}

function closeTopDropdown() {
  const menu = document.getElementById('topDropdownMenu');
  if (menu?.open) menu.close();
}

function openAddContactDialog() {
  if (!currentUser || isLoggingOut) return;
  const dialog = document.getElementById('addContactDialog');
  if (dialog.open) return;
  closeTopDropdown();
  dialog.showModal();
}

function closeAddContactDialog() {
  const dialog = document.getElementById('addContactDialog');
  if (dialog.open) dialog.close();
}

function toggleChatDropdown(event) {
  if (event) event.stopPropagation();
  closeTopDropdown();
  const menu = document.getElementById('chatDropdownMenu');
  if (menu) menu.classList.toggle('open');
}

function closeChatDropdown() {
  const menu = document.getElementById('chatDropdownMenu');
  if (menu) menu.classList.remove('open');
}

function closeAllMessageDropdowns() {
  document.querySelectorAll('.msg-bubble-dropdown.open').forEach(el => el.classList.remove('open'));
  document.querySelectorAll('.msg-corner-arrow-btn.open').forEach(el => el.classList.remove('open'));
}

function toggleMessageDropdown(event, msgIdStr) {
  if (event) event.stopPropagation();
  closeTopDropdown();
  closeChatDropdown();
  const targetMenu = document.getElementById(`msgDropdown_${msgIdStr}`);
  const targetBtn = document.getElementById(`msgArrowBtn_${msgIdStr}`);
  const wasOpen = targetMenu && targetMenu.classList.contains('open');
  closeAllMessageDropdowns();
  if (!wasOpen && targetMenu && targetBtn) {
    targetMenu.classList.remove('flip-up');
    targetMenu.style.left = '4px';
    targetMenu.style.right = 'auto';
    targetMenu.classList.add('open');
    targetBtn.classList.add('open');

    // ضبط التموضع الذكي لمنع خروج القائمة خارج حدود الشاشة على الهاتف أو الحاسوب
    const rect = targetMenu.getBoundingClientRect();
    const chatContainer = document.getElementById('chatContainer');
    const boundsRect = chatContainer
      ? chatContainer.getBoundingClientRect()
      : { left: 8, right: window.innerWidth - 8, bottom: window.innerHeight - 16 };

    if (rect.left < 8) {
      const shiftRight = 8 - rect.left;
      targetMenu.style.left = `${4 + shiftRight}px`;
    } else if (rect.right > window.innerWidth - 8) {
      targetMenu.style.left = 'auto';
      targetMenu.style.right = '4px';
    }

    if (rect.bottom > boundsRect.bottom - 6) {
      targetMenu.classList.add('flip-up');
    }
  }
}

document.addEventListener('click', () => {
  closeChatDropdown();
  closeAllMessageDropdowns();
});


// ==========================================
// التحديث والمزامنة مع Supabase
// ==========================================
const SYNC_MESSAGES_LIMIT = 250;
let membersLoaded = false;
let membersLoadFailed = false;
let membersSync = null;

function getUserHeaderSignature(user) {
  if (!user) return '';
  return `${user.phone || ''}|${user.name || ''}|${user.avatar_url || ''}|${user.role || ''}|${user.status_text || ''}`;
}

function getMembersSignature(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map(m => `${m.phone || ''}:${m.name || ''}:${m.avatar_url || ''}:${m.role || ''}:${m.is_suspended ? 1 : 0}:${m.status_text || ''}:${m.created_at || ''}`)
    .join('\n');
}

function getMessagesSignature(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map(m => {
      const readCount = Array.isArray(m.read_by) ? m.read_by.length : 0;
      const reactions = m.reactions && typeof m.reactions === 'object' ? JSON.stringify(m.reactions) : '';
      return `${m.id}:${m.is_read ? 1 : 0}:${readCount}:${m.is_deleted ? 1 : 0}:${m.is_pinned ? 1 : 0}:${m.edited_at || ''}:${m.content || ''}:${reactions}`;
    })
    .join('|');
}

function getStoriesSignature(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map(s => `${s.id}:${s.user_phone || ''}:${s.media_url || ''}:${Array.isArray(s.viewers) ? s.viewers.length : 0}`)
    .join('|');
}

function getPrivateGroupsSignature(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list
    .map(g => `${g.id}:${g.name || ''}:${Array.isArray(g.members) ? g.members.join(',') : ''}`)
    .join('|');
}

function scheduleDeferredStoriesRender() {
  if (typeof renderStoriesBar !== 'function') return;
  if (document.hidden || typeof requestAnimationFrame !== 'function') {
    if (currentUser && !isLoggingOut) renderStoriesBar();
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (currentUser && !isLoggingOut) renderStoriesBar();
    });
  });
}

function syncMembers() {
  if (!currentUser || isLoggingOut || !supabaseClient || !contactSessionToken) return Promise.resolve();
  const session = messageSession;

  if (membersSync?.session === session) {
    membersSync.refreshRequested = true;
    return membersSync.promise;
  }

  const sync = { session, refreshRequested: true };
  membersSync = sync;
  sync.promise = (async () => {
    try {
      while (sync.refreshRequested && session === messageSession && currentUser && !isLoggingOut) {
        sync.refreshRequested = false;
        try {
          await loadMembers(sync);
        } catch (error) {
          if (session !== messageSession) return;
          membersLoadFailed = true;
          updateUserHeaderUI();
        console.warn('[Supabase] Could not load contacts:', error.message);
        }
      }
    } finally {
      if (membersSync === sync) membersSync = null;
    }
  })();
  return sync.promise;
}

async function loadMembers(sync) {
  const { data, error } = await supabaseClient.rpc('messenger_contacts', { p_session: contactSessionToken });
  if (sync.session !== messageSession || sync.refreshRequested || !currentUser) return;
  if (error?.code === 'PT401' || (!error && !data?.user)) {
    await logoutUser();
    document.getElementById('loginError').textContent = 'يرجى تسجيل الدخول مرة أخرى';
    return;
  }
  if (error) throw error;

  const { user: freshMe, contacts: nextMembers } = data;
  const membersChanged = getMembersSignature(members) !== getMembersSignature(nextMembers);
  const needsStatusUpdate = !membersLoaded || membersLoadFailed;
  const userChanged = getUserHeaderSignature(currentUser) !== getUserHeaderSignature(freshMe);
  if (membersChanged) members = nextMembers;
  membersLoaded = true;
  membersLoadFailed = false;
  if (userChanged) {
    currentUser = freshMe;
    saveCachedUserSession(currentUser);
  }
  if (needsStatusUpdate || userChanged || membersChanged) updateUserHeaderUI();
  if (userChanged || membersChanged) {
    renderDirectory();
    if (activeView === 'CHAT') renderMessages();
    if (stories.length > 0) scheduleDeferredStoriesRender();
  }
  if (userChanged && !canManageMembers()) closeAdminModal();
}

async function addContact(event) {
  event.preventDefault();
  if (!currentUser || !contactSessionToken || isLoggingOut) return;
  const session = messageSession;
  const input = document.getElementById('contactIdentifier');
  const button = document.getElementById('addContactBtn');
  const status = document.getElementById('addContactStatus');
  const identifier = input.value.trim();
  if (!identifier || button.disabled) return;

  status.textContent = 'جاري البحث…';
  button.disabled = true;
  try {
    await initializeSupabaseClient();
    if (session !== messageSession) return;
    const { data, error } = await supabaseClient.rpc('messenger_add_contact', {
      p_session: contactSessionToken, p_identifier: identifier
    });
    if (session !== messageSession) return;
    if (error?.code === 'PT401') {
      await syncMembers();
      return;
    }
    if (error) throw error;

    const messagesByResult = {
      added: 'تمت إضافة جهة الاتصال',
      exists: 'جهة الاتصال مضافة بالفعل',
      self: 'لا يمكنك إضافة حسابك',
      ambiguous: 'استخدم رقم الهاتف لتحديد الحساب',
      not_found: 'لم يتم العثور على عضو بهذا المعرّف'
    };
    status.textContent = messagesByResult[data.result] || 'تعذر إضافة جهة الاتصال';
    if (data.contact) {
      if (!members.some(member => member.phone === data.contact.phone)) {
        members = [...members, data.contact];
        renderDirectory();
      }
      input.value = '';
      await syncMembers();
      if (session === messageSession && !realtimeChannel && membersLoaded) {
        await Promise.allSettled([startRealtimeAndPresence(), syncConversationData()]);
      }
    }
  } catch (error) {
    if (session === messageSession) status.textContent = 'تعذر إضافة جهة الاتصال. حاول مرة أخرى.';
    console.warn('[Supabase] Could not add contact:', error.message);
  } finally {
    if (session === messageSession) button.disabled = false;
  }
}

function syncAll() {
  return Promise.all([syncMembers(), syncConversationData()]);
}

async function syncConversationData() {
  if (!currentUser || isLoggingOut || !supabaseClient) return;
  const session = messageSession;

  const prevMessagesSig = getMessagesSignature(messages);
  const prevStoriesSig = getStoriesSignature(stories);
  const prevGroupsSig = getPrivateGroupsSignature(privateGroups);

  const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [messagesRes, storiesRes, groupsRes] = await Promise.all([
    supabaseClient.from('messages').select('*').order('created_at', { ascending: false }).limit(SYNC_MESSAGES_LIMIT),
    supabaseClient.from('stories').select('*').gte('created_at', cutoff24h).order('created_at', { ascending: true }),
    supabaseClient.from('groups').select('*').order('created_at', { ascending: true })
  ]);
  if (!currentUser || isLoggingOut || session !== messageSession) return;

  if (!messagesRes.error && Array.isArray(messagesRes.data)) {
    const locallyEditedMessages = new Map(messages.filter(message => message.edited_at)
      .map(message => [String(message.id), message]));
    messages = messagesRes.data.slice().reverse().map(message => {
      const edited = locallyEditedMessages.get(String(message.id));
      if (edited && (!message.edited_at || Date.parse(edited.edited_at) > Date.parse(message.edited_at))) {
        return { ...message, content: edited.content, edited_at: edited.edited_at };
      }
      return message;
    });
  }

  if (!storiesRes.error && Array.isArray(storiesRes.data)) {
    stories = storiesRes.data.filter(isStoryActive24h);
  }

  if (groupsRes && !groupsRes.error && Array.isArray(groupsRes.data)) {
    privateGroups = groupsRes.data.filter(g => isUserInPrivateGroup(g, currentUser.phone));
    if (isPrivateGroupTarget(activeTargetId) && !getPrivateGroupByTarget(activeTargetId)) {
      setActiveChatTarget('GROUP');
      if (activeView === 'CHAT') {
        switchScreenView('HOME');
      }
    }
  }

  const messagesChanged = getMessagesSignature(messages) !== prevMessagesSig;
  const storiesChanged = getStoriesSignature(stories) !== prevStoriesSig;
  const groupsChanged = getPrivateGroupsSignature(privateGroups) !== prevGroupsSig;

  if (groupsChanged) updateUserHeaderUI();
  if (messagesChanged || groupsChanged) {
    renderDirectory();
  }
  if (activeView === 'CHAT' && (messagesChanged || groupsChanged)) {
    renderMessages();
  }
  if (storiesChanged) scheduleDeferredStoriesRender();
  await markActiveChatMessagesRead();
}

async function startRealtimeAndPresence() {
  if (!currentUser || !supabaseClient || isLoggingOut) return;
  const session = messageSession;

  if (realtimeChannel) {
    await supabaseClient.removeChannel(realtimeChannel);
  }
  if (presenceChannel) {
    await supabaseClient.removeChannel(presenceChannel);
  }
  if (!currentUser || isLoggingOut || session !== messageSession) return;

  realtimeChannel = supabaseClient
    .channel('public:chat-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, async payload => {
      if (!currentUser || isLoggingOut) return;
      if (payload.eventType === 'INSERT') {
        const newMsg = payload.new;
        if (!messages.some(m => String(m.id) === String(newMsg.id))) {
          messages.push(newMsg);
        }
        renderDirectory();
        scheduleRenderMessages();

        const isPrivateGroupMsg = isPrivateGroupTarget(newMsg.chat_id);
        const privateGroupObj = isPrivateGroupMsg ? getPrivateGroupByTarget(newMsg.chat_id) : null;
        const canAccessPrivateGroup =
          isPrivateGroupMsg && privateGroupObj && isUserInPrivateGroup(privateGroupObj, currentUser.phone);

        if (isPrivateGroupMsg && !canAccessPrivateGroup) {
          return;
        }

        const isForMe =
          newMsg.sender_phone !== currentUser.phone &&
          (isPrivateGroupMsg
            ? canAccessPrivateGroup
            : !newMsg.receiver_phone || newMsg.receiver_phone === currentUser.phone);

        if (isForMe) {
          const msgChatTarget = isPrivateGroupMsg
            ? newMsg.chat_id
            : !newMsg.receiver_phone
              ? 'GROUP'
              : newMsg.sender_phone;
          const muted = isChatMuted(msgChatTarget);
          const isCurrentlyViewing =
            activeView === 'CHAT' &&
            (isPrivateGroupMsg
              ? activeTargetId === newMsg.chat_id
              : (activeTargetId === 'GROUP' && !newMsg.receiver_phone) ||
                (activeTargetId === newMsg.sender_phone && newMsg.receiver_phone === currentUser.phone));

          if (!muted) {
            if (!isCurrentlyViewing || document.hidden) {
              showIncomingToast(newMsg);
            } else {
              playNotificationChime();
            }
          }
          await markActiveChatMessagesRead();
        }
      } else if (payload.eventType === 'UPDATE') {
        const updated = payload.new;
        const idx = messages.findIndex(m => String(m.id) === String(updated.id));
        const prevReactions =
          idx !== -1 && messages[idx].reactions && typeof messages[idx].reactions === 'object' && !Array.isArray(messages[idx].reactions)
            ? messages[idx].reactions
            : payload.old && payload.old.reactions && typeof payload.old.reactions === 'object' && !Array.isArray(payload.old.reactions)
              ? payload.old.reactions
              : {};

        if (idx !== -1) {
          messages[idx] = updated;
        } else {
          messages.push(updated);
        }
        renderDirectory();
        scheduleRenderMessages();

        if (currentUser && updated.sender_phone === currentUser.phone) {
          const nextReactions =
            updated.reactions && typeof updated.reactions === 'object' && !Array.isArray(updated.reactions)
              ? updated.reactions
              : {};
          let reactorPhone = null;
          let reactorEmoji = null;
          for (const [phone, emoji] of Object.entries(nextReactions)) {
            if (emoji && prevReactions[phone] !== emoji) {
              reactorPhone = phone;
              reactorEmoji = emoji;
            }
          }
          if (reactorPhone && reactorPhone !== currentUser.phone) {
            showReactionToast(updated, reactorPhone, reactorEmoji);
          }
        }
      } else if (payload.eventType === 'DELETE') {
        const oldId = payload.old && payload.old.id;
        messages = messages.filter(m => String(m.id) !== String(oldId));
        renderDirectory();
        scheduleRenderMessages();
      }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, async () => {
      await syncConversationData();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stories' }, async payload => {
      if (payload.eventType === 'INSERT') {
        const s = payload.new;
        if (isStoryActive24h(s) && !stories.some(x => String(x.id) === String(s.id))) {
          stories.push(s);
        }
        renderStoriesBar();
      } else if (payload.eventType === 'UPDATE') {
        const s = payload.new;
        const idx = stories.findIndex(x => String(x.id) === String(s.id));
        if (idx !== -1) stories[idx] = s;
        else if (isStoryActive24h(s)) stories.push(s);
        renderStoriesBar();
      } else if (payload.eventType === 'DELETE') {
        const oldId = payload.old && payload.old.id;
        stories = stories.filter(x => String(x.id) !== String(oldId));
        renderStoriesBar();
      }
    })
    .subscribe();

  const channel = supabaseClient.channel('room:presence', {
    config: { presence: { key: currentUser.phone } }
  });
  presenceChannel = channel;

  channel
    .on('presence', { event: 'sync' }, () => {
      if (presenceChannel !== channel || !currentUser) return;
      const state = channel.presenceState();
      const nextOnline = new Set();
      const nextTyping = {};
      Object.keys(state).forEach(phoneKey => {
        nextOnline.add(phoneKey);
        const entries = state[phoneKey] || [];
        const latest = entries[entries.length - 1];
        if (latest && latest.typing_to) {
          nextTyping[phoneKey] = latest.typing_to;
        }
      });

      const onlineChanged =
        nextOnline.size !== onlinePhones.size ||
        Array.from(nextOnline).some(p => !onlinePhones.has(p));
      const prevTypingKeys = Object.keys(typingUsers);
      const nextTypingKeys = Object.keys(nextTyping);
      const typingChanged =
        prevTypingKeys.length !== nextTypingKeys.length ||
        nextTypingKeys.some(k => typingUsers[k] !== nextTyping[k]);

      if (!onlineChanged && !typingChanged) return;

      onlinePhones = nextOnline;
      typingUsers = nextTyping;
      if (onlineChanged || activeView === 'CHAT') {
        updateUserHeaderUI();
      }
      if (activeView === 'HOME') {
        renderDirectory();
      }
      if (activeView === 'CHAT') {
        renderMessages();
      }
    })
    .subscribe(async status => {
      if (status === 'SUBSCRIBED' && presenceChannel === channel && currentUser) {
        await channel.track({
          phone: currentUser.phone,
          name: currentUser.name,
          typing_to: null,
          online_at: new Date().toISOString()
        });
      }
    });

  if (typeof initCallSignaling === 'function') {
    await initCallSignaling();
  }
}

function handleTypingInput(el) {
  autoResizeTextarea(el);
  if (messageEdit || !presenceChannel || !currentUser) return;

  const hasText = el.value.trim().length > 0;
  presenceChannel
    .track({
      phone: currentUser.phone,
      name: currentUser.name,
      typing_to: hasText ? activeTargetId : null,
      online_at: new Date().toISOString()
    })
    .catch(() => {});

  clearTimeout(typingDebounceTimer);
  typingDebounceTimer = setTimeout(() => {
    if (presenceChannel && currentUser) {
      presenceChannel
        .track({
          phone: currentUser.phone,
          name: currentUser.name,
          typing_to: null,
          online_at: new Date().toISOString()
        })
        .catch(() => {});
    }
  }, 2200);
}


// ==========================================
// تحديث الواجهة والقوائم
// ==========================================
function updateUserHeaderUI() {
  const homeAvatar = document.getElementById('homeUserAvatar');
  const drawerAvatar = document.getElementById('drawerUserAvatar');
  const dropName = document.getElementById('dropdownUserName');
  const dropPhone = document.getElementById('dropdownUserPhone');
  const homeOnlineSummary = document.getElementById('homeOnlineSummary');

  if (currentUser) {
    const avatar = renderAvatarInnerHtml(currentUser, currentUser.name);
    if (homeAvatar) homeAvatar.innerHTML = avatar;
    if (drawerAvatar) drawerAvatar.innerHTML = avatar;
    if (dropName) dropName.textContent = currentUser.name;
    if (dropPhone) dropPhone.textContent = currentUser.phone;
  }

  if (homeOnlineSummary) {
    const otherOnlineCount = members.filter(member => onlinePhones.has(member.phone)).length;
    if (currentUser && !membersLoaded) {
      homeOnlineSummary.textContent = membersLoadFailed ? 'تعذر تحميل جهات الاتصال' : 'جاري تحميل جهات الاتصال…';
    } else {
      homeOnlineSummary.textContent = otherOnlineCount > 0 ? `${otherOnlineCount} متصل الآن` : 'اضغط على أي محادثة للبدء';
    }
  }
  document.getElementById('membersMenuBtn').hidden = !canManageMembers();

  const titleEl = document.getElementById('appHeaderTitle');
  const subEl = document.getElementById('currentUserSubtitle');
  const avatarTextEl = document.getElementById('chatAvatarText');
  const presenceDot = document.getElementById('headerPresenceDot');
  const headerMuteIcon = document.getElementById('chatHeaderMuteIcon');
  const voiceCallBtn = document.getElementById('startVoiceCallBtn');
  if (voiceCallBtn) {
    voiceCallBtn.style.display =
      activeTargetId !== 'GROUP' && !isPrivateGroupTarget(activeTargetId) ? 'flex' : 'none';
  }
  const manageGroupBtn = document.getElementById('managePrivateGroupMenuBtn');
  if (manageGroupBtn) {
    const pg = getPrivateGroupByTarget(activeTargetId);
    const canManage =
      pg &&
      currentUser &&
      (currentUser.role === 'admin' || normalizePhone(pg.created_by) === normalizePhone(currentUser.phone));
    manageGroupBtn.style.display = canManage ? 'flex' : 'none';
  }
  const pinMenuLabel = document.getElementById('toggleChatPinLabel');
  const pinMenuEmoji = document.getElementById('toggleChatPinEmoji');
  const muteMenuLabel = document.getElementById('toggleChatMuteLabel');
  const muteMenuEmoji = document.getElementById('toggleChatMuteEmoji');

  const activeChatPinned = isChatPinned(activeTargetId);
  if (pinMenuLabel) {
    pinMenuLabel.textContent = activeChatPinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة';
  }
  if (pinMenuEmoji) {
    pinMenuEmoji.textContent = '📌';
  }

  const activeChatMuted = isChatMuted(activeTargetId);
  if (headerMuteIcon) {
    headerMuteIcon.style.display = activeChatMuted ? 'inline-block' : 'none';
  }
  if (muteMenuLabel) {
    muteMenuLabel.textContent = activeChatMuted ? 'إلغاء كتم الإشعارات' : 'كتم الإشعارات';
  }
  if (muteMenuEmoji) {
    muteMenuEmoji.textContent = activeChatMuted ? '🔔' : '🔇';
  }

  if (activeTargetId === 'GROUP') {
    titleEl.textContent = 'المجموعة العامة';
    avatarTextEl.innerHTML = 'عام';
    avatarTextEl.style.display = 'contents';
    presenceDot.style.display = 'none';

    const typingMembers = Object.keys(typingUsers)
      .filter(p => p !== (currentUser && currentUser.phone) && typingUsers[p] === 'GROUP')
      .map(p => {
        const m = members.find(x => x.phone === p);
        return m ? m.name : p;
      });

    if (typingMembers.length > 0) {
      subEl.textContent = `${typingMembers.join('، ')} يكتب الآن...`;
      subEl.classList.add('typing-indicator-sub');
    } else {
      subEl.classList.remove('typing-indicator-sub');
      subEl.textContent = 'محادثة جماعية';
    }
  } else if (isPrivateGroupTarget(activeTargetId)) {
    const pg = getPrivateGroupByTarget(activeTargetId);
    const groupName = pg ? pg.name : 'مجموعة خاصة';
    titleEl.textContent = groupName;
    avatarTextEl.innerHTML = escapeHtml(groupName.trim().slice(0, 2) || 'مج');
    avatarTextEl.style.display = 'contents';
    presenceDot.style.display = 'none';

    const typingMembers = Object.keys(typingUsers)
      .filter(p => p !== (currentUser && currentUser.phone) && typingUsers[p] === activeTargetId)
      .map(p => {
        const m = members.find(x => x.phone === p);
        return m ? m.name : p;
      });

    if (typingMembers.length > 0) {
      subEl.textContent = `${typingMembers.join('، ')} يكتب الآن...`;
      subEl.classList.add('typing-indicator-sub');
    } else {
      subEl.classList.remove('typing-indicator-sub');
      const memberPhones = pg && Array.isArray(pg.members) ? pg.members : [];
      const memberNames = memberPhones.map(p => {
        if (currentUser && normalizePhone(p) === normalizePhone(currentUser.phone)) return 'أنت';
        const m = members.find(x => normalizePhone(x.phone) === normalizePhone(p));
        return m ? m.name : p;
      });
      subEl.textContent = memberNames.join('، ') || 'مجموعة خاصة';
    }
  } else {
    const targetMember = members.find(m => m.phone === activeTargetId);
    const targetName = targetMember ? targetMember.name : activeTargetId;
    titleEl.textContent = targetName;
    avatarTextEl.innerHTML = renderAvatarInnerHtml(targetMember, targetName);
    avatarTextEl.style.display = 'contents';

    presenceDot.style.display = 'block';
    if (onlinePhones.has(activeTargetId)) {
      presenceDot.classList.add('online');
    } else {
      presenceDot.classList.remove('online');
    }

    const isTypingToMe = currentUser && typingUsers[activeTargetId] === currentUser.phone;
    if (isTypingToMe) {
      subEl.textContent = 'يكتب الآن...';
      subEl.classList.add('typing-indicator-sub');
    } else {
      subEl.classList.remove('typing-indicator-sub');
      subEl.textContent =
        (targetMember && targetMember.status_text && targetMember.status_text.trim()) ||
        (onlinePhones.has(activeTargetId) ? 'متصل الآن' : 'غير متصل');
    }
  }
}


const messageDrafts = new Map();
let messageSession = 0;
let messageEdit = null;

function setActiveChatTarget(targetId) {
  if (targetId === activeTargetId) return;
  cancelMessageEdit(false);
  const input = document.getElementById('messageInput');
  messageDrafts.set(activeTargetId, input.value);
  activeTargetId = targetId;
  input.value = messageDrafts.get(targetId) || '';
  autoResizeTextarea(input);
}

function resetMessageDrafts() {
  messageSession += 1;
  cancelMessageEdit(false);
  messageDrafts.clear();
  activeTargetId = 'GROUP';
  const input = document.getElementById('messageInput');
  input.value = '';
  autoResizeTextarea(input);
}

function canEditMessage(msg) {
  return Boolean(currentUser && !currentUser.is_suspended && msg &&
    msg.sender_phone === currentUser.phone && !msg.is_deleted && !msg.media_url && !msg.media_type &&
    parseForwardedContent(msg.content).cleanContent.trim() && isMessageInActiveChat(msg));
}

function updateMessageComposerControls() {
  const isEditing = Boolean(messageEdit);
  const isSaving = Boolean(messageEdit?.saving);
  const input = document.getElementById('messageInput');
  const sendButton = document.getElementById('sendBtn');

  document.getElementById('chatComposerFooter').classList.toggle('is-editing', isEditing);
  document.getElementById('messageEditIndicator').hidden = !isEditing;
  document.getElementById('messageEditCancelBtn').disabled = isSaving;
  document.getElementById('attachMediaBtn').disabled = isUploadingMedia || isEditing;
  document.getElementById('voiceRecordBtn').disabled = isUploadingMedia || isEditing;
  input.readOnly = isSaving;
  if (isEditing) input.setAttribute('aria-describedby', 'messageEditLabel messageEditError');
  else input.removeAttribute('aria-describedby');
  sendButton.disabled = isUploadingMedia || isSaving;
  sendButton.setAttribute('aria-label', isEditing ? 'حفظ التعديل' : 'إرسال');
}

function startMessageEdit(messageId) {
  if (isUploadingMedia || isRecordingVoice || messageEdit?.saving || isLoggingOut) return;
  const msg = messages.find(item => String(item.id) === messageId);
  if (!canEditMessage(msg)) return;

  closeAllMessageDropdowns();
  const input = document.getElementById('messageInput');
  const { cleanContent } = parseForwardedContent(msg.content);
  messageEdit = {
    id: messageId,
    originalContent: msg.content,
    cleanContent,
    draft: messageEdit ? messageEdit.draft : input.value,
    saving: false
  };
  document.getElementById('messageEditError').textContent = '';
  input.value = cleanContent;
  updateMessageComposerControls();
  autoResizeTextarea(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function cancelMessageEdit(focus = true) {
  if (!messageEdit) return;
  const input = document.getElementById('messageInput');
  input.value = messageEdit.draft;
  messageEdit = null;
  document.getElementById('messageEditError').textContent = '';
  updateMessageComposerControls();
  autoResizeTextarea(input);
  if (focus) input.focus();
}

async function saveMessageEdit() {
  const edit = messageEdit;
  if (!edit || edit.saving || !currentUser || isLoggingOut) return false;
  const session = messageSession;
  const input = document.getElementById('messageInput');
  const errorEl = document.getElementById('messageEditError');
  const text = input.value.trim();
  if (!text) {
    errorEl.textContent = 'اكتب نص الرسالة قبل الحفظ';
    return false;
  }
  if (text === edit.cleanContent.trim()) {
    cancelMessageEdit();
    return true;
  }

  const prefix = edit.originalContent.slice(0, edit.originalContent.length - edit.cleanContent.length);
  errorEl.textContent = '';
  edit.saving = true;
  updateMessageComposerControls();
  try {
    const { data, error } = await supabaseClient.rpc('messenger_edit_message', {
      p_session: contactSessionToken,
      p_message_id: edit.id,
      p_expected_content: edit.originalContent,
      p_content: prefix + text
    });
    if (session !== messageSession) return false;
    if (error) throw error;

    const msg = messages.find(item => String(item.id) === edit.id);
    if (msg && (!msg.edited_at || Date.parse(msg.edited_at) <= Date.parse(data.edited_at))) {
      Object.assign(msg, { content: data.content, edited_at: data.edited_at });
    }
    if (messageEdit === edit) cancelMessageEdit();
    renderDirectory();
    scheduleRenderMessages();
    return true;
  } catch (error) {
    if (messageEdit === edit) {
      errorEl.textContent = error.code === 'PT409'
        ? 'تغيّرت الرسالة. أغلق التعديل وافتحه من جديد.'
        : 'تعذر حفظ التعديل. حاول مرة أخرى.';
    }
    if (session === messageSession && error.code === 'PT409') {
      syncConversationData().catch(console.warn);
    }
    return false;
  } finally {
    if (messageEdit === edit) {
      edit.saving = false;
      updateMessageComposerControls();
    }
  }
}

async function selectTarget(targetPhone) {
  exitSelectionMode();
  setActiveChatTarget(targetPhone);
  switchScreenView('CHAT');
  stopTitleFlash();
  updateUserHeaderUI();
  renderDirectory();
  renderMessages();
  await markActiveChatMessagesRead();
}

function getDirectoryMessageSummaries() {
  const summaries = new Map();
  if (!currentUser) return summaries;
  const phone = currentUser.phone;
  for (const message of messages) {
    if (Array.isArray(message.deleted_by) && message.deleted_by.includes(phone)) continue;
    const sentByMe = message.sender_phone === phone;
    let target;
    if (isPrivateGroupTarget(message.chat_id)) target = message.chat_id;
    else if (!message.receiver_phone) target = 'GROUP';
    else if (sentByMe) target = message.receiver_phone;
    else if (message.receiver_phone === phone) target = message.sender_phone;
    if (!target) continue;

    let summary = summaries.get(target);
    if (!summary) {
      summary = { unread: 0, lastMsg: null };
      summaries.set(target, summary);
    }
    summary.lastMsg = message;
    if (!sentByMe && !(Array.isArray(message.read_by) && message.read_by.includes(phone))) {
      summary.unread += 1;
    }
  }
  return summaries;
}

function formatLastMessageSnippet(msg) {
  if (!msg) return '';
  const parsed = parseForwardedContent(msg.content);
  if (parsed.cleanContent) return parsed.cleanContent;
  if (msg.media_type === 'image') return '📷 صورة';
  if (msg.media_type === 'video') return '🎬 فيديو';
  if (msg.media_type === 'audio') return '🎤 رسالة صوتية';
  return `📄 ${msg.media_name || 'مستند'}`;
}

function parseForwardedContent(rawContent) {
  let text = String(rawContent || '');
  let isForwardedFlag = false;
  if (text.startsWith(FORWARD_MARKER_PREFIX)) {
    isForwardedFlag = true;
    text = text.slice(FORWARD_MARKER_PREFIX.length);
  }

  let storyReplyMeta = null;
  if (typeof STORY_REPLY_MARKER_PREFIX !== 'undefined' && text.startsWith(STORY_REPLY_MARKER_PREFIX)) {
    const body = text.slice(STORY_REPLY_MARKER_PREFIX.length);
    const nlIdx = body.indexOf('\n');
    if (nlIdx !== -1) {
      const jsonPart = body.slice(0, nlIdx);
      const replyPart = body.slice(nlIdx + 1);
      try {
        storyReplyMeta = JSON.parse(jsonPart);
        text = replyPart;
      } catch (e) {}
    }
  }

  return {
    isForwardedFlag,
    storyReplyMeta,
    cleanContent: text
  };
}

function isMessageForwarded(msg) {
  if (!msg) return false;
  if (msg.is_forwarded === true) return true;
  return parseForwardedContent(msg.content).isForwardedFlag;
}


function renderDirectory() {
  const listEl = document.getElementById('homeChatList');
  if (!listEl) return;

  const entries = [];
  const summaries = getDirectoryMessageSummaries();
  const emptySummary = { unread: 0, lastMsg: null };
  const membersByPhone = new Map(members.map(member => [member.phone, member]));
  const typingByTarget = new Map();
  for (const [phone, target] of Object.entries(typingUsers)) {
    if (phone !== currentUser?.phone && !typingByTarget.has(target)) typingByTarget.set(target, phone);
  }

  // 1. إعداد بيانات بطاقة المجموعة العامة
  const { unread: groupUnread, lastMsg: lastGroupMsg } = summaries.get('GROUP') || emptySummary;
  const groupMuted = isChatMuted('GROUP');
  const groupPinned = isChatPinned('GROUP');
  const groupTypingPhone = typingByTarget.get('GROUP');

  let groupSubText = 'اضغط لفتح محادثة المجموعة العامة';
  let groupSubTyping = false;
  if (groupTypingPhone) {
    const typer = membersByPhone.get(groupTypingPhone);
    groupSubText = `${typer ? typer.name : groupTypingPhone} يكتب الآن...`;
    groupSubTyping = true;
  } else if (lastGroupMsg) {
    const senderM = membersByPhone.get(lastGroupMsg.sender_phone);
    const prefix =
      currentUser && lastGroupMsg.sender_phone === currentUser.phone
        ? 'أنت: '
        : `${(senderM && senderM.name) || lastGroupMsg.sender_name || ''}: `;
    groupSubText = prefix + formatLastMessageSnippet(lastGroupMsg);
  }

  entries.push({
    targetId: 'GROUP',
    isGroup: true,
    name: 'المجموعة العامة',
    member: null,
    isOnline: false,
    isPinned: groupPinned,
    isMuted: groupMuted,
    unread: groupUnread,
    lastMsg: lastGroupMsg,
    lastTs: lastGroupMsg && lastGroupMsg.created_at ? new Date(lastGroupMsg.created_at).getTime() : 0,
    subText: groupSubText,
    subTyping: groupSubTyping
  });

  // 1.5 إعداد بيانات المجموعات الخاصة التي ينتمي إليها المستخدم الحالي
  privateGroups
    .filter(pg => currentUser && isUserInPrivateGroup(pg, currentUser.phone))
    .forEach(pg => {
      const pgTargetId = `group_${pg.id}`;
      const { unread: pgUnread, lastMsg: lastPgMsg } = summaries.get(pgTargetId) || emptySummary;
      const pgMuted = isChatMuted(pgTargetId);
      const pgPinned = isChatPinned(pgTargetId);
      const pgTypingPhone = typingByTarget.get(pgTargetId);

      let pgSubText = 'مجموعة خاصة';
      let pgSubTyping = false;
      if (pgTypingPhone) {
        const typer = membersByPhone.get(pgTypingPhone);
        pgSubText = `${typer ? typer.name : pgTypingPhone} يكتب الآن...`;
        pgSubTyping = true;
      } else if (lastPgMsg) {
        const senderM = membersByPhone.get(lastPgMsg.sender_phone);
        const prefix =
          currentUser && lastPgMsg.sender_phone === currentUser.phone
            ? 'أنت: '
            : `${(senderM && senderM.name) || lastPgMsg.sender_name || ''}: `;
        pgSubText = prefix + formatLastMessageSnippet(lastPgMsg);
      }

      entries.push({
        targetId: pgTargetId,
        isGroup: true,
        isPrivateGroup: true,
        name: pg.name,
        member: null,
        isOnline: false,
        isPinned: pgPinned,
        isMuted: pgMuted,
        unread: pgUnread,
        lastMsg: lastPgMsg,
        lastTs: lastPgMsg && lastPgMsg.created_at ? new Date(lastPgMsg.created_at).getTime() : 0,
        subText: pgSubText,
        subTyping: pgSubTyping
      });
    });

  // 2. إعداد بيانات جميع الأعضاء المسجلين
  members
    .filter(m => !m.is_suspended && (!currentUser || m.phone !== currentUser.phone))
    .forEach(m => {
      const isOnline = onlinePhones.has(m.phone);
      const { unread, lastMsg } = summaries.get(m.phone) || emptySummary;
      const memberMuted = isChatMuted(m.phone);
      const memberPinned = isChatPinned(m.phone);
      const isTypingToMe = currentUser && typingUsers[m.phone] === currentUser.phone;

      let subText = (m.status_text && m.status_text.trim()) || (isOnline ? 'متصل الآن' : 'غير متصل');
      if (isTypingToMe) {
        subText = 'يكتب الآن...';
      } else if (lastMsg && unread > 0) {
        subText = formatLastMessageSnippet(lastMsg);
      }

      entries.push({
        targetId: m.phone,
        isGroup: false,
        name: m.name,
        member: m,
        isOnline,
        isPinned: memberPinned,
        isMuted: memberMuted,
        unread,
        lastMsg,
        lastTs: lastMsg && lastMsg.created_at ? new Date(lastMsg.created_at).getTime() : 0,
        subText,
        subTyping: isTypingToMe
      });
    });

  // 3. ترتيب القائمة: المثبتة أولاً (حسب أحدث رسالة ثم ترتيب التثبيت)، ثم غير المثبتة (حسب أحدث رسالة، مع بقاء المجموعة العامة في مقدمة غير المثبتة إذا لم تكن هناك رسائل أحدث)
  entries.sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    if (a.isPinned && b.isPinned) {
      if (b.lastTs !== a.lastTs) return b.lastTs - a.lastTs;
      return pinnedChatsList.indexOf(normalizeMuteStorageKey(a.targetId)) -
             pinnedChatsList.indexOf(normalizeMuteStorageKey(b.targetId));
    }
    if (b.lastTs !== a.lastTs) {
      return b.lastTs - a.lastTs;
    }
    if (a.isGroup !== b.isGroup) {
      return a.isGroup ? -1 : 1;
    }
    return 0;
  });

  // 4. رسم بطاقات المحادثات
  const fragment = document.createDocumentFragment();
  entries.forEach(entry => {
    const item = document.createElement('div');
    item.className = 'chat-list-item';

    const avatarHtml = entry.isPrivateGroup
      ? `<div class="chat-item-avatar private-group-avatar" title="مجموعة خاصة">${escapeHtml((entry.name || 'مج').trim().slice(0, 2))}</div>`
      : entry.isGroup
        ? `<div class="chat-item-avatar group-avatar">عام</div>`
        : `<div class="chat-item-avatar">
             ${renderAvatarInnerHtml(entry.member, entry.name, true)}
             <span class="chat-item-online-dot ${entry.isOnline ? 'online' : ''}"></span>
           </div>`;

    item.innerHTML = `
      ${avatarHtml}
      <div class="chat-item-body">
        <div class="chat-item-top">
          <div class="chat-item-name">${escapeHtml(entry.name)}</div>
          <div style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">
            <div class="chat-item-time">${entry.lastMsg ? formatTime(entry.lastMsg.created_at) : ''}</div>
            <button type="button" class="chat-row-pin-btn ${entry.isPinned ? 'pinned' : ''}" title="${entry.isPinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة'}">📌</button>
          </div>
        </div>
        <div class="chat-item-bottom">
          <div class="chat-item-subtitle ${entry.subTyping ? 'typing' : ''}">${escapeHtml(entry.subText)}</div>
          <div class="chat-item-badges">
            ${entry.isPinned ? '<span class="chat-pin-icon" title="محادثة مثبتة">📌</span>' : ''}
            ${entry.isMuted ? '<span class="chat-mute-icon" title="الإشعارات مكتومة">🔇</span>' : ''}
            ${entry.unread > 0 ? `<span class="unread-badge ${entry.isMuted ? 'muted' : ''}">${entry.unread}</span>` : ''}
          </div>
        </div>
      </div>
    `;

    const pinBtn = item.querySelector('.chat-row-pin-btn');
    if (pinBtn) {
      pinBtn.onclick = e => {
        e.stopPropagation();
        togglePinForChat(entry.targetId);
      };
    }

    item.onclick = () => selectTarget(entry.targetId);
    item.oncontextmenu = e => {
      e.preventDefault();
      togglePinForChat(entry.targetId);
    };
    fragment.appendChild(item);
  });
  listEl.replaceChildren(fragment);
}


// ==========================================
// الرسائل وحالات القراءة والحذف والوسائط
// ==========================================
function isMessageInActiveChat(msg) {
  if (!currentUser) return false;
  const deletedBy = Array.isArray(msg.deleted_by) ? msg.deleted_by : [];
  if (deletedBy.includes(currentUser.phone)) return false;

  if (activeTargetId === 'GROUP') {
    return !msg.receiver_phone && !isPrivateGroupTarget(msg.chat_id);
  }
  if (isPrivateGroupTarget(activeTargetId)) {
    return msg.chat_id === activeTargetId;
  }
  return (
    !isPrivateGroupTarget(msg.chat_id) &&
    ((msg.sender_phone === currentUser.phone && msg.receiver_phone === activeTargetId) ||
      (msg.sender_phone === activeTargetId && msg.receiver_phone === currentUser.phone))
  );
}

async function markActiveChatMessagesRead() {
  if (!currentUser || document.hidden || activeView !== 'CHAT') return;
  const unreadMsgs = messages.filter(m => {
    if (!isMessageInActiveChat(m)) return false;
    if (m.sender_phone === currentUser.phone) return false;
    const readBy = Array.isArray(m.read_by) ? m.read_by : [];
    return !readBy.includes(currentUser.phone);
  });

  if (!unreadMsgs.length) return;

  for (const m of unreadMsgs) {
    const nextReadBy = Array.from(new Set([...(Array.isArray(m.read_by) ? m.read_by : []), currentUser.phone]));
    m.read_by = nextReadBy;
    m.is_read = true;
    await supabaseClient
      .from('messages')
      .update({ read_by: nextReadBy, is_read: true })
      .eq('id', m.id);
  }

  renderDirectory();
  renderMessages();
}

function getSentMessageStatus(msg) {
  const readBy = Array.isArray(msg.read_by) ? msg.read_by : [];
  if (msg.receiver_phone) {
    if (msg.is_read || readBy.includes(msg.receiver_phone)) return 'read';
    if (onlinePhones.has(msg.receiver_phone)) return 'online';
    return 'offline';
  } else {
    const othersRead = readBy.some(p => p !== currentUser.phone);
    if (msg.is_read || othersRead) return 'read';
    const anyOtherOnline = Array.from(onlinePhones).some(p => p !== currentUser.phone);
    return anyOtherOnline ? 'online' : 'offline';
  }
}

function captureMessageDestination() {
  if (!currentUser || currentUser.is_suspended || isLoggingOut) return null;
  const targetId = activeTargetId;
  const senderPhone = currentUser.phone;
  const senderName = currentUser.name;
  const isPublicGroup = targetId === 'GROUP';
  const group = getPrivateGroupByTarget(targetId);
  if (isPrivateGroupTarget(targetId) && (!group || !isUserInPrivateGroup(group, senderPhone))) return null;

  const groupPhones = group?.members;
  return {
    session: messageSession,
    targetId,
    senderPhone,
    senderName,
    receiverPhone: group || isPublicGroup ? null : targetId,
    chatId: group ? targetId : null,
    recipientPhones: groupPhones
      ? groupPhones.filter(phone => normalizePhone(phone) !== normalizePhone(senderPhone))
      : isPublicGroup ? [] : [targetId],
    publicGroupSession: isPublicGroup ? contactSessionToken : undefined,
    pushTitle: group ? `${senderName} (${group.name || 'مجموعة خاصة'})`
      : isPublicGroup ? `${senderName} (المجموعة العامة)` : senderName,
    pushTarget: group || isPublicGroup ? targetId : senderPhone
  };
}

function isMessageSendSessionActive(destination) {
  return destination && destination.session === messageSession && !isLoggingOut &&
    currentUser?.phone === destination.senderPhone && !currentUser.is_suspended;
}

function takeMessageDraft(destination) {
  if (destination.targetId !== activeTargetId) return '';
  const input = document.getElementById('messageInput');
  const draft = input.value;
  input.value = '';
  autoResizeTextarea(input);
  return draft;
}

function restoreMessageDraft(destination, draft) {
  if (!draft || !isMessageSendSessionActive(destination)) return;
  const input = document.getElementById('messageInput');
  const isActiveChat = activeTargetId === destination.targetId;
  const newerDraft = isActiveChat ? (messageEdit ? messageEdit.draft : input.value) : messageDrafts.get(destination.targetId);
  const restored = newerDraft ? `${draft}\n${newerDraft}` : draft;
  if (isActiveChat) {
    if (messageEdit) {
      messageEdit.draft = restored;
      return;
    }
    input.value = restored;
    autoResizeTextarea(input);
  } else {
    messageDrafts.set(destination.targetId, restored);
  }
}

async function sendMessage(mediaPayload = null, destination = captureMessageDestination(), draft) {
  if (!mediaPayload && messageEdit) return saveMessageEdit();
  if (!isMessageSendSessionActive(destination)) return false;
  const input = document.getElementById('messageInput');
  if (!mediaPayload && !input.value.trim()) return false;
  draft ??= takeMessageDraft(destination);
  const content = draft.trim();

  if (presenceChannel && activeTargetId === destination.targetId) {
    presenceChannel
      .track({
        phone: destination.senderPhone,
        name: destination.senderName,
        typing_to: null,
        online_at: new Date().toISOString()
      })
      .catch(() => {});
  }

  const row = {
    sender_phone: destination.senderPhone,
    sender_name: destination.senderName,
    receiver_phone: destination.receiverPhone,
    content,
    is_read: false,
    read_by: [destination.senderPhone],
    deleted_by: []
  };
  if (destination.chatId) {
    row.chat_id = destination.chatId;
  }

  if (mediaPayload) {
    row.media_url = mediaPayload.media_url;
    row.media_type = mediaPayload.media_type;
    row.media_path = mediaPayload.media_path;
    row.media_name = mediaPayload.media_name || null;
  }

  let insertedMessage;
  try {
    const { data, error } = await supabaseClient.from('messages').insert([row]).select().single();
    if (error || !data) throw error || new Error('Missing inserted message');
    insertedMessage = data;
  } catch (error) {
    restoreMessageDraft(destination, draft);
    if (isMessageSendSessionActive(destination)) {
      showCopyToast('تعذر إرسال الرسالة. حاول مرة أخرى.');
    }
    return false;
  }

  if (isMessageSendSessionActive(destination) && !messages.some(m => String(m.id) === String(insertedMessage.id))) {
    messages.push(insertedMessage);
    scheduleRenderMessages();
  }

  const mediaLabels = { image: '📷 صورة', video: '🎬 فيديو', audio: '🎤 رسالة صوتية' };
  const pushBody = content
    ? (content.length > 120 ? `${content.slice(0, 120)}...` : content)
    : mediaLabels[mediaPayload?.media_type] || `📄 ${mediaPayload?.media_name || 'مرفق'}`;
  sendPushNotification({
    recipientPhones: destination.recipientPhones,
    publicGroupSession: destination.publicGroupSession,
    title: destination.pushTitle,
    body: pushBody,
    data: { type: 'message', target: destination.pushTarget }
  });
  return true;
}

let renderMessagesRafId = null;

function scheduleRenderMessages() {
  if (renderMessagesRafId !== null) return;
  renderMessagesRafId = requestAnimationFrame(() => {
    renderMessagesRafId = null;
    renderMessages();
  });
}

function updateRowReactionsUI(row, msg) {
  const reactionsMap =
    msg.reactions && typeof msg.reactions === 'object' && !Array.isArray(msg.reactions)
      ? msg.reactions
      : {};
  const reactionsSig = JSON.stringify(reactionsMap);
  if (row.dataset.reactionsSig === reactionsSig) return;
  row.dataset.reactionsSig = reactionsSig;

  const myReaction = currentUser ? reactionsMap[currentUser.phone] : null;
  row.querySelectorAll('.msg-reaction-emoji-btn').forEach(btn => {
    btn.classList.toggle('active', Boolean(myReaction && btn.textContent === myReaction));
  });

  const existingPill = row.querySelector(':scope > .msg-reactions-pill');
  const reactionEntries = Object.entries(reactionsMap).filter(([, em]) => Boolean(em));
  if (!reactionEntries.length) {
    if (existingPill) existingPill.remove();
    return;
  }

  const groupedCounts = {};
  reactionEntries.forEach(([, emoji]) => {
    groupedCounts[emoji] = (groupedCounts[emoji] || 0) + 1;
  });

  const pillBtn = existingPill || document.createElement('button');
  pillBtn.type = 'button';
  const iReacted = Boolean(currentUser && reactionsMap[currentUser.phone]);
  pillBtn.className = `msg-reactions-pill${iReacted ? ' mine' : ''}`;
  pillBtn.title = 'عرض التفاعلات';
  pillBtn.innerHTML = '';
  Object.entries(groupedCounts).forEach(([emoji, count]) => {
    const grp = document.createElement('span');
    grp.className = 'msg-reaction-group';
    grp.innerHTML = `<span>${escapeHtml(emoji)}</span><span class="msg-reaction-count">${count}</span>`;
    pillBtn.appendChild(grp);
  });
  pillBtn.onclick = e => {
    e.stopPropagation();
    openReactionsModal(msg);
  };

  if (!existingPill) {
    const receiptsEl = row.querySelector(':scope > .msg-read-receipts-row');
    if (receiptsEl) {
      row.insertBefore(pillBtn, receiptsEl);
    } else {
      row.appendChild(pillBtn);
    }
  }
}

function updateRowReadReceiptsUI(row, msgReaders, isPublicGroup) {
  const receiptsSig =
    msgReaders && msgReaders.length > 0
      ? `${isPublicGroup ? '1' : '0'}|${msgReaders.map(r => `${r.phone}:${r.avatar_url || ''}:${r.name || ''}`).join(',')}`
      : '';
  if (row.dataset.receiptsSig === receiptsSig) return;
  row.dataset.receiptsSig = receiptsSig;

  const existingReceipts = row.querySelector(':scope > .msg-read-receipts-row');
  if (!msgReaders || msgReaders.length === 0) {
    if (existingReceipts) existingReceipts.remove();
    return;
  }

  const receiptsBtn = existingReceipts || document.createElement('button');
  receiptsBtn.type = 'button';
  receiptsBtn.className = 'msg-read-receipts-row';
  receiptsBtn.title = 'تمت القراءة بواسطة';
  receiptsBtn.innerHTML = '';

  const showOverflow = isPublicGroup && msgReaders.length > 5;
  const visibleReaders = showOverflow ? msgReaders.slice(0, 4) : msgReaders;
  visibleReaders.forEach(reader => {
    const av = document.createElement('span');
    av.className = 'msg-read-avatar';
    av.title = reader.name || reader.phone;
    av.innerHTML = renderAvatarInnerHtml(reader, reader.name || reader.phone);
    receiptsBtn.appendChild(av);
  });

  if (showOverflow) {
    const moreBadge = document.createElement('span');
    moreBadge.className = 'msg-read-more-badge';
    moreBadge.textContent = `+${msgReaders.length - 4}`;
    receiptsBtn.appendChild(moreBadge);
  }

  receiptsBtn.onclick = e => {
    e.stopPropagation();
    openReadReceiptsModal(msgReaders);
  };

  if (!existingReceipts) {
    row.appendChild(receiptsBtn);
  }
}

function updateExistingRowDynamicState(row, msg, isMe, isSelected) {
  const msgIdStr = String(msg.id);
  const canSelect = canUserDeleteMessage(msg);
  row.classList.toggle('can-select', isSelectionMode && canSelect);
  row.classList.toggle('selected', isSelected && canSelect);

  if (isSelectionMode && canSelect) {
    row.onclick = e => {
      if (e.target.closest('button, a, video, audio')) return;
      toggleMessageSelection(msgIdStr);
    };
  } else {
    row.onclick = null;
  }

  const arrowBtn = row.querySelector(`#msgArrowBtn_${CSS.escape ? CSS.escape(msgIdStr) : msgIdStr}`);
  if (arrowBtn) {
    arrowBtn.style.display = isSelectionMode ? 'none' : '';
  }

  const prevSelected = row.dataset.selected === 'true';
  if (prevSelected !== isSelected) {
    row.dataset.selected = String(isSelected);
    const checkboxEl = row.querySelector('.msg-select-checkbox');
    if (checkboxEl) {
      checkboxEl.innerHTML = isSelected
        ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
        : '';
    }
  }

  const isMsgPinned = msg.is_pinned === true;
  if (row.dataset.pinned !== String(isMsgPinned)) {
    row.dataset.pinned = String(isMsgPinned);
    const pinOpt = row.querySelector('.msg-dropdown-option[data-role="pin"]');
    if (pinOpt) {
      pinOpt.className = `msg-dropdown-option accent${isMsgPinned ? ' is-pinned' : ''}`;
      const labelSpan = pinOpt.querySelector('span');
      if (labelSpan) labelSpan.textContent = isMsgPinned ? 'إلغاء التثبيت' : 'تثبيت';
    }
  }

  if (isMe) {
    const status = getSentMessageStatus(msg);
    const corner = row.querySelector('.msg-status-corner');
    if (corner && corner.dataset.status !== status) {
      corner.dataset.status = status;
      corner.className = `msg-status-corner ${status}`;
    }
  }
}

const documentBadges = {
  word: {
    label: 'W',
    width: 16,
    detail: '<path d="M11 10h7m-7 3.5h13"/>'
  },
  text: {
    label: 'TXT',
    width: 21,
    detail: '<path d="M11 9.5h6m-6 3h13m-13 3h13"/>'
  },
  pdf: {
    label: 'PDF',
    width: 21,
    detail: '<path d="M12 15c3-1 5-4 5-6 0-1.5-2-1.5-2-.1 0 3 3.5 5.8 7 5.8"/>'
  },
  excel: {
    label: 'X',
    width: 15,
    detail: '<path d="M11 10h13v13H11zm0 4.3h13m-13 4.4h13m-8.7-8.7v13m4.4-13v13"/>'
  },
  fallback: {
    label: '',
    detail: '<path d="M11 13h13m-13 4h13m-13 4h9"/>'
  }
};

const documentBadgeTypes = new Map([
  ['doc', 'word'],
  ['docx', 'word'],
  ['txt', 'text'],
  ['pdf', 'pdf'],
  ['xls', 'excel'],
  ['xlsx', 'excel']
]);

function renderDocumentBadge(ext) {
  const type = documentBadgeTypes.get(ext.toLowerCase()) || 'fallback';
  const { label, width, detail } = documentBadges[type];
  return `
    <div class="msg-doc-icon msg-doc-icon--${type}">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <path d="M9 2h11l7 7v19H9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
              fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>
        <path d="M20 2v7h7" fill="currentColor" fill-opacity=".23" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>
        <g fill="none" stroke="currentColor" stroke-width="1.05" stroke-linecap="round" stroke-linejoin="round">${detail}</g>
        ${label ? `<rect x="2" y="17" width="${width}" height="11" rx="2.5" fill="currentColor"/>
        <text class="msg-doc-badge-letter" x="${2 + width / 2}" y="24.9" text-anchor="middle">${label}</text>` : ''}
      </svg>
    </div>
  `;
}

function createMessageRowElement(msg, isAdmin, isPublicGroup) {
  const msgIdStr = String(msg.id);
  const isMe = currentUser && msg.sender_phone === currentUser.phone;
  const canSelect = canUserDeleteMessage(msg);
  const isSelected = isSelectionMode && canSelect && selectedMessageIds.has(msgIdStr);
  const row = document.createElement('div');
  row.className = `msg-row msg-enter ${isMe ? 'me' : 'other'}${isSelectionMode && canSelect ? ' can-select' : ''}${isSelected ? ' selected' : ''}`;
  row.dataset.msgId = msgIdStr;
  row.dataset.selected = String(isSelected);
  row.dataset.pinned = String(msg.is_pinned === true);
  row.dataset.editedAt = msg.edited_at || '';

  if (isSelectionMode && canSelect) {
    row.onclick = e => {
      if (e.target.closest('button, a, video, audio')) return;
      toggleMessageSelection(msgIdStr);
    };
  }

  const selectableWrap = document.createElement('div');
  selectableWrap.className = 'msg-row-selectable-wrap';

  const checkboxEl = document.createElement('div');
  checkboxEl.className = 'msg-select-checkbox';
  checkboxEl.innerHTML = isSelected
    ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
    : '';

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';

  if (isMessageForwarded(msg)) {
    const fwdBadge = document.createElement('div');
    fwdBadge.className = 'msg-forwarded-badge';
    fwdBadge.textContent = 'مُعاد توجيهها ↪';
    bubble.appendChild(fwdBadge);
  }

  if (!isMe) {
    const senderMember = members.find(m => m.phone === msg.sender_phone);
    const senderDiv = document.createElement('div');
    senderDiv.className = 'msg-sender';
    senderDiv.textContent = (senderMember && senderMember.name) || msg.sender_name || msg.sender_phone || '';
    bubble.appendChild(senderDiv);
  }

  if (msg.media_url) {
    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'msg-media';
    if (msg.media_type === 'image') {
      const img = document.createElement('img');
      img.src = msg.media_url;
      img.alt = msg.media_name || 'صورة';
      img.onclick = () => {
        if (!isSelectionMode) openImagePreviewModal(msg.media_url);
      };
      mediaWrap.appendChild(img);
    } else if (msg.media_type === 'video') {
      const vid = document.createElement('video');
      vid.src = msg.media_url;
      vid.controls = true;
      vid.playsInline = true;
      mediaWrap.appendChild(vid);
    } else if (msg.media_type === 'audio') {
      const aud = document.createElement('audio');
      aud.src = msg.media_url;
      aud.controls = true;
      mediaWrap.appendChild(aud);
    } else {
      const fileName = msg.media_name || 'مستند مرفق';
      const dot = fileName.lastIndexOf('.');
      const ext = dot > 0 ? fileName.slice(dot + 1) : '';
      bubble.classList.add('msg-bubble--document');
      mediaWrap.innerHTML = `
        <div class="msg-doc-card">
          ${renderDocumentBadge(ext)}
          <div class="msg-doc-info">
            <div class="msg-doc-name" dir="auto" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
            <div class="msg-doc-ext">${escapeHtml(ext || 'FILE')}</div>
          </div>
          <a class="msg-doc-action" href="${escapeHtml(msg.media_url)}" target="_blank" rel="noopener noreferrer" download="${escapeHtml(fileName)}">فتح</a>
        </div>
      `.trim();
    }
    bubble.appendChild(mediaWrap);
  }

  const { cleanContent, storyReplyMeta } = parseForwardedContent(msg.content);
  if (storyReplyMeta) {
    const quoteBox = document.createElement('div');
    quoteBox.className = 'msg-story-reply-quote';

    const quoteTextCol = document.createElement('div');
    quoteTextCol.className = 'msg-story-reply-text-col';

    const quoteLabel = document.createElement('div');
    quoteLabel.className = 'msg-story-reply-label';
    quoteLabel.textContent = 'رد على الحالة';
    quoteTextCol.appendChild(quoteLabel);

    const quoteSnippet = document.createElement('div');
    quoteSnippet.className = 'msg-story-reply-snippet';
    quoteSnippet.textContent =
      storyReplyMeta.content ||
      (storyReplyMeta.media_type === 'image'
        ? '📷 صورة'
        : storyReplyMeta.media_type === 'video'
          ? '🎬 فيديو'
          : 'حالة نصية');
    quoteTextCol.appendChild(quoteSnippet);
    quoteBox.appendChild(quoteTextCol);

    if (storyReplyMeta.media_type === 'image' && storyReplyMeta.media_url) {
      const thumb = document.createElement('img');
      thumb.className = 'msg-story-reply-thumb';
      thumb.src = storyReplyMeta.media_url;
      thumb.alt = 'صورة الحالة';
      quoteBox.appendChild(thumb);
    } else if (storyReplyMeta.media_type === 'video') {
      const vidThumb = document.createElement('div');
      vidThumb.className = 'msg-story-reply-swatch';
      vidThumb.textContent = '🎬';
      quoteBox.appendChild(vidThumb);
    } else {
      const swatch = document.createElement('div');
      swatch.className = 'msg-story-reply-swatch';
      swatch.style.backgroundColor = storyReplyMeta.bg_color || '#0d9488';
      quoteBox.appendChild(swatch);
    }

    bubble.appendChild(quoteBox);
  }

  if (cleanContent) {
    const textDiv = document.createElement('div');
    textDiv.textContent = cleanContent;
    bubble.appendChild(textDiv);
  }

  const arrowBtn = document.createElement('button');
  arrowBtn.type = 'button';
  arrowBtn.className = 'msg-corner-arrow-btn';
  arrowBtn.id = `msgArrowBtn_${msgIdStr}`;
  arrowBtn.setAttribute('aria-label', 'خيارات الرسالة');
  arrowBtn.title = 'خيارات الرسالة';
  arrowBtn.style.display = isSelectionMode ? 'none' : '';
  arrowBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  arrowBtn.onclick = e => toggleMessageDropdown(e, msgIdStr);
  bubble.appendChild(arrowBtn);

  const dropdownMenu = document.createElement('div');
  dropdownMenu.className = 'msg-bubble-dropdown';
  dropdownMenu.id = `msgDropdown_${msgIdStr}`;
  dropdownMenu.onclick = e => e.stopPropagation();

  const reactionBar = document.createElement('div');
  reactionBar.className = 'msg-reaction-bar';
  const currentReactions =
    msg.reactions && typeof msg.reactions === 'object' && !Array.isArray(msg.reactions)
      ? msg.reactions
      : {};
  const myReaction = currentUser ? currentReactions[currentUser.phone] : null;
  ['👍', '❤️', '😂', '😮', '😢', '🙏'].forEach(emoji => {
    const emojiBtn = document.createElement('button');
    emojiBtn.type = 'button';
    emojiBtn.className = `msg-reaction-emoji-btn${myReaction === emoji ? ' active' : ''}`;
    emojiBtn.textContent = emoji;
    emojiBtn.title = emoji;
    emojiBtn.onclick = e => {
      e.stopPropagation();
      closeAllMessageDropdowns();
      toggleMessageReaction(msg, emoji);
    };
    reactionBar.appendChild(emojiBtn);
  });
  dropdownMenu.appendChild(reactionBar);

  if (cleanContent && cleanContent.trim().length > 0) {
    const copyOpt = document.createElement('button');
    copyOpt.type = 'button';
    copyOpt.className = 'msg-dropdown-option';
    copyOpt.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg><span>نسخ</span>';
    copyOpt.onclick = () => {
      closeAllMessageDropdowns();
      copySingleMessageText(msg);
    };
    dropdownMenu.appendChild(copyOpt);
  }

  if (canEditMessage(msg)) {
    const editOpt = document.createElement('button');
    editOpt.type = 'button';
    editOpt.className = 'msg-dropdown-option';
    editOpt.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m16 4 4 4M4 20l4-1 12-12a2.8 2.8 0 0 0-4-4L4 15l-1 5z"/></svg><span>تعديل</span>';
    editOpt.onclick = () => startMessageEdit(msgIdStr);
    dropdownMenu.appendChild(editOpt);
  }

  const isMsgPinned = msg.is_pinned === true;
  const pinOpt = document.createElement('button');
  pinOpt.type = 'button';
  pinOpt.dataset.role = 'pin';
  pinOpt.className = `msg-dropdown-option accent${isMsgPinned ? ' is-pinned' : ''}`;
  pinOpt.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="17" x2="12" y2="22"></line><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path></svg><span>${isMsgPinned ? 'إلغاء التثبيت' : 'تثبيت'}</span>`;
  pinOpt.onclick = () => {
    closeAllMessageDropdowns();
    togglePinMessageInChat(msg);
  };
  dropdownMenu.appendChild(pinOpt);

  const fwdOpt = document.createElement('button');
  fwdOpt.type = 'button';
  fwdOpt.className = 'msg-dropdown-option accent';
  fwdOpt.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg><span>إعادة توجيه</span>';
  fwdOpt.onclick = () => {
    closeAllMessageDropdowns();
    openForwardModal(msg);
  };
  dropdownMenu.appendChild(fwdOpt);

  if (canSelect) {
    const selectOpt = document.createElement('button');
    selectOpt.type = 'button';
    selectOpt.className = 'msg-dropdown-option';
    selectOpt.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg><span>تحديد</span>';
    selectOpt.onclick = () => {
      closeAllMessageDropdowns();
      enterSelectionModeWithMessage(msgIdStr);
    };
    dropdownMenu.appendChild(selectOpt);
  }

  const delOpt = document.createElement('button');
  delOpt.type = 'button';
  delOpt.className = 'msg-dropdown-option danger';
  delOpt.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg><span>حذف</span>';
  delOpt.onclick = () => {
    closeAllMessageDropdowns();
    openDeleteMenu(msg, isMe, isAdmin && isPublicGroup);
  };
  dropdownMenu.appendChild(delOpt);

  bubble.appendChild(dropdownMenu);

  const metaDiv = document.createElement('div');
  metaDiv.className = 'msg-meta';

  if (msg.edited_at) {
    const editedLabel = document.createElement('span');
    editedLabel.className = 'msg-edited-label';
    editedLabel.textContent = '(معدلة)';
    metaDiv.appendChild(editedLabel);
  }

  const timeSpan = document.createElement('span');
  timeSpan.textContent = formatTime(msg.created_at);
  timeSpan.title = formatFullDateTime(msg.created_at);
  metaDiv.appendChild(timeSpan);

  bubble.appendChild(metaDiv);

  if (isMe) {
    const status = getSentMessageStatus(msg);
    const corner = document.createElement('div');
    corner.dataset.status = status;
    corner.className = `msg-status-corner ${status}`;
    corner.innerHTML = `
      <div class="triangle-bg"></div>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;
    bubble.appendChild(corner);
  }

  selectableWrap.appendChild(checkboxEl);
  selectableWrap.appendChild(bubble);
  row.appendChild(selectableWrap);

  return row;
}

function renderMessages() {
  const container = document.getElementById('chatContainer');
  if (!container) return;
  const isAdmin = currentUser && currentUser.role === 'admin';
  const isPublicGroup = activeTargetId === 'GROUP';

  const isChatSwitch = container.dataset.renderedTarget !== String(activeTargetId);
  if (isChatSwitch) {
    container.innerHTML = '';
    container.dataset.renderedTarget = String(activeTargetId);
  }

  const visibleMessages = currentUser ? messages.filter(isMessageInActiveChat) : [];

  // تنظيف أي رسائل لم تعد مرئية أو مسموحاً بحذفها من قائمة التحديد
  const visibleIdSet = new Set(visibleMessages.filter(canUserDeleteMessage).map(m => String(m.id)));
  if (isSelectionMode) {
    selectedMessageIds.forEach(id => {
      if (!visibleIdSet.has(id)) selectedMessageIds.delete(id);
    });
  }
  updateSelectionToolbarUI();

  if (!visibleMessages.length) {
    if (!container.querySelector('.empty-chat') || container.children.length > 1) {
      container.innerHTML = '';
      const empty = document.createElement('div');
      empty.className = 'empty-chat';
      empty.textContent = 'لا توجد رسائل بعد';
      container.appendChild(empty);
    }
    renderPinnedMessageBanner();
    return;
  }

  const emptyEl = container.querySelector('.empty-chat');
  if (emptyEl) emptyEl.remove();

  const readersByMsgId = {};
  const isPrivateGroup = isPrivateGroupTarget(activeTargetId);
  const currentPrivateGroup = isPrivateGroup ? getPrivateGroupByTarget(activeTargetId) : null;
  const activePeers = members.filter(m => {
    if (m.is_suspended) return false;
    if (currentUser && m.phone === currentUser.phone) return false;
    if (isPrivateGroup && currentPrivateGroup) {
      return isUserInPrivateGroup(currentPrivateGroup, m.phone);
    }
    return true;
  });
  activePeers.forEach(peer => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      const m = visibleMessages[i];
      if (Array.isArray(m.read_by) && m.read_by.includes(peer.phone)) {
        const key = String(m.id);
        if (!readersByMsgId[key]) readersByMsgId[key] = [];
        readersByMsgId[key].push(peer);
        break;
      }
    }
  });

  const neededDateKeys = new Set();
  visibleMessages.forEach(m => {
    const dk = getMessageDateKey(m.created_at);
    if (dk) neededDateKeys.add(dk);
  });

  const existingDatePills = new Map();
  container.querySelectorAll(':scope > .date-separator-pill[data-date-key]').forEach(el => {
    const dk = el.dataset.dateKey;
    if (!neededDateKeys.has(dk)) {
      el.remove();
    } else {
      existingDatePills.set(dk, el);
    }
  });

  const existingRows = new Map();
  container.querySelectorAll(':scope > .msg-row[data-msg-id]').forEach(el => {
    const id = el.dataset.msgId;
    if (!visibleIdSet.has(id)) {
      el.remove();
    } else {
      existingRows.set(id, el);
    }
  });

  let hasNewAppended = false;
  let prevDateKey = null;
  let domIndex = 0;

  visibleMessages.forEach(msg => {
    const dateKey = getMessageDateKey(msg.created_at);
    if (dateKey && dateKey !== prevDateKey) {
      prevDateKey = dateKey;
      let pill = existingDatePills.get(dateKey);
      const label = formatDateSeparatorLabel(dateKey);
      if (!pill) {
        pill = document.createElement('div');
        pill.className = 'date-separator-pill';
        pill.dataset.dateKey = dateKey;
        pill.textContent = label;
        existingDatePills.set(dateKey, pill);
      } else if (pill.textContent !== label) {
        pill.textContent = label;
      }
      if (container.children[domIndex] !== pill) {
        container.insertBefore(pill, container.children[domIndex] || null);
      }
      domIndex += 1;
    }

    const msgIdStr = String(msg.id);
    const isMe = currentUser && msg.sender_phone === currentUser.phone;
    const isSelected = isSelectionMode && selectedMessageIds.has(msgIdStr);
    let row = existingRows.get(msgIdStr);

    if (row && row.dataset.editedAt !== (msg.edited_at || '')) {
      const editedRow = createMessageRowElement(msg, isAdmin, isPublicGroup);
      row.replaceWith(editedRow);
      row = editedRow;
    }

    if (!row) {
      row = createMessageRowElement(msg, isAdmin, isPublicGroup);
      hasNewAppended = true;
      container.insertBefore(row, container.children[domIndex] || null);
    } else {
      updateExistingRowDynamicState(row, msg, isMe, isSelected);
      if (container.children[domIndex] !== row) {
        container.insertBefore(row, container.children[domIndex] || null);
      }
    }

    updateRowReactionsUI(row, msg);
    updateRowReadReceiptsUI(row, readersByMsgId[msgIdStr] || null, isPublicGroup || isPrivateGroup);
    domIndex += 1;
  });

  renderPinnedMessageBanner();

  if (!isSelectionMode && (isChatSwitch || hasNewAppended)) {
    container.scrollTop = container.scrollHeight;
  }
}

async function toggleMessageReaction(targetMsg, emoji) {
  if (!currentUser || !targetMsg || !emoji) return;
  const current =
    targetMsg.reactions && typeof targetMsg.reactions === 'object' && !Array.isArray(targetMsg.reactions)
      ? { ...targetMsg.reactions }
      : {};

  if (current[currentUser.phone] === emoji) {
    delete current[currentUser.phone];
  } else {
    current[currentUser.phone] = emoji;
  }

  targetMsg.reactions = current;
  renderMessages();

  await supabaseClient
    .from('messages')
    .update({ reactions: current })
    .eq('id', targetMsg.id);
}

function openReactionsModal(targetMsg) {
  const modal = document.getElementById('reactionsModal');
  const list = document.getElementById('reactionsList');
  if (!modal || !list || !targetMsg) return;

  const reactionsMap =
    targetMsg.reactions && typeof targetMsg.reactions === 'object' && !Array.isArray(targetMsg.reactions)
      ? targetMsg.reactions
      : {};
  const entries = Object.entries(reactionsMap).filter(([, em]) => Boolean(em));

  list.innerHTML = '';
  entries.forEach(([phone, emoji]) => {
    const member = members.find(m => m.phone === phone);
    const displayName =
      currentUser && phone === currentUser.phone
        ? 'أنت'
        : member
          ? member.name
          : phone;

    const item = document.createElement('div');
    item.className = 'reaction-user-row';
    item.innerHTML = `
      <div class="reaction-user-info">
        <div class="reaction-user-avatar">${renderAvatarInnerHtml(member, displayName)}</div>
        <span class="reaction-user-name">${escapeHtml(displayName)}</span>
      </div>
      <span class="reaction-user-emoji">${escapeHtml(emoji)}</span>
    `;
    list.appendChild(item);
  });

  modal.style.display = 'flex';
}

function closeReactionsModal() {
  const modal = document.getElementById('reactionsModal');
  if (modal) modal.style.display = 'none';
}

function openReadReceiptsModal(readersList) {
  const modal = document.getElementById('readReceiptsModal');
  const list = document.getElementById('readReceiptsList');
  if (!modal || !list || !Array.isArray(readersList)) return;

  list.innerHTML = '';
  readersList.forEach(reader => {
    const displayName = reader.name || reader.phone;
    const item = document.createElement('div');
    item.className = 'reaction-user-row';
    item.innerHTML = `
      <div class="reaction-user-info">
        <div class="reaction-user-avatar">${renderAvatarInnerHtml(reader, displayName)}</div>
        <span class="reaction-user-name">${escapeHtml(displayName)}</span>
      </div>
    `;
    list.appendChild(item);
  });

  modal.style.display = 'flex';
}

function closeReadReceiptsModal() {
  const modal = document.getElementById('readReceiptsModal');
  if (modal) modal.style.display = 'none';
}

window.toggleMessageReaction = toggleMessageReaction;
window.openReactionsModal = openReactionsModal;
window.closeReactionsModal = closeReactionsModal;
window.openReadReceiptsModal = openReadReceiptsModal;
window.closeReadReceiptsModal = closeReadReceiptsModal;

let isHistoryGuardInitialized = false;
let isLeavingThroughHistory = false;

function getAndroidApp() {
  const capacitor = window.Capacitor;
  return capacitor?.getPlatform?.() === 'android' ? capacitor.Plugins?.App : null;
}

function initAppHistoryGuard() {
  if (isHistoryGuardInitialized) return;
  isHistoryGuardInitialized = true;
  if (history.state?.tawasolBack !== 'active') {
    // The base entry catches browser Back without adding an entry for every chat or modal.
    const canReturnFromApp = history.state?.canReturnFromApp ?? history.length > 1;
    history.replaceState({ tawasolBack: 'base', canReturnFromApp }, '');
    history.pushState({ tawasolBack: 'active', canReturnFromApp }, '');
  }

  const App = getAndroidApp();
  if (App?.addListener) {
    App.addListener('backButton', handleAppBack).catch(error => {
      console.warn('[Navigation] Could not register Android Back:', error);
    });
  }
}

function closeTopMostOverlayOrModal() {
  if (document.getElementById('appExitDialog').open) {
    closeAppExitDialog();
    return true;
  }
  if (document.getElementById('adminPanelModal').open) {
    backMembersModal();
    return true;
  }
  if (document.getElementById('addContactDialog').open) {
    closeAddContactDialog();
    return true;
  }
  if (document.getElementById('topDropdownMenu').open) {
    closeTopDropdown();
    return true;
  }

  const modalCloseHandlers = [
    ['incomingCallModal', rejectIncomingCall],
    ['storyViewersDrawer', toggleStoryViewersDrawer],
    ['storyViewerOverlay', closeStoryViewer],
    ['activeCallOverlay', minimizeActiveCall],
    ['confirmModal', closeConfirmModal],
    ['imagePreviewModal', closeImagePreviewModal],
    ['reactionsModal', closeReactionsModal],
    ['readReceiptsModal', closeReadReceiptsModal],
    ['iosInstallModal', closeIosInstallModal],
    ['privateGroupModal', closePrivateGroupModal],
    ['deleteMenuModal', closeDeleteMenuModal],
    ['forwardModal', closeForwardModal],
    ['storyCreatorModal', closeStoryCreatorModal],
    ['profileModal', closeProfileModal],
    ['logoutConfirmModal', closeLogoutConfirmModal],
    ['chatDropdownMenu', closeChatDropdown]
  ];

  for (const [id, closeFn] of modalCloseHandlers) {
    const el = document.getElementById(id);
    if (el && getComputedStyle(el).display !== 'none') {
      closeFn();
      return true;
    }
  }

  if (document.querySelector('.msg-bubble-dropdown.open')) {
    closeAllMessageDropdowns();
    return true;
  }

  if (isSelectionMode) {
    exitSelectionMode();
    return true;
  }

  return false;
}

function handleAppBack() {
  if (closeTopMostOverlayOrModal()) return;
  if (messageEdit) {
    if (!messageEdit.saving) cancelMessageEdit(false);
    return;
  }
  if (currentUser && activeView === 'CHAT') {
    goBackToChatList();
    return;
  }
  document.getElementById('appExitError').hidden = true;
  document.getElementById('appExitDialog').showModal();
}

function closeAppExitDialog() {
  if (!document.getElementById('appExitConfirmBtn').disabled) {
    document.getElementById('appExitDialog').close();
  }
}

async function confirmAppExit() {
  const dialog = document.getElementById('appExitDialog');
  const button = document.getElementById('appExitConfirmBtn');
  if (!dialog.open || button.disabled) return;

  const App = getAndroidApp();
  if (App?.exitApp) {
    const errorText = document.getElementById('appExitError');
    errorText.hidden = true;
    button.disabled = true;
    try {
      await App.exitApp();
      dialog.close();
    } catch (error) {
      console.warn('[Navigation] Could not exit Android app:', error);
      errorText.textContent = 'تعذر الخروج من التطبيق. حاول مرة أخرى.';
      errorText.hidden = false;
    } finally {
      button.disabled = false;
    }
    return;
  }

  dialog.close();
  if (history.state?.canReturnFromApp) {
    isLeavingThroughHistory = true;
    history.go(-2);
  } else {
    window.location.replace('about:blank');
  }
}

window.addEventListener('popstate', event => {
  if (isLeavingThroughHistory || event.state?.tawasolBack !== 'base') return;
  history.pushState({ ...event.state, tawasolBack: 'active' }, '');
  handleAppBack();
});

window.addEventListener('pageshow', () => {
  if (!isLeavingThroughHistory) return;
  isLeavingThroughHistory = false;
  if (history.state?.tawasolBack === 'base') {
    history.pushState({ ...history.state, tawasolBack: 'active' }, '');
  }
});

window.addEventListener('online', async () => {
  if (!currentUser || isLoggingOut) return;
  const session = messageSession;
  try {
    await initializeSupabaseClient();
    if (session !== messageSession || !currentUser || isLoggingOut) return;
    await Promise.allSettled([startRealtimeAndPresence(), syncAll()]);
  } catch (error) {
    console.warn('[Supabase] Could not reconnect:', error.message);
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncMembers();
});

setInterval(() => {
  if (!document.hidden && navigator.onLine) syncMembers();
}, 60000);

window.initAppHistoryGuard = initAppHistoryGuard;

function renderPrivateGroupChecklist(selectedPhonesSet) {
  const listEl = document.getElementById('privateGroupMembersChecklist');
  if (!listEl) return;
  listEl.innerHTML = '';

  const eligible = members.filter(
    m => !m.is_suspended && (!currentUser || normalizePhone(m.phone) !== normalizePhone(currentUser.phone))
  );
  const known = new Set(eligible.map(member => normalizePhone(member.phone)));
  for (const phone of selectedPhonesSet) {
    if (phone !== normalizePhone(currentUser?.phone) && !known.has(phone)) eligible.push({ phone, name: phone });
  }

  if (!eligible.length) {
    listEl.innerHTML =
      '<div style="font-size:13px;color:var(--text-muted);text-align:center;padding:10px 0;">لا يوجد أعضاء متاحون</div>';
    return;
  }

  eligible.forEach(m => {
    const normPhone = normalizePhone(m.phone);
    const label = document.createElement('label');
    label.className = 'group-member-check-row';
    label.innerHTML = `
      <div class="group-member-check-info">
        <div class="reaction-user-avatar">${renderAvatarInnerHtml(m, m.name)}</div>
        <span class="reaction-user-name">${escapeHtml(m.name)}</span>
      </div>
      <input type="checkbox" value="${escapeHtml(normPhone)}" ${selectedPhonesSet.has(normPhone) ? 'checked' : ''}>
    `;
    listEl.appendChild(label);
  });
}

function openPrivateGroupModal() {
  if (!currentUser) return;
  editingPrivateGroupId = null;
  document.getElementById('privateGroupModalTitle').textContent = 'إنشاء مجموعة خاصة';
  document.getElementById('privateGroupNameInput').value = '';
  document.getElementById('privateGroupError').textContent = '';
  document.getElementById('savePrivateGroupBtn').textContent = 'إنشاء';
  document.getElementById('deletePrivateGroupBtn').style.display = 'none';
  renderPrivateGroupChecklist(new Set());
  document.getElementById('privateGroupModal').style.display = 'flex';
}

function openManagePrivateGroupModal() {
  const pg = getPrivateGroupByTarget(activeTargetId);
  if (!pg || !currentUser) return;
  editingPrivateGroupId = pg.id;
  document.getElementById('privateGroupModalTitle').textContent = 'إدارة المجموعة الخاصة';
  document.getElementById('privateGroupNameInput').value = pg.name || '';
  document.getElementById('privateGroupError').textContent = '';
  document.getElementById('savePrivateGroupBtn').textContent = 'حفظ التعديلات';
  document.getElementById('deletePrivateGroupBtn').style.display = 'inline-block';
  const selectedSet = new Set((Array.isArray(pg.members) ? pg.members : []).map(normalizePhone));
  renderPrivateGroupChecklist(selectedSet);
  document.getElementById('privateGroupModal').style.display = 'flex';
}

function closePrivateGroupModal() {
  editingPrivateGroupId = null;
  const modal = document.getElementById('privateGroupModal');
  if (modal) modal.style.display = 'none';
}

async function savePrivateGroup() {
  if (!currentUser) return;
  const name = document.getElementById('privateGroupNameInput').value.trim();
  const errEl = document.getElementById('privateGroupError');
  if (!name) {
    errEl.textContent = 'يرجى إدخال اسم المجموعة';
    return;
  }

  const checkedPhones = Array.from(
    document.querySelectorAll('#privateGroupMembersChecklist input[type="checkbox"]:checked')
  ).map(cb => normalizePhone(cb.value));

  const myPhone = normalizePhone(currentUser.phone);
  const existingPg = editingPrivateGroupId
    ? privateGroups.find(g => String(g.id) === String(editingPrivateGroupId))
    : null;
  const creatorPhone = existingPg ? normalizePhone(existingPg.created_by) : myPhone;
  const finalMembers = Array.from(new Set([myPhone, creatorPhone, ...checkedPhones].filter(Boolean)));

  if (finalMembers.length < 2) {
    errEl.textContent = 'اختر عضواً واحداً على الأقل للمشاركة في المجموعة';
    return;
  }

  errEl.textContent = '';
  if (editingPrivateGroupId) {
    const { error } = await supabaseClient
      .from('groups')
      .update({ name, members: finalMembers })
      .eq('id', editingPrivateGroupId);
    if (error) {
      errEl.textContent = error.message;
      return;
    }
    closePrivateGroupModal();
    await syncConversationData();
  } else {
    const { data, error } = await supabaseClient
      .from('groups')
      .insert([{ name, created_by: myPhone, members: finalMembers }])
      .select()
      .single();
    if (error) {
      errEl.textContent = error.message;
      return;
    }
    closePrivateGroupModal();
    await syncConversationData();
    if (data && data.id) {
      selectTarget(`group_${data.id}`);
    }
  }
}

async function deletePrivateGroup() {
  if (!editingPrivateGroupId) return;
  const targetIdToDelete = editingPrivateGroupId;
  openConfirmModal('هل تريد حذف هذه المجموعة الخاصة نهائياً؟', async () => {
    await supabaseClient.from('messages').delete().eq('chat_id', `group_${targetIdToDelete}`);
    await supabaseClient.from('groups').delete().eq('id', targetIdToDelete);
    closePrivateGroupModal();
    if (activeTargetId === `group_${targetIdToDelete}`) {
      setActiveChatTarget('GROUP');
      switchScreenView('HOME');
    }
    await syncConversationData();
  });
}

Object.assign(window, {
  cancelMessageEdit,
  addContact,
  openAddContactDialog,
  closeAddContactDialog,
  enableNotificationsAndAudio,
  toggleMuteForChat,
  togglePinForChat,
  toggleChatDropdown,
  closeChatDropdown,
  selectTarget,
  goBackToChatList,
  toggleTopDropdown,
  closeTopDropdown,
  syncAll,
  sendMessage,
  triggerMediaPicker,
  handleMediaFileSelected,
  toggleVoiceRecording,
  openImagePreviewModal,
  closeImagePreviewModal,
  handleTypingInput,
  handleToastClick,
  openDeleteMenu,
  closeDeleteMenuModal,
  openForwardModal,
  closeForwardModal,
  togglePinMessageInChat,
  unpinActiveChatMessage,
  scrollToPinnedMessage,
  enterBulkDeleteSelectionMode,
  enterSelectionModeWithMessage,
  toggleMessageSelection,
  exitSelectionMode,
  copySingleMessageText,
  copySelectedMessagesText,
  confirmBulkDeleteSelectedMessages,
  openBulkDeleteMenu,
  openBulkForwardModal,
  openPrivateGroupModal,
  openManagePrivateGroupModal,
  closePrivateGroupModal,
  savePrivateGroup,
  deletePrivateGroup
});


// ==========================================
// منطق تثبيت الرسائل داخل المحادثة (Pin Message)
// ==========================================
function getActiveChatPinnedMessage() {
  if (!currentUser) return null;
  const pinnedList = messages.filter(m => isMessageInActiveChat(m) && m.is_pinned === true);
  return pinnedList.length ? pinnedList[pinnedList.length - 1] : null;
}

function renderPinnedMessageBanner() {
  const bannerEl = document.getElementById('pinnedMessageBanner');
  const senderEl = document.getElementById('pinnedBannerSender');
  const previewEl = document.getElementById('pinnedBannerPreview');
  if (!bannerEl || !senderEl || !previewEl) return;

  const pinnedMsg = getActiveChatPinnedMessage();
  if (!pinnedMsg || activeView !== 'CHAT') {
    bannerEl.classList.remove('active');
    return;
  }

  const senderMember = members.find(m => m.phone === pinnedMsg.sender_phone);
  const senderName =
    currentUser && pinnedMsg.sender_phone === currentUser.phone
      ? 'أنت'
      : (senderMember && senderMember.name) || pinnedMsg.sender_name || pinnedMsg.sender_phone;

  const parsed = parseForwardedContent(pinnedMsg.content);
  let previewText = parsed.cleanContent;
  if (!previewText) {
    if (pinnedMsg.media_type === 'image') previewText = 'صورة';
    else if (pinnedMsg.media_type === 'video') previewText = 'فيديو';
    else if (pinnedMsg.media_type === 'audio') previewText = 'رسالة صوتية';
    else previewText = pinnedMsg.media_name ? `مستند: ${pinnedMsg.media_name}` : 'مستند';
  }

  senderEl.textContent = `رسالة مثبتة • ${senderName}`;
  previewEl.textContent = previewText;
  bannerEl.classList.add('active');
}

async function togglePinMessageInChat(targetMsg) {
  if (!currentUser || !targetMsg) return;
  const willPin = targetMsg.is_pinned !== true;

  // البحث عن أي رسالة مثبتة مسبقاً في نفس المحادثة لإلغاء تثبيتها أولاً
  const prevPinnedMsgs = messages.filter(
    m => isMessageInActiveChat(m) && m.is_pinned === true && String(m.id) !== String(targetMsg.id)
  );

  for (const prev of prevPinnedMsgs) {
    prev.is_pinned = false;
    await supabaseClient
      .from('messages')
      .update({ is_pinned: false })
      .eq('id', prev.id);
  }

  targetMsg.is_pinned = willPin;
  renderPinnedMessageBanner();
  renderMessages();

  await supabaseClient
    .from('messages')
    .update({ is_pinned: willPin })
    .eq('id', targetMsg.id);
}

async function unpinActiveChatMessage() {
  const pinnedMsg = getActiveChatPinnedMessage();
  if (!pinnedMsg) return;
  await togglePinMessageInChat(pinnedMsg);
}

function scrollToPinnedMessage() {
  const pinnedMsg = getActiveChatPinnedMessage();
  if (!pinnedMsg) return;

  const container = document.getElementById('chatContainer');
  if (!container) return;
  const targetRow = container.querySelector(`.msg-row[data-msg-id="${CSS.escape(String(pinnedMsg.id))}"]`);
  if (!targetRow) return;

  targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const bubble = targetRow.querySelector('.msg-bubble');
  if (bubble) {
    bubble.classList.remove('highlight-pinned');
    void bubble.offsetWidth;
    bubble.classList.add('highlight-pinned');
  }
}


// ==========================================
// منطق وضع التحديد المتعدد (Multi-Select Mode)
// ==========================================
function canUserDeleteMessage(msg) {
  if (!currentUser || !msg) return false;
  if (msg.sender_phone === currentUser.phone) return true;
  return currentUser.role === 'admin';
}

function enterBulkDeleteSelectionMode() {
  cancelMessageEdit(false);
  isSelectionMode = true;
  selectedMessageIds.clear();
  renderMessages();
}

function enterSelectionModeWithMessage(msgIdStr) {
  cancelMessageEdit(false);
  const targetMsg = messages.find(m => String(m.id) === String(msgIdStr));
  isSelectionMode = true;
  selectedMessageIds.clear();
  if (targetMsg && canUserDeleteMessage(targetMsg)) {
    selectedMessageIds.add(String(msgIdStr));
  }
  renderMessages();
}

function toggleMessageSelection(msgIdStr) {
  const id = String(msgIdStr);
  const targetMsg = messages.find(m => String(m.id) === id);
  if (!targetMsg || !canUserDeleteMessage(targetMsg)) return;

  if (selectedMessageIds.has(id)) {
    selectedMessageIds.delete(id);
  } else {
    selectedMessageIds.add(id);
  }
  renderMessages();
}

function exitSelectionMode() {
  isSelectionMode = false;
  selectedMessageIds.clear();
  updateSelectionToolbarUI();
  renderMessages();
}

function updateSelectionToolbarUI() {
  const composerFooter = document.getElementById('chatComposerFooter');
  const selectionBottomBar = document.getElementById('selectionBottomBar');
  const countLabel = document.getElementById('selectionCountLabel');
  const chatContainer = document.getElementById('chatContainer');
  const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');

  const active = Boolean(isSelectionMode);
  if (composerFooter) composerFooter.style.display = active ? 'none' : 'flex';
  if (selectionBottomBar) selectionBottomBar.classList.toggle('active', active);
  if (chatContainer) chatContainer.classList.toggle('selection-mode', active);
  if (countLabel) countLabel.textContent = `${selectedMessageIds.size} محدد`;
  if (bulkDeleteBtn) bulkDeleteBtn.disabled = selectedMessageIds.size === 0;
}

function getSelectedMessagesChronological() {
  const visible = currentUser ? messages.filter(isMessageInActiveChat) : [];
  return visible.filter(m => selectedMessageIds.has(String(m.id)) && canUserDeleteMessage(m));
}

function confirmBulkDeleteSelectedMessages() {
  if (!currentUser || selectedMessageIds.size === 0) return;
  const selectedMsgs = getSelectedMessagesChronological();
  if (!selectedMsgs.length) return;

  const count = selectedMsgs.length;
  const confirmText =
    count === 1
      ? 'هل أنت متأكد من حذف الرسالة المحددة نهائياً؟'
      : `هل أنت متأكد من حذف ${count} رسائل محددة نهائياً؟`;

  openConfirmModal(confirmText, async () => {
    await executeBulkDeleteForEveryone(selectedMsgs);
  });
}

function openBulkDeleteMenu() {
  if (!currentUser || selectedMessageIds.size === 0) return;
  const selectedMsgs = getSelectedMessagesChronological();
  if (!selectedMsgs.length) return;

  const list = document.getElementById('deleteOptionsList');
  list.innerHTML = '';

  const count = selectedMsgs.length;
  const isAdmin = currentUser.role === 'admin';
  const allOwnedByMe = selectedMsgs.every(m => m.sender_phone === currentUser.phone);
  const canDeleteForEveryone = allOwnedByMe || isAdmin;

  const forMeBtn = document.createElement('button');
  forMeBtn.className = 'delete-option-btn';
  forMeBtn.innerHTML = `<span>الحذف لديّ فقط (${count})</span><span class="delete-option-sub">إخفاء من شاشتك</span>`;
  forMeBtn.onclick = async () => {
    closeDeleteMenuModal();
    await executeBulkDeleteForMe(selectedMsgs);
  };
  list.appendChild(forMeBtn);

  if (canDeleteForEveryone) {
    const forAllBtn = document.createElement('button');
    forAllBtn.className = 'delete-option-btn everyone';
    forAllBtn.innerHTML = `<span>الحذف لدى الجميع (${count})</span><span class="delete-option-sub">حذف نهائي</span>`;
    forAllBtn.onclick = async () => {
      closeDeleteMenuModal();
      await executeBulkDeleteForEveryone(selectedMsgs);
    };
    list.appendChild(forAllBtn);
  }

  document.getElementById('deleteMenuModal').style.display = 'flex';
}

async function executeBulkDeleteForMe(selectedMsgs) {
  if (!currentUser || !selectedMsgs.length) return;

  for (const msg of selectedMsgs) {
    const nextDeletedBy = Array.from(
      new Set([...(Array.isArray(msg.deleted_by) ? msg.deleted_by : []), currentUser.phone])
    );
    msg.deleted_by = nextDeletedBy;
    await supabaseClient
      .from('messages')
      .update({ deleted_by: nextDeletedBy })
      .eq('id', msg.id);
  }

  exitSelectionMode();
  renderDirectory();
}

async function executeBulkDeleteForEveryone(selectedMsgs) {
  if (!currentUser || !selectedMsgs.length) return;
  const deletableMsgs = selectedMsgs.filter(canUserDeleteMessage);
  if (!deletableMsgs.length) return;

  const idsToDelete = deletableMsgs.map(m => m.id);
  const { error } = await supabaseClient.from('messages').delete().in('id', idsToDelete);
  if (error) {
    openConfirmModal('تعذر حذف الرسائل المحددة: ' + error.message, () => {});
    return;
  }

  const pathsToRemove = deletableMsgs.map(m => m.media_path).filter(Boolean);
  if (pathsToRemove.length > 0) {
    await supabaseClient.storage.from(STORAGE_BUCKET).remove(pathsToRemove).catch(() => {});
  }

  const idStrSet = new Set(idsToDelete.map(id => String(id)));
  messages = messages.filter(m => !idStrSet.has(String(m.id)));

  exitSelectionMode();
  renderDirectory();
}

function openBulkForwardModal() {
  if (!currentUser || selectedMessageIds.size === 0) return;
  const selectedMsgs = getSelectedMessagesChronological();
  if (!selectedMsgs.length) return;

  forwardingMessageObj = null;
  forwardingMessagesBatch = selectedMsgs;
  renderForwardRecipientPicker(`إعادة توجيه (${selectedMsgs.length}) إلى...`);
}

// قائمة خيارات الحذف
function openDeleteMenu(msg, isMe, isAdminPublic) {
  const list = document.getElementById('deleteOptionsList');
  list.innerHTML = '';

  const forMeBtn = document.createElement('button');
  forMeBtn.className = 'delete-option-btn';
  forMeBtn.innerHTML = `<span>الحذف لديّ فقط</span><span class="delete-option-sub">إخفاء من شاشتك</span>`;
  forMeBtn.onclick = async () => {
    closeDeleteMenuModal();
    const nextDeletedBy = Array.from(new Set([...(Array.isArray(msg.deleted_by) ? msg.deleted_by : []), currentUser.phone]));
    msg.deleted_by = nextDeletedBy;
    renderMessages();
    await supabaseClient
      .from('messages')
      .update({ deleted_by: nextDeletedBy })
      .eq('id', msg.id);
  };
  list.appendChild(forMeBtn);

  if (isMe) {
    const forAllBtn = document.createElement('button');
    forAllBtn.className = 'delete-option-btn everyone';
    forAllBtn.innerHTML = `<span>الحذف لدى الجميع</span><span class="delete-option-sub">حذف نهائي</span>`;
    forAllBtn.onclick = async () => {
      closeDeleteMenuModal();
      await deleteMessageForEveryone(msg);
    };
    list.appendChild(forAllBtn);
  } else if (isAdminPublic) {
    const adminDelBtn = document.createElement('button');
    adminDelBtn.className = 'delete-option-btn admin-del';
    adminDelBtn.innerHTML = `<span>حذف كمشرف (لدى الجميع)</span><span class="delete-option-sub">صلاحية المشرف</span>`;
    adminDelBtn.onclick = async () => {
      closeDeleteMenuModal();
      await deleteMessageForEveryone(msg);
    };
    list.appendChild(adminDelBtn);
  }

  document.getElementById('deleteMenuModal').style.display = 'flex';
}

function closeDeleteMenuModal() {
  document.getElementById('deleteMenuModal').style.display = 'none';
}

async function deleteMessageForEveryone(msg) {
  if (msg.media_path) {
    await supabaseClient.storage.from(STORAGE_BUCKET).remove([msg.media_path]).catch(() => {});
  }
  messages = messages.filter(m => String(m.id) !== String(msg.id));
  renderMessages();
  await supabaseClient.from('messages').delete().eq('id', msg.id);
}


// ==========================================
// إعادة توجيه الرسائل (Forward Message)
// ==========================================
function openForwardModal(msg) {
  if (!currentUser || !msg) return;
  const deletedBy = Array.isArray(msg.deleted_by) ? msg.deleted_by : [];
  if (deletedBy.includes(currentUser.phone)) return;

  forwardingMessageObj = msg;
  forwardingMessagesBatch = [msg];
  renderForwardRecipientPicker('إعادة توجيه إلى...');
}

function renderForwardRecipientPicker(modalHeadingText) {
  const titleEl = document.querySelector('#forwardModal .modal-title');
  if (titleEl) titleEl.textContent = modalHeadingText || 'إعادة توجيه إلى...';

  const listEl = document.getElementById('forwardRecipientsList');
  const errEl = document.getElementById('forwardError');
  errEl.textContent = '';
  listEl.innerHTML = '';

  // 1. المجموعة العامة في الأعلى دائماً
  const groupBtn = document.createElement('button');
  groupBtn.type = 'button';
  groupBtn.className = 'forward-recipient-btn';
  groupBtn.innerHTML = `
    <div class="forward-recipient-avatar">عام</div>
    <div class="forward-recipient-info">
      <div class="forward-recipient-name">المجموعة العامة</div>
      <div class="forward-recipient-sub">إرسال إلى جميع أعضاء المجموعة</div>
    </div>
  `;
  groupBtn.onclick = () => executeForwardToTarget('GROUP');
  listEl.appendChild(groupBtn);

  // 2. جميع الأعضاء النشطين للمحادثات الخاصة
  members
    .filter(m => !m.is_suspended && m.phone !== currentUser.phone)
    .forEach(m => {
      const isOnline = onlinePhones.has(m.phone);
      const subLabel =
        (m.status_text && m.status_text.trim()) || (isOnline ? 'متصل الآن' : m.phone);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'forward-recipient-btn';
      btn.innerHTML = `
        <div class="forward-recipient-avatar">${renderAvatarInnerHtml(m, m.name)}</div>
        <div class="forward-recipient-info">
          <div class="forward-recipient-name">${escapeHtml(m.name)}</div>
          <div class="forward-recipient-sub">${escapeHtml(subLabel)}</div>
        </div>
      `;
      btn.onclick = () => executeForwardToTarget(m.phone);
      listEl.appendChild(btn);
    });

  document.getElementById('forwardModal').style.display = 'flex';
}

function closeForwardModal() {
  forwardingMessageObj = null;
  forwardingMessagesBatch = [];
  document.getElementById('forwardModal').style.display = 'none';
}

async function executeForwardToTarget(targetId) {
  const batch =
    forwardingMessagesBatch && forwardingMessagesBatch.length > 0
      ? forwardingMessagesBatch
      : forwardingMessageObj
        ? [forwardingMessageObj]
        : [];

  if (!currentUser || !batch.length) return;

  const errEl = document.getElementById('forwardError');
  const recipientBtns = document.querySelectorAll('#forwardRecipientsList .forward-recipient-btn');
  recipientBtns.forEach(b => (b.disabled = true));
  errEl.textContent = '';

  const isPrivateGrp = isPrivateGroupTarget(targetId);
  const receiverPhone = targetId === 'GROUP' || isPrivateGrp ? null : targetId;

  const buildPayloads = useFallbackPrefix =>
    batch.map(orig => {
      const { cleanContent } = parseForwardedContent(orig.content);
      const row = {
        sender_phone: currentUser.phone,
        sender_name: currentUser.name,
        receiver_phone: receiverPhone,
        content: useFallbackPrefix ? `${FORWARD_MARKER_PREFIX}${cleanContent}` : cleanContent,
        is_read: false,
        read_by: [currentUser.phone],
        deleted_by: []
      };
      if (isPrivateGrp) {
        row.chat_id = targetId;
      }
      if (!useFallbackPrefix) {
        row.is_forwarded = true;
      }
      if (orig.media_url) {
        row.media_url = orig.media_url;
        row.media_type = orig.media_type || null;
        row.media_path = orig.media_path || null;
        row.media_name = orig.media_name || null;
      }
      return row;
    });

  try {
    let { data, error } = await supabaseClient
      .from('messages')
      .insert(buildPayloads(false))
      .select();

    if (error && /is_forwarded/i.test(error.message || '')) {
      const retryRes = await supabaseClient
        .from('messages')
        .insert(buildPayloads(true))
        .select();
      data = retryRes.data;
      error = retryRes.error;
    }

    if (error) {
      errEl.textContent = 'تعذر إعادة توجيه الرسائل: ' + error.message;
      recipientBtns.forEach(b => (b.disabled = false));
      return;
    }

    if (Array.isArray(data)) {
      data.forEach(inserted => {
        if (!messages.some(m => String(m.id) === String(inserted.id))) {
          messages.push(inserted);
        }
      });
    }

    closeForwardModal();
    exitSelectionMode();
    await selectTarget(targetId);
  } catch (err) {
    errEl.textContent = 'حدث خطأ غير متوقع أثناء إعادة التوجيه';
    recipientBtns.forEach(b => (b.disabled = false));
  }
}


// ==========================================
// رفع الملفات والرسائل الصوتية
// ==========================================
function setUploadBusy(busy, label = 'جاري رفع الملف...') {
  isUploadingMedia = busy;
  const bar = document.getElementById('uploadStatusBar');
  const textEl = document.getElementById('uploadStatusText');
  if (textEl) textEl.textContent = label;
  if (bar) bar.classList.toggle('active', busy);
  updateMessageComposerControls();
}

let mediaPickerDestination = null;

function triggerMediaPicker() {
  if (isUploadingMedia || messageEdit) return;
  mediaPickerDestination = captureMessageDestination();
  if (!mediaPickerDestination) return;
  const input = document.getElementById('mediaFileInput');
  input.value = '';
  input.click();
}

async function handleMediaFileSelected(event) {
  const destination = mediaPickerDestination || captureMessageDestination();
  mediaPickerDestination = null;
  const file = event.target.files && event.target.files[0];
  if (!file || !isMessageSendSessionActive(destination)) return;

  if (file.size > MAX_MEDIA_BYTES) {
    openConfirmModal('حجم الملف يتجاوز الحد الأقصى المسموح به (20 ميجابايت).', () => {});
    return;
  }

  let mediaType = 'document';
  if (file.type.startsWith('image/')) mediaType = 'image';
  else if (file.type.startsWith('video/')) mediaType = 'video';
  else if (file.type.startsWith('audio/')) mediaType = 'audio';

  await uploadBlobAndSend(file, file.name, mediaType, destination);
}

async function toggleVoiceRecording() {
  if (isUploadingMedia || messageEdit || !currentUser) return;
  const btn = document.getElementById('voiceRecordBtn');

  if (isRecordingVoice && mediaRecorder) {
    isRecordingVoice = false;
    btn.classList.remove('recording');
    mediaRecorder.stop();
    return;
  }

  const destination = captureMessageDestination();
  if (!destination) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (messageEdit) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    isRecordingVoice = true;
    btn.classList.add('recording');

    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      if (blob.size > 0 && blob.size <= MAX_MEDIA_BYTES) {
        await uploadBlobAndSend(blob, `voice_${Date.now()}.webm`, 'audio', destination);
      }
    };

    mediaRecorder.start();
  } catch (_) {
    isRecordingVoice = false;
    btn.classList.remove('recording');
    openConfirmModal('تعذر الوصول إلى الميكروفون. يرجى السماح بالصلاحية من المتصفح.', () => {});
  }
}

async function uploadBlobAndSend(blobOrFile, originalName, mediaType, destination = captureMessageDestination()) {
  if (isUploadingMedia || messageEdit || !isMessageSendSessionActive(destination)) return;
  const draft = takeMessageDraft(destination);
  setUploadBusy(true, 'جاري رفع الملف...');
  try {
    const ext = originalName.includes('.') ? originalName.split('.').pop().replace(/[^a-zA-Z0-9]/g, '') : 'bin';
    const storagePath = `${destination.senderPhone}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

    const { error: uploadErr } = await supabaseClient.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, blobOrFile, { upsert: false });

    if (uploadErr) throw uploadErr;

    const { data: pubData } = supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
    await sendMessage({
      media_url: pubData.publicUrl,
      media_type: mediaType,
      media_path: storagePath,
      media_name: originalName
    }, destination, draft);
  } catch (error) {
    restoreMessageDraft(destination, draft);
    if (isMessageSendSessionActive(destination)) {
      openConfirmModal('فشل رفع الملف: ' + error.message, () => {});
    }
  } finally {
    setUploadBusy(false);
  }
}

function openImagePreviewModal(url) {
  document.getElementById('fullPreviewImg').src = url;
  document.getElementById('imagePreviewModal').style.display = 'flex';
}

function closeImagePreviewModal() {
  document.getElementById('imagePreviewModal').style.display = 'none';
  document.getElementById('fullPreviewImg').src = '';
}

