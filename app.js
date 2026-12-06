// Opcional: coloca aquí tu endpoint de Make / n8n / Formspree para envío automático JSON por POST.
// Si se deja vacío, al cerrar la llamada se prepara el correo dirigido únicamente a los correos del equipo.
const PP_MINUTA_WEBHOOK_URL = "";

const params = new URLSearchParams(window.location.search);
const roomInput = document.getElementById("roomInput");
const teamNameLabel = document.getElementById("teamNameLabel");
const teamEmailsLabel = document.getElementById("teamEmailsLabel");
const teamEmailsInput = document.getElementById("teamEmailsInput");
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
const currentUser = (params.get("usuario") || "Integrante").trim();
const initialEmails = (params.get("correos") || "").trim();

roomInput.value = initialRoom;
teamNameLabel.textContent = teamName;
teamEmailsInput.value = initialEmails;
teamEmailsLabel.textContent = initialEmails || "Sin correos en URL";

let rawCamStream = null;
let canvasStream = null;
let screenStream = null;
let camEnabled = true;
let micEnabled = true;
let blurEnabled = false;
let handRaised = false;
let blurAnimId = null;
let reactionTimeout = null;

function getTeamEmailsList() {
  return (teamEmailsInput.value || "")
    .split(",")
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

function updateLabels() {
  const handTxt = handRaised ? " • ✋ Mano levantada" : "";
  const blurTxt = blurEnabled ? " • Fondo opacado" : "";
  if (screenStream) {
    localLabel.textContent = `${currentUser} • Compartiendo pantalla${handTxt}`;
  } else if (!rawCamStream || !camEnabled) {
    localLabel.textContent = `${currentUser} (Cámara apagada)${handTxt}`;
  } else {
    localLabel.textContent = `${currentUser} (En vivo)${blurTxt}${handTxt}`;
  }
}

function updateButtonsUI() {
  toggleCamBtn.textContent = camEnabled ? "📷 Cámara: ON" : "📷 Cámara: OFF";
  toggleMicBtn.textContent = micEnabled ? "🎙️ Micrófono: ON" : "🔇 Micrófono: OFF";
  toggleBlurBtn.textContent = blurEnabled ? "🌫️ Opacar fondo: ON" : "🌫️ Opacar fondo: OFF";
  shareScreenBtn.textContent = screenStream ? "🖥️ Dejar de compartir" : "🖥️ Compartir pantalla";
  raiseHandBtn.textContent = handRaised ? "✋ Bajar mano" : "✋ Levantar mano";
  updateLabels();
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
  if (!rawCamStream) return;

  const ctx = blurCanvas.getContext("2d");
  const w = localVideo.videoWidth || 1280;
  const h = localVideo.videoHeight || 720;
  blurCanvas.width = w;
  blurCanvas.height = h;

  function renderFrame() {
    if (!blurEnabled || !rawCamStream || screenStream) {
      return;
    }
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    // Capa de fondo opacada y desenfocada detrás de la cámara
    ctx.filter = "blur(14px) brightness(0.68)";
    ctx.drawImage(localVideo, 0, 0, w, h);
    ctx.restore();

    // Recorte central nítido para simular enfoque en el usuario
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

async function startMedia() {
  if (rawCamStream) {
    updateButtonsUI();
    return rawCamStream;
  }
  rawCamStream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: true,
  });
  camEnabled = true;
  micEnabled = true;
  localVideo.srcObject = rawCamStream;
  if (blurEnabled && !screenStream) {
    startBlurLoop();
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

function appendChatMessage(author, text) {
  const item = document.createElement("div");
  item.className = "pp-chat-msg";
  item.innerHTML = `<strong>${author}:</strong> <span>${text}</span>`;
  chatMessages.appendChild(item);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function enviarMinutaAlEquipo() {
  const correosEquipo = getTeamEmailsList();
  const sala = (roomInput.value || initialRoom).trim();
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
    `Minuta [${teamName} • ${sala}]: ${titulo}`
  )}&body=${encodeURIComponent(cuerpoTexto)}`;
  minutaStatus.textContent = `Minuta lista para enviar solo a: ${correosEquipo.join(", ")}`;
  window.location.href = mailtoUrl;
}

joinBtn.addEventListener("click", async () => {
  const code = (roomInput.value || "PP-EQUIPO-INTERNO").trim();
  roomInput.value = code;
  try {
    await startMedia();
    updateButtonsUI();
  } catch (err) {
    alert("No se pudo acceder a cámara/micrófono: " + err.message);
  }
});

copyLinkBtn.addEventListener("click", async () => {
  const code = (roomInput.value || "PP-EQUIPO-INTERNO").trim();
  const url = new URL(window.location.href);
  url.searchParams.set("sala", code);
  try {
    await navigator.clipboard.writeText(url.toString());
    copyLinkBtn.textContent = "✅ Copiado";
    setTimeout(() => {
      copyLinkBtn.textContent = "Copiar enlace";
    }, 1500);
  } catch (err) {
    prompt("Copia este enlace:", url.toString());
  }
});

toggleCamBtn.addEventListener("click", async () => {
  try {
    const stream = await startMedia();
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return;
    camEnabled = !camEnabled;
    videoTrack.enabled = camEnabled;
    if (!camEnabled) {
      stopBlurLoop();
      localVideo.srcObject = rawCamStream;
    } else if (blurEnabled && !screenStream) {
      startBlurLoop();
    }
    updateButtonsUI();
  } catch (err) {
    alert("Error al cambiar cámara: " + err.message);
  }
});

toggleMicBtn.addEventListener("click", async () => {
  try {
    const stream = await startMedia();
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    micEnabled = !micEnabled;
    audioTrack.enabled = micEnabled;
    updateButtonsUI();
  } catch (err) {
    alert("Error al cambiar micrófono: " + err.message);
  }
});

toggleBlurBtn.addEventListener("click", async () => {
  blurEnabled = !blurEnabled;
  if (blurEnabled) {
    try {
      await startMedia();
      if (camEnabled && !screenStream) {
        startBlurLoop();
      }
    } catch (err) {
      blurEnabled = false;
      alert("Activa la cámara para opacar el fondo: " + err.message);
    }
  } else {
    stopBlurLoop();
    if (rawCamStream && !screenStream) {
      localVideo.srcObject = rawCamStream;
    }
  }
  updateButtonsUI();
});

shareScreenBtn.addEventListener("click", async () => {
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
    if (rawCamStream) {
      if (blurEnabled && camEnabled) {
        startBlurLoop();
      } else {
        localVideo.srcObject = rawCamStream;
      }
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
      if (rawCamStream) {
        if (blurEnabled && camEnabled) {
          startBlurLoop();
        } else {
          localVideo.srcObject = rawCamStream;
        }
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
    appendChatMessage(currentUser, "✋ Levantó la mano");
  }
  updateButtonsUI();
});

document.querySelectorAll(".emoji-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const em = btn.getAttribute("data-emoji") || "👍";
    showReaction(em, currentUser);
  });
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const txt = (chatInput.value || "").trim();
  if (!txt) return;
  appendChatMessage(currentUser, txt);
  chatInput.value = "";
});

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
  handRaised = false;
  updateButtonsUI();
  localLabel.textContent = "Llamada finalizada (Desconectado)";
  await enviarMinutaAlEquipo();
});

updateButtonsUI();