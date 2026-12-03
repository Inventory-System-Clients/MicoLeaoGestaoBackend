import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  Envio,
  ItemLacre,
  Lacre,
  Loja,
  Produto,
  RoteiroUsuario,
  UsuarioLoja,
  Maquina,
  MovimentacaoVeiculo,
  Roteiro,
  RoteiroItem,
  Usuario,
  Veiculo,
} from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";
import { malotesParaRotas } from "./maloteController.js";
import { randomUUID } from "node:crypto";

const includeRoteiro = [
  {
    model: Usuario,
    as: "funcionario",
    attributes: ["id", "nome", "email", "role"],
  },
  {
    model: Veiculo,
    as: "veiculo",
    attributes: ["id", "nome", "modelo", "tipo", "emoji", "km", "emUso"],
  },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome"] },
  {
    model: Envio,
    as: "envios",
    attributes: ["id", "lojaDestinoId", "despachadoEm", "observacao"],
    include: [
      {
        model: Lacre,
        as: "lacres",
        attributes: ["id", "numero", "status"],
        // Pelúcias de cada lacre (aparecem na parada da rota)
        include: [
          {
            model: ItemLacre,
            as: "itens",
            attributes: ["id", "produtoId", "quantidade"],
            include: [{ model: Produto, as: "produto", attributes: ["id", "nome", "codigo", "emoji"] }],
          },
        ],
      },
    ],
  },
  {
    model: Usuario,
    as: "pessoas",
    attributes: ["id", "nome", "role"],
    through: { attributes: [] },
  },
  {
    model: RoteiroItem,
    as: "itens",
    include: [
      {
        model: Loja,
        as: "loja",
        attributes: ["id", "nome", "endereco", "cidade", "estado"],
      },
    ],
  },
];

const ordenarItens = (roteiro) => {
  const json = roteiro.toJSON();
  json.itens = (json.itens || []).sort((a, b) => a.ordem - b.ordem);
  return json;
};

const obterRoteiroCompleto = async (id) => {
  const roteiro = await Roteiro.findByPk(id, { include: includeRoteiro });
  return roteiro ? ordenarItens(roteiro) : null;
};

// Pessoa da rota (principal ou da lista) ou gestão: pode iniciar, conferir
// paradas, finalizar e mexer nas paradas
const ehPessoaDaRota = async (usuarioId, roteiro) =>
  String(roteiro.usuarioId) === String(usuarioId) ||
  (await RoteiroUsuario.count({ where: { roteiroId: roteiro.id, usuarioId } })) > 0;

const usuarioPodeAcessar = async (req, roteiro) =>
  temAcao(req.usuario, "roteiros.verTodos") || (await ehPessoaDaRota(req.usuario.id, roteiro));

// Editar a rota: gestão (vê todas), quem criou ou quem está nela
const podeEditarRota = async (usuario, roteiro) =>
  temAcao(usuario, "roteiros.verTodos") ||
  String(roteiro.criadoPorId) === String(usuario.id) ||
  (await ehPessoaDaRota(usuario.id, roteiro));

// Perfis que podem ser atribuídos a uma rota
const PERFIS_DA_ROTA = ["MOTORISTA", "CONSULTOR_VENDAS", "GERENTE_VENDAS", "ABASTECEDOR"];

const salvarPessoas = async (roteiroId, pessoasIds, transaction) => {
  await RoteiroUsuario.destroy({ where: { roteiroId }, transaction });
  if (pessoasIds.length) {
    await RoteiroUsuario.bulkCreate(
      pessoasIds.map((usuarioId) => ({ roteiroId, usuarioId })),
      { transaction },
    );
  }
};

const normalizarDiasSemana = (todosDias, diasSemana) => {
  if (todosDias) return [];
  if (!Array.isArray(diasSemana)) return [];
  return diasSemana
    .map((dia) => Number.parseInt(dia, 10))
    .filter((dia) => Number.isInteger(dia) && dia >= 0 && dia <= 6);
};

const DEFAULT_RESETS_AGENDADOS = [{ diaSemana: 0, hora: "23:59" }];

const montarUltimoHorarioAgendadoPar = (diaSemana, hora, agora) => {
  const [horaParte, minuto] = String(hora || "23:59")
    .split(":")
    .map((parte) => Number.parseInt(parte, 10));
  const data = new Date(agora);
  const diferencaDias = (data.getDay() - Number(diaSemana || 0) + 7) % 7;

  data.setDate(data.getDate() - diferencaDias);
  data.setHours(Number.isFinite(horaParte) ? horaParte : 23);
  data.setMinutes(Number.isFinite(minuto) ? minuto : 59);
  data.setSeconds(0);
  data.setMilliseconds(0);

  if (data > agora) {
    data.setDate(data.getDate() - 7);
  }

  return data;
};

const montarUltimoHorarioAgendado = (roteiro, agora = new Date()) => {
  const pares =
    Array.isArray(roteiro.resetsAgendados) && roteiro.resetsAgendados.length > 0
      ? roteiro.resetsAgendados
      : DEFAULT_RESETS_AGENDADOS;

  return pares
    .map((par) => montarUltimoHorarioAgendadoPar(par.diaSemana, par.hora, agora))
    .reduce((maisRecente, data) => (data > maisRecente ? data : maisRecente));
};

