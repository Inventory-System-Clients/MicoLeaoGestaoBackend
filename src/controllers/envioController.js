import { sequelize } from "../database/connection.js";
import { randomUUID } from "crypto";
import { Op } from "sequelize";
import {
  EstoqueLoja,
  Envio,
  ItemLacre,
  Lacre,
  Loja,
  Produto,
  Roteiro,
  Transportador,
  Usuario,
} from "../models/index.js";
import { obterOuCriarEstoqueCentral } from "./movimentacaoEstoqueLojaController.js";
import { garantirVisita } from "../services/agendaVisitas.js";
import { Tarefa } from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;

const PREFIXO_LACRE_TEMPORARIO = "PENDENTE-";
const gerarNumeroLacreTemporario = () =>
  `${PREFIXO_LACRE_TEMPORARIO}${randomUUID()}`;
const lacreTemNumeroTemporario = (numero) =>
  String(numero || "").startsWith(PREFIXO_LACRE_TEMPORARIO);

const includeEnvio = [
  { model: Loja, as: "lojaDestino", attributes: ["id", "nome"] },
  { model: Usuario, as: "separadoPor", attributes: ["id", "nome"] },
  { model: Transportador, as: "transportador", attributes: ["id", "nome"] },
  {
    model: Roteiro,
    as: "roteiro",
    attributes: ["id", "nome", "status", "dataInicio"],
    include: [{ model: Usuario, as: "funcionario", attributes: ["id", "nome"] }],
  },
  { model: Usuario, as: "despachadoPor", attributes: ["id", "nome"] },
  // Agenda do dia: a visita de quem leva (pessoa e dia)
  {
    model: Tarefa,
    as: "visita",
    attributes: ["id", "data", "status", "titulo"],
    include: [{ model: Usuario, as: "responsavel", attributes: ["id", "nome"] }],
  },
  {
    model: Lacre,
    as: "lacres",
    include: [
      {
        model: ItemLacre,
        as: "itens",
        include: [
          {
            model: Produto,
            as: "produto",
            attributes: ["id", "nome", "codigo", "subcategoria"],
          },
        ],
      },
      { model: Usuario, as: "conferidoPor", attributes: ["id", "nome"] },
    ],
  },
];

export const listarEnvios = async (req, res) => {
  try {
    const { lojaDestinoId, dataInicio, dataFim } = req.query;
    const where = {};

    if (lojaDestinoId) {
      where.lojaDestinoId = lojaDestinoId;
    }

    // Só a data (AAAA-MM-DD): o dia inteiro no horário de Brasília (antes,
    // o "fim" cortava o próprio dia)
    if (dataInicio || dataFim) {
      where.createdAt = {};
      if (dataInicio) {
        where.createdAt[Op.gte] = DATA_VALIDA.test(dataInicio)
          ? new Date(`${dataInicio}T00:00:00-03:00`)
          : new Date(dataInicio);
      }
      if (dataFim) {
        where.createdAt[Op.lte] = DATA_VALIDA.test(dataFim)
          ? new Date(`${dataFim}T23:59:59.999-03:00`)
          : new Date(dataFim);
      }
    }

    const envios = await Envio.findAll({
      where,
      include: includeEnvio,
      order: [["createdAt", "DESC"]],
    });

    res.json(envios);
  } catch (error) {
    console.error("Erro ao listar envios:", error);
    res.status(500).json({ error: "Erro ao listar envios" });
  }
};

