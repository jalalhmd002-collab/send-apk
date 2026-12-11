// ==========================================
// إعدادات Supabase والحالة العامة
// ==========================================
const STORAGE_BUCKET = 'chat-media';
const SESSION_STORAGE_KEY = 'pchat_supabase_session_v1';
const CACHED_USER_STORAGE_KEY = 'pchat_cached_user_v1';
const MUTED_CHATS_STORAGE_KEY = 'pchat_muted_chats_v1';
const PINNED_CHATS_STORAGE_KEY = 'pchat_pinned_chats_v1';
const MAX_PINNED_CHATS = 5;
const GLOBAL_SOUND_STORAGE_KEY = 'pchat_global_sound_enabled_v1';
const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB
const NATIVE_NOTIF_CHANNEL_ID = 'messages_calls';
let nativeNotifChannelReady = false;
let nativeNotifCounter = 1;
let latestFcmToken = null;
let pendingFcmTokenWrite = Promise.resolve();
let pushListenersReady = null;

let supabaseClient = null;
let supabaseInitialization = null;
let supabaseSdkLoading = null;

function loadSupabaseSdk() {
  if (window.supabase?.createClient) return Promise.resolve(window.supabase);
  supabaseSdkLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (window.supabase?.createClient) resolve(window.supabase);
      else {
        script.remove();
        reject(new Error('Supabase SDK did not initialize'));
      }
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('Supabase SDK failed to load'));
    };
    document.head.appendChild(script);
  }).finally(() => {
    supabaseSdkLoading = null;
  });
  return supabaseSdkLoading;
}

async function loadSupabaseClient() {
  const configEndpoint = window.Capacitor?.isNativePlatform?.() ? './api/config.json' : '/api/config';
  const [response, sdk] = await Promise.all([
    fetch(configEndpoint, { cache: 'no-store' }),
    loadSupabaseSdk()
  ]);
  if (!response.ok) throw new Error(`Supabase configuration request failed (${response.status})`);

  const { supabaseUrl, supabasePublishableKey } = await response.json();
  if (typeof supabaseUrl !== 'string' || new URL(supabaseUrl).protocol !== 'https:' ||
      typeof supabasePublishableKey !== 'string' || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(supabasePublishableKey)) {
    throw new Error('Invalid Supabase public configuration');
  }

  supabaseClient = sdk.createClient(supabaseUrl, supabasePublishableKey);
  return supabaseClient;
}

function initializeSupabaseClient() {
  if (supabaseClient) return Promise.resolve(supabaseClient);
  supabaseInitialization ??= loadSupabaseClient().finally(() => {
    supabaseInitialization = null;
  });
  return supabaseInitialization;
}

let currentUser = null;
let contactSessionToken = null;
let isLoggingOut = false;
let members = []; // Saved contacts for the signed-in user.
let messages = [];
let stories = [];
let privateGroups = [];
let editingPrivateGroupId = null;
let activeTargetId = 'GROUP';
let activeView = 'HOME'; // 'HOME' (قائمة المحادثات) أو 'CHAT' (شاشة المحادثة)
let editingPhoneTarget = null;
let onlinePhones = new Set();
let typingUsers = {}; // { sender_phone: target_id }
let realtimeChannel = null;
let presenceChannel = null;
let mutedChatsSet = new Set();
let pinnedChatsList = [];
let isGlobalSoundEnabled = true;
let isRecordingVoice = false;
let isUploadingMedia = false;

// إشعارات وصوت
let audioCtx = null;
let toastTimeout = null;
let toastJumpTarget = 'GROUP';
let titleFlashInterval = null;
const originalDocTitle = document.title;

let typingDebounceTimer = null;

// حالة منشئ وعارض الحالات (Stories)
let storyCreatorMode = 'text';
let storySelectedBgColor = '#0d9488';
let storyViewerGroupPhones = [];
let storyViewerGroupIdx = 0;
let storyViewerItemIdx = 0;
let storyProgressTimer = null;

// الرسالة المحددة لإعادة التوجيه
let forwardingMessageObj = null;
let forwardingMessagesBatch = [];
const FORWARD_MARKER_PREFIX = '[[FWD]]';
const STORY_REPLY_MARKER_PREFIX = '[[STORY_REPLY]]';

