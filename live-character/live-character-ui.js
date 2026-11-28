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

const THEME_STORAGE_KEY = "gozie_theme_v1";
const ACCENT_STORAGE_KEY = "gozie_accent_v1";
const DEFAULT_ACCENT = "#ed8244";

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
  overlay.classList.toggle("open", isOpen);
  overlay.setAttribute("aria-hidden", String(!isOpen));
  document.body.classList.toggle("live-character-active", isOpen);
  if (isOpen) {
    window.setTimeout(() => exitButton?.focus(), 50);
  } else {
    settingsPanel.hidden = true;
    settingsButton?.setAttribute("aria-expanded", "false");
    captionPanel.hidden = true;
    captionsButton.setAttribute("aria-pressed", "false");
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
  const talkGesture = speaking ? Math.sin(elapsed * 3.2) : 0;
  const listenTilt = listening ? 1 : 0;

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
      window.dispatchEvent(new CustomEvent("gozie:character-state-change", {
        detail: { state: "idle" }
      }));
    }
  }

  character.root.position.y = baseY
    + idleBreath * 0.014
    + (walking ? Math.abs(step) * 0.035 : 0);

  // Gentle whole-body posture, independent of the mouthless face.
  parts.hips.rotation.y = Math.sin(time * 0.0009) * 0.018;
  parts.hips.rotation.z = Math.sin(time * 0.0011) * 0.012;
  parts.torso.rotation.x = listening ? -0.045 : speaking ? Math.sin(elapsed * 2.2) * 0.035 : 0;
  parts.torso.rotation.z = Math.sin(time * 0.0012) * 0.012
    + (speaking ? talkGesture * 0.025 : 0);
  parts.head.rotation.y = Math.sin(time * 0.00055) * 0.035
    + (listening ? 0.12 : speaking ? Math.sin(elapsed * 1.7) * 0.075 : 0);
  parts.head.rotation.x = listening ? -0.065 : speaking ? Math.sin(elapsed * 2.1) * 0.035 : Math.sin(time * 0.0008) * 0.012;
  parts.head.rotation.z = Math.sin(time * 0.0008) * 0.012
    + (listening ? -0.035 : speaking ? Math.sin(elapsed * 1.8) * 0.025 : 0);
  parts.halo.rotation.z = Math.sin(time * 0.00075) * 0.012;

  // Arms gesture while speaking and swing naturally while walking.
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
    leftArm.shoulder.rotation.x = speaking ? Math.sin(elapsed * 2.5) * 0.09 : 0;
    rightArm.shoulder.rotation.x = speaking ? -Math.sin(elapsed * 2.5 + 0.6) * 0.09 : 0;
    leftArm.shoulder.rotation.z = -0.045 - (speaking ? Math.max(0, talkGesture) * 0.20 : 0);
    rightArm.shoulder.rotation.z = 0.045 + (speaking ? Math.max(0, -talkGesture) * 0.20 : 0);
    leftArm.elbow.rotation.z = speaking ? -0.10 - Math.max(0, talkGesture) * 0.16 : 0;
    rightArm.elbow.rotation.z = speaking ? 0.10 + Math.max(0, -talkGesture) * 0.16 : 0;
  }
  leftArm.hand.rotation.x = speaking ? Math.sin(elapsed * 3.2) * 0.12 : 0;
  rightArm.hand.rotation.x = speaking ? Math.sin(elapsed * 3.2 + 1) * 0.12 : 0;

  // Alternating steps are animated in place so the full character stays centred.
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
    leftLeg.thigh.rotation.x = 0;
    rightLeg.thigh.rotation.x = 0;
    leftLeg.knee.rotation.x = 0;
    rightLeg.knee.rotation.x = 0;
    leftLeg.foot.rotation.x = 0;
    rightLeg.foot.rotation.x = 0;
  }

  // Blink the two eyes; the face remains a smooth screen with no mouth.
  const blinkPhase = time % 5100;
  const blink = blinkPhase > 95 && blinkPhase < 185 ? 0.18 : 1;
  parts.eyes.forEach(eye => { eye.scale.y = 0.115 * blink; });

  // A restrained chest-light pulse makes speech gestures easier to read.
  if (character.materials?.accent) {
    character.materials.accent.emissiveIntensity = 0.48 + (speaking ? (0.12 + Math.sin(elapsed * 5) * 0.12) : 0);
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

async function openCharacter(fromHistory = false) {
  if (opened) return;
  if (fromHistory) {
    liveHistoryEntry = true;
  } else {
    try {
      history.pushState({
        ...(history.state || {}),
        __gozieAIInternal: true,
        gozieRoute: "chat",
        goziePanel: "live-character"
      }, "", location.href);
      liveHistoryEntry = true;
    } catch (error) {
      console.warn("Gozie Live Chat could not add a Back-button entry:", error);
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
    try { history.back(); } catch (error) {
      console.warn("Gozie Live Chat could not return to the previous app screen:", error);
    }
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

window.addEventListener("popstate", event => {
  if (event.state?.goziePanel === "live-character") {
    if (!opened) openCharacter(true);
    return;
  }
  if (opened) closeCharacter(true);
});

openButton?.addEventListener("click", openCharacter);
exitButton?.addEventListener("click", closeCharacter);

settingsButton?.addEventListener("click", () => {
  settingsPanel.hidden = !settingsPanel.hidden;
  settingsButton.setAttribute("aria-expanded", String(!settingsPanel.hidden));
  if (!settingsPanel.hidden) captionPanel.hidden = true;
});
settingsClose?.addEventListener("click", () => {
  settingsPanel.hidden = true;
  settingsButton?.setAttribute("aria-expanded", "false");
});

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
  captionsButton.setAttribute("aria-pressed", String(show));
  captionsButton.classList.toggle("accent-active", show);
  captionPanel.hidden = !show;
  settingsPanel.hidden = true;
  settingsButton?.setAttribute("aria-expanded", "false");
});

micButton?.addEventListener("click", () => showNotice("Microphone connection will be added in Task 5."));
speakerButton?.addEventListener("click", () => showNotice("Live voice and speaker controls will be added in Task 5."));

document.addEventListener("keydown", event => {
  if (opened && event.key === "Escape") closeCharacter();
});

document.addEventListener("visibilitychange", () => {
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
