// Etapa 1 · Treino de mira: câmera + detector de corpo + pistola Faísca.
import { FilesetResolver, PoseLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { buildBody, findTarget, distanceLabel } from './zones.js';
import { WEAPONS, POINTS, damageFor } from './weapons.js';
import { unlockAudio, sounds } from './audio.js';
import { requireAccess } from './gate.js';

const $ = (id) => document.getElementById(id);
const video = $('camera');
const canvas = $('fx');
const g = canvas.getContext('2d');
const crosshair = $('crosshair');
const zoneLabel = $('zone-label');

const ZONE_NAMES = { head: 'CABEÇA', torso: 'TÓRAX', limb: 'BRAÇO / PERNA' };

const state = {
  detector: null,
  bodies: [],
  lastVideoTime: -1,
  detecting: false,
  showSkeleton: true,
  weapon: WEAPONS.faisca,
  ammo: WEAPONS.faisca.magazine,
  lastShot: 0,
  reloadingUntil: 0,
  score: 0,
  hits: 0,
  headshots: 0,
  effects: [], // raios, marcas de acerto e textos flutuantes
  target: null,
};

// ---------- Mensagens ----------
function showMessage(text, retry = false) {
  $('message-text').textContent = text;
  $('message').classList.remove('hidden');
  $('message-button').classList.toggle('hidden', !retry);
}
function hideMessage() {
  $('message').classList.add('hidden');
}

// ---------- Câmera ----------
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('sem-camera');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) {
    await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
  }
}

// ---------- Detector de corpo ----------
async function startDetector() {
  const files = await FilesetResolver.forVisionTasks(new URL('../vendor/mediapipe/wasm', import.meta.url).href);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: new URL('../models/pose_landmarker_lite.task', import.meta.url).href, delegate },
    runningMode: 'VIDEO',
    numPoses: 4,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    return await PoseLandmarker.createFromOptions(files, options('GPU'));
  } catch (error) {
    console.warn('Placa de vídeo indisponível, usando o processador:', error);
    return await PoseLandmarker.createFromOptions(files, options('CPU'));
  }
}

/** Converte a posição de um ponto da imagem da câmera para a tela (a imagem é "esticada" para cobrir a tela). */
function videoToScreen() {
  const W = window.innerWidth, H = window.innerHeight;
  const vw = video.videoWidth, vh = video.videoHeight;
  const scale = Math.max(W / vw, H / vh);
  const offsetX = (W - vw * scale) / 2;
  const offsetY = (H - vh * scale) / 2;
  return (p) => ({ x: p.x * vw * scale + offsetX, y: p.y * vh * scale + offsetY, visibility: p.visibility });
}

function detect(now) {
  if (!state.detector || state.detecting || video.readyState < 2) return;
  if (video.currentTime === state.lastVideoTime) return;
  state.lastVideoTime = video.currentTime;
  state.detecting = true;
  try {
    const result = state.detector.detectForVideo(video, now);
    const toScreen = videoToScreen();
    state.bodies = (result.landmarks || []).map((pose) => buildBody(pose.map(toScreen)));
  } catch (error) {
    console.error(error);
  } finally {
    state.detecting = false;
  }
}

