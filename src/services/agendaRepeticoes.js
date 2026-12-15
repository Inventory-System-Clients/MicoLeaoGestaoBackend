// Tarefas que se repetem (TarefaRepeticao): o sistema cria a tarefa de cada
// dia com DIAS_A_FRENTE de antecedência. Cada tarefa criada tem
// origem "REPETICAO:<id>:<dia>" (não nasce duas vezes, mesmo se for movida
// para outro dia ou cancelada).
import { Op } from "sequelize";
import { Tarefa, TarefaRepeticao } from "../models/index.js";
import { hojeBrasilia } from "./tarefaAcoes.js";
import { somarDias } from "./agendaLigacoes.js";

export const DIAS_A_FRENTE = 21;

const diaDaSemana = (data) => new Date(`${data}T12:00:00Z`).getUTCDay();

const historicoCriada = (repeticao) => [
  {
    em: new Date().toISOString(),
    porId: null,
    porNome: "Sistema",
    acao: "CRIADA",
    detalhe: `Tarefa que se repete (${textoDiasSemana(repeticao.diasSemana)})`,
  },
];

const NOMES_DIA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const textoDiasSemana = (dias) => {
  const lista = [...(dias || [])].map(Number).sort();
  if (lista.length === 7) return "todo dia";
  if (lista.join(",") === "1,2,3,4,5") return "seg a sex";
  if (lista.join(",") === "1,2,3,4,5,6") return "seg a sáb";
  return lista.map((d) => NOMES_DIA[d]).join(", ");
};

// Cria as tarefas que faltam (de hoje até DIAS_A_FRENTE). transaction opcional.
export const gerarTarefasDaRepeticao = async (repeticao, { transaction } = {}) => {
  if (!repeticao.ativo) return 0;
  const hoje = hojeBrasilia();
  const inicio = repeticao.dataInicio > hoje ? repeticao.dataInicio : hoje;
  const ultimo = somarDias(hoje, DIAS_A_FRENTE);
  const fim = repeticao.dataFim && repeticao.dataFim < ultimo ? repeticao.dataFim : ultimo;
  const dias = new Set((repeticao.diasSemana || []).map(Number));
  if (!dias.size || inicio > fim) return 0;

  const existentes = new Set(
    (
      await Tarefa.findAll({
        where: { repeticaoId: repeticao.id },
        attributes: ["origem"],
        transaction,
      })
    ).map((t) => t.origem),
  );

  const pessoas = (repeticao.pessoasIds || []).map(String);
  let criadas = 0;
  for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
    if (!dias.has(diaDaSemana(dia))) continue;
    const origem = `REPETICAO:${repeticao.id}:${dia}`;
    if (existentes.has(origem)) continue;
    // Já combinada com a pessoa quando a repetição foi criada: nasce aceita
    const comPessoa = pessoas.length > 0;
    await Tarefa.create(
      {
        titulo: repeticao.titulo,
        descricao: repeticao.descricao,
        tipo: repeticao.tipo,
        dados: repeticao.dados || {},
        data: dia,
        hora: repeticao.hora,
        urgencia: repeticao.urgencia || "BAIXA",
        lojaId: repeticao.lojaId,
        criadoPorId: repeticao.criadoPorId,
        responsavelId: repeticao.responsavelId || pessoas[0] || null,
        pessoasIds: pessoas,
        status: comPessoa ? "ACEITA" : "PENDENTE",
        aceitaEm: comPessoa ? new Date() : null,
        repeticaoId: repeticao.id,
        origem,
        historico: historicoCriada(repeticao),
      },
      { transaction },
    );
    criadas += 1;
  }
  return criadas;
};

// Mudou ou parou a repetição: apaga as tarefas futuras que ninguém mexeu
// (abertas, no dia original e sem histórico além da criação). As mexidas
// (movidas, aceitas à mão, com chegada...) ficam.
export const limparTarefasFuturas = async (repeticaoId, { transaction } = {}) => {
  const hoje = hojeBrasilia();
  const futuras = await Tarefa.findAll({
    where: {
      repeticaoId,
      data: { [Op.gte]: hoje },
      status: { [Op.in]: ["PENDENTE", "ACEITA"] },
    },
    transaction,
  });
  let apagadas = 0;
  for (const tarefa of futuras) {
    const diaOriginal = String(tarefa.origem || "").split(":")[2];
    const intocada =
      diaOriginal === tarefa.data &&
      !tarefa.visita?.chegadaEm &&
      (tarefa.historico || []).every((h) => h.acao === "CRIADA");
    if (!intocada) continue;
    await tarefa.destroy({ transaction });
    apagadas += 1;
  }
  return apagadas;
};

let ultima = 0;
export const sincronizarRepeticoes = async ({ forcar = false } = {}) => {
  if (!forcar && Date.now() - ultima < 10 * 60 * 1000) return;
  ultima = Date.now();
  try {
    const repeticoes = await TarefaRepeticao.findAll({ where: { ativo: true } });
    for (const repeticao of repeticoes) await gerarTarefasDaRepeticao(repeticao);
  } catch (error) {
    ultima = 0;
    console.error("Erro ao gerar tarefas que se repetem:", error.message);
  }
};