const aplicarResetSeNecessario = async () => {
  const roteiros = await Roteiro.findAll({
    attributes: ["id", "resetsAgendados", "ultimoResetEm"],
  });

  for (const roteiro of roteiros) {
    const ultimoAgendado = montarUltimoHorarioAgendado(roteiro);
    const ultimoReset = roteiro.ultimoResetEm ? new Date(roteiro.ultimoResetEm) : null;

    if (!ultimoReset || ultimoReset < ultimoAgendado) {
      await RoteiroItem.update(
        { concluido: false, concluidoEm: null, maquinasConcluidas: [] },
        { where: { roteiroId: roteiro.id } },
      );
      await roteiro.update({ ultimoResetEm: ultimoAgendado });
    }
  }
};

// ---------- Rotas do motorista ----------

// Início: rota passa a EM_ANDAMENTO e o veículo fica em uso (indisponível),
// com registro de retirada no histórico do veículo
const iniciarRota = async (rota, usuarioId, automatico, transaction) => {
  const dados = { status: "EM_ANDAMENTO", iniciadaEm: new Date() };
  if (rota.veiculoId) {
    const veiculo = await Veiculo.findByPk(rota.veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
    if (veiculo) {
      dados.kmInicial = veiculo.km;
      await veiculo.update({ emUso: true }, { transaction });
      await MovimentacaoVeiculo.create(
        {
          veiculoId: veiculo.id,
          usuarioId,
          tipo: "retirada",
          dataHora: new Date(),
          gasolina: veiculo.nivelCombustivel,
          nivel_limpeza: veiculo.nivelLimpeza,
          estado: veiculo.estado,
          modo: veiculo.modo,
          km: veiculo.km,
          obs: `Rota "${rota.nome}" ${automatico ? "(início automático no horário)" : "(iniciada pelo motorista)"}`,
        },
        { transaction },
      );
    }
  }
  await rota.update(dados, { transaction });
};

// Roda a cada minuto (server.js) e antes de listar: rotas agendadas cujo
// horário chegou começam sozinhas
export const sincronizarRotas = async () => {
  const vencidas = await Roteiro.findAll({
    where: { status: "AGENDADA", dataInicio: { [Op.ne]: null, [Op.lte]: new Date() } },
  });
  for (const rota of vencidas) {
    try {
      await sequelize.transaction(async (transaction) => {
        const atual = await Roteiro.findByPk(rota.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (atual?.status === "AGENDADA") await iniciarRota(atual, atual.usuarioId, true, transaction);
      });
    } catch (error) {
      console.error("Erro ao iniciar rota automaticamente:", rota.id, error.message);
    }
  }
};

let sincronizacaoAgendada = false;
export const agendarSincronizacaoDeRotas = () => {
  if (sincronizacaoAgendada) return;
  sincronizacaoAgendada = true;
  setInterval(() => sincronizarRotas().catch(() => {}), 60 * 1000);
};

// Motorista e veículo não podem estar em duas rotas abertas no mesmo dia
const conflitoDeRota = async ({ id, usuarioId, veiculoId, dataInicio, nomeMotorista }) => {
  if (!dataInicio) return null;
  const dia = new Date(new Date(dataInicio).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const inicioDia = new Date(`${dia}T00:00:00-03:00`);
  const fimDia = new Date(`${dia}T23:59:59-03:00`);
  const abertas = await Roteiro.findAll({
    where: {
      ...(id ? { id: { [Op.ne]: id } } : {}),
      status: { [Op.in]: ["AGENDADA", "EM_ANDAMENTO"] },
      [Op.or]: [
        { status: "EM_ANDAMENTO" },
        { dataInicio: { [Op.between]: [inicioDia, fimDia] } },
      ],
    },
    attributes: ["id", "nome", "usuarioId", "veiculoId", "status"],
  });
  const doVeiculo = veiculoId && abertas.find((r) => r.veiculoId === veiculoId);
  if (doVeiculo) return `O veículo já está na rota "${doVeiculo.nome}" nesse dia.`;
  const doMotorista = abertas.find((r) => r.usuarioId === usuarioId);
  if (doMotorista) return `${nomeMotorista || "O motorista"} já tem a rota "${doMotorista.nome}" nesse dia.`;
  return null;
};

// Pessoas: body.usuariosIds (várias; a 1ª é a principal) ou body.usuarioId
// (uma, como antes). Sem mandar nenhum dos dois, mantém as da rota.
const dadosDaRota = async (body, rotaAtual = null) => {
  const nome = String(body.nome ?? rotaAtual?.nome ?? "").trim();
  let pessoasIds = Array.isArray(body.usuariosIds)
    ? body.usuariosIds
    : body.usuarioId
      ? [body.usuarioId]
      : null;
  if (!pessoasIds && rotaAtual) {
    const vinculos = await RoteiroUsuario.findAll({ where: { roteiroId: rotaAtual.id }, attributes: ["usuarioId"], order: [["created_at", "ASC"]] });
    pessoasIds = vinculos.map((v) => v.usuarioId);
    if (rotaAtual.usuarioId && !pessoasIds.includes(rotaAtual.usuarioId)) pessoasIds.unshift(rotaAtual.usuarioId);
  }
  pessoasIds = [...new Set((pessoasIds || []).filter(Boolean).map(String))];
  const veiculoId = body.veiculoId === "" ? null : body.veiculoId ?? rotaAtual?.veiculoId ?? null;
  const dataInicio = body.dataInicio !== undefined ? (body.dataInicio ? new Date(body.dataInicio) : null) : rotaAtual?.dataInicio;
  if (!nome) return { erro: "Dê um nome para a rota." };
  if (!pessoasIds.length) return { erro: "Escolha quem vai fazer a rota." };
  if (!dataInicio || Number.isNaN(new Date(dataInicio).getTime())) return { erro: "Informe a data e a hora de início." };
  const previsaoFim =
    body.previsaoFim !== undefined ? (body.previsaoFim ? new Date(body.previsaoFim) : null) : rotaAtual?.previsaoFim ?? null;
  if (previsaoFim && (Number.isNaN(previsaoFim.getTime()) || previsaoFim <= new Date(dataInicio))) {
    return { erro: "O fim previsto tem que ser depois do início." };
  }
  const pessoas = await Usuario.findAll({ where: { id: pessoasIds }, attributes: ["id", "nome", "role", "ativo"] });
  if (pessoas.length !== pessoasIds.length || pessoas.some((p) => !p.ativo || !PERFIS_DA_ROTA.includes(p.role))) {
    return { erro: "Escolha pessoas ativas (motorista, consultora, gestora ou abastecedor)." };
  }
  if (veiculoId && !(await Veiculo.findByPk(veiculoId))) return { erro: "Veículo inválido." };
  // Conflito: veículo, e cada motorista da lista no mesmo dia
  const motoristas = pessoas.filter((p) => p.role === "MOTORISTA");
  for (const alvo of motoristas.length ? motoristas : [null]) {
    const conflito = await conflitoDeRota({
      id: rotaAtual?.id,
      usuarioId: alvo?.id || null,
      veiculoId,
      dataInicio,
      nomeMotorista: alvo?.nome,
    });
    if (conflito) return { erro: conflito };
  }
  return { dados: { nome, usuarioId: pessoasIds[0], veiculoId, dataInicio, previsaoFim }, pessoasIds };
};

// Lojas, motoristas, veículos e envios sem rota, para montar a rota
export const opcoesRota = async (req, res) => {
  try {
    const [lojas, pessoas, veiculos, envios] = await Promise.all([
      Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome", "cidade"], order: [["nome", "ASC"]] }),
      Usuario.findAll({ where: { ativo: true, role: PERFIS_DA_ROTA }, attributes: ["id", "nome", "role"], order: [["nome", "ASC"]] }),
      Veiculo.findAll({ attributes: ["id", "nome", "modelo", "tipo", "emoji", "emUso", "parada", "km"], order: [["nome", "ASC"]] }),
      Envio.findAll({
        where: { roteiroId: null },
        attributes: ["id", "lojaDestinoId", "despachadoEm", "createdAt"],
        include: [
          { model: Loja, as: "lojaDestino", attributes: ["id", "nome"] },
          { model: Lacre, as: "lacres", attributes: ["id", "numero", "status"] },
        ],
        order: [["createdAt", "DESC"]],
        limit: 100,
      }),
    ]);
    res.json({
      lojas: lojas.filter((l) => !["deposito principal", "depósito principal"].includes(String(l.nome).trim().toLowerCase())),
      pessoas,
      motoristas: pessoas.filter((p) => p.role === "MOTORISTA"),
      veiculos,
      // Só os que ainda não foram conferidos na loja
      envios: envios.filter((e) => (e.lacres || []).some((l) => ["SEPARADO", "EM_TRANSITO"].includes(l.status))),
    });
  } catch (error) {
    console.error("Erro ao carregar opções da rota:", error);
    res.status(500).json({ error: "Erro ao carregar opções da rota" });
  }
};

// Motorista (ou gestão) começa antes do horário
export const iniciarRotaManual = async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (transaction) => {
      const rota = await Roteiro.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!rota) return { status: 404, erro: "Rota não encontrada" };
      if (!(await usuarioPodeAcessar(req, rota))) return { status: 403, erro: "Essa rota não é sua." };
      if (rota.status !== "AGENDADA") return { status: 409, erro: "Essa rota já começou." };
      await iniciarRota(rota, rota.usuarioId, false, transaction);
      return { id: rota.id };
    });
    if (resultado.erro) return res.status(resultado.status).json({ error: resultado.erro });
    res.json(await obterRoteiroCompleto(resultado.id));
  } catch (error) {
    console.error("Erro ao iniciar rota:", error);
    res.status(500).json({ error: "Erro ao iniciar a rota" });
  }
};

