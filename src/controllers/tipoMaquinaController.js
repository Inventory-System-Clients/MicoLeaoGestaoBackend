import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Maquina, TipoMaquina } from "../models/index.js";

// Máquina guarda o tipo pelo nome (texto). Conta quantas usam cada tipo.
const contarMaquinasDoTipo = (nome, transaction) =>
  Maquina.count({ where: { tipo: nome }, transaction });

export const listarTiposMaquina = async (req, res) => {
  try {
    const { incluirInativos } = req.query;
    const where = {};

    if (incluirInativos !== "true") {
      where.ativo = true;
    }

    const tipos = await TipoMaquina.findAll({
      where,
      order: [["nome", "ASC"]],
    });

    // ?comUso=true: diz quantas máquinas usam cada tipo (tela de cadastro)
    if (req.query.comUso === "true") {
      const comUso = await Promise.all(
        tipos.map(async (tipo) => ({
          ...tipo.toJSON(),
          maquinas: await contarMaquinasDoTipo(tipo.nome),
        })),
      );
      // Tipos escritos nas máquinas (ativas) que não são nenhum do cadastro:
      // grafia diferente ou máquina sem tipo. Servem para conferir o padrão.
      const cadastrados = new Set(comUso.map((tipo) => tipo.nome));
      const usados = await Maquina.findAll({
        where: { ativo: true },
        attributes: ["tipo", [sequelize.fn("COUNT", sequelize.col("id")), "total"]],
        group: ["tipo"],
        raw: true,
      });
      const foraDoCadastro = usados
        .filter((linha) => !cadastrados.has(linha.tipo))
        .map((linha) => ({
          id: `fora:${linha.tipo ?? ""}`,
          nome: linha.tipo || "",
          maquinas: Number(linha.total) || 0,
          foraDoCadastro: true,
        }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      return res.json([...comUso, ...foraDoCadastro]);
    }

    res.json(tipos);
  } catch (error) {
    console.error("Erro ao listar tipos de máquina:", error);
    res.status(500).json({ error: "Erro ao listar tipos de máquina" });
  }
};

export const criarTipoMaquina = async (req, res) => {
  try {
    const { nome, capacidadePadrao } = req.body;

    if (!nome || !nome.trim()) {
      return res
        .status(400)
        .json({ error: "Nome do tipo de máquina é obrigatório" });
    }

    const existente = await TipoMaquina.findOne({
      where: { nome: nome.trim() },
    });
    if (existente) {
      return res
        .status(400)
        .json({ error: "Já existe um tipo de máquina com esse nome" });
    }

    const tipo = await TipoMaquina.create({
      nome: nome.trim(),
      capacidadePadrao:
        capacidadePadrao !== undefined &&
        capacidadePadrao !== null &&
        capacidadePadrao !== ""
          ? Number(capacidadePadrao)
          : 100,
    });

    res.locals.entityId = tipo.id;
    res.status(201).json(tipo);
  } catch (error) {
    console.error("Erro ao criar tipo de máquina:", error);
    res.status(500).json({ error: "Erro ao criar tipo de máquina" });
  }
};

export const atualizarTipoMaquina = async (req, res) => {
  try {
    const tipo = await TipoMaquina.findByPk(req.params.id);

    if (!tipo) {
      return res.status(404).json({ error: "Tipo de máquina não encontrado" });
    }

    const { nome, capacidadePadrao, ativo } = req.body;

    if (nome !== undefined && !String(nome).trim()) {
      return res
        .status(400)
        .json({ error: "Nome do tipo de máquina é obrigatório" });
    }

    if (nome && nome.trim() !== tipo.nome) {
      const existente = await TipoMaquina.findOne({
        where: { nome: nome.trim(), id: { [Op.ne]: tipo.id } },
      });
      if (existente) {
        return res
          .status(400)
          .json({ error: "Já existe um tipo de máquina com esse nome" });
      }
    }

    const nomeAntigo = tipo.nome;
    const nomeNovo = nome !== undefined ? nome.trim() : tipo.nome;
    const transaction = await sequelize.transaction();
    try {
      // Renomear o tipo muda também nas máquinas desse tipo
      if (nomeNovo !== nomeAntigo) {
        await Maquina.update(
          { tipo: nomeNovo },
          { where: { tipo: nomeAntigo }, transaction },
        );
      }
      await tipo.update(
        {
          nome: nomeNovo,
          capacidadePadrao:
            capacidadePadrao !== undefined &&
            capacidadePadrao !== null &&
            capacidadePadrao !== ""
              ? Number(capacidadePadrao)
              : tipo.capacidadePadrao,
          ativo: ativo ?? tipo.ativo,
        },
        { transaction },
      );
      await transaction.commit();
    } catch (erro) {
      await transaction.rollback();
      throw erro;
    }

    res.locals.entityId = tipo.id;
    res.json(tipo);
  } catch (error) {
    console.error("Erro ao atualizar tipo de máquina:", error);
    res.status(500).json({ error: "Erro ao atualizar tipo de máquina" });
  }
};

// Excluir: só tipo que nenhuma máquina usa. Em uso, a tela oferece
// desativar (some do cadastro de máquina, mas as máquinas continuam com ele).
export const deletarTipoMaquina = async (req, res) => {
  try {
    const tipo = await TipoMaquina.findByPk(req.params.id);

    if (!tipo) {
      return res.status(404).json({ error: "Tipo de máquina não encontrado" });
    }

    const emUso = await contarMaquinasDoTipo(tipo.nome);
    if (emUso > 0) {
      return res.status(400).json({
        error: `${emUso} máquina${emUso === 1 ? " usa" : "s usam"} o tipo "${tipo.nome}". Troque o tipo dessas máquinas antes de excluir, ou só desative o tipo.`,
      });
    }

    await tipo.destroy();
    res.locals.entityId = req.params.id;
    res.json({
      message: "Tipo de máquina excluído",
      permanentDelete: true,
    });
  } catch (error) {
    console.error("Erro ao excluir tipo de máquina:", error);
    res.status(500).json({ error: "Erro ao excluir tipo de máquina" });
  }
};

export default {
  listarTiposMaquina,
  criarTipoMaquina,
  atualizarTipoMaquina,
  deletarTipoMaquina,
};
