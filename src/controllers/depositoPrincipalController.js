import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  ComposicaoProduto,
  EstoqueLoja,
  Insumo,
  InsumoConsumo,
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
        attributes: ["id", "nome", "unidade", "quantidadeEstoque", "estoqueMinimo", "custoUnitarioUltimo", "subcategoria"],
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

// ---------------------------------------------------------------------------
// Produto montado: componentes podem ser PRODUTO (estoque de prêmios do
// Depósito Principal), INSUMO (Insumo.quantidadeEstoque) ou PECA
// (Peca.quantidadeEstoque, o saldo do depósito).
// ---------------------------------------------------------------------------
const TIPOS = ["PRODUTO", "INSUMO", "PECA"];
const NOME_TIPO = { PRODUTO: "produto", INSUMO: "insumo", PECA: "peça" };

// Dados de cada componente (nome, custo, unidade), buscados de uma vez
const carregarComponentes = async (linhas, transaction) => {
  const ids = (tipo) => [...new Set(linhas.filter((l) => (l.tipo || "PRODUTO") === tipo).map((l) => l.componenteId))];
  const [produtos, insumos, pecas] = await Promise.all([
    ids("PRODUTO").length ? Produto.findAll({ where: { id: ids("PRODUTO") }, attributes: ATRIBUTOS_PRODUTO, transaction }) : [],
    ids("INSUMO").length ? Insumo.findAll({ where: { id: ids("INSUMO") }, attributes: ["id", "nome", "unidade", "custoUnitarioUltimo", "quantidadeEstoque"], transaction }) : [],
    ids("PECA").length ? Peca.findAll({ where: { id: ids("PECA") }, attributes: ["id", "codigo", "nome", "unidade", "custoUnitario", "quantidadeEstoque"], transaction }) : [],
  ]);
  const mapa = new Map();
  for (const p of produtos) mapa.set(`PRODUTO:${p.id}`, { id: p.id, nome: p.nome, emoji: p.emoji, codigo: p.codigo, unidade: "un", custoUnitario: n(p.custoUnitario) });
  for (const i of insumos) mapa.set(`INSUMO:${i.id}`, { id: i.id, nome: i.nome, emoji: "🧵", unidade: i.unidade || "", custoUnitario: n(i.custoUnitarioUltimo), estoque: n(i.quantidadeEstoque) });
  for (const p of pecas) mapa.set(`PECA:${p.id}`, { id: p.id, nome: p.nome, emoji: "🔧", codigo: p.codigo, unidade: p.unidade || "un", custoUnitario: n(p.custoUnitario), estoque: n(p.quantidadeEstoque) });
  return mapa;
};

// Agrupa as linhas por produto montado, com o custo somado de 1 unidade
const agruparComposicoes = async (linhas) => {
  const componentes = await carregarComponentes(linhas);
  const mapa = new Map();
  for (const l of linhas) {
    const tipo = l.tipo || "PRODUTO";
    const componente = componentes.get(`${tipo}:${l.componenteId}`);
    if (!l.produto || !componente) continue;
    const grupo = mapa.get(l.produtoId) || { produto: l.produto, itens: [], custoUnitario: 0 };
    const quantidadePorUnidade = n(l.quantidadePorUnidade);
    grupo.itens.push({ tipo, componenteId: l.componenteId, componente, quantidadePorUnidade });
    grupo.custoUnitario = r2(grupo.custoUnitario + componente.custoUnitario * quantidadePorUnidade);
    mapa.set(l.produtoId, grupo);
  }
  return [...mapa.values()].sort((a, b) => String(a.produto.nome).localeCompare(String(b.produto.nome)));
};

const buscarComposicoes = (where = {}) =>
  ComposicaoProduto.findAll({
    where,
    include: [{ model: Produto, as: "produto", attributes: ATRIBUTOS_PRODUTO }],
    order: [["created_at", "ASC"]],
  });

// GET /deposito-principal/composicoes
export const listarComposicoes = async (req, res) => {
  try {
    const grupos = await agruparComposicoes(await buscarComposicoes());
    // Sem permissão de ver valores: tira os R$
    if (!temAcao(req.usuario, "compras.verValores")) {
      for (const g of grupos) {
        g.custoUnitario = null;
        g.produto.setDataValue?.("custoUnitario", null);
        for (const i of g.itens) i.componente.custoUnitario = null;
      }
    }
    res.json(grupos);
  } catch (e) {
    responder(res, e, "Erro ao listar produtos montados");
  }
};

