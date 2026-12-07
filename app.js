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
const pendingMembersBar = document.getElementById("pendingMembersBar");
const localVideo = document.getElementById("localVideo");
const blurCanvas = document.getElementById("blurCanvas");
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

const initialRoom = (params.get("sala") || "PP-EQUIPO-INTERNO").trim();
const teamName = (params.get("equipo") || "Equipo Interno").trim();
const brandName = (params.get("marca") || "PERFECT POINT").trim();
const currentUser = (params.get("usuario") || "Integrante").trim();
const initialEmails = (params.get("correos") || "").trim();
const initialIntegrantesParam = (params.get("integrantes") || "").trim();

roomInput.value = initialRoom;
teamNameLabel.textContent = teamName;
brandNameLabel.textContent = brandName;
teamEmailsInput.value = initialEmails;

let inRoom = false;
let rawCamStream = null;
let canvasStream = null;
let screenStream = null;
// Siempre apagados por defecto al entrar a la antesala para que el usuario decida encenderlos
let camEnabled = false;
let micEnabled = false;
let blurEnabled = false;
let handRaised = false;
let blurAnimId = null;
let reactionTimeout = null;
let channel = null;
const seenEventIds = new Set();

function getActiveRoomCode() {
  return (roomInput.value || initialRoom || "PP-EQUIPO-INTERNO").trim();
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

function getExpectedParticipants() {
  const list = [];
  const addName = (n) => {
    const clean = String(n || "").trim();
    if (clean && !list.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      list.push(clean);
    }
  };

  addName(currentUser);
  if (initialIntegrantesParam) {
    initialIntegrantesParam.split(",").forEach(addName);
  }
  getTeamEmailsList().forEach((em) => {
    const prefix = em.split("@")[0];
    if (prefix) addName(prefix);
  });
  return list;
}

function getPresenceMapKey() {
  return `pp_room_presence_${encodeURIComponent(getActiveRoomCode())}`;
}

function getChatStorageKey() {
  return `pp_room_chat_${encodeURIComponent(getActiveRoomCode())}`;
}

function readPresenceMap() {
  try {
    const raw = localStorage.getItem(getPresenceMapKey());
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writePresenceStatus(statusText) {
  const map = readPresenceMap();
  map[currentUser] = {
    user: currentUser,
    status: statusText,
    ts: Date.now(),
  };
  try {
    localStorage.setItem(getPresenceMapKey(), JSON.stringify(map));
  } catch (_) {}
  renderPendingMembers();
}

function renderPendingMembers() {
  const expected = getExpectedParticipants();
  const map = readPresenceMap();
  const now = Date.now();

  const joined = [];
  const pending = [];

  expected.forEach((person) => {
    const entry = map[person];
    const activeRecently = entry && entry.status === "in_room" && (now - (entry.ts || 0)) < 120000;
    if (activeRecently) {
      joined.push(person);
    } else if (person.toLowerCase() !== currentUser.toLowerCase()) {
      pending.push(person);
    } else if (!inRoom) {
      pending.push(`${person} (en antesala)`);
    }
  });

  const pendingTxt = pending.length ? pending.join(", ") : "Ninguno (todos los convocados entraron)";
  const joinedTxt = joined.length ? joined.join(", ") : "Nadie aún";
  pendingMembersBar.textContent = `Pendientes por entrar: ${pendingTxt} • En sala: ${joinedTxt}`;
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
}

function updateButtonsUI() {
  toggleCamBtn.textContent = camEnabled ? "📷 Cámara: ON" : "📷 Cámara: OFF";
  toggleMicBtn.textContent = micEnabled ? "🎙️ Micrófono: ON" : "🔇 Micrófono: OFF";
  toggleBlurBtn.textContent = blurEnabled ? "🌫️ Opacar fondo: ON" : "🌫️ Opacar fondo: OFF";
  shareScreenBtn.textContent = screenStream ? "🖥️ Dejar de compartir" : "🖥️ Compartir pantalla";
  raiseHandBtn.textContent = handRaised ? "✋ Bajar mano" : "✋ Levantar mano";
  updateLabels();
  renderPendingMembers();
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

function publishRoomEvent(payload) {
  const eventObj = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    room: getActiveRoomCode(),
    sender: currentUser,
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
}

function handleIncomingRoomEvent(ev) {
  if (!ev || typeof ev !== "object") return;
  if (ev.room && ev.room !== getActiveRoomCode()) return;
  if (ev.id && seenEventIds.has(ev.id)) return;
  if (ev.id) seenEventIds.add(ev.id);

  if (ev.type === "chat") {
    saveChatHistoryItem(ev);
    renderChatItem(ev.author || ev.sender || "Integrante", ev.text || "");
  } else if (ev.type === "reaction") {
    showReaction(ev.emoji || "👍", ev.author || ev.sender || "Integrante");
  } else if (ev.type === "presence") {
    renderPendingMembers();
  }
}

function initRoomSync() {
  if (channel) {
    try {
      channel.close();
    } catch (_) {}
  }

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
      renderPendingMembers();
    }
  });

  writePresenceStatus(inRoom ? "in_room" : "lobby");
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
  initRoomSync();
  writePresenceStatus("in_room");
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
  const emailsList = getTeamEmailsList();
  const baseOriginUrl = `${window.location.origin}${window.location.pathname}`;
  const shareUrl = new URL(baseOriginUrl);
  shareUrl.searchParams.set("sala", code);
  shareUrl.searchParams.set("equipo", teamName);
  shareUrl.searchParams.set("marca", brandName);
  if (emailsList.length) {
    shareUrl.searchParams.set("correos", emailsList.join(","));
  }

  const invitationText = `Invitación a reunión en PERFECT POINT con ${brandName}\n${shareUrl.toString()}`;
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
  writePresenceStatus("left");
  publishRoomEvent({ type: "presence", status: "left" });
  updateButtonsUI();
  localLabel.textContent = "Llamada finalizada (Desconectado)";
  await enviarMinutaAlEquipo();
});

syncEmailsDisplay();
initRoomSync();
updateButtonsUI();
setInterval(renderPendingMembers, 10000);