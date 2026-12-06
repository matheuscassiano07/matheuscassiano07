// Gera os cards SVG do perfil a partir da API GraphQL do GitHub.
// Uso: GITHUB_TOKEN=... [PERFIL_TOKEN=...] SAIDA=saida node scripts/gerar-cards.mjs
// Sem dependências: roda com Node 20+.
//
// PERFIL_TOKEN (ou NURBIE_TOKEN) é um token pessoal só de leitura que enxerga os
// repositórios privados. Sem ele, o token padrão do Action só vê os públicos e os
// números dos privados ficam como estavam na última vez (guardados em dados.json).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const USUARIO = process.env.USUARIO || "matheuscassiano07";
const SAIDA = process.env.SAIDA || "saida";
// O repositório da Nurbie se chamava software-completo. O nome antigo continua
// valendo para dados salvos antes da troca.
const RENOMEADOS = {};
const novoNome = (nome) => RENOMEADOS[nome] || nome;
const NURBIE_REPO = novoNome((process.env.NURBIE_REPO || "matheuscassiano07/software-completo").split("/")[1]);
const NOMES = { "software-completo": "Nurbie", nurbie: "Nurbie (vitrine)" };
const TOKEN_PADRAO = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const TOKEN_PESSOAL = process.env.PERFIL_TOKEN || process.env.NURBIE_TOKEN;
if (!TOKEN_PADRAO && !TOKEN_PESSOAL) {
  console.error("Defina GITHUB_TOKEN ou PERFIL_TOKEN.");
  process.exit(1);
}

async function gql(query, variables, token) {
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "cards-perfil" },
    body: JSON.stringify({ query, variables }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j.errors) throw new Error(JSON.stringify(j.errors));
  return j.data;
}

// ---------- repositórios ----------
const CAMPOS_REPO = `nodes{
  name isPrivate isFork pushedAt homepageUrl
  primaryLanguage{ name color }
  languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } }
  pullRequests{ totalCount }
  defaultBranchRef{ target{ ... on Commit{ history{ totalCount } } } }
}`;

// A lista traz os privados que o token tiver permissão de ler.
async function lerRepos() {
  const consulta = `query($login:String!){ user(login:$login){ repositories(ownerAffiliations:OWNER, first:100, orderBy:{field:PUSHED_AT, direction:DESC}){ ${CAMPOS_REPO} } } }`;
  for (const token of [TOKEN_PESSOAL, TOKEN_PADRAO].filter(Boolean)) {
    try {
      const d = await gql(consulta, { login: USUARIO }, token);
      return { token, nodes: d.user.repositories.nodes };
    } catch (e) {
      console.warn("Um dos tokens não funcionou, tentando o próximo:", e.message);
    }
  }
  throw new Error("Nenhum token funcionou.");
}

const { token: TOKEN, nodes } = await lerRepos();
const frescos = nodes
  .filter((r) => !r.isFork)
  .map((r) => ({
    nome: novoNome(r.name),
    privado: r.isPrivate,
    pushedAt: r.pushedAt,
    linguagem: r.primaryLanguage?.name || null,
    cor: r.primaryLanguage?.color || "#8b949e",
    commits: r.defaultBranchRef?.target?.history?.totalCount ?? 0,
    prs: r.pullRequests.totalCount,
    langs: r.languages.edges.map((e) => ({ nome: e.node.name, cor: e.node.color || "#8b949e", size: e.size })),
  }));

