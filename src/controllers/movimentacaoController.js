import {
  Movimentacao,
  MovimentacaoProduto,
  Maquina,
  Usuario,
  Produto,
  EstoqueLoja,
  Loja,
  RegistroDinheiro,
  FechamentoMensalRelatorio,
} from "../models/index.js";
import { lojaDoEstoque } from "../utils/estoqueCompartilhado.js";
import { Op } from "sequelize";
import { temAcao } from "../permissoes/acessos.js";
import { limitesDe, inicioDosUltimosDias } from "../permissoes/limites.js";

// Preço de uma ficha/jogada da máquina: máquina (categoria MAQUINA) usa o
// valor da jogada; as outras, o valor da ficha (mesma regra do cadastro)
export const precoDaMaquina = (maquina) =>
  Number(
    (maquina?.categoriaGeradora === "MAQUINA" ? maquina?.valorJogada : maquina?.valorFicha) || 0,
  );

const movimentacoesEmAndamento = new Set();

// US08, US09, US10 - Registrar movimentação completa
export const registrarMovimentacao = async (req, res) => {
  let chaveMovimentacaoEmAndamento = null;

  try {
    const {
      maquinaId,
      dataColeta,
      totalPre,
      sairam,
      abastecidas,
      fichas,
      contadorMaquina,
      contadorIn,
      contadorOut,
      observacoes,
      tipoOcorrencia,
      retiradaEstoque,
      produtos, // Array de { produtoId, quantidadeSaiu, quantidadeAbastecida }
      quantidade_notas_entrada,
      valor_entrada_maquininha_pix,
      fotoRelogioUrl,
      checklist,
    } = req.body;

    // Validações
    if (
      !maquinaId ||
      totalPre === undefined ||
      sairam === undefined ||
      abastecidas === undefined
    ) {
      return res.status(400).json({
        error: "maquinaId, totalPre, sairam e abastecidas são obrigatórios",
      });
    }

    // --- REGRA DE SEGURANÇA: Não permitir total maior que totalPos da última movimentação, exceto para ADMIN ---
    const chaveBloqueio = String(maquinaId);
    if (movimentacoesEmAndamento.has(chaveBloqueio)) {
      return res.status(409).json({
        error:
          "Ja existe uma movimentacao sendo registrada para esta maquina. Aguarde a finalizacao antes de tentar novamente.",
      });
    }

    movimentacoesEmAndamento.add(chaveBloqueio);
    chaveMovimentacaoEmAndamento = chaveBloqueio;

    const ultimaMov = await Movimentacao.findOne({
      where: { maquinaId },
      order: [["createdAt", "DESC"]],
    });
    // Validação: contadorIn/contadorOut não pode ser menor que o anterior, exceto ADMIN, ou se não enviado ou zero
    if (ultimaMov) {
      // contadorIn
      if (
        typeof contadorIn === "number" &&
        contadorIn > 0 &&
        typeof ultimaMov.contadorIn === "number" &&
        ultimaMov.contadorIn !== null &&
        contadorIn < ultimaMov.contadorIn &&
        !temAcao(req.usuario, "movimentacoes.corrigirContadores")
      ) {
        return res.status(400).json({
          error: `O contador IN (${contadorIn}) não pode ser menor que o anterior. Verifique o valor digitado ou peça ajuda ao gestor.`,
        });
      }
      // contadorOut
      if (
        typeof contadorOut === "number" &&
        contadorOut > 0 &&
        typeof ultimaMov.contadorOut === "number" &&
        ultimaMov.contadorOut !== null &&
        contadorOut < ultimaMov.contadorOut &&
        !temAcao(req.usuario, "movimentacoes.corrigirContadores")
      ) {
        return res.status(400).json({
          error: `O contador OUT (${contadorOut}) não pode ser menor que o anterior. Verifique o valor digitado ou peça ajuda ao gestor.`,
        });
      }
    }
    if (
      ultimaMov &&
      typeof ultimaMov.totalPos === "number" &&
      totalPre > ultimaMov.totalPos &&
      !temAcao(req.usuario, "movimentacoes.corrigirContadores")
    ) {
      return res.status(400).json({
        error: `Não é permitido abastecer a máquina com uma quantidade maior (${totalPre}) do que o total pós da última movimentação. Confira o que você digitou.`,
      });
    }

    // --- Recalcular saída (sairam) para garantir consistência ---
    let saidaRecalculada = 0;
    if (ultimaMov && typeof ultimaMov.totalPos === "number") {
      saidaRecalculada = Math.max(0, ultimaMov.totalPos - totalPre);
    }
    // Se não houver movimentação anterior, saída é zero

    // Buscar máquina para pegar valorFicha
    const maquina = await Maquina.findByPk(maquinaId);
    if (!maquina) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }
    // Máquina que não entrega prêmio: nunca conta prêmio saindo
    if (maquina.entregaPremio === false) saidaRecalculada = 0;
    // Estoque emprestado: abastece/devolve no estoque da loja que empresta
    const lojaEstoqueId = await lojaDoEstoque(maquina.lojaId);

    if (Array.isArray(produtos) && produtos.length > 0) {
      for (const produto of produtos) {
        const quantidadeAbastecida = Number(produto.quantidadeAbastecida) || 0;
        if (quantidadeAbastecida <= 0) continue;

        const estoqueLoja = await EstoqueLoja.findOne({
          where: {
            lojaId: lojaEstoqueId,
            produtoId: produto.produtoId,
          },
        });

        const estoqueDisponivel = Number(estoqueLoja?.quantidade || 0);
        if (quantidadeAbastecida > estoqueDisponivel) {
          const produtoInfo = await Produto.findByPk(produto.produtoId, {
            attributes: ["nome"],
          });

          return res.status(400).json({
            error: `Não há estoque suficiente na loja (ou na loja de onde vem o estoque) para abastecer ${produtoInfo?.nome || "este produto"}. Disponível: ${estoqueDisponivel}, solicitado: ${quantidadeAbastecida}.`,
          });
        }
      }
    }

    // Calcular valor faturado: fichas + notas + digital. Preço da máquina no
    // momento (fica gravado: mudar o preço depois não muda o que já foi)
    const valorFaturado =
      (fichas ? fichas * precoDaMaquina(maquina) : 0) +
      (quantidade_notas_entrada ? parseFloat(quantidade_notas_entrada) : 0) +
      (valor_entrada_maquininha_pix
        ? parseFloat(valor_entrada_maquininha_pix)
        : 0);

    console.log("📝 [registrarMovimentacao] Criando movimentação:", {
      maquinaId,
      totalPre,
      sairam: saidaRecalculada,
      abastecidas,
      totalPosCalculado: totalPre - saidaRecalculada + abastecidas,
      fichas: fichas || 0,
      valorFaturado,
    });

    // Calcular retiradaProduto e quantidadeSaiuTotal
    let retiradaProduto = 0;
    if (Array.isArray(produtos) && produtos.length > 0) {
      retiradaProduto = produtos.reduce(
        (soma, p) => soma + (parseInt(p.retiradaProduto) || 0),
        0,
      );
    }
    console.log(
      "🔍 [registrarMovimentacao] retiradaProduto recebido:",
      retiradaProduto,
    );
    console.log("🔍 [registrarMovimentacao] produtos recebidos:", produtos);
    const totalPosCalculado =
      (parseInt(totalPre) || 0) +
      (parseInt(abastecidas) || 0) -
      retiradaProduto;
    console.log(
      "🔍 [registrarMovimentacao] totalPosCalculado:",
      totalPosCalculado,
      "(totalPre:",
      totalPre,
      ", abastecidas:",
      abastecidas,
      ", retiradaProduto:",
      retiradaProduto,
      ")",
    );

    // Criar movimentação
    const movimentacao = await Movimentacao.create({
      maquinaId,
      usuarioId: req.usuario.id,
      dataColeta: dataColeta || new Date(),
      totalPre,
      sairam: saidaRecalculada,
      abastecidas,
      fichas: fichas || 0,
      contadorMaquina,
      contadorIn,
      contadorOut,
      valorFaturado,
      observacoes,
      tipoOcorrencia: tipoOcorrencia || "Normal",
      retiradaEstoque: retiradaEstoque || false,
      quantidade_notas_entrada: quantidade_notas_entrada ?? null,
      valor_entrada_maquininha_pix: valor_entrada_maquininha_pix ?? null,
      totalPos: totalPosCalculado,
      fotoRelogioUrl: fotoRelogioUrl || null,
      checklist: checklist || null,
    });

    console.log("✅ [registrarMovimentacao] Movimentação criada:", {
      id: movimentacao.id,
      totalPre: movimentacao.totalPre,
      sairam: movimentacao.sairam,
      abastecidas: movimentacao.abastecidas,
      totalPos: movimentacao.totalPos,
    });

    // Se produtos foram informados, registrar detalhes
    if (produtos && produtos.length > 0) {
      // Garantir que quantidadeSaiu dos produtos seja igual ao sairam da movimentação
      let quantidadeSaiuDistribuida = saidaRecalculada;
      const detalhesProdutos = produtos.map((p, idx) => {
        let quantidadeSaiu = 0;
        // Se só tem um produto, recebe tudo
        if (produtos.length === 1) {
          quantidadeSaiu = quantidadeSaiuDistribuida;
        } else {
          // Se vier do frontend, usa, senão distribui proporcionalmente (aqui pode ser ajustado conforme regra)
          quantidadeSaiu = p.quantidadeSaiu || 0;
        }
        return {
          movimentacaoId: movimentacao.id,
          produtoId: p.produtoId,
          quantidadeSaiu,
          quantidadeAbastecida: p.quantidadeAbastecida || 0,
          retiradaProduto: p.retiradaProduto || 0,
          quantidadeAtual:
            p.quantidadeAtual !== undefined && p.quantidadeAtual !== null && p.quantidadeAtual !== ""
              ? Math.max(0, parseInt(p.quantidadeAtual, 10) || 0)
              : null,
        };
      });

      await MovimentacaoProduto.bulkCreate(detalhesProdutos);

      // A pelúcia abastecida passa a ser o Produto da máquina (campo `nome`,
      // que o cadastro de máquina já escolhe da lista de produtos). Se vierem
      // várias, vale a de maior quantidade abastecida.
      const abastecida = produtos
        .filter((p) => p.produtoId && Number(p.quantidadeAbastecida) > 0)
        .sort((a, b) => Number(b.quantidadeAbastecida) - Number(a.quantidadeAbastecida))[0];
      // Máquina com mais de um produto mantém o nome do cadastro
      const temVariosProdutos = (maquina.produtosDaMaquina || []).length > 0;
      if (abastecida && !temVariosProdutos) {
        const produtoAbastecido = await Produto.findByPk(abastecida.produtoId, {
          attributes: ["id", "nome"],
        });
        if (
          produtoAbastecido &&
          (produtoAbastecido.id !== maquina.produtoId || produtoAbastecido.nome !== maquina.nome)
        ) {
          await maquina.update({ nome: produtoAbastecido.nome, produtoId: produtoAbastecido.id });
        }
      }

      // Descontar do estoque da loja os produtos abastecidos
      for (const produto of produtos) {
        if (produto.quantidadeAbastecida && produto.quantidadeAbastecida > 0) {
          // Só desconta do estoque da loja o que foi abastecido, retiradaProduto não interfere
          console.log(
            "🏪 [registrarMovimentacao] Atualizando estoque da loja:",
            {
              lojaId: lojaEstoqueId,
              produtoId: produto.produtoId,
              quantidadeAbastecida: produto.quantidadeAbastecida,
            },
          );

          // Buscar estoque do produto na loja da máquina
          const estoqueLoja = await EstoqueLoja.findOne({
            where: {
              lojaId: lojaEstoqueId,
              produtoId: produto.produtoId,
            },
          });

          if (estoqueLoja) {
            const quantidadeAnterior = estoqueLoja.quantidade;
            // Descontar a quantidade abastecida (não permite ficar negativo)
            const novaQuantidade = Math.max(
              0,
              estoqueLoja.quantidade - produto.quantidadeAbastecida,
            );

            console.log(
              "📦 [registrarMovimentacao] Estoque da loja atualizado:",
              {
                produtoId: produto.produtoId,
                quantidadeAnterior,
                quantidadeAbastecida: produto.quantidadeAbastecida,
                novaQuantidade,
              },
            );

            await estoqueLoja.update({ quantidade: novaQuantidade });
          } else {
            console.log(
              "⚠️ [registrarMovimentacao] Estoque da loja não encontrado:",
              {
                lojaId: lojaEstoqueId,
                produtoId: produto.produtoId,
              },
            );
          }
        }
        // Se houver retiradaProduto, não altera estoque da loja
      }
    }

    // Se for devolução ao estoque da loja, somar retiradaProduto
    for (const produto of produtos || []) {
      if (
        produto.retiradaProdutoDevolverEstoque &&
        produto.retiradaProduto > 0
      ) {
        const estoqueLoja = await EstoqueLoja.findOne({
          where: {
            lojaId: lojaEstoqueId,
            produtoId: produto.produtoId,
          },
        });
        if (estoqueLoja) {
          const quantidadeAnterior = estoqueLoja.quantidade;
          const novaQuantidade = quantidadeAnterior + produto.retiradaProduto;
          await estoqueLoja.update({ quantidade: novaQuantidade });
          console.log(
            "✅ [registrarMovimentacao] Devolução: retirada devolvida ao estoque da loja:",
            {
              produtoId: produto.produtoId,
              quantidadeAnterior,
              devolvida: produto.retiradaProduto,
              novaQuantidade,
            },
          );
        } else {
          console.log(
            "⚠️ [registrarMovimentacao] Estoque da loja não encontrado para devolução:",
            {
              lojaId: lojaEstoqueId,
              produtoId: produto.produtoId,
            },
          );
        }
      }
    }

    // Buscar movimentação completa para retornar
    const movimentacaoCompleta = await Movimentacao.findByPk(movimentacao.id, {
      include: [
        {
          model: Maquina,
          as: "maquina",
          attributes: ["id", "codigo", "nome", "lojaId"],
        },
        {
          model: Usuario,
          as: "usuario",
          attributes: ["id", "nome", "email"],
        },
        {
          model: MovimentacaoProduto,
          as: "detalhesProdutos",
          include: [
            {
              model: Produto,
              as: "produto",
              attributes: ["id", "nome", "categoria", "subcategoria"],
            },
          ],
        },
      ],
    });

    res.locals.entityId = movimentacao.id;
    res.status(201).json(movimentacaoCompleta);
  } catch (error) {
    console.error("Erro ao registrar movimentação:", error);
    res.status(500).json({ error: "Erro ao registrar movimentação" });
  } finally {
    if (chaveMovimentacaoEmAndamento) {
      movimentacoesEmAndamento.delete(chaveMovimentacaoEmAndamento);
    }
  }
};

