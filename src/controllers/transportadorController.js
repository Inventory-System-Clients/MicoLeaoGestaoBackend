import { Op } from "sequelize";
import { Envio, Transportador } from "../models/index.js";

export const listarTransportadores = async (req, res) => {
  try {
    const transportadores = await Transportador.findAll({
      where: { ativo: true },
      order: [["nome", "ASC"]],
    });
    // ?comUso=true: diz quantos envios cada um já levou (tela de cadastro)
    if (req.query.comUso === "true") {
      const comUso = await Promise.all(
        transportadores.map(async (t) => ({
          ...t.toJSON(),
          envios: await Envio.count({ where: { transportadorId: t.id } }),
        })),
      );
      return res.json(comUso);
    }
    res.json(transportadores);
  } catch (error) {
    console.error("Erro ao listar transportadores:", error);
    res.status(500).json({ error: "Erro ao listar transportadores" });
  }
};

export const criarTransportador = async (req, res) => {
  try {
    const nome = String(req.body?.nome || "").trim();
    if (!nome) {
      return res.status(400).json({ error: "Nome do transportador é obrigatório" });
    }

    const existente = await Transportador.findOne({
      where: { nome },
    });
    if (existente) {
      if (!existente.ativo) {
        await existente.update({ ativo: true });
      }
      return res.status(200).json(existente);
    }

    const transportador = await Transportador.create({ nome });
    res.status(201).json(transportador);
  } catch (error) {
    console.error("Erro ao criar transportador:", error);
    res.status(500).json({ error: "Erro ao criar transportador" });
  }
};

export const atualizarTransportador = async (req, res) => {
  try {
    const transportador = await Transportador.findByPk(req.params.id);
    if (!transportador) {
      return res.status(404).json({ error: "Transportador não encontrado" });
    }

    const { nome, ativo } = req.body;
    if (nome !== undefined) {
      const novoNome = String(nome).trim();
      if (!novoNome) {
        return res.status(400).json({ error: "Nome do transportador é obrigatório" });
      }
      const repetido = await Transportador.findOne({
        where: { nome: novoNome, ativo: true, id: { [Op.ne]: transportador.id } },
      });
      if (repetido) {
        return res.status(400).json({ error: "Já existe um transportador com esse nome" });
      }
    }
    await transportador.update({
      nome: nome !== undefined ? String(nome).trim() : transportador.nome,
      ativo: ativo ?? transportador.ativo,
    });

    res.json(transportador);
  } catch (error) {
    console.error("Erro ao atualizar transportador:", error);
    res.status(500).json({ error: "Erro ao atualizar transportador" });
  }
};

// Excluir: sem envios, sai de vez. Com envios no histórico, só sai da lista
// (ativo = false) para os envios antigos continuarem mostrando quem levou.
export const excluirTransportador = async (req, res) => {
  try {
    const transportador = await Transportador.findByPk(req.params.id);
    if (!transportador) {
      return res.status(404).json({ error: "Transportador não encontrado" });
    }
    res.locals.entityId = transportador.id;

    const envios = await Envio.count({ where: { transportadorId: transportador.id } });
    if (envios > 0) {
      await transportador.update({ ativo: false });
      return res.json({
        permanentDelete: false,
        message: `${transportador.nome} saiu da lista. Os ${envios} envio(s) antigos continuam mostrando o nome dele.`,
      });
    }

    await transportador.destroy();
    res.json({ permanentDelete: true, message: `${transportador.nome} excluído.` });
  } catch (error) {
    console.error("Erro ao excluir transportador:", error);
    res.status(500).json({ error: "Erro ao excluir transportador" });
  }
};

export default {
  listarTransportadores,
  criarTransportador,
  atualizarTransportador,
  excluirTransportador,
};
