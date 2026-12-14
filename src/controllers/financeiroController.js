// Módulo Financeiro (/api/financeiro). Toda escrita abre uma transação:
// grava auditoria -> altera registros -> recalcula status/saldos -> COMMIT.
import { Op } from "sequelize";
import crypto from "node:crypto";
import { sequelize } from "../database/connection.js";
import { Compra, ContaPagar, Fornecedor, Loja, Usuario } from "../models/index.js";
import {
  FORMAS_PAGAMENTO,
  GRUPOS_DRE,
  NATUREZAS,
  TIPOS_CONTA,
  FinAuditoria,
  FinBaixa,
  FinCategoria,
  FinCentroCusto,
  FinConfig,
  FinConta,
  FinEmpresa,
  FinExtratoItem,
  FinImportacao,
  FinLote,
  FinMovimento,
  FinRateio,
  FinSistemaExcluido,
} from "../models/financeiro.js";
import { auditar, camposAlterados, fotoDe } from "../services/financeiro/auditoria.js";
import {
  ErroFinanceiro,
  centavos,
  criarBaixa,
  dinheiro,
  editarBaixa,
  erro,
  excluirBaixa,
  excluirTitulo,
  fotoCompletaDoTitulo,
  recalcularTitulo,
  reaisDe,
  saldoDoTitulo,
  salvarRateios,
  validarData,
  valorDoTitulo,
} from "../services/financeiro/titulos.js";
import { FONTES, lancamentosDoSistema } from "../services/financeiro/sistema.js";
import {
  carregarCategorias,
  dre,
  extratoDaConta,
  fluxoDeCaixa,
  hojeBrt,
  lerConfig,
  painel,
  saldosDasContas,
  somarDias,
  vencimentosPorFaixa,
} from "../services/financeiro/relatorios.js";
import {
  conciliarAutomatico,
  conciliarManual,
  desconciliarItem,
  importarExtrato,
} from "../services/financeiro/conciliacao.js";

// ---------------------------------------------------------------- utilidades

const responderErro = (res, e, contexto) => {
  if (e instanceof ErroFinanceiro) return res.status(e.status).json({ error: e.message });
  if (e?.name === "SequelizeValidationError") return res.status(400).json({ error: e.errors?.[0]?.message || "Dados inválidos" });
  if (e?.name === "SequelizeUniqueConstraintError") return res.status(400).json({ error: "Já existe um registro com esses dados." });
  console.error(`Financeiro — ${contexto}:`, e);
  return res.status(500).json({ error: `Erro ao ${contexto}` });
};

// Roda fn(transaction) numa transação; erro = rollback
export const emTransacao = (contexto, fn) => async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const resultado = await fn(req, transaction, res);
    await transaction.commit();
    if (!res.headersSent) res.json(resultado ?? { ok: true });
  } catch (e) {
    await transaction.rollback();
    responderErro(res, e, contexto);
  }
};

export const leitura = (contexto, fn) => async (req, res) => {
  try {
    res.json(await fn(req, res));
  } catch (e) {
    responderErro(res, e, contexto);
  }
};

const periodo = (q, padraoDias = 30) => {
  const hoje = hojeBrt();
  const inicio = q.inicio ? validarData(q.inicio, "o início") : `${hoje.slice(0, 7)}-01`;
  const fim = q.fim ? validarData(q.fim, "o fim") : somarDias(inicio, padraoDias);
  if (fim < inicio) throw erro(400, "O fim do período é antes do início.");
  return { inicio, fim };
};

const vazioParaNull = (v) => (v === "" || v === undefined ? null : v);

export const includeTitulo = [
  { model: Fornecedor, as: "fornecedor", attributes: ["id", "nome", "documento", "chavePix"] },
  { model: FinCategoria, as: "categoria", attributes: ["id", "codigo", "nome", "natureza"] },
  { model: FinCentroCusto, as: "centroCusto", attributes: ["id", "codigo", "nome"] },
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
  { model: FinEmpresa, as: "empresa", attributes: ["id", "nomeFantasia"] },
  { model: FinConta, as: "contaPrevista", attributes: ["id", "nome"] },
  { model: Compra, as: "compra", attributes: ["id", "numeroPedido", "moeda"] },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome"] },
  { model: Usuario, as: "favorecido", attributes: ["id", "nome"] },
];

const planoDoTitulo = (t) => {
  const plain = t.get ? t.get({ plain: true }) : t;
  const valor = valorDoTitulo(plain);
  const saldo = saldoDoTitulo(plain);
  const hoje = hojeBrt();
  const venc = String(plain.vencimento).slice(0, 10);
  let situacao = plain.status;
  if (plain.status !== "PAGA" && venc < hoje) situacao = "VENCIDA";
  else if (plain.status !== "PAGA" && venc === hoje) situacao = "VENCE_HOJE";
  return { ...plain, valorReal: valor, saldo, situacao };
};

// ---------------------------------------------------------------- opções / config

export const opcoes = leitura("carregar opções", async () => {
  const [empresas, contas, categorias, centros, lojas, pessoas] = await Promise.all([
    FinEmpresa.findAll({ order: [["nomeFantasia", "ASC"]] }),
    FinConta.findAll({ order: [["nome", "ASC"]] }),
    FinCategoria.findAll({ order: [["codigo", "ASC"]] }),
    FinCentroCusto.findAll({ order: [["nome", "ASC"]] }),
    Loja.findAll({ attributes: ["id", "nome", "tipo", "ativo"], order: [["nome", "ASC"]] }),
    Fornecedor.findAll({ attributes: ["id", "nome", "tipoCadastro", "documento", "ativo", "chavePix"], order: [["nome", "ASC"]] }),
  ]);
  const ordenar = (a, b) => a.codigo.localeCompare(b.codigo, "pt-BR", { numeric: true });
  return {
    empresas,
    contas,
    categorias: categorias.map((c) => c.get({ plain: true })).sort(ordenar),
    centros,
    lojas,
    pessoas,
    formasPagamento: FORMAS_PAGAMENTO,
    tiposConta: TIPOS_CONTA,
    naturezas: NATUREZAS,
    gruposDre: GRUPOS_DRE,
    fontes: FONTES,
    config: await lerConfig(),
  };
});

export const salvarConfig = emTransacao("salvar configurações", async (req, transaction) => {
  const cfg = await FinConfig.findByPk(1, { transaction });
  const antes = fotoDe(cfg);
  const permitido = ["diaVencimentoFixos", "diaPagamentoSalario", "fontes", "contaPadraoPagamento", "contaPadraoRecebimento", "incluirSistemaNaDre"];
  const dados = { ...(cfg.dados || {}) };
  for (const k of permitido) if (req.body[k] !== undefined) dados[k] = req.body[k];
  await cfg.update({ dados }, { transaction });
  await auditar({ req, transaction, entidade: "config", entidadeId: 1, acao: "UPDATE", antes, depois: cfg, descricao: "Configurações do financeiro" });
  return cfg.dados;
});

// ---------------------------------------------------------------- painel

export const verPainel = leitura("carregar o painel", (req) => painel({ empresaId: req.query.empresaId || null }));

// ---------------------------------------------------------------- cadastros genéricos

