import { createGozieCharacter } from "./gozie-character-model.js";

const byId = id => document.getElementById(id);
const overlay = byId("liveCharacterOverlay");
const canvasHost = byId("liveCharacterCanvas");
const openButton = byId("liveChatButton");
const exitButton = byId("liveCharacterExit");
const settingsButton = byId("liveCharacterSettingsButton");
const settingsPanel = byId("liveCharacterSettingsPanel");
const settingsClose = byId("liveCharacterSettingsClose");
const captionsButton = byId("liveCharacterCaptions");
const captionPanel = byId("liveCharacterCaption");
const micButton = byId("liveCharacterMic");
const speakerButton = byId("liveCharacterSpeaker");
const voiceSelect = byId("liveCharacterVoiceSelect");
const notice = byId("liveCharacterNotice");

let THREE = null;
let renderer = null;
let scene = null;
let camera = null;
let character = null;
let animationFrame = 0;
let resizeObserver = null;
let opened = false;
let baseY = 0;
let noticeTimer = 0;
let motionState = "idle";
let motionStateStartedAt = 0;
let turnAnimation = null;
let dragPointerId = null;
let dragLastX = 0;
let liveHistoryEntry = false;
let voiceRecognition = null;
let voiceSessionActive = false;
let voiceMode = "off";
let voiceSpeakerMuted = false;
let voiceFinalParts = [];
let voiceInterimText = "";
let voiceSilenceTimer = 0;
let voiceTurnInFlight = false;
let voiceUtterance = null;
let voiceUtteranceResolve = null;
let voiceUtteranceToken = 0;
let selectedVoiceSpeaker = "luna";
let voiceAudioElement = null;
let voiceAudioContext = null;
let voiceAudioAnalyser = null;
let voiceAudioSource = null;
let voiceAudioSamples = null;
let voiceAudioObjectUrl = null;
let voiceSpeechEnergy = 0;
let fallbackSpeechStartedAt = 0;
let fallbackSpeechActive = false;
let pendingLiveAttachments = [];
let liveAttachmentKind = "files";

const LIVE_ATTACHMENT_LIMITS = { count: 4, singleBytes: 10 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 };
const LIVE_ATTACHMENT_TYPES = {
  photos: ["jpg","jpeg","png","webp","gif"],
  videos: ["mp4","webm","mov","m4v"],
  files: ["pdf","docx","xlsx","xlsm","xlsb","xls","csv","txt","md","html","htm","xml"],
  audio: ["mp3","wav","m4a","aac","ogg","webm","flac"]
};

const VOICE_STORAGE_KEY = "gozie_live_voice_v1";
const GOZIE_AI_VOICES = [
  ["angus","Angus"],["asteria","Asteria"],["arcas","Arcas"],["orion","Orion"],
  ["orpheus","Orpheus"],["athena","Athena"],["luna","Luna"],["zeus","Zeus"],
  ["perseus","Perseus"],["helios","Helios"],["hera","Hera"],["stella","Stella"]
];

const THEME_STORAGE_KEY = "gozie_theme_v1";
const ACCENT_STORAGE_KEY = "gozie_accent_v1";
const DEFAULT_ACCENT = "#ed8244";

loadVoicePreference();
voiceSelect?.addEventListener("change", () => setVoicePreference(voiceSelect.value));

function readSavedAppearance() {
  let savedTheme = "dark";
  let savedAccent = DEFAULT_ACCENT;
  try {
    const themeValue = localStorage.getItem(THEME_STORAGE_KEY);
    if (["light", "dark", "system"].includes(themeValue)) savedTheme = themeValue;
    const accentValue = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (/^#[0-9a-fA-F]{6}$/.test(accentValue || "")) savedAccent = accentValue;
  } catch (error) {
    console.warn("Gozie character could not read saved appearance settings:", error);
  }

  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? false;
  const effectiveTheme = savedTheme === "system"
    ? (systemDark ? "dark" : "light")
    : savedTheme;

  return { theme: effectiveTheme, accentColor: savedAccent };
}

function syncCharacterAppearance() {
  const appearance = readSavedAppearance();
  overlay?.setAttribute("data-character-theme", appearance.theme);
  overlay?.style.setProperty("--character-accent", appearance.accentColor);
  if (character) character.setPalette(appearance.theme, appearance.accentColor);
}

function watchAppearanceChanges() {
  if (typeof MutationObserver !== "undefined" && document.body && document.documentElement) {
    const appearanceObserver = new MutationObserver(() => syncCharacterAppearance());
    appearanceObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    appearanceObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  }

  window.addEventListener("storage", event => {
    if (!event.key || event.key === THEME_STORAGE_KEY || event.key === ACCENT_STORAGE_KEY) {
      syncCharacterAppearance();
    }
  });

  const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)");
  if (systemTheme) {
    const handleSystemThemeChange = () => {
      try {
        if (localStorage.getItem(THEME_STORAGE_KEY) === "system") syncCharacterAppearance();
      } catch (error) {
        console.warn("Gozie character could not check the system theme:", error);
      }
    };
    if (typeof systemTheme.addEventListener === "function") {
      systemTheme.addEventListener("change", handleSystemThemeChange);
    } else if (typeof systemTheme.addListener === "function") {
      systemTheme.addListener(handleSystemThemeChange);
    }
  }
}

function showNotice(message) {
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 3000);
}

function setOverlayState(isOpen) {
  opened = isOpen;
  if (!isOpen) stopLiveVoiceSession();
  overlay.classList.toggle("open", isOpen);
  overlay.setAttribute("aria-hidden", String(!isOpen));
  document.body.classList.toggle("live-character-active", isOpen);
  if (isOpen) {
    window.setTimeout(() => exitButton?.focus(), 50);
  } else {
    settingsPanel.hidden = true;
    settingsButton?.setAttribute("aria-expanded", "false");
    captionPanel.hidden = true;
    clearLiveAttachments();
    const liveAttachMenu = byId("liveCharacterAttachmentMenu");
    if (liveAttachMenu) liveAttachMenu.hidden = true;
    byId("liveCharacterAttach")?.setAttribute("aria-expanded", "false");
    captionsButton.setAttribute("aria-pressed", "false");
    captionsButton.setAttribute("aria-label", "Show captions");
    captionsButton.title = "Show captions";
    captionsButton.classList.remove("accent-active");
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    if (openButton) openButton.focus();
  }
}