// Listar movimentações com filtros
export const listarMovimentacoes = async (req, res) => {
  try {
    const {
      maquinaId,
      lojaId,
      dataInicio,
      dataFim,
      usuarioId,
      limite = 50,
    } = req.query;

    const where = {};

    if (maquinaId) {
      where.maquinaId = maquinaId;
    }

    if (usuarioId) {
      where.usuarioId = usuarioId;
    }

    if (dataInicio || dataFim) {
      where.dataColeta = {};
      if (dataInicio) {
        where.dataColeta[Op.gte] = new Date(dataInicio);
      }
      if (dataFim) {
        where.dataColeta[Op.lte] = new Date(dataFim);
      }
    }

    const include = [
      {
        model: Maquina,
        as: "maquina",
        attributes: ["id", "codigo", "nome", "lojaId"],
      },
      {
        model: Usuario,
        as: "usuario",
        attributes: ["id", "nome"],
      },
      {
        model: MovimentacaoProduto,
        as: "detalhesProdutos",
        include: [
          {
            model: Produto,
            as: "produto",
            attributes: ["id", "nome", "subcategoria"],
          },
        ],
      },
    ];

    // Filtrar por loja se especificado
    if (lojaId) {
      include[0].where = { lojaId };
    }

    const movimentacoes = await Movimentacao.findAll({
      where,
      include,
      order: [["dataColeta", "DESC"]],
      // Teto de 1000 por chamada (sem teto, um pedido podia trazer a tabela toda)
      limit: Math.min(Math.max(parseInt(limite, 10) || 50, 1), 1000),
    });

    res.json(
      movimentacoes.map((movimentacao) => {
        const json = movimentacao.toJSON();
        return {
          ...json,
          usuarioNome: json.usuario?.nome || json.usuario?.email || null,
          dataMovimentacao: json.dataColeta || json.createdAt || null,
        };
      }),
    );
  } catch (error) {
    console.error("Erro ao listar movimentações:", error);
    res.status(500).json({ error: "Erro ao listar movimentações" });
  }
};

