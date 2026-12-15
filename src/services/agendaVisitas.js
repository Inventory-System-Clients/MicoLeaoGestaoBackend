// Agenda do dia: visita à loja (Tarefa tipo VISITAR_LOJA). Era a parada da
// rota. Guarda em tarefa.visita:
//   { chegadaEm, chegadaOrigem: BOTAO | MOVIMENTACAO | ENTREGA, saidaEm }
// Regras (iguais às da parada):
//   - chegar numa loja = saiu da loja em que a pessoa estava;
//   - a movimentação feita na loja marca a chegada;
//   - "Feito" sem ter marcado a chegada conta a chegada agora.
import { Op } from "sequelize";
import {
  Tarefa,
  Loja,
  Envio,
  Lacre,
  ItemLacre,
  Produto,
  Usuario,
  Malote,
} from "../models/index.js";
import { erroTarefa, hojeBrasilia } from "./tarefaAcoes.js";

const ABERTAS = ["PENDENTE", "ACEITA", "RECUSADA"];

const daPessoa = (usuarioId) => ({
  [Op.or]: [{ responsavelId: usuarioId }, { pessoasIds: { [Op.contains]: [String(usuarioId)] } }],
});

const entrada = (usuario, acao, detalhe) => ({
  em: new Date().toISOString(),
  porId: usuario?.id || null,
  porNome: usuario?.nome || "Sistema",
  acao,
  detalhe: detalhe || null,
});

// A pessoa estava em outra loja (chegou e não saiu): sai agora
export const fecharVisitaAberta = async (usuarioId, agora, { transaction, excetoId = null } = {}) => {
  // Só as dos últimos dias (a pessoa não fica numa loja por uma semana)
  const desde = new Date(Date.now() - 3 * 60 * 60 * 1000 - 3 * 86400000).toISOString().slice(0, 10);
  const abertas = await Tarefa.findAll({
    where: {
      tipo: "VISITAR_LOJA",
      data: { [Op.gte]: desde },
      ...daPessoa(usuarioId),
      ...(excetoId ? { id: { [Op.ne]: excetoId } } : {}),
    },
    transaction,
  });
  for (const tarefa of abertas) {
    if (!tarefa.visita?.chegadaEm || tarefa.visita?.saidaEm) continue;
    await tarefa.update({ visita: { ...tarefa.visita, saidaEm: agora.toISOString() } }, { transaction });
  }
};

export const marcarChegada = async (tarefa, { usuario, origem = "BOTAO", transaction, agora = new Date() } = {}) => {
  if (tarefa.tipo !== "VISITAR_LOJA") throw erroTarefa(400, "Essa tarefa não é uma visita.");
  if (!ABERTAS.includes(tarefa.status)) throw erroTarefa(409, "Essa visita já foi concluída.");
  if (tarefa.visita?.chegadaEm) throw erroTarefa(409, "A chegada nessa loja já foi marcada.");
  const pessoaId = usuario?.id || tarefa.responsavelId;
  if (pessoaId) await fecharVisitaAberta(pessoaId, agora, { transaction, excetoId: tarefa.id });
  await tarefa.update(
    {
      visita: { ...(tarefa.visita || {}), chegadaEm: agora.toISOString(), chegadaOrigem: origem, saidaEm: null },
      historico: [
        ...(tarefa.historico || []),
        entrada(usuario, "CHEGOU", origem === "MOVIMENTACAO" ? "Chegada marcada pela movimentação" : null),
      ],
    },
    { transaction },
  );
};

export const desfazerChegada = async (tarefa, { usuario, transaction } = {}) => {
  if (!ABERTAS.includes(tarefa.status)) throw erroTarefa(409, "Essa visita já foi concluída.");
  await tarefa.update(
    {
      visita: { ...(tarefa.visita || {}), chegadaEm: null, chegadaOrigem: null, saidaEm: null },
      historico: [...(tarefa.historico || []), entrada(usuario, "EDITADA", "Desfez a chegada")],
    },
    { transaction },
  );
};

