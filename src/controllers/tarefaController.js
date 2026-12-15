import { Op } from "sequelize";
import {
  Tarefa,
  Campanha,
  Usuario,
  Loja,
  Maquina,
  ContaPagar,
  ExtintorLoja,
  Envio,
  Manutencao,
} from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";
import { sequelize } from "../database/connection.js";
import { ligacaoDaTarefa, moverTarefa } from "../services/agendaLigacoes.js";
import { sincronizarRepeticoes } from "../services/agendaRepeticoes.js";
import {
  ACOES_TAREFA,
  TIPOS_CRIAVEIS,
  erroTarefa,
  hojeBrasilia,
  podeUsarRota,
  tiposPermitidos,
} from "../services/tarefaAcoes.js";
import {
  diasAntecedenciaExtintor,
  diasAntecedenciaContrato,
} from "./relatorioController.js";
import { diaBrasilia } from "../utils/dataBrasilia.js";
import { lerUrgencia, NOME_URGENCIA, URGENCIA_PADRAO } from "../utils/urgencia.js";

// Tarefas (Análise > Tarefas). Cada um vê as que criou e as que são para ele;
// quem tem "tarefas.gerenciar" (Admin) vê todas, escolhe responsável das
// automáticas e pode marcar qualquer uma como feita.

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
const HORA_VALIDA = /^([01]\d|2[0-3]):[0-5]\d$/;
const ABERTAS = ["PENDENTE", "ACEITA", "RECUSADA"];
const USUARIO_ATTRS = ["id", "nome", "role"];

const incluir = [
  { model: Usuario, as: "criadoPor", attributes: USUARIO_ATTRS },
  { model: Usuario, as: "responsavel", attributes: USUARIO_ATTRS },
  { model: Usuario, as: "feitaPor", attributes: USUARIO_ATTRS },
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
];

export const ehGestorDeTarefas = (usuario) => temAcao(usuario, "tarefas.gerenciar");
// Mexe na agenda dos outros (página de Rotas): adicionar, mudar dia, ordem
export const mexeNaAgendaDeTodos = (usuario) =>
  ehGestorDeTarefas(usuario) || temAcao(usuario, "roteiros.verTodos");

// "HH:MM" ou vazio
const lerHora = (hora) => {
  if (hora === undefined) return undefined;
  const texto = String(hora || "").trim();
  if (!texto) return null;
  if (!HORA_VALIDA.test(texto)) throw erroTarefa(400, "Horário inválido (use HH:MM).");
  return texto;
};

const responder = (res, error, padrao) => {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(`${padrao}:`, error);
  return res.status(500).json({ error: padrao });
};

const registro = (usuario, acao, detalhe) => ({
  em: new Date().toISOString(),
  porId: usuario?.id || null,
  porNome: usuario?.nome || "Sistema",
  acao,
  detalhe: detalhe || null,
});

const comHistorico = (tarefa, ...entradas) => [...(tarefa.historico || []), ...entradas];

// Prazo da tarefa: o último dia do período (ou o dia, se for de um dia só)
export const prazoDaTarefa = (tarefa) => tarefa.dataFim || tarefa.data;

// Tarefas que caem (ao menos um dia) entre inicio e fim
export const filtroPeriodoTarefa = (inicio, fim) => {
  const condicoes = [];
  if (fim) condicoes.push({ data: { [Op.lte]: fim } });
  if (inicio) {
    condicoes.push({
      [Op.or]: [
        { dataFim: { [Op.gte]: inicio } },
        { dataFim: null, data: { [Op.gte]: inicio } },
      ],
    });
  }
  return condicoes;
};

const lerDataFim = (data, dataFim) => {
  if (!dataFim || dataFim === data) return null;
  if (!DATA_VALIDA.test(dataFim)) throw erroTarefa(400, "Escolha o último dia da tarefa.");
  if (dataFim < data) throw erroTarefa(400, "O último dia não pode ser antes do primeiro.");
  return dataFim;
};

const textoDias = (data, dataFim) => (dataFim ? `${dataBr(data)} a ${dataBr(dataFim)}` : dataBr(data));

// Pessoas da tarefa: lista (pessoasIds) + o principal, sem repetir
const pessoasDa = (json) =>
  [...new Set([json.responsavelId, ...(Array.isArray(json.pessoasIds) ? json.pessoasIds : [])].filter(Boolean).map(String))];

// Nomes das pessoas de várias tarefas de uma vez (para a lista/calendário)
export const nomesDasPessoas = async (tarefas) => {
  const ids = [...new Set(tarefas.flatMap((t) => pessoasDa(t.toJSON ? t.toJSON() : t)))];
  if (!ids.length) return new Map();
  const usuarios = await Usuario.findAll({ where: { id: ids }, attributes: USUARIO_ATTRS });
  return new Map(usuarios.map((u) => [String(u.id), u.toJSON()]));
};

