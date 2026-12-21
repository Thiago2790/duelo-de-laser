// As armas do jogo. Os números podem ser ajustados depois.
// damage: quanto tira de vida no tórax (0 a 1). Cabeça é sempre 100%.
// Braços e pernas tiram metade do tórax.
export const WEAPONS = {
  faisca: {
    name: 'Faísca',
    kind: 'pistola',
    price: 0,
    damage: 0.25,
    magazine: 12,
    fireDelay: 250,   // ms entre um tiro e outro
    reloadTime: 1600, // ms para recarregar
    color: '#3cf2ff',
  },
};

export const POINTS = { head: 30, torso: 10, limb: 5 };

export function damageFor(weapon, zone) {
  if (zone === 'head') return 1;
  if (zone === 'torso') return weapon.damage;
  if (zone === 'limb') return weapon.damage / 2;
  return 0;
}
