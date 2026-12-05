const params = new URLSearchParams(window.location.search);
const roomInput = document.getElementById("roomInput");
const activeRoomLabel = document.getElementById("activeRoomLabel");
const localVideo = document.getElementById("localVideo");
const localLabel = document.getElementById("localLabel");

const joinBtn = document.getElementById("joinBtn");
const copyLinkBtn = document.getElementById("copyLinkBtn");
const toggleCamBtn = document.getElementById("toggleCamBtn");
const toggleMicBtn = document.getElementById("toggleMicBtn");
const shareScreenBtn = document.getElementById("shareScreenBtn");
const hangupBtn = document.getElementById("hangupBtn");

const initialRoom = (params.get("sala") || "PP-EQUIPO-INTERNO").trim();
roomInput.value = initialRoom;
activeRoomLabel.textContent = initialRoom;

let localStream = null;
let screenStream = null;
let camEnabled = true;
let micEnabled = true;

function updateButtonsUI() {
  toggleCamBtn.textContent = camEnabled ? "📷 Cámara: ON" : "📷 Cámara: OFF";
  toggleMicBtn.textContent = micEnabled ? "🎙️ Micrófono: ON" : "🔇 Micrófono: OFF";
  shareScreenBtn.textContent = screenStream ? "🖥️ Dejar de compartir" : "🖥️ Compartir pantalla";
}

async function startMedia() {
  if (localStream) {
    updateButtonsUI();
    return localStream;
  }
  localStream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: true,
  });
  camEnabled = true;
  micEnabled = true;
  localVideo.srcObject = localStream;
  localLabel.textContent = `Tú • Sala ${roomInput.value.trim() || "PP-EQUIPO-INTERNO"}`;
  updateButtonsUI();
  return localStream;
}

joinBtn.addEventListener("click", async () => {
  const code = (roomInput.value || "PP-EQUIPO-INTERNO").trim();
  roomInput.value = code;
  activeRoomLabel.textContent = code;

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("sala", code);
  window.history.replaceState({}, "", nextUrl);

  try {
    await startMedia();
    localLabel.textContent = `Tú (En vivo) • Sala ${code}`;
    joinBtn.textContent = "✅ En sala";
    setTimeout(() => {
      joinBtn.textContent = "Entrar a sala";
    }, 1500);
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
    if (!screenStream) {
      localLabel.textContent = camEnabled ? "Tú (En vivo)" : "Tú (Cámara apagada)";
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

shareScreenBtn.addEventListener("click", async () => {
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
    if (localStream) {
      localVideo.srcObject = localStream;
      localLabel.textContent = camEnabled ? "Tú (En vivo)" : "Tú (Cámara apagada)";
    }
    updateButtonsUI();
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    localVideo.srcObject = screenStream;
    localLabel.textContent = "Compartiendo pantalla";
    updateButtonsUI();

    screenStream.getVideoTracks()[0].onended = () => {
      screenStream = null;
      if (localStream) {
        localVideo.srcObject = localStream;
        localLabel.textContent = camEnabled ? "Tú (En vivo)" : "Tú (Cámara apagada)";
      }
      updateButtonsUI();
    };
  } catch (err) {
    console.warn("Pantalla no compartida:", err);
  }
});

hangupBtn.addEventListener("click", () => {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  localVideo.srcObject = null;
  localLabel.textContent = "Llamada finalizada (Desconectado)";
  updateButtonsUI();
});

updateButtonsUI();