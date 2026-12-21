import RegistroDinheiro from "../models/RegistroDinheiro.js";
import { Op, fn, col, cast, where as sequelizeWhere } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  GastoVariavel,
  MovimentacaoProduto,
  Movimentacao,
  Maquina,
  Loja,
  Usuario,
  Malote,
  FechamentoMensalRelatorio,
  LogAtividade,
} from "../models/index.js";
import { calcularGastoFixoProporcionalPeriodo } from "../services/gastoFixoService.js";
import { vincularMalotesAoRegistro } from "./maloteController.js";
import {
  calcularCustoMedioProdutos,
  buscarHistoricoCustoProduto,
  custoUnitarioNaData,
} from "../services/custoProdutoService.js";
import { limitesDe, restringirPeriodo } from "../permissoes/limites.js";
import { VendPagoFaturamentoDia, VendPagoTerminal } from "../models/index.js";
import { faturamentoTrocadoraNoPeriodo } from "./blynkController.js";

const inicioDoDia = (data) =>
  new Date(data.getFullYear(), data.getMonth(), data.getDate(), 0, 0, 0, 0);

const fimDoDia = (data) =>
  new Date(
    data.getFullYear(),
    data.getMonth(),
    data.getDate(),
    23,
    59,
    59,
    999,
  );

const normalizarValorMonetario = (valor) => {
  if (valor === null || valor === undefined || valor === "") return 0;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : 0;

  const valorNormalizado = String(valor)
    .replace(/\./g, "")
    .replace(",", ".")
    .replace(/[^0-9.-]/g, "");

  const numero = Number(valorNormalizado);
  return Number.isFinite(numero) ? numero : 0;
};

const normalizarInteiro = (valor) => {
  if (valor === null || valor === undefined || valor === "") return null;
  const numero = Number(String(valor).replace(/\D/g, ""));
  return Number.isFinite(numero) ? numero : null;
};

const calcularGastoVariavelPeriodo = async (lojaId, inicio, fim) => {
  const total = await GastoVariavel.sum("valor", {
    where: {
      [Op.and]: [sequelizeWhere(cast(col("lojaId"), "text"), String(lojaId))],
      dataInicio: { [Op.lte]: fim },
      dataFim: { [Op.gte]: inicio },
    },
  });

  return Number(total || 0);
};

const calcularGastoProdutosSaidaPeriodo = async (lojaId, inicio, fim) => {
  const itensVendidos = await MovimentacaoProduto.findAll({
    attributes: ["produtoId", "quantidadeSaiu"],
    include: [
      {
        model: Movimentacao,
        attributes: ["dataColeta"],
        required: true,
        where: {
          dataColeta: { [Op.between]: [inicio, fim] },
        },
        include: [
          {
            model: Maquina,
            as: "maquina",
            attributes: [],
            required: true,
            where: { lojaId },
          },
        ],
      },
    ],
    raw: true,
    nest: true,
  });

  const produtoIds = itensVendidos
    .filter((item) => Number(item.quantidadeSaiu || 0) > 0)
    .map((item) => item.produtoId);

  const [custoMedioPorProduto, historicoCusto] = await Promise.all([
    calcularCustoMedioProdutos(produtoIds, fim),
    buscarHistoricoCustoProduto(produtoIds),
  ]);

  const custoTotal = itensVendidos.reduce((acc, item) => {
    const qtd = Number(item.quantidadeSaiu || 0);
    if (qtd <= 0) return acc;

    const custo = custoUnitarioNaData(
      historicoCusto,
      custoMedioPorProduto,
      item.produtoId,
      item.Movimentacao?.dataColeta || fim,
    );
    return acc + qtd * custo;
  }, 0);

  return Number(custoTotal.toFixed(2));
};

const calcularGastosPeriodo = async (lojaId, inicio, fim) => {
  const [gastoFixoPeriodo, gastoVariavelPeriodo, gastoProdutosPeriodo] =
    await Promise.all([
      calcularGastoFixoProporcionalPeriodo(lojaId, inicio, fim),
      calcularGastoVariavelPeriodo(lojaId, inicio, fim),
      calcularGastoProdutosSaidaPeriodo(lojaId, inicio, fim),
    ]);

  const gastoTotalPeriodo = Number(
    (gastoFixoPeriodo + gastoVariavelPeriodo + gastoProdutosPeriodo).toFixed(2),
  );

  return {
    gastoFixoPeriodo,
    gastoVariavelPeriodo,
    gastoProdutosPeriodo,
    gastoTotalPeriodo,
  };
};

// Valor esperado pelo sistema: fichas das movimentações do período x valor
// da ficha de cada máquina (já calculado por movimentação em `valorFaturado`).
const calcularValorEsperadoSistema = async ({
  lojaId,
  maquinaId,
  registrarTotalLoja,
  inicio,
  fim,
}) => {
  let maquinaIds = [];

  if (registrarTotalLoja) {
    const maquinas = await Maquina.findAll({
      where: { lojaId },
      attributes: ["id"],
      raw: true,
    });
    maquinaIds = maquinas.map((maquina) => maquina.id);
  } else if (maquinaId) {
    maquinaIds = [maquinaId];
  }

  if (maquinaIds.length === 0) return 0;

  const total = await Movimentacao.sum("valorFaturado", {
    where: {
      maquinaId: { [Op.in]: maquinaIds },
      dataColeta: { [Op.between]: [inicio, fim] },
    },
  });

  return Number(total || 0);
};

// Quantidade de fichas esperada pelo sistema para comparar com as fichas
// informadas: soma das fichas coletadas nas movimentações do período. Total da
// loja: máquinas geradoras de receita da loja, exceto Cascata. Uma máquina:
// só ela.
const calcularQuantidadeFichasSistema = async ({ lojaId, maquinaId = null, inicio, fim }) => {
  if (maquinaId) {
    const total = await Movimentacao.sum("fichas", {
      where: { maquinaId, dataColeta: { [Op.between]: [inicio, fim] } },
    });
    return Number(total || 0);
  }
  const maquinas = await Maquina.findAll({
    where: { lojaId, geradoraReceita: true },
    attributes: ["id", "nome", "tipo"],
    raw: true,
  });

  const ehCascata = (maquina) =>
    String(maquina.tipo || "").trim().toLowerCase().includes("cascata") ||
    String(maquina.nome || "").trim().toLowerCase().includes("cascata");

  const maquinaIds = maquinas
    .filter((maquina) => !ehCascata(maquina))
    .map((maquina) => maquina.id);

  if (maquinaIds.length === 0) return 0;

  const total = await Movimentacao.sum("fichas", {
    where: {
      maquinaId: { [Op.in]: maquinaIds },
      dataColeta: { [Op.between]: [inicio, fim] },
    },
  });

  return Number(total || 0);
};