export const criarEnvio = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { lojaDestinoId, transportadorId, observacao, lacres } = req.body;
    // Agenda do dia: quem leva (pessoa) e o dia -> vira a visita dela à loja
    const entregadorId = req.body.entregadorId || null;
    const dataEntrega = req.body.dataEntrega || null;

    if (!lojaDestinoId) {
      await transaction.rollback();
      return res.status(400).json({ error: "Selecione a loja de destino" });
    }

    // Quem leva: transportador (nome) ou uma pessoa nossa num dia (agenda).
    // Rota não existe mais (virou a agenda, 07/12/2026).
    if (!transportadorId && !entregadorId) {
      await transaction.rollback();
      return res.status(400).json({ error: "Escolha quem leva: o transportador ou a pessoa e o dia" });
    }
    let entregador = null;
    if (entregadorId) {
      if (!DATA_VALIDA.test(String(dataEntrega || ""))) {
        await transaction.rollback();
        return res.status(400).json({ error: "Escolha o dia em que a pessoa leva o envio" });
      }
      entregador = await Usuario.findByPk(entregadorId, { attributes: ["id", "nome", "ativo"], transaction });
      if (!entregador || !entregador.ativo) {
        await transaction.rollback();
        return res.status(400).json({ error: "Escolha uma pessoa ativa para levar o envio" });
      }
    }

    if (!Array.isArray(lacres) || lacres.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ error: "Informe ao menos um lacre" });
    }

    const numeros = lacres.map((lacre) => String(lacre.numero || "").trim());
    const numerosFisicos = numeros.filter(Boolean);
    if (false && numeros.some((numero) => !numero)) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Todos os lacres precisam de um número" });
    }
    if (new Set(numerosFisicos).size !== numerosFisicos.length) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Os números de lacre não podem se repetir no envio" });
    }

    for (const lacre of lacres) {
      if (!Array.isArray(lacre.itens) || lacre.itens.length === 0) {
        await transaction.rollback();
        return res.status(400).json({
          error: `O lacre ${lacre.numero} precisa de ao menos um item`,
        });
      }
      for (const item of lacre.itens) {
        if (
          !item.produtoId ||
          !Number.isInteger(Number(item.quantidade)) ||
          Number(item.quantidade) <= 0
        ) {
          await transaction.rollback();
          return res.status(400).json({
            error: `Item inválido no lacre ${lacre.numero}`,
          });
        }
      }
    }

    if (numerosFisicos.length > 0) {
      const numeroExistente = await Lacre.findOne({
        where: { numero: numerosFisicos },
        transaction,
      });
      if (numeroExistente) {
        await transaction.rollback();
        return res.status(400).json({
          error: `O lacre ${numeroExistente.numero} já foi usado em outro envio`,
        });
      }
    }

    const estoqueCentral = await obterOuCriarEstoqueCentral(transaction);
    if (String(estoqueCentral.id) === String(lojaDestinoId)) {
      await transaction.rollback();
      return res.status(400).json({
        error: "A loja de destino deve ser diferente do Depósito Principal.",
      });
    }

    const lojaDestino = await Loja.findByPk(lojaDestinoId, { transaction });
    if (!lojaDestino || !lojaDestino.ativo) {
      await transaction.rollback();
      return res.status(404).json({ error: "Loja de destino não encontrada" });
    }

    if (transportadorId) {
      const transportador = await Transportador.findOne({
        where: { id: transportadorId, ativo: true },
        transaction,
      });
      if (!transportador) {
        await transaction.rollback();
        return res.status(400).json({
          error: "Transportador informado inválido ou inativo",
        });
      }
    }

    // Aviso (não bloqueante de forma rígida): confere se o saldo central
    // atual já cobre o total pedido. A validação real acontece no despacho.
    const totaisPorProduto = new Map();
    for (const lacre of lacres) {
      for (const item of lacre.itens) {
        totaisPorProduto.set(
          item.produtoId,
          (totaisPorProduto.get(item.produtoId) || 0) + Number(item.quantidade),
        );
      }
    }

    for (const [produtoId, quantidade] of totaisPorProduto.entries()) {
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: estoqueCentral.id, produtoId },
        transaction,
      });
      const disponivel = Number(estoque?.quantidade || 0);
      if (disponivel < quantidade) {
        const produto = await Produto.findByPk(produtoId, { transaction });
        await transaction.rollback();
        return res.status(400).json({
          error: `Estoque insuficiente no Depósito Principal para ${
            produto?.nome || "o produto"
          }. Disponível: ${disponivel}, solicitado: ${quantidade}.`,
        });
      }
    }

    // A loja do envio vira visita na agenda de quem leva (se ainda não for)
    const visita = entregador
      ? await garantirVisita({
          usuarioId: entregador.id,
          lojaId: lojaDestinoId,
          data: dataEntrega,
          criadoPor: req.usuario,
          transaction,
        })
      : null;

    const envio = await Envio.create(
      {
        lojaDestinoId,
        separadoPorId: req.usuario.id,
        transportadorId: transportadorId || null,
        tarefaId: visita ? visita.id : null,
        observacao: observacao || null,
      },
      { transaction },
    );

    for (const lacre of lacres) {
      const lacreCriado = await Lacre.create(
        {
          envioId: envio.id,
          numero:
            String(lacre.numero || "").trim() || gerarNumeroLacreTemporario(),
        },
        { transaction },
      );

      await ItemLacre.bulkCreate(
        lacre.itens.map((item) => ({
          lacreId: lacreCriado.id,
          produtoId: item.produtoId,
          quantidade: Number(item.quantidade),
        })),
        { transaction },
      );
    }

    await transaction.commit();

    const envioCompleto = await Envio.findByPk(envio.id, {
      include: includeEnvio,
    });

    res.locals.entityId = envio.id;
    res.status(201).json(envioCompleto);
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao criar envio:", error);
    res.status(500).json({ error: "Erro ao criar envio" });
  }
};