// ---------- Tiro ----------
function center() {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

function muzzlePoint() {
  const W = window.innerWidth, H = window.innerHeight;
  return { x: W - 150, y: H - 70 };
}

function updateAmmo() {
  const ammo = $('ammo');
  ammo.textContent = `${state.ammo} / ${state.weapon.magazine}`;
  ammo.classList.toggle('low', state.ammo <= 3);
}

function reload() {
  const now = performance.now();
  if (state.reloadingUntil > now || state.ammo === state.weapon.magazine) return;
  state.reloadingUntil = now + state.weapon.reloadTime;
  sounds.reload();
  $('weapon').classList.add('reloading');
  $('reload-bar').classList.add('active');
  setTimeout(() => {
    state.ammo = state.weapon.magazine;
    state.reloadingUntil = 0;
    $('weapon').classList.remove('reloading');
    $('reload-bar').classList.remove('active');
    updateAmmo();
  }, state.weapon.reloadTime);
}

function fire() {
  const now = performance.now();
  if (state.reloadingUntil > now) return;
  if (now - state.lastShot < state.weapon.fireDelay) return;
  if (state.ammo <= 0) {
    sounds.empty();
    reload();
    return;
  }
  state.lastShot = now;
  state.ammo -= 1;
  updateAmmo();
  sounds.shot();
  navigator.vibrate?.(20);

  const weaponEl = $('weapon');
  weaponEl.classList.add('recoil');
  crosshair.classList.add('kick');
  setTimeout(() => { weaponEl.classList.remove('recoil'); crosshair.classList.remove('kick'); }, 90);

  const target = center();
  state.effects.push({ type: 'beam', from: muzzlePoint(), to: target, born: now, life: 140 });

  const hit = findTarget(state.bodies, target);
  if (hit) {
    const damage = damageFor(state.weapon, hit.zone);
    const points = POINTS[hit.zone];
    state.score += points;
    state.hits += 1;
    if (hit.zone === 'head') {
      state.headshots += 1;
      sounds.headshot();
    } else {
      sounds.hit();
    }
    const text = hit.zone === 'head'
      ? `CABEÇA! −100%  +${points}`
      : `${ZONE_NAMES[hit.zone]} −${Math.round(damage * 100)}%  +${points}`;
    state.effects.push({ type: 'hitmark', at: target, born: now, life: 260, headshot: hit.zone === 'head' });
    state.effects.push({ type: 'text', text, at: { x: target.x, y: target.y - 60 }, born: now, life: 1100, color: hit.zone === 'head' ? '#ffd23c' : '#ff3b4e' });
    $('score').textContent = `${state.score} pts`;
    $('stats').textContent = `${state.hits} acerto${state.hits === 1 ? '' : 's'} · ${state.headshots} na cabeça`;
  } else {
    state.effects.push({ type: 'text', text: 'errou', at: { x: target.x, y: target.y - 60 }, born: now, life: 600, color: 'rgba(255,255,255,.75)' });
  }

  if (state.ammo === 0) setTimeout(reload, 250);
}

// ---------- Desenho ----------
function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawSkeleton() {
  g.lineWidth = 2;
  for (const body of state.bodies) {
    if (body.head) {
      g.strokeStyle = 'rgba(255,210,60,.8)';
      g.beginPath();
      g.arc(body.head.x, body.head.y, body.head.r, 0, Math.PI * 2);
      g.stroke();
    }
    if (body.torso) {
      g.strokeStyle = 'rgba(255,59,78,.75)';
      g.beginPath();
      body.torso.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.stroke();
    }
    g.strokeStyle = 'rgba(60,242,255,.55)';
    for (const limb of body.limbs) {
      g.lineWidth = limb.w * 2;
      g.lineCap = 'round';
      g.globalAlpha = 0.25;
      g.beginPath();
      g.moveTo(limb.a.x, limb.a.y);
      g.lineTo(limb.b.x, limb.b.y);
      g.stroke();
      g.globalAlpha = 1;
    }
    g.lineWidth = 2;
  }
}

function drawEffects(now) {
  state.effects = state.effects.filter((e) => now - e.born < e.life);
  for (const e of state.effects) {
    const t = (now - e.born) / e.life;
    if (e.type === 'beam') {
      g.save();
      g.globalAlpha = 1 - t;
      g.strokeStyle = state.weapon.color;
      g.shadowColor = state.weapon.color;
      g.shadowBlur = 18;
      g.lineCap = 'round';
      g.lineWidth = 7 * (1 - t) + 1;
      g.beginPath();
      g.moveTo(e.from.x, e.from.y);
      g.lineTo(e.to.x, e.to.y);
      g.stroke();
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.stroke();
      g.restore();
      // brilho na ponta da arma
      g.save();
      g.globalAlpha = 1 - t;
      g.fillStyle = state.weapon.color;
      g.shadowColor = state.weapon.color;
      g.shadowBlur = 25;
      g.beginPath();
      g.arc(e.from.x, e.from.y, 14 * (1 - t) + 4, 0, Math.PI * 2);
      g.fill();
      g.restore();
    } else if (e.type === 'hitmark') {
      const s = 14 + 10 * t;
      g.save();
      g.globalAlpha = 1 - t;
      g.strokeStyle = e.headshot ? '#ffd23c' : '#fff';
      g.lineWidth = 4;
      g.beginPath();
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        g.moveTo(e.at.x + dx * s * 0.4, e.at.y + dy * s * 0.4);
        g.lineTo(e.at.x + dx * s, e.at.y + dy * s);
      }
      g.stroke();
      g.restore();
    } else if (e.type === 'text') {
      g.save();
      g.globalAlpha = 1 - t * t;
      g.font = '800 22px -apple-system, system-ui, sans-serif';
      g.textAlign = 'center';
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(0,0,0,.7)';
      g.fillStyle = e.color;
      const y = e.at.y - 30 * t;
      g.strokeText(e.text, e.at.x, y);
      g.fillText(e.text, e.at.x, y);
      g.restore();
    }
  }
}