const cadastro = ({ model, entidade, nome, campos, validar, antesDeExcluir, ordem }) => ({
  listar: leitura(`listar ${nome}`, () => model.findAll({ order: ordem || [["created_at", "ASC"]] })),
  criar: emTransacao(`criar ${nome}`, async (req, transaction) => {
    const dados = {};
    for (const c of campos) if (req.body[c] !== undefined) dados[c] = vazioParaNull(req.body[c]);
    if (validar) await validar(dados, null, transaction);
    const reg = await model.create(dados, { transaction });
    await auditar({ req, transaction, entidade, entidadeId: reg.id, acao: "CREATE", depois: reg, descricao: `${nome} criado(a): ${reg.nome || reg.nomeFantasia || ""}` });
    return reg;
  }),
  editar: emTransacao(`editar ${nome}`, async (req, transaction) => {
    const reg = await model.findByPk(req.params.id, { transaction });
    if (!reg) throw erro(404, "Registro não encontrado.");
    const antes = fotoDe(reg);
    const dados = {};
    for (const c of campos) if (req.body[c] !== undefined) dados[c] = vazioParaNull(req.body[c]);
    if (validar) await validar({ ...antes, ...dados }, reg, transaction);
    await reg.update(dados, { transaction });
    await auditar({ req, transaction, entidade, entidadeId: reg.id, acao: "UPDATE", antes, depois: reg, descricao: `${nome} editado(a): ${reg.nome || reg.nomeFantasia || ""}` });
    return reg;
  }),
  excluir: emTransacao(`excluir ${nome}`, async (req, transaction) => {
    const reg = await model.findByPk(req.params.id, { transaction });
    if (!reg) throw erro(404, "Registro não encontrado.");
    if (antesDeExcluir) await antesDeExcluir(reg, transaction);
    const antes = fotoDe(reg);
    await reg.destroy({ transaction });
    await auditar({ req, transaction, entidade, entidadeId: reg.id, acao: "DELETE", antes, descricao: `${nome} excluído(a): ${antes.nome || antes.nomeFantasia || ""}` });
    return { ok: true };
  }),
});

export const empresas = cadastro({
  model: FinEmpresa,
  entidade: "empresa",
  nome: "Empresa",
  campos: ["nomeFantasia", "razaoSocial", "cnpj", "ativo"],
  validar: (d) => {
    if (!d.nomeFantasia) throw erro(400, "Informe o nome da empresa.");
  },
  antesDeExcluir: async (reg, transaction) => {
    const usados = (await FinConta.count({ where: { empresaId: reg.id }, transaction })) + (await ContaPagar.count({ where: { empresaId: reg.id }, transaction }));
    if (usados) throw erro(400, "Essa empresa tem contas ou títulos. Desative em vez de excluir.");
  },
});

export const contas = {
  ...cadastro({
    model: FinConta,
    entidade: "conta",
    nome: "Conta",
    campos: ["empresaId", "nome", "tipo", "bancoCodigo", "bancoNome", "agencia", "conta", "saldoInicial", "dataSaldoInicial", "limite", "lojaId", "cor", "ativo", "observacao"],
    validar: (d) => {
      if (!d.nome) throw erro(400, "Informe o nome da conta.");
      if (!d.dataSaldoInicial) throw erro(400, "Informe a data do saldo inicial.");
      d.saldoInicial = dinheiro(d.saldoInicial);
      d.limite = dinheiro(d.limite);
    },
    antesDeExcluir: async (reg, transaction) => {
      const usados = await FinMovimento.count({ where: { contaId: reg.id }, transaction });
      if (usados) throw erro(400, `Essa conta tem ${usados} movimento(s). Desative a conta em vez de excluir, ou exclua os movimentos antes.`);
    },
  }),
  listar: leitura("listar contas", (req) => saldosDasContas({ ate: req.query.ate || hojeBrt(), empresaId: req.query.empresaId || null, incluirInativas: true })),
};

export const categorias = cadastro({
  model: FinCategoria,
  entidade: "categoria",
  nome: "Categoria",
  campos: ["parentId", "codigo", "nome", "natureza", "tipoNivel", "grupoDre", "ativo"],
  ordem: [["codigo", "ASC"]],
  validar: async (d, reg, transaction) => {
    if (!d.codigo || !d.nome) throw erro(400, "Informe código e nome.");
    if (!NATUREZAS.includes(d.natureza)) throw erro(400, "Natureza inválida.");
    if (d.grupoDre && !GRUPOS_DRE.includes(d.grupoDre)) throw erro(400, "Grupo da DRE inválido.");
    if (d.parentId && reg && d.parentId === reg.id) throw erro(400, "A categoria não pode ser filha dela mesma.");
    if (d.tipoNivel === "SINTETICA" && reg) {
      const usados = (await ContaPagar.count({ where: { categoriaId: reg.id }, transaction })) + (await FinRateio.count({ where: { categoriaId: reg.id }, transaction }));
      if (usados) throw erro(400, "Essa categoria tem lançamentos: só categoria analítica recebe lançamento.");
    }
  },
  antesDeExcluir: async (reg, transaction) => {
    if (reg.chaveSistema) throw erro(400, "Categoria usada pelo sistema (recebe o que vem dos outros módulos). Pode renomear, não excluir.");
    const filhas = await FinCategoria.count({ where: { parentId: reg.id }, transaction });
    if (filhas) throw erro(400, "Essa categoria tem subcategorias.");
    const usados =
      (await ContaPagar.count({ where: { categoriaId: reg.id }, transaction })) +
      (await FinRateio.count({ where: { categoriaId: reg.id }, transaction })) +
      (await FinMovimento.count({ where: { categoriaId: reg.id }, transaction }));
    if (usados) throw erro(400, `Essa categoria tem ${usados} lançamento(s). Desative em vez de excluir.`);
  },
});

export const centrosCusto = cadastro({
  model: FinCentroCusto,
  entidade: "centro_custo",
  nome: "Centro de custo",
  campos: ["empresaId", "codigo", "nome", "ativo"],
  ordem: [["nome", "ASC"]],
  validar: (d) => {
    if (!d.nome) throw erro(400, "Informe o nome do centro de custo.");
  },
});

// Fornecedores e clientes (mesmo cadastro de Fornecedores)
export const pessoas = {
  ...cadastro({
    model: Fornecedor,
    entidade: "pessoa",
    nome: "Fornecedor/cliente",
    campos: ["nome", "tipoCadastro", "documento", "email", "chavePix", "dadosBancarios", "contato", "telefoneWhatsapp", "cidade", "observacoes", "ativo"],
    ordem: [["nome", "ASC"]],
    validar: (d) => {
      if (!d.nome) throw erro(400, "Informe o nome.");
      if (d.tipoCadastro && !["FORNECEDOR", "CLIENTE", "AMBOS"].includes(d.tipoCadastro)) throw erro(400, "Tipo inválido.");
    },
    antesDeExcluir: async (reg, transaction) => {
      const usados = await ContaPagar.count({ where: { fornecedorId: reg.id }, transaction });
      if (usados) throw erro(400, `Tem ${usados} título(s) ligados. Desative em vez de excluir.`);
    },
  }),
};

// ---------------------------------------------------------------- títulos