// Devolve o veículo da rota (KM final). Devolve { erro, status } ou os dados
// a gravar na rota.
const devolverVeiculo = async (rota, req, agora, motivo, transaction) => {
  const veiculo = await Veiculo.findByPk(rota.veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!veiculo) return { dados: { veiculoDevolvidoEm: agora } };
  const km = Math.floor(Number(req.body?.km));
  if (!Number.isFinite(km)) return { status: 400, erro: "Informe a quilometragem final do veículo." };
  if (km < Number(veiculo.km)) return { status: 400, erro: `A quilometragem não pode ser menor que ${veiculo.km}.` };
  await veiculo.update(
    {
      emUso: false,
      km,
      ...(req.body?.combustivel ? { nivelCombustivel: req.body.combustivel } : {}),
    },
    { transaction },
  );
  await MovimentacaoVeiculo.create(
    {
      veiculoId: veiculo.id,
      usuarioId: req.usuario.id,
      tipo: "devolucao",
      dataHora: agora,
      gasolina: req.body?.combustivel || veiculo.nivelCombustivel,
      nivel_limpeza: veiculo.nivelLimpeza,
      estado: veiculo.estado,
      modo: veiculo.modo,
      km,
      obs: `${motivo} "${rota.nome}"${req.body?.observacao ? ` — ${String(req.body.observacao).slice(0, 200)}` : ""}`,
    },
    { transaction },
  );
  return { dados: { kmFinal: km, veiculoDevolvidoEm: agora } };
};