// Repositórios de outras pessoas ou organizações onde você colabora: contam só
// os seus commits e os seus pull requests, não o trabalho dos outros.
async function lerColaboracoes() {
  const d = await gql(
    `query($login:String!){ user(login:$login){ id repositories(ownerAffiliations:[COLLABORATOR, ORGANIZATION_MEMBER], first:50){ nodes{
      nameWithOwner name owner{ login } isPrivate isFork pushedAt
      primaryLanguage{ name color }
      languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } }
      defaultBranchRef{ target{ ... on Commit{ todos:history{ totalCount } } } }
    } } } }`,
    { login: USUARIO },
    TOKEN,
  );
  const lista = d.user.repositories.nodes.filter((r) => !r.isFork && r.defaultBranchRef);
  if (!lista.length) return [];
  const partes = lista.map(
    (r, i) => `r${i}: repository(owner:${JSON.stringify(r.owner.login)}, name:${JSON.stringify(r.name)}){ defaultBranchRef{ target{ ... on Commit{ history(author:{id:${JSON.stringify(d.user.id)}}){ totalCount } } } } }
    p${i}: search(type:ISSUE, query:${JSON.stringify(`repo:${r.nameWithOwner} is:pr author:${USUARIO}`)}){ issueCount }`,
  );
  const m = await gql(`query{ ${partes.join(" ")} }`, {}, TOKEN);
  return lista
    .map((r, i) => {
      const meus = m[`r${i}`]?.defaultBranchRef?.target?.history?.totalCount ?? 0;
      const todos = r.defaultBranchRef.target.todos.totalCount || 1;
      return {
        nome: r.nameWithOwner,
        colab: true,
        dono: r.owner.login,
        privado: r.isPrivate,
        pushedAt: r.pushedAt,
        linguagem: r.primaryLanguage?.name || null,
        cor: r.primaryLanguage?.color || "#8b949e",
        commits: meus,
        prs: m[`p${i}`]?.issueCount ?? 0,
        // linguagens pesadas pela sua parte dos commits
        langs: r.languages.edges.map((e) => ({ nome: e.node.name, cor: e.node.color || "#8b949e", size: Math.round((e.size * meus) / todos) })),
      };
    })
    .filter((r) => r.commits > 0 || r.prs > 0);
}

let colaboracoes = [], colabOk = true;
try {
  colaboracoes = await lerColaboracoes();
} catch (e) {
  colabOk = false;
  console.warn("Não deu para ler as colaborações:", e.message);
}

// Junta com o que já se sabia: repositórios que este token não enxerga (privados)
// continuam com os últimos números conhecidos.
let anteriores = {};
try {
  anteriores = Object.fromEntries(
    Object.entries(JSON.parse(await readFile(join(SAIDA, "dados.json"), "utf8")).repos || {}).map(([k, r]) => [novoNome(k), { ...r, nome: novoNome(r.nome) }]),
  );
} catch {}
const viuPrivados = [...frescos, ...colaboracoes].some((r) => r.privado);
const repos = Object.fromEntries([...frescos, ...colaboracoes].map((r) => [r.nome, r]));
for (const [nome, r] of Object.entries(anteriores)) {
  if (repos[nome]) continue;
  if (r.colab ? !colabOk || (r.privado && !viuPrivados) : !viuPrivados) repos[nome] = r.colab ? r : { ...r, privado: true };
}
const lista = Object.values(repos);

let totalCommits = lista.reduce((s, r) => s + r.commits, 0);
let totalPRs = lista.reduce((s, r) => s + r.prs, 0);
const totalRepos = lista.length;
const privados = lista.filter((r) => r.privado).length;
const colabs = lista.filter((r) => r.colab).length;

