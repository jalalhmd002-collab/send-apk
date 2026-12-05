// ==========================================
// المكالمات الصوتية الفردية (1-to-1 WebRTC)
// ==========================================

const CALL_RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:global.relay.metered.ca:80',
      username: 'fc5eab3d79734aa376e922fe',
      credential: 'ZwhjLfLKQ0R/nrAf'
    },
    {
      urls: 'turn:global.relay.metered.ca:80?transport=tcp',
      username: 'fc5eab3d79734aa376e922fe',
      credential: 'ZwhjLfLKQ0R/nrAf'
    },
    {
      urls: 'turn:global.relay.metered.ca:443',
      username: 'fc5eab3d79734aa376e922fe',
      credential: 'ZwhjLfLKQ0R/nrAf'
    },
    {
      urls: 'turns:global.relay.metered.ca:443?transport=tcp',
      username: 'fc5eab3d79734aa376e922fe',
      credential: 'ZwhjLfLKQ0R/nrAf'
    }
  ],
  iceCandidatePoolSize: 10
};

let activePeerConnection = null;
let localVoiceStream = null;
let remoteVoiceStream = null;
let activeCallPeerPhone = null;
let isCallMuted = false;
let isCallSpeakerOn = false;
let remoteAudioGainNode = null;
let remoteAudioSourceNode = null;
let remoteAudioGainStreamId = null;
let callWakeLock = null;
let callDurationTimer = null;
let callStartedAt = null;

let callSignalingChannel = null;
let pendingIncomingOffer = null;
let pendingIceCandidates = [];
let callTimeoutTimer = null;
let iceDisconnectGraceTimer = null;
let callRingtoneInterval = null;
let callVibrateInterval = null;
let isCallAudioUnlocked = false;
let isCallInitiator = false;
let hasLoggedCurrentCall = false;
let incomingCallNotification = null;
const CALL_RING_TIMEOUT_MS = 35000;
let activeVoiceCallId = null;
let outgoingCallOffer = null;
let pendingIncomingCallPush = null;
let incomingCallPushRetryTimer = null;

async function logVoiceCallEvent(peerPhone, contentText) {
  if (!currentUser || !peerPhone || !contentText) return;
  hasLoggedCurrentCall = true;
  try {
    const row = {
      sender_phone: currentUser.phone,
      sender_name: currentUser.name,
      receiver_phone: peerPhone,
      content: contentText,
      is_read: false,
      read_by: [currentUser.phone],
      deleted_by: []
    };
    const { data, error } = await supabaseClient
      .from('messages')
      .insert([row])
      .select()
      .single();

    if (!error && data) {
      if (!messages.some(m => String(m.id) === String(data.id))) {
        messages.push(data);
      }
      if (typeof renderDirectory === 'function') renderDirectory();
      if (typeof renderMessages === 'function') renderMessages();
    }
  } catch (e) {}
}

function getCallPeerInfo(phone) {
  const member = members.find(m => m.phone === phone);
  const name = member ? member.name : phone;
  return { member, name };
}

async function sendCallSignal(eventName, payload) {
  if (!callSignalingChannel || callSignalingChannel.state !== 'joined') {
    await initCallSignaling();
  }
  if (!callSignalingChannel) return;
  try {
    const res = await callSignalingChannel.send({
      type: 'broadcast',
      event: eventName,
      payload
    });
    if (res !== 'ok') {
      console.warn('[Calls] broadcast send status:', eventName, res);
    }
  } catch (e) {
    console.warn('[Calls] broadcast send error:', eventName, e);
  }
}

function clearIncomingCallPush() {
  clearTimeout(incomingCallPushRetryTimer);
  incomingCallPushRetryTimer = null;
  pendingIncomingCallPush = null;
}

function handleIncomingCallPush(data) {
  const callerPhone = normalizePhone(data.callerPhone);
  const to = normalizePhone(data.to);
  const expiresAt = Number(data.expiresAt);
  if (!callerPhone || !to || !data.callId || !Number.isFinite(expiresAt)) return;
  if (activeVoiceCallId === data.callId) return;

  clearIncomingCallPush();
  pendingIncomingCallPush = { callId: data.callId, callerPhone, to, expiresAt };
  requestIncomingCallOffer();
}

function requestIncomingCallOffer() {
  const call = pendingIncomingCallPush;
  if (!call || !currentUser || isLoggingOut) return;
  if (call.to !== normalizePhone(currentUser.phone)) {
    clearIncomingCallPush();
    return;
  }
  if (Date.now() >= call.expiresAt) {
    clearIncomingCallPush();
    showCopyToast('انتهت المكالمة الواردة');
    return;
  }
  if (activeVoiceCallId === call.callId || activeCallPeerPhone) {
    clearIncomingCallPush();
    return;
  }
  if (callSignalingChannel?.state !== 'joined') return;

  // Realtime offers sent before a cold start are gone. Ask the caller to replay the live offer.
  sendCallSignal('call-offer-request', { callId: call.callId, from: call.to, to: call.callerPhone });
  clearTimeout(incomingCallPushRetryTimer);
  incomingCallPushRetryTimer = setTimeout(
    requestIncomingCallOffer,
    Math.min(2000, call.expiresAt - Date.now())
  );
}

