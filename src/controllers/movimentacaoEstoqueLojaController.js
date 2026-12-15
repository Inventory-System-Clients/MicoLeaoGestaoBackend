import { Op } from "sequelize";
import { lojaDoEstoque } from "../utils/estoqueCompartilhado.js";
import MovimentacaoEstoqueLoja from "../models/MovimentacaoEstoqueLoja.js";
import MovimentacaoEstoqueLojaProduto from "../models/MovimentacaoEstoqueLojaProduto.js";
import { EstoqueLoja, Loja, Usuario, Produto } from "../models/index.js";
import { sequelize } from "../database/connection.js";

const NOMES_ESTOQUE_CENTRAL = ["Depósito Principal", "Deposito Principal"];

export const obterOuCriarEstoqueCentral = async (transaction) => {
  let estoqueCentral = null;

  for (const nome of NOMES_ESTOQUE_CENTRAL) {
    estoqueCentral = await Loja.findOne({ where: { nome }, transaction });
    if (estoqueCentral) break;
  }

  if (!estoqueCentral) {
    estoqueCentral = await Loja.create(
      {
        nome: "Depósito Principal",
        endereco: "Depósito Principal",
        responsavel: "Estoque",
        ativo: true,
      },
      { transaction },
    );
  }

  if (!estoqueCentral.ativo) {
    await estoqueCentral.update({ ativo: true }, { transaction });
  }

  return estoqueCentral;
};