const filtrosTitulo = (q) => {
  const where = {};
  const e = [];
  if (q.tipo) where.tipo = q.tipo;
  if (q.status) {
    const lista = String(q.status).split(",");
    if (lista.includes("VENCIDA")) {
      e.push({ status: { [Op.in]: ["PENDENTE", "PARCIAL"] }, vencimento: { [Op.lt]: hojeBrt() } });
    } else if (lista.includes("ABERTA")) {
      where.status = { [Op.in]: ["PENDENTE", "PARCIAL"] };
    } else where.status = { [Op.in]: lista };
  }
  for (const [campo, chaveDe, chaveAte] of [
    ["vencimento", "vencimentoDe", "vencimentoAte"],
    ["dataCompetencia", "competenciaDe", "competenciaAte"],
    ["dataEmissao", "emissaoDe", "emissaoAte"],
  ]) {
    if (q[chaveDe] || q[chaveAte]) {
      where[campo] = {};
      if (q[chaveDe]) where[campo][Op.gte] = q[chaveDe];
      if (q[chaveAte]) where[campo][Op.lte] = q[chaveAte];
    }
  }
  for (const campo of ["fornecedorId", "categoriaId", "lojaId", "empresaId", "centroCustoId", "contaPrevistaId", "origemSistema"]) {
    if (q[campo]) where[campo] = q[campo] === "nenhum" ? null : q[campo];
  }
  if (q.origem) where.origem = q.origem;
  if (q.busca) {
    const b = `%${String(q.busca).trim()}%`;
    e.push({
      [Op.or]: [
        { descricao: { [Op.iLike]: b } },
        { numeroDocumento: { [Op.iLike]: b } },
        { observacao: { [Op.iLike]: b } },
        { "$fornecedor.nome$": { [Op.iLike]: b } },
        { "$favorecido.nome$": { [Op.iLike]: b } },
      ],
    });
  }
  if (e.length) where[Op.and] = e;
  return where;
};

export const listarTitulos = leitura("listar títulos", async (req) => {
  const q = req.query;
  let where = filtrosTitulo(q);
  // Filtro por data de pagamento: títulos com alguma baixa no período
  if (q.pagamentoDe || q.pagamentoAte) {
    const w = {};
    if (q.pagamentoDe) w[Op.gte] = q.pagamentoDe;
    if (q.pagamentoAte) w[Op.lte] = q.pagamentoAte;
    const ids = (await FinBaixa.findAll({ where: { dataPagamento: w }, attributes: ["contaPagarId"] })).map((b) => b.contaPagarId);
    where = { ...where, id: { [Op.in]: ids } };
  }
  if (q.contaId) {
    const ids = (await FinBaixa.findAll({ where: { contaId: q.contaId }, attributes: ["contaPagarId"] })).map((b) => b.contaPagarId);
    where = { ...where, [Op.or]: [{ contaPrevistaId: q.contaId }, { id: { [Op.in]: ids } }] };
  }
  const ordem = q.ordem === "competencia" ? [["dataCompetencia", "ASC"]] : q.ordem === "valor" ? [["valor", "DESC"]] : [["vencimento", "ASC"], ["createdAt", "ASC"]];
  const titulos = await ContaPagar.findAll({
    where,
    include: includeTitulo,
    order: ordem,
    limit: Math.min(Number(q.limite) || 3000, 10000),
    subQuery: false,
  });
  const baixasDe = new Map();
  if (titulos.length) {
    const todas = await FinBaixa.findAll({ where: { contaPagarId: titulos.map((t) => t.id) }, attributes: ["id", "contaPagarId", "dataPagamento", "valorLiquido", "contaId"] });
    for (const b of todas) {
      if (!baixasDe.has(b.contaPagarId)) baixasDe.set(b.contaPagarId, []);
      baixasDe.get(b.contaPagarId).push(b.get({ plain: true }));
    }
  }
  const lista = titulos.map((t) => {
    const p = { ...planoDoTitulo(t), baixas: baixasDe.get(t.id) || [] };
    const ultima = (p.baixas || []).map((b) => b.dataPagamento).sort().pop() || null;
    return { ...p, ultimaBaixa: ultima, totalPago: reaisDe((p.baixas || []).reduce((s, b) => s + centavos(b.valorLiquido), 0)) };
  });
  const tot = (f) => reaisDe(lista.reduce((s, t) => s + centavos(f(t)), 0));
  return {
    titulos: lista,
    totais: {
      quantidade: lista.length,
      valor: tot((t) => t.valorReal),
      baixado: tot((t) => t.valorBaixado),
      saldo: tot((t) => t.saldo),
      vencido: tot((t) => (t.situacao === "VENCIDA" ? t.saldo : 0)),
      pago: tot((t) => t.totalPago),
    },
  };
});