// Excluir tarefa: só Admin/Dev (ou quem ganhou "tarefas.excluir"). Não exclui
// o que voltaria sozinho ou o que excluir não desfaz (ver motivoParaNaoExcluir).
const podeExcluirTarefas = (usuario) => temAcao(usuario, "tarefas.excluir");
// Tipos cujo "Feito" já mexeu em outra coisa (máquina, conta, extintor, loja)
const TIPOS_COM_EFEITO = ["TRANSFERIR_MAQUINA", "STATUS_MAQUINA", "PRECO_MAQUINA", "PAGAR_CONTA", "TROCAR_EXTINTOR", "RENOVAR_CONTRATO"];
const motivoParaNaoExcluir = (json, ligacao) => {
  if (ligacao.controladaPelaOrigem) {
    return `Esta tarefa é de ${ligacao.origemNome || "outro lugar"}: exclua ou cancele por lá.`;
  }
  if (json.automatica) {
    return "Tarefa automática (extintor/contrato): ela voltaria sozinha. Use Cancelar ou resolva o extintor/contrato.";
  }
  if (json.repeticaoId) {
    return "Este dia faz parte de uma tarefa que se repete: ele voltaria sozinho. Use Cancelar neste dia ou mude a repetição.";
  }
  if (json.status === "FEITA" && TIPOS_COM_EFEITO.includes(json.tipo)) {
    return `Esta tarefa já foi feita e mudou outra coisa (${json.resultado?.mensagem || "a ação dela"}). Excluir não desfaz isso.`;
  }
  return null;
};

const formatar = (tarefa, usuario, nomes = null) => {
  const json = tarefa.toJSON();
  const gestor = ehGestorDeTarefas(usuario);
  const pessoasIds = pessoasDa(json);
  const souResponsavel = pessoasIds.includes(String(usuario.id));
  const souCriador = json.criadoPorId === usuario.id;
  const semResponsavel = pessoasIds.length === 0;
  const acao = ACOES_TAREFA[json.tipo] || ACOES_TAREFA.LIVRE;
  const ligacao = ligacaoDaTarefa(json);
  // Ligada a malote/manutenção/projeto: título, pessoas e cancelar são lá;
  // manutenção e projeto também aceitam e concluem lá
  const livre = !ligacao.controladaPelaOrigem;
  const naAgenda = !ligacao.soNaOrigem;
  return {
    ...json,
    pessoasIds,
    pessoas: nomes
      ? pessoasIds.map((id) => nomes.get(id)).filter(Boolean)
      : json.responsavel
        ? [json.responsavel]
        : [],
    codigo: tarefa.codigo,
    tipoNome: acao.nome,
    pedeNoFeito: acao.pedeNoFeito || null,
    atrasada: ABERTAS.includes(json.status) && prazoDaTarefa(json) < hojeBrasilia(),
    // De onde vem (malote, manutenção...) e o que muda ao mover
    ...ligacao,
    pode: {
      // Mudar de dia / de ordem: quem é da tarefa, quem criou ou a gestão
      mover:
        ABERTAS.includes(json.status) &&
        (souResponsavel || souCriador || gestor || mexeNaAgendaDeTodos(usuario)),
      // Sem responsável: quem criou (ou o admin) pega para si
      aceitar:
        naAgenda && json.status === "PENDENTE" && (souResponsavel || (semResponsavel && (gestor || souCriador))),
      // Em grupo não tem recusar: a tarefa segue com as outras pessoas
      recusar: livre && ["PENDENTE", "ACEITA"].includes(json.status) && souResponsavel && pessoasIds.length === 1,
      feito:
        naAgenda &&
        ((json.status === "ACEITA" && souResponsavel) ||
          (semResponsavel && souCriador && json.status === "PENDENTE") ||
          (gestor && ["PENDENTE", "ACEITA", "RECUSADA"].includes(json.status))),
      // Feita/cancelada: Admin/Dev (ou "tarefas.editarFechada") corrige só o texto
      editar:
        livre &&
        (ABERTAS.includes(json.status)
          ? souCriador || gestor
          : temAcao(usuario, "tarefas.editarFechada")),
      cancelar: livre && ABERTAS.includes(json.status) && (souCriador || gestor),
      // Urgência (verde/amarelo/vermelho): quem criou ou a gestão, enquanto
      // aberta. Vale também para a ligada à origem (na manutenção, muda lá também)
      urgencia: ABERTAS.includes(json.status) && (souCriador || gestor || mexeNaAgendaDeTodos(usuario)),
      excluir: podeExcluirTarefas(usuario) && !motivoParaNaoExcluir(json, ligacao),
    },
  };
};

const formatarUma = async (tarefa, usuario) => formatar(tarefa, usuario, await nomesDasPessoas([tarefa]));
// Várias de uma vez (agenda)
export const formatarTarefas = async (tarefas, usuario) => {
  const nomes = await nomesDasPessoas(tarefas);
  return tarefas.map((tarefa) => formatar(tarefa, usuario, nomes));
};
export const INCLUIR_TAREFA = incluir;

