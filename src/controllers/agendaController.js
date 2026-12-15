// Agenda do dia (página de Rotas): as tarefas e compromissos de cada pessoa,
// dia a dia. Substitui as rotas (decisão de 07/12/2026, ver
// PLANO_AGENDA_DO_DIA.md). As tarefas em si são as de /api/tarefas (criar,
// aceitar, feito, mover); aqui fica a visão por pessoa/dia e as repetições.
import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Tarefa, TarefaRepeticao, Usuario, Loja } from "../models/index.js";
import {
  INCLUIR_TAREFA,
  formatarTarefas,
  filtroPeriodoTarefa,
  mexeNaAgendaDeTodos,
  sincronizarTarefasAutomaticas,
} from "./tarefaController.js";
import { ACOES_TAREFA, erroTarefa, hojeBrasilia, podeUsarRota } from "../services/tarefaAcoes.js";
import { temAcao, ehPerfilAcessoTotal, acoesDoPerfil } from "../permissoes/acessos.js";
import {
  gerarTarefasDaRepeticao,
  limparTarefasFuturas,
  sincronizarRepeticoes,
  textoDiasSemana,
} from "../services/agendaRepeticoes.js";
import { somarDias, diferencaDias } from "../services/agendaLigacoes.js";
import {
  detalhesDasVisitas,
  marcarChegada,
  desfazerChegada,
  marcarSaida,
} from "../services/agendaVisitas.js";
import { carroNaAgenda, retirarCarro, devolverCarro } from "../services/agendaCarro.js";
import { lerUrgencia } from "../utils/urgencia.js";

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
const HORA_VALIDA = /^([01]\d|2[0-3]):[0-5]\d$/;
// Na escolha de pessoa da agenda, quem trabalha na rua (faz visitas na
// agenda e não é de acesso total) vem primeiro
const trabalhaNaRua = (role) => !ehPerfilAcessoTotal(role) && acoesDoPerfil(role).includes("roteiros.executar");
const MAX_DIAS = 62;

const responder = (res, error, padrao) => {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(`${padrao}:`, error);
  return res.status(500).json({ error: padrao });
};

// Tarefas em que a pessoa está (principal ou no grupo)
const daPessoa = (usuarioId) => ({
  [Op.or]: [{ responsavelId: usuarioId }, { pessoasIds: { [Op.contains]: [String(usuarioId)] } }],
});

