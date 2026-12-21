// Código de acesso do jogo.
// Aqui fica só a "impressão digital" do código (não o código em si).
// Para trocar o código, troque ACCESS_HASH (peça ao Claude).
const ACCESS_HASH = 'ad45cd1b53ccc689f9ff3a42a828ba5e62c161b6cad2b1c71672010edc458c40';
const STORAGE_KEY = 'duelo-acesso';

async function fingerprint(text) {
  const data = new TextEncoder().encode(text.trim().toUpperCase());
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Mostra a tela de código, se precisar, e avisa quando a pessoa puder entrar. */
export function requireAccess(onAllowed) {
  if (localStorage.getItem(STORAGE_KEY) === ACCESS_HASH) {
    onAllowed();
    return;
  }
  const gate = document.getElementById('gate');
  const input = document.getElementById('gate-input');
  const error = document.getElementById('gate-error');
  gate.classList.remove('hidden');
  document.getElementById('gate-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if ((await fingerprint(input.value)) === ACCESS_HASH) {
      localStorage.setItem(STORAGE_KEY, ACCESS_HASH);
      gate.classList.add('hidden');
      onAllowed();
    } else {
      error.classList.remove('hidden');
      input.select();
    }
  });
}
