// Etapa 1 · Treino de mira: câmera + detector de corpo + pistola Faísca.
import { FilesetResolver, PoseLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { buildBody, findTarget, distanceLabel } from './zones.js';
import { WEAPONS, POINTS, damageFor } from './weapons.js';
import { unlockAudio, sounds } from './audio.js';
import { requireAccess } from './gate.js';
import * as net from './net.js';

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
  mode: 'menu',      // 'practice' | 'duel'
  engineReady: false,
  room: null,        // dados da sala (do quadro de avisos)
  roomCode: null,
  matchId: null,
  eliminated: false,
  seenEvents: new Set(),
  unwatch: [],
};

const MATCH_DURATION = 3 * 60 * 1000;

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

function canFire() {
  if (state.mode === 'practice') return true;
  if (state.mode !== 'duel' || !state.room?.meta) return false;
  const meta = state.room.meta;
  return meta.state === 'match' && net.serverNow() >= meta.startAt && !state.eliminated;
}

function fire() {
  const now = performance.now();
  if (!canFire()) return;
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

  // Nos testes automáticos (?emulador) dá para "fingir" que tem alguém na mira.
  const hit = window.__forceZone ? { zone: window.__forceZone, body: {} } : findTarget(state.bodies, target);
  if (hit) {
    const damage = damageFor(state.weapon, hit.zone);
    const points = POINTS[hit.zone];
    if (state.mode === 'duel') {
      const enemy = enemyId();
      if (enemy) net.sendHit(state.roomCode, state.matchId, enemy, hit.zone, damage, points).catch(console.error);
    }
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
  if (state.mode === 'duel') updateDuelClock();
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

// ---------- Câmera + detector (uma vez só) ----------
let enginePromise = null;
function ensureEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      try {
        await startCamera();
      } catch (error) {
        console.error(error);
        throw new Error(
          'Não consegui usar a câmera.\n\n' +
          'iPhone: abra Ajustes › Apps › Safari › Câmera e escolha "Permitir".\n' +
          'Android: toque no cadeado ao lado do endereço do site › Permissões › Câmera › Permitir.\n\n' +
          'Depois toque em "Tentar de novo".');
      }
      try {
        state.detector = await startDetector();
      } catch (error) {
        console.error(error);
        throw new Error('Não consegui preparar o detector de pessoas.\nVerifique a internet e tente de novo.');
      }
      state.engineReady = true;
      keepScreenOn();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) keepScreenOn(); });
      requestAnimationFrame(loop);
      window.__dueloReady = true;
    })();
    enginePromise.catch(() => { enginePromise = null; });
  }
  return enginePromise;
}

// ---------- Telas ----------
const PANELS = ['start', 'lobby', 'result', 'message'];
function showPanel(id) {
  for (const panel of PANELS) $(panel).classList.toggle('hidden', panel !== id);
}
function showGameHud(mode) {
  $('hud-top').classList.toggle('hidden', mode !== 'practice');
  $('hud-duel').classList.toggle('hidden', mode !== 'duel');
  $('hud-bottom').classList.toggle('hidden', mode === 'menu');
  crosshair.classList.toggle('hidden', mode === 'menu');
  zoneLabel.classList.toggle('hidden', mode === 'menu');
}
function menuError(text) {
  $('menu-error').textContent = text || '';
  $('menu-error').classList.toggle('hidden', !text);
}
function playerName() {
  const name = $('player-name').value.trim().slice(0, 14);
  if (name) localStorage.setItem('duelo-nome', name);
  return name;
}

function bigText(html, ms = 1500) {
  const el = $('big-text');
  el.innerHTML = html;
  el.classList.remove('hidden');
  clearTimeout(bigText.timer);
  if (ms) bigText.timer = setTimeout(() => el.classList.add('hidden'), ms);
}

// ---------- Treino ----------
async function startPractice() {
  unlockAudio();
  showPanel('message');
  showMessage('Preparando a câmera e a mira…\n(na primeira vez pode levar alguns segundos)');
  try {
    await ensureEngine();
  } catch (error) {
    showMessage(error.message, true);
    return;
  }
  state.mode = 'practice';
  showPanel(null);
  hideMessage();
  showGameHud('practice');
}

// ---------- Duelo ----------
function enemyId() {
  const players = state.room?.players || {};
  return Object.keys(players).find((id) => id !== net.myId() && players[id].online !== false) || null;
}

