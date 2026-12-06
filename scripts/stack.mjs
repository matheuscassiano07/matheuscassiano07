#!/usr/bin/env node
/**
 * Card de stack com os logos de verdade, nos temas claro e escuro, sem fundo.
 *   node scripts/stack.mjs  ->  assets/stack-{light,dark}.svg
 * Adaptado de github.com/tanashic0dex (scripts/cards.mjs). Ícones: Simple Icons (CC0) e Devicon (MIT).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ICONS = JSON.parse(await fs.readFile(path.join(ROOT, "scripts", "icons.json"), "utf8"));

const STACK = [
  ["linguagens", ["Python", "JavaScript"]],
  ["nuvem", ["AWS", "Terraform", "Kubernetes", "Docker"]],
  ["infra", ["Linux", "CI/CD"]],
];

const THEMES = {
  light: { border: "#d1d9e0", text: "#1f2328", muted: "#59636e", chip: "#f6f8fa" },
  dark: { border: "#3d444d", text: "#f0f6fc", muted: "#9198a1", chip: "#151b23" },
};
const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const lum = (hex) => {
  const [r, g, b] = hex.replace("#", "").padEnd(6, hex.slice(-1)).match(/../g).map((c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// logo que some no chip (preto no escuro, neon no claro) usa a cor do texto
const ink = (fill, T) => (fill === "text" || (fill !== "#fff" && contrast(fill, T.chip) < 2) ? T.text : fill);

function logo(name, x, y, T) {
  const icon = ICONS[name];
  if (!icon) throw new Error(`sem ícone para ${name}`);
  return `<svg x="${x}" y="${y}" width="14" height="14" viewBox="${icon.viewBox}">${icon.paths.map((p) => `<path d="${p.d}" fill="${ink(p.fill, T)}"${p.rule ? ` fill-rule="${p.rule}"` : ""}/>`).join("")}</svg>`;
}

function stack(T) {
  const W = 940, PAD = 24, COL = 160, CH = 28, GAP = 6, LINE = CH + GAP, SECTION = 18;
  let y = PAD;
  const rows = STACK.map(([label, items], r) => {
    const rule = r ? `<line x1="${PAD}" x2="${W - PAD}" y1="${y - SECTION / 2 - 0.5}" y2="${y - SECTION / 2 - 0.5}" stroke="${T.border}" stroke-dasharray="2 4"/>` : "";
    const head = `<text x="${PAD}" y="${y + 18}" class="m">${esc(label)}</text>`;
    let x = COL;
    const chips = items.map((name) => {
      const w = Math.ceil(name.length * 7.2 + 40);
      if (x + w > W - PAD) { x = COL; y += LINE; }
      const out = `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${CH - 1}" rx="${CH / 2}" fill="${T.chip}" stroke="${T.border}"/>${logo(name, x + 10, y + 7, T)}<text x="${x + 30}" y="${y + 18}" class="m" style="fill:${T.text}">${esc(name)}</text>`;
      x += w + GAP;
      return out;
    }).join("");
    y += CH + SECTION;
    return rule + head + chips;
  }).join("\n");
  const H = y - SECTION + PAD;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Stack: ${esc(STACK.flatMap(([, i]) => i).join(", "))}">
<style>
text{font-family:${SANS};fill:${T.text}}
.m{font-family:${MONO};font-size:11.5px;fill:${T.muted}}
</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="12" fill="none" stroke="${T.border}"/>
${rows}
</svg>`;
}

for (const [name, T] of Object.entries(THEMES)) await fs.writeFile(path.join(ROOT, "assets", `stack-${name}.svg`), stack(T));
console.log("✓ assets/stack-{light,dark}.svg");
