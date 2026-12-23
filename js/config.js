// Endereço do "quadro de avisos" (Firebase) onde os celulares trocam recados.
// Estas chaves podem ficar no site: o que protege os dados são as regras do banco.
export const firebaseConfig = {
  apiKey: 'AIzaSyBXIRTy0DQc4VSHg3eA-XljvRuYvxY2N14',
  authDomain: 'duelo-de-laser.firebaseapp.com',
  databaseURL: 'https://duelo-de-laser-default-rtdb.firebaseio.com',
  projectId: 'duelo-de-laser',
  storageBucket: 'duelo-de-laser.firebasestorage.app',
  messagingSenderId: '726506655259',
  appId: '1:726506655259:web:611caf3a9ff25a6469b2be',
};

// Para testes no computador do Claude (?emulador na barra de endereço).
export const emulatorConfig = {
  apiKey: 'demo-key',
  projectId: 'demo-duelo',
  databaseURL: 'http://127.0.0.1:9000?ns=demo-duelo',
};