function playGentleRingtonePulse() {
  try {
    ensureAudioContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.24);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.26);
    });
  } catch (e) {}
}

function unlockAllCallAudioOnce() {
  if (isCallAudioUnlocked) return;
  isCallAudioUnlocked = true;
  document.removeEventListener('touchstart', unlockAllCallAudioOnce);
  document.removeEventListener('click', unlockAllCallAudioOnce);

  try {
    ensureAudioContext();
  } catch (e) {}

  const ringtoneEl = document.getElementById('ringtoneAudio');
  if (ringtoneEl && ringtoneEl.paused) {
    try {
      ringtoneEl.muted = true;
      const p = ringtoneEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          ringtoneEl.pause();
          ringtoneEl.currentTime = 0;
          ringtoneEl.muted = false;
        }).catch(() => {
          ringtoneEl.muted = false;
        });
      } else {
        ringtoneEl.pause();
        ringtoneEl.currentTime = 0;
        ringtoneEl.muted = false;
      }
    } catch (e) {
      ringtoneEl.muted = false;
    }
  }
}

document.addEventListener('touchstart', unlockAllCallAudioOnce, { passive: true });
document.addEventListener('click', unlockAllCallAudioOnce, { passive: true });

function startRingtoneLoop() {
  stopRingtoneLoop();

  if (navigator.vibrate) {
    try {
      navigator.vibrate([500, 300, 500, 300, 500]);
      callVibrateInterval = setInterval(() => {
        if (navigator.vibrate) navigator.vibrate([500, 300, 500, 300, 500]);
      }, 2400);
    } catch (e) {}
  }

  const ringtoneEl = document.getElementById('ringtoneAudio');
  if (ringtoneEl) {
    ringtoneEl.muted = false;
    ringtoneEl.volume = 1.0;
    ringtoneEl.currentTime = 0;
    const playPromise = ringtoneEl.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        playGentleRingtonePulse();
        if (!callRingtoneInterval) {
          callRingtoneInterval = setInterval(playGentleRingtonePulse, 2000);
        }
      });
    }
  } else {
    playGentleRingtonePulse();
    callRingtoneInterval = setInterval(playGentleRingtonePulse, 2000);
  }
}

function stopRingtoneLoop() {
  const ringtoneEl = document.getElementById('ringtoneAudio');
  if (ringtoneEl) {
    try {
      ringtoneEl.pause();
      ringtoneEl.currentTime = 0;
    } catch (e) {}
  }
  if (callRingtoneInterval) {
    clearInterval(callRingtoneInterval);
    callRingtoneInterval = null;
  }
  if (callVibrateInterval) {
    clearInterval(callVibrateInterval);
    callVibrateInterval = null;
  }
  if (navigator.vibrate) {
    try {
      navigator.vibrate(0);
    } catch (e) {}
  }
}

function formatCallDuration(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function startCallDurationTimer() {
  if (callDurationTimer) return;
  callStartedAt = Date.now();
  const statusEl = document.getElementById('callStatusText');
  const minTimerEl = document.getElementById('minimizedCallTimer');
  if (statusEl) statusEl.textContent = '00:00';
  if (minTimerEl) minTimerEl.textContent = '00:00';

  callDurationTimer = setInterval(() => {
    const formatted = formatCallDuration(Math.floor((Date.now() - callStartedAt) / 1000));
    if (statusEl) statusEl.textContent = formatted;
    if (minTimerEl) minTimerEl.textContent = formatted;
  }, 1000);
}

function clearCallTimeoutTimer() {
  if (callTimeoutTimer) {
    clearTimeout(callTimeoutTimer);
    callTimeoutTimer = null;
  }
}

function clearIceDisconnectGraceTimer() {
  if (iceDisconnectGraceTimer) {
    clearTimeout(iceDisconnectGraceTimer);
    iceDisconnectGraceTimer = null;
  }
}

function unlockCallAudioPlayback() {
  try {
    ensureAudioContext();
  } catch (e) {}
  const remoteAudioEl = document.getElementById('remoteCallAudio');
  if (remoteAudioEl) {
    remoteAudioEl.muted = false;
    remoteAudioEl.volume = 1.0;
  }
}

function setupCallMediaSession(peerName) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: peerName || 'مكالمة صوتية',
      artist: 'مكالمة صوتية نشطة',
      album: 'مجموعة التواصل الخاصة',
      artwork: [
        { src: './icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: './icon-512.png', sizes: '512x512', type: 'image/png' }
      ]
    });
    navigator.mediaSession.playbackState = 'playing';
    navigator.mediaSession.setActionHandler('pause', () => {
      const remoteAudioEl = document.getElementById('remoteCallAudio');
      if (remoteAudioEl && (activePeerConnection || activeCallPeerPhone)) {
        remoteAudioEl.play().catch(() => {});
      }
    });
    navigator.mediaSession.setActionHandler('stop', () => {
      endCurrentCall();
    });
    try {
      navigator.mediaSession.setActionHandler('hangup', () => {
        endCurrentCall();
      });
    } catch (e) {}
  } catch (e) {}
}

function clearCallMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = 'none';
    navigator.mediaSession.metadata = null;
    ['pause', 'stop', 'hangup'].forEach(action => {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch (e) {}
    });
  } catch (e) {}
}

function attachRemoteStreamToAudio(stream) {
  const remoteAudioEl = document.getElementById('remoteCallAudio');
  if (!remoteAudioEl || !stream) return;
  remoteAudioEl.muted = false;
  remoteAudioEl.volume = 1.0;
  if (remoteAudioEl.srcObject !== stream) {
    remoteAudioEl.srcObject = stream;
  }
  remoteAudioEl.onpause = () => {
    if (activePeerConnection || activeCallPeerPhone) {
      remoteAudioEl.play().catch(() => {});
    }
  };
  const playPromise = remoteAudioEl.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(err => {
      console.warn('[Calls] remote audio play blocked:', err);
    });
  }
  if (isCallSpeakerOn) {
    applySpeakerGainBoost(stream, 1.8);
  }
}

async function requestCallWakeLock() {
  if (!('wakeLock' in navigator) || !navigator.wakeLock || callWakeLock) return;
  try {
    callWakeLock = await navigator.wakeLock.request('screen');
    callWakeLock.addEventListener('release', () => {
      callWakeLock = null;
    });
  } catch (e) {}
}

