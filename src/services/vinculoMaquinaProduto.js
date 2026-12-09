import { Op } from "sequelize";
import { LogAtividade, Maquina, Produto } from "../models/index.js";

// Máquina ligada ao produto pelo cadastro (maquinas.produto_id). O campo
// maquinas.nome continua com o nome do produto, só para exibir, e é mantido
// igual ao do cadastro.

const chave = (texto) => String(texto || "").trim().toLowerCase();

// Máquinas que entregam prêmio (trocadora fica "Ficha", sem produto)
const whereComPremio = {
  entregaPremio: true,
  [Op.or]: [{ categoriaGeradora: null }, { categoriaGeradora: { [Op.ne]: "TROCADORA" } }],
};

// Nome novo do produto vai para as máquinas ligadas a ele
export const sincronizarNomeNasMaquinas = async (produto, transaction) => {
  const [quantas] = await Maquina.update(
    { nome: produto.nome },
    { where: { produtoId: produto.id, nome: { [Op.ne]: produto.nome } }, transaction },
  );
  return quantas;
};

// Liga as máquinas ainda sem produto_id e acerta o nome das ligadas.
// 1º) máquina com vários produtos: o primeiro da lista;
// 2º) nome igual ao de um produto (sem olhar maiúsculo/minúsculo);
// 3º) nome antigo de um produto renomeado (log de atividades).
// Só liga quando há um candidato só. aplicar=false só devolve o que faria.
export const vincularMaquinasAosProdutos = async ({ aplicar = true } = {}) => {
  const produtos = await Produto.findAll({ attributes: ["id", "nome"] });
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const porNome = new Map();
  for (const p of produtos) {
    const k = chave(p.nome);
    if (!porNome.has(k)) porNome.set(k, new Set());
    porNome.get(k).add(p.id);
  }

  const nomeAntigo = new Map();
  const logs = await LogAtividade.findAll({
    where: { acao: { [Op.in]: ["EDITAR_PRODUTO", "CRIAR_PRODUTO"] } },
    attributes: ["entidadeId", "detalhes"],
  });
  for (const log of logs) {
    let detalhes = log.detalhes;
    if (typeof detalhes === "string") {
      try {
        detalhes = JSON.parse(detalhes);
      } catch {
        continue;
      }
    }
    const nome = chave(detalhes?.body?.nome);
    const produto = porId.get(log.entidadeId || detalhes?.params?.id);
    if (!nome || !produto || nome === chave(produto.nome)) continue;
    if (!nomeAntigo.has(nome)) nomeAntigo.set(nome, new Set());
    nomeAntigo.get(nome).add(produto.id);
  }

  const maquinas = await Maquina.findAll({
    where: whereComPremio,
    attributes: ["id", "codigo", "nome", "produtoId", "produtosDaMaquina"],
  });

  const resultado = { ligadas: [], nomeAcertado: [], semProduto: [] };
  for (const maquina of maquinas) {
    let produtoId = maquina.produtoId && porId.has(maquina.produtoId) ? maquina.produtoId : null;
    let como = null;

    if (!produtoId) {
      const primeiro = (maquina.produtosDaMaquina || [])[0]?.produtoId;
      const candidatos = primeiro && porId.has(primeiro)
        ? [primeiro]
        : [...(porNome.get(chave(maquina.nome)) || nomeAntigo.get(chave(maquina.nome)) || [])];
      if (candidatos.length === 1) {
        produtoId = candidatos[0];
        como = "ligada";
      } else if (maquina.nome) {
        resultado.semProduto.push({
          codigo: maquina.codigo,
          nome: maquina.nome,
          motivo: candidatos.length ? "mais de um produto com esse nome" : "nenhum produto com esse nome",
        });
      }
    }
    if (!produtoId) continue;

    const produto = porId.get(produtoId);
    const mudancas = {};
    if (maquina.produtoId !== produtoId) mudancas.produtoId = produtoId;
    if (maquina.nome !== produto.nome) mudancas.nome = produto.nome;
    if (!Object.keys(mudancas).length) continue;

    const linha = { codigo: maquina.codigo, de: maquina.nome, para: produto.nome };
    if (como === "ligada") resultado.ligadas.push(linha);
    else resultado.nomeAcertado.push(linha);
    if (aplicar) await maquina.update(mudancas);
  }
  return resultado;
};