// ---------- contribuições (calendário do perfil) ----------
const base = await gql(
  `query($login:String!){ user(login:$login){ createdAt contributionsCollection{ contributionYears } } }`,
  { login: USUARIO },
  TOKEN,
);
const u = base.user;
let totalContrib = 0, commitsCal = 0, prsCal = 0, privadasCal = 0;
const dias = new Map();
for (const ano of u.contributionsCollection.contributionYears) {
  const d = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){
      user(login:$login){ contributionsCollection(from:$from,to:$to){
        totalCommitContributions totalPullRequestContributions restrictedContributionsCount
        contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
      } }
    }`,
    { login: USUARIO, from: `${ano}-01-01T00:00:00Z`, to: `${ano}-12-31T23:59:59Z` },
    TOKEN,
  );
  const cc = d.user.contributionsCollection;
  commitsCal += cc.totalCommitContributions;
  prsCal += cc.totalPullRequestContributions;
  privadasCal += cc.restrictedContributionsCount;
  const c = cc.contributionCalendar;
  totalContrib += c.totalContributions;
  for (const w of c.weeks) for (const dia of w.contributionDays) dias.set(dia.date, dia.contributionCount);
}
// O calendário conta commits e PRs em qualquer branch e repositório. Com um
// PERFIL_TOKEN (repo + read:user) ele inclui os privados; sem ele os privados
// viram "contribuições privadas" sem tipo, e não dá para separar commit de PR.
// A soma por repositório só vê a branch principal, então fica bem abaixo do real.
totalCommits = Math.max(totalCommits, commitsCal);
totalPRs = Math.max(totalPRs, prsCal);
const ordem = [...dias.keys()].sort();
const hoje = new Date().toISOString().slice(0, 10);
let maior = 0, corrida = 0;
for (const data of ordem) {
  if (data > hoje) break;
  corrida = dias.get(data) > 0 ? corrida + 1 : 0;
  if (corrida > maior) maior = corrida;
}
const diasAtivos = ordem.filter((d) => d <= hoje && dias.get(d) > 0).length;
const anosAtivo = new Date().getFullYear() - new Date(u.createdAt).getFullYear() + 1;

// ---------- linguagens (todos os repositórios que se conhece) ----------
const PESO = { "Jupyter Notebook": 0.1 }; // notebooks pesam muito por causa das saídas
const IGNORAR = new Set(["TeX", "Dockerfile", "Procfile", "Batchfile", "PowerShell", "Shell", "Makefile"]);
const langs = new Map();
for (const r of lista)
  for (const e of r.langs || []) {
    if (IGNORAR.has(e.nome)) continue;
    const l = langs.get(e.nome) || { size: 0, cor: e.cor };
    l.size += e.size * (PESO[e.nome] ?? 1);
    langs.set(e.nome, l);
  }
const somaL = [...langs.values()].reduce((s, l) => s + l.size, 0) || 1;
const topL = [...langs.entries()]
  .map(([nome, l]) => ({ nome, cor: l.cor, pct: (l.size / somaL) * 100 }))
  .sort((a, b) => b.pct - a.pct)
  .slice(0, 6);
// Perfil em preto e branco: cada linguagem ganha um tom de cinza pela posição no ranking.
const CINZAS = ["#116329", "#2da44e", "#4ac26b", "#7ad48f", "#aceebb", "#818b98"];
topL.forEach((l, i) => (l.cor = CINZAS[i]));
const cinzaDe = (nome) => topL.find((l) => l.nome === nome)?.cor || "#4a4a4a";

// ---------- desenho ----------
const fmt = (n) => n.toLocaleString("pt-BR");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const agora = new Date();
const quando = (() => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(agora)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month} às ${p.hour}:${p.minute}`;
})();
function relativo(iso) {
  const min = (agora - new Date(iso)) / 6e4;
  if (min < 60) return "mexido agora há pouco";
  const h = min / 60;
  if (h < 24) return `mexido há ${Math.floor(h)} h`;
  const d = h / 24;
  if (d < 2) return "mexido ontem";
  if (d < 45) return `mexido há ${Math.floor(d)} dias`;
  const m = d / 30.4;
  if (m < 12) return `mexido há ${Math.floor(m)} ${Math.floor(m) === 1 ? "mês" : "meses"}`;
  const a = Math.floor(m / 12);
  return `mexido há ${a} ${a === 1 ? "ano" : "anos"}`;
}

