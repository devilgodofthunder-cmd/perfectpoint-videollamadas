// Opcional: coloca aquí tu endpoint de Make / n8n / Formspree para envío automático JSON por POST.
// Si se deja vacío, al cerrar la llamada se prepara el correo dirigido únicamente a los correos del equipo.
const PP_MINUTA_WEBHOOK_URL = "";

const params = new URLSearchParams(window.location.search);
const roomInput = document.getElementById("roomInput");
const stageBadge = document.getElementById("stageBadge");
const teamNameLabel = document.getElementById("teamNameLabel");
const brandNameLabel = document.getElementById("brandNameLabel");
const teamEmailsLabel = document.getElementById("teamEmailsLabel");
const teamEmailsInput = document.getElementById("teamEmailsInput");
const connectedMembersBar = document.getElementById("connectedMembersBar");
const pendingMembersBar = document.getElementById("pendingMembersBar");
const localVideo = document.getElementById("localVideo");
const blurCanvas = document.getElementById("blurCanvas");
const remoteVideosGrid = document.getElementById("remoteVideosGrid");
const pipCamBox = document.getElementById("pipCamBox");
const pipCamVideo = document.getElementById("pipCamVideo");
const pipCamTag = document.getElementById("pipCamTag");
const localLabel = document.getElementById("localLabel");
const reactionBanner = document.getElementById("reactionBanner");

const minutaTitulo = document.getElementById("minutaTitulo");
const minutaNotas = document.getElementById("minutaNotas");
const minutaPendientes = document.getElementById("minutaPendientes");
const minutaStatus = document.getElementById("minutaStatus");

const chatMessages = document.getElementById("chatMessages");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");

const joinBtn = document.getElementById("joinBtn");
const copyLinkBtn = document.getElementById("copyLinkBtn");
const toggleCamBtn = document.getElementById("toggleCamBtn");
const toggleMicBtn = document.getElementById("toggleMicBtn");
const toggleBlurBtn = document.getElementById("toggleBlurBtn");
const shareScreenBtn = document.getElementById("shareScreenBtn");
const raiseHandBtn = document.getElementById("raiseHandBtn");
const hangupBtn = document.getElementById("hangupBtn");

const initialRoom = (params.get("sala") || params.get("s") || params.get("r") || "PP-EQUIPO-INTERNO").trim();
const teamName = (params.get("equipo") || "Equipo Interno").trim();
const brandName = (params.get("marca") || "Point Grid").trim();
const currentUser = (params.get("usuario") || "Integrante").trim();
const initialEmails = (params.get("correos") || "").trim();
const initialIntegrantesParam = (params.get("integrantes") || "").trim();

roomInput.value = initialRoom;
teamNameLabel.textContent = teamName;
brandNameLabel.textContent = brandName;
teamEmailsInput.value = initialEmails;

