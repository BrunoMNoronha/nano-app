#!/usr/bin/env node
// Hook PostToolUse do Claude Code: depois de cada Edit/Write num .html ou .js do
// projeto, confere a sintaxe do JavaScript com `node --check`.
//
// - Cada <script> inline de um .html é checado sozinho, preservando os números
//   de linha do HTML (o resto do arquivo vira linhas em branco), para o erro
//   apontar a linha real. <script src>, JSON e importmap são ignorados.
// - Erro de sintaxe: devolve {decision: "block"} para o Claude corrigir na hora.
// - .html com mais de 1000 linhas: só avisa (regra de bolso do README).
//
// Usa apenas o próprio Node; não acrescenta dependência ao projeto.
'use strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, relative, isAbsolute } from 'node:path';

const LINE_LIMIT = 1000;
const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

function readInput() {
  try { return JSON.parse(readFileSync(0, 'utf8')); } catch { return {}; }
}

function scriptType(attrs) {
  const match = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
  return match ? match[1].toLowerCase() : '';
}

// Devolve cada <script> inline como um arquivo do mesmo tamanho em linhas que o HTML.
function inlineScripts(html) {
  const scripts = [];
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(pattern)) {
    const [, attrs, body] = match;
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
    const type = scriptType(attrs);
    if (!JS_TYPES.has(type)) continue;
    const bodyStart = match.index + match[0].indexOf('>') + 1;
    const before = html.slice(0, bodyStart);
    const lineIndex = before.split('\n').length - 1;
    const column = bodyStart - (before.lastIndexOf('\n') + 1);
    scripts.push({ code: '\n'.repeat(lineIndex) + ' '.repeat(column) + body, module: type === 'module', line: lineIndex + 1 });
  }
  return scripts;
}

function checkSyntax(code, ext, dir) {
  const file = join(dir, `check${ext}`);
  writeFileSync(file, code);
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    return null;
  } catch (error) {
    return String(error.stderr || error.message).trim();
  }
}

// Troca o caminho temporário pelo do arquivo real e corta o stack trace interno do Node.
function tidy(message, tempFile, shownName) {
  return message.split('\n')
    .filter((line) => !/^\s+at |^Node\.js v/.test(line))
    .join('\n')
    .replaceAll(tempFile, shownName)
    .trim();
}

function main() {
  const input = readInput();
  const file = input.tool_input?.file_path;
  if (!file) return;
  const ext = extname(file).toLowerCase();
  if (!['.html', '.js', '.mjs'].includes(ext)) return;

  const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const shown = relative(projectDir, file);
  if (shown.startsWith('..') || isAbsolute(shown) || shown.startsWith('.claude/')) return;

  let source;
  try { source = readFileSync(file, 'utf8'); } catch { return; }

  const dir = mkdtempSync(join(tmpdir(), 'nano-check-'));
  const errors = [];
  try {
    const units = ext === '.html'
      ? inlineScripts(source).map((s) => ({ ...s, ext: s.module ? '.mjs' : '.js' }))
      : [{ code: source, ext: ext === '.mjs' ? '.mjs' : '.js', line: 1 }];
    for (const unit of units) {
      const error = checkSyntax(unit.code, unit.ext, dir);
      if (error) errors.push(tidy(error, join(dir, `check${unit.ext}`), shown));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  if (errors.length) {
    const reason = `Erro de sintaxe JavaScript em ${shown} (node --check; a linha é a do próprio arquivo):\n\n${errors.join('\n\n')}\n\nCorrija antes de seguir: sem build, esse erro só apareceria ao abrir o app.`;
    process.stdout.write(JSON.stringify({ decision: 'block', reason }));
    return;
  }

  if (ext === '.html') {
    const lines = source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
    if (lines > LINE_LIMIT) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: `Aviso: ${shown} tem ${lines} linhas, acima da regra de bolso de ${LINE_LIMIT} do README. Considere enxugar ou separar o escopo em outro nano-app.`,
        },
      }));
    }
  }
}

main();