function releaseCallWakeLock() {
  if (callWakeLock) {
    try {
      callWakeLock.release().catch(() => {});
    } catch (e) {}
    callWakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (activePeerConnection || activeCallPeerPhone) {
    if (document.visibilityState === 'visible') {
      requestCallWakeLock();
    }
    const remoteAudioEl = document.getElementById('remoteCallAudio');
    if (remoteAudioEl && remoteVoiceStream && remoteAudioEl.paused) {
      remoteAudioEl.play().catch(() => {});
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }
});

function applySpeakerGainBoost(stream, gainValue) {
  if (!stream) return;
  try {
    ensureAudioContext();
    if (!audioCtx) return;
    if (!remoteAudioGainNode || remoteAudioGainStreamId !== stream.id) {
      if (remoteAudioSourceNode) {
        try {
          remoteAudioSourceNode.disconnect();
        } catch (e) {}
      }
      if (remoteAudioGainNode) {
        try {
          remoteAudioGainNode.disconnect();
        } catch (e) {}
      }
      remoteAudioSourceNode = audioCtx.createMediaStreamSource(stream);
      remoteAudioGainNode = audioCtx.createGain();
      remoteAudioGainStreamId = stream.id;
      remoteAudioSourceNode.connect(remoteAudioGainNode);
      remoteAudioGainNode.connect(audioCtx.destination);
    }
    remoteAudioGainNode.gain.setValueAtTime(gainValue, audioCtx.currentTime);
  } catch (e) {}
}

async function toggleCallSpeaker() {
  isCallSpeakerOn = !isCallSpeakerOn;
  const speakerBtn = document.getElementById('toggleCallSpeakerBtn');
  if (speakerBtn) {
    speakerBtn.classList.toggle('active', isCallSpeakerOn);
    speakerBtn.setAttribute('aria-label', isCallSpeakerOn ? 'إيقاف مكبر الصوت' : 'مكبر الصوت');
    speakerBtn.title = isCallSpeakerOn ? 'إيقاف مكبر الصوت' : 'مكبر الصوت';
  }

  const remoteAudioEl = document.getElementById('remoteCallAudio');
  if (remoteAudioEl && typeof remoteAudioEl.setSinkId === 'function') {
    try {
      let targetSinkId = '';
      if (isCallSpeakerOn && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter(d => d.kind === 'audiooutput');
        const speakerDev = outputs.find(d => /speaker|external|default/i.test(d.label || ''));
        if (speakerDev) targetSinkId = speakerDev.deviceId;
      }
      await remoteAudioEl.setSinkId(targetSinkId);
    } catch (e) {}
  }

  if (remoteVoiceStream) {
    if (isCallSpeakerOn) {
      applySpeakerGainBoost(remoteVoiceStream, 1.8);
    } else if (remoteAudioGainNode && audioCtx) {
      try {
        remoteAudioGainNode.gain.setValueAtTime(1.0, audioCtx.currentTime);
      } catch (e) {}
    }
  }
}

function createCallPeerConnection(peerPhone) {
  const pc = new RTCPeerConnection(CALL_RTC_CONFIG);

  if (localVoiceStream) {
    localVoiceStream.getAudioTracks().forEach(track => {
      track.enabled = !isCallMuted;
      pc.addTrack(track, localVoiceStream);
    });
  }

  pc.onicecandidate = event => {
    if (event.candidate && currentUser && peerPhone) {
      sendCallSignal('ice-candidate', {
        from: normalizePhone(currentUser.phone),
        to: normalizePhone(peerPhone),
        candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
      });
    }
  };

  pc.ontrack = event => {
    const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
    remoteVoiceStream = stream;
    attachRemoteStreamToAudio(remoteVoiceStream);
    if (event.track) {
      event.track.onunmute = () => {
        attachRemoteStreamToAudio(remoteVoiceStream);
      };
    }
  };

  pc.onconnectionstatechange = () => {
    if (!activePeerConnection) return;
    const state = activePeerConnection.connectionState;
    if (state === 'connected') {
      clearIceDisconnectGraceTimer();
      clearCallTimeoutTimer();
      startCallDurationTimer();
    } else if (state === 'failed' || state === 'closed') {
      cleanupCallState();
    }
  };

  pc.oniceconnectionstatechange = () => {
    if (!activePeerConnection) return;
    const iceState = activePeerConnection.iceConnectionState;
    if (iceState === 'connected' || iceState === 'completed') {
      clearIceDisconnectGraceTimer();
      clearCallTimeoutTimer();
      startCallDurationTimer();
      return;
    }

    const handleTerminalNetworkDrop = () => {
      const targetPhone = activeCallPeerPhone;
      if (targetPhone && !hasLoggedCurrentCall) {
        if (callStartedAt) {
          const duration = formatCallDuration(Math.floor((Date.now() - callStartedAt) / 1000));
          logVoiceCallEvent(targetPhone, `📞 مكالمة صوتية (${duration})`);
        } else if (isCallInitiator) {
          logVoiceCallEvent(targetPhone, '📵 مكالمة صوتية فائتة');
        }
      }
      cleanupCallState();
      showCopyToast('انقطع الاتصال بالشبكة');
    };

    if (iceState === 'failed') {
      clearIceDisconnectGraceTimer();
      handleTerminalNetworkDrop();
    } else if (iceState === 'disconnected') {
      clearIceDisconnectGraceTimer();
      iceDisconnectGraceTimer = setTimeout(() => {
        if (
          activePeerConnection &&
          (activePeerConnection.iceConnectionState === 'disconnected' ||
            activePeerConnection.iceConnectionState === 'failed')
        ) {
          handleTerminalNetworkDrop();
        }
      }, 5000);
    }
  };

  return pc;
}

async function flushPendingIceCandidates() {
  if (!activePeerConnection || !activePeerConnection.remoteDescription) return;
  while (pendingIceCandidates.length > 0) {
    const candidate = pendingIceCandidates.shift();
    try {
      await activePeerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (e) {}
  }
}

async function initCallSignaling() {
  if (!currentUser) return;

  if (callSignalingChannel) {
    await supabaseClient.removeChannel(callSignalingChannel);
    callSignalingChannel = null;
  }

  const myPhone = normalizePhone(currentUser.phone);

  callSignalingChannel = supabaseClient
    .channel('voice-calls-signaling', {
      config: {
        broadcast: { self: false, ack: true }
      }
    })
    .on('broadcast', { event: 'call-offer' }, ({ payload }) => {
      if (!currentUser || !payload) return;
      if (normalizePhone(payload.to) !== normalizePhone(currentUser.phone)) return;
      if (normalizePhone(payload.from) === normalizePhone(currentUser.phone)) return;
      handleIncomingCallOffer(payload);
    })
    .on('broadcast', { event: 'call-offer-request' }, ({ payload }) => {
      const offer = outgoingCallOffer;
      const connection = activePeerConnection;
      if (!payload || !offer || Date.now() >= offer.expiresAt) return;
      if (payload.callId !== offer.callId ||
          normalizePhone(payload.from) !== offer.to || normalizePhone(payload.to) !== offer.from) return;
      if (connection?.signalingState !== 'have-local-offer' || !connection.localDescription) return;

      // The current local description includes ICE candidates gathered while the callee was offline.
      const { type, sdp } = connection.localDescription;
      sendCallSignal('call-offer', { ...offer, sdp: { type, sdp } });
    })
    .on('broadcast', { event: 'call-answer' }, async ({ payload }) => {
      if (!currentUser || !payload) return;
      if (normalizePhone(payload.to) !== normalizePhone(currentUser.phone)) return;
      if (!activePeerConnection || normalizePhone(payload.from) !== normalizePhone(activeCallPeerPhone)) return;

      clearCallTimeoutTimer();
      try {
        await activePeerConnection.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingIceCandidates();
        const statusEl = document.getElementById('callStatusText');
        if (statusEl && !callDurationTimer) {
          statusEl.textContent = 'جاري تثبيت الاتصال...';
        }
      } catch (e) {
        cleanupCallState();
      }
    })
    .on('broadcast', { event: 'ice-candidate' }, async ({ payload }) => {
      if (!currentUser || !payload || !payload.candidate) return;
      if (normalizePhone(payload.to) !== normalizePhone(currentUser.phone)) return;
      if (normalizePhone(payload.from) !== normalizePhone(activeCallPeerPhone)) return;

      if (activePeerConnection && activePeerConnection.remoteDescription) {
        try {
          await activePeerConnection.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch (e) {}
      } else {
        pendingIceCandidates.push(payload.candidate);
      }
    })
    .on('broadcast', { event: 'call-reject' }, ({ payload }) => {
      if (!currentUser || !payload) return;
      if (normalizePhone(payload.to) !== normalizePhone(currentUser.phone)) return;
      if (normalizePhone(payload.from) !== normalizePhone(activeCallPeerPhone)) return;

      const reason = payload.reason;
      const targetPhone = activeCallPeerPhone;
      if (isCallInitiator && !hasLoggedCurrentCall && targetPhone) {
        logVoiceCallEvent(targetPhone, '📵 مكالمة صوتية فائتة');
      }
      cleanupCallState();
      showCopyToast(reason === 'busy' ? 'الطرف الآخر مشغول في مكالمة أخرى' : 'تم رفض المكالمة');
    })
    .on('broadcast', { event: 'call-end' }, ({ payload }) => {
      if (!currentUser || !payload) return;
      if (normalizePhone(payload.to) !== normalizePhone(currentUser.phone)) return;
      if (normalizePhone(payload.from) !== normalizePhone(activeCallPeerPhone)) return;

      cleanupCallState();
      showCopyToast('انتهت المكالمة');
    });

  await new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = setTimeout(finish, 5000);

    callSignalingChannel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer);
        requestIncomingCallOffer();
        finish();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn('[Calls] signaling channel status for', myPhone, ':', status);
        clearTimeout(timer);
        finish();
      }
    });
  });
}