const FONTE = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const ESTILO = `
  <style>
    .bg{fill:none;stroke:none}
    .tile{fill:none;stroke:#d1d9e0}
    .t{font:600 15px ${FONTE};fill:#1f2328;letter-spacing:.2px}
    .nm{font:600 13px ${FONTE};fill:#1f2328}
    .n{font:700 26px ${FONTE};fill:#1f2328}
    .l{font:400 12px ${FONTE};fill:#59636e}
    .s{font:400 11px ${FONTE};fill:#818b98}
    .trilho{fill:#eff2f5}
    .ic{fill:none;stroke:#818b98;stroke-width:1.4}
    @media (prefers-color-scheme: dark){
      .tile{stroke:#3d444d} .t,.nm,.n{fill:#f0f6fc} .l{fill:#9198a1} .s{fill:#656c76}
      .trilho{fill:#151b23} .ic{stroke:#656c76}
    }
    .fade{opacity:0;animation:in .7s ease forwards}
    .sobe{opacity:0;animation:sobe .7s cubic-bezier(.2,.7,.3,1) forwards}
    @keyframes in{to{opacity:1}}
    @keyframes sobe{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
    @media (prefers-reduced-motion: reduce){ .fade,.sobe{animation:none;opacity:1} }
  </style>
  <defs>
    <linearGradient id="fundo" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="g" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#2da44e"/><stop offset="1" stop-color="#818b98"/>
    </linearGradient>
    <linearGradient id="corre" x1="0" x2=".5" y1="0" y2="0" spreadMethod="reflect">
      <stop offset="0" stop-color="#aceebb"/><stop offset="1" stop-color="#2da44e"/>
      <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="1 0" dur="4s" repeatCount="indefinite"/>
    </linearGradient>
  </defs>`;

// Bolinha branca pulsando: mostra que o card é atualizado sozinho.
const aoVivo = (cx, cy) => `
  <circle cx="${cx}" cy="${cy}" r="3.5" fill="#2da44e"/>
  <circle cx="${cx}" cy="${cy}" r="3.5" fill="none" stroke="#2da44e" stroke-width="1.5">
    <animate attributeName="r" values="3.5;9" dur="2s" repeatCount="indefinite"/>
    <animate attributeName="stroke-opacity" values=".9;0" dur="2s" repeatCount="indefinite"/>
  </circle>`;

const cabecalho = (W, titulo, direita) => `
  <rect class="bg" x=".5" y=".5" width="${W - 1}" height="${H_ATUAL - 1}" rx="14"/>
  <rect x="24" y="22" width="4" height="16" rx="2" fill="url(#g)"/>
  <text class="t" x="36" y="35">${esc(titulo)}</text>
  ${direita}`;
let H_ATUAL = 0;

// Número que sobe de 0 até o valor final. Cada quadro aparece por um instante (SMIL).
// Se o leitor não roda animação, só o valor final aparece.
function contador(valor, formatar, x, y, atraso) {
  const N = 16, DUR = 1.3, passo = DUR / N;
  let s = "";
  for (let k = 1; k < N; k++) {
    const p = 1 - Math.pow(1 - k / N, 3);
    s += `<text class="n" x="${x}" y="${y}" text-anchor="middle" opacity="0">${esc(formatar(Math.round(valor * p)))}<set attributeName="opacity" to="1" begin="${(atraso + passo * (k - 1)).toFixed(3)}s" dur="${(passo + 0.01).toFixed(3)}s"/></text>`;
  }
  s += `<text class="n" x="${x}" y="${y}" text-anchor="middle">${esc(formatar(valor))}<set attributeName="opacity" to="0" begin="0s" dur="${(atraso + passo * (N - 1)).toFixed(3)}s"/></text>`;
  return s;
}