export const obterTitulo = leitura("abrir o título", async (req) => {
  const t = await ContaPagar.findByPk(req.params.id, { include: includeTitulo });
  if (!t) throw erro(404, "Título não encontrado.");
  const [rateios, baixas, historico] = await Promise.all([
    FinRateio.findAll({
      where: { contaPagarId: t.id },
      include: [
        { model: FinCategoria, as: "categoria", attributes: ["id", "codigo", "nome"] },
        { model: FinCentroCusto, as: "centroCusto", attributes: ["id", "nome"] },
        { model: Loja, as: "loja", attributes: ["id", "nome"] },
      ],
    }),
    FinBaixa.findAll({
      where: { contaPagarId: t.id },
      include: [
        { model: FinConta, as: "conta", attributes: ["id", "nome"] },
        { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
        { model: FinLote, as: "lote", attributes: ["id", "descricao"] },
      ],
      order: [["dataPagamento", "ASC"]],
    }),
    historicoDe("titulo", t.id),
  ]);
  const movimentos = baixas.length ? await FinMovimento.findAll({ where: { baixaId: baixas.map((b) => b.id) }, attributes: ["id", "baixaId", "conciliado"] }) : [];
  const conciliada = new Map(movimentos.map((m) => [m.baixaId, m.conciliado]));
  return {
    ...planoDoTitulo(t),
    rateios,
    baixas: baixas.map((b) => ({ ...b.get({ plain: true }), conciliado: conciliada.get(b.id) || false })),
    historico,
  };
});

export const camposTitulo = (body) => ({
  tipo: body.tipo,
  empresaId: vazioParaNull(body.empresaId),
  fornecedorId: vazioParaNull(body.fornecedorId),
  descricao: body.descricao?.trim(),
  numeroDocumento: vazioParaNull(body.numeroDocumento),
  dataEmissao: vazioParaNull(body.dataEmissao),
  dataCompetencia: vazioParaNull(body.dataCompetencia),
  vencimento: body.vencimento,
  valor: body.valor,
  formaPagamento: vazioParaNull(body.formaPagamento) || "PIX",
  categoriaId: vazioParaNull(body.categoriaId),
  centroCustoId: vazioParaNull(body.centroCustoId),
  lojaId: vazioParaNull(body.lojaId),
  contaPrevistaId: vazioParaNull(body.contaPrevistaId),
  codigoBarras: vazioParaNull(body.codigoBarras),
  observacao: vazioParaNull(body.observacao),
});

export const validarTitulo = async (d, transaction) => {
  if (!["PAGAR", "RECEBER"].includes(d.tipo)) throw erro(400, "Informe se é a pagar ou a receber.");
  if (!d.descricao) throw erro(400, "Informe a descrição.");
  d.valor = dinheiro(d.valor);
  if (!(d.valor > 0)) throw erro(400, "Informe um valor maior que zero.");
  d.vencimento = validarData(d.vencimento, "o vencimento");
  if (d.dataEmissao) d.dataEmissao = validarData(d.dataEmissao, "a emissão");
  if (d.dataCompetencia) d.dataCompetencia = validarData(d.dataCompetencia, "a competência");
  if (d.categoriaId) {
    const cat = await FinCategoria.findByPk(d.categoriaId, { transaction });
    if (!cat) throw erro(400, "Categoria não encontrada.");
    if (cat.tipoNivel === "SINTETICA") throw erro(400, `"${cat.nome}" é um grupo: escolha uma categoria analítica dentro dele.`);
  }
};

const somarMeses = (dia, n) => {
  const [a, m, d] = dia.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
};

/**
 * Cria título(s). modo: UNICO | PARCELADO (divide o valor) | RECORRENTE
 * (repete o valor todo mês). baixarAgora: { contaId, dataPagamento, ... }
 */
export const criarTitulo = emTransacao("criar título", async (req, transaction, res) => {
  const base = camposTitulo(req.body);
  await validarTitulo(base, transaction);
  const modo = req.body.modo || "UNICO";
  const quantidade = modo === "UNICO" ? 1 : Math.max(1, Math.min(120, Number(req.body.quantidade) || 1));
  const intervalo = Math.max(1, Number(req.body.intervaloMeses) || 1);
  const grupo = quantidade > 1 ? crypto.randomUUID() : null;
  const totalC = centavos(base.valor);
  const parcelaC = Math.floor(totalC / quantidade);
  const criados = [];
  for (let i = 0; i < quantidade; i++) {
    let valorC = modo === "PARCELADO" ? parcelaC : totalC;
    if (modo === "PARCELADO" && i === quantidade - 1) valorC = totalC - parcelaC * (quantidade - 1);
    const vencimento = somarMeses(base.vencimento, i * intervalo);
    const competencia =
      modo === "RECORRENTE" ? somarMeses(base.dataCompetencia || base.vencimento, i * intervalo) : base.dataCompetencia || base.dataEmissao || null;
    const t = await ContaPagar.create(
      {
        ...base,
        origem: "AVULSO",
        valor: reaisDe(valorC),
        moeda: "BRL",
        vencimento,
        dataCompetencia: competencia,
        dataEmissao: base.dataEmissao || hojeBrt(),
        numeroParcela: quantidade > 1 ? i + 1 : null,
        totalParcelas: quantidade > 1 ? quantidade : null,
        recorrenciaId: grupo,
        status: "PENDENTE",
        criadoPorId: req.usuario.id,
      },
      { transaction },
    );
    if (req.body.rateios?.length) {
      // rateio por percentual se repete em cada parcela
      const rateios = req.body.rateios.map((r) => ({ ...r, valor: quantidade > 1 ? null : r.valor, percentual: quantidade > 1 ? r.percentual ?? (Number(r.valor) / base.valor) * 100 : r.percentual }));
      await salvarRateios({ transaction, titulo: t, rateios });
    }
    await auditar({ req, transaction, entidade: "titulo", entidadeId: t.id, acao: "CREATE", depois: await fotoCompletaDoTitulo(t.id, transaction), descricao: `Título criado: "${t.descricao}"${quantidade > 1 ? ` (${i + 1}/${quantidade})` : ""}` });
    criados.push(t);
  }
  if (req.body.baixarAgora && criados.length) {
    const b = req.body.baixarAgora;
    await criarBaixa({ req, transaction, tituloId: criados[0].id, dados: { valorPrincipal: criados[0].valor, ...b, dataPagamento: b.dataPagamento || hojeBrt() } });
  }
  res.status(201);
  return { criados: criados.map((c) => c.id), quantidade: criados.length };
});

export const editarTitulo = emTransacao("editar título", async (req, transaction) => {
  const t = await ContaPagar.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!t) throw erro(404, "Título não encontrado.");
  const antes = await fotoCompletaDoTitulo(t.id, transaction);
  const dados = { ...camposTitulo({ ...antes, ...req.body }) };
  await validarTitulo(dados, transaction);
  if (dados.tipo !== t.tipo && antes.baixas.length) throw erro(400, "Esse título tem baixas: estorne as baixas antes de trocar entre pagar e receber.");
  // Título em dólar (da compra): edição muda o valor em reais
  if (t.moeda === "USD" && req.body.valor !== undefined) {
    Object.assign(dados, { moeda: "BRL", valorBrl: null, cotacaoDolar: null });
  }
  await t.update(dados, { transaction });
  if (req.body.rateios !== undefined) await salvarRateios({ transaction, titulo: t, rateios: req.body.rateios });
  await recalcularTitulo(t.id, transaction);
  // Movimentos das baixas acompanham descrição/categoria/loja
  const baixas = await FinBaixa.findAll({ where: { contaPagarId: t.id }, transaction });
  if (baixas.length) {
    await FinMovimento.update(
      { categoriaId: t.categoriaId, lojaId: t.lojaId },
      { where: { baixaId: baixas.map((b) => b.id) }, transaction },
    );
  }
  // Aplicar a mesma mudança nas próximas parcelas/recorrências
  if (req.body.aplicarNasProximas && t.recorrenciaId) {
    const proximas = await ContaPagar.findAll({
      where: { recorrenciaId: t.recorrenciaId, numeroParcela: { [Op.gt]: t.numeroParcela || 0 }, status: "PENDENTE" },
      transaction,
    });
    for (const p of proximas) {
      const antesP = fotoDe(p);
      await p.update(
        {
          descricao: dados.descricao,
          fornecedorId: dados.fornecedorId,
          categoriaId: dados.categoriaId,
          centroCustoId: dados.centroCustoId,
          lojaId: dados.lojaId,
          contaPrevistaId: dados.contaPrevistaId,
          formaPagamento: dados.formaPagamento,
          empresaId: dados.empresaId,
          ...(req.body.aplicarValorNasProximas ? { valor: dados.valor } : {}),
        },
        { transaction },
      );
      await auditar({ req, transaction, entidade: "titulo", entidadeId: p.id, acao: "UPDATE", antes: antesP, depois: p, descricao: `Alterado junto com a parcela ${t.numeroParcela}` });
    }
  }
  const depois = await fotoCompletaDoTitulo(t.id, transaction);
  await auditar({ req, transaction, entidade: "titulo", entidadeId: t.id, acao: "UPDATE", antes, depois, descricao: `Título editado: "${t.descricao}"` });
  return planoDoTitulo(await ContaPagar.findByPk(t.id, { transaction }));
});

export const removerTitulo = emTransacao("excluir título", async (req, transaction) => {
  const ids = req.body?.ids?.length ? req.body.ids : req.params.id ? [req.params.id] : [];
  if (!ids.length) throw erro(400, "Escolha os títulos.");
  for (const id of ids) await excluirTitulo({ req, transaction, tituloId: id });
  return { excluidos: ids.length };
});

// ---------------------------------------------------------------- baixas

export const baixar = emTransacao("dar baixa", async (req, transaction) => {
  const baixa = await criarBaixa({ req, transaction, tituloId: req.params.id, dados: req.body });
  return baixa;
});

export const alterarBaixa = emTransacao("editar baixa", (req, transaction) => editarBaixa({ req, transaction, baixaId: req.params.id, dados: req.body }));

export const estornarBaixa = emTransacao("estornar baixa", async (req, transaction) => {
  await excluirBaixa({ req, transaction, baixaId: req.params.id });
  return { ok: true };
});

