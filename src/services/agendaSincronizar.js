// Agenda do dia: mantém a tarefa igual à origem (malote, manutenção, projeto).
//
// Toda vez que a origem muda (criou, editou, mudou de status, excluiu), a tela
// dela chama sincronizar...(), que calcula como a tarefa deveria estar e
// acerta: cria, muda dia/pessoas/título, marca feita, reabre ou cancela. É
// idempotente: chamar duas vezes não muda nada. O caminho contrário (mover a
// tarefa muda a origem) fica em agendaLigacoes.js.
import { Op } from "sequelize";
import { Tarefa, Malote, Manutencao, ProjetoLoja, Loja } from "../models/index.js";
import { rotuloMalote } from "../utils/malote.js";

const ABERTAS = ["PENDENTE", "ACEITA", "RECUSADA"];
const dataBr = (data) => (data ? String(data).slice(0, 10).split("-").reverse().join("/") : "");
const diaBrasilia = (valor) =>
  valor ? new Date(new Date(valor).getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10) : null;

const entrada = (acao, detalhe) => ({
  em: new Date().toISOString(),
  porId: null,
  porNome: "Sistema",
  acao,
  detalhe: detalhe || null,
});

const mesmaLista = (a, b) => [...(a || [])].map(String).sort().join(",") === [...(b || [])].map(String).sort().join(",");

// desejada: null (não deveria ter tarefa aberta) ou
// { titulo, tipo, urgencia (opcional: vem da origem, ex. manutenção), data, lojaId, pessoasIds, dados, descricao, feita: { em, porId } | null, motivo,
//   esperaAceite (true: aberta fica PENDENTE mesmo com pessoa; o aceite é na origem) }
export const sincronizarTarefa = async (origem, desejada, { transaction } = {}) => {
  const tarefa = await Tarefa.findOne({
    where: { origem },
    order: [["id", "DESC"]],
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });

  if (!desejada) {
    if (tarefa && ABERTAS.includes(tarefa.status)) {
      await tarefa.update(
        { status: "CANCELADA", historico: [...(tarefa.historico || []), entrada("CANCELADA", "Saiu da origem")] },
        { transaction },
      );
    }
    return tarefa;
  }

  const pessoas = [...new Set((desejada.pessoasIds || []).filter(Boolean).map(String))];
  const statusAberto = pessoas.length && !desejada.esperaAceite ? "ACEITA" : "PENDENTE";

  if (!tarefa) {
    // Já feita lá na origem antes de existir tarefa: não precisa criar
    if (desejada.feita || !desejada.data) return null;
    return Tarefa.create(
      {
        titulo: desejada.titulo.slice(0, 200),
        descricao: desejada.descricao || null,
        tipo: desejada.tipo,
        dados: desejada.dados || {},
        data: desejada.data,
        lojaId: desejada.lojaId || null,
        ...(desejada.urgencia ? { urgencia: desejada.urgencia } : {}),
        responsavelId: pessoas[0] || null,
        pessoasIds: pessoas,
        status: statusAberto,
        aceitaEm: statusAberto === "ACEITA" ? new Date() : null,
        origem,
        automatica: true,
        historico: [entrada("CRIADA", desejada.motivo || "Criada pelo sistema")],
      },
      { transaction },
    );
  }

  const mudancas = {};
  const historico = [];
  if (!desejada.data) {
    // Sem dia (ex.: tiraram o prazo): sai da agenda
    if (ABERTAS.includes(tarefa.status)) {
      mudancas.status = "CANCELADA";
      historico.push(entrada("CANCELADA", "Ficou sem dia na origem"));
    }
  } else {
    // Tarefa já feita fica no dia em que estava
    if (tarefa.data !== desejada.data && tarefa.status !== "FEITA" && !desejada.feita) {
      historico.push(entrada("MOVIDA", `A data mudou na origem: ${dataBr(tarefa.data)} → ${dataBr(desejada.data)}`));
      mudancas.data = desejada.data;
    }
    if (tarefa.titulo !== desejada.titulo.slice(0, 200)) mudancas.titulo = desejada.titulo.slice(0, 200);
    if ((tarefa.lojaId || null) !== (desejada.lojaId || null)) mudancas.lojaId = desejada.lojaId || null;
    if (desejada.urgencia && tarefa.urgencia !== desejada.urgencia) mudancas.urgencia = desejada.urgencia;
    if (JSON.stringify(tarefa.dados || {}) !== JSON.stringify(desejada.dados || {})) mudancas.dados = desejada.dados || {};
    if (!mesmaLista(tarefa.pessoasIds, pessoas)) {
      mudancas.pessoasIds = pessoas;
      mudancas.responsavelId = pessoas[0] || null;
      historico.push(entrada("EDITADA", "As pessoas mudaram na origem"));
    }

    if (desejada.feita && tarefa.status !== "FEITA") {
      Object.assign(mudancas, {
        status: "FEITA",
        feitaEm: desejada.feita.em || new Date(),
        feitaPorId: desejada.feita.porId || null,
      });
      historico.push(entrada("FEITA", desejada.motivo || "Feito na origem"));
    } else if (!desejada.feita && !ABERTAS.includes(tarefa.status) && tarefa.status !== "EXECUTANDO") {
      // Desfeito na origem (ou voltou a valer): reabre
      Object.assign(mudancas, { status: statusAberto, feitaEm: null, feitaPorId: null, resultado: null });
      historico.push(entrada("REABERTA", desejada.motivo || "Voltou a ficar pendente na origem"));
    } else if (
      !desejada.feita &&
      ABERTAS.includes(tarefa.status) &&
      (mudancas.pessoasIds || (tarefa.status !== statusAberto && tarefa.status !== "RECUSADA"))
    ) {
      // Pessoas mudaram, ou aceitou/voltou a esperar aceite lá na origem
      if (tarefa.status !== statusAberto) {
        historico.push(entrada(statusAberto === "ACEITA" ? "ACEITA" : "EDITADA", desejada.motivo || null));
      }
      mudancas.status = statusAberto;
      mudancas.aceitaEm = statusAberto === "ACEITA" ? new Date() : null;
    }
  }

  if (!Object.keys(mudancas).length) return tarefa;
  if (historico.length) mudancas.historico = [...(tarefa.historico || []), ...historico];
  await tarefa.update(mudancas, { transaction });
  return tarefa;
};

