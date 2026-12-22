# Duelo de Laser

Jogo original de batalha de laser pela câmera do celular, para jogar com amigos
no mesmo lugar. Abre por um link no navegador (iPhone e Android), sem instalar nada.

## Como funciona
- `index.html`, `style.css`, `js/`: o jogo (site sem etapa de montagem).
- `vendor/mediapipe/` e `models/`: detector de corpo que roda dentro do celular
  (a imagem da câmera nunca sai do aparelho).
- `.github/workflows/site.yml`: publica o site no GitHub Pages a cada mudança.

## Regras combinadas
- Times 1x1, 2x2 ou 3x3, por rounds (ganha quem vencer 5), com compra de armas no início de cada round.
- Uma vida (100%). Cabeça tira 100%; tórax tira conforme a arma; braços e pernas tiram metade do tórax.
- Pontos: cabeça +30, tórax +10, braço/perna +5, eliminação +20, inocente −15.
- Pessoa na câmera que não está jogando é "inocente"; acertá-la tira pontos e créditos.
- Armas: Faísca (pistola), Vespa (rajada), Estouro (espingarda), Trovão (fuzil), Falcão (longo alcance), colete.

## Etapas
- [x] Etapa 1: mira com detector de corpo e pistola Faísca (treino)
- [x] Etapa 2: duelo 1x1 com salas, barra de vida e pontos (falta ligar o Firebase)
- [ ] Etapa 3: times 2x2 e 3x3, escaneamento da roupa e inocentes
- [ ] Etapa 4: rounds, loja, créditos e as 5 armas
- [ ] Etapa 5: acabamento (tela de armas configurável, vitória, sons, ícone, segurança)