// GET /api/agenda?inicio=&fim=&usuarioId=  (usuarioId: id | "todos" | "sem")
// Sem usuarioId: a agenda de quem pediu.
export const verAgenda = async (req, res) => {
  try {
    await Promise.all([sincronizarTarefasAutomaticas(), sincronizarRepeticoes()]);
    const usuario = req.usuario;
    const hoje = hojeBrasilia();
    const inicio = DATA_VALIDA.test(req.query.inicio || "") ? req.query.inicio : hoje;
    let fim = DATA_VALIDA.test(req.query.fim || "") ? req.query.fim : somarDias(inicio, 6);
    if (fim < inicio) throw erroTarefa(400, "O fim não pode ser antes do início.");
    if (diferencaDias(inicio, fim) > MAX_DIAS) fim = somarDias(inicio, MAX_DIAS);

    const verTodos = mexeNaAgendaDeTodos(usuario);
    const alvo = req.query.usuarioId || String(usuario.id);
    if (alvo !== String(usuario.id) && !verTodos) {
      throw erroTarefa(403, "Você só pode ver a sua agenda.");
    }

    const where = { [Op.and]: [...filtroPeriodoTarefa(inicio, fim), { status: { [Op.ne]: "CANCELADA" } }] };
    if (alvo === "sem") {
      where[Op.and].push({ responsavelId: null });
      where[Op.and].push(sequelize.where(sequelize.fn("jsonb_array_length", sequelize.col("pessoas_ids")), 0));
    }
    else if (alvo !== "todos") where[Op.and].push(daPessoa(alvo));

    // Atrasadas de antes do período (ainda abertas) aparecem em "Atrasadas"
    const whereAtrasadas =
      inicio <= hoje
        ? {
            [Op.and]: [
              { status: { [Op.in]: ["PENDENTE", "ACEITA", "RECUSADA"] } },
              { [Op.or]: [{ dataFim: { [Op.lt]: inicio } }, { dataFim: null, data: { [Op.lt]: inicio } }] },
              ...(alvo === "todos" ? [] : alvo === "sem" ? [{ responsavelId: null }] : [daPessoa(alvo)]),
            ],
          }
        : null;

    const [tarefas, atrasadas, pessoas] = await Promise.all([
      Tarefa.findAll({
        where,
        include: INCLUIR_TAREFA,
        order: [["data", "ASC"], ["ordem", "ASC NULLS LAST"], ["hora", "ASC NULLS LAST"], ["id", "ASC"]],
        limit: 2000,
      }),
      whereAtrasadas
        ? Tarefa.findAll({ where: whereAtrasadas, include: INCLUIR_TAREFA, order: [["data", "ASC"]], limit: 200 })
        : [],
      verTodos
        ? Usuario.findAll({ where: { ativo: true }, attributes: ["id", "nome", "role"], order: [["nome", "ASC"]] })
        : [],
    ]);

    // Visitas: endereço, envios (lacres e prêmios), malotes e "está aqui"
    const detalhes = await detalhesDasVisitas([...tarefas, ...atrasadas], usuario, { verTodos });
    // Carro da pessoa (só na agenda de uma pessoa)
    const pessoaUnica = !["todos", "sem"].includes(alvo);
    const carro = pessoaUnica ? await carroNaAgenda(alvo, inicio, fim) : null;
    const comDetalhes = (lista) =>
      lista.map((tarefa) => (detalhes.has(tarefa.id) ? { ...tarefa, visitaDetalhes: detalhes.get(tarefa.id) } : tarefa));

    res.json({
      inicio,
      fim,
      hoje,
      usuarioId: alvo,
      podeVerTodos: verTodos,
      // Na escolha de pessoa, quem trabalha na rua vem primeiro
      pessoas: pessoas
        .map((p) => p.toJSON())
        .sort((a, b) => Number(trabalhaNaRua(b.role)) - Number(trabalhaNaRua(a.role))),
      carro,
      // Só a própria pessoa retira/devolve (o carro fica no nome dela)
      podeUsarCarro: alvo === String(usuario.id),
      tarefas: comDetalhes(await formatarTarefas(tarefas, usuario)),
      atrasadas: comDetalhes(await formatarTarefas(atrasadas, usuario)),
    });
  } catch (error) {
    responder(res, error, "Erro ao carregar a agenda");
  }
};

// GET /api/agenda/lojas?usuarioId=&inicio=&fim=
// Lojas das visitas da pessoa no período (sem as canceladas). Era "as lojas
// do roteiro": usado para dividir gasto variável e filtrar relatórios.
export const lojasDaAgenda = async (req, res) => {
  try {
    const usuario = req.usuario;
    const alvo = String(req.query.usuarioId || usuario.id);
    const podeOutros = mexeNaAgendaDeTodos(usuario) || temAcao(usuario, "gastosVariaveis.criar");
    if (alvo !== String(usuario.id) && !podeOutros) throw erroTarefa(403, "Você só pode ver a sua agenda.");
    const inicio = DATA_VALIDA.test(req.query.inicio || "") ? req.query.inicio : hojeBrasilia();
    const fim = DATA_VALIDA.test(req.query.fim || "") ? req.query.fim : inicio;
    if (fim < inicio) throw erroTarefa(400, "O fim não pode ser antes do início.");
    if (diferencaDias(inicio, fim) > 366) throw erroTarefa(400, "Escolha um período de até um ano.");
    const visitas = await Tarefa.findAll({
      where: {
        tipo: "VISITAR_LOJA",
        status: { [Op.ne]: "CANCELADA" },
        lojaId: { [Op.ne]: null },
        data: { [Op.between]: [inicio, fim] },
        ...daPessoa(alvo),
      },
      attributes: ["lojaId"],
      include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
    });
    const lojas = new Map();
    for (const visita of visitas) if (visita.loja) lojas.set(visita.loja.id, { id: visita.loja.id, nome: visita.loja.nome });
    res.json({ inicio, fim, usuarioId: alvo, lojas: [...lojas.values()].sort((a, b) => a.nome.localeCompare(b.nome)) });
  } catch (error) {
    responder(res, error, "Erro ao carregar as lojas da agenda");
  }
};