function cardResumo() {
  const W = 840, H = (H_ATUAL = 160);
  const itens = [
    [totalCommits, fmt, ["commits", "em todos os repositórios"]],
    [totalPRs, fmt, ["pull requests", "em todos os repositórios"]],
    [totalRepos, fmt, ["repositórios", [
      privados && `${privados} ${privados === 1 ? "privado" : "privados"}`,
      colabs && `${colabs} em colaboração`,
    ].filter(Boolean).join(" · ") || "públicos"]],
    [totalContrib, fmt, ["contribuições", "no perfil"]],
    [maior, (v) => `${v} dias`, ["maior sequência", "com contribuição"]],
  ];
  const col = (W - 48) / itens.length;
  const blocos = itens
    .map(([v, f, l], i) => {
      const x = 24 + col * i + col / 2;
      const atraso = 0.15 + i * 0.12;
      return `<g class="fade" style="animation-delay:${Math.round(atraso * 1000)}ms">${contador(v, f, x, 86, atraso)}
        <text class="l" x="${x}" y="106" text-anchor="middle">${esc(l[0])}</text>
        <text class="s" x="${x}" y="121" text-anchor="middle">${esc(l[1])}</text></g>`;
    })
    .join("");
  const divisores = itens
    .slice(1)
    .map((_, i) => `<line x1="${24 + col * (i + 1)}" y1="58" x2="${24 + col * (i + 1)}" y2="124" stroke="#818b98" stroke-opacity=".2"/>`)
    .join("");
  const larg = W - 48;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Atividade no GitHub: ${fmt(totalCommits)} commits, ${fmt(totalPRs)} pull requests, ${totalRepos} repositórios">
  ${ESTILO}
  ${cabecalho(W, "Atividade no GitHub", `
  ${aoVivo(W - 30, 31)}
  <text class="s" x="${W - 42}" y="35" text-anchor="end">${anosAtivo} anos de GitHub · ${fmt(diasAtivos)} dias com contribuição · atualizado ${quando}</text>`)}
  ${divisores}${blocos}
  <rect class="trilho" x="24" y="${H - 26}" width="${larg}" height="4" rx="2"/>
  <rect x="24" y="${H - 26}" width="${larg}" height="4" rx="2" fill="url(#corre)">
    <animate attributeName="width" from="0" to="${larg}" dur="1.4s" begin="0s" calcMode="spline" keySplines=".2 .7 .3 1" keyTimes="0;1" fill="freeze"/>
  </rect>
</svg>`;
}

function cardLinguagens() {
  const W = 840, H = (H_ATUAL = 130);
  const larg = W - 48;
  let x = 24;
  const barra = topL
    .map((l) => {
      const w = Math.max(2, (l.pct / 100) * larg);
      const r = `<rect x="${x.toFixed(1)}" y="52" width="${w.toFixed(1)}" height="10" fill="${l.cor}"/>`;
      x += w;
      return r;
    })
    .join("");
  const coluna = larg / 3;
  const legenda = topL
    .map((l, i) => {
      const lx = 24 + (i % 3) * coluna, ly = 88 + Math.floor(i / 3) * 22;
      return `<g class="fade" style="animation-delay:${900 + i * 90}ms"><circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${l.cor}"/>
        <text class="l" x="${lx + 16}" y="${ly}"><tspan class="nm" style="font-size:12px">${esc(l.nome)}</tspan>  ${l.pct.toFixed(1).replace(".", ",")}%</text></g>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Linguagens mais usadas: ${esc(topL.map((l) => `${l.nome} ${l.pct.toFixed(1)}%`).join(", "))}">
  ${ESTILO}
  <clipPath id="c"><rect x="24" y="52" width="${larg}" height="10" rx="5">
    <animate attributeName="width" from="0" to="${larg}" dur="1.2s" begin=".2s" calcMode="spline" keySplines=".2 .7 .3 1" keyTimes="0;1" fill="freeze"/>
  </rect></clipPath>
  ${cabecalho(W, "Linguagens mais usadas", `<text class="s" x="${W - 24}" y="35" text-anchor="end">todos os repositórios, inclusive os privados</text>`)}
  <rect class="trilho" x="24" y="52" width="${larg}" height="10" rx="5"/>
  <g clip-path="url(#c)">${barra}</g>
  ${legenda}
</svg>`;
}

// Cadeado pequeno desenhado à mão (emoji não renderiza igual em todo lugar).
const cadeado = (x, y) => `<g transform="translate(${x} ${y})"><rect x="0" y="5" width="9" height="7" rx="1.5" fill="#8a8a8a"/><path class="ic" d="M2 5.5V3.6a2.5 2.5 0 0 1 5 0V5.5"/></g>`;

function cardProjetos() {
  const projetos = lista
    .filter((r) => r.nome.toLowerCase() !== USUARIO.toLowerCase() && r.commits > 0)
    .sort((a, b) => new Date(b.pushedAt) - new Date(a.pushedAt));
  const W = 840, COLS = 2, GAP = 10, ALT = 50, TOPO = 56;
  const larg = (W - 48 - GAP * (COLS - 1)) / COLS;
  const linhas = Math.ceil(projetos.length / COLS);
  const H = (H_ATUAL = TOPO + linhas * (ALT + GAP) + 14);
  const corta = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const tiles = projetos
    .map((r, i) => {
      const x = 24 + (i % COLS) * (larg + GAP), y = TOPO + Math.floor(i / COLS) * (ALT + GAP);
      const nome = NOMES[r.nome] || (r.colab ? r.nome.split("/")[1] : r.nome);
      const tipo = r.colab ? `com ${r.dono}${r.privado ? ", privado" : ""}` : r.privado ? "código privado" : "público";
      const nx = x + 30 + (r.privado ? 14 : 0);
      return `<g class="sobe" style="animation-delay:${120 + i * 55}ms">
      <rect class="tile" x="${x}" y="${y}" width="${larg}" height="${ALT}" rx="10"/>
      <circle cx="${x + 16}" cy="${y + 19}" r="5" fill="${cinzaDe(r.linguagem)}"/>
      ${r.privado ? cadeado(x + 28, y + 9) : ""}
      <text class="nm" x="${nx}" y="${y + 23}">${esc(corta(nome, r.privado ? 34 : 36))}</text>
      <text class="s" x="${x + 30}" y="${y + 40}">${esc(r.linguagem || "sem linguagem")} · ${esc(tipo)} · ${esc(relativo(r.pushedAt))}</text>
      <text class="nm" x="${x + larg - 14}" y="${y + 23}" text-anchor="end">${fmt(r.commits)}</text>
      <text class="s" x="${x + larg - 14}" y="${y + 40}" text-anchor="end">${r.commits === 1 ? "commit" : "commits"}${r.colab ? (r.commits === 1 ? " seu" : " seus") : ""}${r.prs ? ` · ${fmt(r.prs)} PRs` : ""}</text>
    </g>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Todos os projetos: ${esc(projetos.map((r) => NOMES[r.nome] || r.nome).join(", "))}">
  ${ESTILO}
  ${cabecalho(W, "Todos os projetos", `<text class="s" x="${W - 24}" y="35" text-anchor="end">do mais recente ao mais antigo · atualizado ${quando}</text>`)}
  ${tiles}
</svg>`;
}

function seloNurbie() {
  const r = repos[NURBIE_REPO];
  if (!r) return null;
  const partes = [`${fmt(r.prs)} PRs`, `${fmt(r.commits)} commits`];
  const texto = partes.join("  ·  ");
  const W = Math.round(texto.length * 7 + 38), H = 26;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Nurbie: ${esc(partes.join(", "))}">
  <defs><linearGradient id="g" x1="0" x2=".6" spreadMethod="reflect"><stop offset="0" stop-color="#aceebb"/><stop offset="1" stop-color="#2da44e"/>
    <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="1.2 0" dur="3s" repeatCount="indefinite"/></linearGradient></defs>
  <rect x=".75" y=".75" width="${W - 1.5}" height="${H - 1.5}" rx="${(H - 1.5) / 2}" fill="none" stroke="url(#g)" stroke-width="1.5"/>
  ${aoVivo(15, H / 2)}
  <text x="27" y="17.5" font-family="${FONTE}" font-size="12.5" font-weight="600" fill="#2da44e" xml:space="preserve">${esc(texto)}</text>
</svg>`;
}

// ---------- grava ----------
await mkdir(SAIDA, { recursive: true });
await writeFile(join(SAIDA, "resumo.svg"), cardResumo());
await writeFile(join(SAIDA, "linguagens.svg"), cardLinguagens());
await writeFile(join(SAIDA, "projetos.svg"), cardProjetos());
const selo = seloNurbie();
if (selo) await writeFile(join(SAIDA, "nurbie.svg"), selo);
await writeFile(join(SAIDA, "dados.json"), JSON.stringify({ atualizadoEm: agora.toISOString(), repos }, null, 1));
console.log({
  totalCommits, totalPRs, totalRepos, privados, colabs, colabOk, viuPrivados, totalContrib, diasAtivos, maior,
  topL: topL.map((l) => `${l.nome} ${l.pct.toFixed(1)}%`),
});