// حالة وضع تحديد الرسائل المتعددة (Multi-Select)
let isSelectionMode = false;
let selectedMessageIds = new Set();
let copyToastTimer = null;

function showCopyToast(label = 'تم نسخ الرسالة') {
  const el = document.getElementById('copyFeedbackToast');
  if (!el) return;
  el.textContent = label;
  el.classList.add('show');
  clearTimeout(copyToastTimer);
  copyToastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 2200);
}

async function copyTextToClipboardSafe(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}

  try {
    const tempArea = document.createElement('textarea');
    tempArea.value = text;
    tempArea.setAttribute('readonly', '');
    tempArea.style.position = 'fixed';
    tempArea.style.opacity = '0';
    tempArea.style.left = '-9999px';
    document.body.appendChild(tempArea);
    tempArea.select();
    tempArea.setSelectionRange(0, tempArea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(tempArea);
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}


function normalizePhone(raw) {
  return String(raw || '').trim().replace(/\s+/g, '');
}

function isPrivateGroupTarget(targetId) {
  return typeof targetId === 'string' && targetId.startsWith('group_');
}

function getPrivateGroupByTarget(targetId) {
  if (!isPrivateGroupTarget(targetId)) return null;
  const rawId = targetId.slice('group_'.length);
  return privateGroups.find(g => String(g.id) === rawId) || null;
}

function isUserInPrivateGroup(group, phone) {
  if (!group || !phone) return false;
  const norm = normalizePhone(phone);
  const list = Array.isArray(group.members) ? group.members : [];
  return list.some(p => normalizePhone(p) === norm);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderAvatarInnerHtml(memberObj, fallbackLabel, lazy = false) {
  const label = (fallbackLabel || (memberObj && memberObj.name) || '؟').trim().slice(0, 2) || '؟';
  if (memberObj && memberObj.avatar_url) {
    return `<img class="avatar-img-fit"${lazy ? ' loading="lazy" decoding="async"' : ''} src="${escapeHtml(memberObj.avatar_url)}" alt="${escapeHtml(label)}" onerror="this.remove()">`;
  }
  return `<span>${escapeHtml(label)}</span>`;
}


function compressImagePreserveAspect(file, maxDimension = 1080, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('تعذر قراءة أبعاد الصورة'));
          return;
        }

        let targetW = srcW;
        let targetH = srcH;
        if (srcW > maxDimension || srcH > maxDimension) {
          if (srcW >= srcH) {
            targetW = maxDimension;
            targetH = Math.round((srcH * maxDimension) / srcW);
          } else {
            targetH = maxDimension;
            targetW = Math.round((srcW * maxDimension) / srcH);
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;

        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        URL.revokeObjectURL(objectUrl);

        canvas.toBlob(
          webpBlob => {
            if (webpBlob && webpBlob.size > 0) {
              resolve({ blob: webpBlob, ext: 'webp', contentType: 'image/webp' });
            } else {
              canvas.toBlob(
                jpegBlob => {
                  if (jpegBlob && jpegBlob.size > 0) {
                    resolve({ blob: jpegBlob, ext: 'jpg', contentType: 'image/jpeg' });
                  } else {
                    reject(new Error('فشل ضغط الصورة'));
                  }
                },
                'image/jpeg',
                quality
              );
            }
          },
          'image/webp',
          quality
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('ملف الصورة غير صالح أو تالف'));
    };

    img.src = objectUrl;
  });
}

/**
 * ضغط واقتصاص الصورة الشخصية على جهاز المستخدم قبل الرفع
 * الأبعاد: مربع بحد أقصى 256×256 بكسل، بجودة 0.75 (JPEG/WebP) لتقليل الحجم لأقل من ~50KB
 */