export const despacharEnvio = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const lacresInformados = Array.isArray(req.body?.lacres)
      ? req.body.lacres
      : [];
    const numerosPorLacreId = new Map(
      lacresInformados.map((lacre) => [
        String(lacre.id),
        String(lacre.numero || "").trim(),
      ]),
    );

    const envio = await Envio.findByPk(req.params.id, {
      include: [
        {
          model: Lacre,
          as: "lacres",
          include: [{ model: ItemLacre, as: "itens" }],
        },
      ],
      transaction,
    });

    if (!envio) {
      await transaction.rollback();
      return res.status(404).json({ error: "Envio não encontrado" });
    }

    if (envio.despachadoEm) {
      await transaction.rollback();
      return res.status(400).json({ error: "Este envio já foi despachado" });
    }

    const numerosFinais = [];
    for (const lacre of envio.lacres) {
      const numeroInformado = numerosPorLacreId.get(String(lacre.id));
      const numeroFinal =
        numeroInformado ||
        (lacreTemNumeroTemporario(lacre.numero)
          ? ""
          : String(lacre.numero || "").trim());

      if (!numeroFinal) {
        await transaction.rollback();
        return res.status(400).json({
          error: "Informe o número físico de todos os lacres antes da retirada",
        });
      }

      numerosFinais.push({ id: lacre.id, numero: numeroFinal });
    }

    const numerosUnicos = new Set(numerosFinais.map((lacre) => lacre.numero));
    if (numerosUnicos.size !== numerosFinais.length) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Os números de lacre não podem se repetir no envio" });
    }

    const numeroExistente = await Lacre.findOne({
      where: {
        numero: [...numerosUnicos],
        id: { [Op.notIn]: numerosFinais.map((lacre) => lacre.id) },
      },
      transaction,
    });
    if (numeroExistente) {
      await transaction.rollback();
      return res.status(400).json({
        error: `O lacre ${numeroExistente.numero} já foi usado em outro envio`,
      });
    }

    for (const lacre of numerosFinais) {
      await Lacre.update(
        { numero: lacre.numero },
        { where: { id: lacre.id }, transaction },
      );
    }

    const totaisPorProduto = new Map();
    for (const lacre of envio.lacres) {
      for (const item of lacre.itens) {
        totaisPorProduto.set(
          item.produtoId,
          (totaisPorProduto.get(item.produtoId) || 0) + Number(item.quantidade),
        );
      }
    }

    const estoqueCentral = await obterOuCriarEstoqueCentral(transaction);

    for (const [produtoId, quantidade] of totaisPorProduto.entries()) {
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: estoqueCentral.id, produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      const disponivel = Number(estoque?.quantidade || 0);
      if (disponivel < quantidade) {
        const produto = await Produto.findByPk(produtoId, { transaction });
        await transaction.rollback();
        return res.status(400).json({
          error: `Estoque insuficiente no Depósito Principal para ${
            produto?.nome || "o produto"
          }. Disponível: ${disponivel}, solicitado: ${quantidade}.`,
        });
      }
    }

    for (const [produtoId, quantidade] of totaisPorProduto.entries()) {
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: estoqueCentral.id, produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      await estoque.update(
        { quantidade: Number(estoque.quantidade) - quantidade },
        { transaction },
      );
    }

    await Lacre.update(
      { status: "EM_TRANSITO" },
      { where: { envioId: envio.id, status: "SEPARADO" }, transaction },
    );

    await envio.update(
      { despachadoPorId: req.usuario.id, despachadoEm: new Date() },
      { transaction },
    );

    await transaction.commit();

    const envioAtualizado = await Envio.findByPk(envio.id, {
      include: includeEnvio,
    });

    res.json(envioAtualizado);
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao despachar envio:", error);
    res.status(500).json({ error: "Erro ao despachar envio" });
  }
};