// Parada em que a pessoa está (chegou e não saiu): sai agora
const fecharParadaAberta = (roteiroId, agora, transaction, excetoId = null) =>
  RoteiroItem.update(
    { saidaEm: agora },
    {
      where: {
        roteiroId,
        chegadaEm: { [Op.ne]: null },
        saidaEm: null,
        ...(excetoId ? { id: { [Op.ne]: excetoId } } : {}),
      },
      transaction,
    },
  );

// Devolver o carro antes de finalizar: a rota continua em andamento (pendente)
export const devolverVeiculoRota = async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (transaction) => {
      const rota = await Roteiro.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!rota) return { status: 404, erro: "Rota não encontrada" };
      if (!(await usuarioPodeAcessar(req, rota))) return { status: 403, erro: "Essa rota não é sua." };
      if (rota.status !== "EM_ANDAMENTO") return { status: 409, erro: "Só dá para devolver o carro de uma rota em andamento." };
      if (!rota.veiculoId) return { status: 400, erro: "Essa rota não tem veículo." };
      if (rota.veiculoDevolvidoEm) return { status: 409, erro: "O carro já foi devolvido." };
      const devolucao = await devolverVeiculo(rota, req, new Date(), "Carro devolvido (rota ainda em andamento)", transaction);
      if (devolucao.erro) return devolucao;
      await rota.update(devolucao.dados, { transaction });
      return { id: rota.id };
    });
    if (resultado.erro) return res.status(resultado.status).json({ error: resultado.erro });
    res.json(await obterRoteiroCompleto(resultado.id));
  } catch (error) {
    console.error("Erro ao devolver o carro da rota:", error);
    res.status(500).json({ error: "Erro ao devolver o carro" });
  }
};

// Finaliza: data fim automática; devolve o veículo (KM final) se ainda não
// foi devolvido; a parada em que a pessoa estava fecha (saída agora)
export const finalizarRota = async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (transaction) => {
      const rota = await Roteiro.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!rota) return { status: 404, erro: "Rota não encontrada" };
      if (!(await usuarioPodeAcessar(req, rota))) return { status: 403, erro: "Essa rota não é sua." };
      if (rota.status === "FINALIZADA") return { status: 409, erro: "Essa rota já foi finalizada." };
      const agora = new Date();
      const dados = { status: "FINALIZADA", dataFim: agora, iniciadaEm: rota.iniciadaEm || agora };
      if (rota.veiculoId && !rota.veiculoDevolvidoEm && rota.status === "EM_ANDAMENTO") {
        const devolucao = await devolverVeiculo(rota, req, agora, "Fim da rota", transaction);
        if (devolucao.erro) return devolucao;
        Object.assign(dados, devolucao.dados);
      } else if (rota.veiculoId && !rota.veiculoDevolvidoEm) {
        // Agendada que nunca começou: o carro nem saiu
        const veiculo = await Veiculo.findByPk(rota.veiculoId, { transaction });
        if (veiculo?.emUso && rota.iniciadaEm) await veiculo.update({ emUso: false }, { transaction });
      }
      await fecharParadaAberta(rota.id, agora, transaction);
      await rota.update(dados, { transaction });
      return { id: rota.id };
    });
    if (resultado.erro) return res.status(resultado.status).json({ error: resultado.erro });
    res.json(await obterRoteiroCompleto(resultado.id));
  } catch (error) {
    console.error("Erro ao finalizar rota:", error);
    res.status(500).json({ error: "Erro ao finalizar a rota" });
  }
};