// Obter movimentação por ID
export const obterUltimaMovimentacaoPorMaquina = async (req, res) => {
  try {
    const { maquinaId } = req.params;

    if (!maquinaId) {
      return res.status(400).json({ error: "maquinaId e obrigatorio" });
    }

    const movimentacao = await Movimentacao.findOne({
      where: { maquinaId },
      include: [
        {
          model: Maquina,
          as: "maquina",
          attributes: ["id", "codigo", "nome", "lojaId"],
        },
        {
          model: Usuario,
          as: "usuario",
          attributes: ["id", "nome"],
        },
        {
          model: MovimentacaoProduto,
          as: "detalhesProdutos",
          include: [
            {
              model: Produto,
              as: "produto",
              attributes: ["id", "nome", "subcategoria"],
            },
          ],
        },
      ],
      order: [
        ["dataColeta", "DESC"],
        ["createdAt", "DESC"],
      ],
    });

    if (!movimentacao) {
      return res.json(null);
    }

    const [ultimoContadorIn, ultimoContadorOut] = await Promise.all([
      Movimentacao.findOne({
        where: {
          maquinaId,
          contadorIn: { [Op.ne]: null },
        },
        attributes: ["id", "contadorIn", "dataColeta", "createdAt"],
        order: [
          ["dataColeta", "DESC"],
          ["createdAt", "DESC"],
        ],
      }),
      Movimentacao.findOne({
        where: {
          maquinaId,
          contadorOut: { [Op.ne]: null },
        },
        attributes: ["id", "contadorOut", "dataColeta", "createdAt"],
        order: [
          ["dataColeta", "DESC"],
          ["createdAt", "DESC"],
        ],
      }),
    ]);

    const json = movimentacao.toJSON();
    return res.json({
      ...json,
      ultimoContadorIn: ultimoContadorIn?.contadorIn ?? null,
      ultimoContadorOut: ultimoContadorOut?.contadorOut ?? null,
      usuarioNome: json.usuario?.nome || json.usuario?.email || null,
      dataMovimentacao: json.dataColeta || json.createdAt || null,
    });
  } catch (error) {
    console.error("Erro ao obter ultima movimentacao da maquina:", error);
    return res
      .status(500)
      .json({ error: "Erro ao obter ultima movimentacao da maquina" });
  }
};