function handleIncomingCallOffer(payload) {
  if (isLoggingOut || payload.sdp?.type !== 'offer' || typeof payload.sdp.sdp !== 'string') return;
  if (payload.expiresAt && Date.now() >= payload.expiresAt) return;
  if (payload.callId && payload.callId === activeVoiceCallId) return;
  if (payload.callId && payload.callId === pendingIncomingCallPush?.callId) clearIncomingCallPush();
  if (
    activePeerConnection &&
    (activePeerConnection.connectionState === 'closed' || activePeerConnection.connectionState === 'failed')
  ) {
    cleanupCallState();
  }

  if (activePeerConnection !== null || activeCallPeerPhone !== null || pendingIncomingOffer !== null) {
    sendCallSignal('call-reject', {
      from: currentUser.phone,
      to: payload.from,
      reason: 'busy'
    });
    return;
  }

  pendingIncomingOffer = payload;
  activeVoiceCallId = payload.callId || null;
  activeCallPeerPhone = payload.from;
  pendingIceCandidates = [];
  isCallInitiator = false;
  hasLoggedCurrentCall = false;

  const { member, name } = getCallPeerInfo(payload.from);
  const avatarEl = document.getElementById('incomingCallAvatar');
  const nameEl = document.getElementById('incomingCallName');
  const modalEl = document.getElementById('incomingCallModal');

  if (avatarEl) avatarEl.innerHTML = renderAvatarInnerHtml(member, name);
  if (nameEl) nameEl.textContent = name;
  if (modalEl) {
    modalEl.classList.add('open');
    modalEl.style.setProperty('display', 'flex', 'important');
    modalEl.style.zIndex = '9999';
  }

  try {
    startRingtoneLoop();
  } catch (e) {}

  if (typeof startTitleFlash === 'function') {
    startTitleFlash('مكالمة واردة...');
  }

  if (document.hidden) {
    scheduleNativeLocalNotification(
      `مكالمة صوتية واردة من ${name}`,
      'مكالمة صوتية واردة...',
      { id: 9001 }
    );
  }

  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      incomingCallNotification = new Notification(`مكالمة صوتية واردة من ${name}`, {
        body: 'مكالمة صوتية واردة...',
        tag: 'incoming-voice-call'
      });
      incomingCallNotification.onclick = () => {
        window.focus();
      };
    } catch (e) {}
  }

  clearCallTimeoutTimer();
  callTimeoutTimer = setTimeout(() => {
    if (pendingIncomingOffer && activeCallPeerPhone === payload.from) {
      cleanupCallState();
    }
  }, payload.expiresAt ? payload.expiresAt - Date.now() : CALL_RING_TIMEOUT_MS);
}