// ---------------- Tarefas que se repetem ----------------

const formatarRepeticao = (repeticao) => ({
  ...repeticao.toJSON(),
  diasTexto: textoDiasSemana(repeticao.diasSemana),
  tipoNome: ACOES_TAREFA[repeticao.tipo]?.nome || "Tarefa",
});

const lerRepeticao = async (body, usuario) => {
  const tipo = body.tipo || "LIVRE";
  // Repetição: tarefa livre, visita ou ida a um lugar (as ações mudam a
  // máquina/conta, não repetem)
  if (!["LIVRE", "VISITAR_LOJA", "IR_LOCAL"].includes(tipo)) {
    throw erroTarefa(400, "Só tarefa livre, visita ou ida a um lugar podem se repetir.");
  }
  const acao = ACOES_TAREFA[tipo];
  if (acao.rota && !podeUsarRota(usuario, acao.rota)) throw erroTarefa(403, `Você não tem acesso a "${acao.nome}".`);
  const preparada = await acao.preparar(body.dados || {});
  const titulo = String(body.titulo || "").trim() || preparada.titulo;
  if (!titulo) throw erroTarefa(400, "Escreva o que precisa ser feito.");

  const diasSemana = [...new Set((Array.isArray(body.diasSemana) ? body.diasSemana : []).map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort();
  if (!diasSemana.length) throw erroTarefa(400, "Escolha em que dias da semana ela se repete.");
  const dataInicio = DATA_VALIDA.test(body.dataInicio || "") ? body.dataInicio : hojeBrasilia();
  const dataFim = body.dataFim ? String(body.dataFim) : null;
  if (dataFim && (!DATA_VALIDA.test(dataFim) || dataFim < dataInicio)) {
    throw erroTarefa(400, "O último dia da repetição não pode ser antes do primeiro.");
  }
  const hora = String(body.hora || "").trim() || null;
  if (hora && !HORA_VALIDA.test(hora)) throw erroTarefa(400, "Horário inválido (use HH:MM).");

  const informados = Array.isArray(body.responsaveisIds)
    ? body.responsaveisIds
    : Array.isArray(body.pessoasIds) && body.pessoasIds.length
      ? body.pessoasIds
      : [body.responsavelId];
  const ids = [...new Set(informados.filter(Boolean).map(String))];
  if (!ids.length) throw erroTarefa(400, "Escolha de quem é a tarefa.");
  const pessoas = await Usuario.findAll({ where: { id: ids, ativo: true }, attributes: ["id"] });
  if (pessoas.length !== ids.length) throw erroTarefa(400, "Escolha pessoas ativas.");
  if (!mexeNaAgendaDeTodos(usuario) && ids.some((id) => id !== String(usuario.id))) {
    throw erroTarefa(403, "Você só pode criar repetição na sua agenda.");
  }

  return {
    titulo: titulo.slice(0, 200),
    descricao: String(body.descricao || "").trim() || null,
    tipo,
    dados: preparada.dados,
    lojaId: preparada.lojaId,
    responsavelId: ids[0],
    pessoasIds: ids,
    hora,
    urgencia: lerUrgencia(body.urgencia) || "BAIXA",
    diasSemana,
    dataInicio,
    dataFim,
  };
};

const podeMexerNaRepeticao = (repeticao, usuario) =>
  mexeNaAgendaDeTodos(usuario) ||
  String(repeticao.criadoPorId) === String(usuario.id) ||
  (repeticao.pessoasIds || []).map(String).includes(String(usuario.id));

// GET /api/agenda/repeticoes?usuarioId=
export const listarRepeticoes = async (req, res) => {
  try {
    const usuario = req.usuario;
    const alvo = req.query.usuarioId || String(usuario.id);
    if (alvo !== String(usuario.id) && !mexeNaAgendaDeTodos(usuario)) throw erroTarefa(403, "Você só pode ver as suas.");
    const where = { ativo: true };
    if (alvo !== "todos") where.pessoasIds = { [Op.contains]: [String(alvo)] };
    const repeticoes = await TarefaRepeticao.findAll({
      where,
      include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
      order: [["titulo", "ASC"]],
    });
    res.json(repeticoes.map(formatarRepeticao));
  } catch (error) {
    responder(res, error, "Erro ao listar repetições");
  }
};

export const criarRepeticao = async (req, res) => {
  try {
    const dados = await lerRepeticao(req.body || {}, req.usuario);
    const repeticao = await sequelize.transaction(async (transaction) => {
      const nova = await TarefaRepeticao.create({ ...dados, criadoPorId: req.usuario.id }, { transaction });
      await gerarTarefasDaRepeticao(nova, { transaction });
      return nova;
    });
    res.status(201).json(formatarRepeticao(repeticao));
  } catch (error) {
    responder(res, error, "Erro ao criar repetição");
  }
};

// Mudar a repetição refaz as tarefas futuras que ninguém mexeu
export const editarRepeticao = async (req, res) => {
  try {
    const repeticao = await TarefaRepeticao.findByPk(req.params.id);
    if (!repeticao || !repeticao.ativo) throw erroTarefa(404, "Repetição não encontrada.");
    if (!podeMexerNaRepeticao(repeticao, req.usuario)) throw erroTarefa(403, "Você não pode mudar esta repetição.");
    const dados = await lerRepeticao({ ...repeticao.toJSON(), ...req.body }, req.usuario);
    await sequelize.transaction(async (transaction) => {
      await repeticao.update(dados, { transaction });
      await limparTarefasFuturas(repeticao.id, { transaction });
      await gerarTarefasDaRepeticao(repeticao, { transaction });
    });
    res.json(formatarRepeticao(repeticao));
  } catch (error) {
    responder(res, error, "Erro ao mudar repetição");
  }
};

// Parar de repetir: as tarefas futuras que ninguém mexeu saem da agenda
export const pararRepeticao = async (req, res) => {
  try {
    const repeticao = await TarefaRepeticao.findByPk(req.params.id);
    if (!repeticao || !repeticao.ativo) throw erroTarefa(404, "Repetição não encontrada.");
    if (!podeMexerNaRepeticao(repeticao, req.usuario)) throw erroTarefa(403, "Você não pode parar esta repetição.");
    const apagadas = await sequelize.transaction(async (transaction) => {
      await repeticao.update({ ativo: false }, { transaction });
      return limparTarefasFuturas(repeticao.id, { transaction });
    });
    res.json({ ok: true, apagadas });
  } catch (error) {
    responder(res, error, "Erro ao parar repetição");
  }
};

// ---------------- Visita à loja: cheguei, saí, desfazer feito ----------------

// Visita de quem pede (ou de qualquer um, para a gestão)
const carregarVisita = async (req, transaction) => {
  const tarefa = await Tarefa.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!tarefa || tarefa.tipo !== "VISITAR_LOJA") throw erroTarefa(404, "Visita não encontrada.");
  const pessoas = [tarefa.responsavelId, ...(tarefa.pessoasIds || [])].filter(Boolean).map(String);
  if (!pessoas.includes(String(req.usuario.id)) && !mexeNaAgendaDeTodos(req.usuario)) {
    throw erroTarefa(403, "Essa visita não é sua.");
  }
  if (tarefa.status === "CANCELADA") throw erroTarefa(409, "Essa visita foi cancelada.");
  return tarefa;
};

const responderVisita = async (res, id, usuario) => {
  const tarefa = await Tarefa.findByPk(id, { include: INCLUIR_TAREFA });
  const [formatada] = await formatarTarefas([tarefa], usuario);
  const detalhes = await detalhesDasVisitas([tarefa], usuario, { verTodos: mexeNaAgendaDeTodos(usuario) });
  res.json({ ...formatada, visitaDetalhes: detalhes.get(tarefa.id) || null });
};

// PATCH /api/agenda/visitas/:id/chegada  { desfazer }
export const chegadaVisita = async (req, res) => {
  try {
    await sequelize.transaction(async (transaction) => {
      const tarefa = await carregarVisita(req, transaction);
      if (req.body?.desfazer) await desfazerChegada(tarefa, { usuario: req.usuario, transaction });
      else await marcarChegada(tarefa, { usuario: req.usuario, origem: "BOTAO", transaction });
    });
    await responderVisita(res, req.params.id, req.usuario);
  } catch (error) {
    responder(res, error, "Erro ao marcar a chegada");
  }
};

// PATCH /api/agenda/visitas/:id/saida  { desfazer }
export const saidaVisita = async (req, res) => {
  try {
    await sequelize.transaction(async (transaction) => {
      const tarefa = await carregarVisita(req, transaction);
      await marcarSaida(tarefa, { usuario: req.usuario, transaction, desfazer: Boolean(req.body?.desfazer) });
    });
    await responderVisita(res, req.params.id, req.usuario);
  } catch (error) {
    responder(res, error, "Erro ao marcar a saída");
  }
};

// PATCH /api/agenda/visitas/:id/reabrir — "Desfazer feito" (como na parada)
export const reabrirVisita = async (req, res) => {
  try {
    await sequelize.transaction(async (transaction) => {
      const tarefa = await carregarVisita(req, transaction);
      if (tarefa.status !== "FEITA") throw erroTarefa(409, "Essa visita não está feita.");
      await tarefa.update(
        {
          status: "ACEITA",
          feitaEm: null,
          feitaPorId: null,
          resultado: null,
          historico: [
            ...(tarefa.historico || []),
            { em: new Date().toISOString(), porId: req.usuario.id, porNome: req.usuario.nome, acao: "REABERTA", detalhe: "Desfez o feito" },
          ],
        },
        { transaction },
      );
    });
    await responderVisita(res, req.params.id, req.usuario);
  } catch (error) {
    responder(res, error, "Erro ao desfazer o feito");
  }
};

// ---------------- Carro do dia ----------------

// POST /api/agenda/carro/retirar { veiculoId, km, combustivel, limpeza, estado, modo, obs }
export const retirarCarroAgenda = async (req, res) => {
  try {
    const veiculo = await retirarCarro(req.usuario, req.body || {});
    res.status(201).json({ ok: true, veiculo: { id: veiculo.id, nome: veiculo.nome, km: veiculo.km } });
  } catch (error) {
    responder(res, error, "Erro ao pegar o veículo");
  }
};

// POST /api/agenda/carro/devolver { km, combustivel, limpeza, estado, obs }
export const devolverCarroAgenda = async (req, res) => {
  try {
    const { veiculo, kmRodado } = await devolverCarro(req.usuario, req.body || {});
    res.json({ ok: true, veiculo: { id: veiculo.id, nome: veiculo.nome, km: veiculo.km }, kmRodado });
  } catch (error) {
    responder(res, error, "Erro ao devolver o veículo");
  }
};