export const obterUltimaMovimentacaoPorLojaEMaquina = async (req, res) => {
  try {
    const { lojaId, maquinaId } = req.params;

    if (!lojaId || !maquinaId) {
      return res.status(400).json({ error: "lojaId e maquinaId sao obrigatorios" });
    }

    const maquina = await Maquina.findOne({ where: { id: maquinaId, lojaId } });
    if (!maquina) {
      return res
        .status(404)
        .json({ error: "Maquina nao encontrada nesta loja" });
    }

    req.params.maquinaId = maquinaId;
    return obterUltimaMovimentacaoPorMaquina(req, res);
  } catch (error) {
    console.error("Erro ao obter ultima movimentacao por loja e maquina:", error);
    return res.status(500).json({
      error: "Erro ao obter ultima movimentacao por loja e maquina",
    });
  }
};

export const obterMovimentacao = async (req, res) => {
  try {
    const movimentacao = await Movimentacao.findByPk(req.params.id, {
      include: [
        {
          model: Maquina,
          as: "maquina",
          include: [
            {
              model: Loja,
              as: "loja",
              attributes: ["id", "nome"],
            },
          ],
        },
        {
          model: Usuario,
          as: "usuario",
          attributes: ["id", "nome", "email"],
        },
        {
          model: MovimentacaoProduto,
          as: "detalhesProdutos",
          include: [
            {
              model: Produto,
              as: "produto",
            },
          ],
        },
      ],
    });

    if (!movimentacao) {
      return res.status(404).json({ error: "Movimentação não encontrada" });
    }

    const json = movimentacao.toJSON();
    res.json({
      ...json,
      usuarioNome: json.usuario?.nome || json.usuario?.email || null,
      dataMovimentacao: json.dataColeta || json.createdAt || null,
    });
  } catch (error) {
    console.error("Erro ao obter movimentação:", error);
    res.status(500).json({ error: "Erro ao obter movimentação" });
  }
};