async function enterRoom(action) {
  unlockAudio();
  menuError('');
  const name = playerName();
  if (!name) { menuError('Digite o seu nome primeiro.'); $('player-name').focus(); return; }
  if (!net.isOnlineAvailable()) { menuError('O jogo online ainda não foi ligado. Por enquanto, use "Treinar sozinho".'); return; }
  $('create-room').disabled = true;
  $('join-room').disabled = true;
  try {
    const code = action === 'create'
      ? await net.createRoom(name)
      : await net.joinRoom($('room-code').value, name);
    state.roomCode = code;
    state.mode = 'duel';
    $('lobby-code').textContent = code;
    showPanel('lobby');
    state.unwatch.push(net.watchRoom(code, onRoomChange));
    state.unwatch.push(net.watchEvents(code, onEvent));
    ensureEngine().catch((error) => { showPanel('message'); showMessage(error.message, true); });
  } catch (error) {
    console.error(error);
    menuError(error.message || 'Não consegui entrar na sala. Verifique a internet.');
  } finally {
    $('create-room').disabled = false;
    $('join-room').disabled = false;
  }
}

async function leaveRoom() {
  const code = state.roomCode;
  for (const stop of state.unwatch) stop();
  state.unwatch = [];
  state.room = null;
  state.roomCode = null;
  state.matchId = null;
  state.mode = 'menu';
  showGameHud('menu');
  showPanel('start');
  await net.leaveRoom(code).catch(console.error);
}

function renderLobby(room) {
  const players = room.players || {};
  const list = $('lobby-players');
  list.innerHTML = '';
  for (const [id, p] of Object.entries(players)) {
    if (p.online === false) continue;
    const li = document.createElement('li');
    li.className = p.team;
    li.textContent = p.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = `${p.team === 'red' ? 'Vermelho' : 'Azul'}${id === room.meta.host ? ' · dono' : ''}${id === net.myId() ? ' · você' : ''}`;
    li.appendChild(tag);
    list.appendChild(li);
  }
  const isHost = room.meta.host === net.myId();
  const count = Object.values(players).filter((p) => p.online !== false).length;
  $('lobby-start').classList.toggle('hidden', !isHost);
  $('lobby-start').disabled = count < 2 || !state.engineReady;
  $('lobby-wait').textContent = count < 2
    ? 'Esperando o adversário entrar…'
    : !state.engineReady ? 'Preparando a câmera…'
    : isHost ? 'Tudo pronto! Toque em "Começar duelo".' : 'Esperando o dono da sala começar…';
}

function onRoomChange(room) {
  if (!room || !room.meta) {
    leaveRoom();
    menuError('A sala foi fechada.');
    return;
  }
  const previous = state.room;
  state.room = room;
  const meta = room.meta;
  const me = room.players?.[net.myId()];

  if (meta.state === 'lobby') {
    showGameHud('menu');
    showPanel('lobby');
    renderLobby(room);
  } else if (meta.state === 'match') {
    if (meta.matchId !== state.matchId) {
      // Partida nova (ou revanche)
      state.matchId = meta.matchId;
      state.eliminated = false;
      state.score = 0; state.hits = 0; state.headshots = 0;
      state.ammo = state.weapon.magazine;
      updateAmmo();
      state.seenEvents.clear();
    }
    showPanel(null);
    hideMessage();
    showGameHud('duel');
    if (me && me.hp <= 0) state.eliminated = true;
  } else if (meta.state === 'finished') {
    if (previous?.meta?.state !== 'finished') showResult(room);
  }
  updateDuelHud();
}

function updateDuelHud() {
  const room = state.room;
  if (!room?.players) return;
  const me = room.players[net.myId()];
  const enemy = room.players[enemyId()];
  const paint = (prefix, player) => {
    const hp = player ? Math.max(0, player.hp ?? 1) : 0;
    $(`${prefix}-name`).textContent = player ? player.name : 'Saiu da sala';
    $(`${prefix}-score`).textContent = `${player?.score ?? 0} pts · ${Math.round(hp * 100)}%`;
    const bar = $(`${prefix}-bar`);
    bar.style.width = `${hp * 100}%`;
    bar.style.background = hp > 0.5 ? 'var(--ok)' : hp > 0.25 ? 'var(--warn)' : 'var(--danger)';
  };
  paint('me', me);
  paint('enemy', enemy);
}

function updateDuelClock() {
  const meta = state.room?.meta;
  if (!meta || meta.state !== 'match') return;
  const now = net.serverNow();
  if (now < meta.startAt) {
    const left = Math.ceil((meta.startAt - now) / 1000);
    bigText(`${left}<small>prepare-se!</small>`, 0);
    $('timer').textContent = '3:00';
    return;
  }
  if (!$('big-text').classList.contains('hidden') && $('big-text').textContent.includes('prepare-se')) {
    bigText('VALENDO!', 700);
  }
  const left = Math.max(0, meta.endAt - now);
  const min = Math.floor(left / 60000);
  const sec = Math.floor((left % 60000) / 1000);
  $('timer').textContent = `${min}:${String(sec).padStart(2, '0')}`;
  // Acabou o tempo: o dono da sala decide quem ganhou (mais vida).
  if (left === 0 && meta.host === net.myId() && !updateDuelClock.finishing) {
    updateDuelClock.finishing = true;
    const players = Object.values(state.room.players || {});
    const life = (team) => players.filter((p) => p.team === team).reduce((sum, p) => sum + Math.max(0, p.hp ?? 0), 0);
    const red = life('red'), blue = life('blue');
    const winner = red === blue ? 'draw' : red > blue ? 'red' : 'blue';
    net.finishMatch(state.roomCode, winner).finally(() => { updateDuelClock.finishing = false; });
  }
}