// ---------------------------------------------------------------------------
// Editar e excluir envio (Admin/Dev ou quem ganhou a permissão) — 08/12/2026

// Editar: observação, transportador e número dos lacres que ainda não foram
// conferidos. Prêmios não mudam aqui (para isso: excluir e montar de novo).
export const editarEnvio = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const envio = await Envio.findByPk(req.params.id, {
      include: [{ model: Lacre, as: "lacres" }],
      transaction,
    });
    if (!envio) {
      await transaction.rollback();
      return res.status(404).json({ error: "Envio não encontrado" });
    }

    const mudancas = {};
    if (req.body.observacao !== undefined) {
      mudancas.observacao = String(req.body.observacao || "").trim() || null;
    }
    if (req.body.transportadorId !== undefined) {
      const transportadorId = req.body.transportadorId || null;
      if (transportadorId) {
        const transportador = await Transportador.findByPk(transportadorId, { transaction });
        if (!transportador) {
          await transaction.rollback();
          return res.status(400).json({ error: "Transportador não encontrado" });
        }
      }
      if (!transportadorId && !envio.tarefaId) {
        await transaction.rollback();
        return res.status(400).json({ error: "O envio precisa de alguém que leve: escolha o transportador." });
      }
      mudancas.transportadorId = transportadorId;
    }

    // Números dos lacres: [{ id, numero }]
    const numeros = Array.isArray(req.body.lacres) ? req.body.lacres : [];
    const porId = new Map(envio.lacres.map((lacre) => [String(lacre.id), lacre]));
    const trocas = [];
    for (const informado of numeros) {
      const lacre = porId.get(String(informado.id));
      const numero = String(informado.numero || "").trim();
      if (!lacre || !numero || numero === lacre.numero) continue;
      if (lacre.status === "CONFERIDO" && !temAcao(req.usuario, "envios.corrigirLacreConferido")) {
        await transaction.rollback();
        return res.status(400).json({ error: `O lacre ${lacre.numero} já foi conferido na loja: o número não muda mais.` });
      }
      trocas.push({ lacre, numero });
    }
    const novosNumeros = trocas.map((t) => t.numero);
    if (new Set(novosNumeros).size !== novosNumeros.length) {
      await transaction.rollback();
      return res.status(400).json({ error: "Os números de lacre não podem se repetir no envio" });
    }
    if (novosNumeros.length) {
      const usado = await Lacre.findOne({
        where: { numero: novosNumeros, id: { [Op.notIn]: trocas.map((t) => t.lacre.id) } },
        transaction,
      });
      if (usado) {
        await transaction.rollback();
        return res.status(400).json({ error: `O lacre ${usado.numero} já foi usado em outro envio` });
      }
    }

    for (const { lacre, numero } of trocas) await lacre.update({ numero }, { transaction });
    if (Object.keys(mudancas).length) await envio.update(mudancas, { transaction });
    await transaction.commit();

    res.locals.entityId = envio.id;
    res.json(await Envio.findByPk(envio.id, { include: includeEnvio }));
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao editar envio:", error);
    res.status(500).json({ error: "Erro ao editar envio" });
  }
};