const clientId = `pp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
let inRoom = false;
let rawCamStream = null;
let canvasStream = null;
let screenStream = null;
let camEnabled = false;
let micEnabled = false;
let blurEnabled = false;
let handRaised = false;
let blurAnimId = null;
let reactionTimeout = null;
let channel = null;
let mqttSocket = null;
let mqttPingTimer = null;
let mqttReconnectTimer = null;
const seenEventIds = new Set();
const remotePeers = new Map(); // clientId -> { clientId, user, status, lastSeen }
const peerConnections = new Map(); // peerId -> { pc, stream, name, makingOffer, ignoreOffer }

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

try {
  Object.keys(localStorage).forEach((k) => {
    if (k.startsWith("pp_room_chat_") || k.startsWith("pp_room_bus_")) {
      localStorage.removeItem(k);
    }
  });
} catch (_) {}

function getActiveRoomCode() {
  return (roomInput.value || initialRoom || "PP-EQUIPO-INTERNO").trim();
}

function getMqttTopic() {
  const clean = getActiveRoomCode().toLowerCase().replace(/[^a-z0-9_-]/g, "") || "equipo";
  return `perfectpoint/videollamadas/sala/${clean}`;
}

function getTeamEmailsList() {
  const raw = `${initialEmails},${teamEmailsInput.value || ""}`;
  const seen = new Set();
  const list = [];
  raw.split(",").forEach((e) => {
    const clean = e.trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      const low = clean.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        list.push(clean);
      }
    }
  });
  return list;
}

function syncEmailsDisplay() {
  const emails = getTeamEmailsList();
  const display = emails.length ? emails.join(", ") : (teamEmailsInput.value || "").trim() || "Sin correos en URL";
  teamEmailsLabel.textContent = display;
}

function getExpectedNamedMembers() {
  const list = [];
  const addName = (n) => {
    const clean = String(n || "").trim();
    if (!clean || clean.includes("@")) return;
    if (!list.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      list.push(clean);
    }
  };

  addName(currentUser);
  if (initialIntegrantesParam) {
    initialIntegrantesParam.split(",").forEach(addName);
  }
  return list;
}

function renderParticipantsBars() {
  const now = Date.now();
  const activePeers = [];
  const lobbyPeers = [];

  remotePeers.forEach((peer, pid) => {
    if (pid === clientId) return;
    if ((now - (peer.lastSeen || 0)) > 120000) return;
    if (peer.status === "left") return;
    if (peer.status === "in_room") {
      activePeers.push(peer.user || "Integrante");
    } else {
      lobbyPeers.push(`${peer.user || "Integrante"} (antesala)`);
    }
  });

  const othersInRoom = activePeers.filter((n) => n.toLowerCase() !== currentUser.toLowerCase());
  if (inRoom) {
    connectedMembersBar.textContent = othersInRoom.length
      ? `Conectados en sala: Tú (${currentUser}) y ${othersInRoom.join(", ")}`
      : `Conectados en sala: Solo tú (${currentUser})`;
  } else {
    connectedMembersBar.textContent = othersInRoom.length
      ? `En sala ahora: ${othersInRoom.join(", ")} (Tú aún estás en antesala)`
      : `En sala ahora: Nadie aún (Tú estás en antesala)`;
  }

  const expected = getExpectedNamedMembers();
  const pendingList = [...lobbyPeers];
  expected.forEach((person) => {
    const isMe = person.toLowerCase() === currentUser.toLowerCase();
    const isInRoom =
      (isMe && inRoom) ||
      activePeers.some((p) => p.toLowerCase() === person.toLowerCase());
    const alreadyInLobby = pendingList.some((p) => p.toLowerCase().startsWith(person.toLowerCase()));
    if (!isInRoom && !alreadyInLobby) {
      if (isMe && !inRoom) {
        pendingList.unshift(`${person} (en antesala)`);
      } else {
        pendingList.push(person);
      }
    }
  });

  pendingMembersBar.textContent = pendingList.length
    ? `Pendientes por entrar: ${pendingList.join(", ")}`
    : `Pendientes por entrar: Ninguno`;
}

function getOutgoingStream() {
  if (screenStream && screenStream.getVideoTracks().length) {
    const out = new MediaStream();
    screenStream.getVideoTracks().forEach((t) => out.addTrack(t));
    if (rawCamStream && micEnabled) {
      rawCamStream.getAudioTracks().forEach((t) => out.addTrack(t));
    }
    return out;
  }
  if (rawCamStream && (camEnabled || micEnabled)) {
    const out = new MediaStream();
    if (camEnabled) {
      const src = canvasStream || rawCamStream;
      src.getVideoTracks().forEach((t) => {
        if (t.enabled) out.addTrack(t);
      });
    }
    if (micEnabled) {
      rawCamStream.getAudioTracks().forEach((t) => {
        if (t.enabled) out.addTrack(t);
      });
    }
    return out;
  }
  return null;
}

function renderRemoteVideoCard(peerId, userName, stream) {
  if (!remoteVideosGrid) return;
  const cardId = `remote-card-${peerId}`;
  let card = document.getElementById(cardId);
  if (!card) {
    card = document.createElement("div");
    card.id = cardId;
    card.className = "pp-remote-card";
    const vid = document.createElement("video");
    vid.autoplay = true;
    vid.playsinline = true;
    const lbl = document.createElement("div");
    lbl.className = "pp-remote-label";
    card.appendChild(vid);
    card.appendChild(lbl);
    remoteVideosGrid.appendChild(card);
  }
  const vid = card.querySelector("video");
  const lbl = card.querySelector(".pp-remote-label");
  if (vid && stream && vid.srcObject !== stream) {
    vid.srcObject = stream;
  }
  if (lbl) {
    lbl.textContent = `${userName || "Integrante"} (En vivo)`;
  }
}

function removeRemoteVideoCard(peerId) {
  const card = document.getElementById(`remote-card-${peerId}`);
  if (card) card.remove();
}

function createOrGetPeerConnection(peerId, peerName = "Integrante") {
  if (!peerId || peerId === clientId) return null;
  if (peerConnections.has(peerId)) {
    const entry = peerConnections.get(peerId);
    if (peerName) entry.name = peerName;
    return entry;
  }

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const remoteStream = new MediaStream();
  const entry = {
    pc,
    stream: remoteStream,
    name: peerName,
    makingOffer: false,
    ignoreOffer: false,
  };
  peerConnections.set(peerId, entry);

  const outStream = getOutgoingStream();
  if (outStream) {
    outStream.getTracks().forEach((track) => {
      pc.addTrack(track, outStream);
    });
  }

  pc.ontrack = (ev) => {
    if (ev.streams && ev.streams[0]) {
      entry.stream = ev.streams[0];
      renderRemoteVideoCard(peerId, entry.name, entry.stream);
    } else if (ev.track) {
      remoteStream.addTrack(ev.track);
      renderRemoteVideoCard(peerId, entry.name, remoteStream);
    }
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      publishRoomEvent({
        type: "webrtc_ice",
        targetId: peerId,
        candidate: ev.candidate,
      });
    }
  };

  pc.onnegotiationneeded = async () => {
    try {
      entry.makingOffer = true;
      const offer = await pc.createOffer();
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      publishRoomEvent({
        type: "webrtc_offer",
        targetId: peerId,
        sdp: pc.localDescription,
      });
    } catch (_) {
    } finally {
      entry.makingOffer = false;
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed" || pc.connectionState === "disconnected") {
      removeRemoteVideoCard(peerId);
    }
  };

  return entry;
}

async function syncTracksToAllPeers() {
  const outStream = getOutgoingStream();
  for (const [peerId, entry] of peerConnections.entries()) {
    const { pc } = entry;
    const senders = pc.getSenders();
    senders.forEach((s) => {
      try {
        pc.removeTrack(s);
      } catch (_) {}
    });
    if (outStream) {
      outStream.getTracks().forEach((track) => {
        try {
          pc.addTrack(track, outStream);
        } catch (_) {}
      });
    }
    try {
      entry.makingOffer = true;
      const offer = await pc.createOffer();
      if (pc.signalingState === "stable") {
        await pc.setLocalDescription(offer);
        publishRoomEvent({
          type: "webrtc_offer",
          targetId: peerId,
          sdp: pc.localDescription,
        });
      }
    } catch (_) {
    } finally {
      entry.makingOffer = false;
    }
  }
}

async function handleWebRtcSignal(ev) {
  if (!ev || ev.targetId !== clientId || !ev.clientId || ev.clientId === clientId) return;
  const senderName = ev.sender || "Integrante";
  const entry = createOrGetPeerConnection(ev.clientId, senderName);
  if (!entry) return;
  const { pc } = entry;
  const polite = clientId > ev.clientId;

  try {
    if (ev.type === "webrtc_offer" && ev.sdp) {
      const offerCollision = entry.makingOffer || pc.signalingState !== "stable";
      entry.ignoreOffer = !polite && offerCollision;
      if (entry.ignoreOffer) return;

      await pc.setRemoteDescription(new RTCSessionDescription(ev.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      publishRoomEvent({
        type: "webrtc_answer",
        targetId: ev.clientId,
        sdp: pc.localDescription,
      });
    } else if (ev.type === "webrtc_answer" && ev.sdp) {
      await pc.setRemoteDescription(new RTCSessionDescription(ev.sdp));
    } else if (ev.type === "webrtc_ice" && ev.candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(ev.candidate));
      } catch (_) {}
    }
  } catch (_) {}
}

function closeAllPeerConnections() {
  peerConnections.forEach((entry, pid) => {
    try {
      entry.pc.close();
    } catch (_) {}
    removeRemoteVideoCard(pid);
  });
  peerConnections.clear();
}

function updatePipCamera() {
  const showPip = Boolean(screenStream && rawCamStream && camEnabled);
  if (!pipCamBox || !pipCamVideo) return;
  if (showPip) {
    pipCamBox.style.display = "block";
    if (pipCamVideo.srcObject !== rawCamStream) {
      pipCamVideo.srcObject = rawCamStream;
    }
    if (pipCamTag) {
      pipCamTag.textContent = `${currentUser} (Cámara)`;
    }
  } else {
    pipCamBox.style.display = "none";
    pipCamVideo.srcObject = null;
  }
}

function enableDraggablePip() {
  if (!pipCamBox) return;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  pipCamBox.addEventListener("pointerdown", (e) => {
    dragging = true;
    pipCamBox.setPointerCapture(e.pointerId);
    const rect = pipCamBox.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    origLeft = rect.left;
    origTop = rect.top;
    pipCamBox.style.left = `${origLeft}px`;
    pipCamBox.style.top = `${origTop}px`;
    pipCamBox.style.right = "auto";
    pipCamBox.style.bottom = "auto";
  });

  pipCamBox.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const maxX = Math.max(8, window.innerWidth - pipCamBox.offsetWidth - 8);
    const maxY = Math.max(8, window.innerHeight - pipCamBox.offsetHeight - 8);
    const nextX = Math.min(maxX, Math.max(8, origLeft + dx));
    const nextY = Math.min(maxY, Math.max(8, origTop + dy));
    pipCamBox.style.left = `${nextX}px`;
    pipCamBox.style.top = `${nextY}px`;
  });

  const stopDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    try {
      pipCamBox.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };

  pipCamBox.addEventListener("pointerup", stopDrag);
  pipCamBox.addEventListener("pointercancel", stopDrag);
}

function updateLabels() {
  const handTxt = handRaised ? " • ✋ Mano levantada" : "";
  const blurTxt = blurEnabled ? " • Fondo opacado" : "";
  const stageTxt = inRoom ? "En sala" : "Antesala";

  if (stageBadge) {
    stageBadge.textContent = inRoom ? "PERFECT POINT • EN SALA" : "PERFECT POINT • ANTESALA";
  }
  if (joinBtn) {
    joinBtn.textContent = inRoom ? "En sala" : "Entrar a sala";
  }

  if (screenStream) {
    localLabel.textContent = `${currentUser} (${stageTxt}) • Compartiendo pantalla${handTxt}`;
  } else if (!rawCamStream || !camEnabled) {
    localLabel.textContent = `${currentUser} (${stageTxt} • Cámara apagada)${handTxt}`;
  } else {
    localLabel.textContent = `${currentUser} (${stageTxt} • En vivo)${blurTxt}${handTxt}`;
  }
  updatePipCamera();
}

function updateButtonsUI() {
  toggleCamBtn.textContent = camEnabled ? "📷 Cámara: ON" : "📷 Cámara: OFF";
  toggleMicBtn.textContent = micEnabled ? "🎙️ Micrófono: ON" : "🔇 Micrófono: OFF";
  toggleBlurBtn.textContent = blurEnabled ? "🌫️ Opacar fondo: ON" : "🌫️ Opacar fondo: OFF";
  shareScreenBtn.textContent = screenStream ? "🖥️ Dejar de compartir" : "🖥️ Compartir pantalla";
  raiseHandBtn.textContent = handRaised ? "✋ Bajar mano" : "✋ Levantar mano";
  updateLabels();
  renderParticipantsBars();
}

function stopBlurLoop() {
  if (blurAnimId) {
    cancelAnimationFrame(blurAnimId);
    blurAnimId = null;
  }
  if (canvasStream) {
    canvasStream.getTracks().forEach((t) => t.stop());
    canvasStream = null;
  }
}

function startBlurLoop() {
  stopBlurLoop();
  if (!rawCamStream || !camEnabled) return;

  const ctx = blurCanvas.getContext("2d");
  const w = localVideo.videoWidth || 1280;
  const h = localVideo.videoHeight || 720;
  blurCanvas.width = w;
  blurCanvas.height = h;

  function renderFrame() {
    if (!blurEnabled || !rawCamStream || !camEnabled || screenStream) {
      return;
    }
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.filter = "blur(14px) brightness(0.68)";
    ctx.drawImage(localVideo, 0, 0, w, h);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.48, w * 0.22, h * 0.36, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.filter = "none";
    ctx.drawImage(localVideo, 0, 0, w, h);
    ctx.restore();

    blurAnimId = requestAnimationFrame(renderFrame);
  }

  canvasStream = blurCanvas.captureStream(24);
  const combined = new MediaStream();
  canvasStream.getVideoTracks().forEach((t) => combined.addTrack(t));
  rawCamStream.getAudioTracks().forEach((t) => combined.addTrack(t));
  localVideo.srcObject = combined;
  renderFrame();
}

async function ensureMediaReady(wantCam = camEnabled, wantMic = micEnabled) {
  if (!wantCam && !wantMic) {
    updateButtonsUI();
    return null;
  }

  if (!rawCamStream) {
    rawCamStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
  }

  const videoTrack = rawCamStream.getVideoTracks()[0];
  const audioTrack = rawCamStream.getAudioTracks()[0];

  camEnabled = Boolean(wantCam && videoTrack);
  micEnabled = Boolean(wantMic && audioTrack);

  if (videoTrack) videoTrack.enabled = camEnabled;
  if (audioTrack) audioTrack.enabled = micEnabled;

  if (!screenStream) {
    if (camEnabled && blurEnabled) {
      startBlurLoop();
    } else {
      stopBlurLoop();
      localVideo.srcObject = camEnabled ? rawCamStream : null;
    }
  }

  updateButtonsUI();
  await syncTracksToAllPeers();
  return rawCamStream;
}

function showReaction(emojiText, authorText) {
  reactionBanner.textContent = `${authorText}: ${emojiText}`;
  reactionBanner.style.display = "block";
  if (reactionTimeout) clearTimeout(reactionTimeout);
  reactionTimeout = setTimeout(() => {
    reactionBanner.style.display = "none";
  }, 2200);
}

function renderChatItem(author, text) {
  const item = document.createElement("div");
  item.className = "pp-chat-msg";
  item.innerHTML = `<strong>${author}:</strong> <span>${text}</span>`;
  chatMessages.appendChild(item);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// --- Cliente MQTT ligero sobre WebSocket (sin dependencias externas) ---
function encodeMqttString(str) {
  const utf8 = new TextEncoder().encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function encodeRemainingLength(len) {
  const bytes = [];
  let x = len;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded = encoded | 128;
    bytes.push(encoded);
  } while (x > 0);
  return new Uint8Array(bytes);
}

function buildMqttConnectPacket(idStr) {
  const proto = encodeMqttString("MQTT");
  const level = new Uint8Array([4]);
  const flags = new Uint8Array([0x02]);
  const keepAlive = new Uint8Array([0x00, 0x3c]);
  const cid = encodeMqttString(idStr);
  const bodyLen = proto.length + level.length + flags.length + keepAlive.length + cid.length;
  const rem = encodeRemainingLength(bodyLen);
  const pkt = new Uint8Array(1 + rem.length + bodyLen);
  pkt[0] = 0x10;
  pkt.set(rem, 1);
  let offset = 1 + rem.length;
  [proto, level, flags, keepAlive, cid].forEach((part) => {
    pkt.set(part, offset);
    offset += part.length;
  });
  return pkt;
}

function buildMqttSubscribePacket(topicStr, packetId = 1) {
  const topicEnc = encodeMqttString(topicStr);
  const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const qos = new Uint8Array([0x00]);
  const bodyLen = pid.length + topicEnc.length + qos.length;
  const rem = encodeRemainingLength(bodyLen);
  const pkt = new Uint8Array(1 + rem.length + bodyLen);
  pkt[0] = 0x82;
  pkt.set(rem, 1);
  let offset = 1 + rem.length;
  [pid, topicEnc, qos].forEach((part) => {
    pkt.set(part, offset);
    offset += part.length;
  });
  return pkt;
}

function buildMqttPublishPacket(topicStr, payloadStr) {
  const topicEnc = encodeMqttString(topicStr);
  const payloadBytes = new TextEncoder().encode(payloadStr);
  const bodyLen = topicEnc.length + payloadBytes.length;
  const rem = encodeRemainingLength(bodyLen);
  const pkt = new Uint8Array(1 + rem.length + bodyLen);
  pkt[0] = 0x30;
  pkt.set(rem, 1);
  let offset = 1 + rem.length;
  pkt.set(topicEnc, offset);
  offset += topicEnc.length;
  pkt.set(payloadBytes, offset);
  return pkt;
}

function parseMqttPublishPayloads(buf) {
  const bytes = new Uint8Array(buf);
  const results = [];
  let i = 0;
  while (i < bytes.length) {
    const type = bytes[i] & 0xf0;
    i += 1;
    let remLen = 0;
    let multiplier = 1;
    while (i < bytes.length) {
      const b = bytes[i++];
      remLen += (b & 127) * multiplier;
      if ((b & 128) === 0) break;
      multiplier *= 128;
    }
    const endIdx = Math.min(bytes.length, i + remLen);
    if (type === 0x30 && i + 2 <= endIdx) {
      const topicLen = (bytes[i] << 8) | bytes[i + 1];
      const payloadStart = i + 2 + topicLen;
      if (payloadStart <= endIdx) {
        const text = new TextDecoder().decode(bytes.slice(payloadStart, endIdx));
        results.push(text);
      }
    }
    i = endIdx;
  }
  return results;
}

function sendOverMqtt(eventObj) {
  if (!mqttSocket || mqttSocket.readyState !== WebSocket.OPEN) return;
  try {
    const pkt = buildMqttPublishPacket(getMqttTopic(), JSON.stringify(eventObj));
    mqttSocket.send(pkt);
  } catch (_) {}
}

function publishRoomEvent(payload) {
  const eventObj = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    clientId,
    room: getActiveRoomCode(),
    sender: currentUser,
    status: inRoom ? "in_room" : "lobby",
    ts: Date.now(),
    ...payload,
  };
  seenEventIds.add(eventObj.id);

  if (channel) {
    try {
      channel.postMessage(eventObj);
    } catch (_) {}
  }

  sendOverMqtt(eventObj);
}

function handleIncomingRoomEvent(ev) {
  if (!ev || typeof ev !== "object") return;
  if (ev.room && ev.room !== getActiveRoomCode()) return;
  if (ev.id && seenEventIds.has(ev.id)) return;
  if (ev.id) seenEventIds.add(ev.id);

  if (ev.clientId && ev.clientId !== clientId) {
    const prev = remotePeers.get(ev.clientId) || {};
    const inferredStatus =
      ev.status ||
      (ev.type === "chat" || ev.type === "reaction" || ev.type?.startsWith("webrtc_") ? "in_room" : prev.status || "in_room");
    const peerName = ev.sender || ev.author || prev.user || "Integrante";
    remotePeers.set(ev.clientId, {
      clientId: ev.clientId,
      user: peerName,
      status: inferredStatus,
      lastSeen: Date.now(),
    });
    if (inferredStatus === "in_room" && inRoom) {
      createOrGetPeerConnection(ev.clientId, peerName);
    }
    renderParticipantsBars();
  }

  if (ev.type === "chat") {
    renderChatItem(ev.author || ev.sender || "Integrante", ev.text || "");
  } else if (ev.type === "reaction") {
    showReaction(ev.emoji || "👍", ev.author || ev.sender || "Integrante");
  } else if (ev.type === "presence") {
    if (ev.status === "left" && ev.clientId) {
      remotePeers.delete(ev.clientId);
      const existing = peerConnections.get(ev.clientId);
      if (existing) {
        try {
          existing.pc.close();
        } catch (_) {}
        peerConnections.delete(ev.clientId);
      }
      removeRemoteVideoCard(ev.clientId);
    }
    renderParticipantsBars();
  } else if (ev.type && ev.type.startsWith("webrtc_")) {
    handleWebRtcSignal(ev);
  }
}

function connectMqttBroker() {
  if (mqttReconnectTimer) {
    clearTimeout(mqttReconnectTimer);
    mqttReconnectTimer = null;
  }
  if (mqttPingTimer) {
    clearInterval(mqttPingTimer);
    mqttPingTimer = null;
  }
  if (mqttSocket) {
    try {
      mqttSocket.onclose = null;
      mqttSocket.close();
    } catch (_) {}
    mqttSocket = null;
  }

  const topic = getMqttTopic();
  try {
    const ws = new WebSocket("wss://broker.emqx.io:8084/mqtt", ["mqtt"]);
    ws.binaryType = "arraybuffer";
    mqttSocket = ws;

    ws.onopen = () => {
      ws.send(buildMqttConnectPacket(clientId));
      ws.send(buildMqttSubscribePacket(topic, 1));
      publishRoomEvent({
        type: "presence",
        status: inRoom ? "in_room" : "lobby",
      });
      mqttPingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(new Uint8Array([0xc0, 0x00]));
        }
      }, 25000);
    };

    ws.onmessage = (msgEvent) => {
      if (!(msgEvent.data instanceof ArrayBuffer)) return;
      const payloads = parseMqttPublishPayloads(msgEvent.data);
      payloads.forEach((rawText) => {
        try {
          handleIncomingRoomEvent(JSON.parse(rawText));
        } catch (_) {}
      });
    };

    ws.onclose = () => {
      if (mqttPingTimer) {
        clearInterval(mqttPingTimer);
        mqttPingTimer = null;
      }
      if (!mqttReconnectTimer) {
        mqttReconnectTimer = setTimeout(() => connectMqttBroker(), 3000);
      }
    };
  } catch (_) {}
}

function initRoomSync() {
  if (channel) {
    try {
      channel.close();
    } catch (_) {}
  }

  closeAllPeerConnections();
  remotePeers.clear();
  chatMessages.innerHTML = "";
  const roomCode = getActiveRoomCode();

  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel(`pp_sala_${roomCode}`);
    channel.onmessage = (e) => handleIncomingRoomEvent(e.data);
  }

  connectMqttBroker();
  publishRoomEvent({ type: "presence", status: inRoom ? "in_room" : "lobby" });
}

async function enviarMinutaAlEquipo() {
  const correosEquipo = getTeamEmailsList();
  const sala = getActiveRoomCode();
  const titulo = (minutaTitulo.value || `Minuta - ${sala}`).trim();
  const notas = (minutaNotas.value || "").trim();
  const pendientes = (minutaPendientes.value || "").trim();

  if (!notas && !pendientes) {
    minutaStatus.textContent = "Llamada cerrada. No se redactaron notas de minuta.";
    return;
  }

  if (!correosEquipo.length) {
    minutaStatus.textContent = "Llamada cerrada. Agrega correos válidos del equipo para enviar la minuta.";
    return;
  }

  const cuerpoTexto = [
    `Equipo: ${teamName}`,
    `Marca: ${brandName}`,
    `Sala: ${sala}`,
    `Reunión: ${titulo}`,
    `Fecha: ${new Date().toLocaleString()}`,
    "",
    "Acuerdos y notas:",
    notas || "(Sin notas)",
    "",
    "Pendientes / Responsables:",
    pendientes || "(Sin pendientes)",
  ].join("\n");

  if (PP_MINUTA_WEBHOOK_URL) {
    try {
      await fetch(PP_MINUTA_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          equipo: teamName,
          marca: brandName,
          sala,
          titulo,
          destinatarios_equipo: correosEquipo,
          notas,
          pendientes,
          fecha: new Date().toISOString(),
        }),
      });
      minutaStatus.textContent = `Minuta enviada al equipo (${correosEquipo.join(", ")}).`;
      return;
    } catch (err) {
      minutaStatus.textContent = "Error al enviar por webhook; abriendo correo del equipo...";
    }
  }

  const mailtoUrl = `mailto:${encodeURIComponent(correosEquipo.join(","))}?subject=${encodeURIComponent(
    `Minuta [${brandName} • ${sala}]: ${titulo}`
  )}&body=${encodeURIComponent(cuerpoTexto)}`;
  minutaStatus.textContent = `Minuta lista para enviar a: ${correosEquipo.join(", ")}`;
  window.location.href = mailtoUrl;
}

joinBtn.addEventListener("click", async () => {
  const code = getActiveRoomCode();
  roomInput.value = code;
  inRoom = true;
  publishRoomEvent({ type: "presence", status: "in_room" });
  remotePeers.forEach((peer, pid) => {
    if (pid !== clientId && peer.status === "in_room") {
      createOrGetPeerConnection(pid, peer.user);
    }
  });
  if (camEnabled || micEnabled) {
    try {
      await ensureMediaReady(camEnabled, micEnabled);
    } catch (err) {
      alert("No se pudo acceder a cámara/micrófono: " + err.message);
    }
  }
  updateButtonsUI();
});

copyLinkBtn.addEventListener("click", async () => {
  const code = getActiveRoomCode();
  const baseOriginUrl = `${window.location.origin}${window.location.pathname}`;
  const shortLink = `${baseOriginUrl}?r=${encodeURIComponent(code)}`;
  const invitationText = `PERFECT POINT - Point Grid\n${shortLink}`;

  try {
    await navigator.clipboard.writeText(invitationText);
    copyLinkBtn.textContent = "✅ Copiado";
    setTimeout(() => {
      copyLinkBtn.textContent = "Copiar enlace";
    }, 1500);
  } catch (err) {
    prompt("Copia esta invitación:", invitationText);
  }
});

toggleCamBtn.addEventListener("click", async () => {
  try {
    const nextCam = !camEnabled;
    if (nextCam) {
      await ensureMediaReady(true, micEnabled);
    } else {
      camEnabled = false;
      stopBlurLoop();
      if (rawCamStream) {
        const videoTrack = rawCamStream.getVideoTracks()[0];
        if (videoTrack) videoTrack.enabled = false;
      }
      if (!screenStream) {
        localVideo.srcObject = null;
      }
      updateButtonsUI();
      await syncTracksToAllPeers();
    }
  } catch (err) {
    alert("Error al cambiar cámara: " + err.message);
  }
});

toggleMicBtn.addEventListener("click", async () => {
  try {
    const nextMic = !micEnabled;
    if (nextMic) {
      await ensureMediaReady(camEnabled, true);
    } else {
      micEnabled = false;
      if (rawCamStream) {
        const audioTrack = rawCamStream.getAudioTracks()[0];
        if (audioTrack) audioTrack.enabled = false;
      }
      updateButtonsUI();
      await syncTracksToAllPeers();
    }
  } catch (err) {
    alert("Error al cambiar micrófono: " + err.message);
  }
});

toggleBlurBtn.addEventListener("click", async () => {
  blurEnabled = !blurEnabled;
  if (blurEnabled) {
    try {
      await ensureMediaReady(true, micEnabled);
      if (camEnabled && !screenStream) {
        startBlurLoop();
      }
    } catch (err) {
      blurEnabled = false;
      alert("Activa la cámara para opacar el fondo: " + err.message);
    }
  } else {
    stopBlurLoop();
    if (rawCamStream && camEnabled && !screenStream) {
      localVideo.srcObject = rawCamStream;
    }
  }
  updateButtonsUI();
  await syncTracksToAllPeers();
});

shareScreenBtn.addEventListener("click", async () => {
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
    if (rawCamStream && camEnabled) {
      if (blurEnabled) {
        startBlurLoop();
      } else {
        localVideo.srcObject = rawCamStream;
      }
    } else {
      localVideo.srcObject = null;
    }
    updateButtonsUI();
    await syncTracksToAllPeers();
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    stopBlurLoop();
    localVideo.srcObject = screenStream;
    updateButtonsUI();
    await syncTracksToAllPeers();

    screenStream.getVideoTracks()[0].onended = async () => {
      screenStream = null;
      if (rawCamStream && camEnabled) {
        if (blurEnabled) {
          startBlurLoop();
        } else {
          localVideo.srcObject = rawCamStream;
        }
      } else {
        localVideo.srcObject = null;
      }
      updateButtonsUI();
      await syncTracksToAllPeers();
    };
  } catch (err) {
    console.warn("Pantalla no compartida:", err);
  }
});

raiseHandBtn.addEventListener("click", () => {
  handRaised = !handRaised;
  if (handRaised) {
    showReaction("✋ Mano levantada", currentUser);
    publishRoomEvent({ type: "reaction", emoji: "✋ Mano levantada", author: currentUser });
    renderChatItem(currentUser, "✋ Levantó la mano");
    publishRoomEvent({ type: "chat", author: currentUser, text: "✋ Levantó la mano" });
  }
  updateButtonsUI();
});

document.querySelectorAll(".emoji-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const em = btn.getAttribute("data-emoji") || "👍";
    showReaction(em, currentUser);
    publishRoomEvent({ type: "reaction", emoji: em, author: currentUser });
  });
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const txt = (chatInput.value || "").trim();
  if (!txt) return;
  renderChatItem(currentUser, txt);
  publishRoomEvent({ type: "chat", author: currentUser, text: txt });
  chatInput.value = "";
});

teamEmailsInput.addEventListener("input", syncEmailsDisplay);

hangupBtn.addEventListener("click", async () => {
  stopBlurLoop();
  closeAllPeerConnections();
  if (rawCamStream) {
    rawCamStream.getTracks().forEach((t) => t.stop());
    rawCamStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  localVideo.srcObject = null;
  camEnabled = false;
  micEnabled = false;
  handRaised = false;
  inRoom = false;
  publishRoomEvent({ type: "presence", status: "left" });
  updateButtonsUI();
  localLabel.textContent = "Llamada finalizada (Desconectado)";
  await enviarMinutaAlEquipo();
});

enableDraggablePip();
syncEmailsDisplay();
initRoomSync();
updateButtonsUI();

setInterval(() => {
  publishRoomEvent({ type: "presence", status: inRoom ? "in_room" : "lobby" });
  renderParticipantsBars();
}, 8000);