async function startVoiceCall() {
  if (!currentUser || !activeTargetId || activeTargetId === 'GROUP') return;
  if (activePeerConnection || activeCallPeerPhone || pendingIncomingOffer) return;
  const senderPhone = normalizePhone(currentUser.phone);
  const senderName = currentUser.name;
  const targetPhone = normalizePhone(activeTargetId);

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    openConfirmModal('المتصفح لا يدعم المكالمات الصوتية.', () => {});
    return;
  }

  unlockCallAudioPlayback();
  requestCallWakeLock();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    if (isLoggingOut || normalizePhone(currentUser?.phone) !== senderPhone || activeCallPeerPhone) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    localVoiceStream = stream;
  } catch (err) {
    openConfirmModal('تعذر الوصول إلى الميكروفون. يرجى السماح بالصلاحية من المتصفح.', () => {});
    return;
  }

  activeCallPeerPhone = targetPhone;
  pendingIceCandidates = [];
  isCallMuted = false;
  isCallInitiator = true;
  hasLoggedCurrentCall = false;

  const { member, name } = getCallPeerInfo(activeCallPeerPhone);
  const avatarEl = document.getElementById('activeCallAvatar');
  const nameEl = document.getElementById('activeCallName');
  const statusEl = document.getElementById('callStatusText');
  const muteBtn = document.getElementById('toggleCallMuteBtn');
  const overlayEl = document.getElementById('activeCallOverlay');

  if (avatarEl) avatarEl.innerHTML = renderAvatarInnerHtml(member, name);
  if (nameEl) nameEl.textContent = name;
  if (statusEl) statusEl.textContent = 'جاري الاتصال...';
  if (muteBtn) muteBtn.classList.remove('muted');
  if (overlayEl) overlayEl.classList.add('open');
  setupCallMediaSession(name);

  let connection;
  try {
    connection = createCallPeerConnection(targetPhone);
    activePeerConnection = connection;
    const offer = await connection.createOffer();
    if (activePeerConnection !== connection) return;
    await connection.setLocalDescription(offer);
    if (activePeerConnection !== connection) return;

    const callId = crypto.randomUUID();
    const expiresAt = Date.now() + CALL_RING_TIMEOUT_MS;
    activeVoiceCallId = callId;
    outgoingCallOffer = {
      callId,
      expiresAt,
      from: senderPhone,
      to: targetPhone,
      sdp: { type: offer.type, sdp: offer.sdp }
    };
    sendCallSignal('call-offer', outgoingCallOffer);

    sendPushNotification({
      recipientPhones: [targetPhone],
      title: `مكالمة صوتية واردة من ${senderName}`,
      body: 'اضغط للرد على المكالمة الصوتية',
      data: {
        type: 'incoming_call',
        callerPhone: senderPhone,
        to: targetPhone,
        target: senderPhone,
        callId,
        expiresAt
      }
    });

    clearCallTimeoutTimer();
    callTimeoutTimer = setTimeout(() => {
      if (activePeerConnection && !callDurationTimer) {
        const targetPhone = activeCallPeerPhone;
        if (targetPhone) {
          if (!hasLoggedCurrentCall) {
            logVoiceCallEvent(targetPhone, '📵 مكالمة صوتية فائتة');
          }
          sendCallSignal('call-end', { from: currentUser.phone, to: targetPhone });
        }
        cleanupCallState();
        showCopyToast('لم يتم الرد على المكالمة');
      }
    }, CALL_RING_TIMEOUT_MS);
  } catch (err) {
    if (connection && activePeerConnection !== connection) return;
    cleanupCallState();
    openConfirmModal('تعذر بدء المكالمة الصوتية. يرجى المحاولة مجدداً.', () => {});
  }
}

