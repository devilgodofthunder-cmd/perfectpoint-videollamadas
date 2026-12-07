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

const initialRoom = (params.get("sala") || params.get("s") || "PP-EQUIPO-INTERNO").trim();
const teamName = (params.get("equipo") || "Equipo Interno").trim();
const brandName = (params.get("marca") || "Point Grid").trim();
const currentUser = (params.get("usuario") || "Integrante").trim();
const initialEmails = (params.get("correos") || "").trim();
const initialIntegrantesParam = (params.get("integrantes") || "").trim();

roomInput.value = initialRoom;
teamNameLabel.textContent = teamName;
brandNameLabel.textContent = brandName;
teamEmailsInput.value = initialEmails;

const clientId = `cli-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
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
let sockets = [];
let reconnectTimer = null;
const seenEventIds = new Set();
const remotePeers = new Map(); // clientId -> { clientId, user, status, lastSeen }

const RELAY_URLS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

function getActiveRoomCode() {
  return (roomInput.value || initialRoom || "PP-EQUIPO-INTERNO").trim();
}

function getRoomTopicTag() {
  const clean = getActiveRoomCode().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return `pp-sala-${clean || "equipo"}`;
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

function getPresenceMapKey() {
  return `pp_room_presence_${encodeURIComponent(getActiveRoomCode())}`;
}

function getChatStorageKey() {
  return `pp_room_chat_${encodeURIComponent(getActiveRoomCode())}`;
}

function readLocalPresenceMap() {
  try {
    const raw = localStorage.getItem(getPresenceMapKey());
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeLocalPresenceStatus(statusText) {
  const map = readLocalPresenceMap();
  map[clientId] = {
    clientId,
    user: currentUser,
    status: statusText,
    ts: Date.now(),
  };
  try {
    localStorage.setItem(getPresenceMapKey(), JSON.stringify(map));
  } catch (_) {}
  renderParticipantsBars();
}

function renderParticipantsBars() {
  const now = Date.now();
  const activePeers = [];
  const lobbyPeers = [];

  remotePeers.forEach((peer, pid) => {
    if (pid === clientId) return;
    if ((now - (peer.lastSeen || 0)) > 60000) return;
    if (peer.status === "left") return;
    if (peer.status === "in_room") {
      activePeers.push(peer.user || "Integrante");
    } else {
      lobbyPeers.push(`${peer.user || "Integrante"} (antesala)`);
    }
  });

  const localMap = readLocalPresenceMap();
  Object.values(localMap).forEach((entry) => {
    if (!entry || entry.clientId === clientId) return;
    if ((now - (entry.ts || 0)) > 60000) return;
    if (entry.status === "left") return;
    const name = entry.user || "Integrante";
    if (entry.status === "in_room" && !activePeers.includes(name)) {
      activePeers.push(name);
    } else if (entry.status !== "in_room" && !lobbyPeers.includes(`${name} (antesala)`)) {
      lobbyPeers.push(`${name} (antesala)`);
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

function saveChatHistoryItem(msgObj) {
  try {
    const raw = localStorage.getItem(getChatStorageKey());
    const arr = raw ? JSON.parse(raw) : [];
    const safeArr = Array.isArray(arr) ? arr : [];
    if (!safeArr.some((m) => m && m.id === msgObj.id)) {
      safeArr.push(msgObj);
      localStorage.setItem(getChatStorageKey(), JSON.stringify(safeArr.slice(-120)));
    }
  } catch (_) {}
}

function sendOverRelays(eventObj) {
  const topic = getRoomTopicTag();
  const payloadStr = JSON.stringify({
    __pp_room_event: true,
    topic,
    ...eventObj,
  });
  const createdAt = Math.floor(Date.now() / 1000);
  const nostrEvent = JSON.stringify([
    "EVENT",
    {
      id: `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`.padEnd(64, "0").slice(0, 64),
      pubkey: "0".repeat(64),
      created_at: createdAt,
      kind: 1,
      tags: [["t", topic]],
      content: payloadStr,
      sig: "0".repeat(128),
    },
  ]);

  sockets.forEach((ws) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(nostrEvent);
      } catch (_) {}
    }
  });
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

  if (eventObj.type === "chat") {
    saveChatHistoryItem(eventObj);
  }

  try {
    localStorage.setItem(`pp_room_bus_${encodeURIComponent(eventObj.room)}`, JSON.stringify(eventObj));
  } catch (_) {}

  if (channel) {
    try {
      channel.postMessage(eventObj);
    } catch (_) {}
  }

  sendOverRelays(eventObj);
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
      (ev.type === "chat" || ev.type === "reaction" ? "in_room" : prev.status || "in_room");
    remotePeers.set(ev.clientId, {
      clientId: ev.clientId,
      user: ev.sender || ev.author || prev.user || "Integrante",
      status: inferredStatus,
      lastSeen: Date.now(),
    });
    renderParticipantsBars();
  }

  if (ev.type === "chat") {
    saveChatHistoryItem(ev);
    renderChatItem(ev.author || ev.sender || "Integrante", ev.text || "");
  } else if (ev.type === "reaction") {
    showReaction(ev.emoji || "👍", ev.author || ev.sender || "Integrante");
  } else if (ev.type === "presence") {
    renderParticipantsBars();
  }
}

function connectRelays(topic) {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  sockets.forEach((ws) => {
    try {
      ws.onclose = null;
      ws.close();
    } catch (_) {}
  });
  sockets = [];

  const sinceTs = Math.floor((Date.now() - 3600000) / 1000);
  const subId = `sub-${Math.random().toString(36).slice(2, 8)}`;

  RELAY_URLS.forEach((url) => {
    try {
      const ws = new WebSocket(url);
      sockets.push(ws);

      ws.onopen = () => {
        try {
          ws.send(JSON.stringify(["REQ", subId, { kinds: [1], "#t": [topic], since: sinceTs }]));
        } catch (_) {}
        publishRoomEvent({
          type: "presence",
          status: inRoom ? "in_room" : "lobby",
        });
      };

      ws.onmessage = (msgEvent) => {
        try {
          const frame = JSON.parse(msgEvent.data);
          if (!Array.isArray(frame) || frame[0] !== "EVENT" || !frame[2]) return;
          const inner = JSON.parse(frame[2].content || "{}");
          if (!inner || !inner.__pp_room_event) return;
          if (inner.topic && inner.topic !== topic) return;
          handleIncomingRoomEvent(inner);
        } catch (_) {}
      };

      ws.onclose = () => {
        if (!reconnectTimer) {
          reconnectTimer = setTimeout(() => connectRelays(getRoomTopicTag()), 5000);
        }
      };
    } catch (_) {}
  });
}

function initRoomSync() {
  if (channel) {
    try {
      channel.close();
    } catch (_) {}
  }

  remotePeers.clear();
  const roomCode = getActiveRoomCode();
  chatMessages.innerHTML = "";
  try {
    const raw = localStorage.getItem(getChatStorageKey());
    const hist = raw ? JSON.parse(raw) : [];
    if (Array.isArray(hist)) {
      hist.forEach((m) => {
        if (m && m.id) seenEventIds.add(m.id);
        renderChatItem(m.author || m.sender || "Integrante", m.text || "");
      });
    }
  } catch (_) {}

  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel(`pp_sala_${roomCode}`);
    channel.onmessage = (e) => handleIncomingRoomEvent(e.data);
  }

  window.addEventListener("storage", (e) => {
    if (!e.key) return;
    if (e.key === `pp_room_bus_${encodeURIComponent(getActiveRoomCode())}` && e.newValue) {
      try {
        handleIncomingRoomEvent(JSON.parse(e.newValue));
      } catch (_) {}
    } else if (e.key === getPresenceMapKey()) {
      renderParticipantsBars();
    }
  });

  connectRelays(getRoomTopicTag());
  writeLocalPresenceStatus(inRoom ? "in_room" : "lobby");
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
  writeLocalPresenceStatus("in_room");
  publishRoomEvent({ type: "presence", status: "in_room" });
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
  const shortInviteUrl = `${baseOriginUrl}?s=${encodeURIComponent(code)}`;

  let finalLink = shortInviteUrl;
  try {
    const resp = await fetch(
      `https://tinyurl.com/api-create.php?url=${encodeURIComponent(shortInviteUrl)}`
    );
    if (resp.ok) {
      const tiny = (await resp.text()).trim();
      if (/^https?:\/\//i.test(tiny)) {
        finalLink = tiny;
      }
    }
  } catch (_) {
    finalLink = shortInviteUrl;
  }

  const invitationText = `PERFECT POINT - Point Grid\n${finalLink}`;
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
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    stopBlurLoop();
    localVideo.srcObject = screenStream;
    updateButtonsUI();

    screenStream.getVideoTracks()[0].onended = () => {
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
  writeLocalPresenceStatus("left");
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
  writeLocalPresenceStatus(inRoom ? "in_room" : "lobby");
  publishRoomEvent({ type: "presence", status: inRoom ? "in_room" : "lobby" });
  renderParticipantsBars();
}, 8000);