// PUT /deposito-principal/composicoes/:produtoId
//   { itens: [{ tipo: PRODUTO|INSUMO|PECA, componenteId, quantidadePorUnidade }] }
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
      const tipo = TIPOS.includes(item?.tipo) ? item.tipo : "PRODUTO";
      const componenteId = String(item?.componenteId || "").trim();
      const quantidade = Number(String(item?.quantidadePorUnidade ?? "").replace(",", "."));
      if (!componenteId) continue;
      if (!Number.isFinite(quantidade) || quantidade <= 0) throw erro(400, "A quantidade de cada item tem que ser maior que zero.");
      // Produto e peça contam por unidade; insumo aceita fração (ex.: 0,5 m)
      if (tipo !== "INSUMO" && !Number.isInteger(quantidade)) {
        throw erro(400, `Quantidade de ${NOME_TIPO[tipo]} tem que ser número inteiro.`);
      }
      if (tipo === "PRODUTO" && componenteId === produtoId) throw erro(400, "O produto não pode ser componente dele mesmo.");
      const chave = `${tipo}:${componenteId}`;
      if (vistos.has(chave)) throw erro(400, "Tem item repetido: junte numa linha só.");
      const modelo = { PRODUTO: Produto, INSUMO: Insumo, PECA: Peca }[tipo];
      const componente = await modelo.findByPk(componenteId, { attributes: ["id", "nome"], transaction });
      if (!componente) throw erro(400, `${NOME_TIPO[tipo][0].toUpperCase()}${NOME_TIPO[tipo].slice(1)} não encontrado(a)`);
      if (tipo === "PRODUTO") {
        // Sem voltas: o componente não pode ser montado usando este produto
        const volta = await ComposicaoProduto.count({ where: { produtoId: componenteId, componenteId: produtoId, tipo: "PRODUTO" }, transaction });
        if (volta) throw erro(400, `"${componente.nome}" já é montado com "${produto.nome}". Um não pode ir dentro do outro.`);
      }
      vistos.add(chave);
      itens.push({ produtoId, tipo, componenteId, quantidadePorUnidade: quantidade });
    }
    if (itens.length === 1 && itens[0].quantidadePorUnidade <= 1) {
      throw erro(400, "Produto montado precisa de pelo menos 2 itens (ou mais de 1 unidade do mesmo).");
    }

    await ComposicaoProduto.destroy({ where: { produtoId }, transaction });
    if (itens.length) await ComposicaoProduto.bulkCreate(itens, { transaction });
    await transaction.commit();

    res.locals.entityId = produtoId;
    const grupos = await agruparComposicoes(await buscarComposicoes({ produtoId }));
    res.json(grupos[0] || { produto, itens: [], custoUnitario: 0 });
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
        { model: Produto, as: "produto", attributes: ["id", "codigo", "nome", "emoji", "subcategoria"] },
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