async function acceptIncomingCall() {
  if (!currentUser || !pendingIncomingOffer) return;

  const offerPayload = pendingIncomingOffer;
  if (offerPayload.expiresAt && Date.now() >= offerPayload.expiresAt) {
    cleanupCallState();
    showCopyToast('انتهت المكالمة الواردة');
    return;
  }
  const peerPhone = offerPayload.from;
  stopRingtoneLoop();
  clearCallTimeoutTimer();

  const modalEl = document.getElementById('incomingCallModal');
  if (modalEl) {
    modalEl.classList.remove('open');
    modalEl.style.removeProperty('display');
  }
  if (typeof stopTitleFlash === 'function') stopTitleFlash();
  if (incomingCallNotification) {
    try {
      incomingCallNotification.close();
    } catch (e) {}
    incomingCallNotification = null;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    sendCallSignal('call-reject', { from: currentUser.phone, to: peerPhone, reason: 'unsupported' });
    cleanupCallState();
    openConfirmModal('المتصفح لا يدعم المكالمات الصوتية.', () => {});
    return;
  }

  unlockCallAudioPlayback();
  requestCallWakeLock();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    if (pendingIncomingOffer !== offerPayload || isLoggingOut ||
        (offerPayload.expiresAt && Date.now() >= offerPayload.expiresAt)) {
      stream.getTracks().forEach(track => track.stop());
      if (pendingIncomingOffer === offerPayload) cleanupCallState();
      return;
    }
    localVoiceStream = stream;
  } catch (err) {
    if (pendingIncomingOffer !== offerPayload) return;
    sendCallSignal('call-reject', { from: currentUser.phone, to: peerPhone, reason: 'mic-denied' });
    cleanupCallState();
    openConfirmModal('تعذر الوصول إلى الميكروفون. يرجى السماح بالصلاحية من المتصفح.', () => {});
    return;
  }

  pendingIncomingOffer = null;
  activeCallPeerPhone = peerPhone;
  isCallMuted = false;

  const { member, name } = getCallPeerInfo(peerPhone);
  const avatarEl = document.getElementById('activeCallAvatar');
  const nameEl = document.getElementById('activeCallName');
  const statusEl = document.getElementById('callStatusText');
  const muteBtn = document.getElementById('toggleCallMuteBtn');
  const overlayEl = document.getElementById('activeCallOverlay');

  if (avatarEl) avatarEl.innerHTML = renderAvatarInnerHtml(member, name);
  if (nameEl) nameEl.textContent = name;
  if (statusEl) statusEl.textContent = 'جاري الاتصال...';
  if (muteBtn) muteBtn.classList.remove('muted');
  if (overlayEl) overlayEl.classList.add('open');
  setupCallMediaSession(name);

  try {
    activePeerConnection = createCallPeerConnection(peerPhone);
    await activePeerConnection.setRemoteDescription(new RTCSessionDescription(offerPayload.sdp));
    await flushPendingIceCandidates();

    const answer = await activePeerConnection.createAnswer();
    await activePeerConnection.setLocalDescription(answer);

    sendCallSignal('call-answer', {
      from: normalizePhone(currentUser.phone),
      to: normalizePhone(peerPhone),
      sdp: { type: answer.type, sdp: answer.sdp }
    });
  } catch (err) {
    sendCallSignal('call-end', { from: currentUser.phone, to: peerPhone });
    cleanupCallState();
    openConfirmModal('تعذر إتمام الاتصال الصوتي.', () => {});
  }
}

function rejectIncomingCall() {
  if (currentUser && activeCallPeerPhone) {
    sendCallSignal('call-reject', {
      from: currentUser.phone,
      to: activeCallPeerPhone,
      reason: 'rejected'
    });
  }
  cleanupCallState();
}

function endCurrentCall() {
  if (currentUser && activeCallPeerPhone) {
    if (!hasLoggedCurrentCall) {
      if (callStartedAt) {
        const duration = formatCallDuration(Math.floor((Date.now() - callStartedAt) / 1000));
        logVoiceCallEvent(activeCallPeerPhone, `📞 مكالمة صوتية (${duration})`);
      } else if (isCallInitiator) {
        logVoiceCallEvent(activeCallPeerPhone, '📵 مكالمة صوتية فائتة');
      }
    }
    sendCallSignal('call-end', {
      from: currentUser.phone,
      to: activeCallPeerPhone
    });
  }
  cleanupCallState();
}

function toggleCallMute() {
  isCallMuted = !isCallMuted;
  if (localVoiceStream) {
    localVoiceStream.getAudioTracks().forEach(track => {
      track.enabled = !isCallMuted;
    });
  }

  const muteBtn = document.getElementById('toggleCallMuteBtn');
  if (muteBtn) {
    muteBtn.classList.toggle('muted', isCallMuted);
    muteBtn.setAttribute('aria-label', isCallMuted ? 'إلغاء كتم الميكروفون' : 'كتم الميكروفون');
    muteBtn.title = isCallMuted ? 'إلغاء الكتم' : 'كتم الصوت';
  }
}