export const listarRoteiros = async (req, res) => {
  try {
    await sincronizarRotas();

    // Gestão vê todas. Os outros veem as rotas em que estão (fazem) e as que
    // passam pelas lojas deles (só acompanham). Finalizadas: últimos 7 dias.
    // ?historico=1: as finalizadas (200 mais recentes), com chegada e saída
    // de cada loja
    const historico = req.query.historico === "1" || req.query.historico === "true";
    const verTodos = temAcao(req.usuario, "roteiros.verTodos");
    let minhasIds = [];
    let daLojaIds = [];
    if (!verTodos) {
      const [vinculos, lojasDoUsuario] = await Promise.all([
        RoteiroUsuario.findAll({ where: { usuarioId: req.usuario.id }, attributes: ["roteiroId"] }),
        UsuarioLoja.findAll({ where: { usuarioId: req.usuario.id }, attributes: ["lojaId"] }),
      ]);
      minhasIds = vinculos.map((v) => v.roteiroId);
      const lojaIds = lojasDoUsuario.map((l) => l.lojaId);
      if (lojaIds.length) {
        const paradas = await RoteiroItem.findAll({ where: { lojaId: lojaIds }, attributes: ["roteiroId"] });
        const enviosParaLojas = await Envio.findAll({ where: { lojaDestinoId: lojaIds, roteiroId: { [Op.ne]: null } }, attributes: ["roteiroId"] });
        daLojaIds = [...paradas, ...enviosParaLojas].map((p) => p.roteiroId);
      }
    }
    const visiveis = verTodos
      ? {}
      : {
          [Op.or]: [
            { usuarioId: req.usuario.id },
            { criadoPorId: req.usuario.id },
            { id: [...new Set([...minhasIds, ...daLojaIds])] },
          ],
          ativo: true,
        };
    const where = historico
      ? { [Op.and]: [visiveis, { status: "FINALIZADA" }] }
      : verTodos
        ? {}
        : {
            [Op.and]: [
              visiveis,
              {
                [Op.or]: [
                  { status: { [Op.ne]: "FINALIZADA" } },
                  { dataFim: { [Op.gte]: new Date(Date.now() - 7 * 24 * 3600e3) } },
                ],
              },
            ],
          };

    let roteiros = await Roteiro.findAll({
      where,
      include: includeRoteiro,
      order: [
        historico ? ["dataFim", "DESC NULLS LAST"] : ["createdAt", "DESC"],
        [{ model: RoteiroItem, as: "itens" }, "ordem", "ASC"],
      ],
    });
    if (historico) roteiros = roteiros.slice(0, 200);

    const minhas = new Set(minhasIds.map(String));
    // Malotes pra recolher nas paradas (rotas não finalizadas)
    const malotesPorRota = await malotesParaRotas(
      roteiros.filter((rota) => rota.status !== "FINALIZADA"),
      req.usuario,
    ).catch((e) => {
      console.error("Erro ao carregar malotes das rotas:", e.message);
      return new Map();
    });
    res.json(
      roteiros.map((roteiro) => ({
        ...ordenarItens(roteiro),
        malotes: malotesPorRota.get(roteiro.id) || [],
        // pode iniciar/conferir/finalizar (senão só acompanha)
        souDaRota:
          verTodos ||
          String(roteiro.usuarioId) === String(req.usuario.id) ||
          minhas.has(String(roteiro.id)),
        // editar: gestão, quem criou ou quem está na rota
        podeEditar:
          verTodos ||
          String(roteiro.criadoPorId) === String(req.usuario.id) ||
          String(roteiro.usuarioId) === String(req.usuario.id) ||
          minhas.has(String(roteiro.id)),
      })),
    );
  } catch (error) {
    console.error("Erro ao listar roteiros:", error);
    res.status(500).json({ error: "Erro ao listar roteiros" });
  }
};

const normalizarResetsAgendados = (body, roteiro = {}) => {
  const lista =
    body.resetsAgendados !== undefined
      ? body.resetsAgendados
      : roteiro.resetsAgendados ?? DEFAULT_RESETS_AGENDADOS;

  if (!Array.isArray(lista) || lista.length === 0) {
    throw new Error("Informe ao menos um dia e horário de reset");
  }

  const resetsAgendados = lista.map((par) => {
    const diaSemana = Number.parseInt(par?.diaSemana, 10);
    const hora = String(par?.hora || "").trim();

    if (!Number.isInteger(diaSemana) || diaSemana < 0 || diaSemana > 6) {
      throw new Error("Dia de reset invalido");
    }

    if (!/^\d{2}:\d{2}$/.test(hora)) {
      throw new Error("Horario de reset invalido");
    }

    return { diaSemana, hora };
  });

  return { resetsAgendados };
};

export const criarRoteiro = async (req, res) => {
  try {
    const { dados, erro, pessoasIds } = await dadosDaRota(req.body);
    if (erro) return res.status(400).json({ error: erro });
    if (!temAcao(req.usuario, "roteiros.verTodos") && !pessoasIds.includes(String(req.usuario.id))) {
      return res.status(400).json({ error: "Você precisa estar entre as pessoas da rota que criar." });
    }
    const roteiro = await Roteiro.create({
      ...dados,
      status: "AGENDADA",
      criadoPorId: req.usuario.id,
      todosDias: true,
      diasSemana: [],
    });
    await salvarPessoas(roteiro.id, pessoasIds);
    // Paradas já na criação: [lojaId, ...] na ordem
    const paradas = Array.isArray(req.body.paradas) ? req.body.paradas.filter(Boolean) : [];
    if (paradas.length) {
      await RoteiroItem.bulkCreate(
        paradas.map((lojaId, ordem) => ({ roteiroId: roteiro.id, tipo: "LOJA", lojaId, ordem })),
      );
    }
    res.locals.entityId = roteiro.id;
    res.status(201).json(await obterRoteiroCompleto(roteiro.id));
  } catch (error) {
    console.error("Erro ao criar rota:", error);
    res.status(500).json({ error: "Erro ao criar a rota" });
  }
};