function makeLights() {
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b4a8, 2.15));
  const key = new THREE.DirectionalLight(0xffffff, 3.1);
  key.position.set(-3.5, 6, 5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xb9d7ff, 1.25);
  fill.position.set(4, 2.5, 2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffe4a8, 1.4);
  rim.position.set(0.5, 4, -4);
  scene.add(rim);
}

async function initializeRenderer() {
  syncCharacterAppearance();
  if (renderer) {
    resizeRenderer();
    startAnimation();
    return;
  }
  showNotice("Loading Gozie…");
  if (!THREE) {
    const threeModuleUrl = "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
    THREE = await import(threeModuleUrl);
  }

  const width = Math.max(1, canvasHost.clientWidth);
  const height = Math.max(1, canvasHost.clientHeight);
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.setClearColor(0x000000, 0);
  canvasHost.replaceChildren(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 60);
  makeLights();

  const appearance = readSavedAppearance();
  character = createGozieCharacter(THREE, appearance);
  const bounds = new THREE.Box3().setFromObject(character.root);
  const size = bounds.getSize(new THREE.Vector3());
  baseY = -bounds.min.y;
  character.root.position.y = baseY;
  scene.add(character.root);
  syncCharacterAppearance();

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1.05, 48),
    new THREE.MeshBasicMaterial({ color: 0x8e9a9f, transparent: true, opacity: 0.15, depthWrite: false })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.012;
  floor.scale.set(1.25, 0.55, 1);
  scene.add(floor);

  const targetY = Math.max(1.35, size.y * 0.49);
  const distance = Math.max(6.8, size.y / (2 * Math.tan(THREE.MathUtils.degToRad(16))) * 1.12);
  camera.position.set(0, targetY + 0.02, distance);
  camera.lookAt(0, targetY, 0);
  camera.updateProjectionMatrix();

  resizeObserver = new ResizeObserver(resizeRenderer);
  resizeObserver.observe(canvasHost);
  startAnimation();
  notice.hidden = true;
}

function resizeRenderer() {
  if (!renderer || !camera || !canvasHost) return;
  const width = Math.max(1, canvasHost.clientWidth);
  const height = Math.max(1, canvasHost.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}


function setVoiceCaption(text) {
  if (!captionPanel) return;
  if (typeof window.GozieCaptionRenderer === "function") {
    window.GozieCaptionRenderer(String(text || ""), captionPanel);
  } else {
    captionPanel.textContent = text;
  }
  if (captionsButton?.getAttribute("aria-pressed") === "true") captionPanel.hidden = false;
}


function liveFileExtension(file) {
  const name = String(file?.name || "");
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function liveReadableFileSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function renderLiveAttachmentTray() {
  const tray = byId("liveCharacterAttachmentTray");
  if (!tray) return;
  tray.replaceChildren();
  tray.hidden = pendingLiveAttachments.length === 0;
  pendingLiveAttachments.forEach((file, index) => {
    const chip = document.createElement("div");
    chip.className = "live-attachment-chip";
    const name = document.createElement("span");
    name.className = "live-attachment-name";
    name.textContent = file.name;
    name.title = file.name;
    const size = document.createElement("small");
    size.textContent = liveReadableFileSize(file.size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "live-attachment-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove " + file.name);
    remove.addEventListener("click", () => {
      const [removed] = pendingLiveAttachments.splice(index, 1);
      renderLiveAttachmentTray();
    });
    chip.append(name, size, remove);
    tray.append(chip);
  });
}

function addLiveAttachments(fileList, kind) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let added = 0;
  for (const file of files) {
    if (pendingLiveAttachments.length >= LIVE_ATTACHMENT_LIMITS.count) {
      showNotice("You can attach up to 4 files in one Live Chat message.");
      break;
    }
    const extension = liveFileExtension(file);
    if (!LIVE_ATTACHMENT_TYPES[kind]?.includes(extension)) {
      showNotice("That file type is not supported in this attachment option.");
      continue;
    }
    if (!file.size || file.size > LIVE_ATTACHMENT_LIMITS.singleBytes) {
      showNotice("Each attachment must be smaller than 10 MB.");
      continue;
    }
    const total = pendingLiveAttachments.reduce((sum, item) => sum + item.size, 0) + file.size;
    if (total > LIVE_ATTACHMENT_LIMITS.totalBytes) {
      showNotice("All attachments together must be 20 MB or smaller.");
      break;
    }
    pendingLiveAttachments.push(file);
    added++;
  }
  renderLiveAttachmentTray();
  if (added) showNotice(added === 1 ? "Attachment added. It will be sent with your next message." : "Attachments added. They will be sent with your next message.");
}

function clearLiveAttachments() {
  pendingLiveAttachments = [];
  renderLiveAttachmentTray();
}

function openLiveAttachmentPicker(kind) {
  const menu = byId("liveCharacterAttachmentMenu");
  const picker = byId("liveCharacterAttachmentInput");
  if (!picker) return;
  liveAttachmentKind = kind === "camera" ? "photos" : kind;
  if (menu) menu.hidden = true;
  byId("liveCharacterAttach")?.classList.remove("accent-active");
  byId("liveCharacterAttach")?.setAttribute("aria-expanded", "false");
  const accept = {
    photos: "image/jpeg,image/png,image/webp,image/gif",
    files: ".pdf,.docx,.xlsx,.xlsm,.xlsb,.xls,.csv,.txt,.md,.html,.htm,.xml",
    audio: "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.webm,.flac",
    videos: "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
  };
  if (kind === "camera") {
    picker.accept = "image/*";
    picker.setAttribute("capture", "environment");
  } else {
    picker.removeAttribute("capture");
    picker.accept = accept[kind] || "";
  }
  picker.click();
}

function toggleLiveAttachmentMenu() {
  const menu = byId("liveCharacterAttachmentMenu");
  const button = byId("liveCharacterAttach");
  if (!menu || !button) return;
  menu.hidden = !menu.hidden;
  button.classList.toggle("accent-active", !menu.hidden);
  button.setAttribute("aria-expanded", String(!menu.hidden));
}

function setVoiceMode(nextMode) {
  voiceMode = nextMode;
  overlay?.setAttribute("data-voice-state", nextMode);
  const active = nextMode !== "off";
  if (micButton) {
    micButton.classList.toggle("accent-active", active);
    micButton.setAttribute("aria-pressed", String(active));
    micButton.setAttribute("aria-label", nextMode === "off"
      ? "Start live conversation"
      : nextMode === "speaking" ? "Interrupt Gozie and speak" : "Stop live conversation");
    micButton.title = nextMode === "off"
      ? "Start live conversation"
      : nextMode === "speaking" ? "Tap to interrupt" : "Stop live conversation";
  }
  if (nextMode === "listening") setCharacterMotion("listening");
  else if (nextMode === "speaking") setCharacterMotion("speaking");
  else if (nextMode === "thinking" || nextMode === "off") setCharacterMotion("idle");
}

function clearVoiceSilenceTimer() {
  if (voiceSilenceTimer) window.clearTimeout(voiceSilenceTimer);
  voiceSilenceTimer = 0;
}

function clearVoiceRecognition() {
  clearVoiceSilenceTimer();
  const active = voiceRecognition;
  voiceRecognition = null;
  if (active) {
    active.onresult = null;
    active.onerror = null;
    active.onend = null;
    try { active.stop(); } catch (error) {}
  }
}

function stopVoiceSpeech() {
  voiceUtteranceToken++;
  const resolve = voiceUtteranceResolve;
  voiceUtteranceResolve = null;
  voiceUtterance = null;
  fallbackSpeechActive = false;
  voiceSpeechEnergy = 0;
  voiceAudioAnalyser = null;
  try { window.speechSynthesis?.cancel(); } catch (error) {}
  if (voiceAudioElement) {
    try { voiceAudioElement.pause(); voiceAudioElement.removeAttribute("src"); voiceAudioElement.load(); } catch (error) {}
    voiceAudioElement = null;
  }
  try { voiceAudioSource?.disconnect(); } catch (error) {}
  voiceAudioSource = null;
  if (voiceAudioObjectUrl) {
    URL.revokeObjectURL(voiceAudioObjectUrl);
    voiceAudioObjectUrl = null;
  }
  if (resolve) resolve();
}

async function prepareVoiceAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    if (!voiceAudioContext || voiceAudioContext.state === "closed") voiceAudioContext = new AudioContextClass();
    if (voiceAudioContext.state === "suspended") await voiceAudioContext.resume();
    return voiceAudioContext;
  } catch (error) {
    console.warn("Gozie voice analyser is unavailable; audio can still play:", error);
    return null;
  }
}

