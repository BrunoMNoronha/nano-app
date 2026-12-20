---
name: new-nano-app
description: Cria um novo nano-app completo neste repositório — nano-<slug>.html a partir do template, manifest, os quatro ícones PNG, entradas no PRECACHE do sw.js com CACHE_VERSION incrementado, card no index.html e entrada no README. Use quando o usuário pedir um app novo do roadmap (meds, mood, habits, budget, timer…) ou outro nano-app.
disable-model-invocation: true
argument-hint: <slug> "<Nome em português>" "<descrição em uma frase>"
allowed-tools: Read, Edit, Write, Bash(node .claude/skills/new-nano-app/scripts/*), Bash(curl -fsSL https://raw.githubusercontent.com/tabler/tabler-icons/*)
---

# Novo nano-app

Argumentos recebidos: `$ARGUMENTS` (slug, nome e descrição). Se faltar algum, pergunte só o que faltar; o README (seção Roadmap) costuma já ter a descrição.

A parte mecânica é feita por `scripts/scaffold.mjs` (só Node, sem dependências). Você cuida do que exige julgamento: cor, ícone, card no index, README e o domínio do app.

## 1. Decidir cor e ícone

- **Cor de acento clara** (`--color`): um hex que não se confunda com os apps existentes (água `#1465bd`, peso `#087265`). Branco sobre ela precisa de contraste ≥ 4,5.
- **Cor de acento escura** (`--color-dark`, opcional): versão clara da mesma matiz para o tema escuro. Sem ela, o script clareia a cor clara.
- **Ícone**: um ícone *outline* do Tabler (MIT, já creditado no `index.html`). Baixe o SVG para o scratchpad da sessão, nunca para o repositório:
  ```bash
  curl -fsSL https://raw.githubusercontent.com/tabler/tabler-icons/main/icons/outline/<nome>.svg -o <scratchpad>/<nome>.svg
  ```
  Sem rede, escreva você mesmo um SVG de traço (viewBox 0 0 24 24, stroke-width 2). O gerador aceita path (M L H V C S Q T A Z), circle, ellipse, line, rect, polyline e polygon.

Mostre ao usuário a cor e o nome do ícone escolhidos numa linha antes de gerar.

## 2. Gerar os arquivos

Na raiz do repositório, simule primeiro e depois grave:

```bash
node .claude/skills/new-nano-app/scripts/scaffold.mjs --slug <slug> --name "<Nome>" --description "<frase>" \
  --color "#rrggbb" [--color-dark "#rrggbb"] --svg <scratchpad>/<nome>.svg --dry-run
# sem FRACO na tabela de contraste? rode de novo sem --dry-run
```

O script recusa sobrescrever arquivos e cria:
- `nano-<slug>.html`
- `manifest-<slug>.webmanifest`
- os quatro ícones em `icons/`

No `sw.js`, ele insere os seis arquivos no `PRECACHE` e sobe o `CACHE_VERSION`.

Se a tabela mostrar **FRACO**, troque a cor. Apague os arquivos criados, desfaça a mudança no `sw.js` com `git checkout sw.js` e rode de novo.

Veja um dos PNGs gerados (`icons/<slug>-512.png`) com Read para conferir o ícone.

## 3. Ligar ao resto do projeto (à mão)

O script imprime um bloco "Para o card do index.html". Aplique no `index.html`:
1. Os tokens `--<slug>`, `--<slug>-soft` e `--on-<slug>` no `:root` e no `@media (prefers-color-scheme: dark)`, logo após os do weight.
2. As regras `.<slug> { … }` e `.<slug> .icon { … }`, logo após as equivalentes do weight.
3. Um `<article class="card <slug>">` depois do último card, copiando a estrutura dos existentes: título em português, frase curta, links "Abrir" e "Baixar HTML" com `aria-label`.
4. O nome do ícone no comentário de crédito do Tabler (`Icons: Tabler Icons (droplet, scale-outline, …)`).

No `README.md`, faça três ajustes:
- em "Apps disponíveis", acrescente o app com uma ou duas frases no mesmo estilo dos outros;
- inclua o arquivo na árvore de "Estrutura do repositório";
- no Roadmap, marque o app como pronto ou em andamento.

## 4. Implementar o domínio

O template já funciona como um registro genérico. Troque só os trechos marcados com `TODO(domínio)`: o resumo, o formulário e o histórico no HTML; o formato do registro, a validação e as regras no JS. Ao implementar:
- **Mantenha** as seções de persistência (com `:backup`), "Dados: exportar e importar" (com prévia e desfazer) e "Instalação e offline". Ajuste-as ao novo formato: `cleanEntries`, a chave de deduplicação em `planImport` e os textos.
- Siga as convenções do README:
  - escopo focado;
  - menos de 1000 linhas;
  - alvos de toque ≥ 44px (use `--tap`);
  - `'use strict'` e funções pequenas e nomeadas;
  - textos em português, sem dependências nem recursos externos.
- Ao mudar o formato salvo depois de publicado, suba `VERSION` e leia o formato anterior em vez de descartá-lo.

## 5. Verificar

- O hook `PostToolUse` checa a sintaxe do JS a cada edição. Corrija o que ele apontar.
- O hook `Stop` confere se o `CACHE_VERSION` subiu e se o HTML está no `PRECACHE`. O scaffold já fez as duas coisas; não suba a versão de novo na mesma entrega.
- Se houver navegador (Playwright MCP, por exemplo), sirva com `python3 -m http.server 8000`. Abra `/nano-<slug>.html` num viewport de celular e teste nos temas claro e escuro: registrar, recarregar, exportar e importar.
- Liste ao usuário os arquivos criados e alterados. Não faça commit sem ele pedir.

## Refazer só os ícones

```bash
node .claude/skills/new-nano-app/scripts/make-icons.mjs --slug <slug> --svg <arquivo.svg> --color "#rrggbb"
```

Os ícones ficam na mesma geometria dos existentes: raio de 22%, glifo branco de traço 2, versões maskable e apple-touch sem transparência. Trocar ícones já publicados exige subir o `CACHE_VERSION`.
