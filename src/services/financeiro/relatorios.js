// Relatórios do Financeiro: saldos, extrato, DRE (competência), fluxo de
// caixa (realizado e projetado), vencimentos por faixa e painel.
import { Op } from "sequelize";
import { ContaPagar, Fornecedor, Loja } from "../../models/index.js";
import {
  FinBaixa,
  FinCategoria,
  FinConfig,
  FinConta,
  FinMovimento,
  FinRateio,
} from "../../models/financeiro.js";
import { lancamentosDoSistema, mesesEntre } from "./sistema.js";
import { centavos, reaisDe, saldoDoTitulo, valorDoTitulo } from "./titulos.js";

export const hojeBrt = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
export const somarDias = (dia, n) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

export const lerConfig = async () => {
  const cfg = await FinConfig.findByPk(1);
  return cfg?.dados || {};
};

// ---------------------------------------------------------------- categorias

export const carregarCategorias = async () => {
  const todas = await FinCategoria.findAll({ order: [["codigo", "ASC"]] });
  const porId = new Map(todas.map((c) => [c.id, c]));
  const porChave = new Map(todas.filter((c) => c.chaveSistema).map((c) => [c.chaveSistema.replace("sistema:", ""), c]));
  return { todas, porId, porChave };
};

// Categoria padrão de um título sem categoria
const categoriaPadraoDoTitulo = (t, cats) => {
  if (t.origem === "COMPRA") return cats.porChave.get("compra_estoque");
  return cats.porChave.get(t.tipo === "RECEBER" ? "receita_outras" : "outras_despesas");
};

// Partes do título por categoria/loja (rateio, ou a categoria do título)
const partesDoTitulo = (t, rateios, cats) => {
  const valor = valorDoTitulo(t);
  if (rateios?.length) {
    return rateios.map((r) => ({
      categoria: cats.porId.get(r.categoriaId) || cats.porId.get(t.categoriaId) || categoriaPadraoDoTitulo(t, cats),
      lojaId: r.lojaId || t.lojaId || null,
      centroCustoId: r.centroCustoId || t.centroCustoId || null,
      valor: Number(r.valor),
      fracao: valor ? Number(r.valor) / valor : 0,
    }));
  }
  return [
    {
      categoria: cats.porId.get(t.categoriaId) || categoriaPadraoDoTitulo(t, cats),
      lojaId: t.lojaId || null,
      centroCustoId: t.centroCustoId || null,
      valor,
      fracao: 1,
    },
  ];
};

const competenciaDoTitulo = (t) => String(t.dataCompetencia || t.dataEmissao || t.vencimento).slice(0, 10);

// ---------------------------------------------------------------- saldos

export const saldosDasContas = async ({ ate = hojeBrt(), empresaId, incluirInativas = false } = {}) => {
  const where = {};
  if (empresaId) where.empresaId = empresaId;
  if (!incluirInativas) where.ativo = true;
  const contas = await FinConta.findAll({ where, order: [["nome", "ASC"]] });
  if (!contas.length) return [];
  const [linhas] = await FinMovimento.sequelize.query(
    `SELECT m.conta_id,
            SUM(CASE WHEN m.tipo = 'CREDITO' THEN m.valor ELSE 0 END) AS creditos,
            SUM(CASE WHEN m.tipo = 'DEBITO' THEN m.valor ELSE 0 END) AS debitos,
            SUM(CASE WHEN m.conciliado THEN 0 ELSE 1 END) AS nao_conciliados
       FROM fin_movimentos m
       JOIN fin_contas c ON c.id = m.conta_id
      WHERE m.data <= :ate AND m.data >= c.data_saldo_inicial
      GROUP BY m.conta_id`,
    { replacements: { ate } },
  );
  const porConta = new Map(linhas.map((l) => [l.conta_id, l]));
  return contas.map((c) => {
    const l = porConta.get(c.id) || {};
    const saldo = centavos(c.saldoInicial) + centavos(l.creditos) - centavos(l.debitos);
    return {
      ...c.get({ plain: true }),
      creditos: reaisDe(centavos(l.creditos)),
      debitos: reaisDe(centavos(l.debitos)),
      saldo: c.dataSaldoInicial > ate ? null : reaisDe(saldo),
      naoConciliados: Number(l.nao_conciliados || 0),
    };
  });
};