function loadVoicePreference() {
  try {
    const stored = localStorage.getItem(VOICE_STORAGE_KEY);
    if (GOZIE_AI_VOICES.some(([id]) => id === stored)) selectedVoiceSpeaker = stored;
  } catch (error) {}
  if (voiceSelect) voiceSelect.value = selectedVoiceSpeaker;
}

function setVoicePreference(value) {
  if (!GOZIE_AI_VOICES.some(([id]) => id === value)) return;
  selectedVoiceSpeaker = value;
  try { localStorage.setItem(VOICE_STORAGE_KEY, value); } catch (error) {}
  const label = GOZIE_AI_VOICES.find(([id]) => id === value)?.[1] || value;
  showNotice("Gozie's voice changed to " + label + ".");
}

function cleanSpeechText(value) {
  const tick = String.fromCharCode(96);
  const codeFence = new RegExp(tick + "{3}[\\s\\S]*?" + tick + "{3}", "g");
  return String(value || "")
    .replace(codeFence, " Code block omitted. ")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-+*]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/\*\*|__|~~|[*_]/g, "")
    .replace(new RegExp(tick, "g"), "")
    .replace(/[|]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitSpeechChunks(text, maxLength = 2500) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const chunks = [];
  let current = "";
  for (const word of words) {
    if (word.length > maxLength) {
      if (current) { chunks.push(current); current = ""; }
      for (let i = 0; i < word.length; i += maxLength) chunks.push(word.slice(i, i + maxLength));
      continue;
    }
    const next = current ? current + " " + word : word;
    if (next.length > maxLength && current) { chunks.push(current); current = word; }
    else current = next;
  }
  if (current) chunks.push(current);
  return chunks;
}

function captionWordsAtProgress(text, progress) {
  const parts = String(text || "").match(/\S+\s*/g) || [];
  const amount = Math.max(0, Math.min(parts.length, Math.ceil(parts.length * Math.max(0, Math.min(1, progress)))));
  return parts.slice(0, amount).join("").trimEnd();
}

function setProgressiveVoiceCaption(transcript, assistantText) {
  if (!captionPanel) return;
  const previousScrollTop = captionPanel.scrollTop;
  const wasNearBottom = captionPanel.scrollHeight - captionPanel.clientHeight - previousScrollTop < 36;
  const userText = String(transcript || "").trim();

  let assistantLine = captionPanel.querySelector(".live-character-caption-assistant");
  if (!assistantLine) captionPanel.replaceChildren();

  let userLine = captionPanel.querySelector(".live-character-caption-user");
  if (userText && !userLine) {
    userLine = document.createElement("div");
    userLine.className = "live-character-caption-line live-character-caption-user";
    const userLabel = document.createElement("span");
    userLabel.className = "live-character-caption-label";
    userLabel.textContent = "YOU";
    const userContent = document.createElement("span");
    userContent.className = "live-character-caption-user-text";
    userLine.append(userLabel, userContent);
    captionPanel.prepend(userLine);
  }
  if (userLine) {
    const userContent = userLine.querySelector(".live-character-caption-user-text");
    if (userContent) userContent.textContent = userText;
    userLine.hidden = !userText;
  }

  assistantLine = captionPanel.querySelector(".live-character-caption-assistant");
  if (!assistantLine) {
    assistantLine = document.createElement("div");
    assistantLine.className = "live-character-caption-line live-character-caption-assistant";
    const assistantLabel = document.createElement("span");
    assistantLabel.className = "live-character-caption-label";
    assistantLabel.textContent = "GOZIE AI";
    const assistantContent = document.createElement("span");
    assistantContent.className = "live-character-caption-text";
    assistantLine.append(assistantLabel, assistantContent);
    captionPanel.append(assistantLine);
  }
  const assistantContent = assistantLine.querySelector(".live-character-caption-text");
  if (assistantContent) assistantContent.textContent = String(assistantText || "");

  captionPanel.setAttribute("aria-live", "polite");
  captionPanel.setAttribute("aria-atomic", "false");
  if (captionsButton?.getAttribute("aria-pressed") === "true") captionPanel.hidden = false;

  // Follow new words only while the reader is at the bottom. When they scroll
  // upward to review earlier lines, incoming speech must not pull them back down.
  requestAnimationFrame(() => {
    captionPanel.scrollTop = wasNearBottom
      ? captionPanel.scrollHeight
      : Math.min(previousScrollTop, captionPanel.scrollHeight);
  });
}

