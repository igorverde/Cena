# Cena

Editor minimalista de **roteiros** (cinema, séries, teatro) e de **romances**, feito para Linux.

- **Só a página, como vai ser impressa.** Sem barras nem menus. O editor mostra o roteiro já formatado: página de rosto centralizada, negrito, itálico e sublinhado sem asteriscos, números de cena nas margens e as quebras de página numeradas exatamente como no PDF. As marcações aparecem (esmaecidas) só na linha em que o cursor está. Todos os comandos ficam em `Ctrl+K`.
- **Formato aberto.** Os roteiros são arquivos [Fountain](https://fountain.io) (`.fountain`), texto puro. Abrem em qualquer editor, no Beat, Highland, Slugline e afins, e funcionam bem com git.
- **Exporta** PDF no padrão da indústria (página de rosto, cenas numeradas, `(MAIS)`/`(CONT.)`, diálogo duplo, A4 ou Carta), **Final Draft (.fdx)** e Fountain. Também **importa .fdx**.
- **Salva sozinho**: no disco a cada pausa na digitação, com histórico de versões, e **na nuvem** por WebDAV (Nextcloud, ownCloud, Box, Koofr…) ou por uma pasta sincronizada (Dropbox, Google Drive, OneDrive, Syncthing, MEGA). Se dois dispositivos editam ao mesmo tempo, nenhum texto se perde.
- **Correção**:
  - ortografia com dicionário pt-BR (VERO/LibreOffice) ou en-US e dicionário pessoal;
  - correção automática ao digitar (`voce → você`, `nao → não`, maiúscula no início da frase);
  - formatação automática dos elementos (cabeçalhos, nomes, extensões `(V.O.)`/`(O.S.)`, transições) e o comando *Corrigir formatação do roteiro*;
  - gramática com o Claude (`Ctrl+Shift+G`) e, se você quiser, verificação contínua com o LanguageTool.
- **Claude integrado, sempre sob demanda** (ele só lê o texto quando você pede), **pela sua assinatura** (Pro/Max, via Claude Code — sem chave de API nem cobrança extra) ou por chave da API:
  - **notas sobre a cena** em que você está (estrutura, diálogo, ritmo, continuidade, português, formatação) com `Ctrl+Shift+N`;
  - **análise completa** do roteiro;
  - **listas de produção**: cenas, personagens e locações (calculadas na hora, sem IA) e a **decupagem** por cena feita pelo Claude (elenco, figuração, objetos, figurino, maquiagem, arte, veículos, animais, efeitos, som, dublês), exportável em CSV e PDF;
  - **plano de filmagem**: diárias agrupadas por locação, período e elenco, com oitavos de página calculados pela paginação real, exportável em CSV e PDF;
  - **conversa** sobre o roteiro;
  - **edição do texto pelo Claude**: selecione um trecho (ou fique numa cena) e peça a mudança com `Ctrl+Shift+E`, ou marque *Editar o texto* na conversa. As alterações aparecem no próprio texto, com o trecho removido riscado e o novo em verde. Aceite ou rejeite uma a uma (✓/✗) ou todas de uma vez. Se preferir, ative *Aplicar as edições direto* nas configurações; `Ctrl+Z` sempre desfaz.

## Séries: projetos com vários roteiros

Um **projeto** é uma pasta com todos os roteiros da obra, na versão mais recente, mais a bíblia da série:

```
Minha Série/
├── cena.json              ordem dos episódios (JSON legível)
├── Bíblia da série.md     personagens, arcos, regras do mundo
├── 01 - Piloto.fountain
├── 02 - O Projetor.fountain
├── Tratamentos/           cópias congeladas da obra inteira, por data e rótulo
└── Arquivados/            episódios retirados do projeto (nada é apagado)
```

- **Criar:** `Ctrl+O` → *Novo projeto (série)*, ou *Abrir pasta como projeto…* para uma pasta que já tem seus `.fountain`.
- **Barra lateral oculta:** `Ctrl+\` (ou o ☰ no canto) mostra os episódios com o número de páginas. Adicione, renomeie, reordene (os arquivos são renumerados, inclusive na página de rosto) e retire episódios.
- **O Claude enxerga a obra inteira:** conversa, edição e análises recebem a bíblia e todos os episódios.
- **Analisar a temporada:** notas sobre continuidade entre episódios, arcos, ganchos, plantar e pagar e desvios da bíblia. Clicar numa nota abre o episódio certo no trecho citado.
- **Tratamentos:** *Salvar tratamento* congela uma cópia de tudo. Em *Tratamentos…* você vê, restaura ou pede ao Claude **"O que mudou?"** entre o tratamento e a versão atual.
- **Listas da temporada:** personagens × episódios (falas por episódio) e locações × episódios.
- **PDF da temporada:** todos os episódios num só PDF, cada um começando numa página nova.
- **Nuvem:** o projeto vai inteiro para uma subpasta com o nome dele, tratamentos incluídos.

## Romances

Um romance é outro tipo de projeto, com a mesma interface mínima: abriu um capítulo, a página vira página de prosa.

```
Meu Romance/
├── cena.json          ordem dos capítulos e a ficha de cada um (sinopse, ponto de vista, situação)
├── Planejamento.md    premissa, tema, narrador, mundo, estrutura, linha do tempo
├── Personagens/       uma ficha .md por personagem (o que quer, o que precisa, o que esconde, arco, voz…)
├── 01 - Título.md     capítulos em Markdown
├── Tratamentos/  Arquivados/
```

- **Planeje antes de escrever:** `Ctrl+O` → *Novo romance* abre o Planejamento. Pela barra lateral (`Ctrl+\`) você cria as fichas de personagem e preenche a **Escaleta** (sinopse, ponto de vista e situação de cada capítulo: planejado, rascunho, revisado).
- **Escreva capítulo a capítulo:** a ficha do capítulo fica no topo da página enquanto você escreve. Enter abre parágrafo novo com recuo; `- ` no começo do parágrafo e `--` viram travessão; aspas e apóstrofos ficam curvos; acentos e maiúsculas são corrigidos ao digitar.
- **Palavras e meta diária:** a barra de status mostra as palavras do capítulo, o capítulo atual e quanto você escreveu hoje (com a meta, se definida em `Ctrl+K` → *Meta diária*).
- **O Claude como editor, nunca como autor:**
  - `Ctrl+Shift+N` → *Este capítulo*: diz se o capítulo cumpre a sinopse e aponta deslizes de ponto de vista, personagens fora da ficha, continuidade, ritmo;
  - *Analisar o livro*: continuidade, arcos e pontas soltas no livro inteiro;
  - revisão de português, conversa e edição sob pedido (com revisão de cada mudança), como no roteiro;
  - em livros longos, o Claude usa **resumos dos capítulos** (`Ctrl+K` → *Atualizar resumos*) para não reler tudo a cada pedido.
- **Listas:** escaleta com palavras por capítulo e personagens × capítulos (quantas vezes cada um aparece).
- **Exportação em formato de manuscrito:** **.docx** e **PDF**, com página de rosto (autor e contagem de palavras), 12 pt, espaço duplo, recuo, cada capítulo numa página nova e cabeçalho *sobrenome / TÍTULO / página*. Também em Markdown.

## Instalar e rodar

Precisa do Node.js 20 ou mais novo.

```bash
git clone <este repositório> cena && cd cena
```

```bash
npm install
```

```bash
npm start
```

### Gerar o instalador (AppImage e .deb)

```bash
npm run dist
```

Os pacotes ficam em `release/` (o AppImage roda em qualquer distribuição; o `.deb` registra o Cena como programa para arquivos `.fountain`).

### Sem Electron: modo navegador

```bash
npm run web
```

Abra o endereço que aparece no terminal (o link já inclui uma chave de acesso; o servidor só escuta em `127.0.0.1`).

## Windows

Baixe o `Cena-<versão>-windows.exe` da página Releases e execute. O instalador deixa escolher a pasta e cria atalhos na área de trabalho e no menu Iniciar; arquivos `.fountain` passam a abrir no Cena.

- **Primeira vez:** o app ainda não tem assinatura de código da Microsoft, então o Windows pode mostrar "O Windows protegeu o computador". Clique em **Mais informações → Executar assim mesmo**.
- **Roteiros** ficam em `Documentos\Roteiros`; configurações em `%USERPROFILE%\.config\cena`.
- **Claude pela assinatura:** instale o Claude Code pelo PowerShell (`npm install -g @anthropic-ai/claude-code`, com o Node.js instalado), rode `claude` uma vez para entrar com sua conta e use **Testar o Claude** no Cena. O instalador oficial do Claude Code (`claude.exe`) também é encontrado automaticamente.

## Tablet Android

O Cena também roda em tablets Android, pensado para uso com teclado físico: Tab, Enter e os atalhos funcionam como no computador.

- **Instalar:** baixe o `Cena-<versão>-android.apk` da página Releases (ou do artefato *Cena-Android* do GitHub Actions) e abra no tablet. O Android pede para permitir a instalação de apps do navegador ou do gerenciador de arquivos.
- **Tem tudo, menos o Claude:** roteiro, série, romance, ortografia, correções ao digitar, histórico, tratamentos e exportações (PDF, FDX, Fountain, manuscrito .docx e PDF). As exportações vão para `Documentos/Cena/Exportados` e podem ser enviadas direto a outro app.
- **Os textos ficam em `Documentos/Cena`**, no mesmo formato aberto do computador.
- **Sincronizar com o computador:**
  - **WebDAV/Nextcloud** (recomendado): configure em `Ctrl+,` → Nuvem, igual ao computador;
  - **Syncthing** ou outro app que sincroniza pastas: aponte para `Documentos/Cena`. Para o Cena enxergar arquivos que chegam por outro app (Android 11 ou mais novo), ative em *Configurações do Android → Apps → Cena → Acesso a todos os arquivos*.

Para montar o APK localmente (precisa de Node.js 24, Java 21 e Android SDK):

```bash
npm run android:apk
```

## Configurar

`Ctrl+,` abre as configurações.

- **Claude pela assinatura** (padrão): instale o Claude Code e entre com sua conta uma vez:

  ```bash
  npm install -g @anthropic-ai/claude-code
  ```

  ```bash
  claude
  ```

  Dentro dele, use `/login` se pedir e depois saia com `/exit`. No Cena, `Ctrl+,` → Claude → **Testar o Claude**. O uso conta nos limites do seu plano; como o Claude só trabalha quando você pede, você controla o consumo.
- **Claude pela API** (alternativa): escolha *Chave da API* e cole a chave (crie em console.anthropic.com). Cobrança por uso, separada da assinatura. No app desktop a chave fica criptografada pelo chaveiro do sistema.
- **Nuvem / Nextcloud**: endereço WebDAV da pasta, por exemplo `https://nuvem.exemplo.com/remote.php/dav/files/SEU_USUARIO/Roteiros/`, seu usuário e uma *senha de aplicativo*. Use *Testar conexão*.
- **Nuvem / pasta sincronizada**: escolha a pasta do Dropbox, Google Drive (Insync, `rclone mount`) etc. O Cena grava uma cópia a cada alteração e o cliente da nuvem envia.
- **LanguageTool** (opcional): o servidor público recebe o texto. Para manter tudo local, rode `docker run -p 8081:8010 erikvl87/languagetool` e use `http://localhost:8081/v2/check`.

## Escrevendo

| Tecla | Faz |
|---|---|
| `Tab` / `Shift+Tab` | alterna o elemento: ação → personagem → cena → transição |
| `Tab` numa linha vazia depois da fala | abre um parentético `( )` |
| `Enter` | segue o fluxo: personagem → fala → ação; cena → ação; transição → cena |
| `Shift+Enter` | quebra de linha simples |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | negrito / itálico / sublinhado |
| `Ctrl+Shift+E` | pedir ao Claude para editar a seleção, a cena ou o capítulo |
| `Ctrl+Shift+N` | notas do Claude sobre esta cena ou este capítulo |
| `Ctrl+K` | todos os comandos |
| `Ctrl+\` | episódios do projeto (barra lateral) |
| `Ctrl+G` | ir para cena |
| `Ctrl+J` | painel do Claude |
| `Ctrl+Shift+L` | conversar com o Claude |
| `Ctrl+Shift+G` | revisar o português da cena com o Claude |
| `Ctrl+Shift+I` | corrigir formatação |
| `Ctrl+E` | exportar PDF |
| `Ctrl+F` | buscar e substituir |
| `F11` / `Ctrl+Shift+F11` | tela cheia / modo foco |
| `F1` | ajuda |

O autocompletar sugere personagens, extensões, locações já usadas, períodos (DIA, NOITE, CONTÍNUO…) e transições.

### Fountain em 30 segundos

```
Title: A Última Sessão
Author: Fulana de Tal

INT. CABINE DE PROJEÇÃO - NOITE

Poeira dançando no feixe de luz.

MARTA
(baixinho)
Mais uma noite, meu velho.

LUCAS ^
Fantasmas pagam meia?

CORTA PARA:
```

`.TEXTO` força um cabeçalho, `@Nome` força um personagem, `> TEXTO` uma transição, `> TEXTO <` centraliza, `NOME ^` cria diálogo duplo, `[[nota]]` e `/* trecho */` não são impressos, `# Ato` e `= sinopse` organizam a estrutura, `===` quebra a página.

## Onde ficam os arquivos

| O quê | Onde |
|---|---|
| Roteiros novos | `~/Documentos/Roteiros/` (pasta de documentos do XDG) |
| Configurações | `~/.config/cena/settings.json` (permissão 600) |
| Histórico de versões | `~/.local/share/cena/historico/` (últimas 100 por roteiro) |
| Listas e plano gerados | `~/.local/share/cena/producao/` |

## Desenvolvimento

```bash
npm test
```

```
src/core/      parser Fountain, paginação, PDF, FDX, formatação, ortografia, estatísticas (sem dependência de interface)
src/server/    backend: arquivos, nuvem, Claude, LanguageTool; web.js serve o modo navegador
src/main/      processo principal do Electron e preload
src/renderer/  interface: editor (CodeMirror 6), painel do Claude, paleta de comandos
test/          testes (node --test), inclusive com servidores WebDAV e Claude simulados
```

O corretor ortográfico lê dicionários Hunspell diretamente (`src/core/spell.js`), removendo afixos na consulta, porque expandir o dicionário pt-BR geraria mais de 10 milhões de formas.

Licenças: código GPL v3 (veja LICENSE). Dicionário pt-BR VERO (LGPL/MPL), en-US (MIT/BSD), fonte Courier Prime (OFL).
