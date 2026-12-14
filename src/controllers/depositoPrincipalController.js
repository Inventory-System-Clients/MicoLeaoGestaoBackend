import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  ComposicaoProduto,
  EstoqueLoja,
  Insumo,
  Maquina,
  MontagemProduto,
  MovimentacaoEstoqueLoja,
  MovimentacaoEstoqueLojaProduto,
  Peca,
  Produto,
  Usuario,
} from "../models/index.js";
import { obterOuCriarEstoqueCentral } from "./movimentacaoEstoqueLojaController.js";
import { registrarTrocaCustoProduto } from "../services/custoProdutoService.js";
import { temAcao } from "../permissoes/acessos.js";

// Depósito Principal: tudo o que está guardado nele numa tela só (máquinas
// sem loja, prêmios, insumos e peças) e a montagem de um produto a partir de
// outros (ex.: boneco + cápsula = 1 prêmio, custo = soma dos dois).

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responder = (res, e, padrao) => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error(padrao, e);
  return res.status(500).json({ error: padrao });
};
const n = (v) => Number(v || 0);
const r2 = (v) => Math.round(n(v) * 100) / 100;
const ATRIBUTOS_PRODUTO = ["id", "codigo", "nome", "emoji", "categoria", "custoUnitario", "ativo"];

// GET /deposito-principal/resumo
export const resumoDeposito = async (req, res) => {
  try {
    const deposito = await obterOuCriarEstoqueCentral();
    const verCusto = temAcao(req.usuario, "compras.verValores");
    const [maquinas, estoques, insumos, pecas] = await Promise.all([
      Maquina.findAll({
        where: { lojaId: null, ativo: true },
        attributes: ["id", "codigo", "nome", "tipo", "statusOperacao", "motivoParada", "categoriaGeradora", "custoAquisicao"],
        order: [["codigo", "ASC"]],
      }),
      EstoqueLoja.findAll({
        where: { lojaId: deposito.id },
        include: [{ model: Produto, as: "produto", attributes: ATRIBUTOS_PRODUTO }],
      }),
      Insumo.findAll({
        where: { ativo: true },
        attributes: ["id", "nome", "unidade", "quantidadeEstoque", "estoqueMinimo", "custoUnitarioUltimo"],
        order: [["nome", "ASC"]],
      }),
      Peca.findAll({
        where: { ativo: true },
        attributes: ["id", "codigo", "nome", "unidade", "quantidadeEstoque", "estoqueMinimo", "quantidadeQuebrada", "custoUnitario"],
        order: [["nome", "ASC"]],
      }),
    ]);

    const produtos = estoques
      .filter((e) => e.produto)
      .map((e) => ({
        produtoId: e.produtoId,
        codigo: e.produto.codigo,
        nome: e.produto.nome,
        emoji: e.produto.emoji,
        categoria: e.produto.categoria,
        quantidade: n(e.quantidade),
        estoqueMinimo: n(e.estoqueMinimo),
        custoUnitario: verCusto ? n(e.produto.custoUnitario) : null,
      }))
      .sort((a, b) => b.quantidade - a.quantidade || String(a.nome).localeCompare(String(b.nome)));

    const valor = (lista, qtd, custo) => (verCusto ? r2(lista.reduce((s, x) => s + n(x[qtd]) * n(x[custo]), 0)) : null);
    res.json({
      deposito: { id: deposito.id, nome: deposito.nome },
      verCusto,
      maquinas,
      produtos,
      insumos,
      pecas,
      totais: {
        maquinas: maquinas.length,
        produtos: produtos.reduce((s, p) => s + p.quantidade, 0),
        valorProdutos: valor(produtos, "quantidade", "custoUnitario"),
        insumos: insumos.length,
        valorInsumos: valor(insumos, "quantidadeEstoque", "custoUnitarioUltimo"),
        pecas: pecas.reduce((s, p) => s + n(p.quantidadeEstoque), 0),
        valorPecas: valor(pecas, "quantidadeEstoque", "custoUnitario"),
      },
    });
  } catch (e) {
    responder(res, e, "Erro ao carregar o Depósito Principal");
  }
};

const includeComposicao = [
  { model: Produto, as: "produto", attributes: ATRIBUTOS_PRODUTO },
  { model: Produto, as: "componente", attributes: ATRIBUTOS_PRODUTO },
];

// Agrupa as linhas por produto montado, com o custo somado de 1 unidade
const agruparComposicoes = (linhas) => {
  const mapa = new Map();
  for (const l of linhas) {
    if (!l.produto || !l.componente) continue;
    const grupo = mapa.get(l.produtoId) || { produto: l.produto, itens: [], custoUnitario: 0 };
    grupo.itens.push({ componenteId: l.componenteId, componente: l.componente, quantidadePorUnidade: l.quantidadePorUnidade });
    grupo.custoUnitario = r2(grupo.custoUnitario + n(l.componente.custoUnitario) * l.quantidadePorUnidade);
    mapa.set(l.produtoId, grupo);
  }
  return [...mapa.values()].sort((a, b) => String(a.produto.nome).localeCompare(String(b.produto.nome)));
};