export const atualizarRoteiro = async (req, res) => {
  try {
    const roteiro = await Roteiro.findByPk(req.params.id);
    if (!roteiro) return res.status(404).json({ error: "Rota não encontrada" });
    if (roteiro.status === "FINALIZADA") return res.status(400).json({ error: "Rota finalizada não pode ser editada." });
    if (!(await podeEditarRota(req.usuario, roteiro))) return res.status(403).json({ error: "Você só edita as rotas que criou ou em que está." });
    const { dados, erro, pessoasIds } = await dadosDaRota(req.body, roteiro);
    if (erro) return res.status(400).json({ error: erro });
    if (roteiro.status === "EM_ANDAMENTO") {
      // Em andamento: nome, fim previsto e pessoas (a principal, o veículo e o início já valeram)
      await roteiro.update({ nome: dados.nome, previsaoFim: dados.previsaoFim });
      const comPrincipal = pessoasIds.includes(String(roteiro.usuarioId))
        ? pessoasIds
        : [String(roteiro.usuarioId), ...pessoasIds];
      await salvarPessoas(roteiro.id, comPrincipal);
    } else {
      await roteiro.update({ ...dados, ativo: req.body.ativo ?? roteiro.ativo });
      await salvarPessoas(roteiro.id, pessoasIds);
    }
    res.json(await obterRoteiroCompleto(roteiro.id));
  } catch (error) {
    console.error("Erro ao atualizar rota:", error);
    res.status(500).json({ error: "Erro ao atualizar a rota" });
  }
};

export const excluirRoteiro = async (req, res) => {
  try {
    const roteiro = await Roteiro.findByPk(req.params.id);
    if (!roteiro) return res.status(404).json({ error: "Roteiro não encontrado" });
    if (roteiro.status === "EM_ANDAMENTO") {
      return res.status(400).json({ error: "A rota está em andamento: o motorista precisa finalizar." });
    }

    // Envios dessa rota voltam a ficar sem rota
    await Envio.update({ roteiroId: null }, { where: { roteiroId: roteiro.id } });
    await roteiro.destroy();
    res.json({ message: "Roteiro removido com sucesso" });
  } catch (error) {
    console.error("Erro ao excluir roteiro:", error);
    res.status(500).json({ error: "Erro ao excluir roteiro" });
  }
};

export const criarItemRoteiro = async (req, res) => {
  try {
    const { roteiroId } = req.params;
    const { tipo, lojaId, anotacao, ordem } = req.body;
    const roteiro = await Roteiro.findByPk(roteiroId);

    if (!roteiro) return res.status(404).json({ error: "Roteiro não encontrado" });
    if (!(await usuarioPodeAcessar(req, roteiro))) {
      return res.status(403).json({ error: "Acesso negado ao roteiro" });
    }

    const tipoFinal = tipo === "ANOTACAO" ? "ANOTACAO" : "LOJA";
    if (tipoFinal === "LOJA" && !lojaId) {
      return res.status(400).json({ error: "Selecione uma loja" });
    }
    if (tipoFinal === "ANOTACAO" && !String(anotacao || "").trim()) {
      return res.status(400).json({ error: "Informe a anotação" });
    }

    const totalItens = await RoteiroItem.count({ where: { roteiroId } });
    const item = await RoteiroItem.create({
      roteiroId,
      tipo: tipoFinal,
      lojaId: tipoFinal === "LOJA" ? lojaId : null,
      anotacao: tipoFinal === "ANOTACAO" ? String(anotacao).trim() : anotacao || null,
      ordem: ordem ?? totalItens,
    });

    res.locals.entityId = item.id;
    res.status(201).json(await obterRoteiroCompleto(roteiroId));
  } catch (error) {
    console.error("Erro ao criar item do roteiro:", error);
    res.status(500).json({ error: "Erro ao criar item do roteiro" });
  }
};

export const atualizarItemRoteiro = async (req, res) => {
  try {
    const item = await RoteiroItem.findByPk(req.params.id);
    if (!item) return res.status(404).json({ error: "Item não encontrado" });

    const roteirosIds = [item.roteiroId, req.body.roteiroId].filter(Boolean);
    const roteiros = await Roteiro.findAll({ where: { id: { [Op.in]: roteirosIds } } });
    const acessos = await Promise.all(roteiros.map((roteiro) => usuarioPodeAcessar(req, roteiro)));
    if (acessos.some((pode) => !pode)) {
      return res.status(403).json({ error: "Acesso negado ao roteiro" });
    }

    await item.update({
      roteiroId: req.body.roteiroId ?? item.roteiroId,
      ordem: req.body.ordem ?? item.ordem,
      lojaId: req.body.lojaId !== undefined ? req.body.lojaId : item.lojaId,
      anotacao:
        req.body.anotacao !== undefined ? String(req.body.anotacao).trim() : item.anotacao,
    });

    res.json(await obterRoteiroCompleto(item.roteiroId));
  } catch (error) {
    console.error("Erro ao atualizar item do roteiro:", error);
    res.status(500).json({ error: "Erro ao atualizar item do roteiro" });
  }
};

export const excluirItemRoteiro = async (req, res) => {
  try {
    const item = await RoteiroItem.findByPk(req.params.id);
    if (!item) return res.status(404).json({ error: "Item não encontrado" });

    const roteiroId = item.roteiroId;
    const roteiro = await Roteiro.findByPk(roteiroId);
    if (!(await usuarioPodeAcessar(req, roteiro))) {
      return res.status(403).json({ error: "Acesso negado ao roteiro" });
    }

    await item.destroy();
    res.json(await obterRoteiroCompleto(roteiroId));
  } catch (error) {
    console.error("Erro ao excluir item do roteiro:", error);
    res.status(500).json({ error: "Erro ao excluir item do roteiro" });
  }
};