function playVoiceAudioBlob(blob, onProgress = null) {
  return new Promise((resolve, reject) => {
    if (!voiceSessionActive) { resolve(); return; }
    const token = ++voiceUtteranceToken;
    const audio = new Audio();
    const objectUrl = URL.createObjectURL(blob);
    voiceAudioElement = audio;
    voiceAudioObjectUrl = objectUrl;
    voiceUtteranceResolve = resolve;
    audio.preload = "auto";
    audio.src = objectUrl;

    const finish = error => {
      if (token !== voiceUtteranceToken) return;
      voiceAudioAnalyser = null;
      try { voiceAudioSource?.disconnect(); } catch (disconnectError) {}
      voiceAudioSource = null;
      voiceAudioElement = null;
      voiceUtteranceResolve = null;
      try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch (cleanupError) {}
      if (voiceAudioObjectUrl) {
        URL.revokeObjectURL(voiceAudioObjectUrl);
        voiceAudioObjectUrl = null;
      }
      if (error) reject(error);
      else resolve();
    };

    const updateCaptionProgress = () => {
      if (token !== voiceUtteranceToken || !voiceSessionActive || typeof onProgress !== "function") return;
      const duration = Number(audio.duration);
      const progress = Number.isFinite(duration) && duration > 0
        ? Math.max(0, Math.min(1, audio.currentTime / duration))
        : 0;
      try { onProgress(progress); } catch (captionError) {
        console.warn("Gozie caption progress update failed:", captionError);
      }
    };

    audio.onplay = () => {
      if (token === voiceUtteranceToken && voiceSessionActive) {
        fallbackSpeechActive = false;
        setVoiceMode("speaking");
        updateCaptionProgress();
      }
    };
    audio.onloadedmetadata = updateCaptionProgress;
    audio.ontimeupdate = updateCaptionProgress;
    audio.onended = () => {
      if (token === voiceUtteranceToken && voiceSessionActive && typeof onProgress === "function") {
        try { onProgress(1); } catch (captionError) {}
      }
      finish();
    };
    audio.onerror = () => finish(new Error("The generated voice audio could not be played on this device."));

    const connectAnalyser = async () => {
      const context = await prepareVoiceAudioContext();
      if (token !== voiceUtteranceToken) return;
      if (context) {
        try {
          const analyser = context.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.58;
          const source = context.createMediaElementSource(audio);
          source.connect(analyser);
          analyser.connect(context.destination);
          voiceAudioSource = source;
          voiceAudioAnalyser = analyser;
          voiceAudioSamples = new Uint8Array(analyser.fftSize);
        } catch (error) {
          console.warn("Gozie could not attach audio analysis to this playback:", error);
        }
      }
      if (token !== voiceUtteranceToken || !voiceSessionActive) { finish(); return; }
      try {
        if (context?.state === "suspended") await context.resume();
        await audio.play();
      } catch (error) { finish(error); }
    };
    connectAnalyser().catch(error => finish(error));
  });
}

function readSpeechEnergy(time) {
  let measured = 0;
  if (voiceAudioAnalyser && voiceAudioSamples) {
    voiceAudioAnalyser.getByteTimeDomainData(voiceAudioSamples);
    let sum = 0;
    for (let i = 0; i < voiceAudioSamples.length; i++) {
      const sample = (voiceAudioSamples[i] - 128) / 128;
      sum += sample * sample;
    }
    const rms = Math.sqrt(sum / voiceAudioSamples.length);
    measured = Math.min(1, Math.max(0, (rms - 0.008) * 8.5));
  } else if (fallbackSpeechActive) {
    const phase = Math.max(0, time - fallbackSpeechStartedAt) * 0.016;
    measured = Math.pow(Math.max(0, Math.sin(phase)), 1.35) * 0.34;
  }
  voiceSpeechEnergy += (measured - voiceSpeechEnergy) * (measured > voiceSpeechEnergy ? 0.43 : 0.2);
  return voiceSpeechEnergy;
}

function stopLiveVoiceSession() {
  voiceSessionActive = false;
  voiceTurnInFlight = false;
  clearVoiceSilenceTimer();
  clearVoiceRecognition();
  stopVoiceSpeech();
  voiceFinalParts = [];
  voiceInterimText = "";
  setVoiceMode("off");
  if (captionsButton?.getAttribute("aria-pressed") !== "true" && captionPanel) captionPanel.hidden = true;
}

function appendFinalSpeech(existing, incoming) {
  const left = String(existing || "").trim();
  const right = String(incoming || "").trim();
  if (!right) return left;
  if (!left) return right;
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a.endsWith(b)) return left;
  if (b.startsWith(a)) return right;
  return left + " " + right;
}

function currentVoiceTranscript() {
  const finalText = voiceFinalParts.join(" ").replace(/\s+/g, " ").trim();
  const interim = voiceInterimText.replace(/\s+/g, " ").trim();
  if (!finalText) return interim;
  if (!interim) return finalText;
  return appendFinalSpeech(finalText, interim);
}

function scheduleVoiceTurn(recognition, delay) {
  clearVoiceSilenceTimer();
  voiceSilenceTimer = window.setTimeout(() => {
    if (voiceRecognition !== recognition) return;
    try { recognition.stop(); } catch (error) {
      if (voiceRecognition === recognition) finishVoiceRecognition(recognition);
    }
  }, delay);
}

function startVoiceRecognition() {
  if (!voiceSessionActive || voiceRecognition || voiceTurnInFlight) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    showNotice("Speech recognition is not supported in this browser. Try Chrome on Android or another supported browser.");
    stopLiveVoiceSession();
    return;
  }

  const recognition = new Recognition();
  voiceRecognition = recognition;
  voiceFinalParts = [];
  voiceInterimText = "";
  recognition.lang = navigator.language || "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    if (voiceRecognition !== recognition || !voiceSessionActive) return;
    setVoiceMode("listening");
    showNotice("Listening. Pause briefly when you finish speaking.");
    setVoiceCaption("Listening…");
  };

  recognition.onresult = event => {
    if (voiceRecognition !== recognition || !voiceSessionActive) return;
    let receivedFinal = false;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript?.trim();
      if (!transcript) continue;
      if (result.isFinal) {
        voiceFinalParts.push(transcript);
        voiceInterimText = "";
        receivedFinal = true;
      } else {
        voiceInterimText = transcript;
      }
    }
    const transcript = currentVoiceTranscript();
    if (transcript) setVoiceCaption("You: " + transcript);
    scheduleVoiceTurn(recognition, receivedFinal ? 850 : 1450);
  };

  recognition.onerror = event => {
    if (voiceRecognition !== recognition || !voiceSessionActive) return;
    if (event.error === "no-speech" || event.error === "aborted") return;
    const messages = {
      "not-allowed": "Microphone permission was denied. Allow microphone access in your browser settings.",
      "service-not-allowed": "Your browser blocked its speech-recognition service.",
      "audio-capture": "No microphone was detected on this device.",
      "network": "The browser speech-recognition service could not connect.",
      "language-not-supported": "The selected speech language is not available in this browser."
    };
    showNotice(messages[event.error] || "Speech recognition stopped. Please try again.");
    stopLiveVoiceSession();
  };

  recognition.onend = () => finishVoiceRecognition(recognition);

  try {
    recognition.start();
  } catch (error) {
    voiceRecognition = null;
    showNotice(error?.name === "NotAllowedError"
      ? "Microphone permission was denied."
      : "The microphone could not start. Please try again.");
    stopLiveVoiceSession();
  }
}

