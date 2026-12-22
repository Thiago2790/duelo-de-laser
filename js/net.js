// Conversa entre os celulares pela internet, usando o "quadro de avisos" (Firebase).
// Cada sala tem um código de 4 letras. Os celulares escrevem recados
// ("acertei o João na cabeça") e leem os recados dos outros na hora.
import {
  initializeApp, getAuth, signInAnonymously, connectAuthEmulator,
  getDatabase, ref, set, update, get, push, onValue, onChildAdded, onDisconnect,
  serverTimestamp, runTransaction, connectDatabaseEmulator, remove,
} from '../vendor/firebase.mjs';
import { firebaseConfig, emulatorConfig } from './config.js';

const useEmulator = new URLSearchParams(location.search).has('emulador');
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

let db = null;
let uid = null;
let offset = 0;

export function isOnlineAvailable() {
  return useEmulator || Boolean(firebaseConfig.apiKey && firebaseConfig.databaseURL);
}

export function myId() {
  return uid;
}

/** Hora do servidor (igual em todos os celulares). */
export function serverNow() {
  return Date.now() + offset;
}

export async function connect() {
  if (db) return uid;
  const app = initializeApp(useEmulator ? emulatorConfig : firebaseConfig);
  const auth = getAuth(app);
  db = getDatabase(app);
  if (useEmulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
  const credential = await signInAnonymously(auth);
  uid = credential.user.uid;
  onValue(ref(db, '.info/serverTimeOffset'), (snap) => { offset = snap.val() || 0; });
  return uid;
}

function newPlayer(name, team) {
  return { name, team, hp: 1, score: 0, hits: 0, headshots: 0, online: true, joinedAt: serverTimestamp() };
}

function randomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) code += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  return code;
}

function watchPresence(code) {
  const online = ref(db, `rooms/${code}/players/${uid}/online`);
  set(online, true);
  onDisconnect(online).set(false);
}

export async function createRoom(name) {
  await connect();
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = randomCode();
    const metaRef = ref(db, `rooms/${code}/meta`);
    const result = await runTransaction(metaRef, (current) => {
      if (current) return undefined; // já existe: tenta outro código
      return { host: uid, state: 'lobby', mode: '1x1', createdAt: Date.now() };
    });
    if (result.committed) {
      await set(ref(db, `rooms/${code}/players/${uid}`), newPlayer(name, 'red'));
      watchPresence(code);
      return code;
    }
  }
  throw new Error('Não consegui criar a sala. Tente de novo.');
}

export async function joinRoom(code, name) {
  await connect();
  code = code.trim().toUpperCase();
  const snap = await get(ref(db, `rooms/${code}`));
  const room = snap.val();
  if (!room || !room.meta) throw new Error('Sala não encontrada. Confira o código.');
  const players = room.players || {};
  if (!players[uid]) {
    const active = Object.values(players).filter((p) => p.online !== false);
    if (active.length >= 2) throw new Error('Essa sala já está cheia.');
    if (room.meta.state === 'match') throw new Error('A partida já começou. Espere acabar.');
    const usedTeams = new Set(active.map((p) => p.team));
    const team = usedTeams.has('red') ? 'blue' : 'red';
    await set(ref(db, `rooms/${code}/players/${uid}`), newPlayer(name, team));
  } else {
    await update(ref(db, `rooms/${code}/players/${uid}`), { name });
  }
  watchPresence(code);
  return code;
}

export async function leaveRoom(code) {
  if (!db || !code) return;
  await remove(ref(db, `rooms/${code}/players/${uid}`));
}

/** Avisa sempre que algo muda na sala (jogadores, vidas, situação da partida). */
export function watchRoom(code, callback) {
  return onValue(ref(db, `rooms/${code}`), (snap) => callback(snap.val()));
}

/** Avisa cada recado novo (tiros, eliminações). */
export function watchEvents(code, callback) {
  return onChildAdded(ref(db, `rooms/${code}/events`), (snap) => callback(snap.val()));
}

/** O dono da sala começa (ou recomeça) a partida: todo mundo volta com 100% de vida. */
export async function startMatch(code, room, durationMs) {
  const changes = {};
  for (const id of Object.keys(room.players || {})) {
    changes[`players/${id}/hp`] = 1;
    changes[`players/${id}/score`] = 0;
    changes[`players/${id}/hits`] = 0;
    changes[`players/${id}/headshots`] = 0;
  }
  const startAt = serverNow() + 4000;
  changes['meta/state'] = 'match';
  changes['meta/matchId'] = `m${startAt}`;
  changes['meta/startAt'] = startAt;
  changes['meta/endAt'] = startAt + durationMs;
  changes['meta/winner'] = null;
  changes['events'] = null;
  await update(ref(db, `rooms/${code}`), changes);
}

export async function sendHit(code, matchId, to, zone, damage, points) {
  await push(ref(db, `rooms/${code}/events`), {
    type: 'hit', from: uid, to, zone, damage, matchId, t: serverTimestamp(),
  });
  await addScore(code, points, { hit: true, headshot: zone === 'head' });
}

export async function addScore(code, points, { hit = false, headshot = false } = {}) {
  await runTransaction(ref(db, `rooms/${code}/players/${uid}`), (player) => {
    if (!player) return player;
    player.score = (player.score || 0) + points;
    if (hit) player.hits = (player.hits || 0) + 1;
    if (headshot) player.headshots = (player.headshots || 0) + 1;
    return player;
  });
}

/** Quem levou o tiro desconta a própria vida (assim ninguém perde vida duas vezes). */
export async function applyDamage(code, damage) {
  const result = await runTransaction(ref(db, `rooms/${code}/players/${uid}/hp`), (hp) => {
    const current = typeof hp === 'number' ? hp : 1;
    return Math.max(0, Math.round((current - damage) * 1000) / 1000);
  });
  return result.snapshot.val();
}

export async function announceElimination(code, matchId, by) {
  await push(ref(db, `rooms/${code}/events`), { type: 'eliminated', who: uid, by, matchId, t: serverTimestamp() });
}

export async function finishMatch(code, winner) {
  await runTransaction(ref(db, `rooms/${code}/meta`), (meta) => {
    if (!meta || meta.state !== 'match') return meta;
    meta.state = 'finished';
    meta.winner = winner;
    return meta;
  });
}
