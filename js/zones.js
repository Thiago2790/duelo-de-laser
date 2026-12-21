// Descobre em qual parte do corpo a mira está: cabeça, tórax ou braços/pernas.
// Recebe os "pontos do corpo" que o detector encontra (nariz, ombros, quadris…).

// Números dos pontos do detector de corpo.
const P = {
  nose: 0, leftEye: 2, rightEye: 5, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16, leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
};

const MIN_VISIBLE = 0.45;

function seen(p) {
  return p && (p.visibility === undefined || p.visibility >= MIN_VISIBLE);
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mid(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Distância de um ponto até um segmento de reta. */
function distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function insidePolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Aumenta um polígono a partir do centro dele. */
function grow(poly, factor) {
  const c = poly.reduce((s, p) => ({ x: s.x + p.x / poly.length, y: s.y + p.y / poly.length }), { x: 0, y: 0 });
  return poly.map((p) => ({ x: c.x + (p.x - c.x) * factor, y: c.y + (p.y - c.y) * factor }));
}

/**
 * Monta as "áreas de acerto" de uma pessoa, já em pixels da tela.
 * @param {Array<{x:number,y:number,visibility?:number}>} pts pontos em pixels da tela
 */
export function buildBody(pts) {
  const ls = pts[P.leftShoulder], rs = pts[P.rightShoulder];
  const lh = pts[P.leftHip], rh = pts[P.rightHip];
  const headPts = [P.nose, P.leftEye, P.rightEye, P.leftEar, P.rightEar].map((i) => pts[i]).filter(seen);

  const hasShoulders = seen(ls) && seen(rs);
  const shoulderWidth = hasShoulders ? dist(ls, rs) : 0;

  // Cabeça: um círculo em volta do rosto.
  let head = null;
  if (headPts.length >= 2) {
    const center = headPts.reduce((s, p) => ({ x: s.x + p.x / headPts.length, y: s.y + p.y / headPts.length }), { x: 0, y: 0 });
    const ears = seen(pts[P.leftEar]) && seen(pts[P.rightEar]) ? dist(pts[P.leftEar], pts[P.rightEar]) : 0;
    const spread = Math.max(...headPts.map((p) => dist(p, center)));
    const radius = Math.max(ears * 0.75, shoulderWidth * 0.33, spread * 1.6, 12);
    head = { x: center.x, y: center.y - radius * 0.15, r: radius };
  }

  // Tórax: do ombro até o quadril. Se o quadril não aparece, estima.
  let torso = null;
  if (hasShoulders) {
    let hipL = lh, hipR = rh;
    if (!(seen(lh) && seen(rh))) {
      const down = shoulderWidth * 1.3;
      hipL = { x: ls.x, y: ls.y + down };
      hipR = { x: rs.x, y: rs.y + down };
    }
    torso = grow([ls, rs, hipR, hipL], 1.12);
  }

  // Braços e pernas: "salsichas" em volta de cada osso.
  const limbs = [];
  const armWidth = Math.max(shoulderWidth * 0.2, 10);
  const legWidth = Math.max(shoulderWidth * 0.26, 12);
  const bones = [
    [P.leftShoulder, P.leftElbow, armWidth], [P.leftElbow, P.leftWrist, armWidth],
    [P.rightShoulder, P.rightElbow, armWidth], [P.rightElbow, P.rightWrist, armWidth],
    [P.leftHip, P.leftKnee, legWidth], [P.leftKnee, P.leftAnkle, legWidth],
    [P.rightHip, P.rightKnee, legWidth], [P.rightKnee, P.rightAnkle, legWidth],
  ];
  for (const [a, b, w] of bones) {
    if (seen(pts[a]) && seen(pts[b])) limbs.push({ a: pts[a], b: pts[b], w });
  }

  // Tamanho na tela, para estimar se a pessoa está perto ou longe.
  const size = shoulderWidth || (head ? head.r * 3 : 0);
  return { head, torso, limbs, size };
}

/**
 * Qual parte do corpo está no ponto (a mira)?
 * @returns {"head"|"torso"|"limb"|null}
 */
export function zoneAt(body, point) {
  if (body.head && dist(point, body.head) <= body.head.r) return 'head';
  if (body.torso && insidePolygon(point, body.torso)) return 'torso';
  for (const limb of body.limbs) {
    if (distToSegment(point, limb.a, limb.b) <= limb.w) return 'limb';
  }
  return null;
}

/** Perto, médio ou longe, pelo tamanho da pessoa na tela. */
export function distanceLabel(body, screenSize) {
  const ratio = body.size / screenSize;
  if (ratio > 0.22) return 'perto';
  if (ratio > 0.09) return 'médio';
  return 'longe';
}

/**
 * Procura quem está na mira. Se tiver mais de uma pessoa, fica com a
 * mais próxima (a que aparece maior).
 */
export function findTarget(bodies, point) {
  let best = null;
  for (const body of bodies) {
    const zone = zoneAt(body, point);
    if (zone && (!best || body.size > best.body.size)) best = { body, zone };
  }
  return best;
}