const includeRegistro = [
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
  { model: Maquina, as: "maquina", attributes: ["id", "codigo", "nome", "tipo"] },
  { model: Usuario, as: "contadoPor", attributes: ["id", "nome"] },
  { model: Usuario, as: "conferidoPor", attributes: ["id", "nome"] },
  { model: Usuario, as: "alertaBlinkResolvidoPor", attributes: ["id", "nome"] },
  {
    model: Usuario,
    as: "alertaFichasBlinkResolvidoPor",
    attributes: ["id", "nome"],
  },
];

// --- Editar / excluir (Admin/Dev ou quem ganhou a permissão) ---

// Dia (AAAA-MM-DD) do início/fim do registro. Eles são gravados como
// "dia T00:00:00" e "dia T23:59:59" no fuso do servidor (UTC no Render,
// Brasília no teste local); andar 6h para dentro do dia acerta nos dois.
const SEIS_HORAS = 6 * 60 * 60 * 1000;
const diaDoInicio = (valor) => new Date(new Date(valor).getTime() + SEIS_HORAS).toISOString().slice(0, 10);
const diaDoFim = (valor) => new Date(new Date(valor).getTime() - SEIS_HORAS).toISOString().slice(0, 10);

// Relatório mensal já fechado (Relatórios → Fechar mês) guarda os valores do
// mês. Mexer num registro desse mês deixaria o fechamento diferente do
// relatório, então editar/excluir é recusado.
const fechamentoQueTrava = async (registro, transaction) => {
  const fechamento = await FechamentoMensalRelatorio.findOne({
    where: {
      lojaId: registro.lojaId,
      dataInicio: { [Op.lte]: diaDoFim(registro.fim) },
      dataFim: { [Op.gte]: diaDoInicio(registro.inicio) },
    },
    order: [["dataInicio", "ASC"]],
    transaction,
  });
  if (!fechamento) return null;
  const mes = `${String(fechamento.mes).padStart(2, "0")}/${fechamento.ano}`;
  return `O mês ${mes} desta loja já foi fechado no relatório mensal, e o fechamento guardou os valores deste registro. Mexer nele agora deixaria o fechamento diferente do relatório.`;
};

const registrarLogDinheiro = (req, acao, detalhes) =>
  LogAtividade.create({
    usuarioId: req.usuario?.id,
    acao,
    entidade: "RegistroDinheiro",
    entidadeId: null, // id do registro é inteiro; vai nos detalhes
    detalhes,
    ipAddress: req.ip,
    userAgent: req.get("user-agent"),
  }).catch((err) => console.error("Erro ao criar log:", err));

const erroHttp = (status, mensagem) => Object.assign(new Error(mensagem), { status });

// ---------------------------------------------------------------------------
// Conferência por máquina (desde 09/12/2026). O fechamento é sempre de uma
// máquina: trocadora (dinheiro e cartão/Pix vêm do Blynk) ou geradora de
// dinheiro (vêm do Vending Pago). O dinheiro do malote contado é comparado
// com o dinheiro que a máquina marcou. Período em dias inteiros, horário de
// Brasília (00:00 a 23:59).
// ---------------------------------------------------------------------------
const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
const diaDe = (valor) => String(valor || "").slice(0, 10);
const diasEntre = (inicio, fim) =>
  Math.round((new Date(`${fim}T00:00:00Z`) - new Date(`${inicio}T00:00:00Z`)) / 86400000) + 1;
const hojeBrasilia = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dinheiro2 = (v) => Number(Number(v || 0).toFixed(2));

const faturamentoVendPago = async (maquinaId, inicio, fim) => {
  const terminal = await VendPagoTerminal.findOne({ where: { maquinaId } });
  if (!terminal) return null;
  const dias = await VendPagoFaturamentoDia.findAll({
    where: {
      dia: { [Op.between]: [inicio, fim] },
      [Op.or]: [{ tid: terminal.tid }, { nome: terminal.nome }],
    },
    raw: true,
  });
  const porDia = new Map();
  for (const d of dias) porDia.set(d.dia, d); // um por dia (tid ou nome)
  const soma = (campo) => [...porDia.values()].reduce((t, d) => t + Number(d[campo] || 0), 0) / 100;
  const ate = fim < hojeBrasilia() ? fim : hojeBrasilia();
  const diasNoPeriodo = ate >= inicio ? diasEntre(inicio, ate) : 0;
  return {
    terminal: terminal.nome,
    atualizadoEm: terminal.importadoEm || null,
    dinheiro: dinheiro2(soma("dinheiro")),
    credito: dinheiro2(soma("credito")),
    debito: dinheiro2(soma("debito")),
    pix: dinheiro2(soma("pix")),
    outros: dinheiro2(soma("outros")),
    cartaoPix: dinheiro2(soma("credito") + soma("debito") + soma("pix") + soma("outros")),
    diasSemDado: Math.max(0, diasNoPeriodo - porDia.size),
  };
};

// Fichas lançadas no sistema (movimentações) nas máquinas da loja que
// recebem ficha: todas menos as trocadoras e as Cascata
const ehCascataMaquina = (m) =>
  String(m.tipo || "").toLowerCase().includes("cascata") || String(m.nome || "").toLowerCase().includes("cascata");
export const fichasLancadasNaLoja = async (lojaId, inicio, fim) => {
  const maquinas = await Maquina.findAll({ where: { lojaId }, attributes: ["id", "nome", "tipo", "categoriaGeradora"], raw: true });
  const ids = maquinas.filter((m) => m.categoriaGeradora !== "TROCADORA" && !ehCascataMaquina(m)).map((m) => m.id);
  if (!ids.length) return 0;
  const total = await Movimentacao.sum("fichas", {
    where: {
      maquinaId: { [Op.in]: ids },
      dataColeta: { [Op.between]: [new Date(`${inicio}T00:00:00-03:00`), new Date(`${fim}T23:59:59-03:00`)] },
    },
  });
  return Number(total || 0);
};

