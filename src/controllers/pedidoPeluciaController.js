import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  EstoqueLoja,
  Insumo,
  InsumoConsumo,
  MovimentacaoEstoqueLoja,
  MovimentacaoEstoqueLojaProduto,
  PedidoPelucia,
  Produto,
  Usuario,
} from "../models/index.js";
import { obterOuCriarEstoqueCentral } from "./movimentacaoEstoqueLojaController.js";

const includePedido = [
  { model: Produto, as: "produto", attributes: ["id", "codigo", "nome", "categoria", "emoji", "subcategoria"] },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome", "email"] },
  { model: Usuario, as: "concluidoPor", attributes: ["id", "nome", "email"] },
  {
    model: InsumoConsumo,
    as: "insumosConsumidos",
    include: [{ model: Insumo, as: "insumo", attributes: ["id", "nome", "unidade"] }],
  },
];

export const listarPedidosPelucia = async (req, res) => {
  try {
    const {
      status,
      produtoId,
      dataInicio,
      dataFim,
      criadoPorId,
      concluidoPorId,
    } = req.query;
    const where = {};

    if (status && ["PENDENTE", "CONCLUIDO"].includes(status)) {
      where.status = status;
    }

    if (produtoId) {
      where.produtoId = produtoId;
    }

    if (criadoPorId) {
      where.criadoPorId = criadoPorId;
    }

    if (concluidoPorId) {
      where.concluidoPorId = concluidoPorId;
    }

    if (dataInicio || dataFim) {
      const campoData = status === "CONCLUIDO" ? "concluidoEm" : "createdAt";
      where[campoData] = {};
      if (dataInicio) {
        where[campoData][Op.gte] = new Date(`${dataInicio}T00:00:00.000-03:00`);
      }
      if (dataFim) {
        where[campoData][Op.lte] = new Date(`${dataFim}T23:59:59.999-03:00`);
      }
    }

    const pedidos = await PedidoPelucia.findAll({
      where,
      include: includePedido,
      order: [["createdAt", "DESC"]],
    });

    res.json(pedidos);
  } catch (error) {
    console.error("Erro ao listar pedidos de prêmios:", error);
    res.status(500).json({ error: "Erro ao listar pedidos de prêmios" });
  }
};

export const criarPedidoPelucia = async (req, res) => {
  try {
    const { produtoId, quantidade, observacao } = req.body;

    if (!produtoId) {
      return res.status(400).json({ error: "Produto é obrigatório" });
    }

    const quantidadeNumerica = Number(quantidade);
    if (!Number.isInteger(quantidadeNumerica) || quantidadeNumerica <= 0) {
      return res
        .status(400)
        .json({ error: "Informe uma quantidade válida (inteiro maior que zero)" });
    }

    const produto = await Produto.findByPk(produtoId);
    if (!produto) {
      return res.status(400).json({ error: "Produto informado não encontrado" });
    }

    const pedido = await PedidoPelucia.create({
      produtoId,
      quantidade: quantidadeNumerica,
      observacao: observacao || null,
      criadoPorId: req.usuario.id,
    });

    const pedidoCompleto = await PedidoPelucia.findByPk(pedido.id, {
      include: includePedido,
    });

    res.locals.entityId = pedido.id;
    res.status(201).json(pedidoCompleto);
  } catch (error) {
    console.error("Erro ao criar pedido de prêmio:", error);
    res.status(500).json({ error: "Erro ao criar pedido de prêmio" });
  }
};

