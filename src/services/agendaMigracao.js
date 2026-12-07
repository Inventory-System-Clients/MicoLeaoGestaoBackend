// Agenda do dia, etapa 6: as rotas abertas viram tarefas na agenda.
// Roda quando o servidor sobe (server.js). Pode rodar de novo sem duplicar:
// cada rota migrada fica FINALIZADA (vai para "Rotas antigas") e as visitas
// guardam de qual parada vieram (dados.roteiroItemId).
//
// Regras (decisão do usuário, 07/12/2026):
//   - rota com dia (agendada ou em andamento): cada loja vira uma visita
//     (VISITAR_LOJA) das pessoas da rota, na ordem das paradas. A anotação
//     (parada sem loja) vira tarefa livre. Parada já feita vira visita feita.
//     Os envios da rota ficam ligados à visita da loja deles.
//   - rota em andamento: as paradas que faltam vão para hoje. O carro
//     continua com a pessoa (a retirada já está no histórico do veículo) e
//     ela devolve pela agenda.
//   - rota "sem data" (lista antiga, sem dia): é apagada, como no "Excluir"
//     (os envios dela ficam sem rota).
import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Roteiro, RoteiroItem, RoteiroUsuario, Envio, Loja, Tarefa } from "../models/index.js";
import { hojeBrasilia } from "./tarefaAcoes.js";

const diaDe = (data) => new Date(new Date(data).getTime() - 3 * 3600000).toISOString().slice(0, 10);
const horaDe = (data) => new Date(new Date(data).getTime() - 3 * 3600000).toISOString().slice(11, 16);

const registro = (acao, detalhe) => ({
  em: new Date().toISOString(),
  porId: null,
  porNome: "Sistema",
  acao,
  detalhe,
});

const apagarRotaSemData = async (rota, transaction) => {
  const [envios] = await Envio.update({ roteiroId: null }, { where: { roteiroId: rota.id }, transaction });
  await RoteiroUsuario.destroy({ where: { roteiroId: rota.id }, transaction });
  await RoteiroItem.destroy({ where: { roteiroId: rota.id }, transaction });
  await rota.destroy({ transaction });
  return envios;
};

const migrarRotaComDia = async (rota, transaction) => {
  const hoje = hojeBrasilia();
  const vinculos = await RoteiroUsuario.findAll({ where: { roteiroId: rota.id }, attributes: ["usuarioId"], transaction });
  const pessoasIds = [...new Set([rota.usuarioId, ...vinculos.map((v) => v.usuarioId)].filter(Boolean).map(String))];
  const itens = await RoteiroItem.findAll({
    where: { roteiroId: rota.id },
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
    order: [["ordem", "ASC"]],
    transaction,
  });
  const emAndamento = rota.status === "EM_ANDAMENTO";
  // Dia das paradas que faltam: em andamento = hoje; agendada = o dia dela
  // (nunca antes de hoje)
  const diaDaRota = emAndamento || !rota.dataInicio ? hoje : diaDe(rota.dataInicio) < hoje ? hoje : diaDe(rota.dataInicio);
  const hora = !emAndamento && rota.dataInicio ? horaDe(rota.dataInicio) : null;

  let visitas = 0;
  let livres = 0;
  let enviosLigados = 0;
  let primeira = true;
  for (const [posicao, item] of itens.entries()) {
    const ehLoja = item.tipo === "LOJA" && item.lojaId;
    if (!ehLoja && !item.anotacao) continue;
    // Já migrada (servidor caiu no meio): não duplica
    const existente = await Tarefa.findOne({
      where: { dados: { [Op.contains]: { roteiroItemId: item.id } } },
      attributes: ["id"],
      transaction,
    });
    if (existente) continue;

    const feita = Boolean(item.concluido);
    const quandoFeita = item.concluidoEm || item.saidaEm || item.chegadaEm || null;
    const data = feita && quandoFeita ? diaDe(quandoFeita) : diaDaRota;
    const tarefa = await Tarefa.create(
      {
        titulo: ehLoja ? `Visitar ${item.loja?.nome || "loja"}` : String(item.anotacao).slice(0, 200),
        tipo: ehLoja ? "VISITAR_LOJA" : "LIVRE",
        dados: { ...(ehLoja ? { lojaId: item.lojaId } : {}), roteiroId: rota.id, roteiroItemId: item.id },
        data,
        lojaId: ehLoja ? item.lojaId : null,
        criadoPorId: rota.criadoPorId || null,
        responsavelId: pessoasIds[0] || null,
        pessoasIds,
        status: feita ? "FEITA" : pessoasIds.length ? "ACEITA" : "PENDENTE",
        aceitaEm: pessoasIds.length ? new Date() : null,
        feitaEm: feita ? quandoFeita || new Date() : null,
        ordem: posicao,
        hora: !feita && primeira ? hora : null,
        visita: ehLoja && (item.chegadaEm || item.saidaEm)
          ? { chegadaEm: item.chegadaEm, chegadaOrigem: item.chegadaOrigem || "BOTAO", saidaEm: item.saidaEm }
          : null,
        resultado: feita ? { mensagem: "Feita na rota antiga" } : null,
        historico: [registro("CRIADA", `Veio da rota "${rota.nome}"`), ...(feita ? [registro("FEITA", "Feita na rota antiga")] : [])],
      },
      { transaction },
    );
    if (!feita) primeira = false;
    if (ehLoja) {
      visitas += 1;
      const [ligados] = await Envio.update(
        { tarefaId: tarefa.id },
        { where: { roteiroId: rota.id, lojaDestinoId: item.lojaId, tarefaId: null }, transaction },
      );
      enviosLigados += ligados;
    } else {
      livres += 1;
    }
  }

  await rota.update(
    {
      status: "FINALIZADA",
      dataFim: new Date(),
      iniciadaEm: rota.iniciadaEm || null,
    },
    { transaction },
  );
  return { visitas, livres, enviosLigados };
};

export const migrarRotasParaAgenda = async () => {
  const abertas = await Roteiro.findAll({
    where: { status: { [Op.in]: ["AGENDADA", "EM_ANDAMENTO"] } },
    order: [["dataInicio", "ASC"]],
  });
  if (!abertas.length) return null;
  const resumo = { migradas: 0, apagadas: 0, visitas: 0, livres: 0, enviosLigados: 0, enviosSemRota: 0, erros: 0 };
  for (const aberta of abertas) {
    try {
      await sequelize.transaction(async (transaction) => {
        const rota = await Roteiro.findByPk(aberta.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!rota || !["AGENDADA", "EM_ANDAMENTO"].includes(rota.status)) return;
        if (!rota.dataInicio && rota.status === "AGENDADA") {
          console.log(`[agenda] Rota sem data apagada: "${rota.nome}" (${rota.id})`);
          resumo.enviosSemRota += await apagarRotaSemData(rota, transaction);
          resumo.apagadas += 1;
          return;
        }
        const feito = await migrarRotaComDia(rota, transaction);
        resumo.migradas += 1;
        resumo.visitas += feito.visitas;
        resumo.livres += feito.livres;
        resumo.enviosLigados += feito.enviosLigados;
        console.log(`[agenda] Rota "${rota.nome}" virou agenda: ${feito.visitas} visita(s), ${feito.livres} tarefa(s) livre(s).`);
      });
    } catch (error) {
      resumo.erros += 1;
      console.error(`[agenda] Erro ao migrar a rota ${aberta.id}:`, error.message);
    }
  }
  console.log("[agenda] Migração das rotas:", JSON.stringify(resumo));
  return resumo;
};