// Tudo que a tela precisa para fechar a máquina no período
export const conferirMaquina = async (maquinaId, inicio, fim) => {
  const maquina = await Maquina.findByPk(maquinaId, {
    attributes: ["id", "codigo", "nome", "lojaId", "categoriaGeradora", "geradoraReceita"],
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome", "tipo"] }],
  });
  if (!maquina) return null;
  const ehTrocadora = maquina.categoriaGeradora === "TROCADORA";
  const avisos = [];
  let fonte = null;
  let origem = null;
  let dinheiroMaquina = null;
  let cartaoPix = null;
  let detalheCartao = null;
  let atualizadoEm = null;
  let fichasTrocadora = null;

  if (ehTrocadora) {
    const blynk = await faturamentoTrocadoraNoPeriodo(maquina.id, inicio, fim).catch((e) => {
      avisos.push(`Não foi possível ler o Blynk agora (${e.message}).`);
      return null;
    });
    if (blynk) {
      fonte = "BLYNK";
      origem = blynk.nomeNoBlynk;
      dinheiroMaquina = blynk.dinheiro;
      cartaoPix = blynk.cartaoPix;
      fichasTrocadora = blynk.fichas || null;
      if (blynk.diasSemLeitura > 0) {
        avisos.push(
          `O Blynk não tem o fechamento de ${blynk.diasSemLeitura} dia(s) do período: o sistema só guarda os dias desde 09/12/2026, e meses inteiros vêm exatos da trocadora. Prefira fechar por mês inteiro.`,
        );
      }
    } else if (!avisos.length) {
      avisos.push("Esta trocadora não está ligada a nenhuma trocadora do Blynk. Ligue na tela Blynk · Trocadoras.");
    }
  } else {
    const vp = await faturamentoVendPago(maquina.id, inicio, fim);
    if (vp) {
      fonte = "VENDPAGO";
      origem = vp.terminal;
      dinheiroMaquina = vp.dinheiro;
      cartaoPix = vp.cartaoPix;
      detalheCartao = { credito: vp.credito, debito: vp.debito, pix: vp.pix, outros: vp.outros };
      atualizadoEm = vp.atualizadoEm;
      if (vp.diasSemDado > 0) {
        avisos.push(
          `O Vending Pago não tem dados de ${vp.diasSemDado} dia(s) do período. Se a máquina vendeu nesses dias, importe o mês na tela Vending Pago.`,
        );
      }
    } else {
      avisos.push("Esta máquina não está ligada a nenhum terminal do Vending Pago. Ligue na tela Vending Pago.");
    }
  }

  const malotes = await Malote.findAll({
    where: { lojaId: maquina.lojaId, status: "CONTADO", registroDinheiroId: null },
    attributes: ["id", "numeroLacre", "numeroMalote", "valorContado", "dataRecolhimento", "dataContagem", "maquinaId"],
    order: [["dataContagem", "ASC"], ["numeroLacre", "ASC"]],
    raw: true,
  });
  const jaFechado = await RegistroDinheiro.findAll({
    where: {
      maquinaId: maquina.id,
      inicio: { [Op.lte]: new Date(`${fim}T23:59:59-03:00`) },
      fim: { [Op.gte]: new Date(`${inicio}T00:00:00-03:00`) },
    },
    attributes: ["id", "inicio", "fim", "valorDinheiro", "valorCartaoPix", "createdAt"],
    order: [["fim", "DESC"]],
    raw: true,
  });
  const ultimo = await RegistroDinheiro.findOne({ where: { maquinaId: maquina.id }, attributes: ["fim"], order: [["fim", "DESC"]], raw: true });
  const trocadorasNaLoja = ehTrocadora
    ? await Maquina.count({ where: { lojaId: maquina.lojaId, ativo: true, categoriaGeradora: "TROCADORA" } })
    : 0;

  return {
    maquina: { id: maquina.id, codigo: maquina.codigo, nome: maquina.nome, tipo: ehTrocadora ? "TROCADORA" : "MAQUINA" },
    loja: maquina.loja ? { id: maquina.loja.id, nome: maquina.loja.nome, tipo: maquina.loja.tipo } : null,
    periodo: { inicio, fim },
    fonte,
    origem,
    dinheiroMaquina,
    cartaoPix,
    detalheCartao,
    atualizadoEm,
    fichasTrocadora,
    ultimoFim: ultimo?.fim || null,
    jaFechado,
    avisos,
    trocadorasNaLoja,
    malotes: malotes.map((m) => ({ ...m, valorContado: Number(m.valorContado || 0) })),
  };
};

