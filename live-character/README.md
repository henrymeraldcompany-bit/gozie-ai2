# Gozie AI Live Character — Task 1 Asset

This folder contains the first reusable 3D character asset for Gozie AI Live Character.

## Character design
- Full-body, compact futuristic companion inspired by the supplied reference.
- White/porcelain armor and clothing, gold trim, headphones and halo ornament.
- Glossy black face screen with two illuminated eyes.
- A small, dark mouth integrated into the visor, driven by generated speech audio.
- A blue infinity emblem on the chest.
- Front direction is +Z and world up is +Y.

## Model implementation
`gozie-character-model.js` exports:
- `createGozieCharacter(THREE, options)` — builds and returns the character.
- `applyGoziePalette(character, { theme, accentColor })` — applies light/dark body materials and a user's accent colour.
- `GOZIE_CHARACTER_MODEL_VERSION` — model source version.

The model is created from Three.js procedural geometry. Named pivot groups are provided for the head, hips, shoulders, elbows, hands, thighs, knees, feet, coat and halo. These give later animation work clear control points for turning, gestures and walking. This asset is a transform-articulated procedural Three.js model; it is not yet a bone-skinned GLB or a finished animation set.

## Example integration
```js
import * as THREE from "three";
import { createGozieCharacter } from "./gozie-character-model.js";

const gozie = createGozieCharacter(THREE, {
  theme: "light",
  accentColor: "#df6ca5"
});
scene.add(gozie.root);

// Later, when the user's saved appearance changes:
gozie.setPalette("dark", "#df6ca5");

// Example animation control point:
gozie.parts.head.rotation.y = 0.2;
```

The main Gozie AI chat page has not been changed in Task 1. Task 2 will build the full-screen character interface and add its Live Chat entry point immediately to the **right of the Send button** in the message composer.


## Task 2 — Full-screen interface
The main chat page now includes a compact **Live Chat** launch button immediately to the right of Send. It opens a full-screen character stage with the complete 3D model and five controls positioned to match the supplied layout:
- Top left: exit.
- Top right: options.
- Bottom left: captions preview toggle.
- Bottom centre: microphone control for starting, stopping and interrupting a live voice conversation.
- Bottom right: speaker mute/unmute control.

The character screen renders the procedural model with idle motion and blinking eyes. Theme/accent-driven character materials are integrated with the existing appearance settings.

Three.js is loaded on demand from the pinned jsDelivr package URL when the Live Chat screen is first opened. The renderer caps device pixel ratio for mobile performance. No existing chat, Firebase, or Worker behaviour has been replaced.

## Task 3 — Theme and accent personalization

The Live Character controller now reads the existing Gozie AI appearance preferences:
- `gozie_theme_v1` for Light, Dark, or System theme selection.
- `gozie_accent_v1` for the selected six-digit accent colour.

The controller resolves System theme using the device's preferred colour scheme, then applies the effective Light or Dark palette and the user's accent colour to the 3D character. Gold materials remain gold while accent-controlled details (including the infinity emblem, halo accent ring, forehead detail, eye glow, and selected trims) follow the chosen accent.

Appearance changes are observed while the Live Character screen is open. This includes in-page preference changes, updates from account preference loading, changes from another browser tab, and operating-system appearance changes while System theme is selected. Invalid or unavailable stored values fall back safely to the app's defaults.

The integration uses the existing local preference keys, so it does not create a second appearance setting or alter the Firestore preference schema.

## Android and browser Back navigation

A single `window.GozieNavigation` helper owns the in-app history entries. Settings and other views use the main page's `popstate` handler. Live Character registers its entry through that same helper and receives a dedicated `gozie:navigation-back` event from the main handler, preventing two independent `popstate` listeners from competing to close or restore the screen. Manually exiting Live Character also returns to the preceding in-app history entry. The main page has a single history router and the Live Character module receives custom restore events rather than installing a second `popstate` handler. The full-screen character, its options pop-up and captions panel each have history states. Android/browser Back first closes the most recently opened Live Character panel, then closes Live Chat, then returns to the underlying app screen. The Exit button returns directly to the underlying app screen even if a pop-up is open. Each internal screen is opened only after its history entry is confirmed. This is source-verified; physical-device testing is still required for each browser and Android navigation configuration.

## Task 4 — Character animation

The Live Character controller now provides these character animation states:
- **Stand / idle:** subtle full-body breathing, natural head movement and periodic eye blinking.
- **Listen:** attentive head tilt and slight forward posture.
- **Speak:** the small mouth opens and closes in response to the generated audio waveform. Head, torso, shoulders, elbows, wrists, hands, hips and chest light move in time with the same smoothed audio-energy signal.
- **Walk:** alternating leg and opposite arm movement with a gentle body bounce, animated in place so the complete character stays within the full-screen stage.
- **Turn 360°:** an eased full rotation around the character's vertical axis.
- **Manual rotation:** horizontal pointer/touch dragging over the character rotates the model so the user can inspect all sides.

The Live Character options panel includes Stand, Listen, Speak, Walk and Turn 360° preview controls. The controller exposes `window.GozieLiveCharacter` with `setState`, `stand`, `listen`, `speak`, `walk`, `turnAround` and `getState`. It also emits `gozie:character-state-change` and accepts `gozie:live-character-state` events.

## Task 5 — Live voice conversation

The Live Character microphone starts and stops a hands-free, turn-based voice session. The browser speech-recognition interface (`SpeechRecognition` or `webkitSpeechRecognition`) captures speech and provides interim/final transcripts. After a pause, the transcript is submitted through the existing authenticated Gozie AI chat request, so the spoken conversation is saved in the same chat history and uses the existing account, model and web-search settings. Gozie's reply is converted to speech by the authenticated `/v1/audio/speech` route on the existing `gozie-ai-backend` Worker, using Cloudflare Workers AI's Deepgram Aura-1 model. The character changes automatically between listening, thinking/idle and speaking gestures.

The microphone button can interrupt spoken playback and return to listening. Tapping it again ends the session. The speaker button mutes or unmutes spoken replies. Captions are available from the captions control and show the recognized user text and Gozie's response. Captions use the main app's safe Markdown renderer, so `**bold**`, headings, lists, links and other supported formatting are rendered instead of displaying raw asterisks. Closing Live Character stops microphone recognition and cancels speech output.

The Live Character options pop-up offers 12 named Aura-1 voices: Angus, Asteria, Arcas, Orion, Orpheus, Athena, Luna, Zeus, Perseus, Helios, Hera and Stella. The selected speaker is saved in `gozie_live_voice_v1` on the current device. If the Workers AI speech route or audio playback is unavailable, the interface falls back to the device's browser speech-synthesis voice. The animation reads the actual audio waveform with the Web Audio analyser during Aura-1 playback; the device speech fallback uses a timing-based approximation, not phoneme-level lip-sync.

**Compatibility note:** this is a browser-native, turn-based voice conversation, not a dedicated streaming audio model connection. Microphone recognition depends on browser support, HTTPS, user permission and the browser's speech service; the current site does not guarantee it on every browser or network. Chrome on Android is the intended first test target. The frontend and browser interaction have been source-checked, but a real microphone/speaker test on the user's phone remains necessary.