function cleanupCallState() {
  stopRingtoneLoop();
  clearCallTimeoutTimer();
  clearIceDisconnectGraceTimer();
  releaseCallWakeLock();
  clearCallMediaSession();

  if (callDurationTimer) {
    clearInterval(callDurationTimer);
    callDurationTimer = null;
  }
  callStartedAt = null;

  if (localVoiceStream) {
    localVoiceStream.getTracks().forEach(track => track.stop());
    localVoiceStream = null;
  }

  if (remoteVoiceStream) {
    remoteVoiceStream.getTracks().forEach(track => track.stop());
    remoteVoiceStream = null;
  }

  const remoteAudioEl = document.getElementById('remoteCallAudio');
  if (remoteAudioEl) {
    remoteAudioEl.onpause = null;
    remoteAudioEl.srcObject = null;
  }

  if (activePeerConnection) {
    activePeerConnection.ontrack = null;
    activePeerConnection.onicecandidate = null;
    activePeerConnection.onconnectionstatechange = null;
    activePeerConnection.oniceconnectionstatechange = null;
    try {
      activePeerConnection.close();
    } catch (e) {}
    activePeerConnection = null;
  }

  activeCallPeerPhone = null;
  activeVoiceCallId = null;
  outgoingCallOffer = null;
  pendingIncomingOffer = null;
  pendingIceCandidates = [];
  isCallMuted = false;
  isCallSpeakerOn = false;
  isCallInitiator = false;
  hasLoggedCurrentCall = false;

  if (remoteAudioSourceNode) {
    try {
      remoteAudioSourceNode.disconnect();
    } catch (e) {}
    remoteAudioSourceNode = null;
  }
  if (remoteAudioGainNode) {
    try {
      remoteAudioGainNode.disconnect();
    } catch (e) {}
    remoteAudioGainNode = null;
  }
  remoteAudioGainStreamId = null;

  const incomingModal = document.getElementById('incomingCallModal');
  const activeOverlay = document.getElementById('activeCallOverlay');
  const minBar = document.getElementById('minimizedCallBar');
  const minTimerEl = document.getElementById('minimizedCallTimer');
  const muteBtn = document.getElementById('toggleCallMuteBtn');
  const speakerBtn = document.getElementById('toggleCallSpeakerBtn');
  const statusEl = document.getElementById('callStatusText');

  if (incomingModal) {
    incomingModal.classList.remove('open');
    incomingModal.style.removeProperty('display');
  }
  if (activeOverlay) activeOverlay.classList.remove('open');
  if (minBar) minBar.style.display = 'none';
  if (minTimerEl) minTimerEl.textContent = '00:00';
  if (typeof stopTitleFlash === 'function') stopTitleFlash();
  if (incomingCallNotification) {
    try {
      incomingCallNotification.close();
    } catch (e) {}
    incomingCallNotification = null;
  }
  if (muteBtn) {
    muteBtn.classList.remove('muted');
    muteBtn.setAttribute('aria-label', 'كتم الميكروفون');
    muteBtn.title = 'كتم الصوت';
  }
  if (speakerBtn) {
    speakerBtn.classList.remove('active');
    speakerBtn.setAttribute('aria-label', 'مكبر الصوت');
    speakerBtn.title = 'مكبر الصوت';
  }
  if (statusEl) statusEl.textContent = 'جاري الاتصال...';
}

function minimizeActiveCall() {
  if (!activeCallPeerPhone && !activePeerConnection) return;
  const activeOverlay = document.getElementById('activeCallOverlay');
  const minBar = document.getElementById('minimizedCallBar');
  const minNameEl = document.getElementById('minimizedCallPeerName');
  const minTimerEl = document.getElementById('minimizedCallTimer');
  const statusEl = document.getElementById('callStatusText');

  if (activeOverlay) activeOverlay.classList.remove('open');
  if (minNameEl && activeCallPeerPhone) {
    const { name } = getCallPeerInfo(activeCallPeerPhone);
    minNameEl.textContent = name;
  }
  if (minTimerEl) {
    if (callStartedAt) {
      minTimerEl.textContent = formatCallDuration(Math.floor((Date.now() - callStartedAt) / 1000));
    } else if (statusEl) {
      minTimerEl.textContent = statusEl.textContent || 'جاري الاتصال...';
    }
  }
  if (minBar) minBar.style.display = 'flex';
}

function expandActiveCall() {
  if (!activeCallPeerPhone && !activePeerConnection) return;
  const activeOverlay = document.getElementById('activeCallOverlay');
  const minBar = document.getElementById('minimizedCallBar');
  if (minBar) minBar.style.display = 'none';
  if (activeOverlay) activeOverlay.classList.add('open');
}

window.addEventListener('beforeunload', endCurrentCall);

Object.assign(window, {
  initCallSignaling,
  startVoiceCall,
  acceptIncomingCall,
  rejectIncomingCall,
  endCurrentCall,
  toggleCallMute,
  toggleCallSpeaker,
  cleanupCallState,
  minimizeActiveCall,
  expandActiveCall
});