// ---------------- Malote: recolher e contar ----------------

export const sincronizarTarefasDoMalote = async (maloteOuId, { transaction, excluido = false } = {}) => {
  const malote =
    typeof maloteOuId === "object" && maloteOuId
      ? maloteOuId
      : await Malote.findByPk(maloteOuId, { transaction });
  const id = malote?.id || maloteOuId;
  if (!malote || excluido) {
    // Malote excluído: as tarefas dele (recolher e contar) saem da agenda de
    // vez, até as já feitas — não sobra tarefa apontando pra malote que não existe.
    await Tarefa.destroy({
      where: { origem: { [Op.in]: [`MALOTE_RECOLHER:${id}`, `MALOTE_CONTAR:${id}`] } },
      transaction,
    });
    return;
  }
  const loja = malote.lojaId ? await Loja.findByPk(malote.lojaId, { attributes: ["nome"], transaction }) : null;
  const nomeLoja = loja?.nome || "loja";
  const recolhido = malote.status !== "AGUARDANDO_RECOLHIMENTO";
  const contado = ["CONTADO", "NO_REGISTRO"].includes(malote.status);

  await sincronizarTarefa(
    `MALOTE_RECOLHER:${malote.id}`,
    {
      titulo: `Recolher malote ${rotuloMalote(malote)} · ${nomeLoja}`,
      tipo: "MALOTE_RECOLHER",
      data: malote.dataRecolhimento,
      lojaId: malote.lojaId,
      pessoasIds: malote.recolhimentoIds,
      dados: { maloteId: malote.id },
      feita: recolhido ? { em: malote.recolhidoEm, porId: malote.recolhidoPorId } : null,
      motivo: recolhido ? "Malote recolhido" : "Malote para recolher",
    },
    { transaction },
  );
  await sincronizarTarefa(
    `MALOTE_CONTAR:${malote.id}`,
    {
      titulo: `Contar malote ${rotuloMalote(malote)} · ${nomeLoja}`,
      tipo: "MALOTE_CONTAR",
      data: malote.dataContagem,
      lojaId: malote.lojaId,
      pessoasIds: malote.contagemIds,
      dados: { maloteId: malote.id },
      feita: contado ? { em: malote.contadoEm, porId: malote.contadoPorId } : null,
      motivo: contado ? "Malote contado" : "Malote para contar",
    },
    { transaction },
  );
};

// ---------------- Manutenção ----------------
// Aceita: tarefa de quem aceitou, no dia previsto (ou no prazo; sem nenhum,
// no dia em que aceitou). Pendente mandada para pessoas, com prazo: tarefa
// delas no prazo (esperando aceite, que é feito na tela de Manutenção).
// Concluída/finalizada: feita. Outros status: sai da agenda.
export const diaDaManutencao = (manutencao) => {
  if (manutencao.status === "ACEITA" || ["CONCLUIDA", "FINALIZADA"].includes(manutencao.status)) {
    return manutencao.dataPrevista || manutencao.prazo || diaBrasilia(manutencao.aceitaEm);
  }
  return manutencao.prazo || null;
};

