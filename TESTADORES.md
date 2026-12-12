# Testando o Cena

Obrigado por testar! O Cena é um editor minimalista de roteiros e romances, com o Claude integrado.

## Instalar no Mac

1. Baixe o `.dmg` certo para o seu Mac: **apple-silicon** para Macs com chip M1, M2, M3 ou M4; **intel** para os anteriores (menu  → Sobre Este Mac mostra qual é o seu).
2. Abra o `.dmg` e arraste o **Cena** para a pasta **Aplicativos**.
3. **Na primeira vez**, o macOS avisa que "não pôde verificar se o Cena está livre de malware". É o aviso padrão para apps sem a assinatura paga de desenvolvedor da Apple. Para liberar, uma única vez:
   - clique em **OK** (não em "Mover para o Lixo");
   - abra **Ajustes do Sistema → Privacidade e Segurança**, role até o fim e clique em **Abrir Mesmo Assim** ao lado de "O Cena foi bloqueado";
   - confirme com a senha do Mac.

   Ou, no Terminal, rode o comando abaixo e abra o Cena normalmente:
   ```bash
   xattr -dr com.apple.quarantine /Applications/Cena.app
   ```
   O mesmo comando resolve se aparecer "o Cena está danificado e não pode ser aberto".

## Instalar no Windows

1. Baixe o `Cena-…-windows.exe` e execute.
2. Se aparecer **"O Windows protegeu o computador"**, clique em **Mais informações → Executar assim mesmo**. O aviso aparece porque o app ainda não tem assinatura de código da Microsoft.
3. Siga o instalador. O Cena fica no menu Iniciar e na área de trabalho.

No Windows, os atalhos são os mesmos da ajuda, com **Ctrl**.

## Usar o Claude

Na primeira vez, o Cena procura o Claude Code no seu computador para usar a **sua assinatura** do Claude (Pro ou Max):

```bash
npm install -g @anthropic-ai/claude-code
```
```bash
claude
```

(No Windows, rode esses comandos no PowerShell, com o [Node.js](https://nodejs.org/pt/download) instalado.)

Entre com sua conta (`/login`), saia com `/exit` e, no Cena, abra **Cmd+,** → Claude → **Testar o Claude**. Quem tiver uma chave da API pode escolher *Chave da API* em vez disso.

## Atalhos

No Mac, onde a ajuda diz **Ctrl**, use **Cmd**. Os principais: **Cmd+K** (todos os comandos), **Tab** (alterna personagem/cena/transição), **Cmd+J** (painel do Claude), **Cmd+Shift+E** (pedir ao Claude para editar o trecho), **Cmd+Shift+N** (notas do Claude sobre a cena ou o capítulo), **Cmd+\\** (episódios ou capítulos do projeto), **Cmd+E** (exportar PDF), **F1** (ajuda).

## O que nos interessa saber

- O que travou, sumiu ou fez algo inesperado (e o que você estava fazendo na hora);
- Se o PDF e o FDX saíram como você esperava (compare com o Final Draft, se tiver);
- O que faltou para você trocar seu editor atual pelo Cena;
- Se as notas, listas, plano de filmagem e edições do Claude ajudaram ou atrapalharam;
- **Romance:** se o modo de prosa (travessão, aspas, recuo), a escaleta, as fichas de personagem e o manuscrito em .docx/PDF servem para o seu jeito de escrever.

Seus roteiros ficam em **Documentos/Roteiros** como arquivos `.fountain` (texto puro), que você pode abrir em qualquer outro programa.