// Saldo somado das contas no fim do dia. `ate`: conta aberta depois do dia
// mas até essa data entra com o saldo inicial (fluxo de caixa).
const saldoTotalEm = async (dia, empresaId, contaId, ate = null) => {
  const saldos = await saldosDasContas({ ate: dia, empresaId, incluirInativas: true });
  return saldos
    .filter((s) => !contaId || s.id === contaId)
    .reduce((t, s) => {
      if (s.saldo !== null) return t + centavos(s.saldo);
      if (ate && s.dataSaldoInicial <= ate) return t + centavos(s.saldoInicial);
      return t;
    }, 0);
};

/** Extrato de uma conta com saldo linha a linha */
export const extratoDaConta = async ({ contaId, inicio, fim }) => {
  const conta = await FinConta.findByPk(contaId);
  if (!conta) return null;
  const desde = inicio < conta.dataSaldoInicial ? conta.dataSaldoInicial : inicio;
  const anterior = await saldoTotalEm(somarDias(desde, -1), null, contaId);
  const saldoAnterior = conta.dataSaldoInicial >= desde ? centavos(conta.saldoInicial) : anterior;
  const movimentos = await FinMovimento.findAll({
    where: { contaId, data: { [Op.between]: [desde, fim] } },
    include: [
      { model: FinCategoria, as: "categoria", attributes: ["id", "codigo", "nome"] },
      { model: Loja, as: "loja", attributes: ["id", "nome"] },
      { model: FinBaixa, as: "baixa", attributes: ["id", "contaPagarId", "loteId"] },
    ],
    order: [
      ["data", "ASC"],
      ["created_at", "ASC"],
    ],
  });
  let saldo = saldoAnterior;
  const linhas = movimentos.map((m) => {
    saldo += m.tipo === "CREDITO" ? centavos(m.valor) : -centavos(m.valor);
    return { ...m.get({ plain: true }), saldo: reaisDe(saldo) };
  });
  const entradas = movimentos.filter((m) => m.tipo === "CREDITO").reduce((s, m) => s + centavos(m.valor), 0);
  const saidas = movimentos.filter((m) => m.tipo === "DEBITO").reduce((s, m) => s + centavos(m.valor), 0);
  return {
    conta: conta.get({ plain: true }),
    inicio: desde,
    fim,
    saldoAnterior: reaisDe(saldoAnterior),
    entradas: reaisDe(entradas),
    saidas: reaisDe(saidas),
    saldoFinal: reaisDe(saldo),
    linhas,
  };
};

// ---------------------------------------------------------------- DRE

// Linhas de resultado (ordem da DRE)
export const ESTRUTURA_DRE = [
  { grupo: "RECEITA_BRUTA", nome: "Receita bruta", sinal: 1 },
  { grupo: "DEDUCOES", nome: "(−) Deduções da receita", sinal: -1 },
  { total: "RECEITA_LIQUIDA", nome: "= Receita líquida", soma: ["RECEITA_BRUTA", "DEDUCOES"] },
  { grupo: "CUSTOS", nome: "(−) Custos (CMV)", sinal: -1 },
  { total: "LUCRO_BRUTO", nome: "= Lucro bruto", soma: ["RECEITA_LIQUIDA", "CUSTOS"] },
  { grupo: "DESPESAS_PESSOAL", nome: "(−) Despesas com pessoal", sinal: -1 },
  { grupo: "DESPESAS_OCUPACAO", nome: "(−) Ocupação das lojas", sinal: -1 },
  { grupo: "DESPESAS_OPERACIONAIS", nome: "(−) Despesas operacionais", sinal: -1 },
  { grupo: "DESPESAS_ADMINISTRATIVAS", nome: "(−) Despesas administrativas", sinal: -1 },
  {
    total: "RESULTADO_OPERACIONAL",
    nome: "= Resultado operacional (EBITDA)",
    soma: ["LUCRO_BRUTO", "DESPESAS_PESSOAL", "DESPESAS_OCUPACAO", "DESPESAS_OPERACIONAIS", "DESPESAS_ADMINISTRATIVAS"],
  },
  { grupo: "RECEITAS_FINANCEIRAS", nome: "(+) Receitas financeiras", sinal: 1 },
  { grupo: "DESPESAS_FINANCEIRAS", nome: "(−) Despesas financeiras", sinal: -1 },
  { grupo: "NAO_OPERACIONAL", nome: "(±) Não operacional", sinal: 1 },
  {
    total: "RESULTADO_ANTES_IR",
    nome: "= Resultado antes do IR",
    soma: ["RESULTADO_OPERACIONAL", "RECEITAS_FINANCEIRAS", "DESPESAS_FINANCEIRAS", "NAO_OPERACIONAL"],
  },
  { grupo: "IMPOSTOS_LUCRO", nome: "(−) IRPJ e CSLL", sinal: -1 },
  { total: "LUCRO_LIQUIDO", nome: "= Lucro líquido", soma: ["RESULTADO_ANTES_IR", "IMPOSTOS_LUCRO"] },
  { grupo: "INVESTIMENTOS", nome: "(−) Investimentos", sinal: -1 },
  { total: "RESULTADO_FINAL", nome: "= Resultado depois dos investimentos", soma: ["LUCRO_LIQUIDO", "INVESTIMENTOS"] },
];