function finishVoiceRecognition(recognition) {
  if (voiceRecognition !== recognition) return;
  voiceRecognition = null;
  clearVoiceSilenceTimer();
  if (!voiceSessionActive) return;
  const transcript = currentVoiceTranscript();
  voiceFinalParts = [];
  voiceInterimText = "";
  if (!transcript) {
    window.setTimeout(() => startVoiceRecognition(), 260);
    return;
  }
  handleLiveVoiceTurn(transcript);
}

function speakWithDeviceVoice(text, onProgress = null) {
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return Promise.reject(new Error("This device has no available speech playback service."));
  }
  return new Promise(resolve => {
    const token = ++voiceUtteranceToken;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = navigator.language || "en-US";
    utterance.rate = 1;
    utterance.pitch = 1.02;
    utterance.volume = 1;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const languagePrefix = utterance.lang.toLowerCase().split("-")[0];
    const preferred = voices.find(voice => voice.lang?.toLowerCase() === utterance.lang.toLowerCase())
      || voices.find(voice => voice.lang?.toLowerCase().startsWith(languagePrefix))
      || voices.find(voice => voice.default);
    if (preferred) utterance.voice = preferred;

    voiceUtterance = utterance;
    voiceUtteranceResolve = resolve;
    const finish = () => {
      if (token !== voiceUtteranceToken) return;
      voiceUtterance = null;
      voiceUtteranceResolve = null;
      fallbackSpeechActive = false;
      voiceSpeechEnergy = 0;
      resolve();
    };
    utterance.onstart = () => {
      if (token === voiceUtteranceToken && voiceSessionActive) {
        fallbackSpeechStartedAt = performance.now();
        fallbackSpeechActive = true;
        setVoiceMode("speaking");
      }
    };
    utterance.onboundary = event => {
      if (token !== voiceUtteranceToken) return;
      fallbackSpeechStartedAt = performance.now() - Math.min(180, (event.charLength || 3) * 14);
      fallbackSpeechActive = true;
      const end = Math.min(String(text || "").length, Math.max(0, Number(event.charIndex || 0) + Number(event.charLength || 1)));
      if (typeof onProgress === "function" && String(text || "").length) {
        try { onProgress(end / String(text).length); } catch (captionError) {}
      }
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (error) { finish(); }
  });
}

async function speakLiveResponse(text, transcript = "") {
  const cleanText = cleanSpeechText(text);
  if (!cleanText) return;
  if (voiceSpeakerMuted) {
    setProgressiveVoiceCaption(transcript, cleanText);
    return;
  }

  const chunks = splitSpeechChunks(cleanText);
  let completedText = "";
  for (const chunk of chunks) {
    if (!voiceSessionActive) return;
    const updateChunkCaption = progress => {
      if (!voiceSessionActive) return;
      const currentText = captionWordsAtProgress(chunk, progress);
      const visibleText = [completedText, currentText].filter(Boolean).join(" ").trim();
      setProgressiveVoiceCaption(transcript, visibleText);
    };

    try {
      const bridge = window.GozieLiveVoiceBridge;
      if (typeof bridge?.synthesize !== "function") throw new Error("AI voice service is not connected.");
      const audioBlob = await bridge.synthesize(chunk, selectedVoiceSpeaker);
      if (!voiceSessionActive) return;
      await playVoiceAudioBlob(audioBlob, updateChunkCaption);
    } catch (error) {
      if (!voiceSessionActive) return;
      console.warn("Gozie AI voice service unavailable; using device speech fallback:", error);
      showNotice("AI voice is unavailable right now. Using your device's voice instead.");
      try { await speakWithDeviceVoice(chunk, updateChunkCaption); }
      catch (fallbackError) {
        showNotice("This device could not play Gozie's spoken reply. Captions are still available.");
        setProgressiveVoiceCaption(transcript, [completedText, chunk].filter(Boolean).join(" "));
        return;
      }
    }

    completedText = [completedText, chunk].filter(Boolean).join(" ").trim();
    setProgressiveVoiceCaption(transcript, completedText);
  }
  if (voiceSessionActive) setProgressiveVoiceCaption(transcript, cleanText);
}

async function handleLiveVoiceTurn(transcript, { typed = false } = {}) {
  if (!voiceSessionActive || voiceTurnInFlight) return;
  voiceTurnInFlight = true;
  setVoiceMode("thinking");
  setVoiceCaption("**You:** " + transcript + "\n\n**Gozie AI:** Thinking…");

  try {
    const bridge = window.GozieLiveVoiceBridge;
    if (!bridge?.canUse?.()) throw new Error("Sign in with your verified Gozie AI account before starting a live conversation.");
    const turnAttachments = pendingLiveAttachments.slice();
    const answer = await bridge.ask(transcript, turnAttachments);
    if (turnAttachments.length) clearLiveAttachments();
    if (!voiceSessionActive) return;
    const response = String(answer || "").trim() || "I wasn't able to prepare a spoken reply. Please try again.";
    await speakLiveResponse(response, transcript);
  } catch (error) {
    if (voiceSessionActive) {
      showNotice(error?.message || "Gozie AI could not complete that voice turn.");
      setVoiceCaption("**Gozie AI:** " + (error?.message || "Please try again."));
    }
  } finally {
    voiceTurnInFlight = false;
  }

  if (voiceSessionActive && !typed) {
    setVoiceMode("listening");
    window.setTimeout(() => startVoiceRecognition(), 260);
  } else if (voiceSessionActive && typed) {
    setVoiceMode("off");
  }
}

