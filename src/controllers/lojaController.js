import { QueryTypes } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  Loja,
  Maquina,
  UsuarioLoja,
  ExtintorLoja,
  Shopping,
  EstoqueLoja,
  Produto,
} from "../models/index.js";
import {
  STATUS_LOJA_EM_IMPLANTACAO,
  ehLojaDeProjetoEmImplantacao,
  whereSemLojaDeProjeto,
} from "../utils/lojaProjeto.js";
import { temAcao } from "../permissoes/acessos.js";

const NOMES_DEPOSITO_PRINCIPAL = ["deposito principal", "depósito principal"];
const ehDepositoPrincipal = (loja) =>
  NOMES_DEPOSITO_PRINCIPAL.includes(
    String(loja?.nome || "").trim().toLowerCase(),
  );

const VALOR_FICHA_PADRAO_DEFAULT = 2.5;

// Estoque emprestado (Loja.estoqueLojaId): um nível só
const validarEstoqueEmprestado = async ({ lojaId, estoqueLojaId }) => {
  if (!estoqueLojaId) return null;
  if (lojaId && estoqueLojaId === lojaId) return "A loja não pode usar o próprio estoque como emprestado";
  const dona = await Loja.findByPk(estoqueLojaId, { attributes: ["id", "nome", "estoqueLojaId"] });
  if (!dona) return "Loja do estoque não encontrada";
  if (dona.estoqueLojaId) return `"${dona.nome}" já usa o estoque de outra loja. Escolha a loja que tem o estoque de verdade.`;
  if (lojaId) {
    const usando = await Loja.count({ where: { estoqueLojaId: lojaId } });
    if (usando) return "Outras lojas usam o estoque desta. Ela não pode usar o estoque de outra.";
  }
  return null;
};

// Máquina avulsa: ponto de uma máquina só, solto no shopping
const TIPOS_PONTO = ["LOJA", "AVULSA"];
const validarTipoPonto = async ({ tipo, shoppingId, lojaId }) => {
  if (!TIPOS_PONTO.includes(tipo)) return "Tipo inválido (LOJA ou AVULSA)";
  if (tipo !== "AVULSA") return null;
  if (!shoppingId) return "Máquina avulsa precisa estar dentro de um shopping";
  if (lojaId) {
    const maquinas = await Maquina.count({ where: { lojaId, ativo: true } });
    if (maquinas > 1) {
      return `Este ponto tem ${maquinas} máquinas. Máquina avulsa tem uma máquina só: transfira as outras antes.`;
    }
  }
  return null;
};

const normalizarValorFichaPadrao = (valor) => {
  if (valor === undefined || valor === null || valor === "") {
    return { informado: false, valor: undefined };
  }

  const valorNormalizado = Number(
    typeof valor === "string" ? valor.replace(",", ".") : valor,
  );

  if (!Number.isFinite(valorNormalizado) || valorNormalizado <= 0) {
    return { informado: true, invalido: true };
  }

  return {
    informado: true,
    valor: Number(valorNormalizado.toFixed(2)),
  };
};

