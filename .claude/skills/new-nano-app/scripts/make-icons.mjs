#!/usr/bin/env node
// Gera os quatro PNGs de um nano-app a partir de um ícone SVG de traço (estilo
// Tabler outline, viewBox 0 0 24 24), na mesma geometria dos ícones existentes:
//   <slug>-192.png, <slug>-512.png       fundo arredondado (raio 22%), transparente fora
//   <slug>-maskable-512.png              fundo sangrado, glifo menor (zona segura)
//   apple-touch-icon-<slug>.png (180)    fundo sangrado, sem alfa (o iOS arredonda)
// Glifo branco sobre a cor de acento. Só Node, sem dependências.
//
// Uso: node make-icons.mjs --slug meds --svg icone.svg --color "#b4235a" [--out icons]
// (o scaffold.mjs importa makeIcons; a linha de comando serve para refazer só os ícones)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { encodePng } from './png.mjs';

// ===== SVG → polilinhas (em unidades do viewBox) =====
function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag);
  return m ? m[1] : null;
}
const num = (tag, name, fallback = 0) => Number(attr(tag, name) ?? fallback);

function arcPoints(x1, y1, rx, ry, phi, large, sweep, x2, y2) {
  // Conversão de arco SVG (ponto final) para centro, conforme o apêndice F.6 da especificação.
  if (!rx || !ry) return [[x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lambda = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num_ = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const coef = sign * Math.sqrt(Math.max(0, num_ / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = coef * rx * yp / ry, cyp = -coef * ry * xp / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = angle(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = angle((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 32)));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = t1 + dt * i / steps;
    pts.push([cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos]);
  }
  return pts;
}

function bezier(p0, p1, p2, p3) {
  const pts = [];
  for (let i = 1; i <= 24; i++) {
    const t = i / 24, u = 1 - t;
    pts.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  return pts;
}

function pathPolylines(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const lines = [];
  let i = 0, cmd = '', cur = [0, 0], start = [0, 0], ctrl = null, line = null;
  const n = () => Number(tokens[i++]);
  const flag = () => {
    // Flags de arco podem vir coladas ("0 01.5"): consome um dígito por vez.
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1')) { tokens[i] = t.slice(1); return Number(t[0]); }
    i++; return Number(t);
  };
  const begin = (p) => { line = [p]; lines.push(line); };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase() && cmd !== 'z' ? 1 : 0;
    const ox = rel ? cur[0] : 0, oy = rel ? cur[1] : 0;
    const C = cmd.toUpperCase();
    let next = null, lastCtrl = null;
    if (C === 'M') { cur = [ox + n(), oy + n()]; start = cur; begin(cur); cmd = rel ? 'l' : 'L'; ctrl = null; continue; }
    if (C === 'Z') { if (line) line.push(start); cur = start; begin(cur); ctrl = null; continue; }
    if (!line) begin(cur);
    if (C === 'L') { next = [ox + n(), oy + n()]; line.push(next); }
    else if (C === 'H') { next = [ox + n(), cur[1]]; line.push(next); }
    else if (C === 'V') { next = [cur[0], oy + n()]; line.push(next); }
    else if (C === 'C' || C === 'S') {
      const c1 = C === 'C' ? [ox + n(), oy + n()] : ctrl ? [2 * cur[0] - ctrl[0], 2 * cur[1] - ctrl[1]] : cur;
      const c2 = [ox + n(), oy + n()];
      next = [ox + n(), oy + n()];
      line.push(...bezier(cur, c1, c2, next)); lastCtrl = c2;
    } else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? [ox + n(), oy + n()] : ctrl ? [2 * cur[0] - ctrl[0], 2 * cur[1] - ctrl[1]] : cur;
      next = [ox + n(), oy + n()];
      const c1 = [cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1])];
      const c2 = [next[0] + 2 / 3 * (q[0] - next[0]), next[1] + 2 / 3 * (q[1] - next[1])];
      line.push(...bezier(cur, c1, c2, next)); lastCtrl = q;
    } else if (C === 'A') {
      const rx = n(), ry = n(), rot = n() * Math.PI / 180, large = flag(), sweep = flag();
      next = [ox + n(), oy + n()];
      line.push(...arcPoints(cur[0], cur[1], rx, ry, rot, large, sweep, next[0], next[1]));
    } else throw new Error(`Comando de path não suportado: ${cmd}`);
    ctrl = lastCtrl; cur = next;
  }
  return lines.filter((l) => l.length > 1 || lines.length === 1);
}