export const marcarSaida = async (tarefa, { usuario, transaction, desfazer = false } = {}) => {
  if (tarefa.tipo !== "VISITAR_LOJA") throw erroTarefa(400, "Essa tarefa não é uma visita.");
  const visita = { ...(tarefa.visita || {}) };
  if (desfazer) {
    visita.saidaEm = null;
  } else {
    if (visita.saidaEm) throw erroTarefa(409, "A saída dessa loja já foi marcada.");
    const agora = new Date().toISOString();
    visita.saidaEm = agora;
    // Saiu sem marcar a chegada: conta as duas agora
    if (!visita.chegadaEm) {
      visita.chegadaEm = agora;
      visita.chegadaOrigem = "BOTAO";
    }
  }
  await tarefa.update(
    {
      visita,
      historico: [...(tarefa.historico || []), entrada(usuario, desfazer ? "EDITADA" : "SAIU", desfazer ? "Desfez a saída" : null)],
    },
    { transaction },
  );
};

// Visita aberta da pessoa nessa loja: a de hoje; senão, a atrasada mais recente
export const visitaAbertaNaLoja = async (usuarioId, lojaId, { transaction } = {}) => {
  const hoje = hojeBrasilia();
  return Tarefa.findOne({
    where: {
      tipo: "VISITAR_LOJA",
      lojaId,
      status: { [Op.in]: ["PENDENTE", "ACEITA"] },
      data: { [Op.lte]: hoje },
      ...daPessoa(usuarioId),
    },
    order: [["data", "DESC"], ["ordem", "ASC NULLS LAST"], ["id", "ASC"]],
    transaction,
  });
};

// Movimentação numa loja = chegou nela (se a pessoa tem visita aberta lá e
// ainda não tinha marcado a chegada)
export const marcarChegadaPelaMovimentacaoNaAgenda = async (usuarioId, lojaId) => {
  if (!usuarioId || !lojaId) return null;
  const tarefa = await visitaAbertaNaLoja(usuarioId, lojaId);
  if (!tarefa || tarefa.visita?.chegadaEm) return null;
  const usuario = await Usuario.findByPk(usuarioId, { attributes: ["id", "nome"] });
  await marcarChegada(tarefa, { usuario, origem: "MOVIMENTACAO" });
  return tarefa;
};

// Envio "com uma pessoa num dia": a visita dessa pessoa a essa loja nesse dia
// (aberta). Não tem: cria, já aceita (quem monta o envio coloca na agenda).
export const garantirVisita = async ({ usuarioId, lojaId, data, criadoPor, transaction }) => {
  const existente = await Tarefa.findOne({
    where: { tipo: "VISITAR_LOJA", lojaId, data, status: { [Op.in]: ABERTAS }, ...daPessoa(usuarioId) },
    order: [["id", "ASC"]],
    transaction,
  });
  if (existente) return existente;
  const loja = await Loja.findByPk(lojaId, { attributes: ["id", "nome"], transaction });
  return Tarefa.create(
    {
      titulo: `Visitar ${loja?.nome || "loja"}`,
      tipo: "VISITAR_LOJA",
      dados: { lojaId },
      data,
      lojaId,
      criadoPorId: criadoPor?.id || null,
      responsavelId: usuarioId,
      pessoasIds: [String(usuarioId)],
      status: "ACEITA",
      aceitaEm: new Date(),
      historico: [entrada(criadoPor, "CRIADA", "Visita criada para levar um envio")],
    },
    { transaction },
  );
};