// US04 - Listar todas as lojas
// Visão das Lojas: estoque e últimas 50 movimentações de várias lojas numa
// chamada só (antes a tela fazia 2 pedidos por loja). ?ids=uuid1,uuid2,...
// Respeita os mesmos acessos das rotas antigas (estoque.ver / movimentacoes.ver).
export const dadosVisaoLojas = async (req, res) => {
  try {
    const ids = String(req.query.ids || "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
      .slice(0, 1000);
    const estoques = {};
    const movimentacoes = {};
    if (ids.length === 0) return res.json({ estoques, movimentacoes });

    if (temAcao(req.usuario, "estoque.ver")) {
      const itens = await EstoqueLoja.findAll({
        where: { lojaId: ids },
        include: [
          {
            model: Produto,
            as: "produto",
            attributes: ["id", "nome", "codigo", "emoji", "estoqueMinimo", "subcategoria"],
          },
        ],
        order: [["createdAt", "DESC"]],
      });
      for (const item of itens) {
        (estoques[item.lojaId] ||= []).push(item.toJSON());
      }
    }

    if (temAcao(req.usuario, "movimentacoes.ver")) {
      // Mesmo critério da listagem antiga: loja atual da máquina, mais recentes primeiro
      const linhas = await sequelize.query(
        `SELECT * FROM (
           SELECT m.id, m."maquinaId", m.sairam, m.fichas, m.contador_in AS "contadorIn",
                  m."dataColeta", m."createdAt", mq."lojaId",
                  ROW_NUMBER() OVER (PARTITION BY mq."lojaId" ORDER BY m."dataColeta" DESC) AS rn
             FROM movimentacoes m
             JOIN maquinas mq ON mq.id = m."maquinaId"
            WHERE mq."lojaId" IN (:ids)
         ) t
         WHERE rn <= 50
         ORDER BY "lojaId", "dataColeta" DESC`,
        { replacements: { ids }, type: QueryTypes.SELECT },
      );
      for (const { rn, ...mov } of linhas) {
        (movimentacoes[mov.lojaId] ||= []).push({
          ...mov,
          dataMovimentacao: mov.dataColeta || mov.createdAt || null,
        });
      }
    }

    res.json({ estoques, movimentacoes });
  } catch (error) {
    console.error("Erro ao carregar dados da visão das lojas:", error);
    res.status(500).json({ error: "Erro ao carregar dados da visão das lojas" });
  }
};

export const listarLojas = async (req, res) => {
  try {
    let lojas;

    // Quem tem "todas as lojas" (padrão: Admin, Dev e Chefe de Expedição)
    // vê todas; os demais, só as autorizadas no cadastro
    if (temAcao(req.usuario, "lojas.todas")) {
      lojas = await Loja.findAll({
        where: whereSemLojaDeProjeto,
        include: [
          {
            model: Maquina,
            as: "maquinas",
            attributes: ["id", "codigo", "nome", "tipo", "ativo"],
          },
          {
            model: ExtintorLoja,
            as: "extintores",
            attributes: ["id", "identificacao", "dataVencimento"],
          },
          { model: Shopping, as: "shopping", attributes: ["id", "nome"] },
        ],
        order: [["nome", "ASC"]],
      });
    } else {
      // Funcionário vê apenas lojas permitidas
      const permissoes = await UsuarioLoja.findAll({
        where: { usuarioId: req.usuario.id },
        include: [
          {
            model: Loja,
            include: [
              {
                model: Maquina,
                as: "maquinas",
                attributes: ["id", "codigo", "nome", "tipo", "ativo"],
              },
              {
                model: ExtintorLoja,
                as: "extintores",
                attributes: ["id", "identificacao", "dataVencimento"],
              },
              { model: Shopping, as: "shopping", attributes: ["id", "nome"] },
            ],
          },
        ],
      });

      lojas = permissoes
        .map((p) => p.Loja)
        .filter((loja) => loja && !ehLojaDeProjetoEmImplantacao(loja));
    }

    res.json(lojas);
  } catch (error) {
    console.error("Erro ao listar lojas:", error);
    res.status(500).json({ error: "Erro ao listar lojas" });
  }
};

// US04 - Obter loja por ID
export const obterLoja = async (req, res) => {
  try {
    const loja = await Loja.findByPk(req.params.id, {
      include: [
        {
          model: Maquina,
          as: "maquinas",
        },
        {
          model: ExtintorLoja,
          as: "extintores",
          attributes: ["id", "identificacao", "dataVencimento"],
        },
        { model: Shopping, as: "shopping", attributes: ["id", "nome"] },
      ],
    });

    if (!loja) {
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    res.json(loja);
  } catch (error) {
    console.error("Erro ao obter loja:", error);
    res.status(500).json({ error: "Erro ao obter loja" });
  }
};

// US04 - Criar loja
export const criarLoja = async (req, res) => {
  try {
    const {
      nome,
      endereco,
      cidade,
      estado,
      responsavel,
      telefone,
      statusOperacao,
      dataInicio,
      observacoes,
      dataFimContrato,
      diasAvisoContrato,
      valorFichaPadrao,
      projetoEmImplantacao,
      shoppingId,
      tipo = "LOJA",
      estoqueLojaId,
    } = req.body;

    if (!nome) {
      return res.status(400).json({ error: "Nome da loja é obrigatório" });
    }
    const erroTipo = await validarTipoPonto({ tipo, shoppingId });
    if (erroTipo) return res.status(400).json({ error: erroTipo });
    const erroEstoque = await validarEstoqueEmprestado({ estoqueLojaId });
    if (erroEstoque) return res.status(400).json({ error: erroEstoque });

    const valorFichaNormalizado = normalizarValorFichaPadrao(valorFichaPadrao);
    if (valorFichaNormalizado.invalido) {
      return res.status(400).json({
        error: "valorFichaPadrao deve ser um número maior que zero",
      });
    }

    const loja = await Loja.create({
      nome,
      endereco,
      cidade,
      estado,
      responsavel,
      telefone,
      statusOperacao: projetoEmImplantacao
        ? STATUS_LOJA_EM_IMPLANTACAO
        : statusOperacao || "ATIVA",
      dataInicio: dataInicio || null,
      observacoes: observacoes || null,
      shoppingId: shoppingId || null,
      tipo,
      estoqueLojaId: estoqueLojaId || null,
      dataFimContrato: dataFimContrato || null,
      diasAvisoContrato:
        diasAvisoContrato !== undefined && diasAvisoContrato !== null && diasAvisoContrato !== ""
          ? diasAvisoContrato
          : 60,
      valorFichaPadrao: valorFichaNormalizado.informado
        ? valorFichaNormalizado.valor
        : VALOR_FICHA_PADRAO_DEFAULT,
      // Loja nova de Projeto Loja nasce escondida até o projeto ser concluído
      ativo: projetoEmImplantacao
        ? false
        : statusOperacao
          ? statusOperacao !== "INATIVA"
          : true,
    });

    res.locals.entityId = loja.id;
    res.status(201).json(loja);
  } catch (error) {
    console.error("Erro ao criar loja:", error);
    res.status(500).json({ error: "Erro ao criar loja" });
  }
};

// US04 - Atualizar loja
export const atualizarLoja = async (req, res) => {
  try {
    const loja = await Loja.findByPk(req.params.id);

    if (!loja) {
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    const {
      nome,
      endereco,
      cidade,
      estado,
      responsavel,
      telefone,
      statusOperacao,
      dataInicio,
      observacoes,
      dataFimContrato,
      diasAvisoContrato,
      contratoAvisoAdiadoDias,
      ativo,
      valorFichaPadrao,
      shoppingId,
      tipo,
      estoqueLojaId,
    } = req.body;

    const tipoFinal = tipo ?? loja.tipo ?? "LOJA";
    const shoppingFinal = shoppingId !== undefined ? shoppingId || null : loja.shoppingId;
    const erroTipo = await validarTipoPonto({ tipo: tipoFinal, shoppingId: shoppingFinal, lojaId: loja.id });
    if (erroTipo) return res.status(400).json({ error: erroTipo });
    // "" volta a usar o estoque próprio; sem mandar, mantém
    const estoqueFinal = estoqueLojaId !== undefined ? estoqueLojaId || null : loja.estoqueLojaId;
    const erroEstoque = await validarEstoqueEmprestado({ lojaId: loja.id, estoqueLojaId: estoqueFinal });
    if (erroEstoque) return res.status(400).json({ error: erroEstoque });

    // Se a data de fim do contrato mudou (renovação), zera qualquer "adiar"
    // que tivesse sido configurado pro contrato anterior.
    const contratoMudou =
      dataFimContrato !== undefined &&
      String(dataFimContrato || "") !== String(loja.dataFimContrato || "");

    const valorFichaNormalizado = normalizarValorFichaPadrao(valorFichaPadrao);
    if (valorFichaNormalizado.invalido) {
      return res.status(400).json({
        error: "valorFichaPadrao deve ser um número maior que zero",
      });
    }

    if (ehDepositoPrincipal(loja)) {
      const tentandoRenomear = nome !== undefined && nome !== loja.nome;
      const ativoFinal =
        statusOperacao !== undefined
          ? statusOperacao !== "INATIVA"
          : ativo ?? loja.ativo;

      if (tentandoRenomear || !ativoFinal) {
        return res.status(400).json({
          error:
            "O Depósito Principal não pode ser renomeado nem desativado — é o estoque central do sistema.",
        });
      }
    }

    // Loja de projeto em implantação só vira ativa pelo "Concluir" do projeto
    const lojaDeProjeto = ehLojaDeProjetoEmImplantacao(loja);

    await loja.update({
      nome: nome ?? loja.nome,
      endereco: endereco ?? loja.endereco,
      cidade: cidade ?? loja.cidade,
      estado: estado ?? loja.estado,
      responsavel: responsavel ?? loja.responsavel,
      telefone: telefone ?? loja.telefone,
      statusOperacao: lojaDeProjeto
        ? loja.statusOperacao
        : statusOperacao ?? loja.statusOperacao,
      dataInicio: dataInicio ?? loja.dataInicio,
      observacoes: observacoes ?? loja.observacoes,
      // "" tira do shopping (loja de rua)
      shoppingId: shoppingFinal,
      tipo: tipoFinal,
      estoqueLojaId: estoqueFinal,
      // Vazio/null tira a data: contrato por prazo indeterminado
      dataFimContrato: dataFimContrato !== undefined ? dataFimContrato || null : loja.dataFimContrato,
      diasAvisoContrato: diasAvisoContrato ?? loja.diasAvisoContrato,
      contratoAvisoAdiadoDias: contratoMudou
        ? null
        : (contratoAvisoAdiadoDias ?? loja.contratoAvisoAdiadoDias),
      valorFichaPadrao: valorFichaNormalizado.informado
        ? valorFichaNormalizado.valor
        : loja.valorFichaPadrao,
      ativo: lojaDeProjeto
        ? false
        : statusOperacao !== undefined
          ? statusOperacao !== "INATIVA"
          : ativo ?? loja.ativo,
    });

    // Data do contrato mudou (ou saiu): acerta já o aviso "Renovar contrato"
    // na agenda, sem esperar a rodada de hora em hora
    if (contratoMudou) {
      import("./tarefaController.js")
        .then(({ sincronizarTarefasAutomaticas }) => sincronizarTarefasAutomaticas({ forcar: true }))
        .catch((erro) => console.error("Erro ao atualizar aviso de contrato:", erro.message));
    }

    res.json(loja);
  } catch (error) {
    console.error("Erro ao atualizar loja:", error);
    res.status(500).json({ error: "Erro ao atualizar loja" });
  }
};

// US04 - Deletar loja
export const deletarLoja = async (req, res) => {
  try {
    const loja = await Loja.findByPk(req.params.id);

    if (!loja) {
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    if (ehDepositoPrincipal(loja)) {
      return res.status(400).json({
        error:
          "O Depósito Principal não pode ser excluído nem desativado — é o estoque central do sistema.",
      });
    }

    // Verificar se já está inativa (segunda tentativa = hard delete)
    if (!loja.ativo) {
      // Hard delete - deletar permanentemente
      await Maquina.destroy({ where: { lojaId: loja.id } });
      await loja.destroy();
      return res.json({ message: "Loja deletada permanentemente" });
    }

    // Primeira tentativa: Soft delete (marcar como inativo)
    await loja.update({ ativo: false });
    res.json({ message: "Loja desativada com sucesso" });
  } catch (error) {
    console.error("Erro ao deletar loja:", error);
    res.status(500).json({ error: "Erro ao deletar loja" });
  }
};