export const concluirItemRoteiro = async (req, res) => {
  try {
    const item = await RoteiroItem.findByPk(req.params.id);
    if (!item) return res.status(404).json({ error: "Item não encontrado" });

    const roteiro = await Roteiro.findByPk(item.roteiroId);
    if (!roteiro || !(await usuarioPodeAcessar(req, roteiro))) {
      return res.status(403).json({ error: "Acesso negado ao roteiro" });
    }

    const concluido = req.body.concluido !== false;
    const agora = new Date();
    // Feito sem ter marcado "cheguei": conta a chegada agora
    if (concluido && !item.chegadaEm) await fecharParadaAberta(item.roteiroId, agora, null, item.id);
    await item.update({
      concluido,
      concluidoEm: concluido ? agora : null,
      maquinasConcluidas: concluido ? item.maquinasConcluidas : [],
      ...(concluido && !item.chegadaEm ? { chegadaEm: agora, chegadaOrigem: "ENTREGA" } : {}),
    });

    res.json(await obterRoteiroCompleto(item.roteiroId));
  } catch (error) {
    console.error("Erro ao concluir item do roteiro:", error);
    res.status(500).json({ error: "Erro ao concluir item do roteiro" });
  }
};

export const concluirMaquinaRoteiro = async (req, res) => {
  try {
    const item = await RoteiroItem.findByPk(req.params.id);
    if (!item) return res.status(404).json({ error: "Item não encontrado" });

    const roteiro = await Roteiro.findByPk(item.roteiroId);
    if (!roteiro || !(await usuarioPodeAcessar(req, roteiro))) {
      return res.status(403).json({ error: "Acesso negado ao roteiro" });
    }

    if (item.tipo !== "LOJA" || !item.lojaId) {
      return res.status(400).json({ error: "Este item não é uma loja do roteiro" });
    }

    const { maquinaId } = req.params;
    const { movimentacaoId } = req.body;
    const maquina = await Maquina.findOne({
      where: { id: maquinaId, lojaId: item.lojaId },
    });
    if (!maquina) {
      return res
        .status(400)
        .json({ error: "Máquina não pertence à loja deste roteiro" });
    }

    // maquinasConcluidas guarda { maquinaId, movimentacaoId } por máquina,
    // pra saber exatamente qual movimentação resultou da conclusão (caso a
    // mesma máquina apareça de novo no roteiro, "a última movimentação da
    // máquina" pegaria a errada). Registros antigos (só o id em texto) ainda
    // são aceitos e migrados de forma transparente aqui.
    const listaAtual = Array.isArray(item.maquinasConcluidas)
      ? item.maquinasConcluidas
      : [];
    const mapaConcluidas = new Map(
      listaAtual.map((registro) =>
        typeof registro === "string"
          ? [registro, null]
          : [String(registro.maquinaId), registro.movimentacaoId ?? null],
      ),
    );
    mapaConcluidas.set(
      String(maquinaId),
      movimentacaoId ? String(movimentacaoId) : null,
    );

    const maquinasDaLoja = await Maquina.findAll({
      where: { lojaId: item.lojaId },
      attributes: ["id"],
    });
    const lojaConcluida =
      maquinasDaLoja.length > 0 &&
      maquinasDaLoja.every((maquinaLoja) =>
        mapaConcluidas.has(String(maquinaLoja.id)),
      );

    await item.update({
      maquinasConcluidas: [...mapaConcluidas.entries()].map(
        ([maquinaId, movimentacaoId]) => ({ maquinaId, movimentacaoId }),
      ),
      concluido: lojaConcluida,
      concluidoEm: lojaConcluida ? new Date() : null,
    });

    res.json(await obterRoteiroCompleto(item.roteiroId));
  } catch (error) {
    console.error("Erro ao concluir máquina do roteiro:", error);
    res.status(500).json({ error: "Erro ao concluir máquina do roteiro" });
  }
};

// ---------- Cheguei / saí da loja e períodos ----------

// Parada da rota em andamento de quem está nela
const carregarParadaDaPessoa = async (req) => {
  const item = await RoteiroItem.findByPk(req.params.id);
  if (!item) return { status: 404, erro: "Parada não encontrada" };
  const rota = await Roteiro.findByPk(item.roteiroId);
  if (!rota || !(await usuarioPodeAcessar(req, rota))) return { status: 403, erro: "Essa rota não é sua." };
  if (rota.status !== "EM_ANDAMENTO") return { status: 409, erro: "A rota precisa estar em andamento." };
  if (item.tipo !== "LOJA") return { status: 400, erro: "Essa parada não é uma loja." };
  return { item, rota };
};

// Cheguei na loja (desfazer: { desfazer: true }). Chegar numa loja = saiu da anterior
export const marcarChegadaParada = async (req, res) => {
  try {
    const { item, rota, erro, status } = await carregarParadaDaPessoa(req);
    if (erro) return res.status(status).json({ error: erro });
    if (req.body?.desfazer) {
      await item.update({ chegadaEm: null, chegadaOrigem: null, saidaEm: null });
    } else {
      if (item.chegadaEm) return res.status(409).json({ error: "A chegada nessa loja já foi marcada." });
      const agora = new Date();
      await fecharParadaAberta(rota.id, agora, null, item.id);
      await item.update({ chegadaEm: agora, chegadaOrigem: "BOTAO", saidaEm: null });
    }
    res.json(await obterRoteiroCompleto(rota.id));
  } catch (error) {
    console.error("Erro ao marcar chegada:", error);
    res.status(500).json({ error: "Erro ao marcar a chegada" });
  }
};