async function onEvent(event) {
  if (!event || event.matchId !== state.matchId) return;
  const key = `${event.type}:${event.from || event.who}:${event.t}`;
  if (state.seenEvents.has(key)) return;
  state.seenEvents.add(key);
  const me = net.myId();
  const players = state.room?.players || {};

  if (event.type === 'hit' && event.to === me && !state.eliminated) {
    // Levei um tiro!
    const hp = await net.applyDamage(state.roomCode, event.damage);
    $('hit-flash').classList.add('show');
    setTimeout(() => $('hit-flash').classList.remove('show'), 60);
    navigator.vibrate?.(event.zone === 'head' ? [80, 40, 160] : 120);
    sounds.hurt();
    const shooter = players[event.from]?.name || 'Adversário';
    if (hp <= 0) {
      state.eliminated = true;
      bigText(`ELIMINADO<small>${event.zone === 'head' ? 'tiro na cabeça' : 'por'} ${shooter}</small>`, 3000);
      await net.announceElimination(state.roomCode, state.matchId, event.from);
      // Se todo o meu time caiu, o outro time ganhou.
      const myTeam = players[me]?.team;
      const fresh = state.room?.players || {};
      const teamAlive = Object.entries(fresh).some(([id, p]) => p.team === myTeam && id !== me && p.online !== false && (p.hp ?? 1) > 0);
      if (!teamAlive) await net.finishMatch(state.roomCode, myTeam === 'red' ? 'blue' : 'red');
    } else {
      const where = { head: 'na cabeça', torso: 'no tórax', limb: 'no braço/perna' }[event.zone];
      bigText(`<small>${shooter} te acertou ${where}</small>−${Math.round(event.damage * 100)}%`, 900);
    }
  } else if (event.type === 'eliminated' && event.by === me) {
    await net.addScore(state.roomCode, 20);
    sounds.headshot();
    bigText(`ELIMINOU ${players[event.who]?.name || ''}!<small>+20 pontos</small>`, 2000);
  }
}

function showResult(room) {
  const meta = room.meta;
  const players = room.players || {};
  const myTeam = players[net.myId()]?.team;
  const title = $('result-title');
  title.className = '';
  if (meta.winner === 'draw') {
    title.textContent = 'EMPATE';
  } else if (meta.winner === myTeam) {
    title.textContent = 'VITÓRIA!';
    title.classList.add('win');
  } else {
    title.textContent = 'DERROTA';
    title.classList.add('lose');
  }
  const rows = Object.entries(players)
    .sort((a, b) => (b[1].score || 0) - (a[1].score || 0))
    .map(([id, p]) => `<tr class="${id === net.myId() ? 'me' : ''}"><td>${escapeHtml(p.name)}</td><td>${p.score || 0}</td><td>${p.hits || 0}</td><td>${p.headshots || 0}</td><td>${Math.round(Math.max(0, p.hp ?? 0) * 100)}%</td></tr>`)
    .join('');
  $('result-table').innerHTML = `<tr><th>Jogador</th><th>Pontos</th><th>Acertos</th><th>Cabeça</th><th>Vida</th></tr>${rows}`;
  const isHost = meta.host === net.myId();
  $('result-again').classList.toggle('hidden', !isHost);
  $('result-wait').textContent = isHost ? '' : 'Esperando o dono da sala pedir revanche…';
  $('big-text').classList.add('hidden');
  showGameHud('menu');
  showPanel('result');
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Início ----------
resizeCanvas();
window.addEventListener('resize', resizeCanvas);
bindControls();
updateAmmo();
showGameHud('menu');
$('player-name').value = localStorage.getItem('duelo-nome') || '';
$('start-button').addEventListener('click', startPractice);
$('create-room').addEventListener('click', () => enterRoom('create'));
$('join-room').addEventListener('click', () => enterRoom('join'));
$('lobby-leave').addEventListener('click', leaveRoom);
$('result-leave').addEventListener('click', leaveRoom);
$('lobby-start').addEventListener('click', () => net.startMatch(state.roomCode, state.room, MATCH_DURATION).catch(console.error));
$('result-again').addEventListener('click', () => net.startMatch(state.roomCode, state.room, MATCH_DURATION).catch(console.error));
$('message-button').addEventListener('click', () => {
  if (state.engineReady) return location.reload();
  if (state.mode === 'duel') { ensureEngine().then(() => showPanel('lobby'), (e) => showMessage(e.message, true)); return; }
  startPractice();
});
// Quando a câmera fica pronta, atualiza a sala de espera.
setInterval(() => { if (state.room?.meta?.state === 'lobby') renderLobby(state.room); }, 1000);
requireAccess(() => showPanel('start'));