function ellipse(cx, cy, rx, ry) {
  return [Array.from({ length: 97 }, (_, k) => [cx + rx * Math.cos(k * Math.PI / 48), cy + ry * Math.sin(k * Math.PI / 48)])];
}

function svgPolylines(svg) {
  const lines = [];
  for (const [tag, name] of svg.matchAll(/<(path|circle|ellipse|line|rect|polyline|polygon)\b[^>]*>/g)) {
    if (attr(tag, 'stroke') === 'none') continue; // Tabler inclui um path invisível de 24×24.
    if (name === 'path') lines.push(...pathPolylines(attr(tag, 'd') ?? ''));
    else if (name === 'circle') lines.push(...ellipse(num(tag, 'cx'), num(tag, 'cy'), num(tag, 'r'), num(tag, 'r')));
    else if (name === 'ellipse') lines.push(...ellipse(num(tag, 'cx'), num(tag, 'cy'), num(tag, 'rx'), num(tag, 'ry')));
    else if (name === 'line') lines.push([[num(tag, 'x1'), num(tag, 'y1')], [num(tag, 'x2'), num(tag, 'y2')]]);
    else if (name === 'rect') {
      const x = num(tag, 'x'), y = num(tag, 'y'), w = num(tag, 'width'), h = num(tag, 'height');
      const r = Math.min(num(tag, 'rx', attr(tag, 'ry') ?? 0), w / 2, h / 2);
      lines.push(...pathPolylines(r
        ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
        : `M${x} ${y}h${w}v${h}h${-w}Z`));
    } else {
      const pts = (attr(tag, 'points') ?? '').trim().split(/[\s,]+/).map(Number);
      const poly = [];
      for (let k = 0; k + 1 < pts.length; k += 2) poly.push([pts[k], pts[k + 1]]);
      if (name === 'polygon' && poly.length) poly.push(poly[0]);
      lines.push(poly);
    }
  }
  if (!lines.length) throw new Error('Nenhum traço encontrado no SVG.');
  return lines;
}

// ===== Rasterização =====
// Traço com pontas e junções redondas = pontos a até meia espessura de algum segmento.
function rasterize({ size, segments, hw, color, radius, alpha }) {
  const cell = 16, cols = Math.ceil(size / cell);
  const grid = Array.from({ length: cols * cols }, () => []);
  for (const s of segments) {
    const [x0, y0, x1, y1] = s;
    const minC = Math.max(0, Math.floor((Math.min(x0, x1) - hw - 2) / cell)), maxC = Math.min(cols - 1, Math.floor((Math.max(x0, x1) + hw + 2) / cell));
    const minR = Math.max(0, Math.floor((Math.min(y0, y1) - hw - 2) / cell)), maxR = Math.min(cols - 1, Math.floor((Math.max(y0, y1) + hw + 2) / cell));
    for (let r = minR; r <= maxR; r++) for (let c = minC; c <= maxC; c++) grid[r * cols + c].push(s);
  }
  const dist = (px, py, list) => {
    let best = Infinity;
    for (const [x0, y0, x1, y1] of list) {
      const dx = x1 - x0, dy = y1 - y0, len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len)) : 0;
      const ex = x0 + t * dx - px, ey = y0 + t * dy - py;
      best = Math.min(best, ex * ex + ey * ey);
    }
    return Math.sqrt(best);
  };
  const inBg = (px, py) => {
    if (!radius) return true;
    const cx = Math.min(Math.max(px, radius), size - radius), cy = Math.min(Math.max(py, radius), size - radius);
    return (px - cx) ** 2 + (py - cy) ** 2 <= radius * radius;
  };
  const SS = 4, out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const list = grid[Math.floor(y / cell) * cols + Math.floor(x / cell)];
      const d = list.length ? dist(x + .5, y + .5, list) : Infinity;
      const nearEdge = Math.abs(d - hw) < 1.5;
      const nearCorner = radius && (Math.min(x, size - 1 - x) < radius + 2 && Math.min(y, size - 1 - y) < radius + 2);
      let ink = 0, bg = 0;
      if (!nearEdge && !nearCorner) { ink = d <= hw ? 1 : 0; bg = 1; }
      else {
        for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + .5) / SS, py = y + (sy + .5) / SS;
          if (!inBg(px, py)) continue;
          bg++;
          if (nearEdge ? dist(px, py, list) <= hw : d <= hw) ink++;
        }
        ink /= SS * SS; bg /= SS * SS;
      }
      const cov = bg ? ink / bg : 0, o = (y * size + x) * 4;
      const a = alpha ? Math.round(255 * bg) : 255;
      for (let c = 0; c < 3; c++) out[o + c] = a ? Math.round(color[c] + (255 - color[c]) * cov) : 0;
      out[o + 3] = a;
    }
  }
  return out;
}