function updateCrosshair() {
  const hit = findTarget(state.bodies, center());
  state.target = hit;
  crosshair.classList.toggle('on-target', Boolean(hit));
  if (hit) {
    const size = Math.min(window.innerWidth, window.innerHeight);
    zoneLabel.textContent = `${ZONE_NAMES[hit.zone]} · ${distanceLabel(hit.body, size)}`;
  } else {
    zoneLabel.textContent = state.bodies.length ? '' : 'procurando pessoas…';
    zoneLabel.style.color = state.bodies.length ? '' : 'rgba(255,255,255,.7)';
  }
  if (hit) zoneLabel.style.color = '';
}

function updateReloadBar(now) {
  if (state.reloadingUntil > now) {
    const done = 1 - (state.reloadingUntil - now) / state.weapon.reloadTime;
    $('reload-bar').firstElementChild.style.width = `${Math.round(done * 100)}%`;
  }
}

function loop(now) {
  detect(now);
  g.clearRect(0, 0, window.innerWidth, window.innerHeight);
  if (state.showSkeleton) drawSkeleton();
  drawEffects(now);
  updateCrosshair();
  updateReloadBar(now);
  requestAnimationFrame(loop);
}

// ---------- Botões ----------
function bindControls() {
  const press = (el, action) => {
    el.addEventListener('pointerdown', (event) => { event.preventDefault(); action(); });
  };
  press($('fire'), fire);
  press($('reload'), reload);
  $('toggle-skeleton').addEventListener('click', () => {
    state.showSkeleton = !state.showSkeleton;
    $('toggle-skeleton').textContent = `Mostrar corpo: ${state.showSkeleton ? 'sim' : 'não'}`;
    $('toggle-skeleton').setAttribute('aria-pressed', String(state.showSkeleton));
  });
  // Evita zoom e rolagem acidentais com o dedo.
  document.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
  document.addEventListener('dblclick', (event) => event.preventDefault());
}

async function keepScreenOn() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch { /* nem todo celular deixa; tudo bem */ }
}

async function start() {
  unlockAudio();
  $('start').classList.add('hidden');
  showMessage('Ligando a câmera…');
  try {
    await startCamera();
  } catch (error) {
    console.error(error);
    showMessage(
      'Não consegui usar a câmera.\n\n' +
      'iPhone: abra Ajustes › Apps › Safari › Câmera e escolha "Permitir".\n' +
      'Android: toque no cadeado ao lado do endereço do site › Permissões › Câmera › Permitir.\n\n' +
      'Depois toque em "Tentar de novo".',
      true,
    );
    return;
  }
  showMessage('Preparando a mira…\n(na primeira vez pode levar alguns segundos)');
  try {
    state.detector = await startDetector();
  } catch (error) {
    console.error(error);
    showMessage('Não consegui preparar o detector de pessoas.\nVerifique a internet e tente de novo.', true);
    return;
  }
  hideMessage();
  $('hud-top').classList.remove('hidden');
  $('hud-bottom').classList.remove('hidden');
  keepScreenOn();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepScreenOn(); });
  requestAnimationFrame(loop);
  window.__dueloReady = true;
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);
bindControls();
updateAmmo();
$('start-button').addEventListener('click', start);
requireAccess(() => $('start').classList.remove('hidden'));
$('message-button').addEventListener('click', () => {
  if (state.detector) return location.reload();
  hideMessage();
  start();
});