// Lançamento de DRE: { categoria, mes, valor (positivo = natural da categoria), origem, descricao, lojaId }
export const lancamentosDeCompetencia = async ({ inicio, fim, empresaId, lojaId, incluirSistema, cats, config }) => {
  const lista = [];
  const add = (categoria, dia, valor, origem, descricao, loja, extra = {}) => {
    if (!categoria || !valor) return;
    if (lojaId && loja !== lojaId) return;
    lista.push({ categoria, dia, mes: dia.slice(0, 7), valor, origem, descricao, lojaId: loja || null, ...extra });
  };

  // 1. Títulos pela competência
  const whereTitulo = {
    [Op.and]: [
      ContaPagar.sequelize.where(
        ContaPagar.sequelize.fn("COALESCE", ContaPagar.sequelize.col("data_competencia"), ContaPagar.sequelize.col("data_emissao"), ContaPagar.sequelize.col("vencimento")),
        { [Op.between]: [inicio, fim] },
      ),
    ],
  };
  if (empresaId) whereTitulo.empresaId = empresaId;
  const titulos = await ContaPagar.findAll({ where: whereTitulo, include: [{ model: Fornecedor, as: "fornecedor", attributes: ["nome"] }] });
  const rateios = titulos.length
    ? await FinRateio.findAll({ where: { contaPagarId: titulos.map((t) => t.id) } })
    : [];
  const rateiosPor = new Map();
  for (const r of rateios) {
    if (!rateiosPor.has(r.contaPagarId)) rateiosPor.set(r.contaPagarId, []);
    rateiosPor.get(r.contaPagarId).push(r);
  }
  for (const t of titulos) {
    const dia = competenciaDoTitulo(t);
    for (const p of partesDoTitulo(t, rateiosPor.get(t.id), cats)) {
      add(p.categoria, dia, p.valor, "TITULO", `${t.descricao || ""}${t.fornecedor ? ` · ${t.fornecedor.nome}` : ""}`, p.lojaId, { tituloId: t.id });
    }
  }

  // 2. Juros, multas, descontos e taxas das baixas (pela data do pagamento)
  const baixas = await FinBaixa.findAll({
    where: { dataPagamento: { [Op.between]: [inicio, fim] } },
    include: [{ model: ContaPagar, as: "titulo", attributes: ["id", "tipo", "descricao", "lojaId", "empresaId"] }],
  });
  for (const b of baixas) {
    const t = b.titulo;
    if (!t || (empresaId && t.empresaId !== empresaId)) continue;
    const encargos = centavos(b.juros) + centavos(b.multa) - centavos(b.desconto);
    if (t.tipo === "RECEBER") {
      add(cats.porChave.get("juros_recebidos"), b.dataPagamento, reaisDe(encargos), "BAIXA", `Juros/multa − desconto · ${t.descricao}`, t.lojaId);
      add(cats.porChave.get("taxa_cartao"), b.dataPagamento, Number(b.taxas), "BAIXA", `Taxas no recebimento · ${t.descricao}`, t.lojaId);
    } else {
      add(cats.porChave.get("juros_pagos"), b.dataPagamento, reaisDe(encargos), "BAIXA", `Juros/multa − desconto · ${t.descricao}`, t.lojaId);
      add(cats.porChave.get("tarifas"), b.dataPagamento, Number(b.taxas), "BAIXA", `Tarifas no pagamento · ${t.descricao}`, t.lojaId);
    }
  }

  // 3. Lançamentos avulsos do extrato (tarifa, rendimento...) com categoria
  const whereMov = { origem: { [Op.in]: ["AVULSO", "EXTRATO"] }, data: { [Op.between]: [inicio, fim] }, categoriaId: { [Op.ne]: null } };
  const movimentos = await FinMovimento.findAll({ where: whereMov, include: [{ model: FinConta, as: "conta", attributes: ["empresaId"] }] });
  for (const m of movimentos) {
    if (empresaId && m.conta?.empresaId !== empresaId) continue;
    const cat = cats.porId.get(m.categoriaId);
    if (!cat) continue;
    // crédito numa despesa (estorno) ou débito numa receita reduz a linha
    const natural = (cat.natureza === "RECEITA") === (m.tipo === "CREDITO");
    add(cat, m.data, natural ? Number(m.valor) : -Number(m.valor), "MOVIMENTO", m.descricao || "Lançamento avulso", m.lojaId);
  }

  // 4. O que vem dos outros módulos (e ainda não virou título)
  if (incluirSistema) {
    const itens = await lancamentosDoSistema({ inicio, fim, config });
    for (const i of itens) {
      if (i.noFinanceiro || i.pendencia) continue;
      if (!(i.competencia >= inicio && i.competencia <= fim)) continue;
      add(cats.porChave.get(i.categoriaChave), i.competencia, i.valor, `SISTEMA:${i.fonte}`, i.descricao, i.lojaId, { chave: i.chave, link: i.link });
    }
  }
  return lista;
};

