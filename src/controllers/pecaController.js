import { temAcao, ehPerfilAcessoTotal } from "../permissoes/acessos.js";
import { sequelize } from "../database/connection.js";
import {
  EstoquePecaFuncionario,
  MovimentacaoPeca,
  Peca,
  Usuario,
} from "../models/index.js";
import {
  buscarNomeRepetido,
  chaveNome,
  mensagemNomeRepetido,
} from "../utils/nomeCadastro.js";

export const listarPecas = async (req, res) => {
  try {
    const { incluirInativas } = req.query;
    const where = {};

    if (incluirInativas !== "true") {
      where.ativo = true;
    }

    const pecas = await Peca.findAll({
      where,
      order: [["nome", "ASC"]],
    });

    res.json(pecas);
  } catch (error) {
    console.error("Erro ao listar peças:", error);
    res.status(500).json({ error: "Erro ao listar peças" });
  }
};

export const criarPeca = async (req, res) => {
  try {
    const {
      codigo,
      nome,
      descricao,
      unidade,
      quantidadeEstoque,
      estoqueMinimo,
      custoUnitario,
    } = req.body;

    if (!nome || !nome.trim()) {
      return res.status(400).json({ error: "Nome da peça é obrigatório" });
    }

    const nomeRepetido = await buscarNomeRepetido(Peca, nome);
    if (nomeRepetido) {
      return res
        .status(400)
        .json({ error: mensagemNomeRepetido("uma peça", nomeRepetido) });
    }

    if (codigo) {
      const existente = await Peca.findOne({ where: { codigo } });
      if (existente) {
        return res.status(400).json({ error: "Código de peça já existe" });
      }
    }

    const peca = await Peca.create({
      codigo: codigo || null,
      nome: nome.trim(),
      descricao: descricao || null,
      unidade: unidade || null,
      quantidadeEstoque: quantidadeEstoque || 0,
      estoqueMinimo: estoqueMinimo ?? 0,
      custoUnitario: custoUnitario ?? null,
    });

    res.locals.entityId = peca.id;
    res.status(201).json(peca);
  } catch (error) {
    console.error("Erro ao criar peça:", error);
    res.status(500).json({ error: "Erro ao criar peça" });
  }
};

export const atualizarPeca = async (req, res) => {
  try {
    const peca = await Peca.findByPk(req.params.id);

    if (!peca) {
      return res.status(404).json({ error: "Peça não encontrada" });
    }

    const {
      codigo,
      nome,
      descricao,
      unidade,
      quantidadeEstoque,
      estoqueMinimo,
      custoUnitario,
      ativo,
    } = req.body;

    if (nome !== undefined) {
      if (!nome || !nome.trim()) {
        return res.status(400).json({ error: "Nome da peça é obrigatório" });
      }
      // Só checa se o nome mudou de fato: duplicados antigos continuam editáveis
      if (chaveNome(nome) !== chaveNome(peca.nome)) {
        const nomeRepetido = await buscarNomeRepetido(Peca, nome, {
          ignorarId: peca.id,
        });
        if (nomeRepetido) {
          return res
            .status(400)
            .json({ error: mensagemNomeRepetido("uma peça", nomeRepetido) });
        }
      }
    }

    if (codigo && codigo !== peca.codigo) {
      const existente = await Peca.findOne({ where: { codigo } });
      if (existente) {
        return res.status(400).json({ error: "Código de peça já existe" });
      }
    }

    await peca.update({
      codigo: codigo ?? peca.codigo,
      nome: nome !== undefined ? nome.trim() : peca.nome,
      descricao: descricao ?? peca.descricao,
      unidade: unidade ?? peca.unidade,
      quantidadeEstoque: quantidadeEstoque ?? peca.quantidadeEstoque,
      estoqueMinimo: estoqueMinimo ?? peca.estoqueMinimo,
      custoUnitario: custoUnitario ?? peca.custoUnitario,
      ativo: ativo ?? peca.ativo,
    });

    res.locals.entityId = peca.id;
    res.json(peca);
  } catch (error) {
    console.error("Erro ao atualizar peça:", error);
    res.status(500).json({ error: "Erro ao atualizar peça" });
  }
};