/** Baixa em lote: vários títulos numa transferência só. */
export const baixarEmLote = emTransacao("baixar em lote", async (req, transaction) => {
  const { itens, contaId, dataPagamento, formaPagamento, descricao } = req.body;
  if (!Array.isArray(itens) || !itens.length) throw erro(400, "Escolha os títulos.");
  const dia = validarData(dataPagamento, "a data do pagamento");
  const lote = itens.length > 1 ? await FinLote.create({ descricao: descricao || `Lote de ${itens.length} títulos`, data: dia, contaId: contaId || null, usuarioId: req.usuario.id }, { transaction }) : null;
  let total = 0;
  for (const i of itens) {
    const t = await ContaPagar.findByPk(i.id, { transaction });
    if (!t) throw erro(404, "Título não encontrado.");
    const principal = i.valorPrincipal !== undefined ? i.valorPrincipal : saldoDoTitulo(t);
    if (!(Number(principal) > 0)) continue;
    const b = await criarBaixa({
      req,
      transaction,
      tituloId: t.id,
      loteId: lote?.id || null,
      dados: { valorPrincipal: principal, juros: i.juros, multa: i.multa, desconto: i.desconto, taxas: i.taxas, contaId, dataPagamento: dia, formaPagamento: formaPagamento || t.formaPagamento },
    });
    total += centavos(b.valorLiquido);
  }
  if (lote) await auditar({ req, transaction, entidade: "lote", entidadeId: lote.id, acao: "CREATE", depois: lote, descricao: `${lote.descricao}: ${reaisDe(total).toFixed(2)}` });
  return { loteId: lote?.id || null, total: reaisDe(total), quantidade: itens.length };
});

// ---------------------------------------------------------------- movimentos e transferências

export const extrato = leitura("abrir o extrato", async (req) => {
  const { inicio, fim } = periodo(req.query);
  const r = await extratoDaConta({ contaId: req.params.id, inicio, fim });
  if (!r) throw erro(404, "Conta não encontrada.");
  return r;
});

const camposMovimento = (body) => ({
  contaId: body.contaId,
  data: validarData(body.data, "a data"),
  tipo: body.tipo,
  valor: dinheiro(body.valor),
  descricao: body.descricao?.trim() || null,
  categoriaId: vazioParaNull(body.categoriaId),
  lojaId: vazioParaNull(body.lojaId),
  centroCustoId: vazioParaNull(body.centroCustoId),
  documento: vazioParaNull(body.documento),
});

const validarMovimento = async (d, transaction) => {
  if (!["CREDITO", "DEBITO"].includes(d.tipo)) throw erro(400, "Informe entrada ou saída.");
  if (!(d.valor > 0)) throw erro(400, "Informe um valor maior que zero.");
  if (!d.contaId || !(await FinConta.findByPk(d.contaId, { transaction }))) throw erro(400, "Escolha a conta.");
  if (d.categoriaId) {
    const cat = await FinCategoria.findByPk(d.categoriaId, { transaction });
    if (cat?.tipoNivel === "SINTETICA") throw erro(400, "Escolha uma categoria analítica.");
  }
};

export const criarMovimento = emTransacao("lançar movimento", async (req, transaction, res) => {
  const d = camposMovimento(req.body);
  await validarMovimento(d, transaction);
  const m = await FinMovimento.create({ ...d, origem: "AVULSO", usuarioId: req.usuario.id }, { transaction });
  await auditar({ req, transaction, entidade: "movimento", entidadeId: m.id, acao: "CREATE", depois: m, descricao: `Lançamento avulso: ${m.descricao || ""} (${m.tipo === "CREDITO" ? "+" : "−"}${m.valor})` });
  res.status(201);
  return m;
});

export const editarMovimento = emTransacao("editar movimento", async (req, transaction) => {
  const m = await FinMovimento.findByPk(req.params.id, { transaction });
  if (!m) throw erro(404, "Movimento não encontrado.");
  if (m.baixaId) throw erro(400, "Esse movimento é de uma baixa: edite a baixa no título.");
  if (m.transferenciaId) throw erro(400, "Esse movimento é de uma transferência: edite a transferência.");
  const antes = fotoDe(m);
  const d = camposMovimento({ ...antes, ...req.body });
  await validarMovimento(d, transaction);
  const mudouDinheiro = d.valor !== Number(m.valor) || d.data !== m.data || d.contaId !== m.contaId || d.tipo !== m.tipo;
  if (mudouDinheiro && m.conciliado) {
    await FinExtratoItem.update({ status: "PENDENTE", movimentoId: null }, { where: { id: m.extratoItemId }, transaction });
    Object.assign(d, { conciliado: false, conciliadoEm: null, extratoItemId: null });
  }
  await m.update(d, { transaction });
  await auditar({ req, transaction, entidade: "movimento", entidadeId: m.id, acao: "UPDATE", antes, depois: m, descricao: `Lançamento avulso editado: ${m.descricao || ""}` });
  return m;
});

export const excluirMovimento = emTransacao("excluir movimento", async (req, transaction) => {
  const m = await FinMovimento.findByPk(req.params.id, { transaction });
  if (!m) throw erro(404, "Movimento não encontrado.");
  if (m.baixaId) {
    await excluirBaixa({ req, transaction, baixaId: m.baixaId });
    return { ok: true, estornouBaixa: true };
  }
  if (m.transferenciaId) return apagarTransferencia(req, transaction, m.transferenciaId);
  if (m.extratoItemId) await FinExtratoItem.update({ status: "PENDENTE", movimentoId: null }, { where: { id: m.extratoItemId }, transaction });
  const antes = fotoDe(m);
  await m.destroy({ transaction });
  await auditar({ req, transaction, entidade: "movimento", entidadeId: m.id, acao: "DELETE", antes, descricao: `Lançamento excluído: ${antes.descricao || ""}` });
  return { ok: true };
});

const dadosTransferencia = async (body, transaction) => {
  const origem = body.contaOrigemId;
  const destino = body.contaDestinoId;
  if (!origem || !destino) throw erro(400, "Escolha as contas de origem e destino.");
  if (origem === destino) throw erro(400, "A origem e o destino são a mesma conta.");
  const [a, b] = await Promise.all([FinConta.findByPk(origem, { transaction }), FinConta.findByPk(destino, { transaction })]);
  if (!a || !b) throw erro(400, "Conta não encontrada.");
  const valor = dinheiro(body.valor);
  if (!(valor > 0)) throw erro(400, "Informe o valor.");
  return { a, b, valor, data: validarData(body.data, "a data"), descricao: body.descricao?.trim() || null };
};

export const criarTransferencia = emTransacao("transferir", async (req, transaction, res) => {
  const { a, b, valor, data, descricao } = await dadosTransferencia(req.body, transaction);
  const transferenciaId = crypto.randomUUID();
  const cat = (await carregarCategorias()).porChave.get("transferencia");
  const comum = { transferenciaId, origem: "TRANSFERENCIA", data, valor, categoriaId: cat?.id || null, usuarioId: req.usuario.id };
  const saida = await FinMovimento.create({ ...comum, contaId: a.id, tipo: "DEBITO", descricao: descricao || `Transferência para ${b.nome}` }, { transaction });
  const entrada = await FinMovimento.create({ ...comum, contaId: b.id, tipo: "CREDITO", descricao: descricao || `Transferência de ${a.nome}` }, { transaction });
  await auditar({ req, transaction, entidade: "transferencia", entidadeId: transferenciaId, acao: "CREATE", depois: { movimentos: [fotoDe(saida), fotoDe(entrada)] }, descricao: `Transferência ${a.nome} → ${b.nome}: ${valor.toFixed(2)}` });
  res.status(201);
  return { transferenciaId };
});