export const dre = async ({ inicio, fim, empresaId, lojaId, incluirSistema = true, detalhar = false, colunas = "mes" }) => {
  const [cats, config] = await Promise.all([carregarCategorias(), lerConfig()]);
  const lancamentos = await lancamentosDeCompetencia({ inicio, fim, empresaId, lojaId, incluirSistema, cats, config });
  // Colunas: um mês por coluna (padrão) ou uma loja por coluna
  let meses;
  let nomesColunas = {};
  if (colunas === "loja") {
    for (const l of lancamentos) l.mes = l.lojaId || "sem_loja";
    const ids = [...new Set(lancamentos.filter((l) => l.categoria.grupoDre).map((l) => l.mes))];
    const lojas = await Loja.findAll({ where: { id: ids.filter((i) => i !== "sem_loja") }, attributes: ["id", "nome"] });
    nomesColunas = Object.fromEntries(lojas.map((l) => [l.id, l.nome]));
    nomesColunas.sem_loja = "Geral (sem loja)";
    meses = ids.sort((a, b) => (a === "sem_loja" ? 1 : b === "sem_loja" ? -1 : (nomesColunas[a] || "").localeCompare(nomesColunas[b] || "", "pt-BR")));
  } else {
    meses = mesesEntre(inicio, fim).map((m) => m.chave);
    nomesColunas = Object.fromEntries(meses.map((m) => [m, `${m.slice(5)}/${m.slice(0, 4)}`]));
  }

  // Soma por categoria analítica e mês
  const porCategoria = new Map();
  for (const l of lancamentos) {
    const grupo = l.categoria.grupoDre;
    if (!grupo) continue; // categorias sem grupo (ex.: compra para estoque, transferências) não entram
    if (!porCategoria.has(l.categoria.id)) porCategoria.set(l.categoria.id, { categoria: l.categoria, meses: {}, total: 0, itens: [] });
    const linha = porCategoria.get(l.categoria.id);
    linha.meses[l.mes] = reaisDe(centavos(linha.meses[l.mes]) + centavos(l.valor));
    linha.total = reaisDe(centavos(linha.total) + centavos(l.valor));
    if (detalhar) linha.itens.push(l);
  }

  const linhas = [];
  const totaisGrupo = {};
  for (const bloco of ESTRUTURA_DRE) {
    if (bloco.grupo) {
      const cats2 = [...porCategoria.values()]
        .filter((l) => l.categoria.grupoDre === bloco.grupo)
        .sort((a, b) => a.categoria.codigo.localeCompare(b.categoria.codigo, "pt-BR", { numeric: true }));
      const mesesGrupo = {};
      let total = 0;
      for (const c of cats2) {
        for (const m of meses) mesesGrupo[m] = (mesesGrupo[m] || 0) + centavos(c.meses[m]);
        total += centavos(c.total);
      }
      // valor com sinal para os totais
      totaisGrupo[bloco.grupo] = { meses: Object.fromEntries(meses.map((m) => [m, (mesesGrupo[m] || 0) * bloco.sinal])), total: total * bloco.sinal };
      linhas.push({
        tipo: "grupo",
        chave: bloco.grupo,
        nome: bloco.nome,
        sinal: bloco.sinal,
        meses: Object.fromEntries(meses.map((m) => [m, reaisDe(mesesGrupo[m] || 0)])),
        total: reaisDe(total),
      });
      for (const c of cats2) {
        linhas.push({
          tipo: "categoria",
          chave: c.categoria.id,
          grupo: bloco.grupo,
          codigo: c.categoria.codigo,
          nome: c.categoria.nome,
          meses: Object.fromEntries(meses.map((m) => [m, c.meses[m] || 0])),
          total: c.total,
          itens: detalhar ? c.itens.map((i) => ({ dia: i.dia, valor: i.valor, origem: i.origem, descricao: i.descricao, tituloId: i.tituloId, link: i.link })) : undefined,
        });
      }
    } else {
      const mesesTot = {};
      let total = 0;
      for (const chave of bloco.soma) {
        const g = totaisGrupo[chave];
        if (!g) continue;
        for (const m of meses) mesesTot[m] = (mesesTot[m] || 0) + (g.meses[m] || 0);
        total += g.total;
      }
      totaisGrupo[bloco.total] = { meses: mesesTot, total };
      linhas.push({
        tipo: "total",
        chave: bloco.total,
        nome: bloco.nome,
        meses: Object.fromEntries(meses.map((m) => [m, reaisDe(mesesTot[m] || 0)])),
        total: reaisDe(total),
      });
    }
  }
  const receitaLiquida = totaisGrupo.RECEITA_LIQUIDA?.total || 0;
  for (const l of linhas) {
    const base = l.tipo === "total" ? l.total : l.tipo === "grupo" ? l.total * (l.sinal || 1) : null;
    l.percentualReceita = receitaLiquida && base !== null ? Number(((centavos(base) / receitaLiquida) * 100).toFixed(2)) : null;
  }
  return { inicio, fim, meses, colunas: meses.map((m) => ({ chave: m, nome: nomesColunas[m] || m })), linhas, incluirSistema, porLoja: colunas === "loja" };
};

