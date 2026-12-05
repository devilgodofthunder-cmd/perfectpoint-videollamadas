const params = new URLSearchParams(window.location.search);
const roomInput = document.getElementById("roomInput");
const activeRoomLabel = document.getElementById("activeRoomLabel");
const localVideo = document.getElementById("localVideo");
const localLabel = document.getElementById("localLabel");

const initialRoom = (params.get("sala") || "PP-EQUIPO-INTERNO").trim();
roomInput.value = initialRoom;
activeRoomLabel.textContent = initialRoom;

let localStream = null;
let screenStream = null;
let camEnabled = true;
let micEnabled = true;

async function startMedia() {
  if (localStream) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: true,
  });
  localVideo.srcObject = localStream;
  localLabel.textContent = "Tú (En vivo)";
  return localStream;
}

document.getElementById("joinBtn").addEventListener("click", async () => {
  const code = (roomInput.value || "PP-EQUIPO-INTERNO").trim();
  activeRoomLabel.textContent = code;
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("sala", code);
  window.history.replaceState({}, "", nextUrl);

  try {
    await startMedia();
  } catch (err) {
    alert("No se pudo acceder a cámara/micrófono: " + err.message);
  }
});

document.getElementById("copyLinkBtn").addEventListener("click", async () => {
  const code = (roomInput.value || "PP-EQUIPO-INTERNO").trim();
  const url = new URL(window.location.href);
  url.searchParams.set("sala", code);
  await navigator.clipboard.writeText(url.toString());
  alert("Enlace de sala copiado: " + url.toString());
});

document.getElementById("toggleCamBtn").addEventListener("click", async () => {
  const stream = await startMedia();
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) return;
  camEnabled = !camEnabled;
  videoTrack.enabled = camEnabled;
  localLabel.textContent = camEnabled ? "Tú (En vivo)" : "Tú (Cámara apagada)";
});

document.getElementById("toggleMicBtn").addEventListener("click", async () => {
  const stream = await startMedia();
  const audioTrack = stream.getAudioTracks()[0];
  if (!audioTrack) return;
  micEnabled = !micEnabled;
  audioTrack.enabled = micEnabled;
});

document.getElementById("shareScreenBtn").addEventListener("click", async () => {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    localVideo.srcObject = screenStream;
    localLabel.textContent = "Compartiendo pantalla";
    screenStream.getVideoTracks()[0].onended = () => {
      if (localStream) {
        localVideo.srcObject = localStream;
        localLabel.textContent = "Tú (En vivo)";
      }
    };
  } catch (err) {
    console.warn("Pantalla no compartida:", err);
  }
});

document.getElementById("hangupBtn").addEventListener("click", () => {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  localVideo.srcObject = null;
  localLabel.textContent = "Desconectado";
});