function render(lines, viewBox, strokeWidth, size, box, color, rounded) {
  const scale = size * box / viewBox[2];
  const off = (size - size * box) / 2;
  const segments = [];
  for (const l of lines) {
    const pts = l.map(([x, y]) => [off + (x - viewBox[0]) * scale, off + (y - viewBox[1]) * scale]);
    if (pts.length === 1) pts.push(pts[0]);
    for (let k = 1; k < pts.length; k++) segments.push([...pts[k - 1], ...pts[k]]);
  }
  return rasterize({ size, segments, hw: strokeWidth * scale / 2, color, radius: rounded ? size * RADIUS : 0, alpha: rounded });
}

function hexColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) throw new Error(`Cor inválida: ${hex} (use #rrggbb)`);
  return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
}

// Medidos nos ícones existentes (diferença média < 0,5 por canal).
const RADIUS = .22, BOX = .558;

/** Gera os quatro PNGs em outDir e devolve os nomes dos arquivos criados. */
export function makeIcons({ slug, svg, color, outDir, dryRun = false }) {
  const viewBox = (/viewBox\s*=\s*["']([^"']+)["']/.exec(svg)?.[1] ?? '0 0 24 24').trim().split(/[\s,]+/).map(Number);
  const strokeWidth = Number(/<svg\b[^>]*\sstroke-width\s*=\s*["']([\d.]+)/.exec(svg)?.[1] ?? 2);
  const lines = svgPolylines(svg);
  const rgb = hexColor(color);
  const targets = [
    [`${slug}-192.png`, 192, BOX, true],
    [`${slug}-512.png`, 512, BOX, true],
    [`${slug}-maskable-512.png`, 512, .5, false],
    [`apple-touch-icon-${slug}.png`, 180, .5, false],
  ];
  if (!dryRun) mkdirSync(outDir, { recursive: true });
  for (const [name, size, box, rounded] of targets) {
    const png = encodePng(size, size, render(lines, viewBox, strokeWidth, size, box, rgb, rounded), rounded);
    if (!dryRun) writeFileSync(join(outDir, name), png);
  }
  return targets.map(([name]) => name);
}

// ===== CLI =====
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values } = parseArgs({ options: { slug: { type: 'string' }, svg: { type: 'string' }, color: { type: 'string' }, out: { type: 'string', default: 'icons' } } });
  if (!values.slug || !values.svg || !values.color) {
    console.error('Uso: node make-icons.mjs --slug <slug> --svg <arquivo.svg> --color "#rrggbb" [--out icons]');
    process.exit(1);
  }
  const names = makeIcons({ slug: values.slug, svg: readFileSync(values.svg, 'utf8'), color: values.color, outDir: values.out });
  for (const name of names) console.log(`ícone: ${join(values.out, name)}`);
}