// ---------------------------------------------------------------- fluxo de caixa

const chavePeriodo = (dia, agrupar) => {
  if (agrupar === "mes") return dia.slice(0, 7);
  if (agrupar === "semana") {
    const d = new Date(`${dia}T12:00:00Z`);
    const semana = (d.getUTCDay() + 6) % 7; // segunda = 0
    d.setUTCDate(d.getUTCDate() - semana);
    return d.toISOString().slice(0, 10);
  }
  return dia;
};

/**
 * Fluxo de caixa: realizado até hoje (baixas, lançamentos avulsos e o que
 * entrou/saiu nas lojas pelo sistema) e projetado daqui pra frente (títulos
 * em aberto + previstos do sistema). Transferências entre contas não entram.
 */
export const fluxoDeCaixa = async ({ inicio, fim, agrupar = "dia", empresaId, contaId, incluirSistema = true }) => {
  const [cats, config] = await Promise.all([carregarCategorias(), lerConfig()]);
  const hoje = hojeBrt();
  const itens = [];
  const add = (dia, tipo, valor, categoria, descricao, origem, realizado, extra = {}) => {
    if (!valor) return;
    itens.push({ dia, tipo, valor: Number(valor), categoria: categoria ? { id: categoria.id, codigo: categoria.codigo, nome: categoria.nome } : null, descricao, origem, realizado, ...extra });
  };

  // Realizado: movimentos das contas (menos transferências)
  const whereMov = { data: { [Op.between]: [inicio, fim] }, origem: { [Op.ne]: "TRANSFERENCIA" } };
  if (contaId) whereMov.contaId = contaId;
  const movimentos = await FinMovimento.findAll({
    where: whereMov,
    include: [
      { model: FinConta, as: "conta", attributes: ["id", "nome", "empresaId"] },
      { model: FinBaixa, as: "baixa", attributes: ["id", "contaPagarId"], include: [{ model: ContaPagar, as: "titulo", attributes: ["id", "categoriaId", "tipo", "origem"] }] },
    ],
  });
  for (const m of movimentos) {
    if (empresaId && m.conta?.empresaId !== empresaId) continue;
    const t = m.baixa?.titulo;
    const cat = cats.porId.get(m.categoriaId) || (t ? cats.porId.get(t.categoriaId) || categoriaPadraoDoTitulo(t, cats) : null);
    add(m.data, m.tipo === "CREDITO" ? "ENTRADA" : "SAIDA", m.valor, cat, m.descricao, m.origem, true, { conta: m.conta?.nome, tituloId: t?.id });
  }
  // Baixas sem conta (histórico) também são caixa realizado
  if (!contaId) {
    const baixasSemConta = await FinBaixa.findAll({
      where: { contaId: null, dataPagamento: { [Op.between]: [inicio, fim] } },
      include: [{ model: ContaPagar, as: "titulo" }],
    });
    for (const b of baixasSemConta) {
      const t = b.titulo;
      if (!t || (empresaId && t.empresaId !== empresaId)) continue;
      add(b.dataPagamento, t.tipo === "RECEBER" ? "ENTRADA" : "SAIDA", b.valorLiquido, cats.porId.get(t.categoriaId) || categoriaPadraoDoTitulo(t, cats), t.descricao, "BAIXA_SEM_CONTA", true, { tituloId: t.id, conta: "Sem conta informada" });
    }
  }

  // Projetado: títulos em aberto (vencidos entram como hoje)
  const whereTit = { status: { [Op.in]: ["PENDENTE", "PARCIAL"] }, vencimento: { [Op.lte]: fim } };
  if (empresaId) whereTit.empresaId = empresaId;
  if (contaId) whereTit.contaPrevistaId = contaId;
  const abertos = await ContaPagar.findAll({ where: whereTit });
  for (const t of abertos) {
    const venc = String(t.vencimento).slice(0, 10);
    const dia = venc < hoje ? hoje : venc;
    if (dia < inicio) continue;
    add(dia, t.tipo === "RECEBER" ? "ENTRADA" : "SAIDA", saldoDoTitulo(t), cats.porId.get(t.categoriaId) || categoriaPadraoDoTitulo(t, cats), t.descricao, "TITULO", false, {
      tituloId: t.id,
      vencido: venc < hoje,
      vencimento: venc,
    });
  }

  // Sistema: realizado nas lojas (dinheiro, gastos) e previstos (salário, aluguel)
  if (incluirSistema && !contaId) {
    const sist = await lancamentosDoSistema({ inicio, fim, config });
    for (const i of sist) {
      if (i.noFinanceiro || i.soCompetencia) continue;
      // ex.: salário do mês pago no dia 5 do mês seguinte, fora do período pedido
      if (i.data < inicio || i.data > fim) continue;
      if (!i.realizado && i.data < hoje) continue; // previsto que já passou sem título: não projeta
      add(i.data, i.natureza === "RECEITA" ? "ENTRADA" : "SAIDA", i.valor, cats.porChave.get(i.categoriaChave), i.descricao, `SISTEMA:${i.fonte}`, i.realizado, { chave: i.chave, link: i.link, pendencia: i.pendencia });
    }
  }

  const saldoInicial = await saldoTotalEm(somarDias(inicio, -1), empresaId, contaId, fim);
  const periodos = new Map();
  for (const i of itens) {
    const k = chavePeriodo(i.dia, agrupar);
    if (!periodos.has(k)) periodos.set(k, { periodo: k, entradasRealizadas: 0, saidasRealizadas: 0, entradasPrevistas: 0, saidasPrevistas: 0 });
    const p = periodos.get(k);
    const campo = `${i.tipo === "ENTRADA" ? "entradas" : "saidas"}${i.realizado ? "Realizadas" : "Previstas"}`;
    p[campo] += centavos(i.valor);
  }
  // Garante todos os períodos do intervalo
  for (let d = inicio; d <= fim; d = somarDias(d, 1)) {
    const k = chavePeriodo(d, agrupar);
    if (!periodos.has(k)) periodos.set(k, { periodo: k, entradasRealizadas: 0, saidasRealizadas: 0, entradasPrevistas: 0, saidasPrevistas: 0 });
  }
  let acumulado = saldoInicial;
  const lista = [...periodos.values()]
    .sort((a, b) => (a.periodo < b.periodo ? -1 : 1))
    .map((p) => {
      const saldoPeriodo = p.entradasRealizadas + p.entradasPrevistas - p.saidasRealizadas - p.saidasPrevistas;
      acumulado += saldoPeriodo;
      return {
        periodo: p.periodo,
        entradasRealizadas: reaisDe(p.entradasRealizadas),
        saidasRealizadas: reaisDe(p.saidasRealizadas),
        entradasPrevistas: reaisDe(p.entradasPrevistas),
        saidasPrevistas: reaisDe(p.saidasPrevistas),
        entradas: reaisDe(p.entradasRealizadas + p.entradasPrevistas),
        saidas: reaisDe(p.saidasRealizadas + p.saidasPrevistas),
        saldoPeriodo: reaisDe(saldoPeriodo),
        saldoAcumulado: reaisDe(acumulado),
      };
    });

  // Por categoria
  const porCategoria = new Map();
  for (const i of itens) {
    const k = `${i.tipo}:${i.categoria?.id || "sem"}`;
    if (!porCategoria.has(k)) porCategoria.set(k, { tipo: i.tipo, categoria: i.categoria, realizado: 0, previsto: 0 });
    porCategoria.get(k)[i.realizado ? "realizado" : "previsto"] += centavos(i.valor);
  }
  return {
    inicio,
    fim,
    agrupar,
    hoje,
    saldoInicial: reaisDe(saldoInicial),
    saldoFinal: reaisDe(acumulado),
    periodos: lista,
    porCategoria: [...porCategoria.values()]
      .map((c) => ({ ...c, realizado: reaisDe(c.realizado), previsto: reaisDe(c.previsto), total: reaisDe(c.realizado + c.previsto) }))
      .sort((a, b) => (a.tipo === b.tipo ? b.total - a.total : a.tipo === "ENTRADA" ? -1 : 1)),
    itens: itens.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0)),
  };
};