const registroDinheiroController = {
  // GET /registro-dinheiro/fechamentos?inicio=AAAA-MM-DD&fim=AAAA-MM-DD
  // Máquinas que fecham dinheiro (trocadoras e geradoras), por shopping e
  // loja, com os fechamentos que encostam no período
  async fechamentos(req, res) {
    try {
      const inicio = diaDe(req.query.inicio);
      const fim = diaDe(req.query.fim);
      if (!DIA_RE.test(inicio) || !DIA_RE.test(fim) || fim < inicio) {
        return res.status(400).json({ error: "Período inválido." });
      }
      const maquinas = await Maquina.findAll({
        where: { ativo: true, geradoraReceita: true, lojaId: { [Op.ne]: null } },
        attributes: ["id", "codigo", "nome", "lojaId", "categoriaGeradora"],
        include: [
          {
            model: Loja,
            as: "loja",
            attributes: ["id", "nome", "tipo", "shoppingId"],
            where: { ativo: true },
            include: [{ association: "shopping", attributes: ["id", "nome"], required: false }],
          },
        ],
        order: [["codigo", "ASC"]],
      });
      const registros = await RegistroDinheiro.findAll({
        where: {
          inicio: { [Op.lte]: new Date(`${fim}T23:59:59-03:00`) },
          fim: { [Op.gte]: new Date(`${inicio}T00:00:00-03:00`) },
        },
        attributes: ["id", "lojaId", "maquinaId", "registrarTotalLoja", "inicio", "fim", "valorDinheiro", "valorCartaoPix", "diferenca", "fonteConferencia", "createdAt"],
        order: [["fim", "DESC"]],
        raw: true,
      });
      const resumo = (r) => ({
        id: r.id,
        inicio: r.inicio,
        fim: r.fim,
        total: dinheiro2(Number(r.valorDinheiro || 0) + Number(r.valorCartaoPix || 0)),
        diferenca: r.fonteConferencia ? dinheiro2(r.diferenca) : null,
      });
      return res.json({
        periodo: { inicio, fim },
        maquinas: maquinas.map((m) => ({
          id: m.id,
          codigo: m.codigo,
          nome: m.nome,
          tipo: m.categoriaGeradora === "TROCADORA" ? "TROCADORA" : "MAQUINA",
          loja: { id: m.loja.id, nome: m.loja.nome, tipo: m.loja.tipo },
          shopping: m.loja.shopping ? { id: m.loja.shopping.id, nome: m.loja.shopping.nome } : null,
          fechamentos: registros.filter((r) => r.maquinaId === m.id).map(resumo),
        })),
        // Registros antigos de "total da loja" (antes de 09/12/2026)
        totaisDeLoja: registros.filter((r) => r.registrarTotalLoja).map((r) => ({ lojaId: r.lojaId, ...resumo(r) })),
      });
    } catch (err) {
      console.error("[RegistrarDinheiro] fechamentos:", err);
      return res.status(500).json({ error: "Não foi possível listar os fechamentos." });
    }
  },

  // GET /registro-dinheiro/conferencia-loja?lojaId=&inicio=&fim=
  // Todas as máquinas que fecham dinheiro na loja (trocadoras e geradoras),
  // os malotes contados e livres, e as fichas: trocadoras (Blynk) x lançadas
  async conferenciaLoja(req, res) {
    try {
      const inicio = diaDe(req.query.inicio);
      const fim = diaDe(req.query.fim);
      if (!req.query.lojaId || !DIA_RE.test(inicio) || !DIA_RE.test(fim) || fim < inicio) {
        return res.status(400).json({ error: "Escolha a loja e um período válido." });
      }
      const loja = await Loja.findByPk(req.query.lojaId, { attributes: ["id", "nome", "tipo"] });
      if (!loja) return res.status(404).json({ error: "Loja não encontrada." });
      const maquinas = await Maquina.findAll({
        where: { lojaId: loja.id, ativo: true, geradoraReceita: true },
        attributes: ["id", "codigo", "categoriaGeradora"],
        raw: true,
      });
      maquinas.sort(
        (a, b) =>
          (a.categoriaGeradora === "TROCADORA" ? 0 : 1) - (b.categoriaGeradora === "TROCADORA" ? 0 : 1) ||
          String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }),
      );
      const conferencias = await Promise.all(maquinas.map((m) => conferirMaquina(m.id, inicio, fim)));
      const lista = conferencias.filter(Boolean);
      const malotes = lista[0]?.malotes || [];
      const trocadoras = lista.filter((c) => c.maquina.tipo === "TROCADORA");
      let fichas = null;
      if (trocadoras.length) {
        const comFichas = trocadoras.filter((c) => c.fichasTrocadora?.quantidade != null);
        const soltas = comFichas.reduce((t, c) => t + c.fichasTrocadora.quantidade, 0);
        const lancadas = await fichasLancadasNaLoja(loja.id, inicio, fim);
        fichas = {
          trocadoras: soltas,
          exato: comFichas.length === trocadoras.length && comFichas.every((c) => c.fichasTrocadora.exato),
          lancadas,
          diferenca: comFichas.length ? lancadas - soltas : null,
          semBlynk: trocadoras.length - comFichas.length,
        };
      }
      return res.json({
        loja: { id: loja.id, nome: loja.nome, tipo: loja.tipo },
        periodo: { inicio, fim },
        maquinas: lista.map(({ malotes: _m, ...c }) => c),
        malotes,
        fichas,
      });
    } catch (err) {
      console.error("[RegistrarDinheiro] conferência da loja:", err);
      return res.status(500).json({ error: "Não foi possível buscar os valores da loja." });
    }
  },

  // GET /registro-dinheiro/conferencia?maquinaId=&inicio=AAAA-MM-DD&fim=AAAA-MM-DD
  async conferencia(req, res) {
    try {
      const inicio = diaDe(req.query.inicio);
      const fim = diaDe(req.query.fim);
      if (!req.query.maquinaId || !DIA_RE.test(inicio) || !DIA_RE.test(fim) || fim < inicio) {
        return res.status(400).json({ error: "Escolha a máquina e um período válido." });
      }
      const dados = await conferirMaquina(req.query.maquinaId, inicio, fim);
      if (!dados) return res.status(404).json({ error: "Máquina não encontrada." });
      return res.json(dados);
    } catch (err) {
      console.error("[RegistrarDinheiro] conferência:", err);
      return res.status(500).json({ error: "Não foi possível buscar os valores da máquina." });
    }
  },

  // PUT /registro-dinheiro/:id — corrige os valores contados. Loja, máquina e
  // período não mudam (o valor esperado e os gastos do período dependem
  // deles): para isso, exclua e registre de novo.
  async editar(req, res) {
    const transaction = await sequelize.transaction();
    try {
      const registro = await RegistroDinheiro.findByPk(req.params.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!registro) throw erroHttp(404, "Registro não encontrado.");

      const trava = await fechamentoQueTrava(registro, transaction);
      if (trava) throw erroHttp(400, `Não dá para editar. ${trava}`);

      const b = req.body || {};
      const tem = (campo) => Object.prototype.hasOwnProperty.call(b, campo);
      const lerValor = (campo) => {
        if (!tem(campo)) return Number(registro[campo] || 0);
        const v = b[campo];
        if (v === null || v === "") return 0;
        const n = typeof v === "number" ? v : normalizarValorMonetario(v);
        if (!Number.isFinite(n) || n < 0) throw erroHttp(400, "Valor inválido.");
        return Number(n.toFixed(2));
      };

      const valorDinheiro = lerValor("valorDinheiro");
      const valorCartaoPix = lerValor("valorCartaoPix");
      const valorBlink = lerValor("valorBlink");

      let quantidadeFichasBlink = registro.quantidadeFichasBlink;
      if (tem("quantidadeFichasBlink")) {
        const v = b.quantidadeFichasBlink;
        if (v === null || v === "") quantidadeFichasBlink = null;
        else {
          const n = Number(v);
          if (!Number.isInteger(n) || n < 0) throw erroHttp(400, "Quantidade de fichas inválida.");
          quantidadeFichasBlink = n;
        }
      }

      let conferidoPorId = registro.conferidoPorId;
      if (tem("conferidoPorId")) {
        conferidoPorId = b.conferidoPorId || null;
        if (conferidoPorId && conferidoPorId !== registro.conferidoPorId) {
          const conferente = await Usuario.findOne({
            where: { id: conferidoPorId, ativo: true },
            transaction,
          });
          if (!conferente) throw erroHttp(400, "Usuário de 'quem conferiu' inválido ou inativo.");
        }
      }

      // Recalcula o que depende dos valores (mesma conta do criar)
      const percentual = Math.min(Math.max(Number(registro.percentualTaxaCartaoMedia || 0), 0), 100);
      const taxaDeCartao = Number((valorCartaoPix * (percentual / 100)).toFixed(2));
      const valorCartaoPixLiquido = Number(Math.max(valorCartaoPix - taxaDeCartao, 0).toFixed(2));
      const blinkConta = registro.blinkNoTotal ? valorBlink : 0;
      const esperado = registro.valorEsperadoSistema;
      const diferenca =
        esperado === null || esperado === undefined
          ? registro.diferenca
          : Number((valorDinheiro + valorCartaoPix + blinkConta - Number(esperado)).toFixed(2));
      // Registros antigos (Blink só comparação) mantêm a comparação antiga
      const diferencaBlink =
        registro.blinkNoTotal || registro.diferencaBlink === null
          ? registro.diferencaBlink
          : Number((valorDinheiro + valorCartaoPix - valorBlink).toFixed(2));
      const diferencaFichasBlink =
        quantidadeFichasBlink === null || registro.quantidadeFichasSistema === null
          ? null
          : Number(registro.quantidadeFichasSistema) - quantidadeFichasBlink;

      const dados = {
        valorDinheiro,
        valorCartaoPix,
        valorBlink,
        taxaDeCartao,
        valorCartaoPixLiquido,
        diferenca,
        diferencaBlink,
        quantidadeFichasBlink,
        diferencaFichasBlink,
        conferidoPorId,
        observacoes: tem("observacoes") ? (b.observacoes ? String(b.observacoes) : null) : registro.observacoes,
        comprovanteUrl: tem("comprovanteUrl")
          ? (b.comprovanteUrl ? String(b.comprovanteUrl).trim() : null)
          : registro.comprovanteUrl,
      };
      // Divergência mudou: o alerta "resolvido" volta a valer
      if (Number(diferencaBlink) !== Number(registro.diferencaBlink)) {
        dados.alertaBlinkResolvidoEm = null;
        dados.alertaBlinkResolvidoPorId = null;
      }
      if (diferencaFichasBlink !== registro.diferencaFichasBlink) {
        dados.alertaFichasBlinkResolvidoEm = null;
        dados.alertaFichasBlinkResolvidoPorId = null;
      }

      const antes = {
        valorDinheiro: registro.valorDinheiro,
        valorCartaoPix: registro.valorCartaoPix,
        valorBlink: registro.valorBlink,
        quantidadeFichasBlink: registro.quantidadeFichasBlink,
        conferidoPorId: registro.conferidoPorId,
        observacoes: registro.observacoes,
      };
      await registro.update(dados, { transaction });
      await transaction.commit();

      registrarLogDinheiro(req, "EDITAR_REGISTRO_DINHEIRO", {
        registroId: registro.id,
        lojaId: registro.lojaId,
        antes,
        depois: req.body,
      });

      const registroCompleto = await RegistroDinheiro.findByPk(registro.id, {
        include: includeRegistro,
      });
      return res.json(registroCompleto);
    } catch (err) {
      await transaction.rollback();
      if (err.status) return res.status(err.status).json({ error: err.message });
      console.error("[RegistroDinheiro] Erro ao editar:", err);
      return res.status(500).json({ error: "Erro ao editar registro", details: err.message });
    }
  },

  // GET /registro-dinheiro/:id/exclusao — o que excluir vai desfazer (ou por
  // que não dá), para a tela mostrar antes de confirmar.
  async previaExclusao(req, res) {
    try {
      const registro = await RegistroDinheiro.findByPk(req.params.id);
      if (!registro) return res.status(404).json({ error: "Registro não encontrado." });
      const [trava, malotes, gastos] = await Promise.all([
        fechamentoQueTrava(registro),
        Malote.findAll({ where: { registroDinheiroId: registro.id }, attributes: ["numeroLacre", "numeroMalote", "valorContado"] }),
        GastoVariavel.findAll({ where: { registroDinheiroId: registro.id }, attributes: ["nome", "valor"] }),
      ]);
      return res.json({
        podeExcluir: !trava,
        motivo: trava,
        malotes: malotes.map((m) => ({ numeroLacre: m.numeroLacre, numeroMalote: m.numeroMalote, valor: Number(m.valorContado || 0) })),
        gastosVariaveis: gastos.map((g) => ({ nome: g.nome, valor: Number(g.valor || 0) })),
      });
    } catch (err) {
      return res.status(500).json({ error: "Erro ao verificar exclusão", details: err.message });
    }
  },

  // DELETE /registro-dinheiro/:id — apaga o registro e desfaz o que ele
  // mexeu. Relatórios, ranking, gráficos, totais e alertas Blink são
  // calculados a partir dos registros, então se acertam sozinhos. Fica:
  // - malotes usados voltam a "Contado" (disponíveis para outro registro);
  // - gastos variáveis lançados junto com o registro são apagados, e saem
  //   também dos gastos guardados nos registros da loja feitos depois que os
  //   contaram;
  // - recusa se o mês da loja já foi fechado no relatório mensal.
  async excluir(req, res) {
    const transaction = await sequelize.transaction();
    try {
      const registro = await RegistroDinheiro.findByPk(req.params.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!registro) throw erroHttp(404, "Registro não encontrado.");

      const trava = await fechamentoQueTrava(registro, transaction);
      if (trava) throw erroHttp(400, `Não dá para excluir. ${trava}`);

      // 1) Malotes voltam a ficar disponíveis
      const [malotesLiberados] = await Malote.update(
        { status: "CONTADO", registroDinheiroId: null },
        { where: { registroDinheiroId: registro.id }, transaction },
      );

      // 2) Gastos variáveis do registro: tira dos registros posteriores da
      //    loja que os somaram (mesma regra de sobreposição do cálculo) e apaga
      const gastos = await GastoVariavel.findAll({
        where: { registroDinheiroId: registro.id },
        transaction,
      });
      let registrosAjustados = 0;
      if (gastos.length) {
        const posteriores = await RegistroDinheiro.findAll({
          where: {
            lojaId: registro.lojaId,
            registrarTotalLoja: true,
            id: { [Op.ne]: registro.id },
            createdAt: { [Op.gt]: registro.createdAt },
          },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        for (const outro of posteriores) {
          const ini = inicioDoDia(new Date(outro.inicio));
          const fim = fimDoDia(new Date(outro.fim));
          const tirar = gastos
            .filter((g) => new Date(g.dataInicio) <= fim && new Date(g.dataFim) >= ini)
            .reduce((acc, g) => acc + Number(g.valor || 0), 0);
          if (tirar <= 0) continue;
          await outro.update(
            {
              gastoVariavelPeriodo: Number(Math.max(Number(outro.gastoVariavelPeriodo || 0) - tirar, 0).toFixed(2)),
              gastoTotalPeriodo: Number(Math.max(Number(outro.gastoTotalPeriodo || 0) - tirar, 0).toFixed(2)),
            },
            { transaction },
          );
          registrosAjustados += 1;
        }
        await GastoVariavel.destroy({ where: { registroDinheiroId: registro.id }, transaction });
      }

      const resumo = {
        registroId: registro.id,
        lojaId: registro.lojaId,
        maquinaId: registro.maquinaId,
        registrarTotalLoja: registro.registrarTotalLoja,
        inicio: registro.inicio,
        fim: registro.fim,
        valorDinheiro: registro.valorDinheiro,
        valorCartaoPix: registro.valorCartaoPix,
        valorBlink: registro.valorBlink,
        malotesLiberados,
        gastosVariaveisApagados: gastos.length,
        registrosAjustados,
      };

      // 3) O registro
      await registro.destroy({ transaction });
      await transaction.commit();

      registrarLogDinheiro(req, "EXCLUIR_REGISTRO_DINHEIRO", resumo);
      return res.json({ ok: true, ...resumo });
    } catch (err) {
      await transaction.rollback();
      if (err.status) return res.status(err.status).json({ error: err.message });
      console.error("[RegistroDinheiro] Erro ao excluir:", err);
      return res.status(500).json({ error: "Erro ao excluir registro", details: err.message });
    }
  },


  async criar(req, res) {
    try {
      const {
        loja,
        maquina,
        registrarTotalLoja,
        inicio,
        fim,
        valorDinheiro,
        valorCartaoPix,
        valorBlink,
        quantidadeFichasBlink,
        percentualTaxaCartaoMedia,
        observacoes,
        conferidoPorId,
        comprovanteUrl,
        gastosVariaveis = [],
        maloteIds = [],
      } = req.body;

      const ehRegistroTotalLoja = !!registrarTotalLoja;
      if (!ehRegistroTotalLoja && !maquina) {
        return res.status(400).json({ error: "Escolha a máquina do fechamento." });
      }

      console.log("[RegistrarDinheiro] Dados recebidos:", req.body);

      if (!loja || !inicio || !fim) {
        console.error("[RegistrarDinheiro] Campos obrigatórios ausentes");
        return res
          .status(400)
          .json({ error: "Campos obrigatórios ausentes: loja, início e fim." });
      }

      const inicioPeriodo = new Date(inicio);
      const fimPeriodo = new Date(fim);

      if (
        Number.isNaN(inicioPeriodo.getTime()) ||
        Number.isNaN(fimPeriodo.getTime())
      ) {
        return res.status(400).json({ error: "Período inválido." });
      }

      if (fimPeriodo < inicioPeriodo) {
        return res
          .status(400)
          .json({ error: "Data fim não pode ser menor que data início." });
      }

      if (conferidoPorId) {
        const conferente = await Usuario.findOne({
          where: { id: conferidoPorId, ativo: true },
        });
        if (!conferente) {
          return res
            .status(400)
            .json({
              error: "Usuário informado em 'quem conferiu' inválido ou inativo",
            });
        }
      }

      if (!Array.isArray(gastosVariaveis)) {
        return res
          .status(400)
          .json({ error: "gastosVariaveis deve ser um array." });
      }

      const gastosVariaveisNormalizados = gastosVariaveis
        .map((item) => ({
          nome: String(item?.nome || "").trim(),
          valor: normalizarValorMonetario(item?.valor),
          observacao: item?.observacao ? String(item.observacao).trim() : null,
        }))
        .filter((item) => item.nome.length > 0);

      const totalGastosVariaveisNovos = ehRegistroTotalLoja
        ? gastosVariaveisNormalizados.reduce(
            (acc, item) => acc + Number(item.valor || 0),
            0,
          )
        : 0;

      const gastosPeriodo = ehRegistroTotalLoja
        ? await calcularGastosPeriodo(
            loja,
            inicioDoDia(inicioPeriodo),
            fimDoDia(fimPeriodo),
          )
        : {
            gastoFixoPeriodo: 0,
            gastoVariavelPeriodo: 0,
            gastoProdutosPeriodo: 0,
            gastoTotalPeriodo: 0,
          };

      const gastoVariavelPeriodoFinal = Number(
        (
          gastosPeriodo.gastoVariavelPeriodo + totalGastosVariaveisNovos
        ).toFixed(2),
      );
      const gastoTotalPeriodoFinal = Number(
        (
          gastosPeriodo.gastoFixoPeriodo +
          gastoVariavelPeriodoFinal +
          gastosPeriodo.gastoProdutosPeriodo
        ).toFixed(2),
      );

      // Fechamento por máquina: dinheiro da máquina e cartão/Pix vêm do Blynk
      // (trocadora) ou do Vending Pago (geradora), lidos aqui no servidor
      const conferencia = ehRegistroTotalLoja
        ? null
        : await conferirMaquina(maquina, diaDe(inicio), diaDe(fim));
      if (!ehRegistroTotalLoja && !conferencia) {
        return res.status(400).json({ error: "Máquina não encontrada." });
      }
      if (conferencia && conferencia.loja?.id !== loja) {
        return res.status(400).json({ error: "A máquina não é dessa loja." });
      }

      const valorCartaoPixNumero =
        conferencia?.fonte ? Number(conferencia.cartaoPix || 0) : normalizarValorMonetario(valorCartaoPix);
      const percentualTaxaCartaoMediaNumero = Math.max(
        normalizarValorMonetario(percentualTaxaCartaoMedia),
        0,
      );
      const taxaDeCartao = Number(
        (
          valorCartaoPixNumero *
          (Math.min(percentualTaxaCartaoMediaNumero, 100) / 100)
        ).toFixed(2),
      );
      const valorCartaoPixLiquidoNumero = Number(
        Math.max(valorCartaoPixNumero - taxaDeCartao, 0).toFixed(2),
      );

      const valorDinheiroNumero = normalizarValorMonetario(valorDinheiro);
      const blinkFornecido =
        valorBlink !== undefined && valorBlink !== null && valorBlink !== "";
      const valorBlinkNumero = normalizarValorMonetario(valorBlink);

      const fichasBlinkFornecido =
        quantidadeFichasBlink !== undefined &&
        quantidadeFichasBlink !== null &&
        quantidadeFichasBlink !== "";
      const quantidadeFichasBlinkNumero = normalizarInteiro(
        quantidadeFichasBlink,
      );

      const valorEsperadoSistema = conferencia?.fonte
        ? Number(conferencia.dinheiroMaquina || 0) + Number(conferencia.cartaoPix || 0)
        : await calcularValorEsperadoSistema({
        lojaId: loja,
        maquinaId: ehRegistroTotalLoja ? null : maquina || null,
        registrarTotalLoja: ehRegistroTotalLoja,
        inicio: inicioPeriodo,
        fim: fimPeriodo,
      });

      // Fichas do sistema no período: total da loja (geradoras, exceto
      // Cascata) ou só a máquina do registro
      const quantidadeFichasSistema = await calcularQuantidadeFichasSistema({
        lojaId: loja,
        maquinaId: ehRegistroTotalLoja ? null : maquina || null,
        inicio: inicioPeriodo,
        fim: fimPeriodo,
      });

      // Trocadora: fichas que ela soltou (Blynk) x fichas lançadas nas
      // máquinas da loja. Com várias trocadoras na loja a conta é da loja
      // inteira (a tela mostra); no registro fica só quando há uma.
      let fichasTrocadoraNumero = null;
      let fichasLancadasNumero = null;
      if (conferencia?.fichasTrocadora?.quantidade != null) {
        fichasTrocadoraNumero = conferencia.fichasTrocadora.quantidade;
        if (conferencia.trocadorasNaLoja <= 1) {
          fichasLancadasNumero = await fichasLancadasNaLoja(loja, diaDe(inicio), diaDe(fim));
        }
      }

      // Desde 26/11/2026 o Blink é faturamento: soma no valor contado
      const valorContadoTotal =
        valorDinheiroNumero + valorCartaoPixNumero + (blinkFornecido ? valorBlinkNumero : 0);
      const diferenca = Number(
        (valorContadoTotal - valorEsperadoSistema).toFixed(2),
      );

      // A comparação antiga (Dinheiro+Cartão x Blink) deixou de existir
      const diferencaBlink = null;

      // Fichas informadas x sistema (loja ou máquina), se foram informadas
      const diferencaFichasBlink =
        fichasTrocadoraNumero !== null
          ? fichasLancadasNumero !== null
            ? fichasLancadasNumero - fichasTrocadoraNumero
            : null
          : fichasBlinkFornecido && quantidadeFichasBlinkNumero !== null
            ? quantidadeFichasSistema - quantidadeFichasBlinkNumero
            : null;

      const dadosRegistro = {
        lojaId: loja,
        maquinaId: ehRegistroTotalLoja ? null : maquina || null,
        registrarTotalLoja: ehRegistroTotalLoja,
        inicio,
        fim,
        valorDinheiro: valorDinheiroNumero,
        valorCartaoPix: valorCartaoPixNumero,
        valorCartaoPixLiquido: valorCartaoPixLiquidoNumero,
        taxaDeCartao,
        percentualTaxaCartaoMedia: percentualTaxaCartaoMediaNumero,
        valorBlink: valorBlinkNumero,
        valorEsperadoSistema: Number(valorEsperadoSistema.toFixed(2)),
        diferenca,
        diferencaBlink,
        quantidadeFichasBlink: fichasTrocadoraNumero ?? quantidadeFichasBlinkNumero,
        quantidadeFichasSistema: fichasTrocadoraNumero !== null ? fichasLancadasNumero : quantidadeFichasSistema,
        diferencaFichasBlink,
        blinkNoTotal: true,
        fonteConferencia: conferencia?.fonte || null,
        valorDinheiroMaquina: conferencia?.fonte ? dinheiro2(conferencia.dinheiroMaquina) : null,
        contadoPorId: req.usuario.id,
        conferidoPorId: conferidoPorId || null,
        comprovanteUrl: comprovanteUrl || null,
        gastoFixoPeriodo: ehRegistroTotalLoja
          ? gastosPeriodo.gastoFixoPeriodo
          : 0,
        gastoVariavelPeriodo: ehRegistroTotalLoja
          ? gastoVariavelPeriodoFinal
          : 0,
        gastoProdutosPeriodo: ehRegistroTotalLoja
          ? gastosPeriodo.gastoProdutosPeriodo
          : 0,
        gastoTotalPeriodo: ehRegistroTotalLoja ? gastoTotalPeriodoFinal : 0,
        observacoes,
      };

      const transaction = await sequelize.transaction();

      try {
        const registro = await RegistroDinheiro.create(dadosRegistro, {
          fields: [
            "lojaId",
            "maquinaId",
            "registrarTotalLoja",
            "inicio",
            "fim",
            "valorDinheiro",
            "valorCartaoPix",
            "valorCartaoPixLiquido",
            "taxaDeCartao",
            "percentualTaxaCartaoMedia",
            "gastoFixoPeriodo",
            "gastoVariavelPeriodo",
            "gastoProdutosPeriodo",
            "gastoTotalPeriodo",
            "observacoes",
            "valorBlink",
            "valorEsperadoSistema",
            "diferenca",
            "diferencaBlink",
            "quantidadeFichasBlink",
            "quantidadeFichasSistema",
            "diferencaFichasBlink",
            "blinkNoTotal",
            "fonteConferencia",
            "valorDinheiroMaquina",
            "contadoPorId",
            "conferidoPorId",
            "comprovanteUrl",
          ],
          transaction,
        });

        if (ehRegistroTotalLoja && gastosVariaveisNormalizados.length > 0) {
          const payloadGastosVariaveis = gastosVariaveisNormalizados.map(
            (item) => ({
              lojaId: loja,
              nome: item.nome,
              valor: item.valor,
              observacao: item.observacao,
              dataInicio: inicio,
              dataFim: fim,
              registroDinheiroId: registro.id,
            }),
          );

          await GastoVariavel.bulkCreate(payloadGastosVariaveis, {
            transaction,
          });
        }

        // Malotes contados da loja usados neste registro (os valores se somam no Dinheiro)
        if (Array.isArray(maloteIds) && maloteIds.length > 0) {
          await vincularMalotesAoRegistro({
            maloteIds,
            lojaId: loja,
            registroId: registro.id,
            maquinaId: ehRegistroTotalLoja ? null : maquina || null,
            transaction,
          });
        }

        await transaction.commit();

        const registroCompleto = await RegistroDinheiro.findByPk(registro.id, {
          include: includeRegistro,
        });

        return res.status(201).json(registroCompleto);
      } catch (dbError) {
        await transaction.rollback();
        throw dbError;
      }
    } catch (err) {
      console.error("[RegistrarDinheiro] Erro inesperado:", err);
      return res
        .status(500)
        .json({ error: "Erro ao registrar dinheiro", details: err.message });
    }
  },

  async listar(req, res) {
    try {
      const {
        lojaId,
        maquinaId,
        registrarTotalLoja,
        conferidoPorId,
        contadoPorId,
        dataInicio,
        dataFim,
        limite = 100,
      } = req.query;

      const where = {};
      if (lojaId) where.lojaId = lojaId;
      if (maquinaId) where.maquinaId = maquinaId;
      if (registrarTotalLoja === "true") where.registrarTotalLoja = true;
      if (registrarTotalLoja === "false") where.registrarTotalLoja = false;
      if (conferidoPorId) where.conferidoPorId = conferidoPorId;
      if (contadoPorId) where.contadoPorId = contadoPorId;

      if (dataInicio || dataFim) {
        where.fim = {};
        if (dataInicio) {
          where.fim[Op.gte] = new Date(`${dataInicio}T00:00:00.000-03:00`);
        }
        if (dataFim) {
          where.fim[Op.lte] = new Date(`${dataFim}T23:59:59.999-03:00`);
        }
      }

      // Limites de acesso do usuário (ver permissoes/catalogo.js)
      const limites = limitesDe(req, "dinheiro.ver");
      if (limites.somenteProprios) where.contadoPorId = req.usuario.id;
      if (limites.dias) where.fim = restringirPeriodo(where.fim, Op, limites.dias);

      const registros = await RegistroDinheiro.findAll({
        where,
        order: [["fim", "DESC"]],
        limit: Math.min(parseInt(limite, 10) || 100, 500),
        include: includeRegistro,
      });
      return res.json(registros);
    } catch (err) {
      return res
        .status(500)
        .json({ error: "Erro ao buscar registros", details: err.message });
    }
  },

  async listarAlertasBlink(req, res) {
    try {
      const registros = await RegistroDinheiro.findAll({
        where: {
          registrarTotalLoja: true,
          diferencaBlink: { [Op.ne]: null },
          alertaBlinkResolvidoEm: null,
        },
        order: [["fim", "DESC"]],
        include: includeRegistro,
      });

      const divergentes = registros.filter(
        (registro) => Math.abs(Number(registro.diferencaBlink)) >= 0.01,
      );

      return res.json(divergentes);
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao buscar alertas de divergência do Blink",
        details: err.message,
      });
    }
  },

  async resolverAlertaBlink(req, res) {
    try {
      const registro = await RegistroDinheiro.findByPk(req.params.id);
      if (!registro) {
        return res.status(404).json({ error: "Registro não encontrado" });
      }

      await registro.update({
        alertaBlinkResolvidoEm: new Date(),
        alertaBlinkResolvidoPorId: req.usuario.id,
      });

      const registroCompleto = await RegistroDinheiro.findByPk(registro.id, {
        include: includeRegistro,
      });
      return res.json(registroCompleto);
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao resolver alerta de divergência do Blink",
        details: err.message,
      });
    }
  },

  async listarAlertasFichasBlink(req, res) {
    try {
      const registros = await RegistroDinheiro.findAll({
        where: {
          registrarTotalLoja: true,
          diferencaFichasBlink: { [Op.ne]: null },
          alertaFichasBlinkResolvidoEm: null,
        },
        order: [["fim", "DESC"]],
        include: includeRegistro,
      });

      const divergentes = registros.filter(
        (registro) => Number(registro.diferencaFichasBlink) !== 0,
      );

      return res.json(divergentes);
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao buscar alertas de divergência de fichas do Blink",
        details: err.message,
      });
    }
  },

  async resolverAlertaFichasBlink(req, res) {
    try {
      const registro = await RegistroDinheiro.findByPk(req.params.id);
      if (!registro) {
        return res.status(404).json({ error: "Registro não encontrado" });
      }

      await registro.update({
        alertaFichasBlinkResolvidoEm: new Date(),
        alertaFichasBlinkResolvidoPorId: req.usuario.id,
      });

      const registroCompleto = await RegistroDinheiro.findByPk(registro.id, {
        include: includeRegistro,
      });
      return res.json(registroCompleto);
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao resolver alerta de divergência de fichas do Blink",
        details: err.message,
      });
    }
  },

  async ultimoFechamento(req, res) {
    try {
      const { lojaId, maquinaId, registrarTotalLoja } = req.query;

      if (!lojaId) {
        return res.status(400).json({ error: "lojaId é obrigatório" });
      }

      const where = { lojaId };
      if (registrarTotalLoja === "true") {
        where.registrarTotalLoja = true;
      } else if (maquinaId) {
        where.maquinaId = maquinaId;
      } else {
        return res.json({ ultimoFim: null });
      }

      const ultimoRegistro = await RegistroDinheiro.findOne({
        where,
        order: [["fim", "DESC"]],
      });

      return res.json({
        ultimoFim: ultimoRegistro ? ultimoRegistro.fim : null,
      });
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao buscar último fechamento",
        details: err.message,
      });
    }
  },

  async valorEsperado(req, res) {
    try {
      const { lojaId, maquinaId, registrarTotalLoja, inicio, fim } = req.query;

      if (!lojaId || !inicio || !fim) {
        return res
          .status(400)
          .json({ error: "lojaId, inicio e fim são obrigatórios" });
      }

      const inicioPeriodo = new Date(inicio);
      const fimPeriodo = new Date(fim);

      if (
        Number.isNaN(inicioPeriodo.getTime()) ||
        Number.isNaN(fimPeriodo.getTime())
      ) {
        return res.status(400).json({ error: "Período inválido" });
      }

      const ehRegistroTotalLoja = registrarTotalLoja === "true";

      const [valorEsperadoSistema, quantidadeFichasSistema] =
        await Promise.all([
          calcularValorEsperadoSistema({
            lojaId,
            maquinaId: maquinaId || null,
            registrarTotalLoja: ehRegistroTotalLoja,
            inicio: inicioPeriodo,
            fim: fimPeriodo,
          }),
          calcularQuantidadeFichasSistema({
            lojaId,
            maquinaId: ehRegistroTotalLoja ? null : maquinaId || null,
            inicio: inicioPeriodo,
            fim: fimPeriodo,
          }),
        ]);

      return res.json({
        valorEsperadoSistema: Number(valorEsperadoSistema.toFixed(2)),
        quantidadeFichasSistema,
      });
    } catch (err) {
      return res.status(500).json({
        error: "Erro ao calcular valor esperado",
        details: err.message,
      });
    }
  },
};

export default registroDinheiroController;