export const editarTransferencia = emTransacao("editar transferência", async (req, transaction) => {
  const movs = await FinMovimento.findAll({ where: { transferenciaId: req.params.id }, transaction });
  if (movs.length !== 2) throw erro(404, "Transferência não encontrada.");
  const antes = { movimentos: movs.map(fotoDe) };
  const saida = movs.find((m) => m.tipo === "DEBITO");
  const entrada = movs.find((m) => m.tipo === "CREDITO");
  const { a, b, valor, data, descricao } = await dadosTransferencia(
    { contaOrigemId: saida.contaId, contaDestinoId: entrada.contaId, valor: saida.valor, data: saida.data, descricao: saida.descricao, ...req.body },
    transaction,
  );
  for (const [m, conta, desc] of [
    [saida, a, descricao || `Transferência para ${b.nome}`],
    [entrada, b, descricao || `Transferência de ${a.nome}`],
  ]) {
    const mudou = m.contaId !== conta.id || centavos(m.valor) !== centavos(valor) || m.data !== data;
    if (mudou && m.extratoItemId) await FinExtratoItem.update({ status: "PENDENTE", movimentoId: null }, { where: { id: m.extratoItemId }, transaction });
    await m.update({ contaId: conta.id, valor, data, descricao: desc, ...(mudou ? { conciliado: false, conciliadoEm: null, extratoItemId: null } : {}) }, { transaction });
  }
  await auditar({ req, transaction, entidade: "transferencia", entidadeId: req.params.id, acao: "UPDATE", antes, depois: { movimentos: [fotoDe(saida), fotoDe(entrada)] }, descricao: `Transferência editada (as duas pontas)` });
  return { ok: true };
});

const apagarTransferencia = async (req, transaction, transferenciaId) => {
  const movs = await FinMovimento.findAll({ where: { transferenciaId }, transaction });
  if (!movs.length) throw erro(404, "Transferência não encontrada.");
  for (const m of movs) {
    if (m.extratoItemId) await FinExtratoItem.update({ status: "PENDENTE", movimentoId: null }, { where: { id: m.extratoItemId }, transaction });
  }
  await FinMovimento.destroy({ where: { transferenciaId }, transaction });
  await auditar({ req, transaction, entidade: "transferencia", entidadeId: transferenciaId, acao: "DELETE", antes: { movimentos: movs.map(fotoDe) }, descricao: "Transferência excluída (as duas pontas)" });
  return { ok: true };
};

export const excluirTransferencia = emTransacao("excluir transferência", (req, transaction) => apagarTransferencia(req, transaction, req.params.id));

// ---------------------------------------------------------------- conciliação

export const verConciliacao = leitura("abrir a conciliação", async (req) => {
  const { inicio, fim } = periodo(req.query, 60);
  const contaId = req.params.contaId;
  const [itens, movimentos, importacoes] = await Promise.all([
    FinExtratoItem.findAll({ where: { contaId, data: { [Op.between]: [inicio, fim] } }, order: [["data", "ASC"]] }),
    FinMovimento.findAll({
      where: { contaId, data: { [Op.between]: [somarDias(inicio, -5), somarDias(fim, 5)] } },
      include: [{ model: FinCategoria, as: "categoria", attributes: ["id", "codigo", "nome"] }],
      order: [["data", "ASC"]],
    }),
    FinImportacao.findAll({ where: { contaId }, order: [["created_at", "DESC"]], limit: 20 }),
  ]);
  return {
    inicio,
    fim,
    itens,
    movimentos,
    importacoes,
    resumo: {
      pendentes: itens.filter((i) => i.status === "PENDENTE").length,
      conciliados: itens.filter((i) => i.status === "CONCILIADO").length,
      ignorados: itens.filter((i) => i.status === "IGNORADO").length,
      movimentosSemExtrato: movimentos.filter((m) => !m.conciliado && m.data >= inicio && m.data <= fim).length,
    },
  };
});

export const importar = emTransacao("importar extrato", async (req, transaction) => {
  const conta = await FinConta.findByPk(req.params.contaId, { transaction });
  if (!conta) throw erro(404, "Conta não encontrada.");
  const r = await importarExtrato({ req, transaction, contaId: conta.id, nomeArquivo: req.body.nomeArquivo, conteudo: req.body.conteudo });
  const auto = await conciliarAutomatico({ req, transaction, contaId: conta.id });
  return { ...r, conciliados: auto.conciliados };
});

export const conciliarAuto = emTransacao("conciliar", (req, transaction) => conciliarAutomatico({ req, transaction, contaId: req.params.contaId, janelaDias: Number(req.body.janelaDias) || 2 }));
export const conciliarItem = emTransacao("conciliar item", (req, transaction) => conciliarManual({ req, transaction, itemId: req.params.id, movimentoIds: req.body.movimentoIds }));
export const desconciliar = emTransacao("desfazer conciliação", (req, transaction) => desconciliarItem({ req, transaction, itemId: req.params.id }));

export const ignorarItem = emTransacao("ignorar item", async (req, transaction) => {
  const item = await FinExtratoItem.findByPk(req.params.id, { transaction });
  if (!item) throw erro(404, "Item não encontrado.");
  const status = item.status === "IGNORADO" ? "PENDENTE" : "IGNORADO";
  if (item.status === "CONCILIADO") throw erro(400, "Desfaça a conciliação antes.");
  await item.update({ status }, { transaction });
  await auditar({ req, transaction, entidade: "conciliacao", entidadeId: item.id, acao: "UPDATE", descricao: `${status === "IGNORADO" ? "Ignorado" : "Voltou a pendente"}: ${item.descricao || ""}` });
  return item;
});

/** Apaga um item importado do extrato (ex.: importou o arquivo errado). Volta pela lixeira. */
export const excluirItemExtrato = emTransacao("excluir item do extrato", async (req, transaction) => {
  const item = await FinExtratoItem.findByPk(req.params.id, { transaction });
  if (!item) throw erro(404, "Item não encontrado.");
  if (item.status === "CONCILIADO") throw erro(400, "Desfaça a conciliação antes de excluir.");
  const antes = fotoDe(item);
  await item.destroy({ transaction });
  await auditar({ req, transaction, entidade: "extrato_item", entidadeId: item.id, acao: "DELETE", antes, descricao: `Item do extrato excluído: ${item.descricao || ""} (${Number(item.valor).toFixed(2)})` });
  return { ok: true };
});

/** Item do extrato sem par no sistema vira um lançamento (ex.: tarifa) já conciliado. */
export const criarDoExtrato = emTransacao("lançar do extrato", async (req, transaction) => {
  const item = await FinExtratoItem.findByPk(req.params.id, { transaction });
  if (!item) throw erro(404, "Item não encontrado.");
  if (item.status === "CONCILIADO") throw erro(400, "Esse item já está conciliado.");
  if (req.body.tituloId) {
    // paga/recebe um título com o valor do extrato
    const baixa = await criarBaixa({
      req,
      transaction,
      tituloId: req.body.tituloId,
      dados: { valorPrincipal: req.body.valorPrincipal ?? Math.abs(Number(item.valor)), juros: req.body.juros, multa: req.body.multa, desconto: req.body.desconto, taxas: req.body.taxas, contaId: item.contaId, dataPagamento: item.data, formaPagamento: req.body.formaPagamento },
    });
    const mov = await FinMovimento.findOne({ where: { baixaId: baixa.id }, transaction });
    if (!mov || centavos(mov.valor) !== centavos(Math.abs(item.valor))) throw erro(400, "O valor líquido da baixa não fecha com o extrato.");
    await mov.update({ conciliado: true, conciliadoEm: new Date(), extratoItemId: item.id }, { transaction });
    await item.update({ status: "CONCILIADO", movimentoId: mov.id }, { transaction });
    return { ok: true };
  }
  const m = await FinMovimento.create(
    {
      contaId: item.contaId,
      origem: "EXTRATO",
      data: item.data,
      tipo: Number(item.valor) >= 0 ? "CREDITO" : "DEBITO",
      valor: Math.abs(Number(item.valor)),
      descricao: req.body.descricao || item.descricao,
      categoriaId: vazioParaNull(req.body.categoriaId),
      lojaId: vazioParaNull(req.body.lojaId),
      documento: item.documento,
      conciliado: true,
      conciliadoEm: new Date(),
      extratoItemId: item.id,
      usuarioId: req.usuario.id,
    },
    { transaction },
  );
  await item.update({ status: "CONCILIADO", movimentoId: m.id }, { transaction });
  await auditar({ req, transaction, entidade: "movimento", entidadeId: m.id, acao: "CREATE", depois: m, descricao: `Lançado do extrato: ${m.descricao || ""}` });
  return m;
});