// ---------------------------------------------------------------- vencimentos

export const FAIXAS = [
  { chave: "vencido_90", nome: "Vencido há mais de 90 dias", de: -Infinity, ate: -91 },
  { chave: "vencido_61_90", nome: "Vencido 61–90 dias", de: -90, ate: -61 },
  { chave: "vencido_31_60", nome: "Vencido 31–60 dias", de: -60, ate: -31 },
  { chave: "vencido_1_30", nome: "Vencido 1–30 dias", de: -30, ate: -1 },
  { chave: "hoje", nome: "Vence hoje", de: 0, ate: 0 },
  { chave: "vence_1_7", nome: "Vence em 1–7 dias", de: 1, ate: 7 },
  { chave: "vence_8_30", nome: "Vence em 8–30 dias", de: 8, ate: 30 },
  { chave: "vence_31_60", nome: "Vence em 31–60 dias", de: 31, ate: 60 },
  { chave: "vence_60", nome: "Vence em mais de 60 dias", de: 61, ate: Infinity },
];

export const vencimentosPorFaixa = async ({ tipo, empresaId }) => {
  const hoje = hojeBrt();
  const where = { status: { [Op.in]: ["PENDENTE", "PARCIAL"] } };
  if (tipo) where.tipo = tipo;
  if (empresaId) where.empresaId = empresaId;
  const titulos = await ContaPagar.findAll({ where, include: [{ model: Fornecedor, as: "fornecedor", attributes: ["id", "nome"] }] });
  const faixas = FAIXAS.map((f) => ({ ...f, PAGAR: 0, RECEBER: 0, quantidadePAGAR: 0, quantidadeRECEBER: 0 }));
  const porPessoa = new Map();
  for (const t of titulos) {
    const dias = diasEntre(hoje, String(t.vencimento).slice(0, 10));
    const faixa = faixas.find((f) => dias >= f.de && dias <= f.ate);
    const saldo = centavos(saldoDoTitulo(t));
    faixa[t.tipo] += saldo;
    faixa[`quantidade${t.tipo}`] += 1;
    const pessoa = t.fornecedor?.nome || "(sem fornecedor/cliente)";
    const k = `${t.tipo}:${pessoa}`;
    if (!porPessoa.has(k)) porPessoa.set(k, { tipo: t.tipo, nome: pessoa, aberto: 0, vencido: 0, quantidade: 0 });
    const p = porPessoa.get(k);
    p.aberto += saldo;
    if (dias < 0) p.vencido += saldo;
    p.quantidade += 1;
  }
  return {
    hoje,
    faixas: faixas.map((f) => ({ chave: f.chave, nome: f.nome, PAGAR: reaisDe(f.PAGAR), RECEBER: reaisDe(f.RECEBER), quantidadePAGAR: f.quantidadePAGAR, quantidadeRECEBER: f.quantidadeRECEBER })),
    porPessoa: [...porPessoa.values()].map((p) => ({ ...p, aberto: reaisDe(p.aberto), vencido: reaisDe(p.vencido) })).sort((a, b) => b.aberto - a.aberto),
  };
};

