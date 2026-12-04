// Generates a clean two-tone chime as an in-memory WAV Blob URL.
// Using HTML5 <audio> with a WAV blob plays reliably even when Chrome/Edge is minimized.

const SOUND_KEY = 'fsr_sound_enabled';
let wavUrl = null;
let audioEl = null;
let unlocked = false;

function buildChimeWavUrl() {
  if (wavUrl) return wavUrl;
  const sampleRate = 22050;
  const duration = 0.48;
  const totalSamples = Math.floor(sampleRate * duration);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;

    // Note 1: A5 (880 Hz) from 0.00s to 0.22s
    if (t < 0.24) {
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 14);
      sample += (Math.sin(2 * Math.PI * 880 * t) * 0.65 + Math.sin(2 * Math.PI * 1760 * t) * 0.2) * env;
    }

    // Note 2: D6 (1174.66 Hz) from 0.11s to 0.48s
    if (t >= 0.11) {
      const t2 = t - 0.11;
      const env2 = Math.min(1, t2 / 0.008) * Math.exp(-t2 * 9.5);
      sample += (Math.sin(2 * Math.PI * 1174.66 * t2) * 0.72 + Math.sin(2 * Math.PI * 2349.32 * t2) * 0.18) * env2;
    }

    const clamped = Math.max(-1, Math.min(1, sample * 0.55));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  wavUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  return wavUrl;
}

function getAudio() {
  if (!audioEl) {
    audioEl = new Audio(buildChimeWavUrl());
    audioEl.preload = 'auto';
    audioEl.volume = 0.85;
  }
  return audioEl;
}

export function initAudioUnlock() {
  const unlock = () => {
    if (unlocked) return;
    unlocked = true;
    try {
      const a = getAudio();
      a.muted = true;
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; });
      } else {
        a.pause(); a.currentTime = 0; a.muted = false;
      }
    } catch { /* ignore */ }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

export function isSoundEnabled() {
  const v = localStorage.getItem(SOUND_KEY);
  return v === null ? true : v === '1';
}

export function setSoundEnabled(on) {
  localStorage.setItem(SOUND_KEY, on ? '1' : '0');
}

export async function playChime() {
  try {
    const a = getAudio();
    a.muted = false;
    a.currentTime = 0;
    await a.play();
    return true;
  } catch {
    return false;
  }
}

export function getNotifPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export async function requestNotifPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function notifyIncoming({ title, body, onClick }) {
  let played = false;
  if (isSoundEnabled()) {
    played = await playChime();
  }

  const hidden = document.hidden || !document.hasFocus();
  if (hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const n = new Notification(title || 'New WhatsApp Message', {
        body: body || 'You received a new message',
        tag: 'fsr-whatsapp-msg',
        renotify: true,
        silent: played || !isSoundEnabled(),
      });
      n.onclick = () => {
        window.focus();
        n.close();
        if (onClick) onClick();
      };
    } catch { /* ignore */ }
  }
}