// ---------------------------------------------------------------- sistema

export const verSistema = leitura("ler o sistema", async (req) => {
  const { inicio, fim } = periodo(req.query);
  const config = await lerConfig();
  const fontes = req.query.fonte ? String(req.query.fonte).split(",") : null;
  const itens = await lancamentosDoSistema({ inicio, fim, config: { ...config, fontes: {} }, fontes, lojaId: req.query.lojaId || null });
  const cats = await carregarCategorias();
  const lista = itens.map((i) => {
    const c = cats.porChave.get(i.categoriaChave);
    return { ...i, categoria: c ? { id: c.id, codigo: c.codigo, nome: c.nome } : null, fonteAtiva: config.fontes?.[i.fonte] ?? true };
  });
  const porFonte = {};
  for (const i of lista) {
    porFonte[i.fonte] = porFonte[i.fonte] || { fonte: i.fonte, nome: FONTES[i.fonte]?.nome, receitas: 0, despesas: 0, quantidade: 0, noFinanceiro: 0 };
    porFonte[i.fonte][i.natureza === "RECEITA" ? "receitas" : "despesas"] += centavos(i.valor);
    porFonte[i.fonte].quantidade += 1;
    if (i.noFinanceiro) porFonte[i.fonte].noFinanceiro += 1;
  }
  return {
    inicio,
    fim,
    itens: lista,
    porFonte: Object.values(porFonte).map((f) => ({ ...f, receitas: reaisDe(f.receitas), despesas: reaisDe(f.despesas) })),
  };
});

/**
 * Traz itens do sistema para dentro do financeiro como títulos (ligados pela
 * chave de origem, então não contam duas vezes). Item já realizado (dinheiro
 * que entrou, gasto feito) pode vir com baixa numa conta escolhida.
 */
export const trazerDoSistema = emTransacao("trazer do sistema", async (req, transaction) => {
  const { chaves, inicio, fim, contaId, baixar: baixarRealizados, empresaId } = req.body;
  if (!Array.isArray(chaves) || !chaves.length) throw erro(400, "Escolha os itens.");
  const itens = await lancamentosDoSistema({ inicio: validarData(inicio, "o início"), fim: validarData(fim, "o fim"), config: { fontes: {} } });
  const porChave = new Map(itens.map((i) => [i.chave, i]));
  const cats = await carregarCategorias();
  let criados = 0;
  for (const chave of chaves) {
    const i = porChave.get(chave);
    if (!i || i.noFinanceiro) continue;
    const [fonte, ...resto] = chave.split(":");
    const t = await ContaPagar.create(
      {
        tipo: i.natureza === "RECEITA" ? "RECEBER" : "PAGAR",
        origem: "AVULSO",
        origemSistema: fonte,
        origemId: resto.join(":").slice(0, 80),
        empresaId: empresaId || null,
        descricao: i.descricao.slice(0, 200),
        valor: i.valor,
        moeda: "BRL",
        vencimento: i.data,
        dataEmissao: i.data,
        dataCompetencia: i.competencia,
        categoriaId: cats.porChave.get(i.categoriaChave)?.id || null,
        lojaId: i.lojaId || null,
        formaPagamento: i.categoriaChave === "receita_dinheiro" ? "DINHEIRO" : "PIX",
        status: "PENDENTE",
        criadoPorId: req.usuario.id,
        observacao: `Trazido do sistema (${FONTES[fonte]?.nome || fonte})`,
      },
      { transaction },
    );
    await auditar({ req, transaction, entidade: "titulo", entidadeId: t.id, acao: "CREATE", depois: t, descricao: `Trazido do sistema: "${t.descricao}"` });
    if (baixarRealizados && i.realizado && !i.soCompetencia) {
      await criarBaixa({ req, transaction, tituloId: t.id, dados: { valorPrincipal: i.valor, contaId: contaId || null, dataPagamento: i.data } });
    }
    criados += 1;
  }
  return { criados };
});

/**
 * Exclui itens do sistema do financeiro: deixam de contar na DRE, no fluxo e
 * na lista. O registro de origem (compra, gasto...) não é apagado. Volta pela lixeira.
 */
export const excluirDoSistema = emTransacao("excluir do sistema", async (req, transaction) => {
  const { chaves, inicio, fim } = req.body;
  if (!Array.isArray(chaves) || !chaves.length) throw erro(400, "Escolha os itens.");
  const itens = await lancamentosDoSistema({ inicio: validarData(inicio, "o início"), fim: validarData(fim, "o fim"), config: { fontes: {} } });
  const porChave = new Map(itens.map((i) => [i.chave, i]));
  let excluidos = 0;
  for (const chave of chaves) {
    const i = porChave.get(chave);
    if (!i) continue;
    if (i.noFinanceiro) throw erro(400, `"${i.descricao}" já foi trazido para o financeiro: exclua o título em Contas a pagar/receber.`);
    const reg = await FinSistemaExcluido.create({ chave, descricao: String(i.descricao || "").slice(0, 250), valor: i.valor, data: i.data, usuarioId: req.usuario.id }, { transaction });
    await auditar({ req, transaction, entidade: "sistema_item", entidadeId: reg.id, acao: "DELETE", antes: { ...i, fonteNome: FONTES[i.fonte]?.nome }, descricao: `Excluído do financeiro (${FONTES[i.fonte]?.nome || i.fonte}): ${i.descricao} · ${Number(i.valor).toFixed(2)}` });
    excluidos += 1;
  }
  return { excluidos };
});

// ---------------------------------------------------------------- relatórios

export const relatorioDre = leitura("montar a DRE", async (req) => {
  const { inicio, fim } = periodo(req.query, 0);
  const cfg = await lerConfig();
  const incluirSistema = req.query.sistema !== undefined ? req.query.sistema !== "0" : cfg.incluirSistemaNaDre !== false;
  return dre({ inicio, fim, empresaId: req.query.empresaId || null, lojaId: req.query.lojaId || null, incluirSistema, detalhar: req.query.detalhar === "1", colunas: req.query.colunas || "mes" });
});

export const relatorioFluxo = leitura("montar o fluxo de caixa", async (req) => {
  const { inicio, fim } = periodo(req.query, 30);
  return fluxoDeCaixa({ inicio, fim, agrupar: req.query.agrupar || "dia", empresaId: req.query.empresaId || null, contaId: req.query.contaId || null, incluirSistema: req.query.sistema !== "0" });
});