// Excluir peça: sem uso, apaga de vez. Se foi usada/quebrada em manutenção
// ou está no carrinho de alguém, a 1ª chamada só avisa (409 com
// precisaConfirmar); confirmando (?forcar=1), a peça sai também dessas
// manutenções (fica anotado no histórico de cada uma) e dos carrinhos.
export const deletarPeca = async (req, res) => {
  const forcar = ["1", "true", "sim"].includes(String(req.query?.forcar || "").toLowerCase());
  let transaction = null;
  try {
    const peca = await Peca.findByPk(req.params.id);

    if (!peca) {
      return res.status(404).json({ error: "Peça não encontrada" });
    }

    const [[manutencoes], [carrinhos]] = await Promise.all([
      sequelize.query(
        `SELECT m.id, m.titulo FROM manutencoes m
          WHERE m.id IN (SELECT "manutencaoId" FROM manutencao_pecas WHERE "pecaId" = :id
                         UNION
                         SELECT "manutencaoId" FROM manutencao_pecas_quebradas WHERE "pecaId" = :id)
          ORDER BY m.titulo`,
        { replacements: { id: peca.id } },
      ),
      sequelize.query(
        `SELECT u.nome, e.quantidade FROM estoque_pecas_funcionario e
           LEFT JOIN usuarios u ON u.id = e."funcionarioId"
          WHERE e."pecaId" = :id AND e.quantidade > 0
          ORDER BY u.nome`,
        { replacements: { id: peca.id } },
      ),
    ]);

    const avisos = [];
    if (manutencoes.length > 0) {
      const nomes = manutencoes.slice(0, 5).map((m) => `"${m.titulo}"`).join(", ");
      avisos.push(
        `foi usada em ${manutencoes.length} manutenção(ões) (${nomes}${manutencoes.length > 5 ? "…" : ""}) e sai delas também`,
      );
    }
    if (carrinhos.length > 0) {
      avisos.push(
        `está no carrinho de ${carrinhos.map((c) => `${c.nome || "funcionário"} (${c.quantidade})`).join(", ")} e sai do carrinho`,
      );
    }

    if (avisos.length > 0 && !forcar) {
      return res.status(409).json({
        precisaConfirmar: true,
        error: `A peça "${peca.nome}" ${avisos.join("; ")}.`,
      });
    }

    transaction = await sequelize.transaction();
    if (manutencoes.length > 0) {
      const evento = {
        acao: "PECA_EXCLUIDA_CADASTRO",
        status: null,
        usuarioId: req.usuario?.id || null,
        usuarioNome: req.usuario?.nome || null,
        em: new Date().toISOString(),
        detalhe: `${peca.nome} foi excluída do cadastro de peças e saiu desta manutenção`,
      };
      await sequelize.query(
        `UPDATE manutencoes
            SET historico = COALESCE(historico, '[]'::jsonb) || jsonb_build_array(
                  jsonb_set(CAST(:evento AS jsonb), '{status}', to_jsonb(status)))
          WHERE id IN (:ids)`,
        { replacements: { evento: JSON.stringify(evento), ids: manutencoes.map((m) => m.id) }, transaction },
      );
      await sequelize.query(`DELETE FROM manutencao_pecas WHERE "pecaId" = :id`, {
        replacements: { id: peca.id },
        transaction,
      });
      await sequelize.query(`DELETE FROM manutencao_pecas_quebradas WHERE "pecaId" = :id`, {
        replacements: { id: peca.id },
        transaction,
      });
    }
    // Carrinho e envios saem junto (cascade no banco)
    await peca.destroy({ transaction });
    await transaction.commit();
    res.locals.entityId = req.params.id;
    return res.json({
      message: `Peça "${peca.nome}" excluída${avisos.length ? " (também das manutenções e carrinhos)" : ""}.`,
      permanentDelete: true,
      manutencoesAfetadas: manutencoes.length,
      carrinhosAfetados: carrinhos.length,
    });
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => {});
    console.error("Erro ao excluir peça:", error);
    if (error.name === "SequelizeForeignKeyConstraintError") {
      return res.status(400).json({
        error: "Essa peça tem registros ligados a ela e não pode ser apagada.",
      });
    }
    res.status(500).json({ error: "Erro ao excluir peça" });
  }
};