export const sincronizarTarefaDaManutencao = async (manutencaoOuId, { transaction } = {}) => {
  const manutencao =
    typeof manutencaoOuId === "object" && manutencaoOuId
      ? manutencaoOuId
      : await Manutencao.findByPk(manutencaoOuId, { transaction });
  if (!manutencao) return;
  const origem = `MANUTENCAO:${manutencao.id}`;
  const { status } = manutencao;

  let pessoas = [];
  if (manutencao.aceitaPorId) pessoas = [manutencao.aceitaPorId];
  else if (status === "PENDENTE") {
    pessoas = [...(manutencao.destinatariosIds || []), manutencao.destinatarioId].filter(Boolean);
  }

  const vale =
    (status === "ACEITA" && pessoas.length) ||
    (status === "PENDENTE" && pessoas.length && manutencao.prazo) ||
    ["CONCLUIDA", "FINALIZADA"].includes(status);
  if (!vale) return sincronizarTarefa(origem, null, { transaction });

  const loja = manutencao.lojaId ? await Loja.findByPk(manutencao.lojaId, { attributes: ["nome"], transaction }) : null;
  const feita = ["CONCLUIDA", "FINALIZADA"].includes(status);
  const tarefa = await sincronizarTarefa(
    origem,
    {
      titulo: `Manutenção: ${manutencao.titulo}${loja ? ` · ${loja.nome}` : ""}`,
      tipo: "MANUTENCAO",
      urgencia: manutencao.urgencia || "BAIXA",
      data: diaDaManutencao(manutencao),
      lojaId: manutencao.lojaId,
      pessoasIds: pessoas,
      dados: { manutencaoId: manutencao.id, maquinaId: manutencao.maquinaId || null, prazo: manutencao.prazo || null },
      feita: feita ? { em: manutencao.resolvidoEm || new Date(), porId: manutencao.resolvidoPorId || manutencao.aceitaPorId } : null,
      // Pendente (ninguém aceitou ainda): o aceite é na tela de Manutenção
      esperaAceite: status === "PENDENTE",
      motivo: feita ? "Manutenção concluída" : status === "ACEITA" ? "Manutenção aceita" : "Manutenção enviada",
    },
    { transaction },
  );
  return tarefa;
};

// ---------------- Projeto de loja: abertura prevista ----------------
export const sincronizarTarefaDoProjeto = async (projetoOuId, { transaction, excluido = false } = {}) => {
  const projeto =
    typeof projetoOuId === "object" && projetoOuId
      ? projetoOuId
      : await ProjetoLoja.findByPk(projetoOuId, { transaction });
  const id = projeto?.id || projetoOuId;
  const origem = `PROJETO:${id}`;
  if (!projeto || excluido || projeto.status === "CANCELADO" || !projeto.dataPrevisaoAbertura) {
    return sincronizarTarefa(origem, null, { transaction });
  }
  const feito = projeto.status === "CONCLUIDO";
  return sincronizarTarefa(
    origem,
    {
      titulo: `Abertura prevista: ${projeto.nome}`,
      tipo: "PROJETO_LOJA",
      data: projeto.dataPrevisaoAbertura,
      lojaId: projeto.lojaId || null,
      pessoasIds: projeto.criadoPorId ? [projeto.criadoPorId] : [],
      dados: { projetoId: projeto.id },
      feita: feito ? { em: projeto.updatedAt || new Date(), porId: null } : null,
      motivo: feito ? "Projeto concluído" : "Projeto de loja",
    },
    { transaction },
  );
};

// ---------------- Na subida: cria as tarefas do que já existe ----------------
// Só o que ainda está aberto (o que já foi feito não precisa de tarefa).
// Tarefas de malote cujo malote já foi excluído (antes a exclusão só
// cancelava as abertas; as feitas ficavam na agenda). Idempotente.
export const excluirTarefasDeMalotesExcluidos = async () => {
  const tarefas = await Tarefa.findAll({
    where: { origem: { [Op.or]: [{ [Op.like]: "MALOTE_RECOLHER:%" }, { [Op.like]: "MALOTE_CONTAR:%" }] } },
    attributes: ["id", "origem"],
  });
  if (!tarefas.length) return 0;
  const idDe = (t) => t.origem.split(":").slice(1).join(":");
  const existentes = await Malote.findAll({
    where: { id: [...new Set(tarefas.map(idDe))] },
    attributes: ["id"],
  });
  const vivos = new Set(existentes.map((m) => String(m.id)));
  const orfas = tarefas.filter((t) => !vivos.has(idDe(t))).map((t) => t.id);
  if (orfas.length) {
    await Tarefa.destroy({ where: { id: orfas } });
    console.log(`🗑️ Agenda: ${orfas.length} tarefa(s) de malote excluído removida(s)`);
  }
  return orfas.length;
};

export const sincronizarLigacoesExistentes = async () => {
  try {
    const [malotes, manutencoes, projetos] = await Promise.all([
      Malote.findAll({ where: { status: { [Op.in]: ["AGUARDANDO_RECOLHIMENTO", "RECOLHIDO"] } } }),
      Manutencao.findAll({ where: { status: { [Op.in]: ["PENDENTE", "ACEITA"] } } }),
      ProjetoLoja.findAll({
        where: { status: { [Op.in]: ["PLANEJAMENTO", "EM_ANDAMENTO"] }, dataPrevisaoAbertura: { [Op.ne]: null } },
      }),
    ]);
    for (const malote of malotes) await sincronizarTarefasDoMalote(malote);
    await excluirTarefasDeMalotesExcluidos();
    for (const manutencao of manutencoes) await sincronizarTarefaDaManutencao(manutencao);
    for (const projeto of projetos) await sincronizarTarefaDoProjeto(projeto);
  } catch (error) {
    console.error("Erro ao ligar malotes/manutenções/projetos à agenda:", error.message);
  }
};