export const relatorioVencimentos = leitura("montar os vencimentos", (req) => vencimentosPorFaixa({ tipo: req.query.tipo || null, empresaId: req.query.empresaId || null }));

// Razão: todas as baixas e movimentos do período (o que entrou e saiu)
export const relatorioMovimentos = leitura("listar movimentos", async (req) => {
  const { inicio, fim } = periodo(req.query, 30);
  const where = { data: { [Op.between]: [inicio, fim] } };
  if (req.query.contaId) where.contaId = req.query.contaId;
  if (req.query.tipo) where.tipo = req.query.tipo;
  if (req.query.conciliado) where.conciliado = req.query.conciliado === "1";
  const movimentos = await FinMovimento.findAll({
    where,
    include: [
      { model: FinConta, as: "conta", attributes: ["id", "nome"] },
      { model: FinCategoria, as: "categoria", attributes: ["id", "codigo", "nome"] },
      { model: Loja, as: "loja", attributes: ["id", "nome"] },
      { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
      { model: FinBaixa, as: "baixa", attributes: ["id", "contaPagarId"] },
    ],
    order: [["data", "ASC"], ["created_at", "ASC"]],
  });
  return { inicio, fim, movimentos };
});

// ---------------------------------------------------------------- auditoria e lixeira

const historicoDe = async (entidade, id) => {
  const where =
    entidade === "titulo"
      ? {
          [Op.or]: [
            { entidade, entidadeId: String(id) },
            { entidade: "baixa", [Op.or]: [sequelize.where(sequelize.literal(`depois->>'contaPagarId'`), String(id)), sequelize.where(sequelize.literal(`antes->>'contaPagarId'`), String(id))] },
          ],
        }
      : { entidade, entidadeId: String(id) };
  const eventos = await FinAuditoria.findAll({ where, order: [["id", "ASC"]] });
  return eventos.map((e) => ({ ...e.get({ plain: true }), alteracoes: camposAlterados(e.antes, e.depois) }));
};

export const historico = leitura("abrir o histórico", (req) => historicoDe(req.params.entidade, req.params.id));

export const listarAuditoria = leitura("listar a auditoria", async (req) => {
  const q = req.query;
  const where = {};
  if (q.entidade) where.entidade = q.entidade;
  if (q.acao) where.acao = q.acao;
  if (q.usuarioId) where.usuarioId = q.usuarioId;
  if (q.de || q.ate) {
    where.created_at = {};
    if (q.de) where.created_at[Op.gte] = new Date(`${q.de}T00:00:00-03:00`);
    if (q.ate) where.created_at[Op.lte] = new Date(`${q.ate}T23:59:59-03:00`);
  }
  if (q.busca) where.descricao = { [Op.iLike]: `%${q.busca}%` };
  const eventos = await FinAuditoria.findAll({ where, order: [["id", "DESC"]], limit: Math.min(Number(q.limite) || 500, 5000) });
  return eventos.map((e) => ({ ...e.get({ plain: true }), alteracoes: camposAlterados(e.antes, e.depois) }));
});

const MODELOS_RESTAURAVEIS = {
  empresa: FinEmpresa,
  conta: FinConta,
  categoria: FinCategoria,
  centro_custo: FinCentroCusto,
  pessoa: Fornecedor,
  movimento: FinMovimento,
  extrato_item: FinExtratoItem,
};

const existeAtualmente = async (evento) => {
  if (evento.entidade === "titulo") return Boolean(await ContaPagar.findByPk(evento.entidadeId));
  if (evento.entidade === "baixa") return Boolean(await FinBaixa.findByPk(evento.entidadeId));
  if (evento.entidade === "transferencia") return (await FinMovimento.count({ where: { transferenciaId: evento.entidadeId } })) > 0;
  // item do sistema "existe" enquanto NÃO estiver na lista de excluídos
  if (evento.entidade === "sistema_item") return !(await FinSistemaExcluido.findByPk(evento.entidadeId));
  const model = MODELOS_RESTAURAVEIS[evento.entidade];
  return model ? Boolean(await model.findByPk(evento.entidadeId)) : true;
};

export const lixeira = leitura("abrir a lixeira", async () => {
  const exclusoes = await FinAuditoria.findAll({ where: { acao: "DELETE" }, order: [["id", "DESC"]], limit: 1000 });
  const lista = [];
  const vistos = new Set();
  for (const e of exclusoes) {
    const k = `${e.entidade}:${e.entidadeId}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    if (await existeAtualmente(e)) continue;
    lista.push(e);
  }
  return lista;
});

const limparFoto = (foto) => {
  const copia = { ...foto };
  delete copia.rateios;
  delete copia.baixas;
  delete copia.movimentos;
  delete copia.movimento;
  return copia;
};

export const restaurar = emTransacao("restaurar", async (req, transaction) => {
  const evento = await FinAuditoria.findByPk(req.params.id, { transaction });
  if (!evento || evento.acao !== "DELETE") throw erro(404, "Exclusão não encontrada.");
  if (await existeAtualmente(evento)) throw erro(400, "Esse registro já existe (foi restaurado antes).");
  const foto = evento.antes || {};
  if (evento.entidade === "titulo") {
    await ContaPagar.create(limparFoto(foto), { transaction, hooks: false });
    if (foto.origemSistema === "SOLICITACAO") {
      const { religarSolicitacao } = await import("./financeiroSolicitacoesController.js");
      await religarSolicitacao(foto.origemId, foto.id, req.usuario.id, transaction);
    }
    for (const r of foto.rateios || []) await FinRateio.create(r, { transaction });
    for (const b of foto.baixas || []) await FinBaixa.create(b, { transaction });
    for (const m of foto.movimentos || []) {
      const contaExiste = await FinConta.findByPk(m.contaId, { transaction });
      if (contaExiste) await FinMovimento.create({ ...m, conciliado: false, conciliadoEm: null, extratoItemId: null }, { transaction });
    }
    await recalcularTitulo(foto.id, transaction);
  } else if (evento.entidade === "baixa") {
    const titulo = await ContaPagar.findByPk(foto.contaPagarId, { transaction });
    if (!titulo) throw erro(400, "O título dessa baixa não existe mais: restaure o título primeiro.");
    await FinBaixa.create(limparFoto(foto), { transaction });
    if (foto.movimento) await FinMovimento.create({ ...foto.movimento, conciliado: false, conciliadoEm: null, extratoItemId: null }, { transaction });
    await recalcularTitulo(foto.contaPagarId, transaction);
  } else if (evento.entidade === "sistema_item") {
    await FinSistemaExcluido.destroy({ where: { id: evento.entidadeId }, transaction });
  } else if (evento.entidade === "transferencia") {
    for (const m of foto.movimentos || []) await FinMovimento.create({ ...m, conciliado: false, conciliadoEm: null, extratoItemId: null }, { transaction });
  } else {
    const model = MODELOS_RESTAURAVEIS[evento.entidade];
    if (!model) throw erro(400, "Esse tipo de registro não pode ser restaurado.");
    const dados = { ...foto };
    if (evento.entidade === "movimento") Object.assign(dados, { conciliado: false, conciliadoEm: null, extratoItemId: null });
    await model.create(dados, { transaction });
  }
  await auditar({ req, transaction, entidade: evento.entidade, entidadeId: evento.entidadeId, acao: "RESTORE", depois: foto, descricao: `Restaurado da lixeira: ${evento.descricao || ""}` });
  return { ok: true };
});