const buscarResponsavel = async (responsavelId) => {
  if (!responsavelId) return null;
  const usuario = await Usuario.findByPk(responsavelId, { attributes: ["id", "nome", "ativo"] });
  if (!usuario || !usuario.ativo) throw erroTarefa(400, "Escolha um responsável ativo.");
  return usuario;
};

// body.responsaveisIds (várias pessoas) ou body.responsavelId (uma, como antes).
// undefined = não mandou (mantém). [] = ninguém em especial.
const lerPessoas = async (body) => {
  let ids;
  if (Array.isArray(body.responsaveisIds)) ids = body.responsaveisIds;
  else if (body.responsavelId !== undefined) ids = body.responsavelId ? [body.responsavelId] : [];
  else return undefined;
  ids = [...new Set(ids.filter(Boolean).map(String))];
  if (!ids.length) return [];
  const usuarios = await Usuario.findAll({ where: { id: ids }, attributes: ["id", "nome", "ativo"] });
  if (usuarios.length !== ids.length || usuarios.some((u) => !u.ativo)) {
    throw erroTarefa(400, "Escolha pessoas ativas.");
  }
  const porId = new Map(usuarios.map((u) => [String(u.id), u]));
  return ids.map((id) => porId.get(id));
};
const nomesJuntos = (pessoas) => pessoas.map((p) => p.nome).join(", ");

const carregarTarefa = async (id) => {
  const tarefa = await Tarefa.findByPk(id, { include: incluir });
  if (!tarefa) throw erroTarefa(404, "Tarefa não encontrada.");
  return tarefa;
};

// ---------------------------------------------------------------------------
// Tarefas automáticas: extintor e contrato vencendo viram tarefa, no mesmo
// prazo do alerta (extintor: diasAntecedenciaExtintor(); contrato: os dias de
// aviso da loja). Aparecem no calendário no dia do vencimento, sem
// responsável: o admin escolhe quem faz. Se a data mudar no cadastro (ou o
// extintor sair), a tarefa aberta é cancelada e nasce outra se precisar.
// ---------------------------------------------------------------------------
const somarDias = (data, dias) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const dataBr = (data) => String(data).slice(0, 10).split("-").reverse().join("/");

let ultimaSincronizacao = 0;

export const sincronizarTarefasAutomaticas = async ({ forcar = false } = {}) => {
  if (!forcar && Date.now() - ultimaSincronizacao < 5 * 60 * 1000) return;
  ultimaSincronizacao = Date.now();
  const hoje = hojeBrasilia();

  try {
    const desejadas = new Map(); // origem -> dados da tarefa

    const extintores = await ExtintorLoja.findAll({
      include: [{ model: Loja, as: "loja", where: { ativo: true }, attributes: ["id", "nome"] }],
    });
    const limiteExtintor = somarDias(hoje, diasAntecedenciaExtintor());
    for (const extintor of extintores) {
      if (extintor.dataVencimento > limiteExtintor) continue;
      const nome = extintor.identificacao || extintor.numero;
      desejadas.set(`EXTINTOR:${extintor.id}:${extintor.dataVencimento}`, {
        tipo: "TROCAR_EXTINTOR",
        titulo: `Trocar extintor${nome ? ` (${nome})` : ""} · ${extintor.loja.nome} · vence ${dataBr(extintor.dataVencimento)}`,
        data: extintor.dataVencimento,
        lojaId: extintor.lojaId,
        dados: { extintorId: extintor.id },
      });
    }

    const lojas = await Loja.findAll({
      where: { ativo: true, dataFimContrato: { [Op.ne]: null } },
      attributes: ["id", "nome", "dataFimContrato", "diasAvisoContrato", "contratoAvisoAdiadoDias"],
    });
    for (const loja of lojas) {
      const diasAviso =
        loja.contratoAvisoAdiadoDias ?? loja.diasAvisoContrato ?? diasAntecedenciaContrato();
      if (loja.dataFimContrato > somarDias(hoje, diasAviso)) continue;
      desejadas.set(`CONTRATO:${loja.id}:${loja.dataFimContrato}`, {
        tipo: "RENOVAR_CONTRATO",
        titulo: `Renovar contrato · ${loja.nome} · vence ${dataBr(loja.dataFimContrato)}`,
        data: loja.dataFimContrato,
        lojaId: loja.id,
        dados: { lojaId: loja.id },
      });
    }

    // Só as tarefas deste aviso (extintor e contrato). As de malote,
    // manutenção e projeto também são automáticas, mas são da agenda
    // (agendaSincronizar): antes entravam aqui e, abertas, eram canceladas
    // por não estarem na lista de vigentes. E a lista crescia para sempre.
    const existentes = await Tarefa.findAll({
      where: {
        automatica: true,
        [Op.or]: [{ origem: { [Op.like]: "EXTINTOR:%" } }, { origem: { [Op.like]: "CONTRATO:%" } }],
      },
      attributes: ["id", "origem", "status", "tipo", "dados", "historico"],
    });
    const origensExistentes = new Set(existentes.map((tarefa) => tarefa.origem));

    // Data mudou no cadastro (ou extintor saiu): cancela a tarefa aberta antiga
    const vigentes = new Set();
    for (const extintor of extintores) vigentes.add(`EXTINTOR:${extintor.id}:${extintor.dataVencimento}`);
    for (const loja of lojas) vigentes.add(`CONTRATO:${loja.id}:${loja.dataFimContrato}`);
    for (const tarefa of existentes) {
      if (!ABERTAS.includes(tarefa.status) || vigentes.has(tarefa.origem)) continue;
      await tarefa.update({
        status: "CANCELADA",
        historico: comHistorico(tarefa, registro(null, "CANCELADA", "A data mudou no cadastro (ou o item saiu)")),
      });
    }

    for (const [origem, dados] of desejadas) {
      if (origensExistentes.has(origem)) continue;
      await Tarefa.create({
        ...dados,
        origem,
        automatica: true,
        status: "PENDENTE",
        historico: [registro(null, "CRIADA", "Criada pelo sistema (alerta de vencimento)")],
      });
    }
  } catch (error) {
    ultimaSincronizacao = 0;
    console.error("Erro ao criar tarefas automáticas:", error);
  }
};

