// Máquinas que ficaram com o nome antigo de um produto renomeado (antes de
// 2026-12-09 o "Editar produto" não levava o nome novo para a máquina).
// Também acerta máquina que só difere na caixa (produtos passaram para
// MAIÚSCULO em 2026-11). Usa o log de atividades (EDITAR_PRODUTO / CRIAR_PRODUTO) para saber os nomes
// que cada produto já teve.
//
// Só mostra:   node --env-file=.env.teste scripts/corrigirNomeMaquinasProdutoRenomeado.js
// Corrige:     ... scripts/corrigirNomeMaquinasProdutoRenomeado.js --aplicar
import { Op } from "sequelize";
import { LogAtividade, Maquina, Produto } from "../src/models/index.js";
import { sequelize } from "../src/database/connection.js";

const aplicar = process.argv.includes("--aplicar");
const chave = (texto) => String(texto || "").trim().toLowerCase();

const produtos = await Produto.findAll({ attributes: ["id", "nome"] });
const porId = new Map(produtos.map((p) => [p.id, p]));
const nomesExatos = new Set(produtos.map((p) => String(p.nome || "").trim()));
// nome sem diferença de maiúsculo/minúsculo -> produtos com esse nome hoje
const porNomeAtual = new Map();
for (const p of produtos) {
  const k = chave(p.nome);
  if (!porNomeAtual.has(k)) porNomeAtual.set(k, new Set());
  porNomeAtual.get(k).add(p.id);
}

// nome antigo -> produtos que já tiveram esse nome
const nomeAntigo = new Map();
const logs = await LogAtividade.findAll({
  where: { acao: { [Op.in]: ["EDITAR_PRODUTO", "CRIAR_PRODUTO"] } },
  attributes: ["entidadeId", "detalhes"],
  order: [["createdAt", "ASC"]],
});
for (const log of logs) {
  const detalhes = typeof log.detalhes === "string" ? JSON.parse(log.detalhes) : log.detalhes;
  const nome = chave(detalhes?.body?.nome);
  const produto = porId.get(log.entidadeId || detalhes?.params?.id);
  if (!nome || !produto || nome === chave(produto.nome)) continue;
  if (!nomeAntigo.has(nome)) nomeAntigo.set(nome, new Set());
  nomeAntigo.get(nome).add(produto.id);
}

const maquinas = await Maquina.findAll({
  where: {
    nome: { [Op.ne]: null },
    [Op.or]: [{ categoriaGeradora: null }, { categoriaGeradora: { [Op.ne]: "TROCADORA" } }],
  },
  attributes: ["id", "codigo", "nome"],
  order: [["codigo", "ASC"]],
});

let corrigidas = 0;
for (const maquina of maquinas) {
  if (nomesExatos.has(String(maquina.nome).trim())) continue;
  const nome = chave(maquina.nome);
  // Mesmo nome com outra caixa (produtos foram para MAIÚSCULO) ou nome antigo do log
  const candidatos = [...(porNomeAtual.get(nome) || nomeAntigo.get(nome) || [])];
  if (candidatos.length !== 1) {
    console.log(`?  ${maquina.codigo}: "${maquina.nome}" sem produto ${candidatos.length ? "(mais de um candidato)" : "(nome antigo não achado no log)"}`);
    continue;
  }
  const novo = porId.get(candidatos[0]).nome;
  console.log(`${aplicar ? "OK" : "->"} ${maquina.codigo}: "${maquina.nome}" -> "${novo}"`);
  if (aplicar) await maquina.update({ nome: novo });
  corrigidas += 1;
}
console.log(`\n${corrigidas} máquina(s) ${aplicar ? "corrigida(s)" : "para corrigir (rode com --aplicar)"}`);
await sequelize.close();