function compressAvatarToSquareBlob(file, maxSize = 256, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('تعذر قراءة أبعاد الصورة'));
          return;
        }

        // اقتصاص مركزي مربع للحصول على أفضل تناسق للصورة الشخصية
        const cropSide = Math.min(srcW, srcH);
        const sx = Math.floor((srcW - cropSide) / 2);
        const sy = Math.floor((srcH - cropSide) / 2);
        const targetSize = Math.min(maxSize, cropSide);

        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;

        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, targetSize, targetSize);

        URL.revokeObjectURL(objectUrl);

        // التصدير بصيغة WebP المضغوطة مع بديل JPEG عند الحاجة
        canvas.toBlob(
          webpBlob => {
            if (webpBlob && webpBlob.size > 0) {
              resolve({ blob: webpBlob, ext: 'webp', contentType: 'image/webp' });
            } else {
              canvas.toBlob(
                jpegBlob => {
                  if (jpegBlob && jpegBlob.size > 0) {
                    resolve({ blob: jpegBlob, ext: 'jpg', contentType: 'image/jpeg' });
                  } else {
                    reject(new Error('فشل ضغط الصورة'));
                  }
                },
                'image/jpeg',
                quality
              );
            }
          },
          'image/webp',
          quality
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('ملف الصورة غير صالح أو تالف'));
    };

    img.src = objectUrl;
  });
}


function openConfirmModal(text, onConfirm) {
  document.getElementById('modalMessage').textContent = text;
  const btn = document.getElementById('modalConfirmBtn');
  btn.onclick = () => {
    closeConfirmModal();
    onConfirm();
  };
  document.getElementById('confirmModal').style.display = 'flex';
}

function closeConfirmModal() {
  document.getElementById('confirmModal').style.display = 'none';
}

function formatTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getMessageDateKey(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateSeparatorLabel(dateKey) {
  if (!dateKey) return '';
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (dateKey === todayKey) return 'اليوم';

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  if (dateKey === yesterdayKey) return 'أمس';

  const [y, m, d] = dateKey.split('-').map(Number);
  const targetDate = new Date(y, m - 1, d);
  return targetDate.toLocaleDateString('ar-EG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatFullDateTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString('ar-EG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  return `${datePart} • ${formatTime(isoString)}`;
}

function handleInputKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendMessage();
  }
}

function autoResizeTextarea(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 110) + 'px';
}

function getCapacitorLocalNotifications() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications
    ? window.Capacitor.Plugins.LocalNotifications
    : null;
}

async function ensureNativeNotificationChannel() {
  const LocalNotifications = getCapacitorLocalNotifications();
  if (!LocalNotifications || nativeNotifChannelReady) return;
  nativeNotifChannelReady = true;
  if (typeof LocalNotifications.createChannel === 'function') {
    try {
      await LocalNotifications.createChannel({
        id: NATIVE_NOTIF_CHANNEL_ID,
        name: 'الرسائل والمكالمات',
        description: 'تنبيهات الرسائل والمكالمات الواردة',
        importance: 5,
        visibility: 1,
        sound: 'default',
        vibration: true
      });
    } catch (_) {}
  }
}

async function requestNativeNotificationPermissions() {
  const LocalNotifications = getCapacitorLocalNotifications();
  if (!LocalNotifications || typeof LocalNotifications.requestPermissions !== 'function') return null;
  try {
    const result = await LocalNotifications.requestPermissions();
    await ensureNativeNotificationChannel();
    return result;
  } catch (_) {
    return null;
  }
}

async function scheduleNativeLocalNotification(title, body, options = {}) {
  const LocalNotifications = getCapacitorLocalNotifications();
  if (!LocalNotifications || typeof LocalNotifications.schedule !== 'function') return;
  try {
    if (typeof LocalNotifications.checkPermissions === 'function') {
      const perm = await LocalNotifications.checkPermissions();
      if (perm && perm.display && perm.display !== 'granted') return;
    }
    await ensureNativeNotificationChannel();
    const id = options.id || ((Date.now() + nativeNotifCounter++) % 2147483647);
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title: String(title || 'تواصل'),
          body: String(body || ''),
          channelId: NATIVE_NOTIF_CHANNEL_ID,
          sound: options.sound || 'default',
          extra: options.extra || undefined
        }
      ]
    });
  } catch (_) {}
}