// "Mudar preço da máquina" agendado: no dia, o preço muda sozinho em todo o
// sistema (não depende de alguém marcar Feito). Feito automático, em nome de
// quem agendou.
const INICIO_PRECO_AUTOMATICO = "2026-11-26";
export const aplicarPrecosAgendados = async () => {
  const tarefas = await Tarefa.findAll({
    // Só as agendadas a partir de quando isso passou a valer: as antigas
    // atrasadas continuam manuais (o preço pode já ter sido mudado na mão)
    where: {
      tipo: "PRECO_MAQUINA",
      status: { [Op.in]: ["PENDENTE", "ACEITA"] },
      data: { [Op.lte]: hojeBrasilia(), [Op.gte]: INICIO_PRECO_AUTOMATICO },
    },
    order: [["data", "ASC"]],
  });
  for (const tarefa of tarefas) {
    const [travou] = await Tarefa.update({ status: "EXECUTANDO" }, { where: { id: tarefa.id, status: tarefa.status } });
    if (!travou) continue;
    try {
      const resultado = await ACOES_TAREFA.PRECO_MAQUINA.executar(tarefa);
      await tarefa.update({
        status: "FEITA",
        feitaEm: new Date(),
        feitaPorId: tarefa.criadoPorId || null,
        aceitaEm: tarefa.aceitaEm || new Date(),
        resultado: { ...resultado, automatico: true },
        historico: comHistorico(tarefa, registro(null, "FEITA", `Aplicado sozinho no dia · ${resultado?.mensagem || ""}`)),
      });
      console.log(`✅ Preço agendado aplicado: ${resultado?.mensagem}`);
    } catch (error) {
      await Tarefa.update({ status: tarefa.status }, { where: { id: tarefa.id } });
      console.error("Erro ao aplicar preço agendado:", tarefa.id, error.message);
    }
  }
};

export const agendarTarefasAutomaticas = () => {
  sincronizarTarefasAutomaticas({ forcar: true });
  setInterval(() => sincronizarTarefasAutomaticas({ forcar: true }), 60 * 60 * 1000);
  // Tarefas que se repetem (agenda): cria as dos próximos dias
  sincronizarRepeticoes({ forcar: true });
  setInterval(() => sincronizarRepeticoes({ forcar: true }), 60 * 60 * 1000);
  // Preços agendados: confere logo e a cada 5 minutos
  aplicarPrecosAgendados().catch((erro) => console.error("Erro nos preços agendados:", erro.message));
  setInterval(
    () => aplicarPrecosAgendados().catch((erro) => console.error("Erro nos preços agendados:", erro.message)),
    5 * 60 * 1000,
  );
};

// ---------------------------------------------------------------------------