// Detalhes que a visita mostra na agenda: endereço, envios (lacres e prêmios)
// e malotes para recolher na loja. Devolve Map(tarefaId -> detalhes).
export const detalhesDasVisitas = async (tarefas, usuario, { verTodos = false } = {}) => {
  const visitas = tarefas.filter((t) => t.tipo === "VISITAR_LOJA" && t.lojaId);
  if (!visitas.length) return new Map();
  const lojaIds = [...new Set(visitas.map((t) => t.lojaId))];
  const ids = visitas.map((t) => t.id);
  const ultimoDia = visitas.reduce((max, t) => (t.data > max ? t.data : max), visitas[0].data);

  const [lojas, envios, tarefasMalote] = await Promise.all([
    Loja.findAll({ where: { id: lojaIds }, attributes: ["id", "nome", "endereco", "cidade"] }),
    Envio.findAll({
      where: { tarefaId: ids },
      attributes: ["id", "tarefaId", "lojaDestinoId", "despachadoEm", "observacao"],
      include: [
        {
          model: Lacre,
          as: "lacres",
          attributes: ["id", "numero", "conferidoEm"],
          include: [
            {
              model: ItemLacre,
              as: "itens",
              attributes: ["id", "produtoId", "quantidade"],
              include: [{ model: Produto, as: "produto", attributes: ["id", "nome", "emoji", "subcategoria"] }],
            },
          ],
        },
      ],
    }),
    // Malotes: tarefas de recolher abertas nessas lojas até o último dia
    Tarefa.findAll({
      where: {
        tipo: "MALOTE_RECOLHER",
        lojaId: lojaIds,
        status: { [Op.in]: ["PENDENTE", "ACEITA"] },
        data: { [Op.lte]: ultimoDia },
        ...(verTodos ? {} : daPessoa(usuario.id)),
      },
      attributes: ["id", "lojaId", "data", "dados", "pessoasIds", "responsavelId", "status"],
    }),
  ]);
  const maloteIds = tarefasMalote.map((t) => t.dados?.maloteId).filter(Boolean);
  const malotes = maloteIds.length
    ? await Malote.findAll({ where: { id: maloteIds }, attributes: ["id", "numeroLacre", "numeroMalote"] })
    : [];
  const lacreDoMalote = new Map(malotes.map((m) => [m.id, m.numeroLacre]));
  const numeroDoMalote = new Map(malotes.map((m) => [m.id, m.numeroMalote]));
  const lojaPorId = new Map(lojas.map((l) => [l.id, l.toJSON()]));

  const detalhes = new Map();
  for (const visita of visitas) {
    const dosEnvios = envios.filter((e) => e.tarefaId === visita.id).map((e) => e.toJSON());
    // Prêmios somados de todos os lacres
    const premios = new Map();
    for (const envio of dosEnvios) {
      for (const lacre of envio.lacres || []) {
        for (const item of lacre.itens || []) {
          const atual = premios.get(item.produtoId) || {
            nome: item.produto?.nome || "Produto",
            emoji: item.produto?.emoji || "🎁",
            quantidade: 0,
          };
          atual.quantidade += Number(item.quantidade || 0);
          premios.set(item.produtoId, atual);
        }
      }
    }
    const souDaVisita = [visita.responsavelId, ...(visita.pessoasIds || [])].map(String).includes(String(usuario.id));
    detalhes.set(visita.id, {
      loja: lojaPorId.get(visita.lojaId) || null,
      envios: dosEnvios.map((e) => ({
        id: e.id,
        despachado: Boolean(e.despachadoEm),
        lacres: (e.lacres || []).map((l) => ({ id: l.id, numero: l.numero, conferido: Boolean(l.conferidoEm) })),
      })),
      premios: [...premios.values()].sort((a, b) => b.quantidade - a.quantidade),
      malotes: tarefasMalote
        .filter((t) => t.lojaId === visita.lojaId && t.data <= visita.data)
        .map((t) => ({
          tarefaId: t.id,
          maloteId: t.dados?.maloteId || null,
          numeroLacre: lacreDoMalote.get(t.dados?.maloteId) || "?",
          numeroMalote: numeroDoMalote.get(t.dados?.maloteId) || null,
          data: t.data,
          // Recolhe quem está no recolhimento (ou a gestão)
          podeRecolher:
            verTodos ||
            [t.responsavelId, ...(t.pessoasIds || [])].map(String).includes(String(usuario.id)),
        })),
      // Está nesta loja agora (chegou e não saiu)
      estaAqui: Boolean(visita.visita?.chegadaEm && !visita.visita?.saidaEm && visita.status !== "CANCELADA"),
      souDaVisita,
    });
  }
  return detalhes;
};
