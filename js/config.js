// Endereço do "quadro de avisos" (Firebase) onde os celulares trocam recados.
// Estas chaves podem ficar no site: o que protege os dados são as regras do banco.
export const firebaseConfig = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

// Para testes no computador do Claude (?emulador na barra de endereço).
export const emulatorConfig = {
  apiKey: 'demo-key',
  projectId: 'demo-duelo',
  databaseURL: 'http://127.0.0.1:9000?ns=demo-duelo',
};