export const darBaixaPedidoPelucia = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const pedido = await PedidoPelucia.findByPk(req.params.id, { transaction });

    if (!pedido) {
      await transaction.rollback();
      return res.status(404).json({ error: "Pedido não encontrado" });
    }

    if (pedido.status === "CONCLUIDO") {
      await transaction.rollback();
      return res.status(400).json({ error: "Este pedido já foi concluído" });
    }

    const insumosBody = Array.isArray(req.body?.insumos) ? req.body.insumos : [];

    for (const item of insumosBody) {
      const quantidadeNumerica = Number(
        String(item.quantidade).replace(",", "."),
      );

      if (!item.insumoId || !Number.isFinite(quantidadeNumerica) || quantidadeNumerica <= 0) {
        await transaction.rollback();
        return res
          .status(400)
          .json({ error: "Informe um insumo e uma quantidade válida (maior que zero)" });
      }

      const insumo = await Insumo.findByPk(item.insumoId, { transaction });
      if (!insumo) {
        await transaction.rollback();
        return res.status(400).json({ error: "Insumo informado não encontrado" });
      }

      const saldoRestante = Number(insumo.quantidadeEstoque) - quantidadeNumerica;
      if (saldoRestante < 0) {
        await transaction.rollback();
        return res.status(400).json({
          error: `Estoque insuficiente de "${insumo.nome}" (disponível: ${insumo.quantidadeEstoque} ${insumo.unidade || ""})`,
        });
      }

      await insumo.update({ quantidadeEstoque: saldoRestante }, { transaction });

      await InsumoConsumo.create(
        {
          insumoId: insumo.id,
          quantidade: quantidadeNumerica,
          pedidoPeluciaId: pedido.id,
          usuarioId: req.usuario.id,
          observacao: `Producao de premio - Pedido ${pedido.id}`,
        },
        { transaction },
      );
    }

    const estoqueCentral = await obterOuCriarEstoqueCentral(transaction);

    const [estoque] = await EstoqueLoja.findOrCreate({
      where: { lojaId: estoqueCentral.id, produtoId: pedido.produtoId },
      defaults: { quantidade: 0 },
      transaction,
    });

    await estoque.update(
      { quantidade: Number(estoque.quantidade || 0) + pedido.quantidade },
      { transaction },
    );

    const movimentacao = await MovimentacaoEstoqueLoja.create(
      {
        lojaId: estoqueCentral.id,
        usuarioId: req.usuario.id,
        observacao: `Produção de prêmio - Pedido ${pedido.id}${pedido.observacao ? ` | ${pedido.observacao}` : ""}`,
        dataMovimentacao: new Date(),
      },
      { transaction },
    );

    await MovimentacaoEstoqueLojaProduto.create(
      {
        movimentacaoEstoqueLojaId: movimentacao.id,
        produtoId: pedido.produtoId,
        quantidade: pedido.quantidade,
        tipoMovimentacao: "entrada",
      },
      { transaction },
    );

    await pedido.update(
      {
        status: "CONCLUIDO",
        concluidoPorId: req.usuario.id,
        concluidoEm: new Date(),
        movimentacaoEstoqueLojaId: movimentacao.id,
      },
      { transaction },
    );

    await transaction.commit();

    const pedidoCompleto = await PedidoPelucia.findByPk(pedido.id, {
      include: includePedido,
    });

    res.json(pedidoCompleto);
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao dar baixa no pedido de prêmio:", error);
    res.status(500).json({ error: "Erro ao dar baixa no pedido de prêmio" });
  }
};

// ---------------------------------------------------------------------------
// Editar / excluir pedido de prêmio (Admin/Dev ou quem ganhou a permissão)
// ---------------------------------------------------------------------------
const erroPedido = (status, mensagem) => Object.assign(new Error(mensagem), { status });