const mudarEstoqueProduto = async ({ depositoId, produtoId, delta, transaction }) => {
  const [estoque] = await EstoqueLoja.findOrCreate({
    where: { lojaId: depositoId, produtoId },
    defaults: { quantidade: 0 },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  await estoque.update({ quantidade: n(estoque.quantidade) + delta }, { transaction });
};

const mudarSaldo = async (modelo, id, delta, transaction) => {
  const item = await modelo.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!item) return;
  await item.update({ quantidadeEstoque: Math.round((n(item.quantidadeEstoque) + delta) * 100) / 100 }, { transaction });
};

// Quanto tem agora de cada componente (produto: no Depósito Principal)
const saldoAtual = async ({ tipo, componenteId, depositoId, transaction }) => {
  if (tipo === "INSUMO") return n((await Insumo.findByPk(componenteId, { attributes: ["quantidadeEstoque"], transaction }))?.quantidadeEstoque);
  if (tipo === "PECA") return n((await Peca.findByPk(componenteId, { attributes: ["quantidadeEstoque"], transaction }))?.quantidadeEstoque);
  return n((await EstoqueLoja.findOne({ where: { lojaId: depositoId, produtoId: componenteId }, transaction }))?.quantidade);
};

// POST /deposito-principal/montagens  { produtoId, quantidade, observacao }
// Tira os componentes do estoque (prêmios do Depósito Principal, insumos e
// peças), põe o produto montado e grava o custo dele como a soma dos custos.
export const montarProduto = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { produtoId, observacao } = req.body || {};
    const quantidade = parseInt(req.body?.quantidade, 10);
    if (!Number.isInteger(quantidade) || quantidade < 1) throw erro(400, "Informe quantas unidades vai montar (1 ou mais).");
    const produto = await Produto.findByPk(produtoId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!produto) throw erro(400, "Produto não encontrado");
    const composicao = await ComposicaoProduto.findAll({ where: { produtoId }, transaction });
    if (!composicao.length) throw erro(400, `"${produto.nome}" não tem composição. Diga antes do que ele é feito.`);
    const componentes = await carregarComponentes(composicao, transaction);

    const deposito = await obterOuCriarEstoqueCentral(transaction);
    const faltando = [];
    const itens = [];
    for (const linha of composicao) {
      const tipo = linha.tipo || "PRODUTO";
      const componente = componentes.get(`${tipo}:${linha.componenteId}`);
      if (!componente) throw erro(400, `Um item da composição de "${produto.nome}" não existe mais. Edite o produto montado.`);
      const quantidadePorUnidade = n(linha.quantidadePorUnidade);
      const precisa = Math.round(quantidadePorUnidade * quantidade * 100) / 100;
      const tem = await saldoAtual({ tipo, componenteId: linha.componenteId, depositoId: deposito.id, transaction });
      if (tem < precisa) faltando.push(`${componente.nome}: precisa ${precisa}, tem ${tem}`);
      itens.push({
        tipo,
        produtoId: linha.componenteId, // id do componente (nome antigo do campo)
        nome: componente.nome,
        unidade: componente.unidade,
        quantidade: precisa,
        quantidadePorUnidade,
        custoUnitario: r2(componente.custoUnitario),
      });
    }
    if (faltando.length) throw erro(400, `Falta no estoque: ${faltando.join("; ")}.`);

    const custoUnitario = r2(itens.reduce((s, i) => s + i.custoUnitario * i.quantidadePorUnidade, 0));
    const textoObs = `Montagem de ${quantidade}x ${produto.nome}${observacao ? ` | ${String(observacao).trim()}` : ""}`;
    const movimentacao = await MovimentacaoEstoqueLoja.create(
      { lojaId: deposito.id, usuarioId: req.usuario.id, observacao: textoObs, dataMovimentacao: new Date() },
      { transaction },
    );
    for (const item of itens) {
      if (item.tipo === "PRODUTO") {
        await mudarEstoqueProduto({ depositoId: deposito.id, produtoId: item.produtoId, delta: -item.quantidade, transaction });
        await MovimentacaoEstoqueLojaProduto.create(
          { movimentacaoEstoqueLojaId: movimentacao.id, produtoId: item.produtoId, quantidade: item.quantidade, tipoMovimentacao: "saida" },
          { transaction },
        );
      } else if (item.tipo === "INSUMO") {
        await mudarSaldo(Insumo, item.produtoId, -item.quantidade, transaction);
        const consumo = await InsumoConsumo.create(
          { insumoId: item.produtoId, quantidade: item.quantidade, usuarioId: req.usuario.id, observacao: textoObs },
          { transaction },
        );
        item.consumoId = consumo.id;
      } else {
        await mudarSaldo(Peca, item.produtoId, -item.quantidade, transaction);
      }
    }
    await mudarEstoqueProduto({ depositoId: deposito.id, produtoId, delta: quantidade, transaction });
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
// depósito e os componentes (prêmios, insumos e peças) voltam. Recusa se o
// montado já saiu do depósito.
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
    await mudarEstoqueProduto({ depositoId: deposito.id, produtoId: montagem.produtoId, delta: -montagem.quantidade, transaction });
    for (const item of montagem.itens || []) {
      const tipo = item.tipo || "PRODUTO";
      if (tipo === "PRODUTO") {
        await mudarEstoqueProduto({ depositoId: deposito.id, produtoId: item.produtoId, delta: n(item.quantidade), transaction });
      } else if (tipo === "INSUMO") {
        await mudarSaldo(Insumo, item.produtoId, n(item.quantidade), transaction);
        if (item.consumoId) await InsumoConsumo.destroy({ where: { id: item.consumoId }, transaction });
      } else {
        await mudarSaldo(Peca, item.produtoId, n(item.quantidade), transaction);
      }
    }
    if (montagem.movimentacaoEstoqueLojaId) {
      await MovimentacaoEstoqueLojaProduto.destroy({ where: { movimentacaoEstoqueLojaId: montagem.movimentacaoEstoqueLojaId }, transaction });
      await MovimentacaoEstoqueLoja.destroy({ where: { id: montagem.movimentacaoEstoqueLojaId }, transaction });
    }
    // Se foi a última montagem e ninguém mexeu no custo depois, volta o custo de antes
    const maisNova = await MontagemProduto.count({
      where: { produtoId: montagem.produtoId, created_at: { [Op.gt]: montagem.get("created_at") } },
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