// ---------------------------------------------------------------- painel

export const painel = async ({ empresaId }) => {
  const hoje = hojeBrt();
  const inicioMes = `${hoje.slice(0, 7)}-01`;
  const fimMes = somarDias(`${hoje.slice(0, 7)}-01`, 40).slice(0, 7) + "-01";
  const ultimoDiaMes = somarDias(fimMes, -1);
  const [contas, venc, dreMes, fluxo] = await Promise.all([
    saldosDasContas({ empresaId }),
    vencimentosPorFaixa({ empresaId }),
    dre({ inicio: inicioMes, fim: ultimoDiaMes, empresaId }),
    fluxoDeCaixa({ inicio: hoje, fim: somarDias(hoje, 30), agrupar: "dia", empresaId }),
  ]);
  const soma = (tipo, chaves) => reaisDe(venc.faixas.filter((f) => chaves.includes(f.chave)).reduce((s, f) => s + centavos(f[tipo]), 0));
  const vencidas = ["vencido_90", "vencido_61_90", "vencido_31_60", "vencido_1_30"];
  const linha = (chave) => dreMes.linhas.find((l) => l.chave === chave)?.total || 0;
  return {
    hoje,
    saldoTotal: reaisDe(contas.reduce((s, c) => s + centavos(c.saldo), 0)),
    contas: contas.map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo, saldo: c.saldo, naoConciliados: c.naoConciliados, cor: c.cor })),
    pagar: { vencido: soma("PAGAR", vencidas), hoje: soma("PAGAR", ["hoje"]), proximos7: soma("PAGAR", ["vence_1_7"]), proximos30: soma("PAGAR", ["vence_8_30"]) },
    receber: { vencido: soma("RECEBER", vencidas), hoje: soma("RECEBER", ["hoje"]), proximos7: soma("RECEBER", ["vence_1_7"]), proximos30: soma("RECEBER", ["vence_8_30"]) },
    mes: {
      inicio: inicioMes,
      fim: ultimoDiaMes,
      receitaBruta: linha("RECEITA_BRUTA"),
      receitaLiquida: linha("RECEITA_LIQUIDA"),
      resultadoOperacional: linha("RESULTADO_OPERACIONAL"),
      lucroLiquido: linha("LUCRO_LIQUIDO"),
      despesasPorGrupo: dreMes.linhas.filter((l) => l.tipo === "grupo" && l.sinal < 0 && l.total).map((l) => ({ nome: l.nome.replace("(−) ", ""), total: l.total })),
    },
    fluxo30: fluxo.periodos.map((p) => ({ dia: p.periodo, entradas: p.entradas, saidas: p.saidas, saldo: p.saldoAcumulado })),
    saldoProjetado30: fluxo.saldoFinal,
  };
};