// GET /deposito-principal/composicoes
export const listarComposicoes = async (req, res) => {
  try {
    const linhas = await ComposicaoProduto.findAll({ include: includeComposicao, order: [["created_at", "ASC"]] });
    res.json(agruparComposicoes(linhas));
  } catch (e) {
    responder(res, e, "Erro ao listar produtos montados");
  }
};

// PUT /deposito-principal/composicoes/:produtoId  { itens: [{ componenteId, quantidadePorUnidade }] }
// Lista vazia = deixa de ser produto montado (exclui a composição).
export const salvarComposicao = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { produtoId } = req.params;
    const produto = await Produto.findByPk(produtoId, { attributes: ["id", "nome"], transaction });
    if (!produto) throw erro(400, "Produto não encontrado");

    const vistos = new Set();
    const itens = [];
    for (const item of Array.isArray(req.body?.itens) ? req.body.itens : []) {
      const componenteId = String(item?.componenteId || "").trim();
      const quantidade = parseInt(item?.quantidadePorUnidade, 10);
      if (!componenteId) continue;
      if (!Number.isInteger(quantidade) || quantidade < 1) throw erro(400, "A quantidade de cada item tem que ser 1 ou mais.");
      if (componenteId === produtoId) throw erro(400, "O produto não pode ser componente dele mesmo.");
      if (vistos.has(componenteId)) throw erro(400, "Tem item repetido: junte numa linha só.");
      const componente = await Produto.findByPk(componenteId, { attributes: ["id", "nome"], transaction });
      if (!componente) throw erro(400, "Componente não encontrado");
      // Sem voltas: o componente não pode ser montado usando este produto
      const volta = await ComposicaoProduto.count({ where: { produtoId: componenteId, componenteId: produtoId }, transaction });
      if (volta) throw erro(400, `"${componente.nome}" já é montado com "${produto.nome}". Um não pode ir dentro do outro.`);
      vistos.add(componenteId);
      itens.push({ produtoId, componenteId, quantidadePorUnidade: quantidade });
    }
    if (itens.length === 1 && itens[0].quantidadePorUnidade === 1) {
      throw erro(400, "Produto montado precisa de pelo menos 2 itens (ou 2 unidades do mesmo).");
    }

    await ComposicaoProduto.destroy({ where: { produtoId }, transaction });
    if (itens.length) await ComposicaoProduto.bulkCreate(itens, { transaction });
    await transaction.commit();

    res.locals.entityId = produtoId;
    const linhas = await ComposicaoProduto.findAll({ where: { produtoId }, include: includeComposicao, order: [["created_at", "ASC"]] });
    res.json(agruparComposicoes(linhas)[0] || { produto, itens: [], custoUnitario: 0 });
  } catch (e) {
    await transaction.rollback();
    responder(res, e, "Erro ao salvar produto montado");
  }
};