// Saí da loja (desfazer: { desfazer: true })
export const marcarSaidaParada = async (req, res) => {
  try {
    const { item, rota, erro, status } = await carregarParadaDaPessoa(req);
    if (erro) return res.status(status).json({ error: erro });
    if (req.body?.desfazer) {
      await item.update({ saidaEm: null });
    } else {
      if (item.saidaEm) return res.status(409).json({ error: "A saída dessa loja já foi marcada." });
      const agora = new Date();
      // Saiu sem marcar a chegada: conta as duas agora
      await item.update({
        saidaEm: agora,
        ...(item.chegadaEm ? {} : { chegadaEm: agora, chegadaOrigem: "BOTAO" }),
      });
    }
    res.json(await obterRoteiroCompleto(rota.id));
  } catch (error) {
    console.error("Erro ao marcar saída:", error);
    res.status(500).json({ error: "Erro ao marcar a saída" });
  }
};

// Movimentação numa loja = chegou nela (nas rotas em andamento de quem fez,
// que passam por essa loja e ainda não tinham a chegada). Sai da anterior.
export const marcarChegadaPelaMovimentacao = async (usuarioId, lojaId) => {
  if (!usuarioId || !lojaId) return;
  const vinculos = await RoteiroUsuario.findAll({ where: { usuarioId }, attributes: ["roteiroId"] });
  const rotas = await Roteiro.findAll({
    where: {
      status: "EM_ANDAMENTO",
      [Op.or]: [{ usuarioId }, { id: vinculos.map((v) => v.roteiroId) }],
    },
    attributes: ["id"],
  });
  if (!rotas.length) return;
  const paradas = await RoteiroItem.findAll({
    where: { roteiroId: rotas.map((r) => r.id), tipo: "LOJA", lojaId, chegadaEm: null },
    order: [["ordem", "ASC"]],
  });
  const agora = new Date();
  const feitas = new Set();
  for (const parada of paradas) {
    if (feitas.has(parada.roteiroId)) continue; // a mesma loja duas vezes: a 1ª
    feitas.add(parada.roteiroId);
    await fecharParadaAberta(parada.roteiroId, agora, null, parada.id);
    await parada.update({ chegadaEm: agora, chegadaOrigem: "MOVIMENTACAO" });
  }
};

// Períodos que a pessoa vai fazer a rota: { inicio, fim, observacao }
export const adicionarPeriodoRota = async (req, res) => {
  try {
    const rota = await Roteiro.findByPk(req.params.id);
    if (!rota) return res.status(404).json({ error: "Rota não encontrada" });
    if (!(await usuarioPodeAcessar(req, rota))) return res.status(403).json({ error: "Essa rota não é sua." });
    if (rota.status === "FINALIZADA") return res.status(409).json({ error: "Essa rota já foi finalizada." });
    const inicio = new Date(req.body?.inicio);
    const fim = new Date(req.body?.fim);
    if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) {
      return res.status(400).json({ error: "Informe o início e o fim (data e hora)." });
    }
    if (fim <= inicio) return res.status(400).json({ error: "O fim tem que ser depois do início." });
    if (fim - inicio > 31 * 24 * 3600e3) return res.status(400).json({ error: "Período muito longo (máximo 31 dias)." });
    const periodo = {
      id: randomUUID(),
      inicio: inicio.toISOString(),
      fim: fim.toISOString(),
      usuarioId: req.usuario.id,
      usuarioNome: req.usuario.nome,
      observacao: String(req.body?.observacao || "").trim().slice(0, 200) || null,
    };
    const periodos = [...(rota.periodos || []), periodo].sort((a, b) => a.inicio.localeCompare(b.inicio));
    await rota.update({ periodos });
    res.status(201).json(await obterRoteiroCompleto(rota.id));
  } catch (error) {
    console.error("Erro ao adicionar período da rota:", error);
    res.status(500).json({ error: "Erro ao salvar o período" });
  }
};

// Tira um período: quem colocou ou a gestão
export const removerPeriodoRota = async (req, res) => {
  try {
    const rota = await Roteiro.findByPk(req.params.id);
    if (!rota) return res.status(404).json({ error: "Rota não encontrada" });
    const periodo = (rota.periodos || []).find((p) => p.id === req.params.periodoId);
    if (!periodo) return res.status(404).json({ error: "Período não encontrado" });
    if (String(periodo.usuarioId) !== String(req.usuario.id) && !temAcao(req.usuario, "roteiros.verTodos")) {
      return res.status(403).json({ error: "Só quem colocou o período pode tirar." });
    }
    await rota.update({ periodos: (rota.periodos || []).filter((p) => p.id !== periodo.id) });
    res.json(await obterRoteiroCompleto(rota.id));
  } catch (error) {
    console.error("Erro ao remover período da rota:", error);
    res.status(500).json({ error: "Erro ao tirar o período" });
  }
};
