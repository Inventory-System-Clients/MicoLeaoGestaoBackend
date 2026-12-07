// Confere o catálogo de acessos contra as rotas reais da API.
// Uso: npm run verificar:permissoes   (não conecta no banco)
//
// 1. Toda rota autenticada está em exatamente uma ação (e toda rota do
//    catálogo existe).
// 2. As rotas de uma mesma ação têm hoje os mesmos perfis com acesso.
// 3. Ação só de tela tem `perfisPadrao`.
// 4. Com os perfis iniciais (os de antes do cadastro de perfis, 07/12/2026),
//    cada perfil é liberado exatamente nas rotas das ações da sua lista e
//    barrado no resto (menos as rotas sempre liberadas).
import { listarRotasDaApi } from "../src/permissoes/rotasDaApi.js";
import { ACOES } from "../src/permissoes/catalogo.js";
import {
  ROTAS_SEMPRE_LIBERADAS,
  calcularPadroes,
  decidirAcesso,
  encontrarRota,
} from "../src/permissoes/acessos.js";
import { usarPerfisEmMemoria } from "../src/permissoes/perfisCache.js";

const problemas = [];
const rotulo = (r) => `${r.metodo} ${r.caminho}`;

// Mesma rota registrada duas vezes (ex.: /api/graficos) conta uma vez só
const rotas = [...new Map(listarRotasDaApi().map((r) => [rotulo(r), r])).values()];
const autenticadas = rotas.filter((r) => r.autenticada);
const rolesDe = new Map(rotas.map((r) => [rotulo(r), r.roles]));

// 1. Cobertura
const donoDaRota = new Map();
for (const acao of ACOES) {
  for (const rota of acao.rotas || []) {
    if (!rolesDe.has(rota)) problemas.push(`[${acao.chave}] rota não existe na API: ${rota}`);
    if (donoDaRota.has(rota)) {
      problemas.push(`Rota em duas ações (${donoDaRota.get(rota)} e ${acao.chave}): ${rota}`);
    }
    donoDaRota.set(rota, acao.chave);
  }
}
for (const rota of autenticadas) {
  const chave = rotulo(rota);
  if (!donoDaRota.has(chave) && !ROTAS_SEMPRE_LIBERADAS.includes(chave)) {
    problemas.push(`Rota fora do catálogo: ${chave}`);
  }
  // A busca da requisição tem que achar a própria rota (não outra parecida)
  const exemplo = rota.caminho.replace(/:[^/]+/g, "x1");
  const achada = encontrarRota(rota.metodo, exemplo);
  const esperada = donoDaRota.get(chave) ?? null;
  if (esperada && achada?.chave !== esperada) {
    problemas.push(`${chave} cai na ação errada (${achada?.chave}) ao buscar ${exemplo}`);
  }
}

// 2. Perfis iguais dentro da ação
const texto = (roles) => (roles === null ? "todos" : [...roles].sort().join(","));
for (const acao of ACOES) {
  const conjuntos = new Set((acao.rotas || []).map((rota) => texto(rolesDe.get(rota) ?? [])));
  if (conjuntos.size > 1) {
    problemas.push(`[${acao.chave}] rotas com perfis diferentes: ${[...conjuntos].join(" | ")}`);
  }
  // 3. Ação só de tela
  if (!acao.rotas?.length && !acao.perfisPadrao) {
    problemas.push(`[${acao.chave}] ação só de tela sem perfisPadrao`);
  }
  for (const req of acao.requer || []) {
    if (!ACOES.some((a) => a.chave === req)) problemas.push(`[${acao.chave}] requer ação inexistente: ${req}`);
  }
}

// 4. Simulação com os perfis iniciais, sem ajustes
const padroes = calcularPadroes(rotas);
usarPerfisEmMemoria(Object.entries(padroes).map(([chave, acoes]) => ({ chave, acoes, limites: {} })));
for (const rota of autenticadas) {
  const exemplo = rota.caminho.replace(/:[^/]+/g, "x1");
  const sempre = ROTAS_SEMPRE_LIBERADAS.includes(rotulo(rota));
  const chave = donoDaRota.get(rotulo(rota));
  for (const [role, acoes] of Object.entries(padroes)) {
    const decisao = decidirAcesso({ role, acessosPersonalizados: {} }, rota.metodo, exemplo);
    const esperado = sempre ? "SEGUIR" : acoes.includes(chave) ? "LIBERAR" : "NEGAR";
    if (decisao !== esperado) {
      problemas.push(`${role} teria ${decisao} em ${rotulo(rota)} (esperado ${esperado})`);
    }
  }
  for (const role of ["ADMIN", "DESENVOLVEDOR"]) {
    const decisao = decidirAcesso({ role, acessosPersonalizados: {} }, rota.metodo, exemplo);
    if (decisao !== "SEGUIR") problemas.push(`${role} teria ${decisao} em ${rotulo(rota)} (acesso total)`);
  }
}

console.log(`Rotas da API: ${rotas.length} (${autenticadas.length} autenticadas)`);
console.log(`Ações no catálogo: ${ACOES.length}`);
if (problemas.length) {
  console.log(`\n❌ ${problemas.length} problema(s):`);
  for (const problema of problemas) console.log(` - ${problema}`);
  process.exit(1);
}
console.log(
  "\n✅ Catálogo confere: toda rota numa ação, e cada perfil é liberado só nas ações da sua lista.",
);
process.exit(0);