function sendTypedLiveMessage() {
  const field = byId("liveCharacterTextInput");
  const text = String(field?.value || "").trim();
  if ((!text && !pendingLiveAttachments.length) || voiceTurnInFlight) return;
  const bridge = window.GozieLiveVoiceBridge;
  if (!bridge?.canUse?.()) {
    showNotice("Sign in with your verified Gozie AI account before sending a live message.");
    return;
  }
  voiceSessionActive = true;
  clearVoiceRecognition();
  prepareVoiceAudioContext().catch(() => {});
  if (field) {
    field.value = "";
    field.blur();
  }
  handleLiveVoiceTurn(text, { typed: true });
}

function toggleLiveVoiceSession() {
  if (voiceMode === "speaking") {
    // A tap on the microphone interrupts the spoken reply and returns to listening.
    stopVoiceSpeech();
    setVoiceMode("listening");
    window.setTimeout(() => startVoiceRecognition(), 180);
    return;
  }
  if (voiceSessionActive) {
    stopLiveVoiceSession();
    showNotice("Live conversation ended.");
    return;
  }

  const bridge = window.GozieLiveVoiceBridge;
  if (!bridge?.canUse?.()) {
    showNotice("Sign in with your verified Gozie AI account before starting a live conversation.");
    return;
  }
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    showNotice("This browser does not support live speech recognition. Try Chrome on Android.");
    return;
  }
  voiceSessionActive = true;
  voiceTurnInFlight = false;
  // Resume/create audio output from the user's microphone tap so that
  // Android browsers can play the reply when synthesis finishes.
  prepareVoiceAudioContext().catch(() => {});
  setVoiceMode("listening");
  startVoiceRecognition();
}

function toggleLiveSpeaker() {
  voiceSpeakerMuted = !voiceSpeakerMuted;
  speakerButton?.classList.toggle("accent-active", voiceSpeakerMuted);
  speakerButton?.setAttribute("aria-pressed", String(voiceSpeakerMuted));
  speakerButton?.setAttribute("aria-label", voiceSpeakerMuted ? "Unmute Gozie's voice" : "Mute Gozie's voice");
  speakerButton.title = voiceSpeakerMuted ? "Unmute Gozie's voice" : "Mute Gozie's voice";
  if (voiceSpeakerMuted && voiceMode === "speaking") stopVoiceSpeech();
  showNotice(voiceSpeakerMuted ? "Gozie's voice is muted. Captions can still be displayed." : "Gozie's voice is on.");
}