export const lancarQuantidadePeca = async (req, res) => {
  try {
    const { quantidade } = req.body;
    const quantidadeNumerica = Number(quantidade);

    if (!Number.isInteger(quantidadeNumerica) || quantidadeNumerica <= 0) {
      return res
        .status(400)
        .json({ error: "Informe uma quantidade válida (inteiro maior que zero)" });
    }

    const peca = await Peca.findByPk(req.params.id);
    if (!peca) {
      return res.status(404).json({ error: "Peça não encontrada" });
    }

    await peca.update({
      quantidadeEstoque: peca.quantidadeEstoque + quantidadeNumerica,
    });

    res.locals.entityId = peca.id;
    res.json(peca);
  } catch (error) {
    console.error("Erro ao lançar quantidade de peça:", error);
    res.status(500).json({ error: "Erro ao lançar quantidade de peça" });
  }
};

export const enviarPecaFuncionario = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { funcionarioId, quantidade, observacao } = req.body;
    const quantidadeNumerica = Number(quantidade);

    if (!funcionarioId) {
      await transaction.rollback();
      return res.status(400).json({ error: "Selecione o funcionário" });
    }

    if (!Number.isInteger(quantidadeNumerica) || quantidadeNumerica <= 0) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Informe uma quantidade válida (inteiro maior que zero)" });
    }

    const peca = await Peca.findByPk(req.params.id, { transaction });
    if (!peca || !peca.ativo) {
      await transaction.rollback();
      return res.status(404).json({ error: "Peça não encontrada" });
    }

    const funcionario = await Usuario.findOne({
      where: { id: funcionarioId, role: "FUNCIONARIO", ativo: true },
      transaction,
    });
    if (!funcionario) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Funcionário informado inválido ou inativo" });
    }

    if (peca.quantidadeEstoque < quantidadeNumerica) {
      await transaction.rollback();
      return res.status(400).json({
        error: `Estoque central insuficiente. Disponível: ${peca.quantidadeEstoque}, solicitado: ${quantidadeNumerica}.`,
      });
    }

    await peca.update(
      { quantidadeEstoque: peca.quantidadeEstoque - quantidadeNumerica },
      { transaction },
    );

    const [estoqueFuncionario] = await EstoquePecaFuncionario.findOrCreate({
      where: { funcionarioId, pecaId: peca.id },
      defaults: { quantidade: 0 },
      transaction,
    });

    await estoqueFuncionario.update(
      { quantidade: estoqueFuncionario.quantidade + quantidadeNumerica },
      { transaction },
    );

    const envio = await MovimentacaoPeca.create(
      {
        pecaId: peca.id,
        funcionarioId,
        quantidade: quantidadeNumerica,
        usuarioId: req.usuario.id,
        observacao: observacao || null,
      },
      { transaction },
    );

    await transaction.commit();

    const envioCompleto = await MovimentacaoPeca.findByPk(envio.id, {
      include: [
        { model: Peca, as: "peca", attributes: ["id", "nome", "unidade"] },
        { model: Usuario, as: "funcionario", attributes: ["id", "nome"] },
        { model: Usuario, as: "enviadoPor", attributes: ["id", "nome"] },
      ],
    });

    res.locals.entityId = envio.id;
    res.status(201).json(envioCompleto);
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao enviar peça para funcionário:", error);
    res.status(500).json({ error: "Erro ao enviar peça para funcionário" });
  }
};

