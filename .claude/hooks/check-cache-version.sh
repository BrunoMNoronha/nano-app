#!/usr/bin/env bash
# Hook Stop do Claude Code: impede encerrar o turno quando arquivos servidos
# pelo Service Worker mudaram e CACHE_VERSION em sw.js não foi incrementado.
# Também avisa quando existe um .html na raiz que não está no PRECACHE.
#
# Compara a árvore de trabalho (inclusive mudanças não commitadas e arquivos
# novos) com o ponto em que o branch saiu de origin/main.
set -uo pipefail

input="$(cat)"

# Evita laço infinito: se o Claude já foi bloqueado uma vez neste turno, libera.
if [ "$(jq -r '.stop_hook_active // false' <<<"$input")" = "true" ]; then
  exit 0
fi

cwd="$(jq -r '.cwd // empty' <<<"$input")"
cd "${cwd:-${CLAUDE_PROJECT_DIR:-.}}" 2>/dev/null || exit 0
root="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
cd "$root" || exit 0
[ -f sw.js ] || exit 0

# Base de comparação: merge-base com origin/main (ou main); senão, HEAD.
base=""
for ref in origin/main main; do
  if git rev-parse --verify -q "$ref" >/dev/null; then
    base="$(git merge-base HEAD "$ref" 2>/dev/null)" && break
  fi
done
[ -n "$base" ] || base="HEAD"

# Arquivos alterados em relação à base + arquivos novos ainda não rastreados.
changed="$( { git diff --name-only "$base" --; git ls-files --others --exclude-standard; } | sort -u )"

# Arquivos que o Service Worker serve: .html e .webmanifest da raiz, icons/ e o próprio sw.js
# só conta se mudou algo além da linha CACHE_VERSION (tratado abaixo).
relevant="$(grep -E '^([^/]+\.(html|webmanifest)|icons/.+)$' <<<"$changed" || true)"

version_of() { grep -oE "CACHE_VERSION *= *['\"][^'\"]+['\"]" | head -1 | sed -E "s/.*['\"]([^'\"]+)['\"]/\1/"; }
old_version="$(git show "$base:sw.js" 2>/dev/null | version_of)"
new_version="$(version_of < sw.js)"

problems=()

if [ -n "$relevant" ] && [ "$old_version" = "$new_version" ]; then
  list="$(sed 's/^/  - /' <<<"$relevant")"
  problems+=("Arquivos servidos offline mudaram, mas CACHE_VERSION em sw.js continua '${new_version}':
${list}
Incremente CACHE_VERSION (ex.: nano-app-v2 → nano-app-v3) para que quem já instalou a PWA receba a nova versão.")
fi

# .html na raiz que não aparece no PRECACHE (app novo esquecido no sw.js).
missing=""
for f in *.html; do
  [ -e "$f" ] || continue
  grep -qF "'./$f'" sw.js || missing+="  - $f"$'\n'
done
if [ -n "$missing" ]; then
  problems+=("Estes .html não estão no PRECACHE de sw.js e não funcionarão offline:
${missing%$'\n'}
Adicione-os ao PRECACHE (junto com manifest e ícones, se houver) e incremente CACHE_VERSION.")
fi

if [ ${#problems[@]} -gt 0 ]; then
  reason=""
  for p in "${problems[@]}"; do reason+="${p}"$'\n\n'; done
  reason+="Se a mudança não precisar chegar aos usuários instalados (ex.: só comentários), explique isso e encerre."
  jq -n --arg r "$reason" '{decision: "block", reason: $r}'
fi
exit 0
