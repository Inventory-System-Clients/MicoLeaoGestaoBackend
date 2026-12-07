// Confere que a lista de permissões de cada perfil (tabela `perfis`) dá o
// mesmo acesso que as regras de ANTES do cadastro de perfis (07/12/2026):
// perfis antigos = regras de perfil de cada rota; restritos =
// PADRAO_PERFIS_RESTRITOS; capacidades = perfisPadrao. Rota por rota e
// capacidade por capacidade, para os perfis que existiam.
// Uso: npm run comparar:perfis
import { listarRotasDaApi } from "../src/permissoes/rotasDaApi.js";
import { decidirAcesso, encontrarRota, temAcao, PERFIS_LEGADOS, PADRAO_PERFIS_RESTRITOS } from "../src/permissoes/acessos.js";
import { ACOES } from "../src/permissoes/catalogo.js";
import { recarregarPerfis } from "../src/permissoes/perfisCache.js";

const perfis = (await recarregarPerfis()).filter((p) => PERFIS_LEGADOS.includes(p.chave) || PADRAO_PERFIS_RESTRITOS[p.chave]);
const rotas = listarRotasDaApi().filter((r) => r.autenticada);
const exemplo = (caminho) => caminho.replace(/:[^/]+/g, "1");
const legado = (role) => PERFIS_LEGADOS.includes(role);
let diferencas = 0;
const avisar = (texto) => {
  diferencas++;
  console.log(`❌ ${texto}`);
};

for (const perfil of perfis) {
  const usuario = { role: perfil.chave, acessosPersonalizados: {} };
  for (const rota of rotas) {
    const url = exemplo(rota.caminho);
    const achada = encontrarRota(rota.metodo, url);
    const antes = achada?.sempre
      ? true
      : legado(perfil.chave)
        ? rota.roles === null || rota.roles.includes(perfil.chave)
        : PADRAO_PERFIS_RESTRITOS[perfil.chave].includes(achada?.chave);
    const decisao = decidirAcesso(usuario, rota.metodo, url);
    const agora = decisao === "LIBERAR" || (decisao === "SEGUIR" && (rota.roles === null || rota.roles.includes(perfil.chave)));
    if (antes !== agora) {
      avisar(`${perfil.chave} ${rota.metodo} ${rota.caminho}: antes ${antes ? "deixava" : "bloqueava"}, agora ${agora ? "deixa" : "bloqueia"} (${achada?.chave || "sem ação"})`);
    }
  }
  for (const acao of ACOES.filter((a) => !a.rotas?.length)) {
    const antes = legado(perfil.chave)
      ? (acao.perfisPadrao || []).includes(perfil.chave)
      : PADRAO_PERFIS_RESTRITOS[perfil.chave].includes(acao.chave);
    const agora = temAcao(usuario, acao.chave);
    if (antes !== agora) avisar(`${perfil.chave} capacidade ${acao.chave}: antes ${antes}, agora ${agora}`);
  }
}
console.log(
  diferencas
    ? `❌ ${diferencas} diferença(s)`
    : `✅ ${perfis.length} perfis × ${rotas.length} rotas + capacidades: o acesso de cada perfil é o mesmo de antes`,
);
process.exit(diferencas ? 1 : 0);