function updateMotionControls() {
  const controls = [
    ["liveCharacterStand", "idle"],
    ["liveCharacterListen", "listening"],
    ["liveCharacterSpeak", "speaking"],
    ["liveCharacterWalk", "walking"]
  ];
  controls.forEach(([id, state]) => {
    const button = byId(id);
    if (!button) return;
    const active = motionState === state && !turnAnimation;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const turnButton = byId("liveCharacterTurn");
  if (turnButton) {
    const turning = !!turnAnimation;
    turnButton.classList.toggle("active", turning);
    turnButton.setAttribute("aria-pressed", String(turning));
  }
}

function setCharacterMotion(nextState) {
  const allowed = ["idle", "listening", "speaking", "walking"];
  if (!allowed.includes(nextState)) return false;
  if (!character) {
    showNotice("Open Live Chat to load Gozie's character first.");
    return false;
  }
  turnAnimation = null;
  motionState = nextState;
  motionStateStartedAt = performance.now();
  updateMotionControls();
  window.dispatchEvent(new CustomEvent("gozie:character-state-change", {
    detail: { state: motionState }
  }));
  return true;
}

function turnCharacterAround() {
  if (!character) {
    showNotice("Open Live Chat to load Gozie's character first.");
    return;
  }
  const now = performance.now();
  turnAnimation = {
    from: character.root.rotation.y,
    to: character.root.rotation.y + Math.PI * 2,
    startedAt: now,
    duration: 2450
  };
  motionState = "turning";
  motionStateStartedAt = now;
  updateMotionControls();
  window.dispatchEvent(new CustomEvent("gozie:character-state-change", {
    detail: { state: "turning" }
  }));
}

function animateCharacter(time) {
  if (!character) return;

  const parts = character.parts;
  const elapsed = Math.max(0, (time - motionStateStartedAt) / 1000);
  const walking = motionState === "walking";
  const listening = motionState === "listening";
  const speaking = motionState === "speaking";
  const step = walking ? Math.sin(time * 0.0072) : 0;
  const idleBreath = Math.sin(time * 0.00135);
  const speechEnergy = speaking ? readSpeechEnergy(time) : 0;
  const speechAccent = speaking ? Math.min(1, speechEnergy * 1.8) : 0;
  const gestureBeat = Math.sin(elapsed * 3.35);

  if (turnAnimation) {
    const raw = Math.min(1, (time - turnAnimation.startedAt) / turnAnimation.duration);
    const eased = raw < 0.5
      ? 4 * raw * raw * raw
      : 1 - Math.pow(-2 * raw + 2, 3) / 2;
    character.root.rotation.y = turnAnimation.from + (turnAnimation.to - turnAnimation.from) * eased;
    if (raw >= 1) {
      character.root.rotation.y = turnAnimation.to;
      turnAnimation = null;
      motionState = "idle";
      motionStateStartedAt = time;
      updateMotionControls();
      window.dispatchEvent(new CustomEvent("gozie:character-state-change", { detail: { state: "idle" } }));
    }
  }

  character.root.position.y = baseY + idleBreath * 0.014
    + (walking ? Math.abs(step) * 0.035 : 0)
    + (speaking ? speechAccent * 0.012 : 0);

  // The mouth and upper body follow the real playback waveform.
  if (parts.mouth) {
    const closed = parts.mouth.userData.closedScaleY || 0.018;
    parts.mouth.scale.y = closed + speechAccent * 0.068;
    parts.mouth.scale.x = 0.078 + speechAccent * 0.014;
  }

  parts.hips.rotation.y = Math.sin(time * 0.0009) * 0.018
    + (speaking ? gestureBeat * speechAccent * 0.022 : 0);
  parts.hips.rotation.z = Math.sin(time * 0.0011) * 0.012;
  parts.torso.rotation.x = listening ? -0.045 : speaking ? -0.018 - speechAccent * 0.035 : 0;
  parts.torso.rotation.y = speaking ? gestureBeat * speechAccent * 0.035 : Math.sin(time * 0.0007) * 0.008;
  parts.torso.rotation.z = Math.sin(time * 0.0012) * 0.012
    + (speaking ? gestureBeat * speechAccent * 0.045 : 0);
  parts.head.rotation.y = Math.sin(time * 0.00055) * 0.035
    + (listening ? 0.12 : speaking ? gestureBeat * 0.052 * (0.25 + speechAccent) : 0);
  parts.head.rotation.x = listening ? -0.065
    : speaking ? -0.02 - speechAccent * (0.025 + Math.max(0, gestureBeat) * 0.025)
    : Math.sin(time * 0.0008) * 0.012;
  parts.head.rotation.z = Math.sin(time * 0.0008) * 0.012
    + (listening ? -0.035 : speaking ? Math.sin(elapsed * 1.8) * 0.018 * (0.3 + speechAccent) : 0);
  parts.halo.rotation.z = Math.sin(time * 0.00075) * 0.012;

  // Subtle alternating arm gestures respond to the same audio energy.
  const leftArm = parts.arms.left;
  const rightArm = parts.arms.right;
  if (walking) {
    leftArm.shoulder.rotation.x = step * 0.28;
    rightArm.shoulder.rotation.x = -step * 0.28;
    leftArm.shoulder.rotation.z = -0.035;
    rightArm.shoulder.rotation.z = 0.035;
    leftArm.elbow.rotation.z = -0.04;
    rightArm.elbow.rotation.z = 0.04;
  } else {
    const leftBeat = Math.max(0, Math.sin(elapsed * 2.35));
    const rightBeat = Math.max(0, Math.sin(elapsed * 2.35 + 2.0));
    leftArm.shoulder.rotation.x = speaking ? -speechAccent * (0.045 + leftBeat * 0.10) : 0;
    rightArm.shoulder.rotation.x = speaking ? -speechAccent * (0.045 + rightBeat * 0.10) : 0;
    leftArm.shoulder.rotation.z = -0.045 - (speaking ? speechAccent * (0.08 + leftBeat * 0.26) : 0);
    rightArm.shoulder.rotation.z = 0.045 + (speaking ? speechAccent * (0.08 + rightBeat * 0.26) : 0);
    leftArm.elbow.rotation.z = speaking ? -0.04 - speechAccent * (0.08 + leftBeat * 0.25) : 0;
    rightArm.elbow.rotation.z = speaking ? 0.04 + speechAccent * (0.08 + rightBeat * 0.25) : 0;
  }
  leftArm.hand.rotation.x = speaking ? speechAccent * (0.06 + Math.sin(elapsed * 5.2) * 0.11) : 0;
  rightArm.hand.rotation.x = speaking ? speechAccent * (0.06 + Math.sin(elapsed * 5.2 + 1.6) * 0.11) : 0;
  leftArm.hand.rotation.z = speaking ? -speechAccent * (0.025 + Math.max(0, gestureBeat) * 0.07) : 0;
  rightArm.hand.rotation.z = speaking ? speechAccent * (0.025 + Math.max(0, -gestureBeat) * 0.07) : 0;

  // Keep the character centred during the walking preview.
  const leftLeg = parts.legs.left;
  const rightLeg = parts.legs.right;
  if (walking) {
    leftLeg.thigh.rotation.x = step * 0.38;
    rightLeg.thigh.rotation.x = -step * 0.38;
    leftLeg.knee.rotation.x = Math.max(0, -step) * 0.65;
    rightLeg.knee.rotation.x = Math.max(0, step) * 0.65;
    leftLeg.foot.rotation.x = -leftLeg.knee.rotation.x * 0.35;
    rightLeg.foot.rotation.x = -rightLeg.knee.rotation.x * 0.35;
  } else {
    leftLeg.thigh.rotation.x = speaking ? speechAccent * Math.max(0, gestureBeat) * 0.018 : 0;
    rightLeg.thigh.rotation.x = speaking ? speechAccent * Math.max(0, -gestureBeat) * 0.018 : 0;
    leftLeg.knee.rotation.x = 0;
    rightLeg.knee.rotation.x = 0;
    leftLeg.foot.rotation.x = 0;
    rightLeg.foot.rotation.x = 0;
  }

  const blinkPhase = time % 5100;
  const blink = blinkPhase > 95 && blinkPhase < 185 ? 0.18 : 1;
  parts.eyes.forEach(eye => { eye.scale.y = 0.115 * blink; });

  if (character.materials?.accent) {
    character.materials.accent.emissiveIntensity = 0.48 + (speaking ? 0.08 + speechAccent * 0.22 : 0);
  }
}

function startAnimation() {
  if (animationFrame || !renderer || !opened) return;
  const tick = time => {
    if (!opened) { animationFrame = 0; return; }
    animateCharacter(time);
    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(tick);
  };
  animationFrame = requestAnimationFrame(tick);
}

function applyLivePanel(panel = "live-character") {
  const showSettings = panel === "live-character-settings";
  const showCaptions = panel === "live-character-captions";
  if (settingsPanel) settingsPanel.hidden = !showSettings;
  if (settingsButton) settingsButton.setAttribute("aria-expanded", String(showSettings));
  if (captionPanel) captionPanel.hidden = !showCaptions;
  if (captionsButton) {
    captionsButton.setAttribute("aria-pressed", String(showCaptions));
    captionsButton.setAttribute("aria-label", showCaptions ? "Hide captions" : "Show captions");
    captionsButton.title = showCaptions ? "Hide captions" : "Show captions";
    captionsButton.classList.toggle("accent-active", showCaptions);
  }
}

async function openCharacter(fromHistory = false) {
  if (opened) return;
  if (fromHistory) {
    liveHistoryEntry = true;
  } else {
    liveHistoryEntry = window.GozieNavigation?.push("chat", "live-character") === true;
    if (!liveHistoryEntry) {
      showNotice("Gozie could not secure the Back button for Live Chat. Please try again.");
      return;
    }
  }
  setOverlayState(true);
  try {
    await initializeRenderer();
    setCharacterMotion("idle");
  } catch (error) {
    console.error("Gozie Live Character could not initialize:", error);
    showNotice("The 3D character could not load. Check your internet connection and WebGL support.");
  }
}

function closeCharacter(fromPopState = false) {
  if (!opened) return;
  const shouldReturnInHistory = liveHistoryEntry && !fromPopState;
  liveHistoryEntry = false;
  setOverlayState(false);
  if (shouldReturnInHistory) {
    const returned = window.GozieNavigation?.backToApp();
    if (!returned) window.GozieNavigation?.back();
  }
}

watchAppearanceChanges();
syncCharacterAppearance();

window.GozieLiveCharacter = Object.freeze({
  setState: setCharacterMotion,
  stand: () => setCharacterMotion("idle"),
  listen: () => setCharacterMotion("listening"),
  speak: () => setCharacterMotion("speaking"),
  walk: () => setCharacterMotion("walking"),
  turnAround: turnCharacterAround,
  getState: () => motionState
});
window.addEventListener("gozie:live-character-state", event => {
  const state = event.detail?.state;
  if (state === "turning") turnCharacterAround();
  else if (state) setCharacterMotion(state);
});

window.addEventListener("gozie:navigation-back", () => {
  if (opened) closeCharacter(true);
});
window.addEventListener("gozie:navigation-restore", event => {
  const panel = event.detail?.panel || "live-character";
  if (!opened) {
    openCharacter(true).then(() => applyLivePanel(panel));
  } else {
    applyLivePanel(panel);
  }
});
window.addEventListener("gozie:navigation-forward-live", () => {
  if (!opened) openCharacter(true).then(() => applyLivePanel("live-character"));
});

openButton?.addEventListener("click", openCharacter);
exitButton?.addEventListener("click", closeCharacter);

function closeLiveSettingsPanel(event) {
  // The Settings Close button is a local panel action, not browser navigation.
  // Never call history.back() here: a stale/restored history stack can close
  // the entire Live Chat overlay instead of just dismissing this panel.
  event?.preventDefault?.();
  event?.stopPropagation?.();
  if (!opened) return;
  applyLivePanel("live-character");
}

settingsButton?.addEventListener("click", event => {
  if (!settingsPanel.hidden) {
    closeLiveSettingsPanel(event);
    return;
  }
  if (!window.GozieNavigation?.ensureLivePanel?.()) {
    showNotice("Gozie could not open this panel safely. Please try again.");
    return;
  }
  if (!window.GozieNavigation?.push("chat", "live-character-settings")) {
    showNotice("Gozie could not open this panel in the Back history. Please try again.");
    return;
  }
  applyLivePanel("live-character-settings");
});
settingsClose?.addEventListener("click", closeLiveSettingsPanel);

byId("liveCharacterStand")?.addEventListener("click", () => setCharacterMotion("idle"));
byId("liveCharacterListen")?.addEventListener("click", () => setCharacterMotion("listening"));
byId("liveCharacterSpeak")?.addEventListener("click", () => setCharacterMotion("speaking"));
byId("liveCharacterWalk")?.addEventListener("click", () => setCharacterMotion("walking"));
byId("liveCharacterTurn")?.addEventListener("click", turnCharacterAround);

canvasHost?.addEventListener("pointerdown", event => {
  if (!character || !opened || event.target !== renderer?.domElement) return;
  dragPointerId = event.pointerId;
  dragLastX = event.clientX;
  canvasHost.classList.add("dragging");
  try { canvasHost.setPointerCapture(event.pointerId); } catch (error) {}
});
canvasHost?.addEventListener("pointermove", event => {
  if (dragPointerId !== event.pointerId || !character) return;
  const deltaX = event.clientX - dragLastX;
  dragLastX = event.clientX;
  if (Math.abs(deltaX) > 0) {
    turnAnimation = null;
    character.root.rotation.y += deltaX * 0.012;
    if (motionState === "turning") setCharacterMotion("idle");
    updateMotionControls();
  }
});
const finishCharacterDrag = event => {
  if (dragPointerId !== event.pointerId) return;
  try { if (canvasHost.hasPointerCapture(event.pointerId)) canvasHost.releasePointerCapture(event.pointerId); } catch (error) {}
  dragPointerId = null;
  canvasHost.classList.remove("dragging");
};
canvasHost?.addEventListener("pointerup", finishCharacterDrag);
canvasHost?.addEventListener("pointercancel", finishCharacterDrag);

captionsButton?.addEventListener("click", () => {
  const show = captionsButton.getAttribute("aria-pressed") !== "true";
  // Captions are a lightweight overlay, not a navigation page. Toggling them
  // must never alter browser history or close the Live Chat character.
  applyLivePanel(show ? "live-character-captions" : "live-character");
});

micButton?.addEventListener("click", toggleLiveVoiceSession);
const textEntryPanel = byId("liveCharacterTextEntry");
const textEntryToggle = byId("liveCharacterTextToggle");
const textInput = byId("liveCharacterTextInput");
const textForm = byId("liveCharacterTextForm");
textEntryToggle?.addEventListener("click", () => {
  const opening = textEntryPanel?.hidden !== false;
  if (textEntryPanel) textEntryPanel.hidden = !opening;
  textEntryToggle.setAttribute("aria-expanded", String(opening));
  textEntryToggle.textContent = opening ? "Hide typing" : "Type instead";
  if (opening) window.setTimeout(() => textInput?.focus(), 60);
});
textForm?.addEventListener("submit", event => {
  event.preventDefault();
  sendTypedLiveMessage();
});

speakerButton?.addEventListener("click", toggleLiveSpeaker);

const liveAttachButton = byId("liveCharacterAttach");
const liveAttachMenu = byId("liveCharacterAttachmentMenu");
const liveAttachInput = byId("liveCharacterAttachmentInput");
liveAttachButton?.addEventListener("click", toggleLiveAttachmentMenu);
liveAttachMenu?.querySelectorAll("[data-live-attachment-kind]").forEach(button => {
  button.addEventListener("click", () => openLiveAttachmentPicker(button.dataset.liveAttachmentKind));
});
liveAttachInput?.addEventListener("change", event => {
  addLiveAttachments(event.target.files, liveAttachmentKind);
  event.target.value = "";
});
document.addEventListener("pointerdown", event => {
  if (!liveAttachMenu || liveAttachMenu.hidden) return;
  if (!liveAttachMenu.contains(event.target) && !liveAttachButton?.contains(event.target)) {
    liveAttachMenu.hidden = true;
    liveAttachButton?.classList.remove("accent-active");
    liveAttachButton?.setAttribute("aria-expanded", "false");
  }
});

document.addEventListener("keydown", event => {
  if (!opened || event.key !== "Escape") return;
  if (!settingsPanel.hidden) {
    closeLiveSettingsPanel();
    event.preventDefault();
    return;
  }
  if (!captionPanel.hidden) {
    applyLivePanel("live-character");
    event.preventDefault();
    return;
  }
  closeCharacter();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && voiceSessionActive) stopLiveVoiceSession();
  if (document.hidden && opened && animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  } else if (!document.hidden && opened) {
    startAnimation();
  }
});
window.addEventListener("pagehide", () => {
  if (animationFrame) cancelAnimationFrame(animationFrame);
  resizeObserver?.disconnect();
  renderer?.dispose();
});