// Excluir: desfaz o que o envio mexeu no estoque.
// - Já saiu do depósito: os prêmios voltam para o Depósito Principal.
// - Lacre já conferido: os prêmios saem do estoque da loja (se a loja já
//   usou, recusa e explica — nada é mudado).
// - A visita criada só para levar este envio (e que ninguém mexeu) sai da agenda.
export const excluirEnvio = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const envio = await Envio.findByPk(req.params.id, {
      include: [
        { model: Loja, as: "lojaDestino", attributes: ["id", "nome"] },
        { model: Lacre, as: "lacres", include: [{ model: ItemLacre, as: "itens" }] },
      ],
      transaction,
    });
    if (!envio) {
      await transaction.rollback();
      return res.status(404).json({ error: "Envio não encontrado" });
    }

    const somar = (mapa, itens) => {
      for (const item of itens) mapa.set(item.produtoId, (mapa.get(item.produtoId) || 0) + Number(item.quantidade));
      return mapa;
    };
    const voltaParaDeposito = envio.despachadoEm ? somar(new Map(), envio.lacres.flatMap((l) => l.itens)) : new Map();
    const saiDaLoja = somar(new Map(), envio.lacres.filter((l) => l.status === "CONFERIDO").flatMap((l) => l.itens));

    // Confere a loja antes de mexer em qualquer coisa
    const estoquesLoja = [];
    for (const [produtoId, quantidade] of saiDaLoja.entries()) {
      const estoque = await EstoqueLoja.findOne({
        where: { lojaId: envio.lojaDestinoId, produtoId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const naLoja = Number(estoque?.quantidade || 0);
      if (naLoja < quantidade) {
        const produto = await Produto.findByPk(produtoId, { attributes: ["nome"], transaction });
        await transaction.rollback();
        return res.status(400).json({
          error: `Não dá pra excluir: a loja ${envio.lojaDestino?.nome || ""} recebeu ${quantidade} ${produto?.nome || "prêmio(s)"} neste envio, mas só tem ${naLoja} (o resto já foi usado). Ajuste o estoque da loja antes.`,
        });
      }
      estoquesLoja.push({ estoque, quantidade });
    }

    for (const { estoque, quantidade } of estoquesLoja) {
      await estoque.update({ quantidade: Number(estoque.quantidade) - quantidade }, { transaction });
    }
    if (voltaParaDeposito.size) {
      const estoqueCentral = await obterOuCriarEstoqueCentral(transaction);
      for (const [produtoId, quantidade] of voltaParaDeposito.entries()) {
        const [estoque] = await EstoqueLoja.findOrCreate({
          where: { lojaId: estoqueCentral.id, produtoId },
          defaults: { quantidade: 0 },
          transaction,
        });
        await estoque.update({ quantidade: Number(estoque.quantidade || 0) + quantidade }, { transaction });
      }
    }

    // Visita criada só para este envio, sem ninguém ter mexido: sai junto
    let visitaApagada = false;
    if (envio.tarefaId) {
      const visita = await Tarefa.findByPk(envio.tarefaId, { transaction });
      const outros = await Envio.count({ where: { tarefaId: envio.tarefaId, id: { [Op.ne]: envio.id } }, transaction });
      const historico = visita?.historico || [];
      const intocada =
        visita &&
        ["PENDENTE", "ACEITA"].includes(visita.status) &&
        historico.length === 1 &&
        historico[0]?.detalhe === "Visita criada para levar um envio" &&
        !visita.visita?.chegadaEm;
      if (intocada && outros === 0) {
        await visita.destroy({ transaction });
        visitaApagada = true;
      }
    }

    await envio.destroy({ transaction });
    await transaction.commit();

    const feito = ["Envio excluído"];
    if (voltaParaDeposito.size) feito.push("os prêmios voltaram para o Depósito Principal");
    if (saiDaLoja.size) feito.push(`o que já tinha sido conferido saiu do estoque de ${envio.lojaDestino?.nome || "a loja"}`);
    if (visitaApagada) feito.push("a visita criada para levar o envio saiu da agenda");
    res.locals.entityId = req.params.id;
    res.json({ message: feito.join("; ") + "." });
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao excluir envio:", error);
    res.status(500).json({ error: "Erro ao excluir envio" });
  }
};