// Atualizar movimentação (apenas observações e detalhes menores)
export const atualizarMovimentacao = async (req, res) => {
  try {
    const movimentacao = await Movimentacao.findByPk(req.params.id);

    if (!movimentacao) {
      return res.status(404).json({ error: "Movimentação não encontrada" });
    }

    // Só quem lançou edita, a não ser que tenha "editar de outros"
    if (
      !temAcao(req.usuario, "movimentacoes.editarDeOutros") &&
      movimentacao.usuarioId !== req.usuario.id
    ) {
      return res
        .status(403)
        .json({ error: "Você não pode editar esta movimentação" });
    }

    // Limite de acesso: só movimentações lançadas nos últimos N dias
    const { dias: diasParaEditar } = limitesDe(req, "movimentacoes.editar");
    if (diasParaEditar && new Date(movimentacao.createdAt) < inicioDosUltimosDias(diasParaEditar)) {
      return res.status(403).json({
        error: `Você só pode editar movimentações lançadas nos últimos ${diasParaEditar} dia(s).`,
      });
    }

    const {
      dataColeta,
      totalPre,
      totalPos,
      sairam,
      observacoes,
      tipoOcorrencia,
      fichas,
      abastecidas,
      contadorMaquina,
      contadorIn,
      contadorOut,
      retiradaEstoque,
      quantidade_notas_entrada,
      valor_entrada_maquininha_pix,
      produtos,
    } = req.body;

    const toIntOr = (valor, fallback) => {
      if (valor === undefined) return fallback;
      if (valor === null || valor === "") return null;
      const parsed = parseInt(valor, 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    };

    const toFloatOr = (valor, fallback) => {
      if (valor === undefined) return fallback;
      if (valor === null || valor === "") return null;
      const parsed = parseFloat(valor);
      return Number.isFinite(parsed) ? parsed : fallback;
    };

    const updateData = {
      dataColeta: dataColeta ? new Date(dataColeta) : movimentacao.dataColeta,
      totalPre: toIntOr(totalPre, movimentacao.totalPre),
      sairam: toIntOr(sairam, movimentacao.sairam),
      abastecidas: toIntOr(abastecidas, movimentacao.abastecidas),
      fichas: toIntOr(fichas, movimentacao.fichas),
      contadorMaquina: toIntOr(contadorMaquina, movimentacao.contadorMaquina),
      contadorIn: toIntOr(contadorIn, movimentacao.contadorIn),
      contadorOut: toIntOr(contadorOut, movimentacao.contadorOut),
      observacoes: observacoes ?? movimentacao.observacoes,
      tipoOcorrencia: tipoOcorrencia ?? movimentacao.tipoOcorrencia,
      retiradaEstoque:
        retiradaEstoque !== undefined
          ? Boolean(retiradaEstoque)
          : movimentacao.retiradaEstoque,
      quantidade_notas_entrada: toIntOr(
        quantidade_notas_entrada,
        movimentacao.quantidade_notas_entrada,
      ),
      valor_entrada_maquininha_pix: toFloatOr(
        valor_entrada_maquininha_pix,
        movimentacao.valor_entrada_maquininha_pix,
      ),
    };

    updateData.totalPos =
      totalPos !== undefined
        ? toIntOr(totalPos, movimentacao.totalPos)
        : Number(updateData.totalPre || 0) +
          Number(updateData.abastecidas || 0) -
          Number(updateData.sairam || 0);

    const maquina = await Maquina.findByPk(movimentacao.maquinaId);
    const lojaEstoqueId = await lojaDoEstoque(maquina?.lojaId);
    if (maquina) {
      updateData.valorFaturado =
        Number(updateData.fichas || 0) * precoDaMaquina(maquina) +
        Number(updateData.quantidade_notas_entrada || 0) +
        Number(updateData.valor_entrada_maquininha_pix || 0);
    }

    const transaction = await Movimentacao.sequelize.transaction();

    try {
      // 1. Buscar produtos antigos para reverter estoque
      const produtosAntigos = await MovimentacaoProduto.findAll({
        where: { movimentacaoId: movimentacao.id },
        transaction,
      });

      await movimentacao.update(updateData, { transaction });

      if (Array.isArray(produtos)) {
        // 2. Reverter estoque anterior (devolver o que foi abastecido antes)
        if (maquina) {
          for (const produtoAntigo of produtosAntigos) {
            if (produtoAntigo.quantidadeAbastecida > 0) {
              const estoqueLoja = await EstoqueLoja.findOne({
                where: {
                  lojaId: lojaEstoqueId,
                  produtoId: produtoAntigo.produtoId,
                },
                transaction,
              });
              if (estoqueLoja) {
                await estoqueLoja.update(
                  {
                    quantidade:
                      estoqueLoja.quantidade +
                      produtoAntigo.quantidadeAbastecida,
                  },
                  { transaction },
                );
                console.log("↩️ [atualizarMovimentacao] Estoque revertido:", {
                  produtoId: produtoAntigo.produtoId,
                  devolvido: produtoAntigo.quantidadeAbastecida,
                  novaQuantidade:
                    estoqueLoja.quantidade + produtoAntigo.quantidadeAbastecida,
                });
              }
            }
          }
        }

        await MovimentacaoProduto.destroy({
          where: { movimentacaoId: movimentacao.id },
          transaction,
        });

        const detalhesProdutos = produtos
          .filter((p) => p?.produtoId)
          .map((p) => ({
            movimentacaoId: movimentacao.id,
            produtoId: p.produtoId,
            quantidadeSaiu: Number(parseInt(p.quantidadeSaiu, 10) || 0),
            quantidadeAbastecida: Number(
              parseInt(p.quantidadeAbastecida, 10) || 0,
            ),
            retiradaProduto: Number(parseInt(p.retiradaProduto, 10) || 0),
          }));

        if (detalhesProdutos.length > 0) {
          await MovimentacaoProduto.bulkCreate(detalhesProdutos, {
            transaction,
          });

          // 3. Aplicar nova dedução de estoque
          if (maquina) {
            for (const detalhe of detalhesProdutos) {
              if (detalhe.quantidadeAbastecida > 0) {
                const estoqueLoja = await EstoqueLoja.findOne({
                  where: {
                    lojaId: lojaEstoqueId,
                    produtoId: detalhe.produtoId,
                  },
                  transaction,
                });
                if (estoqueLoja) {
                  const novaQuantidade = Math.max(
                    0,
                    estoqueLoja.quantidade - detalhe.quantidadeAbastecida,
                  );
                  await estoqueLoja.update(
                    { quantidade: novaQuantidade },
                    { transaction },
                  );
                  console.log("📦 [atualizarMovimentacao] Estoque deduzido:", {
                    produtoId: detalhe.produtoId,
                    deduzido: detalhe.quantidadeAbastecida,
                    novaQuantidade,
                  });
                } else {
                  console.log(
                    "⚠️ [atualizarMovimentacao] Estoque não encontrado para dedução:",
                    {
                      lojaId: lojaEstoqueId,
                      produtoId: detalhe.produtoId,
                    },
                  );
                }
              }
            }
          }
        }
      }

      await transaction.commit();
    } catch (erroTransacao) {
      await transaction.rollback();
      throw erroTransacao;
    }

    const movimentacaoAtualizada = await Movimentacao.findByPk(
      movimentacao.id,
      {
        include: [
          {
            model: Maquina,
            as: "maquina",
            attributes: ["id", "codigo", "nome", "lojaId"],
          },
          {
            model: Usuario,
            as: "usuario",
            attributes: ["id", "nome"],
          },
          {
            model: MovimentacaoProduto,
            as: "detalhesProdutos",
            include: [
              {
                model: Produto,
                as: "produto",
                attributes: ["id", "nome", "codigo", "emoji", "subcategoria"],
              },
            ],
          },
        ],
      },
    );

    res.json(movimentacaoAtualizada);
  } catch (error) {
    console.error("Erro ao atualizar movimentação:", error);
    res.status(500).json({ error: "Erro ao atualizar movimentação" });
  }
};

// Excluir movimentação/visita (Admin/Dev ou com permissão). Desfaz o que ela
// mexeu, numa transação:
// - o que foi abastecido volta para o estoque da loja (ou da loja que empresta
//   o estoque);
// - o produto da máquina volta ao da movimentação anterior, se esta o trocou.
// Faturamento, fichas, relatórios e gráficos saem sozinhos (são calculados a
// partir das movimentações). Recusa, explicando, quando não dá para desfazer
// com segurança:
// - já existe movimentação mais nova da máquina (a saída de prêmios e as
//   fichas pendentes dela foram calculadas a partir desta);
// - um registro de dinheiro já usou esta movimentação no valor esperado;
// - o mês da loja já foi fechado no relatório mensal.
// A chegada marcada na visita da agenda fica (a pessoa esteve na loja).
const diaBrasilia = (data) => new Date(new Date(data).getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const dataBr = (dia) => dia.split("-").reverse().join("/");

export const deletarMovimentacao = async (req, res) => {
  const { sequelize } = Movimentacao;
  const transaction = await sequelize.transaction();
  try {
    const movimentacao = await Movimentacao.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!movimentacao) {
      await transaction.rollback();
      return res.status(404).json({ error: "Movimentação não encontrada" });
    }
    const recusar = async (mensagem) => {
      await transaction.rollback();
      return res.status(400).json({ error: mensagem });
    };

    const maquina = await Maquina.findByPk(movimentacao.maquinaId, { transaction });
    const dia = diaBrasilia(movimentacao.dataColeta);

    const maisNova = await Movimentacao.findOne({
      where: { maquinaId: movimentacao.maquinaId, createdAt: { [Op.gt]: movimentacao.createdAt } },
      order: [["createdAt", "ASC"]],
      transaction,
    });
    if (maisNova) {
      return recusar(
        `Não dá para excluir: depois desta já tem a movimentação de ${dataBr(diaBrasilia(maisNova.dataColeta))} nesta máquina, e a saída de prêmios e as fichas dela foram calculadas a partir desta. Exclua as mais novas primeiro (da mais recente para a mais antiga).`,
      );
    }

    if (maquina?.lojaId) {
      const registro = await RegistroDinheiro.findOne({
        where: {
          lojaId: maquina.lojaId,
          inicio: { [Op.lte]: movimentacao.dataColeta },
          fim: { [Op.gte]: movimentacao.dataColeta },
          [Op.or]: [{ registrarTotalLoja: true }, { maquinaId: maquina.id }],
        },
        transaction,
      });
      if (registro) {
        return recusar(
          `Não dá para excluir: esta movimentação já entrou no registro de dinheiro de ${dataBr(diaBrasilia(registro.inicio))} a ${dataBr(diaBrasilia(registro.fim))} (no valor esperado e nas fichas). Exclua aquele registro em Registrar Dinheiro antes, ou corrija esta movimentação pelo ✏️.`,
        );
      }
      const fechamento = await FechamentoMensalRelatorio.findOne({
        where: { lojaId: maquina.lojaId, dataInicio: { [Op.lte]: dia }, dataFim: { [Op.gte]: dia } },
        transaction,
      });
      if (fechamento) {
        return recusar(
          `Não dá para excluir: o mês ${String(fechamento.mes).padStart(2, "0")}/${fechamento.ano} desta loja já foi fechado no relatório mensal, e o fechamento guardou esta movimentação.`,
        );
      }
    }

    // 1) Estoque: o que foi abastecido volta para a loja
    const produtos = await MovimentacaoProduto.findAll({ where: { movimentacaoId: movimentacao.id }, transaction });
    const lojaEstoqueId = maquina ? await lojaDoEstoque(maquina.lojaId) : null;
    const devolvidos = [];
    if (lojaEstoqueId) {
      for (const p of produtos) {
        const qtd = Number(p.quantidadeAbastecida || 0);
        if (qtd <= 0) continue;
        const [estoque] = await EstoqueLoja.findOrCreate({
          where: { lojaId: lojaEstoqueId, produtoId: p.produtoId },
          defaults: { quantidade: 0 },
          transaction,
        });
        await estoque.update({ quantidade: Number(estoque.quantidade || 0) + qtd }, { transaction });
        devolvidos.push({ produtoId: p.produtoId, quantidade: qtd });
      }
    }

    // 2) Produto da máquina: se esta movimentação o trocou, volta ao anterior
    const maisAbastecido = (lista) =>
      [...lista].filter((p) => Number(p.quantidadeAbastecida) > 0).sort((a, b) => b.quantidadeAbastecida - a.quantidadeAbastecida)[0];
    const temVariosProdutos = (maquina?.produtosDaMaquina || []).length > 0;
    const desta = maisAbastecido(produtos);
    if (maquina && desta && !temVariosProdutos) {
      const produtoDesta = await Produto.findByPk(desta.produtoId, { attributes: ["id", "nome"], transaction });
      const eraODesta = maquina.produtoId
        ? produtoDesta?.id === maquina.produtoId
        : produtoDesta?.nome === maquina.nome;
      if (produtoDesta && eraODesta) {
        const anteriores = await Movimentacao.findAll({
          where: { maquinaId: maquina.id, id: { [Op.ne]: movimentacao.id } },
          include: [{ model: MovimentacaoProduto, as: "detalhesProdutos" }],
          order: [["createdAt", "DESC"]],
          limit: 30,
          transaction,
        });
        for (const anterior of anteriores) {
          const top = maisAbastecido(anterior.detalhesProdutos || []);
          if (!top) continue;
          const produtoAntes = await Produto.findByPk(top.produtoId, { attributes: ["id", "nome"], transaction });
          if (produtoAntes?.nome && produtoAntes.id !== produtoDesta.id) {
            await maquina.update({ nome: produtoAntes.nome, produtoId: produtoAntes.id }, { transaction });
          }
          break;
        }
      }
    }

    await MovimentacaoProduto.destroy({ where: { movimentacaoId: movimentacao.id }, transaction });
    await movimentacao.destroy({ transaction });
    await transaction.commit();

    res.json({ message: "Movimentação excluída. O estoque abastecido voltou para a loja.", devolvidos });
  } catch (error) {
    await transaction.rollback().catch(() => {});
    console.error("Erro ao deletar movimentação:", error);
    res.status(500).json({ error: "Erro ao deletar movimentação" });
  }
};

// GET /relatorios/alertas-abastecimento-incompleto?lojaId=...&dataInicio=...&dataFim=...
export const alertasAbastecimentoIncompleto = async (req, res) => {
  try {
    const { lojaId, dataInicio, dataFim, maquinaId } = req.query;
    const { Movimentacao, Maquina, Usuario, AlertaIgnorado } =
      await import("../models/index.js");

    const usuarioId = req.usuario?.id;

    // Busca movimentações no período, loja e máquina
    // Só coletas com abastecimento. Sem período informado (sino de Alertas,
    // a cada 3 min), olha os últimos 60 dias: antes lia a tabela inteira.
    const whereMov = { abastecidas: { [Op.gt]: 0 } };
    whereMov.dataColeta = {};
    if (dataInicio) whereMov.dataColeta[Op.gte] = new Date(dataInicio);
    else if (!dataFim) whereMov.dataColeta[Op.gte] = new Date(Date.now() - 60 * 24 * 3600 * 1000);
    if (dataFim) whereMov.dataColeta[Op.lte] = new Date(dataFim);
    if (maquinaId) {
      whereMov.maquinaId = maquinaId;
    }

    const include = [
      {
        model: Maquina,
        as: "maquina",
        attributes: ["id", "nome", "capacidadePadrao", "lojaId"],
        ...(lojaId ? { where: { lojaId } } : {}),
        include: [
          {
            model: Loja,
            as: "loja",
            attributes: ["nome"],
          },
        ],
      },
      {
        model: Usuario,
        as: "usuario",
        attributes: ["id", "nome"],
      },
    ];

    // Busca movimentações com abastecimento
    const movimentacoes = await Movimentacao.findAll({
      where: whereMov,
      attributes: ["id", "maquinaId", "dataColeta", "totalPre", "abastecidas", "observacoes"],
      include,
      order: [["dataColeta", "DESC"]],
      // As 2.000 coletas com abastecimento mais recentes bastam para o aviso
      limit: 2000,
    });

    // Alertas ignorados: só os destas movimentações
    const candidatos = movimentacoes.map((mov) => `abastecimento-${mov.maquina.id}-${mov.id}`);
    const ignorados = candidatos.length
      ? await AlertaIgnorado.findAll({ where: { alertaId: { [Op.in]: candidatos } }, attributes: ["alertaId"] })
      : [];
    const ignoradosSet = new Set(ignorados.map((a) => a.alertaId));

    // Gera alertas para abastecimento incompleto
    const alertas = movimentacoes
      .filter((mov) => {
        const alertaId = `abastecimento-${mov.maquina.id}-${mov.id}`;
        // Só alerta se houve abastecimento e o totalDepois é diferente do padrão
        // e se não foi ignorado pelo usuário
        if (
          mov.abastecidas > 0 &&
          // Capacidade 0 = sem padrão: não tem como estar "incompleto"
          mov.maquina.capacidadePadrao > 0 &&
          mov.totalPre + mov.abastecidas !== mov.maquina.capacidadePadrao &&
          !ignoradosSet.has(alertaId)
        ) {
          return true;
        }
        return false;
      })
      .map((mov) => ({
        id: `abastecimento-${mov.maquina.id}-${mov.id}`,
        tipo: "abastecimento_incompleto",
        maquinaId: mov.maquina.id,
        maquinaNome: mov.maquina.nome,
        lojaNome: mov.maquina.loja?.nome || mov.maquina.lojaNome || null,
        capacidadePadrao: mov.maquina.capacidadePadrao,
        totalAntes: mov.totalPre,
        abastecido: mov.abastecidas,
        totalDepois: mov.totalPre + mov.abastecidas,
        usuario: mov.usuario?.nome,
        dataMovimentacao: mov.dataColeta,
        observacao: mov.observacoes || "Sem observação",
        mensagem: `Abastecimento incompleto: padrão ${
          mov.maquina.capacidadePadrao
        }, tinha ${mov.totalPre}, abasteceu ${mov.abastecidas}, ficou com ${
          mov.totalPre + mov.abastecidas
        }. Motivo: ${mov.observacoes || "Não informado"}`,
      }));

    res.json({ alertas });
  } catch (error) {
    console.error("Erro ao buscar alertas de abastecimento incompleto:", error);
    res
      .status(500)
      .json({ error: "Erro ao buscar alertas de abastecimento incompleto" });
  }
};

// GET /maquinas/:id/problema
export const problemaMaquina = async (req, res) => {
  try {
    const { id } = req.params;
    const maquina = await Maquina.findByPk(id);
    if (!maquina) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }
    // Busca última movimentação
    const ultimaMov = await Movimentacao.findOne({
      where: { maquinaId: id },
      order: [["dataColeta", "DESC"]],
    });
    const problemas = [];
    // Buscar alerta de inconsistência de IN/OUT (igual rota de alertas)
    const movimentacoes = await Movimentacao.findAll({
      where: { maquinaId: id },
      order: [["dataColeta", "DESC"]],
      limit: 2,
      attributes: [
        "id",
        "contadorIn",
        "contadorOut",
        "fichas",
        "sairam",
        "dataColeta",
      ],
    });
    if (movimentacoes.length === 2) {
      const atual = movimentacoes[0];
      const anterior = movimentacoes[1];
      const diffOut = (atual.contadorOut || 0) - (anterior.contadorOut || 0);
      const diffIn = (atual.contadorIn || 0) - (anterior.contadorIn || 0);
      if (
        (diffOut !== (atual.sairam || 0) || diffIn !== (atual.fichas || 0)) &&
        !(atual.contadorOut === 0 && atual.contadorIn === 0)
      ) {
        problemas.push({
          tipo: "inconsistencia_contador",
          mensagem: `Inconsistência detectada: OUT (${diffOut}) esperado ${
            atual.sairam
          }, IN (${diffIn}) esperado ${atual.fichas}. OUT registrado: ${
            atual.contadorOut || 0
          } | IN registrado: ${atual.contadorIn || 0} | Fichas: ${
            atual.fichas
          }`,
          data: atual.dataColeta,
        });
      }
    }
    // Regra: abastecimento incompleto
    if (
      ultimaMov &&
      typeof ultimaMov.abastecidas === "number" &&
      typeof ultimaMov.totalPre === "number" &&
      ultimaMov.abastecidas > 0 &&
      maquina.capacidadePadrao > 0 &&
      ultimaMov.totalPre + ultimaMov.abastecidas !== maquina.capacidadePadrao
    ) {
      problemas.push({
        tipo: "abastecimento",
        mensagem: `Abastecimento incompleto: padrão ${
          maquina.capacidadePadrao
        }, tinha ${ultimaMov.totalPre}, abasteceu ${
          ultimaMov.abastecidas
        }, ficou com ${ultimaMov.totalPre + ultimaMov.abastecidas}. Motivo: ${
          ultimaMov.observacoes || "Não informado"
        }`,
        data: ultimaMov.dataColeta,
      });
    }
    res.json({
      maquina: {
        id: maquina.id,
        nome: maquina.nome,
        capacidadePadrao: maquina.capacidadePadrao,
      },
      problemas,
    });
  } catch (error) {
    console.error("Erro ao buscar problema da máquina:", error);
    res.status(500).json({ error: "Erro ao buscar problema da máquina" });
  }
};
