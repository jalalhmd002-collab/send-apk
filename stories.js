// ==========================================
// الحالات (Stories) - 24 ساعة
// ==========================================
function isStoryActive24h(story) {
  if (!story || !story.created_at) return false;
  if (story.expires_at) {
    const exp = new Date(story.expires_at).getTime();
    if (!isNaN(exp)) return exp > Date.now();
  }
  const created = new Date(story.created_at).getTime();
  return !isNaN(created) && Date.now() - created < 24 * 60 * 60 * 1000;
}

function getActiveStoriesByPhone(phone) {
  return stories
    .filter(s => s.user_phone === phone && isStoryActive24h(s))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

function renderStoriesBar() {
  const bar = document.getElementById('storiesBar');
  if (!bar || !currentUser) return;
  bar.innerHTML = '';

  // 1. أول عنصر: "حالتي +" (إضافة حالة جديدة أو عرض حالاتي النشطة)
  const myStories = getActiveStoriesByPhone(currentUser.phone);
  const hasMyStories = myStories.length > 0;
  const latestMyStory = hasMyStories ? myStories[myStories.length - 1] : null;

  const myItem = document.createElement('div');
  myItem.className = 'story-circle-item';
  myItem.innerHTML = `
    <div class="story-ring ${hasMyStories ? 'viewed' : 'none'}">
      <div class="story-inner-avatar">
        ${
          latestMyStory && latestMyStory.media_type === 'image' && latestMyStory.media_url
            ? `<img src="${escapeHtml(latestMyStory.media_url)}" alt="حالتي">`
            : renderAvatarInnerHtml(currentUser, currentUser.name)
        }
      </div>
      <span class="story-add-plus" title="إضافة حالة">+</span>
    </div>
    <div class="story-circle-label">حالتي +</div>
  `;
  myItem.onclick = () => {
    if (hasMyStories) {
      openStoryViewer(currentUser.phone);
    } else {
      openStoryCreatorModal();
    }
  };
  const plusBadge = myItem.querySelector('.story-add-plus');
  if (plusBadge) {
    plusBadge.onclick = e => {
      e.stopPropagation();
      openStoryCreatorModal();
    };
  }
  bar.appendChild(myItem);

  // 2. الحالات النشطة لبقية الأعضاء (حلقة خضراء لغير المشاهدة، رمادية للمشاهدة)
  const activeMemberPhones = Array.from(
    new Set(
      stories
        .filter(s => isStoryActive24h(s) && s.user_phone !== currentUser.phone)
        .map(s => s.user_phone)
    )
  );

  activeMemberPhones.forEach(phone => {
    const member = members.find(m => m.phone === phone);
    if (member && member.is_suspended) return;

    const userStories = getActiveStoriesByPhone(phone);
    if (!userStories.length) return;

    const hasUnviewed = userStories.some(s => {
      const viewers = Array.isArray(s.viewers) ? s.viewers : [];
      return !viewers.includes(currentUser.phone);
    });

    const latest = userStories[userStories.length - 1];
    const displayName = (member && member.name) || latest.user_name || phone;

    const item = document.createElement('div');
    item.className = 'story-circle-item';
    item.innerHTML = `
      <div class="story-ring ${hasUnviewed ? 'unviewed' : 'viewed'}">
        <div class="story-inner-avatar">
          ${
            latest.media_type === 'image' && latest.media_url
              ? `<img src="${escapeHtml(latest.media_url)}" alt="${escapeHtml(displayName)}">`
              : renderAvatarInnerHtml(member, displayName)
          }
        </div>
      </div>
      <div class="story-circle-label">${escapeHtml(displayName)}</div>
    `;
    item.onclick = () => openStoryViewer(phone);
    bar.appendChild(item);
  });
}

function openStoryCreatorModal() {
  if (!currentUser) return;
  switchStoryCreatorMode('text');
  document.getElementById('storyTextContentInput').value = '';
  document.getElementById('storyMediaFileInput').value = '';
  document.getElementById('storyMediaCaptionInput').value = '';
  const prevBox = document.getElementById('storyMediaPreviewBox');
  prevBox.style.display = 'none';
  prevBox.innerHTML = '';
  document.getElementById('storyCreatorError').textContent = '';
  document.getElementById('storyCreatorModal').style.display = 'flex';
}

function closeStoryCreatorModal() {
  document.getElementById('storyCreatorModal').style.display = 'none';
}

function switchStoryCreatorMode(mode) {
  storyCreatorMode = mode;
  document.getElementById('storyTabText').classList.toggle('active', mode === 'text');
  document.getElementById('storyTabMedia').classList.toggle('active', mode === 'media');
  document.getElementById('storyTextModeWrap').style.display = mode === 'text' ? 'block' : 'none';
  document.getElementById('storyMediaModeWrap').style.display = mode === 'media' ? 'block' : 'none';
  document.getElementById('storyCreatorError').textContent = '';
}

function selectStoryBgColor(hex, btnEl) {
  storySelectedBgColor = hex;
  document.getElementById('storyTextPreviewBox').style.backgroundColor = hex;
  document.querySelectorAll('#storyColorSwatches .color-swatch-btn').forEach(b => b.classList.remove('active'));
  if (btnEl) btnEl.classList.add('active');
}

function previewStoryMediaFile(event) {
  const file = event.target.files && event.target.files[0];
  const prevBox = document.getElementById('storyMediaPreviewBox');
  const errEl = document.getElementById('storyCreatorError');
  errEl.textContent = '';

  if (!file) {
    prevBox.style.display = 'none';
    prevBox.innerHTML = '';
    return;
  }

  if (file.size > MAX_MEDIA_BYTES) {
    errEl.textContent = 'حجم الملف يتجاوز 20 ميجابايت';
    event.target.value = '';
    prevBox.style.display = 'none';
    return;
  }

  const objUrl = URL.createObjectURL(file);
  prevBox.style.display = 'block';
  if (file.type.startsWith('video/')) {
    prevBox.innerHTML = `<video src="${objUrl}" controls playsinline style="max-width:100%;max-height:190px;border-radius:12px;"></video>`;
  } else {
    prevBox.innerHTML = `<img src="${objUrl}" alt="معاينة" style="max-width:100%;max-height:190px;border-radius:12px;">`;
  }
}

async function publishStory() {
  if (!currentUser) return;
  const errEl = document.getElementById('storyCreatorError');
  const pubBtn = document.getElementById('publishStoryBtn');
  errEl.textContent = '';

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  if (storyCreatorMode === 'text') {
    const textVal = document.getElementById('storyTextContentInput').value.trim();
    if (!textVal) {
      errEl.textContent = 'يرجى كتابة نص الحالة أولاً';
      return;
    }

    pubBtn.disabled = true;
    pubBtn.textContent = 'جاري النشر...';
    try {
      const { data, error } = await supabaseClient
        .from('stories')
        .insert([
          {
            user_phone: currentUser.phone,
            user_name: currentUser.name,
            media_type: 'text',
            content: textVal,
            bg_color: storySelectedBgColor,
            viewers: [currentUser.phone],
            expires_at: expiresAt
          }
        ])
        .select()
        .single();

      if (error) {
        errEl.textContent = error.message;
        return;
      }
      if (data && !stories.some(s => String(s.id) === String(data.id))) {
        stories.push(data);
      }
      renderStoriesBar();
      closeStoryCreatorModal();
      const preview = textVal.length > 100 ? `${textVal.slice(0, 100)}...` : textVal;
      sendNtfyNotification(`✨ حالة جديدة من ${currentUser.name}: ${preview}`);
    } finally {
      pubBtn.disabled = false;
      pubBtn.textContent = 'نشر الحالة';
    }
    return;
  }

  // حالة صورة أو فيديو قصير (حد أقصى 20 ميجابايت)
  const fileInput = document.getElementById('storyMediaFileInput');
  const file = fileInput.files && fileInput.files[0];
  if (!file) {
    errEl.textContent = 'يرجى اختيار صورة أو فيديو';
    return;
  }
  if (file.size > MAX_MEDIA_BYTES) {
    errEl.textContent = 'حجم الملف يتجاوز الحد الأقصى المسموح به (20 ميجابايت)';
    return;
  }
  if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
    errEl.textContent = 'يُسمح فقط بالصور ومقاطع الفيديو القصيرة';
    return;
  }

  const mediaType = file.type.startsWith('video/') ? 'video' : 'image';
  const caption = document.getElementById('storyMediaCaptionInput').value.trim();

  pubBtn.disabled = true;
  pubBtn.textContent = mediaType === 'image' ? 'جاري ضغط ورفع الحالة...' : 'جاري الرفع والنشر...';

  try {
    let uploadPayload = file;
    let ext = file.name.includes('.') ? file.name.split('.').pop().replace(/[^a-zA-Z0-9]/g, '') : 'bin';
    let uploadOptions = { upsert: false };

    // تطبيق ضغط الصور فقط قبل الرفع مع ترك الفيديو دون تعديل
    if (mediaType === 'image') {
      const compressed = await compressImagePreserveAspect(file, 1080, 0.75);
      uploadPayload = compressed.blob;
      ext = compressed.ext;
      uploadOptions = { contentType: compressed.contentType, upsert: false };
    }

    const storagePath = `stories/${currentUser.phone}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

    const { error: upErr } = await supabaseClient.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, uploadPayload, uploadOptions);

    if (upErr) {
      errEl.textContent = 'فشل رفع الملف: ' + upErr.message;
      return;
    }

    const { data: pubUrlData } = supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);

    const { data, error } = await supabaseClient
      .from('stories')
      .insert([
        {
          user_phone: currentUser.phone,
          user_name: currentUser.name,
          media_type: mediaType,
          media_url: pubUrlData.publicUrl,
          media_path: storagePath,
          content: caption || '',
          viewers: [currentUser.phone],
          expires_at: expiresAt
        }
      ])
      .select()
      .single();

    if (error) {
      errEl.textContent = error.message;
      return;
    }

    if (data && !stories.some(s => String(s.id) === String(data.id))) {
      stories.push(data);
    }
    renderStoriesBar();
    closeStoryCreatorModal();
    const mediaLabel = mediaType === 'video' ? '🎬 فيديو' : '📷 صورة';
    const storySummary = caption ? `${mediaLabel} - ${caption}` : mediaLabel;
    sendNtfyNotification(`✨ حالة جديدة من ${currentUser.name}: ${storySummary}`);
  } catch (err) {
    errEl.textContent = (err && err.message) || 'حدث خطأ أثناء معالجة أو نشر الحالة';
  } finally {
    pubBtn.disabled = false;
    pubBtn.textContent = 'نشر الحالة';
  }
}

function openStoryViewer(startPhone) {
  if (!currentUser) return;
  const orderedPhones = [];
  if (getActiveStoriesByPhone(currentUser.phone).length > 0) {
    orderedPhones.push(currentUser.phone);
  }
  stories
    .filter(s => isStoryActive24h(s) && s.user_phone !== currentUser.phone)
    .forEach(s => {
      if (!orderedPhones.includes(s.user_phone)) {
        orderedPhones.push(s.user_phone);
      }
    });

  const startIdx = orderedPhones.indexOf(startPhone);
  if (startIdx === -1) return;

  storyViewerGroupPhones = orderedPhones;
  storyViewerGroupIdx = startIdx;
  storyViewerItemIdx = 0;

  document.getElementById('storyViewersDrawer').classList.remove('open');
  document.getElementById('storyViewerOverlay').classList.add('open');
  renderCurrentViewedStory();
}

function closeStoryViewer() {
  clearInterval(storyProgressTimer);
  storyProgressTimer = null;
  isStoryPaused = false;
  document.getElementById('storyViewersDrawer').classList.remove('open');
  document.getElementById('storyViewerOverlay').classList.remove('open');
  document.getElementById('storyStageContent').innerHTML = '';
  renderStoriesBar();
}

let isStoryPaused = false;

function pauseStoryProgress() {
  isStoryPaused = true;
}

function resumeStoryProgress() {
  isStoryPaused = false;
}

function buildStoryReplyEncodedContent(story, replyText) {
  const storyMeta = {
    content: (story.content || '').slice(0, 120),
    media_type: story.media_type || 'text',
    media_url: story.media_url || null,
    bg_color: story.bg_color || '#0d9488'
  };
  return `${STORY_REPLY_MARKER_PREFIX}${JSON.stringify(storyMeta)}\n${replyText}`;
}

async function sendStoryQuickReaction(emoji) {
  pauseStoryProgress();
  const ownerPhone = storyViewerGroupPhones[storyViewerGroupIdx];
  const userStories = getActiveStoriesByPhone(ownerPhone);
  const story = userStories[storyViewerItemIdx];
  if (!currentUser || !story || !ownerPhone || ownerPhone === currentUser.phone) {
    resumeStoryProgress();
    return;
  }

  const row = {
    sender_phone: currentUser.phone,
    sender_name: currentUser.name,
    receiver_phone: story.user_phone,
    content: buildStoryReplyEncodedContent(story, emoji),
    is_read: false,
    read_by: [currentUser.phone],
    deleted_by: []
  };

  try {
    const { data, error } = await supabaseClient
      .from('messages')
      .insert([row])
      .select()
      .single();
    if (!error && data && !messages.some(m => String(m.id) === String(data.id))) {
      messages.push(data);
    }
    showCopyToast('تم إرسال الرد');
  } catch (e) {}

  setTimeout(resumeStoryProgress, 600);
}

async function sendStoryReply() {
  const input = document.getElementById('storyReplyInput');
  const replyText = input ? input.value.trim() : '';
  if (!replyText) return;

  const ownerPhone = storyViewerGroupPhones[storyViewerGroupIdx];
  const userStories = getActiveStoriesByPhone(ownerPhone);
  const story = userStories[storyViewerItemIdx];
  if (!currentUser || !story || !ownerPhone || ownerPhone === currentUser.phone) return;

  if (input) input.value = '';
  const row = {
    sender_phone: currentUser.phone,
    sender_name: currentUser.name,
    receiver_phone: story.user_phone,
    content: buildStoryReplyEncodedContent(story, replyText),
    is_read: false,
    read_by: [currentUser.phone],
    deleted_by: []
  };

  try {
    const { data, error } = await supabaseClient
      .from('messages')
      .insert([row])
      .select()
      .single();
    if (!error && data && !messages.some(m => String(m.id) === String(data.id))) {
      messages.push(data);
    }
    showCopyToast('تم إرسال الرد');
  } catch (e) {}

  resumeStoryProgress();
}

async function renderCurrentViewedStory() {
  clearInterval(storyProgressTimer);
  storyProgressTimer = null;
  document.getElementById('storyViewersDrawer').classList.remove('open');

  const ownerPhone = storyViewerGroupPhones[storyViewerGroupIdx];
  if (!ownerPhone) {
    closeStoryViewer();
    return;
  }

  const userStories = getActiveStoriesByPhone(ownerPhone);
  if (!userStories.length || storyViewerItemIdx >= userStories.length) {
    if (storyViewerGroupIdx + 1 < storyViewerGroupPhones.length) {
      storyViewerGroupIdx += 1;
      storyViewerItemIdx = 0;
      await renderCurrentViewedStory();
    } else {
      closeStoryViewer();
    }
    return;
  }

  const story = userStories[storyViewerItemIdx];
  const ownerMember = members.find(m => m.phone === ownerPhone);
  const ownerName = (ownerMember && ownerMember.name) || story.user_name || ownerPhone;

  const viewerAvatarEl = document.getElementById('storyViewerAvatar');
  viewerAvatarEl.innerHTML = renderAvatarInnerHtml(ownerMember, ownerName);
  document.getElementById('storyViewerName').textContent =
    ownerPhone === currentUser.phone ? 'حالتي' : ownerName;
  document.getElementById('storyViewerTime').textContent = formatTime(story.created_at);

  const canDeleteStory =
    currentUser && (story.user_phone === currentUser.phone || currentUser.role === 'admin');
  document.getElementById('storyDeleteBtn').style.display = canDeleteStory ? 'inline-block' : 'none';

  isStoryPaused = false;
  const replyBar = document.getElementById('storyReplyBar');
  const replyInput = document.getElementById('storyReplyInput');
  if (replyInput) replyInput.value = '';
  if (replyBar) {
    replyBar.style.display = currentUser && ownerPhone !== currentUser.phone ? 'flex' : 'none';
  }

  // شريط التقدم المقسم
  const barsWrap = document.getElementById('storyProgressBars');
  barsWrap.innerHTML = '';
  userStories.forEach((_, idx) => {
    const track = document.createElement('div');
    track.className = 'story-progress-track';
    const fill = document.createElement('div');
    fill.className = 'story-progress-fill';
    fill.id = `storyProgFill_${idx}`;
    if (idx < storyViewerItemIdx) fill.style.width = '100%';
    track.appendChild(fill);
    barsWrap.appendChild(track);
  });

  // محتوى الحالة
  const stageEl = document.getElementById('storyStageContent');
  const captionEl = document.getElementById('storyViewerCaption');
  stageEl.innerHTML = '';
  captionEl.textContent = '';

  let durationMs = 10000;

  if (story.media_type === 'image' && story.media_url) {
    const img = document.createElement('img');
    img.className = 'story-stage-media';
    img.src = story.media_url;
    stageEl.appendChild(img);
    captionEl.textContent = story.content || '';
  } else if (story.media_type === 'video' && story.media_url) {
    durationMs = 30000;
    const vid = document.createElement('video');
    vid.className = 'story-stage-media';
    vid.src = story.media_url;
    vid.autoplay = true;
    vid.playsInline = true;
    vid.onloadedmetadata = () => {
      if (vid.duration && isFinite(vid.duration)) {
        startStoryProgressTimer(Math.min(vid.duration * 1000, 60000));
      }
    };
    vid.onended = () => nextStoryItem();
    stageEl.appendChild(vid);
    captionEl.textContent = story.content || '';
  } else {
    const box = document.createElement('div');
    box.className = 'story-stage-text';
    box.style.backgroundColor = story.bg_color || '#0d9488';
    box.textContent = story.content || '';
    stageEl.appendChild(box);
  }

  // تسجيل المشاهدة في قاعدة البيانات
  const currentViewers = Array.isArray(story.viewers) ? story.viewers : [];
  if (!currentViewers.includes(currentUser.phone)) {
    const updatedViewers = [...currentViewers, currentUser.phone];
    story.viewers = updatedViewers;
    supabaseClient
      .from('stories')
      .update({ viewers: updatedViewers })
      .eq('id', story.id)
      .then(() => renderStoriesBar());
  }

  // قائمة المشاهدين (متاحة لصاحب الحالة أو المشرف)
  const viewsPill = document.getElementById('storyViewsPillBtn');
  const otherViewers = (Array.isArray(story.viewers) ? story.viewers : []).filter(
    p => p !== story.user_phone
  );
  if (story.user_phone === currentUser.phone || currentUser.role === 'admin') {
    viewsPill.style.display = 'inline-flex';
    document.getElementById('storyViewsCount').textContent = String(otherViewers.length);
    renderStoryViewersList(otherViewers);
  } else {
    viewsPill.style.display = 'none';
  }

  if (story.media_type !== 'video') {
    startStoryProgressTimer(durationMs);
  }
}

function startStoryProgressTimer(durationMs) {
  clearInterval(storyProgressTimer);
  let elapsedMs = 0;
  let lastTick = Date.now();
  const activeFill = document.getElementById(`storyProgFill_${storyViewerItemIdx}`);

  storyProgressTimer = setInterval(() => {
    const now = Date.now();
    const dt = now - lastTick;
    lastTick = now;

    if (isStoryPaused || document.getElementById('storyViewersDrawer').classList.contains('open')) {
      return;
    }

    elapsedMs += dt;
    const pct = Math.min(100, (elapsedMs / durationMs) * 100);
    if (activeFill) activeFill.style.width = `${pct}%`;
    if (pct >= 100) {
      clearInterval(storyProgressTimer);
      storyProgressTimer = null;
      nextStoryItem();
    }
  }, 60);
}

function nextStoryItem() {
  const ownerPhone = storyViewerGroupPhones[storyViewerGroupIdx];
  const userStories = getActiveStoriesByPhone(ownerPhone);
  if (storyViewerItemIdx + 1 < userStories.length) {
    storyViewerItemIdx += 1;
    renderCurrentViewedStory();
  } else if (storyViewerGroupIdx + 1 < storyViewerGroupPhones.length) {
    storyViewerGroupIdx += 1;
    storyViewerItemIdx = 0;
    renderCurrentViewedStory();
  } else {
    closeStoryViewer();
  }
}

function prevStoryItem() {
  if (storyViewerItemIdx > 0) {
    storyViewerItemIdx -= 1;
    renderCurrentViewedStory();
  } else if (storyViewerGroupIdx > 0) {
    storyViewerGroupIdx -= 1;
    const prevStories = getActiveStoriesByPhone(storyViewerGroupPhones[storyViewerGroupIdx]);
    storyViewerItemIdx = Math.max(0, prevStories.length - 1);
    renderCurrentViewedStory();
  } else {
    renderCurrentViewedStory();
  }
}

function renderStoryViewersList(viewerPhones) {
  const listEl = document.getElementById('storyViewersList');
  if (!listEl) return;
  if (!viewerPhones.length) {
    listEl.innerHTML =
      '<div style="font-size:13px;color:var(--text-muted);text-align:center;padding:10px 0;">لا توجد مشاهدات بعد</div>';
    return;
  }
  listEl.innerHTML = '';
  viewerPhones.forEach(p => {
    const m = members.find(x => x.phone === p);
    const row = document.createElement('div');
    row.className = 'member-row';
    row.innerHTML = `
      <div>
        <div>${escapeHtml((m && m.name) || p)}</div>
        <div class="member-meta">${escapeHtml(p)}</div>
      </div>
    `;
    listEl.appendChild(row);
  });
}

function toggleStoryViewersDrawer(event) {
  if (event) event.stopPropagation();
  const drawer = document.getElementById('storyViewersDrawer');
  drawer.classList.toggle('open');
}

async function deleteCurrentViewedStory() {
  const ownerPhone = storyViewerGroupPhones[storyViewerGroupIdx];
  const userStories = getActiveStoriesByPhone(ownerPhone);
  const story = userStories[storyViewerItemIdx];
  if (!story || !currentUser) return;
  if (story.user_phone !== currentUser.phone && currentUser.role !== 'admin') return;

  clearInterval(storyProgressTimer);
  if (story.media_path) {
    await supabaseClient.storage.from(STORAGE_BUCKET).remove([story.media_path]).catch(() => {});
  }
  stories = stories.filter(s => String(s.id) !== String(story.id));
  await supabaseClient.from('stories').delete().eq('id', story.id);
  renderStoriesBar();
  await renderCurrentViewedStory();
}

window.pauseStoryProgress = pauseStoryProgress;
window.resumeStoryProgress = resumeStoryProgress;
window.sendStoryQuickReaction = sendStoryQuickReaction;
window.sendStoryReply = sendStoryReply;

Object.assign(window, {
  openStoryCreatorModal,
  closeStoryCreatorModal,
  switchStoryCreatorMode,
  selectStoryBgColor,
  previewStoryMediaFile,
  publishStory,
  openStoryViewer,
  closeStoryViewer,
  nextStoryItem,
  prevStoryItem,
  toggleStoryViewersDrawer,
  deleteCurrentViewedStory
});