// PUT /pedidos-pelucia/:id — pendente: prêmio, quantidade e observação.
// Concluído: só a observação (a quantidade já entrou no estoque; para mudar,
// exclua o pedido, o que desfaz a baixa, e faça de novo).
export const editarPedidoPelucia = async (req, res) => {
  try {
    const pedido = await PedidoPelucia.findByPk(req.params.id);
    if (!pedido) throw erroPedido(404, "Pedido não encontrado");
    const b = req.body || {};
    const tem = (campo) => Object.prototype.hasOwnProperty.call(b, campo);
    const dados = {};
    if (tem("observacao")) dados.observacao = String(b.observacao || "").trim() || null;
    const mudaProduto = tem("produtoId") && b.produtoId !== pedido.produtoId;
    const mudaQuantidade = tem("quantidade") && Number(b.quantidade) !== Number(pedido.quantidade);
    if (mudaProduto || mudaQuantidade) {
      if (pedido.status === "CONCLUIDO") {
        throw erroPedido(
          400,
          "Pedido já concluído: o prêmio e a quantidade já entraram no estoque. Para mudar, exclua o pedido (a baixa é desfeita) e faça um novo.",
        );
      }
      if (mudaProduto) {
        const produto = await Produto.findByPk(b.produtoId);
        if (!produto) throw erroPedido(400, "Produto informado não encontrado");
        dados.produtoId = b.produtoId;
      }
      if (mudaQuantidade) {
        const q = Number(b.quantidade);
        if (!Number.isInteger(q) || q <= 0) throw erroPedido(400, "Informe uma quantidade válida (inteiro maior que zero)");
        dados.quantidade = q;
      }
    }
    await pedido.update(dados);
    const completo = await PedidoPelucia.findByPk(pedido.id, { include: includePedido });
    res.json(completo);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Erro ao editar pedido de prêmio:", error);
    res.status(500).json({ error: "Erro ao editar pedido de prêmio" });
  }
};

// DELETE /pedidos-pelucia/:id — pendente: só apaga. Concluído: desfaz a baixa
// numa transação: os prêmios saem do Depósito Principal, os insumos usados
// voltam para o estoque de insumos e a entrada de estoque some. Se o depósito
// já não tem os prêmios (foram enviados/usados), recusa e explica.
export const excluirPedidoPelucia = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const pedido = await PedidoPelucia.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!pedido) throw erroPedido(404, "Pedido não encontrado");
    const produto = await Produto.findByPk(pedido.produtoId, { attributes: ["id", "nome"], transaction });

    const resumo = { pedidoId: pedido.id, status: pedido.status, quantidade: pedido.quantidade, insumosDevolvidos: [] };

    if (pedido.status === "CONCLUIDO") {
      const deposito = await obterOuCriarEstoqueCentral(transaction);
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: deposito.id, produtoId: pedido.produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const temNoDeposito = Number(estoque?.quantidade || 0);
      if (temNoDeposito < pedido.quantidade) {
        throw erroPedido(
          400,
          `Não dá para excluir: este pedido colocou ${pedido.quantidade} de "${produto?.nome || "prêmio"}" no Depósito Principal, mas agora só há ${temNoDeposito} lá (o resto já foi enviado ou usado). Ajuste o estoque antes.`,
        );
      }
      await estoque.update({ quantidade: temNoDeposito - pedido.quantidade }, { transaction });

      const consumos = await InsumoConsumo.findAll({ where: { pedidoPeluciaId: pedido.id }, transaction });
      for (const consumo of consumos) {
        const insumo = await Insumo.findByPk(consumo.insumoId, { transaction, lock: transaction.LOCK.UPDATE });
        if (insumo) {
          await insumo.update(
            { quantidadeEstoque: Number(insumo.quantidadeEstoque || 0) + Number(consumo.quantidade || 0) },
            { transaction },
          );
          resumo.insumosDevolvidos.push({ insumo: insumo.nome, quantidade: Number(consumo.quantidade) });
        }
      }
      await InsumoConsumo.destroy({ where: { pedidoPeluciaId: pedido.id }, transaction });

      const movimentacaoId = pedido.movimentacaoEstoqueLojaId;
      await pedido.destroy({ transaction });
      if (movimentacaoId) {
        await MovimentacaoEstoqueLojaProduto.destroy({ where: { movimentacaoEstoqueLojaId: movimentacaoId }, transaction });
        await MovimentacaoEstoqueLoja.destroy({ where: { id: movimentacaoId }, transaction });
      }
    } else {
      await pedido.destroy({ transaction });
    }

    await transaction.commit();
    res.json({ ok: true, ...resumo });
  } catch (error) {
    await transaction.rollback();
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Erro ao excluir pedido de prêmio:", error);
    res.status(500).json({ error: "Erro ao excluir pedido de prêmio" });
  }
};