function getCapacitorPushNotifications() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications
    ? window.Capacitor.Plugins.PushNotifications
    : null;
}

async function saveFcmTokenToSupabase(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return;
  latestFcmToken = cleanToken;
  if (!supabaseClient || !contactSessionToken || !currentUser || isLoggingOut) return;
  const session = contactSessionToken;
  pendingFcmTokenWrite = pendingFcmTokenWrite.then(async () => {
    const { error } = await supabaseClient.rpc('messenger_register_push', { p_session: session, p_token: cleanToken });
    if (error) throw error;
  }).catch(error => console.warn('[Push] Could not save device token:', error.message));
  await pendingFcmTokenWrite;
}

async function revokeContactSession(session) {
  if (!supabaseClient || !session) return true;
  const deviceToken = latestFcmToken;
  await pendingFcmTokenWrite;
  try {
    const { error } = await supabaseClient.rpc('messenger_logout', {
      p_session: session,
      p_device_token: deviceToken
    });
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn('[Push] Could not clear device token:', error.message);
    return false;
  }
}

async function initPushNotifications() {
  const PushNotifications = getCapacitorPushNotifications();
  if (!PushNotifications) return;

  if (typeof PushNotifications.addListener === 'function') {
    pushListenersReady ??= Promise.all([
      PushNotifications.addListener('pushNotificationActionPerformed', action => {
        const data = action?.notification?.data;
        if (data?.type === 'incoming_call') {
          if (!isLoggingOut) {
            handleIncomingCallPush({ ...data, callerPhone: data.callerPhone || data.target });
          }
        } else if (data?.target && currentUser && !isLoggingOut) {
          selectTarget(data.target);
        }
      }),
      PushNotifications.addListener('registration', tokenObj => {
        if (tokenObj && tokenObj.value) {
          saveFcmTokenToSupabase(tokenObj.value);
        }
      }),
      PushNotifications.addListener('registrationError', err => {
        console.warn('[Push] registrationError:', err);
      })
    ]).catch(error => console.warn('[Push] Could not set up listeners:', error.message));
    await pushListenersReady;
  }

  if (typeof PushNotifications.createChannel === 'function') {
    try {
      await PushNotifications.createChannel({
        id: 'default',
        name: 'Default',
        importance: 5,
        sound: 'default',
        vibration: true
      });
    } catch (error) {
      console.warn('[Push] Could not create default notification channel:', error.message);
    }
  }

  try {
    await ensureNativeNotificationChannel();
    if (typeof PushNotifications.checkPermissions === 'function') {
      let perm = await PushNotifications.checkPermissions();
      if (perm && perm.receive === 'prompt' && typeof PushNotifications.requestPermissions === 'function') {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm && perm.receive === 'granted' && typeof PushNotifications.register === 'function') {
        await PushNotifications.register();
      }
    } else if (typeof PushNotifications.requestPermissions === 'function') {
      const perm = await PushNotifications.requestPermissions();
      if (perm && perm.receive === 'granted' && typeof PushNotifications.register === 'function') {
        await PushNotifications.register();
      }
    }
  } catch (_) {}

  if (latestFcmToken) {
    saveFcmTokenToSupabase(latestFcmToken);
  }
}

async function sendPushNotification({ recipientPhones = [], publicGroupSession, title, body, data = {} }) {
  if (!supabaseClient) return;
  const cleanedPhones = [...new Set(recipientPhones.map(normalizePhone).filter(Boolean))];
  if (!publicGroupSession && !cleanedPhones.length) return;
  try {
    await supabaseClient.functions.invoke('send-push', {
      body: {
        recipientPhones: cleanedPhones,
        publicGroupSession,
        title: String(title || 'تواصل'),
        body: String(body || ''),
        data
      }
    });
  } catch (_) {}
}

Object.assign(window, {
  getCapacitorLocalNotifications,
  getCapacitorPushNotifications,
  requestNativeNotificationPermissions,
  scheduleNativeLocalNotification,
  saveFcmTokenToSupabase,
  initPushNotifications,
  sendPushNotification,
  openConfirmModal,
  closeConfirmModal,
  handleInputKeydown,
  autoResizeTextarea
});
