#!/usr/bin/env node
// Cria a parte mecânica de um novo nano-app na raiz do repositório:
//   nano-<slug>.html (a partir de ../template.html), manifest-<slug>.webmanifest,
//   os quatro ícones em icons/, e as entradas no PRECACHE de sw.js com CACHE_VERSION +1.
// Também imprime o trecho pronto para o card do index.html (tokens e ícone em data URI).
// Só Node, sem dependências. Recusa sobrescrever arquivos existentes.
//
// Uso:
//   node scaffold.mjs --slug meds --name "Remédios" --description "Doses diárias..." \
//     --color "#b4235a" [--color-dark "#ff9fc0"] --svg icone.svg [--root .] [--dry-run]
'use strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { makeIcons } from './make-icons.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// ===== Cores =====
const toRgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) throw new Error(`Cor inválida: ${hex} (use #rrggbb)`);
  return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
};
const toHex = (rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
/** Mistura `amount` de a em b (sRGB). */
const mix = (a, b, amount) => toHex(toRgb(a).map((c, i) => c * amount + toRgb(b)[i] * (1 - amount)));
const luminance = (hex) => {
  const [r, g, b] = toRgb(hex).map((c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  return .2126 * r + .7152 * g + .0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

// Proporções tiradas dos apps existentes (nano-weight e nano-water).
function palette(accent, accentDark) {
  const light = {
    BG: mix(accent, '#ffffff', .06), CARD: '#ffffff', INK: mix(accent, '#0d1418', .14),
    LINE: mix(accent, '#ffffff', .22), SOFT: mix(accent, '#ffffff', .15), ACCENT: accent,
  };
  light.MUTED = mix(light.INK, '#7a8a90', .55);
  light.ON = contrast('#ffffff', accent) >= 4.5 ? '#ffffff' : light.INK;
  const dark = {
    BG: mix(accentDark, '#0b1013', .06), CARD: mix(accentDark, '#0b1013', .13), INK: mix(accentDark, '#ffffff', .07),
    // Cinza com um toque do acento: mais claro que o texto apagado, mas visivelmente abaixo do texto principal.
    MUTED: mix(accentDark, '#d0d0d0', .35), LINE: mix(accentDark, '#0b1013', .28), ACCENT: accentDark,
  };
  dark.SOFT = mix(accentDark, dark.BG, .2);
  dark.ON = mix(accentDark, '#0b1013', .1);
  return { light, dark };
}

function checkContrast({ light, dark }) {
  const pairs = [
    ['claro: texto / fundo', light.INK, light.BG, 7], ['claro: texto apagado / cartão', light.MUTED, light.CARD, 4.5],
    ['claro: botão (texto / acento)', light.ON, light.ACCENT, 4.5], ['claro: link (acento / cartão)', light.ACCENT, light.CARD, 4.5],
    ['escuro: texto / fundo', dark.INK, dark.BG, 7], ['escuro: texto apagado / cartão', dark.MUTED, dark.CARD, 4.5],
    ['escuro: botão (texto / acento)', dark.ON, dark.ACCENT, 4.5], ['escuro: link (acento / cartão)', dark.ACCENT, dark.CARD, 4.5],
  ];
  return pairs.map(([label, fg, bg, min]) => ({ label, ratio: contrast(fg, bg), min }));
}

// ===== sw.js =====
function updateServiceWorker(source, files) {
  const match = /const PRECACHE = \[([\s\S]*?)\];/.exec(source);
  if (!match) throw new Error('Não achei `const PRECACHE = [...]` em sw.js.');
  const entries = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const f of files) if (!entries.includes(f)) entries.push(f);
  const html = entries.filter((e) => e === './' || e.endsWith('.html'));
  const manifests = entries.filter((e) => e.endsWith('.webmanifest'));
  const icons = entries.filter((e) => e.startsWith('./icons/'));
  const rest = entries.filter((e) => !html.includes(e) && !manifests.includes(e) && !icons.includes(e));
  // Uma linha por grupo, e os ícones agrupados por app, como no arquivo original.
  const iconGroups = new Map();
  for (const icon of icons) {
    const app = /\/icons\/(?:apple-touch-icon-)?([a-z0-9-]+?)(?:-maskable)?(?:-\d+)?\.png$/.exec(icon)?.[1] ?? icon;
    iconGroups.set(app, [...(iconGroups.get(app) ?? []), icon]);
  }
  const quote = (list) => list.map((e) => `'${e}'`).join(', ');
  const lines = [html, manifests, ...iconGroups.values(), rest].filter((l) => l.length).map((l) => `  ${quote(l)}`);
  const precache = `const PRECACHE = [\n${lines.join(',\n')}\n];`;

  const version = /(const CACHE_VERSION = ['"])([^'"]*?)(\d+)(['"])/.exec(source);
  if (!version) throw new Error('Não achei um número no fim de CACHE_VERSION em sw.js.');
  const oldVersion = version[2] + version[3];
  const newVersion = version[2] + (Number(version[3]) + 1);
  const next = source.replace(match[0], precache).replace(version[0], `${version[1]}${newVersion}${version[4]}`);
  return { next, oldVersion, newVersion };
}

// ===== index.html (impresso, não aplicado) =====
function iconDataUri(svg) {
  // O SVG bruto do repositório do Tabler começa com um comentário de metadados (tags, versão).
  const clean = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<path[^>]*stroke="none"[^>]*\/>/g, '')
    .replace(/\s(class|width|height)="[^"]*"/g, (m, name) => (name === 'class' ? '' : m))
    .replace(/stroke="currentColor"/g, 'stroke="black"')
    .replace(/\s+/g, ' ')
    .trim();
  return `data:image/svg+xml,${encodeURIComponent(clean).replace(/'/g, '%27')}`;
}

// ===== CLI =====
const { values } = parseArgs({
  options: {
    slug: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' },
    color: { type: 'string' }, 'color-dark': { type: 'string' }, svg: { type: 'string' },
    root: { type: 'string', default: '.' }, 'dry-run': { type: 'boolean', default: false },
  },
});
const usage = 'Uso: node scaffold.mjs --slug <slug> --name "<Nome>" --description "<frase>" --color "#rrggbb" [--color-dark "#rrggbb"] --svg <icone.svg> [--root .] [--dry-run]';
for (const key of ['slug', 'name', 'description', 'color', 'svg']) {
  if (!values[key]) { console.error(`Falta --${key}.\n${usage}`); process.exit(1); }
}
const { slug, name, root } = values;
const description = values.description.trim().replace(/\.?$/, '.');
const dryRun = values['dry-run'];
if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(slug) || slug.length > 20 || ['app', 'index'].includes(slug)) {
  console.error(`Slug inválido: "${slug}". Use minúsculas, dígitos e hífen (ex.: meds, mood, sleep-log).`);
  process.exit(1);
}
if (/["<>&]/.test(name + description)) {
  console.error('Nome e descrição não podem conter aspas duplas nem < > &.');
  process.exit(1);
}

const accent = toHex(toRgb(values.color));
const accentDark = values['color-dark'] ? toHex(toRgb(values['color-dark'])) : mix(accent, '#ffffff', .45);
const htmlFile = `nano-${slug}.html`, manifestFile = `manifest-${slug}.webmanifest`;
const swPath = join(root, 'sw.js');
const iconNames = [`${slug}-192.png`, `${slug}-512.png`, `${slug}-maskable-512.png`, `apple-touch-icon-${slug}.png`];
const targets = [htmlFile, manifestFile, ...iconNames.map((n) => `icons/${n}`)];
const taken = targets.filter((f) => existsSync(join(root, f)));
if (taken.length) { console.error(`Já existem, nada foi alterado:\n${taken.map((f) => `  - ${f}`).join('\n')}`); process.exit(1); }
if (!existsSync(swPath)) { console.error(`Não achei ${swPath}. Rode na raiz do repositório ou use --root.`); process.exit(1); }

const svg = readFileSync(values.svg, 'utf8');
const colors = palette(accent, accentDark);

// HTML
const tokens = {
  SLUG: slug, NAME: name, DESCRIPTION: description,
  ...colors.light,
  ...Object.fromEntries(Object.entries(colors.dark).map(([k, v]) => [`${k}_DARK`, v])),
};
const html = readFileSync(join(HERE, '..', 'template.html'), 'utf8').replace(/__([A-Z_]+?)__/g, (m, key) => {
  if (!(key in tokens)) throw new Error(`Marcador sem valor no template: ${m}`);
  return tokens[key];
});

// Manifest
const manifest = {
  id: `./${htmlFile}`, name: `nano-${slug}`, short_name: `nano-${slug}`, description, lang: 'pt-BR',
  start_url: `./${htmlFile}`, scope: './', display: 'standalone',
  background_color: colors.light.BG, theme_color: colors.light.BG,
  icons: [
    { src: `./icons/${slug}-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: `./icons/${slug}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: `./icons/${slug}-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

const sw = updateServiceWorker(readFileSync(swPath, 'utf8'), [`./${htmlFile}`, `./${manifestFile}`, ...iconNames.map((n) => `./icons/${n}`)]);

makeIcons({ slug, svg, color: accent, outDir: join(root, 'icons'), dryRun });
if (!dryRun) {
  writeFileSync(join(root, htmlFile), html);
  writeFileSync(join(root, manifestFile), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(swPath, sw.next);
}

// ===== Relatório =====
const out = [];
out.push(dryRun ? '== SIMULAÇÃO (--dry-run): nada foi gravado ==' : '== Criado ==');
for (const f of targets) out.push(`  + ${f}`);
out.push(`  ~ sw.js: PRECACHE +${targets.length} arquivos, CACHE_VERSION ${sw.oldVersion} → ${sw.newVersion}`);
out.push('', '== Contraste (WCAG) ==');
let weak = 0;
for (const { label, ratio, min } of checkContrast(colors)) {
  const ok = ratio >= min; if (!ok) weak++;
  out.push(`  ${ok ? 'ok   ' : 'FRACO'} ${label}: ${ratio.toFixed(2)} (mín. ${min})`);
}
if (weak) out.push('  → Ajuste --color/--color-dark e rode de novo (apague os arquivos criados antes), ou corrija os tokens no HTML.');
out.push('', '== Para o card do index.html (aplicar à mão) ==',
  '/* em :root */',
  `  --${slug}: ${accent};`, `  --${slug}-soft: ${mix(accent, '#ffffff', .14)};`, `  --on-${slug}: ${colors.light.ON};`,
  '/* em @media (prefers-color-scheme: dark) :root */',
  `    --${slug}: ${accentDark};`, `    --${slug}-soft: ${mix(accentDark, '#101b21', .14)};`, `    --on-${slug}: ${colors.dark.ON};`,
  '/* regras */',
  `.${slug} { --accent: var(--${slug}); --soft: var(--${slug}-soft); --on: var(--on-${slug}); }`,
  `.${slug} .icon { --icon: url('${iconDataUri(svg)}'); }`);
console.log(out.join('\n'));