// Listar movimentações de estoque de loja
export const listarMovimentacoesEstoqueLoja = async (req, res) => {
  try {
    const { lojaId, dataInicio, dataFim, usuarioId, limite = 200 } = req.query;

    const where = {};
    if (lojaId) where.lojaId = lojaId;
    if (usuarioId) where.usuarioId = usuarioId;

    if (dataInicio || dataFim) {
      where.dataMovimentacao = {};
      if (dataInicio) {
        where.dataMovimentacao[Op.gte] = new Date(`${dataInicio}T00:00:00.000-03:00`);
      }
      if (dataFim) {
        where.dataMovimentacao[Op.lte] = new Date(`${dataFim}T23:59:59.999-03:00`);
      }
    }

    const movimentacoes = await MovimentacaoEstoqueLoja.findAll({
      where,
      order: [["dataMovimentacao", "DESC"]],
      limit: Math.min(parseInt(limite, 10) || 200, 1000),
      include: [
        { model: Loja, as: "loja", attributes: ["id", "nome"] },
        { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
        {
          model: MovimentacaoEstoqueLojaProduto,
          as: "produtosEnviados",
          include: [
            { model: Produto, as: "produto", attributes: ["id", "nome", "subcategoria"] },
          ],
        },
      ],
    });
    res.json(movimentacoes);
  } catch (error) {
    res.status(500).json({ error: "Erro ao listar movimentações" });
  }
};

// Criar nova movimentação
export const criarMovimentacaoEstoqueLoja = async (req, res) => {
  try {
    const { lojaId, produtos, observacao, dataMovimentacao } = req.body;
    // usuarioId será preenchido automaticamente pelo middleware de autenticação
    const usuarioId = req.usuario?.id;

    console.log("[DEBUG] Payload recebido:", req.body);

    // 1. Validação
    if (!lojaId || !Array.isArray(produtos) || produtos.length === 0) {
      console.error("[ERRO] Loja ou produtos ausentes", { lojaId, produtos });
      return res
        .status(400)
        .json({ error: "Loja e Produtos são obrigatórios." });
    }

    // 2. Criar a Movimentação (Header)
    const movimentacao = await MovimentacaoEstoqueLoja.create({
      lojaId,
      usuarioId,
      observacao,
      dataMovimentacao: dataMovimentacao || new Date(),
    });

    console.log("[DEBUG] Movimentacao criada ID:", movimentacao.id);

    // 3. Salvar produtos enviados (Itens) e atualizar estoque
    const { EstoqueLoja } = await import("../models/index.js");
    for (const [idx, item] of produtos.entries()) {
      try {
        await MovimentacaoEstoqueLojaProduto.create({
          movimentacaoEstoqueLojaId: movimentacao.id,
          produtoId: item.produtoId,
          quantidade: Number(item.quantidade),
          tipoMovimentacao: item.tipoMovimentacao || "saida",
        });

        // Atualizar estoque da loja
        const estoque = await EstoqueLoja.findOne({
          where: { lojaId, produtoId: item.produtoId },
        });
        let novaQuantidade = 0;
        if (estoque) {
          console.log(
            `[ESTOQUE] Antes: lojaId=${lojaId}, produtoId=${item.produtoId}, quantidadeAtual=${estoque.quantidade}`
          );
          if ((item.tipoMovimentacao || "saida") === "entrada") {
            novaQuantidade = estoque.quantidade + Number(item.quantidade);
          } else {
            novaQuantidade = estoque.quantidade - Number(item.quantidade);
            if (novaQuantidade < 0) novaQuantidade = 0;
          }
          await estoque.update({ quantidade: novaQuantidade });
          console.log(
            `[ESTOQUE] Depois: lojaId=${lojaId}, produtoId=${item.produtoId}, novaQuantidade=${novaQuantidade}`
          );
        } else {
          // Se não existe, cria novo registro de estoque
          novaQuantidade =
            (item.tipoMovimentacao || "saida") === "entrada"
              ? Number(item.quantidade)
              : 0;
          await EstoqueLoja.create({
            lojaId,
            produtoId: item.produtoId,
            quantidade: novaQuantidade,
          });
          console.log(
            `[ESTOQUE] Criado novo estoque: lojaId=${lojaId}, produtoId=${item.produtoId}, quantidade=${novaQuantidade}`
          );
        }
      } catch (err) {
        console.error(`[ERRO] Falha ao criar produto idx ${idx}:`, item, err);
      }
    }

    // 4. Retornar movimentação completa com os produtos inclusos
    const movimentacaoCompleta = await MovimentacaoEstoqueLoja.findByPk(
      movimentacao.id,
      {
        include: [
          { model: Loja, as: "loja", attributes: ["id", "nome"] },
          { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
          {
            model: MovimentacaoEstoqueLojaProduto,
            as: "produtosEnviados",
            include: [
              { model: Produto, as: "produto", attributes: ["id", "nome", "subcategoria"] },
            ],
          },
        ],
      }
    );

    return res.status(201).json(movimentacaoCompleta);
  } catch (err) {
    console.error("[ERRO] Exception geral ao criar movimentação:", err);
    return res.status(500).json({
      error: "Erro interno ao criar movimentação",
      details: err.message,
    });
  }
};

export const transferirDaGaragem = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    // lojaOrigemId opcional: sem ele, sai do Depósito Principal
    const { lojaOrigemId, lojaDestinoId, produtos, observacao, dataMovimentacao } = req.body;
    const usuarioId = req.usuario?.id;
    const itens = Array.isArray(produtos)
      ? produtos
          .map((item) => ({
            produtoId: item.produtoId,
            quantidade: Number(item.quantidade),
          }))
          .filter(
            (item) =>
              item.produtoId &&
              Number.isInteger(item.quantidade) &&
              item.quantidade > 0,
          )
      : [];

    if (!lojaDestinoId || itens.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        error: "Loja de destino e produtos válidos são obrigatórios.",
      });
    }

    // Loja que usa o estoque de outra (estoque emprestado) movimenta o
    // estoque da dona. Os nomes "Depósito Principal" abaixo são da origem.
    const estoqueCentral = lojaOrigemId
      ? await Loja.findByPk(await lojaDoEstoque(lojaOrigemId, { transaction }), { transaction })
      : await obterOuCriarEstoqueCentral(transaction);
    if (!estoqueCentral) {
      await transaction.rollback();
      return res.status(404).json({ error: "Loja de origem não encontrada." });
    }

    const lojaDestino = await Loja.findByPk(await lojaDoEstoque(lojaDestinoId, { transaction }), {
      transaction,
    });
    if (!lojaDestino || !lojaDestino.ativo) {
      await transaction.rollback();
      return res.status(404).json({ error: "Loja de destino não encontrada." });
    }
    if (String(estoqueCentral.id) === String(lojaDestino.id)) {
      await transaction.rollback();
      return res.status(400).json({
        error: "Origem e destino usam o mesmo estoque. Escolha outra loja de destino.",
      });
    }

    const quantidadesPorProduto = new Map();
    itens.forEach((item) => {
      quantidadesPorProduto.set(
        item.produtoId,
        (quantidadesPorProduto.get(item.produtoId) || 0) + item.quantidade,
      );
    });

    const itensAgrupados = Array.from(quantidadesPorProduto.entries()).map(
      ([produtoId, quantidade]) => ({ produtoId, quantidade }),
    );

    for (const item of itensAgrupados) {
      const estoqueOrigem = await EstoqueLoja.findOne({
        where: { lojaId: estoqueCentral.id, produtoId: item.produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      const disponivel = Number(estoqueOrigem?.quantidade || 0);
      if (disponivel < item.quantidade) {
        const produto = await Produto.findByPk(item.produtoId, { transaction });
        await transaction.rollback();
        return res.status(400).json({
          error: `Estoque insuficiente em ${estoqueCentral.nome} para ${
            produto?.nome || "o produto"
          }. Disponível: ${disponivel}, solicitado: ${item.quantidade}.`,
        });
      }
    }

    const data = dataMovimentacao || new Date();
    const observacaoTransferencia =
      observacao || `Transferência para ${lojaDestino.nome}`;

    const movimentacaoOrigem = await MovimentacaoEstoqueLoja.create(
      {
        lojaId: estoqueCentral.id,
        usuarioId,
        observacao: `${observacaoTransferencia} - saída de ${estoqueCentral.nome}`,
        dataMovimentacao: data,
      },
      { transaction },
    );
    const movimentacaoDestino = await MovimentacaoEstoqueLoja.create(
      {
        lojaId: lojaDestino.id,
        usuarioId,
        observacao: `${observacaoTransferencia} - entrada na loja`,
        dataMovimentacao: data,
      },
      { transaction },
    );

    for (const item of itensAgrupados) {
      const estoqueOrigem = await EstoqueLoja.findOne({
        where: { lojaId: estoqueCentral.id, produtoId: item.produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      await estoqueOrigem.update(
        { quantidade: Number(estoqueOrigem.quantidade || 0) - item.quantidade },
        { transaction },
      );

      const [estoqueDestino] = await EstoqueLoja.findOrCreate({
        where: { lojaId: lojaDestino.id, produtoId: item.produtoId },
        defaults: { quantidade: 0 },
        transaction,
      });

      await estoqueDestino.update(
        { quantidade: Number(estoqueDestino.quantidade || 0) + item.quantidade },
        { transaction },
      );

      await MovimentacaoEstoqueLojaProduto.bulkCreate(
        [
          {
            movimentacaoEstoqueLojaId: movimentacaoOrigem.id,
            produtoId: item.produtoId,
            quantidade: item.quantidade,
            tipoMovimentacao: "saida",
          },
          {
            movimentacaoEstoqueLojaId: movimentacaoDestino.id,
            produtoId: item.produtoId,
            quantidade: item.quantidade,
            tipoMovimentacao: "entrada",
          },
        ],
        { transaction },
      );
    }

    await transaction.commit();
    return res.status(201).json({
      message: `Produtos transferidos de ${estoqueCentral.nome} para ${lojaDestino.nome}.`,
      origem: { id: estoqueCentral.id, nome: estoqueCentral.nome },
      destino: { id: lojaDestino.id, nome: lojaDestino.nome },
      produtos: itensAgrupados,
    });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error("Erro ao transferir do Depósito Principal:", error);
    return res.status(500).json({
      error: "Erro interno ao transferir produtos do Depósito Principal.",
      details: error.message,
    });
  }
};

// Editar movimentação
export const editarMovimentacaoEstoqueLoja = async (req, res) => {
  try {
    const { id } = req.params;
    const { lojaId, usuarioId, produtos, observacao, dataMovimentacao } =
      req.body;

    const movimentacao = await MovimentacaoEstoqueLoja.findByPk(id);

    if (!movimentacao) {
      return res.status(404).json({ error: "Movimentação não encontrada" });
    }

    // Atualiza campos
    movimentacao.lojaId = lojaId || movimentacao.lojaId;
    movimentacao.usuarioId = usuarioId || movimentacao.usuarioId;
    movimentacao.observacao = observacao || movimentacao.observacao;
    movimentacao.dataMovimentacao =
      dataMovimentacao || movimentacao.dataMovimentacao;

    // Se seu model tiver timestamps automáticos, não precisa desta linha:
    // movimentacao.atualizadoEm = new Date();

    await movimentacao.save();

    // Atualizar produtos enviados (Remove antigos e cria novos)
    if (Array.isArray(produtos)) {
      // Buscar produtos antigos antes de remover
      const produtosAntigos = await MovimentacaoEstoqueLojaProduto.findAll({
        where: { movimentacaoEstoqueLojaId: movimentacao.id },
      });

      await MovimentacaoEstoqueLojaProduto.destroy({
        where: { movimentacaoEstoqueLojaId: movimentacao.id },
      });

      // Mapear produtos antigos por produtoId para fácil acesso
      const mapAntigos = {};
      for (const prod of produtosAntigos) {
        mapAntigos[prod.produtoId] = prod;
      }

      // Atualizar/ajustar estoque da loja para cada produto
      const { EstoqueLoja } = await import("../models/index.js");
      for (const item of produtos) {
        await MovimentacaoEstoqueLojaProduto.create({
          movimentacaoEstoqueLojaId: movimentacao.id,
          produtoId: item.produtoId,
          quantidade: Number(item.quantidade),
          tipoMovimentacao: item.tipoMovimentacao || "saida",
        });

        // Ajuste de estoque considerando tipo antigo e novo
        const antigo = mapAntigos[item.produtoId];
        const quantidadeAntiga = antigo ? Number(antigo.quantidade) : 0;
        const tipoAntigo = antigo
          ? antigo.tipoMovimentacao
          : item.tipoMovimentacao || "saida";
        const quantidadeNova = Number(item.quantidade);
        const tipoNovo = item.tipoMovimentacao || "saida";

        // Buscar estoque atual
        const estoque = await EstoqueLoja.findOne({
          where: { lojaId: movimentacao.lojaId, produtoId: item.produtoId },
        });
        if (estoque) {
          let novaQuantidade = estoque.quantidade;
          // Reverte o efeito do antigo
          if (tipoAntigo === "entrada") {
            novaQuantidade -= quantidadeAntiga;
          } else {
            novaQuantidade += quantidadeAntiga;
          }
          // Aplica o efeito do novo
          if (tipoNovo === "entrada") {
            novaQuantidade += quantidadeNova;
          } else {
            novaQuantidade -= quantidadeNova;
          }
          if (novaQuantidade < 0) novaQuantidade = 0;
          await estoque.update({ quantidade: novaQuantidade });
        } else {
          // Se não existe, cria novo registro de estoque
          let novaQuantidade = 0;
          if (tipoNovo === "entrada") {
            novaQuantidade = quantidadeNova;
          } else {
            novaQuantidade = 0;
          }
          await EstoqueLoja.create({
            lojaId: movimentacao.lojaId,
            produtoId: item.produtoId,
            quantidade: novaQuantidade,
          });
        }
      }
    }

    // Retornar movimentação completa
    const movimentacaoCompleta = await MovimentacaoEstoqueLoja.findByPk(
      movimentacao.id,
      {
        include: [
          { model: Loja, as: "loja", attributes: ["id", "nome"] },
          { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
          {
            model: MovimentacaoEstoqueLojaProduto,
            as: "produtosEnviados",
            include: [
              { model: Produto, as: "produto", attributes: ["id", "nome", "subcategoria"] },
            ],
          },
        ],
      }
    );

    return res.json(movimentacaoCompleta);
  } catch (error) {
    console.error("Erro ao editar:", error);
    return res.status(500).json({ error: "Erro ao editar movimentação" });
  }
};

// Deletar movimentação
export const deletarMovimentacaoEstoqueLoja = async (req, res) => {
  try {
    const { id } = req.params;
    const movimentacao = await MovimentacaoEstoqueLoja.findByPk(id);
    if (!movimentacao) {
      return res.status(404).json({ error: "Movimentação não encontrada" });
    }

    // Buscar todos os produtos associados à movimentação
    const produtosMovimentados = await MovimentacaoEstoqueLojaProduto.findAll({
      where: { movimentacaoEstoqueLojaId: movimentacao.id },
    });

    // Atualizar o estoque da loja para cada produto
    const { EstoqueLoja } = await import("../models/index.js");
    for (const item of produtosMovimentados) {
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: movimentacao.lojaId, produtoId: item.produtoId },
      });
      if (estoque) {
        let novaQuantidade = estoque.quantidade;
        if ((item.tipoMovimentacao || "saida") === "entrada") {
          // Se era uma entrada, ao deletar deve subtrair do estoque
          novaQuantidade = estoque.quantidade - item.quantidade;
        } else {
          // Se era uma saída, ao deletar deve somar de volta ao estoque
          novaQuantidade = estoque.quantidade + item.quantidade;
        }
        if (novaQuantidade < 0) novaQuantidade = 0;
        await estoque.update({ quantidade: novaQuantidade });
      }
    }

    // Remove os produtos associados
    await MovimentacaoEstoqueLojaProduto.destroy({
      where: { movimentacaoEstoqueLojaId: movimentacao.id },
    });

    // Remove a movimentação
    await movimentacao.destroy();

    return res.json({ message: "Movimentação excluída com sucesso" });
  } catch (error) {
    console.error("Erro ao excluir:", error);
    return res.status(500).json({ error: "Erro ao excluir movimentação" });
  }
};