export const devolverPecaFuncionario = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { quantidade, observacao } = req.body;
    const quantidadeNumerica = Number(quantidade);
    const funcionarioId = req.usuario.id;

    if (!temAcao(req.usuario, "pecas.carrinhoProprio")) {
      await transaction.rollback();
      return res.status(403).json({
        error: "Só quem tem carrinho de peças próprio pode devolver peça pelo carrinho",
      });
    }

    if (!Number.isInteger(quantidadeNumerica) || quantidadeNumerica <= 0) {
      await transaction.rollback();
      return res
        .status(400)
        .json({ error: "Informe uma quantidade valida (inteiro maior que zero)" });
    }

    const peca = await Peca.findByPk(req.params.id, { transaction });
    if (!peca || !peca.ativo) {
      await transaction.rollback();
      return res.status(404).json({ error: "Peca nao encontrada" });
    }

    const estoqueFuncionario = await EstoquePecaFuncionario.findOne({
      where: { funcionarioId, pecaId: peca.id },
      transaction,
    });

    if (!estoqueFuncionario || estoqueFuncionario.quantidade < quantidadeNumerica) {
      await transaction.rollback();
      return res.status(400).json({
        error: `Quantidade insuficiente no seu carrinho. Disponivel: ${
          estoqueFuncionario?.quantidade || 0
        }, solicitado: ${quantidadeNumerica}.`,
      });
    }

    await estoqueFuncionario.update(
      { quantidade: estoqueFuncionario.quantidade - quantidadeNumerica },
      { transaction },
    );

    await peca.update(
      { quantidadeEstoque: peca.quantidadeEstoque + quantidadeNumerica },
      { transaction },
    );

    const devolucao = await MovimentacaoPeca.create(
      {
        pecaId: peca.id,
        funcionarioId,
        quantidade: -quantidadeNumerica,
        usuarioId: funcionarioId,
        observacao: observacao || "Devolucao do funcionario",
      },
      { transaction },
    );

    await transaction.commit();

    const devolucaoCompleta = await MovimentacaoPeca.findByPk(devolucao.id, {
      include: [
        { model: Peca, as: "peca", attributes: ["id", "nome", "unidade"] },
        { model: Usuario, as: "funcionario", attributes: ["id", "nome"] },
        { model: Usuario, as: "enviadoPor", attributes: ["id", "nome"] },
      ],
    });

    res.locals.entityId = devolucao.id;
    res.status(201).json(devolucaoCompleta);
  } catch (error) {
    await transaction.rollback();
    console.error("Erro ao devolver peca:", error);
    res.status(500).json({ error: "Erro ao devolver peca" });
  }
};

export const listarEnviosPeca = async (req, res) => {
  try {
    const { pecaId, funcionarioId } = req.query;
    const where = {};

    if (pecaId) where.pecaId = pecaId;
    if (funcionarioId) where.funcionarioId = funcionarioId;

    const envios = await MovimentacaoPeca.findAll({
      where,
      include: [
        { model: Peca, as: "peca", attributes: ["id", "nome", "unidade"] },
        { model: Usuario, as: "funcionario", attributes: ["id", "nome"] },
        { model: Usuario, as: "enviadoPor", attributes: ["id", "nome"] },
      ],
      order: [["dataEnvio", "DESC"]],
    });

    res.json(envios);
  } catch (error) {
    console.error("Erro ao listar envios de peça:", error);
    res.status(500).json({ error: "Erro ao listar envios de peça" });
  }
};

export const listarEstoquePecasFuncionario = async (req, res) => {
  try {
    const where = {};

    if (temAcao(req.usuario, "pecas.carrinhoProprio") && !ehPerfilAcessoTotal(req.usuario.role)) {
      where.funcionarioId = req.usuario.id;
    } else if (req.query.funcionarioId) {
      where.funcionarioId = req.query.funcionarioId;
    }

    const estoques = await EstoquePecaFuncionario.findAll({
      where,
      include: [
        { model: Peca, as: "peca", attributes: ["id", "codigo", "nome", "unidade"] },
        { model: Usuario, as: "funcionario", attributes: ["id", "nome"] },
      ],
      order: [["updatedAt", "DESC"]],
    });

    res.json(estoques);
  } catch (error) {
    console.error("Erro ao listar estoque de peças por funcionário:", error);
    res
      .status(500)
      .json({ error: "Erro ao listar estoque de peças por funcionário" });
  }
};
