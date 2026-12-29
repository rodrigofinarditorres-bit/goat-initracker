# GOAT iniciativa

Ordem de turnos para D&D: o mestre abre a sala, os jogadores entram pelo celular com um código de 4 números.

## Rodar

Precisa só do Node 20 ou mais novo; não há dependências para instalar.

    npm start     # http://localhost:3000
    npm test

Na mesma rede Wi-Fi, os celulares abrem `http://IP-DO-COMPUTADOR:3000`.

## Publicar na internet (Render)

1. Coloque esta pasta em um repositório no GitHub.
2. No Render, escolha New > Blueprint e aponte para o repositório. O `render.yaml` já traz a configuração.
3. Abra o endereço gerado no celular e use "Adicionar à tela de início".

Rode uma única instância: as salas ficam na memória, com cópia em `data/salas.json`
(mude com `DATA_FILE`). Em hospedagem gratuita o disco some quando o servidor reinicia ou
adormece, e as salas abertas se perdem. Salas sem uso são apagadas após 24 horas.

## Regras adotadas

- Ordem: maior iniciativa; no empate, maior Destreza; depois jogadores antes de inimigos.
- Talento Alerta: o jogador responde se tem, e o app soma 5 à iniciativa dele.
- Dano: escolha o tipo e o app aplica a ficha. Resistência = metade (arredonda para baixo), imunidade = zero,
  vulnerabilidade = dobro. O campo Cálculo permite forçar outro resultado.
- Cada monstro rola 1d20 + Destreza ao ser adicionado. O PV é a média do livro e pode ser editado.
- PV e CA dos inimigos são enviados apenas ao aparelho do mestre.
- O combate termina quando todos os inimigos chegam a 0 PV. O mestre pode desfazer a última mudança.
- A cada novo combate os jogadores informam uma nova iniciativa.

## Bestiário

`public/monstros.json` guarda os números e as resistências (`r`, `i`, `v`); `public/fichas.json`, as habilidades em
resumos próprios em português. Campo `f` = origem:

- `srd`: System Reference Document 5.1.
- `mm`: PV e CA conferidos no Manual dos Monstros (páginas iniciais, A a D).
- `comp`: números e habilidades conferidos em uma transcrição pública do Manual dos Monstros, não no livro.
- `conferir`: parte da ficha ainda sem confirmação (cinco modrons, Slaad Girino e Zumbi Observador); o app avisa o mestre.

This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the
Coast LLC, available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is
licensed under the Creative Commons Attribution 4.0 International License,
https://creativecommons.org/licenses/by/4.0/legalcode. Nomes traduzidos para o português.

## Imagens

Cada monstro do bestiário aponta (campo `im`) para uma imagem de `public/arte/`. Autoria, licença e link do original
de cada uma estão em `public/creditos.html`; mantenha essa página ao redistribuir.

- Arte do GOAT (arquivos terminados em `-2` ou `-3`): geradas com inteligência artificial para este app.
- Battle for Wesnoth: GPL v2+ ou CC BY-SA 4.0. Fundo, tamanho e, nos dragões, cor alterados; mesma licença.

Inimigos criados pelo mestre usam uma ilustração de https://game-icons.net (CC BY 3.0), de Lorc, Delapouite, Skoll, sbed, Cathelineau,
Carl Olsen, Faithtoken, Caro Asercion e DarkZaitzev, reunidas em `public/icones.svg`. O mestre pode colocar uma imagem
própria: ela fica no aparelho dele e na memória do servidor, visível só para quem está na sala. Não inclua artes
de livros neste repositório.

O jogador pode colocar uma foto do personagem, guardada do mesmo jeito: no aparelho dele e na memória do servidor.

O som da abertura (`public/abertura.mp3`) foi sintetizado para este app. A animação fica no fim de `public/style.css`
e usa os mesmos tempos do som. Muitos navegadores só tocam som depois de um toque na tela.

Fontes Bevan e Alegreya Sans: SIL Open Font License 1.1.
