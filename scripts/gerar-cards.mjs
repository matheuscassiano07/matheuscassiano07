// Gera os cards SVG do perfil a partir da API GraphQL do GitHub.
// Uso: GITHUB_TOKEN=... node scripts/gerar-cards.mjs
// Sem dependências: roda com Node 20+.

import { mkdir, writeFile } from "node:fs/promises";

const USUARIO = process.env.USUARIO || "matheuscassiano07";
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (!TOKEN) {
  console.error("Defina GITHUB_TOKEN.");
  process.exit(1);
}

async function gql(query, variables = {}, token = TOKEN) {
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "cards-perfil" },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(JSON.stringify(j.errors));
  return j.data;
}

// ---------- coleta ----------
const base = await gql(
  `query($login:String!){
    user(login:$login){
      createdAt
      todos: repositories(ownerAffiliations:OWNER, privacy:PUBLIC){ totalCount }
      repositories(ownerAffiliations:OWNER, privacy:PUBLIC, isFork:false, first:100){
        nodes{ name stargazerCount
          languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } } }
      }
      contributionsCollection{ contributionYears }
    }
  }`,
  { login: USUARIO },
);
const u = base.user;

let totalContrib = 0;
const dias = new Map();
for (const ano of u.contributionsCollection.contributionYears) {
  const d = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){
      user(login:$login){ contributionsCollection(from:$from,to:$to){
        totalCommitContributions
        contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
      } }
    }`,
    { login: USUARIO, from: `${ano}-01-01T00:00:00Z`, to: `${ano}-12-31T23:59:59Z` },
  );
  const c = d.user.contributionsCollection;
  totalContrib += c.contributionCalendar.totalContributions;
  for (const w of c.contributionCalendar.weeks)
    for (const dia of w.contributionDays) dias.set(dia.date, dia.contributionCount);
}

// sequências (dias seguidos com contribuição)
const ordem = [...dias.keys()].sort();
const hoje = new Date().toISOString().slice(0, 10);
let maior = 0, atual = 0, corrida = 0;
for (const data of ordem) {
  if (data > hoje) break;
  corrida = dias.get(data) > 0 ? corrida + 1 : 0;
  if (corrida > maior) maior = corrida;
}
// sequência atual: conta para trás a partir de hoje (hoje sem contribuição ainda não quebra)
for (let i = ordem.indexOf(hoje) >= 0 ? ordem.indexOf(hoje) : ordem.length - 1; i >= 0; i--) {
  const n = dias.get(ordem[i]);
  if (n > 0) atual++;
  else if (ordem[i] === hoje) continue;
  else break;
}
const diasAtivos = ordem.filter((d) => d <= hoje && dias.get(d) > 0).length;
const umAnoAtras = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
const ultimoAno = ordem.filter((d) => d > umAnoAtras && d <= hoje).reduce((s, d) => s + dias.get(d), 0);

// linguagens (bytes dos repos públicos, sem forks; notebooks contam pouco por causa das saídas)
const PESO = { "Jupyter Notebook": 0.1 };
const IGNORAR = new Set(["TeX", "Dockerfile", "Procfile", "Batchfile", "PowerShell", "Shell"]);
const langs = new Map();
let estrelas = 0;
for (const r of u.repositories.nodes) {
  estrelas += r.stargazerCount;
  for (const e of r.languages.edges) {
    if (IGNORAR.has(e.node.name)) continue;
    const atualL = langs.get(e.node.name) || { size: 0, color: e.node.color || "#8b949e" };
    atualL.size += e.size * (PESO[e.node.name] ?? 1);
    langs.set(e.node.name, atualL);
  }
}
const somaL = [...langs.values()].reduce((s, l) => s + l.size, 0) || 1;
const topL = [...langs.entries()]
  .map(([nome, l]) => ({ nome, cor: l.color, pct: (l.size / somaL) * 100 }))
  .sort((a, b) => b.pct - a.pct)
  .slice(0, 6);

const anosAtivo = new Date().getFullYear() - new Date(u.createdAt).getFullYear() + 1;

// ---------- desenho ----------
const fmt = (n) => n.toLocaleString("pt-BR");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const ESTILO = `
  <style>
    .bg{fill:#ffffff;stroke:#d8e1ec}
    .t{font:600 15px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#0f172a}
    .n{font:700 26px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#0f172a}
    .l{font:400 12px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#57606a}
    .s{font:400 11px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:#8b949e}
    .trilho{fill:#eef2f7}
    .fade{opacity:0;animation:in .6s ease forwards}
    @keyframes in{to{opacity:1}}
    @media (prefers-color-scheme: dark){
      .bg{fill:#0d1117;stroke:#30363d}
      .t,.n{fill:#e6edf3}
      .l{fill:#9da7b3}
      .trilho{fill:#21262d}
    }
  </style>
  <defs>
    <linearGradient id="g" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#8b5cf6"/>
    </linearGradient>
  </defs>`;

function cardResumo() {
  const W = 840, H = 150;
  const itens = [
    [fmt(totalContrib), "contribuições no total"],
    [fmt(ultimoAno), "no último ano"],
    [fmt(diasAtivos), "dias com contribuição"],
    [`${maior} dias`, "maior sequência seguida"],
    [fmt(u.todos.totalCount), "repositórios públicos"],
  ];
  const col = (W - 48) / itens.length;
  const blocos = itens
    .map(([n, l], i) => {
      const x = 24 + col * i + col / 2;
      return `<g class="fade" style="animation-delay:${i * 90}ms">
        <text class="n" x="${x}" y="80" text-anchor="middle">${esc(n)}</text>
        <text class="l" x="${x}" y="102" text-anchor="middle">${esc(l)}</text></g>`;
    })
    .join("");
  const divisores = itens
    .slice(1)
    .map((_, i) => `<line x1="${24 + col * (i + 1)}" y1="56" x2="${24 + col * (i + 1)}" y2="108" stroke="#8b949e" stroke-opacity=".25"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Resumo de atividade no GitHub">
  ${ESTILO}
  <rect class="bg" x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14"/>
  <rect x="24" y="22" width="4" height="16" rx="2" fill="url(#g)"/>
  <text class="t" x="36" y="35">Atividade no GitHub</text>
  <text class="s" x="${W - 24}" y="35" text-anchor="end">${anosAtivo} anos de GitHub${estrelas > 0 ? ` · ${fmt(estrelas)} estrelas` : ""} · atualizado em ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</text>
  ${divisores}${blocos}
  <rect x="24" y="${H - 22}" width="${W - 48}" height="3" rx="1.5" fill="url(#g)" opacity=".8"/>
</svg>`;
}

function cardLinguagens() {
  const W = 840, H = 130;
  const larg = W - 48;
  let x = 24;
  const barra = topL
    .map((l) => {
      const w = Math.max(2, (l.pct / 100) * larg);
      const r = `<rect x="${x}" y="52" width="${w}" height="10" fill="${l.cor}"/>`;
      x += w;
      return r;
    })
    .join("");
  const coluna = larg / 3;
  const legenda = topL
    .map((l, i) => {
      const lx = 24 + (i % 3) * coluna, ly = 88 + Math.floor(i / 3) * 22;
      return `<g class="fade" style="animation-delay:${i * 70}ms"><circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${l.cor}"/>
        <text class="l" x="${lx + 16}" y="${ly}"><tspan class="t" style="font-size:12px">${esc(l.nome)}</tspan>  ${l.pct.toFixed(1).replace(".", ",")}%</text></g>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Linguagens mais usadas">
  ${ESTILO}
  <clipPath id="c"><rect x="24" y="52" width="${larg}" height="10" rx="5"/></clipPath>
  <rect class="bg" x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14"/>
  <rect x="24" y="22" width="4" height="16" rx="2" fill="url(#g)"/>
  <text class="t" x="36" y="35">Linguagens mais usadas</text>
  <text class="s" x="${W - 24}" y="35" text-anchor="end">repositórios públicos</text>
  <rect class="trilho" x="24" y="52" width="${larg}" height="10" rx="5"/>
  <g clip-path="url(#c)">${barra}</g>
  ${legenda}
</svg>`;
}

// Selo da Nurbie: o código é privado, então o token padrão do Action não enxerga.
// Precisa do secret NURBIE_TOKEN (token só de leitura daquele repositório).
// Sem ele, o selo atual fica como está.
const NURBIE_REPO = process.env.NURBIE_REPO || "matheuscassiano07/software-completo";
async function seloNurbie() {
  const tk = process.env.NURBIE_TOKEN;
  if (!tk) return console.log("NURBIE_TOKEN ausente: selo da Nurbie mantido.");
  const [owner, name] = NURBIE_REPO.split("/");
  let r;
  try {
    r = (await gql(
      `query($o:String!,$n:String!){ repository(owner:$o,name:$n){
        prs: pullRequests{ totalCount }
        mesclados: pullRequests(states:MERGED){ totalCount }
        defaultBranchRef{ target{ ... on Commit{ history{ totalCount } } } }
      } }`,
      { o: owner, n: name },
      tk,
    )).repository;
  } catch (e) {
    return console.warn("Não deu para ler a Nurbie, selo mantido:", e.message);
  }
  const partes = [
    `${fmt(r.prs.totalCount)} PRs`,
    `${fmt(r.mesclados.totalCount)} mesclados`,
    `${fmt(r.defaultBranchRef.target.history.totalCount)} commits`,
  ];
  const texto = partes.join("  ·  ");
  const W = Math.round(texto.length * 6.4 + 30), H = 24;
  await writeFile("assets/nurbie.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Nurbie: ${esc(partes.join(", "))}">
  <defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>
  <rect x=".75" y=".75" width="${W - 1.5}" height="${H - 1.5}" rx="${(H - 1.5) / 2}" fill="#0d1117" stroke="url(#g)" stroke-width="1.5"/>
  <circle cx="13" cy="${H / 2}" r="3.5" fill="url(#g)"/>
  <text x="23" y="16" font-family="-apple-system,'Segoe UI',Helvetica,Arial,sans-serif" font-size="11.5" font-weight="600" fill="#e6edf3" xml:space="preserve">${esc(texto)}</text>
</svg>`);
  console.log("Nurbie:", texto);
}

await mkdir("assets", { recursive: true });
await writeFile("assets/resumo.svg", cardResumo());
await writeFile("assets/linguagens.svg", cardLinguagens());
await seloNurbie();
console.log({ totalContrib, ultimoAno, diasAtivos, atual, maior, repos: u.todos.totalCount, estrelas, topL: topL.map((l) => `${l.nome} ${l.pct.toFixed(1)}%`) });