const tarefaController = {
  // ?escopo=minhas|criadas|todas  &status=  &inicio=&fim=
  async listar(req, res) {
    try {
      await sincronizarTarefasAutomaticas();
      const usuario = req.usuario;
      const gestor = ehGestorDeTarefas(usuario);
      const { escopo, status, inicio, fim } = req.query;
      const where = {};

      // "Minhas" = sou o principal ou estou na lista de pessoas
      const souDaTarefa = [
        { responsavelId: usuario.id },
        { pessoasIds: { [Op.contains]: [String(usuario.id)] } },
      ];
      if (escopo === "minhas") where[Op.or] = souDaTarefa;
      else if (escopo === "criadas") where.criadoPorId = usuario.id;
      else if (!(escopo === "todas" && gestor)) {
        where[Op.or] = [...souDaTarefa, { criadoPorId: usuario.id }];
      }
      if (status === "abertas") where.status = { [Op.in]: ABERTAS };
      else if (status) where.status = status;
      const periodo = filtroPeriodoTarefa(
        DATA_VALIDA.test(inicio || "") ? inicio : null,
        DATA_VALIDA.test(fim || "") ? fim : null,
      );
      if (periodo.length) where[Op.and] = periodo;

      const tarefas = await Tarefa.findAll({
        where,
        include: incluir,
        order: [["data", "ASC"], ["id", "ASC"]],
        limit: 1000,
      });
      const nomes = await nomesDasPessoas(tarefas);
      res.json({ gestor, tarefas: tarefas.map((tarefa) => formatar(tarefa, usuario, nomes)) });
    } catch (error) {
      responder(res, error, "Erro ao listar tarefas");
    }
  },

  // Quem pode ser responsável e o que dá para agendar
  async opcoes(req, res) {
    try {
      const usuario = req.usuario;
      const tipos = tiposPermitidos(usuario);
      const precisaMaquinas = tipos.some((tipo) => ["TRANSFERIR_MAQUINA", "STATUS_MAQUINA", "PRECO_MAQUINA"].includes(tipo));

      const [usuarios, lojas, maquinas, contas, extintores] = await Promise.all([
        Usuario.findAll({ where: { ativo: true }, attributes: USUARIO_ATTRS, order: [["nome", "ASC"]] }),
        Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome", "tipo", "dataFimContrato"], order: [["nome", "ASC"]] }),
        precisaMaquinas
          ? Maquina.findAll({
              where: { ativo: true },
              attributes: ["id", "codigo", "nome", "tipo", "lojaId", "statusOperacao", "categoriaGeradora", "valorFicha", "valorJogada"],
              order: [["codigo", "ASC"]],
            })
          : [],
        tipos.includes("PAGAR_CONTA")
          ? ContaPagar.findAll({
              where: { status: { [Op.in]: ["PENDENTE", "PARCIAL"] }, tipo: "PAGAR" },
              attributes: ["id", "descricao", "valor", "valorBrl", "vencimento", "numeroParcela", "totalParcelas"],
              order: [["vencimento", "ASC"]],
              limit: 300,
            })
          : [],
        tipos.includes("TROCAR_EXTINTOR")
          ? ExtintorLoja.findAll({
              attributes: ["id", "lojaId", "identificacao", "numero", "dataVencimento"],
              order: [["dataVencimento", "ASC"]],
            })
          : [],
      ]);

      res.json({
        gestor: ehGestorDeTarefas(usuario),
        tipos: tipos.map((tipo) => ({
          tipo,
          nome: ACOES_TAREFA[tipo].nome,
          pedeNoFeito: ACOES_TAREFA[tipo].pedeNoFeito || null,
        })),
        usuarios,
        lojas,
        maquinas,
        contas,
        extintores,
      });
    } catch (error) {
      responder(res, error, "Erro ao carregar opções das tarefas");
    }
  },

  async criar(req, res) {
    try {
      const usuario = req.usuario;
      const { titulo, descricao, tipo = "LIVRE", dados = {}, data, dataFim } = req.body;
      const hora = lerHora(req.body.hora) ?? null;
      const urgencia = lerUrgencia(req.body.urgencia) || URGENCIA_PADRAO;

      if (!TIPOS_CRIAVEIS.includes(tipo)) throw erroTarefa(400, "Tipo de tarefa inválido.");
      if (!DATA_VALIDA.test(data || "")) throw erroTarefa(400, "Escolha o dia da tarefa.");
      const ultimoDia = lerDataFim(data, dataFim);
      const acao = ACOES_TAREFA[tipo];
      if (acao.rota && !podeUsarRota(usuario, acao.rota)) {
        throw erroTarefa(403, `Você não tem acesso para agendar "${acao.nome}".`);
      }
      // Vazio = não é para alguém em especial; várias = a tarefa é do grupo
      const pessoas = (await lerPessoas(req.body)) || [];
      const responsavel = pessoas[0] || null;

      // Tarefa criada pela tela da campanha fica ligada a ela
      let campanhaId = null;
      if (req.body.campanhaId) {
        const campanha = await Campanha.findByPk(req.body.campanhaId, { attributes: ["id"] });
        if (!campanha) throw erroTarefa(400, "Campanha não encontrada.");
        campanhaId = campanha.id;
      }

      const preparada = await acao.preparar(dados || {});
      const tituloFinal = String(titulo || "").trim() || preparada.titulo;
      if (!tituloFinal) throw erroTarefa(400, "Escreva o que precisa ser feito.");

      // Tarefa só para si mesmo já nasce aceita. Quem cuida da agenda de
      // todos (gestão) coloca direto na agenda da pessoa, como era a parada
      // da rota: já nasce aceita (a pessoa ainda pode recusar).
      const paraMim = pessoas.length === 1 && responsavel.id === usuario.id;
      const naAgenda = !paraMim && pessoas.length > 0 && mexeNaAgendaDeTodos(usuario);
      const jaAceita = paraMim || naAgenda;
      const historico = [
        registro(
          usuario,
          "CRIADA",
          `${pessoas.length ? `Para ${nomesJuntos(pessoas)}` : "Sem responsável"} · ${textoDias(data, ultimoDia)}`,
        ),
        ...(paraMim ? [registro(usuario, "ACEITA")] : []),
        ...(naAgenda ? [registro(usuario, "ACEITA", "Colocada direto na agenda")] : []),
      ];

      const tarefa = await Tarefa.create({
        titulo: tituloFinal.slice(0, 200),
        descricao: String(descricao || "").trim() || null,
        tipo,
        dados: preparada.dados,
        data,
        dataFim: ultimoDia,
        hora,
        urgencia,
        lojaId: preparada.lojaId,
        campanhaId,
        criadoPorId: usuario.id,
        responsavelId: responsavel?.id || null,
        pessoasIds: pessoas.map((p) => String(p.id)),
        status: jaAceita ? "ACEITA" : "PENDENTE",
        aceitaEm: jaAceita ? new Date() : null,
        historico,
      });
      res.status(201).json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao criar tarefa");
    }
  },

  // Muda título, descrição, dia ou responsável (a ação não muda: cancele e crie outra)
  async editar(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.editar) throw erroTarefa(403, "Você não pode editar esta tarefa.");

      // Já feita ou cancelada: só título e descrição (o resto fica como está)
      if (!ABERTAS.includes(tarefa.status)) {
        for (const campo of ["data", "dataFim", "hora", "responsavelId", "responsaveisIds", "pessoasIds"]) delete req.body[campo];
      }
      const { titulo, descricao, data, dataFim } = req.body;
      const mudancas = {};
      const detalhes = [];

      if (titulo !== undefined) {
        const novo = String(titulo || "").trim();
        if (!novo) throw erroTarefa(400, "Escreva o que precisa ser feito.");
        mudancas.titulo = novo.slice(0, 200);
      }
      if (descricao !== undefined) mudancas.descricao = String(descricao || "").trim() || null;
      const urgencia = lerUrgencia(req.body.urgencia);
      if (urgencia && urgencia !== tarefa.urgencia) {
        mudancas.urgencia = urgencia;
        detalhes.push(`urgência ${NOME_URGENCIA[urgencia]}`);
      }
      const hora = lerHora(req.body.hora);
      if (hora !== undefined && hora !== (tarefa.hora || null)) {
        mudancas.hora = hora;
        detalhes.push(hora ? `horário ${hora}` : "sem horário");
      }
      // Dia novo: vai pelo moverTarefa (muda junto o que está ligado)
      let novoInicio = tarefa.data;
      let novoFim = tarefa.dataFim || null;
      if (data !== undefined || dataFim !== undefined) {
        novoInicio = data !== undefined ? data : tarefa.data;
        if (!DATA_VALIDA.test(novoInicio || "")) throw erroTarefa(400, "Escolha o dia da tarefa.");
        // Sem fim novo: o período anda junto (moverTarefa mantém o tamanho)
        novoFim = dataFim !== undefined ? lerDataFim(novoInicio, dataFim) : tarefa.dataFim || null;
      }
      const mudaInicio = novoInicio !== tarefa.data;
      // Só o último dia mudou (o primeiro ficou): é só da tarefa
      if (!mudaInicio && novoFim !== (tarefa.dataFim || null)) {
        mudancas.dataFim = novoFim;
        detalhes.push(`dia ${textoDias(tarefa.data, tarefa.dataFim)} → ${textoDias(novoInicio, novoFim)}`);
      }
      const novasPessoas = await lerPessoas(req.body);
      const atuais = pessoasDa(tarefa.toJSON());
      if (novasPessoas !== undefined && novasPessoas.map((p) => String(p.id)).join(",") !== atuais.join(",")) {
        const responsavel = novasPessoas[0] || null;
        const paraMim = novasPessoas.length === 1 && responsavel.id === usuario.id;
        Object.assign(mudancas, {
          responsavelId: responsavel?.id || null,
          pessoasIds: novasPessoas.map((p) => String(p.id)),
          status: paraMim ? "ACEITA" : "PENDENTE",
          aceitaEm: paraMim ? new Date() : null,
          motivoRecusa: null,
        });
        detalhes.push(novasPessoas.length ? `agora é para ${nomesJuntos(novasPessoas)}` : "agora sem responsável");
      }

      if (Object.keys(mudancas).length === 0 && !mudaInicio) return res.json(await formatarUma(tarefa, usuario));
      await sequelize.transaction(async (transaction) => {
        if (mudaInicio) {
          const texto = await moverTarefa(tarefa, novoInicio, { transaction, usuario });
          if (texto) detalhes.push(texto);
          // O período mantém o tamanho no moverTarefa; se mandou outro fim, vale ele
          if (dataFim !== undefined) mudancas.dataFim = novoFim;
        }
        mudancas.historico = comHistorico(tarefa, registro(usuario, "EDITADA", detalhes.join("; ") || null));
        await tarefa.update(mudancas, { transaction });
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao editar tarefa");
    }
  },

  // Só a urgência (verde/amarelo/vermelho). Serve também para a tarefa ligada
  // a malote/manutenção/projeto; na de manutenção, muda a manutenção junto.
  async mudarUrgencia(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.urgencia) throw erroTarefa(403, "Você não pode mudar a urgência desta tarefa.");
      const urgencia = lerUrgencia(req.body?.urgencia);
      if (!urgencia) throw erroTarefa(400, "Escolha a urgência.");
      if (urgencia !== tarefa.urgencia) {
        await sequelize.transaction(async (transaction) => {
          await tarefa.update(
            {
              urgencia,
              historico: comHistorico(tarefa, registro(usuario, "EDITADA", `urgência ${NOME_URGENCIA[urgencia]}`)),
            },
            { transaction },
          );
          const [tipoOrigem, idOrigem] = String(tarefa.origem || "").split(":");
          if (tipoOrigem === "MANUTENCAO" && idOrigem) {
            await Manutencao.update({ urgencia }, { where: { id: idOrigem }, transaction });
          }
        });
      }
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao mudar a urgência");
    }
  },

  // Agenda: arrastar para outro dia (ou "Mudar dia"). Muda junto a data lá
  // na origem (malote, manutenção...). body: { data, ordem? }
  async mover(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.mover) throw erroTarefa(403, "Você não pode mudar o dia desta tarefa.");
      const { data } = req.body || {};
      const ordem = req.body?.ordem === undefined ? undefined : Number.isInteger(req.body.ordem) ? req.body.ordem : null;
      await sequelize.transaction(async (transaction) => {
        const texto = await moverTarefa(tarefa, data, { transaction, ordem, usuario });
        if (texto) {
          await tarefa.update(
            { historico: comHistorico(tarefa, registro(usuario, "MOVIDA", texto)) },
            { transaction },
          );
        }
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao mudar o dia da tarefa");
    }
  },

  // Agenda: nova ordem das tarefas de um dia. body: { ids: [id, id, ...] }
  async ordenar(req, res) {
    try {
      const usuario = req.usuario;
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
      if (!ids.length) throw erroTarefa(400, "Mande as tarefas na nova ordem.");
      const tarefas = await Tarefa.findAll({ where: { id: ids }, include: incluir });
      const porId = new Map(tarefas.map((t) => [t.id, t]));
      if (tarefas.some((t) => !formatar(t, usuario).pode.mover)) {
        throw erroTarefa(403, "Você não pode mudar a ordem de alguma dessas tarefas.");
      }
      await sequelize.transaction(async (transaction) => {
        for (const [posicao, id] of ids.entries()) {
          const tarefa = porId.get(id);
          if (tarefa && tarefa.ordem !== posicao) await tarefa.update({ ordem: posicao }, { transaction });
        }
      });
      res.json({ ok: true });
    } catch (error) {
      responder(res, error, "Erro ao mudar a ordem das tarefas");
    }
  },

  async aceitar(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.aceitar) throw erroTarefa(403, "Você não pode aceitar esta tarefa.");
      await tarefa.update({
        status: "ACEITA",
        aceitaEm: new Date(),
        responsavelId: tarefa.responsavelId || usuario.id,
        pessoasIds: pessoasDa(tarefa.toJSON()).length ? pessoasDa(tarefa.toJSON()) : [String(usuario.id)],
        historico: comHistorico(tarefa, registro(usuario, "ACEITA")),
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao aceitar tarefa");
    }
  },

  async recusar(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.recusar) throw erroTarefa(403, "Você não pode recusar esta tarefa.");
      const motivo = String(req.body?.motivo || "").trim();
      if (!motivo) throw erroTarefa(400, "Diga por que está recusando.");
      await tarefa.update({
        status: "RECUSADA",
        motivoRecusa: motivo,
        historico: comHistorico(tarefa, registro(usuario, "RECUSADA", motivo)),
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao recusar tarefa");
    }
  },

  // "Feito": faz a ação da tarefa (se tiver) e marca como feita
  async feito(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.feito) throw erroTarefa(403, "Você não pode marcar esta tarefa como feita.");
      const acao = ACOES_TAREFA[tarefa.tipo] || ACOES_TAREFA.LIVRE;

      // A ação roda com a autorização de quem agendou (ou do admin que fez)
      if (acao.rota && tarefa.criadoPorId && !podeUsarRota(usuario, acao.rota)) {
        const criador = await Usuario.findByPk(tarefa.criadoPorId);
        if (!podeUsarRota(criador, acao.rota)) {
          throw erroTarefa(403, `Quem agendou não tem mais acesso a "${acao.nome}". Fale com o administrador.`);
        }
      }

      // Trava contra dois cliques (ou duas pessoas) fazendo a ação duas vezes
      const statusAnterior = tarefa.status;
      const [travou] = await Tarefa.update(
        { status: "EXECUTANDO" },
        { where: { id: tarefa.id, status: statusAnterior } },
      );
      if (!travou) throw erroTarefa(409, "Essa tarefa acabou de mudar. Atualize a página.");

      let resultado;
      try {
        resultado = await acao.executar(tarefa, { executor: usuario, corpo: req.body || {} });
      } catch (error) {
        await Tarefa.update({ status: statusAnterior }, { where: { id: tarefa.id } });
        throw error;
      }

      const observacao = String(req.body?.observacao || "").trim();
      await tarefa.update({
        status: "FEITA",
        feitaEm: new Date(),
        feitaPorId: usuario.id,
        responsavelId: tarefa.responsavelId || usuario.id,
        aceitaEm: tarefa.aceitaEm || new Date(),
        resultado: resultado ? { ...resultado, observacao: observacao || undefined } : observacao ? { observacao } : null,
        historico: comHistorico(
          tarefa,
          registro(usuario, "FEITA", [resultado?.mensagem, observacao].filter(Boolean).join(" · ") || null),
        ),
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao marcar tarefa como feita");
    }
  },

  async cancelar(req, res) {
    try {
      const usuario = req.usuario;
      const tarefa = await carregarTarefa(req.params.id);
      if (!formatar(tarefa, usuario).pode.cancelar) throw erroTarefa(403, "Você não pode cancelar esta tarefa.");
      const motivo = String(req.body?.motivo || "").trim();
      await tarefa.update({
        status: "CANCELADA",
        historico: comHistorico(tarefa, registro(usuario, "CANCELADA", motivo || null)),
      });
      res.json(await formatarUma(await carregarTarefa(tarefa.id), usuario));
    } catch (error) {
      responder(res, error, "Erro ao cancelar tarefa");
    }
  },

  // Excluir de vez (Admin/Dev). Recusa com explicação o que voltaria sozinho,
  // o que é controlado pela origem e o que já mudou outra coisa.
  async excluir(req, res) {
    try {
      const usuario = req.usuario;
      if (!podeExcluirTarefas(usuario)) throw erroTarefa(403, "Você não pode excluir tarefas.");
      const tarefa = await carregarTarefa(req.params.id);
      const json = tarefa.toJSON();
      const motivo = motivoParaNaoExcluir(json, ligacaoDaTarefa(json));
      if (motivo) throw erroTarefa(409, motivo);
      // Visita com envios: quem leva o envio é a pessoa da visita
      const envios = await Envio.count({ where: { tarefaId: tarefa.id } });
      if (envios > 0) {
        throw erroTarefa(
          409,
          `Esta visita leva ${envios} envio(s): o envio mostra quem leva por ela. Exclua ou mude o envio antes, ou use Cancelar.`,
        );
      }
      const codigo = tarefa.codigo;
      await tarefa.destroy();
      console.log(`🗑️ Tarefa ${codigo} (${json.titulo}) excluída por ${usuario.nome || usuario.id}`);
      res.json({ ok: true, mensagem: `${codigo} excluída.` });
    } catch (error) {
      responder(res, error, "Erro ao excluir tarefa");
    }
  },

  // Relatório (Relatórios): tarefas com dia no período
  async relatorio(req, res) {
    try {
      const { dataInicio, dataFim, lojaId } = req.query;
      if (!DATA_VALIDA.test(dataInicio || "") || !DATA_VALIDA.test(dataFim || "")) {
        throw erroTarefa(400, "Informe o período.");
      }
      const where = { [Op.and]: filtroPeriodoTarefa(dataInicio, dataFim) };
      if (lojaId && lojaId !== "todas") where.lojaId = lojaId;

      const tarefas = (
        await Tarefa.findAll({ where, include: incluir, order: [["data", "ASC"], ["id", "ASC"]] })
      ).map((tarefa) => formatar(tarefa, req.usuario));

      const contar = (lista) => ({
        total: lista.length,
        feitas: lista.filter((t) => t.status === "FEITA").length,
        noPrazo: lista.filter((t) => t.status === "FEITA" && t.feitaEm && diaBrasilia(t.feitaEm) <= prazoDaTarefa(t)).length,
        abertas: lista.filter((t) => ABERTAS.includes(t.status)).length,
        atrasadas: lista.filter((t) => t.atrasada).length,
        recusadas: lista.filter((t) => t.status === "RECUSADA").length,
        canceladas: lista.filter((t) => t.status === "CANCELADA").length,
      });

      const porPessoa = new Map();
      for (const tarefa of tarefas) {
        const chave = tarefa.responsavel?.id || "sem";
        if (!porPessoa.has(chave)) porPessoa.set(chave, { nome: tarefa.responsavel?.nome || "Sem responsável", tarefas: [] });
        porPessoa.get(chave).tarefas.push(tarefa);
      }

      res.json({
        totais: contar(tarefas),
        porResponsavel: [...porPessoa.values()]
          .map(({ nome, tarefas: lista }) => ({ nome, ...contar(lista) }))
          .sort((a, b) => b.total - a.total),
        tarefas,
      });
    } catch (error) {
      responder(res, error, "Erro ao gerar relatório de tarefas");
    }
  },
};

export default tarefaController;