// GET /deposito-principal/montagens
export const listarMontagens = async (req, res) => {
  try {
    const montagens = await MontagemProduto.findAll({
      include: [
        { model: Produto, as: "produto", attributes: ["id", "codigo", "nome", "emoji"] },
        { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
      ],
      order: [["created_at", "DESC"]],
      limit: 200,
    });
    res.json(montagens);
  } catch (e) {
    responder(res, e, "Erro ao listar montagens");
  }
};

const mudarEstoque = async ({ depositoId, produtoId, delta, transaction }) => {
  const [estoque] = await EstoqueLoja.findOrCreate({
    where: { lojaId: depositoId, produtoId },
    defaults: { quantidade: 0 },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const novo = n(estoque.quantidade) + delta;
  await estoque.update({ quantidade: novo }, { transaction });
  return novo;
};

// POST /deposito-principal/montagens  { produtoId, quantidade, observacao }
// Tira os componentes do Depósito Principal, põe o produto montado e grava o
// custo dele como a soma dos custos dos componentes.
export const montarProduto = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { produtoId, observacao } = req.body || {};
    const quantidade = parseInt(req.body?.quantidade, 10);
    if (!Number.isInteger(quantidade) || quantidade < 1) throw erro(400, "Informe quantas unidades vai montar (1 ou mais).");
    const produto = await Produto.findByPk(produtoId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!produto) throw erro(400, "Produto não encontrado");
    const composicao = await ComposicaoProduto.findAll({
      where: { produtoId },
      include: [{ model: Produto, as: "componente", attributes: ["id", "nome", "custoUnitario"] }],
      transaction,
    });
    if (!composicao.length) throw erro(400, `"${produto.nome}" não tem composição. Diga antes quais produtos vão nele.`);

    const deposito = await obterOuCriarEstoqueCentral(transaction);
    const faltando = [];
    const itens = [];
    for (const linha of composicao) {
      const precisa = linha.quantidadePorUnidade * quantidade;
      const estoque = await EstoqueLoja.findOne({ where: { lojaId: deposito.id, produtoId: linha.componenteId }, transaction });
      const tem = n(estoque?.quantidade);
      if (tem < precisa) faltando.push(`${linha.componente?.nome || "item"}: precisa ${precisa}, tem ${tem}`);
      itens.push({
        produtoId: linha.componenteId,
        nome: linha.componente?.nome || "",
        quantidade: precisa,
        quantidadePorUnidade: linha.quantidadePorUnidade,
        custoUnitario: r2(linha.componente?.custoUnitario),
      });
    }
    if (faltando.length) throw erro(400, `Falta no Depósito Principal: ${faltando.join("; ")}.`);

    const custoUnitario = r2(itens.reduce((s, i) => s + i.custoUnitario * i.quantidadePorUnidade, 0));
    const movimentacao = await MovimentacaoEstoqueLoja.create(
      {
        lojaId: deposito.id,
        usuarioId: req.usuario.id,
        observacao: `Montagem de ${quantidade}x ${produto.nome}${observacao ? ` | ${String(observacao).trim()}` : ""}`,
        dataMovimentacao: new Date(),
      },
      { transaction },
    );
    for (const item of itens) {
      await mudarEstoque({ depositoId: deposito.id, produtoId: item.produtoId, delta: -item.quantidade, transaction });
      await MovimentacaoEstoqueLojaProduto.create(
        { movimentacaoEstoqueLojaId: movimentacao.id, produtoId: item.produtoId, quantidade: item.quantidade, tipoMovimentacao: "saida" },
        { transaction },
      );
    }
    await mudarEstoque({ depositoId: deposito.id, produtoId, delta: quantidade, transaction });
    await MovimentacaoEstoqueLojaProduto.create(
      { movimentacaoEstoqueLojaId: movimentacao.id, produtoId, quantidade, tipoMovimentacao: "entrada" },
      { transaction },
    );

    const custoAnterior = produto.custoUnitario;
    await registrarTrocaCustoProduto({ produtoId, custoAnterior, custoNovo: custoUnitario, usuarioId: req.usuario.id, transaction });
    await produto.update({ custoUnitario }, { transaction });

    const montagem = await MontagemProduto.create(
      {
        produtoId,
        quantidade,
        custoUnitario,
        custoAnterior,
        itens,
        observacao: String(observacao || "").trim() || null,
        usuarioId: req.usuario.id,
        movimentacaoEstoqueLojaId: movimentacao.id,
      },
      { transaction },
    );
    await transaction.commit();
    res.locals.entityId = montagem.id;
    res.status(201).json(montagem);
  } catch (e) {
    await transaction.rollback();
    responder(res, e, "Erro ao montar produto");
  }
};

// DELETE /deposito-principal/montagens/:id — desfaz: o montado sai do
// depósito e os componentes voltam. Recusa se o montado já foi enviado.
export const excluirMontagem = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const montagem = await MontagemProduto.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!montagem) throw erro(404, "Montagem não encontrada");
    const produto = await Produto.findByPk(montagem.produtoId, { transaction });
    const deposito = await obterOuCriarEstoqueCentral(transaction);
    const estoque = await EstoqueLoja.findOne({ where: { lojaId: deposito.id, produtoId: montagem.produtoId }, transaction });
    if (n(estoque?.quantidade) < montagem.quantidade) {
      throw erro(
        400,
        `Não dá para desfazer: a montagem pôs ${montagem.quantidade} de "${produto?.nome || "produto"}" no Depósito Principal, mas agora só há ${n(estoque?.quantidade)} lá (o resto já saiu). Ajuste o estoque antes.`,
      );
    }
    await mudarEstoque({ depositoId: deposito.id, produtoId: montagem.produtoId, delta: -montagem.quantidade, transaction });
    for (const item of montagem.itens || []) {
      await mudarEstoque({ depositoId: deposito.id, produtoId: item.produtoId, delta: n(item.quantidade), transaction });
    }
    if (montagem.movimentacaoEstoqueLojaId) {
      await MovimentacaoEstoqueLojaProduto.destroy({ where: { movimentacaoEstoqueLojaId: montagem.movimentacaoEstoqueLojaId }, transaction });
      await MovimentacaoEstoqueLoja.destroy({ where: { id: montagem.movimentacaoEstoqueLojaId }, transaction });
    }
    // Se foi a última montagem e ninguém mexeu no custo depois, volta o custo de antes
    const maisNova = await MontagemProduto.count({
      where: { produtoId: montagem.produtoId, created_at: { [Op.gt]: montagem.get("createdAt") || montagem.get("created_at") } },
      transaction,
    });
    if (produto && !maisNova && montagem.custoAnterior !== null && r2(produto.custoUnitario) === r2(montagem.custoUnitario)) {
      await registrarTrocaCustoProduto({
        produtoId: produto.id,
        custoAnterior: produto.custoUnitario,
        custoNovo: montagem.custoAnterior,
        usuarioId: req.usuario.id,
        transaction,
      });
      await produto.update({ custoUnitario: montagem.custoAnterior }, { transaction });
    }
    await montagem.destroy({ transaction });
    await transaction.commit();
    res.json({ ok: true });
  } catch (e) {
    await transaction.rollback();
    responder(res, e, "Erro ao desfazer montagem");
  }
};
