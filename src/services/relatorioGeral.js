// Relatórios e Gráficos (15/12/2026): um relatório por seção, todos com os
// mesmos filtros (período, loja, shopping, máquina, prêmio, pessoa).
//
// Regra de ouro: NADA conta em dobro.
// - O dinheiro (receitas e despesas) vem só da DRE gerencial do Financeiro
//   (lancamentosDeCompetencia), que já junta títulos + o que vem dos outros
//   módulos sem duplicar (malote está dentro do Registro de Dinheiro,
//   manutenção é Gasto Variável, compra de prêmio vira custo quando o prêmio
//   sai da máquina — ver services/financeiro/sistema.js).
// - As outras seções (máquinas, prêmios, manutenção, compras...) mostram
//   quantidades e valores de consulta; nenhum desses valores é somado de novo
//   no resultado financeiro.
import { Op } from "sequelize";
import {
  Campanha,
  Compra,
  CompraCustoAdicional,
  CompraItem,
  Envio,
  EstoqueLoja,
  Fornecedor,
  Insumo,
  Loja,
  Malote,
  Manutencao,
  Maquina,
  Movimentacao,
  MovimentacaoEstoqueLoja,
  MovimentacaoEstoqueLojaProduto,
  MovimentacaoProduto,
  Peca,
  Produto,
  RegistroDinheiro,
  Shopping,
  Tarefa,
  TransferenciaMaquina,
  Usuario,
} from "../models/index.js";
import {
  ESTRUTURA_DRE,
  carregarCategorias,
  lancamentosDeCompetencia,
  lerConfig,
  vencimentosPorFaixa,
} from "./financeiro/relatorios.js";
import { FONTES, diaBrt, mesesEntre } from "./financeiro/sistema.js";
import { centavos, reaisDe } from "./financeiro/titulos.js";
import { buscarHistoricoCustoProduto, calcularCustoMedioProdutos, custoUnitarioNaData } from "./custoProdutoService.js";
import { buscarHistoricoCotacao, converterParaReal } from "./cotacaoService.js";
import { comAgregados } from "../controllers/compraController.js";
import { carregarFeriados, espelhoDoUsuario, funcionariosComPonto } from "../controllers/pontoController.js";
import { SEM_SHOPPING } from "../utils/shoppingRelatorio.js";

// ---------------------------------------------------------------- base

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const hojeBrt = () => diaBrt(new Date());
const inicioDoDia = (dia) => new Date(`${dia}T00:00:00-03:00`);
const fimDoDia = (dia) => new Date(`${dia}T23:59:59.999-03:00`);
const somarDias = (dia, n) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// HH:MM em Brasília (UTC-3, sem horário de verão). toLocaleTimeString com
// fuso é muito lento em dezenas de milhares de linhas.
const horaBrt = (valor) => {
  const d = new Date(new Date(valor).getTime() - 3 * 3600 * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (v) => reaisDe(centavos(v));
const soma = (lista, campo) => r2(lista.reduce((t, i) => t + num(typeof campo === "function" ? campo(i) : i[campo]), 0));
const ordenarPor = (lista, campo) => [...lista].sort((a, b) => num(b[campo]) - num(a[campo]));
const ehDeposito = (loja) => ["deposito principal", "depósito principal"].includes(String(loja?.nome || "").trim().toLowerCase());

export const SECOES = [
  "opcoes",
  "resumo",
  "financeiro",
  "lojas",
  "maquinas",
  "movimentacoes",
  "premios",
  "estoque",
  "manutencao",
  "compras",
  "ponto",
  "operacao",
];

// Agrupamento da série no tempo: dia, semana (segunda-feira) ou mês
const agrupamentoPadrao = (inicio, fim) => {
  const dias = diasEntre(inicio, fim) + 1;
  if (dias <= 45) return "dia";
  if (dias <= 190) return "semana";
  return "mes";
};
const chaveTempo = (dia, agrupar) => {
  if (!dia) return null;
  if (agrupar === "mes") return dia.slice(0, 7);
  if (agrupar === "semana") {
    const semana = new Date(`${dia}T12:00:00Z`).getUTCDay(); // 0 = domingo
    return somarDias(dia, semana === 0 ? -6 : 1 - semana);
  }
  return dia;
};
const chavesDoPeriodo = (inicio, fim, agrupar) => {
  if (agrupar === "mes") return mesesEntre(inicio, fim).map((m) => m.chave);
  const lista = [];
  for (let d = chaveTempo(inicio, agrupar); d <= fim; d = somarDias(d, agrupar === "semana" ? 7 : 1)) lista.push(d);
  return lista;
};
// Série com todos os períodos (zerados quando não houve nada)
const serieVazia = (f, campos) =>
  new Map(chavesDoPeriodo(f.inicio, f.fim, f.agrupar).map((k) => [k, { periodo: k, ...Object.fromEntries(campos.map((c) => [c, 0])) }]));
const fecharSerie = (mapa, camposDinheiro = []) =>
  [...mapa.values()].map((linha) => {
    for (const c of camposDinheiro) linha[c] = r2(linha[c]);
    return linha;
  });

// Agrupa linhas por uma chave somando campos
const agrupar = (lista, chaveDe, base, campos) => {
  const mapa = new Map();
  for (const item of lista) {
    const chave = chaveDe(item);
    if (chave === undefined) continue;
    if (!mapa.has(chave)) mapa.set(chave, { ...base(item), quantidade: 0, ...Object.fromEntries(campos.map((c) => [c, 0])) });
    const linha = mapa.get(chave);
    linha.quantidade += 1;
    for (const c of campos) linha[c] += num(item[c]);
  }
  return [...mapa.values()];
};

// ---------------------------------------------------------------- filtros

// Cadastros usados em todas as seções (nomes de loja, shopping, máquina...)
const carregarCadastros = async () => {
  const [lojas, shoppings, maquinas, usuarios] = await Promise.all([
    Loja.findAll({ attributes: ["id", "nome", "tipo", "shoppingId", "estoqueLojaId", "ativo", "cidade", "statusOperacao"], raw: true }),
    Shopping.findAll({ attributes: ["id", "nome", "ativo"], raw: true }),
    Maquina.findAll({
      attributes: ["id", "codigo", "nome", "tipo", "lojaId", "statusOperacao", "ativo", "produtoId", "capacidadePadrao", "valorFicha"],
      raw: true,
    }),
    Usuario.findAll({ attributes: ["id", "nome", "role", "ativo"], raw: true }),
  ]);
  const lojaPor = new Map(lojas.map((l) => [l.id, l]));
  const shoppingPor = new Map(shoppings.map((s) => [s.id, s]));
  return {
    lojas,
    shoppings,
    maquinas,
    usuarios,
    lojaPor,
    shoppingPor,
    maquinaPor: new Map(maquinas.map((m) => [m.id, m])),
    usuarioPor: new Map(usuarios.map((u) => [u.id, u])),
    nomeLoja: (id) => (id ? lojaPor.get(id)?.nome || "Loja removida" : "Sem loja (geral)"),
    nomeShopping: (lojaId) => {
      const s = shoppingPor.get(lojaPor.get(lojaId)?.shoppingId);
      return s ? s.nome : "Fora de shopping";
    },
  };
};

export const lerFiltros = async (query = {}) => {
  const hoje = hojeBrt();
  let fim = DIA.test(query.fim || "") ? query.fim : hoje;
  let inicio = DIA.test(query.inicio || "") ? query.inicio : `${fim.slice(0, 7)}-01`;
  if (inicio > fim) [inicio, fim] = [fim, inicio];
  // Até 3 anos por consulta
  if (diasEntre(inicio, fim) > 1100) inicio = somarDias(fim, -1100);

  const cad = await carregarCadastros();
  const lojaId = query.lojaId || null;
  const shoppingId = query.shoppingId || null;
  const maquinaId = query.maquinaId || null;
  const produtoId = query.produtoId || null;
  const usuarioId = query.usuarioId || null;

  // Lojas que entram (null = todas)
  let lojaIds = null;
  if (lojaId || shoppingId) {
    lojaIds = new Set(
      cad.lojas
        .filter((l) => !lojaId || l.id === lojaId)
        .filter((l) => !shoppingId || (shoppingId === SEM_SHOPPING ? !l.shoppingId : l.shoppingId === shoppingId))
        .map((l) => l.id),
    );
  }
  const agrupar = ["dia", "semana", "mes"].includes(query.agrupar) ? query.agrupar : agrupamentoPadrao(inicio, fim);
  return {
    inicio,
    fim,
    agrupar,
    lojaId,
    shoppingId,
    maquinaId,
    produtoId,
    usuarioId,
    lojaIds,
    cad,
    memo: new Map(),
    lojaPassa: (id) => !lojaIds || lojaIds.has(id),
    maquinaPassa: (m) => Boolean(m) && (!maquinaId || m.id === maquinaId) && (!lojaIds || lojaIds.has(m.lojaId)),
  };
};

// Mesmo filtro, período anterior de mesmo tamanho (para comparar)
// Mesmo cálculo pedido mais de uma vez na mesma consulta (Resumo, Lojas e
// Máquinas usam movimentações e financeiro): calcula uma vez só.
const lembrar = (f, chave, calcular) => {
  if (!f.memo) return calcular();
  const k = `${chave}|${f.inicio}|${f.fim}`;
  if (!f.memo.has(k)) f.memo.set(k, calcular());
  return f.memo.get(k);
};

const periodoAnterior = (f) => {
  const dias = diasEntre(f.inicio, f.fim) + 1;
  return { ...f, inicio: somarDias(f.inicio, -dias), fim: somarDias(f.inicio, -1) };
};

const variacao = (atual, anterior) => (anterior ? Number((((atual - anterior) / Math.abs(anterior)) * 100).toFixed(1)) : null);

// ---------------------------------------------------------------- opções

const opcoes = async (f) => {
  const produtos = await Produto.findAll({ attributes: ["id", "codigo", "nome", "emoji", "categoria", "ativo"], order: [["nome", "ASC"]], raw: true });
  const porNome = (a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR");
  return {
    lojas: f.cad.lojas.filter((l) => !ehDeposito(l)).map((l) => ({ id: l.id, nome: l.nome, tipo: l.tipo, shoppingId: l.shoppingId, ativo: l.ativo })).sort(porNome),
    shoppings: f.cad.shoppings.map((s) => ({ id: s.id, nome: s.nome, ativo: s.ativo })).sort(porNome),
    maquinas: f.cad.maquinas
      .map((m) => ({ id: m.id, codigo: m.codigo, nome: m.nome, lojaId: m.lojaId, ativo: m.ativo }))
      .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true })),
    produtos,
    usuarios: f.cad.usuarios.map((u) => ({ id: u.id, nome: u.nome, role: u.role, ativo: u.ativo })).sort(porNome),
    hoje: hojeBrt(),
  };
};

// ---------------------------------------------------------------- financeiro

const SINAL_DO_GRUPO = Object.fromEntries(ESTRUTURA_DRE.filter((b) => b.grupo).map((b) => [b.grupo, b.sinal]));
const NOME_DO_GRUPO = Object.fromEntries(ESTRUTURA_DRE.filter((b) => b.grupo).map((b) => [b.grupo, b.nome.replace(/^\([^)]*\)\s*/, "")]));
const nomeOrigem = (origem) => {
  if (origem === "TITULO") return "Contas a pagar/receber";
  if (origem === "BAIXA") return "Juros, multas e taxas";
  if (origem === "MOVIMENTO") return "Lançamentos do banco";
  const fonte = String(origem || "").replace("SISTEMA:", "");
  return FONTES[fonte]?.nome || fonte || "Outro";
};

const calcularFinanceiro = async (f, leve) => {
  const [cats, config] = await Promise.all([carregarCategorias(), lerConfig()]);
  const todos = await lancamentosDeCompetencia({ inicio: f.inicio, fim: f.fim, incluirSistema: true, cats, config });
  const comGrupo = todos.filter((l) => l.categoria?.grupoDre);
  const lancamentos = comGrupo.filter((l) => f.lojaPassa(l.lojaId));
  // Quando filtra loja/shopping, o que não é de loja nenhuma (salários,
  // despesas gerais) fica de fora — avisamos quanto é.
  const foraDoFiltro = f.lojaIds ? comGrupo.filter((l) => !l.lojaId) : [];

  const sinal = (l) => SINAL_DO_GRUPO[l.categoria.grupoDre] || 1;
  const ehReceita = (l) => sinal(l) > 0;
  const ehInvestimento = (l) => l.categoria.grupoDre === "INVESTIMENTOS";

  // Totais por grupo (centavos, com sinal) e linhas da DRE por mês
  const meses = mesesEntre(f.inicio, f.fim).map((m) => m.chave);
  const grupos = {};
  const categorias = new Map();
  for (const l of lancamentos) {
    const g = l.categoria.grupoDre;
    if (!grupos[g]) grupos[g] = { total: 0, meses: {} };
    const c = centavos(l.valor) * sinal(l);
    grupos[g].total += c;
    grupos[g].meses[l.mes] = (grupos[g].meses[l.mes] || 0) + c;
    if (!categorias.has(l.categoria.id)) {
      categorias.set(l.categoria.id, {
        id: l.categoria.id,
        codigo: l.categoria.codigo,
        nome: l.categoria.nome,
        grupo: g,
        grupoNome: NOME_DO_GRUPO[g] || g,
        tipo: ehReceita(l) ? "Receita" : "Despesa",
        valor: 0,
        quantidade: 0,
        meses: {},
      });
    }
    const cat = categorias.get(l.categoria.id);
    cat.valor += centavos(l.valor);
    cat.quantidade += 1;
    cat.meses[l.mes] = (cat.meses[l.mes] || 0) + centavos(l.valor);
  }
  const totalBloco = {};
  const dre = [];
  for (const bloco of ESTRUTURA_DRE) {
    if (bloco.grupo) {
      const g = grupos[bloco.grupo] || { total: 0, meses: {} };
      totalBloco[bloco.grupo] = g;
      dre.push({
        tipo: "grupo",
        chave: bloco.grupo,
        nome: bloco.nome,
        total: reaisDe(Math.abs(g.total)),
        meses: Object.fromEntries(meses.map((m) => [m, reaisDe(Math.abs(g.meses[m] || 0))])),
      });
      const filhos = [...categorias.values()]
        .filter((c) => c.grupo === bloco.grupo)
        .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }));
      for (const c of filhos) {
        dre.push({
          tipo: "categoria",
          chave: c.id,
          grupo: bloco.grupo,
          nome: `${c.codigo} · ${c.nome}`,
          total: reaisDe(c.valor),
          meses: Object.fromEntries(meses.map((m) => [m, reaisDe(c.meses[m] || 0)])),
        });
      }
    } else {
      const t = { total: 0, meses: {} };
      for (const chave of bloco.soma) {
        const g = totalBloco[chave];
        if (!g) continue;
        t.total += g.total;
        for (const m of meses) t.meses[m] = (t.meses[m] || 0) + (g.meses[m] || 0);
      }
      totalBloco[bloco.total] = t;
      dre.push({
        tipo: "total",
        chave: bloco.total,
        nome: bloco.nome,
        total: reaisDe(t.total),
        meses: Object.fromEntries(meses.map((m) => [m, reaisDe(t.meses[m] || 0)])),
      });
    }
  }
  const tot = (chave) => reaisDe(totalBloco[chave]?.total || 0);
  const receitaBruta = tot("RECEITA_BRUTA");
  // Despesas e custos = tudo o que separa a receita bruta do lucro líquido
  // (deduções, CMV, despesas, impostos, já descontadas as receitas financeiras).
  // Assim receita − despesas = lucro líquido em todo o relatório.
  const ehReceitaBruta = (l) => l.categoria.grupoDre === "RECEITA_BRUTA";
  const despesas = reaisDe(centavos(receitaBruta) - centavos(tot("LUCRO_LIQUIDO")));
  const totais = {
    receitaBruta,
    deducoes: reaisDe(Math.abs(totalBloco.DEDUCOES?.total || 0)),
    receitaLiquida: tot("RECEITA_LIQUIDA"),
    custos: reaisDe(Math.abs(totalBloco.CUSTOS?.total || 0)),
    lucroBruto: tot("LUCRO_BRUTO"),
    despesas,
    resultadoOperacional: tot("RESULTADO_OPERACIONAL"),
    lucroLiquido: tot("LUCRO_LIQUIDO"),
    investimentos: reaisDe(Math.abs(totalBloco.INVESTIMENTOS?.total || 0)),
    resultadoFinal: tot("RESULTADO_FINAL"),
    margem: receitaBruta ? Number(((tot("LUCRO_LIQUIDO") / receitaBruta) * 100).toFixed(1)) : null,
    lancamentos: lancamentos.length,
    foraDoFiltro: reaisDe(foraDoFiltro.reduce((t, l) => t + centavos(l.valor) * sinal(l), 0)),
    foraDoFiltroQuantidade: foraDoFiltro.length,
  };

  // Série no tempo
  const serie = serieVazia(f, ["receita", "despesa", "resultado"]);
  for (const l of lancamentos) {
    if (ehInvestimento(l)) continue;
    const linha = serie.get(chaveTempo(l.dia, f.agrupar));
    if (!linha) continue;
    const v = num(l.valor) * sinal(l);
    if (ehReceitaBruta(l)) linha.receita += v;
    else linha.despesa += -v;
    linha.resultado += v;
  }

  // Por loja
  const porLojaMapa = new Map();
  for (const l of lancamentos) {
    const id = l.lojaId || "geral";
    if (!porLojaMapa.has(id)) {
      porLojaMapa.set(id, {
        lojaId: l.lojaId,
        loja: f.cad.nomeLoja(l.lojaId),
        shopping: l.lojaId ? f.cad.nomeShopping(l.lojaId) : "—",
        shoppingId: l.lojaId ? f.cad.lojaPor.get(l.lojaId)?.shoppingId || null : null,
        tipo: l.lojaId ? f.cad.lojaPor.get(l.lojaId)?.tipo || "LOJA" : "GERAL",
        receita: 0,
        custos: 0,
        despesas: 0,
        resultado: 0,
      });
    }
    const linha = porLojaMapa.get(id);
    if (ehInvestimento(l)) continue;
    const v = num(l.valor) * sinal(l);
    if (ehReceitaBruta(l)) linha.receita += v;
    else if (l.categoria.grupoDre === "CUSTOS" || l.categoria.grupoDre === "DEDUCOES") linha.custos += -v;
    else linha.despesas += -v;
    linha.resultado += v;
  }
  const porLoja = ordenarPor(
    [...porLojaMapa.values()].map((l) => ({
      ...l,
      receita: r2(l.receita),
      custos: r2(l.custos),
      despesas: r2(l.despesas),
      resultado: r2(l.resultado),
      margem: l.receita ? Number(((l.resultado / l.receita) * 100).toFixed(1)) : null,
    })),
    "receita",
  );

  const resultadoParcial = { totais, serie: fecharSerie(serie, ["receita", "despesa", "resultado"]), porLoja };
  if (leve) return resultadoParcial;

  // Receita por forma (dinheiro x cartão/pix x outras)
  const formas = { Dinheiro: 0, "Cartão / Pix": 0, "Outras receitas": 0 };
  for (const l of lancamentos) {
    if (!ehReceita(l) || l.categoria.grupoDre !== "RECEITA_BRUTA") continue;
    const chave = String(l.categoria.chaveSistema || "").replace("sistema:", "");
    if (chave === "receita_dinheiro") formas.Dinheiro += num(l.valor);
    else if (chave === "receita_cartao") formas["Cartão / Pix"] += num(l.valor);
    else formas["Outras receitas"] += num(l.valor);
  }

  // Por shopping
  const porShoppingMapa = new Map();
  for (const l of porLoja) {
    if (!l.lojaId) continue;
    const chave = l.shoppingId || SEM_SHOPPING;
    if (!porShoppingMapa.has(chave)) porShoppingMapa.set(chave, { shoppingId: chave, shopping: l.shopping, lojas: 0, receita: 0, custos: 0, despesas: 0, resultado: 0 });
    const s = porShoppingMapa.get(chave);
    s.lojas += 1;
    for (const c of ["receita", "custos", "despesas", "resultado"]) s[c] = r2(s[c] + l[c]);
  }

  // Por origem (de onde veio o valor)
  const porOrigem = agrupar(
    lancamentos.map((l) => ({ origem: nomeOrigem(l.origem), receita: ehReceita(l) ? num(l.valor) : 0, despesa: ehReceita(l) ? 0 : num(l.valor) })),
    (l) => l.origem,
    (l) => ({ origem: l.origem }),
    ["receita", "despesa"],
  ).map((o) => ({ ...o, receita: r2(o.receita), despesa: r2(o.despesa) }));

  // Contas em aberto (só sem filtro de loja: títulos são da empresa)
  let contas = null;
  if (!f.lojaIds) {
    const venc = await vencimentosPorFaixa({}).catch(() => null);
    if (venc) {
      const vencidas = venc.faixas.filter((x) => x.chave.startsWith("vencido"));
      contas = {
        aPagar: soma(venc.faixas, "PAGAR"),
        aReceber: soma(venc.faixas, "RECEBER"),
        pagarVencido: soma(vencidas, "PAGAR"),
        receberVencido: soma(vencidas, "RECEBER"),
        faixas: venc.faixas,
      };
    }
  }

  return {
    ...resultadoParcial,
    meses: meses.map((m) => ({ chave: m, nome: `${m.slice(5)}/${m.slice(0, 4)}` })),
    dre,
    porCategoria: ordenarPor(
      [...categorias.values()].map(({ meses: _m, ...c }) => ({ ...c, valor: reaisDe(c.valor) })),
      "valor",
    ),
    porShopping: ordenarPor([...porShoppingMapa.values()], "receita"),
    formasRecebimento: Object.entries(formas).map(([forma, valor]) => ({ forma, valor: r2(valor) })),
    porOrigem: ordenarPor(porOrigem, "despesa"),
    contas,
    lancamentos: lancamentos
      .map((l) => ({
        dia: l.dia,
        tipo: ehReceita(l) ? "Receita" : "Despesa",
        grupo: NOME_DO_GRUPO[l.categoria.grupoDre] || l.categoria.grupoDre,
        categoria: `${l.categoria.codigo} · ${l.categoria.nome}`,
        origem: nomeOrigem(l.origem),
        descricao: l.descricao,
        loja: f.cad.nomeLoja(l.lojaId),
        valor: r2(l.valor),
        link: l.link || null,
      }))
      .sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0)),
  };
};

const financeiro = (f, { leve = false } = {}) => lembrar(f, leve ? "fin-leve" : "fin", () => calcularFinanceiro(f, leve));

// ---------------------------------------------------------------- movimentações

const buscarMovimentacoes = async (f) => {
  const where = { dataColeta: { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] } };
  if (f.usuarioId) where.usuarioId = f.usuarioId;
  const maquinaIds = f.cad.maquinas.filter((m) => f.maquinaPassa(m)).map((m) => m.id);
  if (f.maquinaId || f.lojaIds) where.maquinaId = { [Op.in]: maquinaIds.length ? maquinaIds : ["00000000-0000-0000-0000-000000000000"] };
  const include = [];
  if (f.produtoId) {
    include.push({ model: MovimentacaoProduto, as: "detalhesProdutos", attributes: [], where: { produtoId: f.produtoId }, required: true });
  }
  return Movimentacao.findAll({
    where,
    include,
    attributes: [
      "id",
      "maquinaId",
      "usuarioId",
      "dataColeta",
      "totalPre",
      "sairam",
      "abastecidas",
      "totalPos",
      "fichas",
      "valorFaturado",
      "contadorIn",
      "contadorOut",
      "retiradaEstoque",
      "tipoOcorrencia",
      "observacoes",
    ],
    order: [["dataColeta", "DESC"]],
    raw: true,
  });
};

const DIAS_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

const calcularMovimentacoes = async (f, leve) => {
  const lista = (await buscarMovimentacoes(f)).map((m) => {
    const maquina = f.cad.maquinaPor.get(m.maquinaId);
    const dia = diaBrt(m.dataColeta);
    return {
      id: m.id,
      dia,
      hora: horaBrt(m.dataColeta),
      maquinaId: m.maquinaId,
      maquina: maquina ? `${maquina.codigo}${maquina.nome ? ` · ${maquina.nome}` : ""}` : "Máquina removida",
      lojaId: maquina?.lojaId || null,
      loja: f.cad.nomeLoja(maquina?.lojaId),
      usuarioId: m.usuarioId,
      usuario: f.cad.usuarioPor.get(m.usuarioId)?.nome || "—",
      totalPre: num(m.totalPre),
      sairam: num(m.sairam),
      abastecidas: num(m.abastecidas),
      totalPos: num(m.totalPos),
      fichas: num(m.fichas),
      valorFaturado: r2(m.valorFaturado),
      contadorIn: m.contadorIn,
      contadorOut: m.contadorOut,
      retiradaEstoque: Boolean(m.retiradaEstoque),
      ocorrencia: m.tipoOcorrencia || "",
      observacoes: m.observacoes || "",
    };
  });
  const totais = {
    movimentacoes: lista.length,
    fichas: soma(lista, "fichas"),
    sairam: soma(lista, "sairam"),
    abastecidas: soma(lista, "abastecidas"),
    valorFaturado: soma(lista, "valorFaturado"),
    maquinas: new Set(lista.map((m) => m.maquinaId)).size,
    lojas: new Set(lista.map((m) => m.lojaId)).size,
    pessoas: new Set(lista.map((m) => m.usuarioId)).size,
  };
  totais.fichasPorPremio = totais.sairam ? Number((totais.fichas / totais.sairam).toFixed(1)) : null;

  const serie = serieVazia(f, ["movimentacoes", "fichas", "sairam", "abastecidas", "valorFaturado"]);
  for (const m of lista) {
    const linha = serie.get(chaveTempo(m.dia, f.agrupar));
    if (!linha) continue;
    linha.movimentacoes += 1;
    linha.fichas += m.fichas;
    linha.sairam += m.sairam;
    linha.abastecidas += m.abastecidas;
    linha.valorFaturado += m.valorFaturado;
  }
  const campos = ["fichas", "sairam", "abastecidas", "valorFaturado"];
  const comMedia = (l) => ({ ...l, valorFaturado: r2(l.valorFaturado), fichasPorPremio: l.sairam ? Number((l.fichas / l.sairam).toFixed(1)) : null });
  const porLoja = ordenarPor(
    agrupar(lista, (m) => m.lojaId || "sem", (m) => ({ lojaId: m.lojaId, loja: m.loja, shopping: f.cad.nomeShopping(m.lojaId) }), campos).map(comMedia),
    "fichas",
  );
  const base = { totais, serie: fecharSerie(serie, ["valorFaturado"]), porLoja };
  if (leve) return base;

  const porDiaSemana = DIAS_SEMANA.map((nome) => ({ dia: nome, movimentacoes: 0, fichas: 0, sairam: 0 }));
  for (const m of lista) {
    const d = porDiaSemana[new Date(`${m.dia}T12:00:00Z`).getUTCDay()];
    d.movimentacoes += 1;
    d.fichas += m.fichas;
    d.sairam += m.sairam;
  }
  return {
    ...base,
    porUsuario: ordenarPor(agrupar(lista, (m) => m.usuarioId, (m) => ({ usuarioId: m.usuarioId, usuario: m.usuario }), campos).map(comMedia), "quantidade"),
    porMaquina: ordenarPor(
      agrupar(lista, (m) => m.maquinaId, (m) => ({ maquinaId: m.maquinaId, maquina: m.maquina, loja: m.loja }), campos).map(comMedia),
      "fichas",
    ),
    porDiaSemana,
    lista,
  };
};

// Sempre a versão completa (as agregações extras são baratas); quem pede
// "leve" só usa uma parte.
const movimentacoes = (f) => lembrar(f, "mov", () => calcularMovimentacoes(f, false));

// ---------------------------------------------------------------- máquinas

const NOMES_STATUS_MAQUINA = {
  EM_OPERACAO: "Em operação",
  EM_MANUTENCAO: "Em manutenção",
  PRONTA_PARA_SAIDA: "Pronta para sair",
  PARADA: "Parada",
  SEM_LOJA: "Sem loja",
};

const maquinas = async (f) => {
  const escolhidas = f.cad.maquinas.filter((m) => m.ativo !== false && f.maquinaPassa(m));
  const ids = escolhidas.map((m) => m.id);
  const ate = fimDoDia(f.fim);
  const [movs, ultimas, registros, manutencoes, produtos, transferencias] = await Promise.all([
    movimentacoes(f, { leve: false }).then((r) => r.porMaquina),
    ids.length
      ? Movimentacao.findAll({
          attributes: ["maquinaId", [Movimentacao.sequelize.fn("MAX", Movimentacao.sequelize.col("dataColeta")), "ultima"]],
          where: { maquinaId: { [Op.in]: ids }, dataColeta: { [Op.lte]: ate } },
          group: ["maquinaId"],
          raw: true,
        }).catch(() => [])
      : [],
    RegistroDinheiro.findAll({
      attributes: ["maquinaId", "valorDinheiro", "valorCartaoPix"],
      where: { maquinaId: { [Op.ne]: null }, fim: { [Op.between]: [inicioDoDia(f.inicio), ate] } },
      raw: true,
    }),
    Manutencao.findAll({
      attributes: ["maquinaId"],
      where: { maquinaId: { [Op.ne]: null }, createdAt: { [Op.between]: [inicioDoDia(f.inicio), ate] } },
      raw: true,
    }),
    Produto.findAll({ attributes: ["id", "nome", "emoji"], raw: true }),
    TransferenciaMaquina.findAll({
      where: { dataTransferencia: { [Op.between]: [inicioDoDia(f.inicio), ate] } },
      order: [["dataTransferencia", "DESC"]],
      raw: true,
    }).catch(() => []),
  ]);
  const movPor = new Map(movs.map((m) => [m.maquinaId, m]));
  const ultimaPor = new Map(ultimas.map((u) => [u.maquinaId, diaBrt(u.ultima)]));
  const receitaPor = new Map();
  for (const r of registros) receitaPor.set(r.maquinaId, (receitaPor.get(r.maquinaId) || 0) + num(r.valorDinheiro) + num(r.valorCartaoPix));
  const manutPor = new Map();
  for (const m of manutencoes) manutPor.set(m.maquinaId, (manutPor.get(m.maquinaId) || 0) + 1);
  const produtoPor = new Map(produtos.map((p) => [p.id, p]));

  const lista = escolhidas.map((m) => {
    const mov = movPor.get(m.id) || {};
    const ultima = ultimaPor.get(m.id) || null;
    const produto = produtoPor.get(m.produtoId);
    return {
      id: m.id,
      codigo: m.codigo,
      nome: m.nome || "",
      tipo: m.tipo || "—",
      lojaId: m.lojaId,
      loja: f.cad.nomeLoja(m.lojaId),
      shopping: m.lojaId ? f.cad.nomeShopping(m.lojaId) : "—",
      status: NOMES_STATUS_MAQUINA[m.statusOperacao] || m.statusOperacao || "—",
      statusChave: m.statusOperacao,
      premio: produto ? `${produto.emoji || ""} ${produto.nome}`.trim() : "—",
      valorFicha: num(m.valorFicha),
      movimentacoes: num(mov.quantidade),
      fichas: num(mov.fichas),
      sairam: num(mov.sairam),
      abastecidas: num(mov.abastecidas),
      valorFaturado: r2(mov.valorFaturado),
      receitaContada: r2(receitaPor.get(m.id) || 0),
      fichasPorPremio: mov.sairam ? Number((mov.fichas / mov.sairam).toFixed(1)) : null,
      ultimaColeta: ultima,
      diasSemColeta: ultima ? diasEntre(ultima, f.fim) : null,
      manutencoes: manutPor.get(m.id) || 0,
    };
  });
  const contarStatus = (s) => lista.filter((m) => m.statusChave === s).length;
  const totais = {
    maquinas: lista.length,
    emOperacao: contarStatus("EM_OPERACAO"),
    emManutencao: contarStatus("EM_MANUTENCAO"),
    paradas: lista.filter((m) => ["PARADA", "SEM_LOJA", "PRONTA_PARA_SAIDA"].includes(m.statusChave)).length,
    semColeta7: lista.filter((m) => m.statusChave === "EM_OPERACAO" && (m.diasSemColeta === null || m.diasSemColeta > 7)).length,
    semMovimentoNoPeriodo: lista.filter((m) => !m.movimentacoes).length,
    fichas: soma(lista, "fichas"),
    sairam: soma(lista, "sairam"),
    valorFaturado: soma(lista, "valorFaturado"),
    receitaContada: soma(lista, "receitaContada"),
    manutencoes: soma(lista, "manutencoes"),
  };
  const porStatus = agrupar(lista, (m) => m.status, (m) => ({ status: m.status }), []).map((s) => ({ status: s.status, quantidade: s.quantidade }));
  const porTipo = ordenarPor(
    agrupar(lista, (m) => m.tipo, (m) => ({ tipo: m.tipo }), ["fichas", "sairam", "valorFaturado"]).map((t) => ({ ...t, valorFaturado: r2(t.valorFaturado) })),
    "fichas",
  );
  return {
    totais,
    lista: ordenarPor(lista, "fichas"),
    porStatus,
    porTipo,
    transferencias: transferencias
      .filter((t) => f.lojaPassa(t.lojaOrigemId) || f.lojaPassa(t.lojaDestinoId))
      .filter((t) => !f.maquinaId || t.maquinaId === f.maquinaId)
      .map((t) => {
        const m = f.cad.maquinaPor.get(t.maquinaId);
        return {
          dia: diaBrt(t.dataTransferencia),
          maquina: m ? `${m.codigo}${m.nome ? ` · ${m.nome}` : ""}` : "—",
          origem: t.lojaOrigemId ? f.cad.nomeLoja(t.lojaOrigemId) : "—",
          destino: t.lojaDestinoId ? f.cad.nomeLoja(t.lojaDestinoId) : "—",
          usuario: f.cad.usuarioPor.get(t.usuarioId)?.nome || "—",
          observacao: t.observacao || "",
        };
      }),
  };
};

// ---------------------------------------------------------------- prêmios

const premios = async (f) => {
  const maquinaIds = f.cad.maquinas.filter((m) => f.maquinaPassa(m)).map((m) => m.id);
  const whereMov = { dataColeta: { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] } };
  if (f.maquinaId || f.lojaIds) whereMov.maquinaId = { [Op.in]: maquinaIds.length ? maquinaIds : ["00000000-0000-0000-0000-000000000000"] };
  if (f.usuarioId) whereMov.usuarioId = f.usuarioId;
  const where = {};
  if (f.produtoId) where.produtoId = f.produtoId;
  const [linhas, produtos] = await Promise.all([
    MovimentacaoProduto.findAll({
      attributes: ["produtoId", "quantidadeSaiu", "quantidadeAbastecida", "retiradaProduto"],
      where,
      include: [{ model: Movimentacao, attributes: ["dataColeta", "maquinaId"], where: whereMov, required: true }],
      raw: true,
      nest: true,
    }),
    Produto.findAll({ attributes: ["id", "codigo", "nome", "emoji", "categoria", "custoUnitario", "ativo"], raw: true }),
  ]);
  const ids = [...new Set(linhas.map((l) => l.produtoId))];
  const [medio, historico] = await Promise.all([calcularCustoMedioProdutos(ids, fimDoDia(f.fim)), buscarHistoricoCustoProduto(ids)]);
  const produtoPor = new Map(produtos.map((p) => [p.id, p]));

  const itens = linhas.map((l) => {
    const data = l.Movimentacao?.dataColeta;
    const maquina = f.cad.maquinaPor.get(l.Movimentacao?.maquinaId);
    const saiu = num(l.quantidadeSaiu);
    return {
      produtoId: l.produtoId,
      dia: diaBrt(data),
      lojaId: maquina?.lojaId || null,
      maquinaId: maquina?.id || null,
      sairam: saiu,
      abastecidas: num(l.quantidadeAbastecida),
      retiradas: num(l.retiradaProduto),
      custo: saiu * custoUnitarioNaData(historico, medio, l.produtoId, data || fimDoDia(f.fim)),
    };
  });
  const listaBruta = agrupar(
    itens,
    (i) => i.produtoId,
    (i) => {
      const p = produtoPor.get(i.produtoId) || {};
      return { produtoId: i.produtoId, emoji: p.emoji || "🎁", codigo: p.codigo || "—", premio: p.nome || "Prêmio removido", categoria: p.categoria || "Sem categoria" };
    },
    ["sairam", "abastecidas", "retiradas", "custo"],
  );
  // Máquinas e lojas onde cada prêmio saiu (uma passada só)
  const ondeSaiu = new Map();
  for (const i of itens) {
    if (i.sairam <= 0) continue;
    if (!ondeSaiu.has(i.produtoId)) ondeSaiu.set(i.produtoId, { maquinas: new Set(), lojas: new Set() });
    const o = ondeSaiu.get(i.produtoId);
    o.maquinas.add(i.maquinaId);
    o.lojas.add(i.lojaId);
  }
  const lista = listaBruta.map((p) => ({
    ...p,
    custo: r2(p.custo),
    custoMedio: p.sairam ? r2(p.custo / p.sairam) : null,
    maquinas: ondeSaiu.get(p.produtoId)?.maquinas.size || 0,
    lojas: ondeSaiu.get(p.produtoId)?.lojas.size || 0,
  }));
  const totais = {
    sairam: soma(lista, "sairam"),
    abastecidas: soma(lista, "abastecidas"),
    retiradas: soma(lista, "retiradas"),
    custo: soma(lista, "custo"),
    premiosDiferentes: lista.filter((p) => p.sairam > 0).length,
  };
  totais.custoMedio = totais.sairam ? r2(totais.custo / totais.sairam) : null;

  const serie = serieVazia(f, ["sairam", "abastecidas", "custo"]);
  for (const i of itens) {
    const linha = serie.get(chaveTempo(i.dia, f.agrupar));
    if (!linha) continue;
    linha.sairam += i.sairam;
    linha.abastecidas += i.abastecidas;
    linha.custo += i.custo;
  }
  return {
    totais,
    lista: ordenarPor(lista, "sairam"),
    serie: fecharSerie(serie, ["custo"]),
    porCategoria: ordenarPor(
      agrupar(lista, (p) => p.categoria, (p) => ({ categoria: p.categoria }), ["sairam", "abastecidas", "custo"]).map((c) => ({ ...c, custo: r2(c.custo) })),
      "sairam",
    ),
    porLoja: ordenarPor(
      agrupar(itens, (i) => i.lojaId || "sem", (i) => ({ lojaId: i.lojaId, loja: f.cad.nomeLoja(i.lojaId) }), ["sairam", "abastecidas", "custo"]).map((l) => ({
        ...l,
        custo: r2(l.custo),
      })),
      "sairam",
    ),
  };
};

// ---------------------------------------------------------------- estoque

const estoque = async (f) => {
  const depositos = f.cad.lojas.filter(ehDeposito).map((l) => l.id);
  // Loja com estoque emprestado (avulsa) usa o estoque da loja dona
  const lojasDoEstoque = f.lojaIds
    ? new Set([...f.lojaIds].map((id) => f.cad.lojaPor.get(id)?.estoqueLojaId || id))
    : null;
  const whereEstoque = { ativo: true };
  if (f.produtoId) whereEstoque.produtoId = f.produtoId;
  const [produtos, estoques, envios, pecas, ultimasMov] = await Promise.all([
    Produto.findAll({ attributes: ["id", "codigo", "nome", "emoji", "categoria", "custoUnitario", "estoqueMinimo", "ativo"], raw: true }),
    EstoqueLoja.findAll({ where: whereEstoque, attributes: ["lojaId", "produtoId", "quantidade", "estoqueMinimo"], raw: true }),
    MovimentacaoEstoqueLojaProduto.findAll({
      attributes: ["produtoId", "quantidade", "tipoMovimentacao"],
      where: f.produtoId ? { produtoId: f.produtoId } : {},
      include: [
        {
          model: MovimentacaoEstoqueLoja,
          as: "movimentacao",
          attributes: ["id", "lojaId", "usuarioId", "dataMovimentacao", "observacao"],
          where: { dataMovimentacao: { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] } },
          required: true,
        },
      ],
      raw: true,
      nest: true,
    }),
    Peca.findAll({ where: { ativo: true }, attributes: ["id", "codigo", "nome", "quantidadeEstoque", "estoqueMinimo", "quantidadeQuebrada", "custoUnitario"], raw: true }),
    // Prêmios dentro das máquinas: o "depois" da última movimentação de cada uma
    Movimentacao.sequelize
      .query(
        `SELECT DISTINCT ON ("maquinaId") "maquinaId", "totalPos", "dataColeta"
           FROM movimentacoes ORDER BY "maquinaId", "dataColeta" DESC`,
        { type: Movimentacao.sequelize.QueryTypes.SELECT },
      )
      .catch(() => []),
  ]);
  const produtoPor = new Map(produtos.map((p) => [p.id, p]));
  const custo = (id) => num(produtoPor.get(id)?.custoUnitario);

  const posicoes = estoques
    .filter((e) => !lojasDoEstoque || lojasDoEstoque.has(e.lojaId))
    .map((e) => {
      const p = produtoPor.get(e.produtoId) || {};
      const quantidade = num(e.quantidade);
      const minimo = num(e.estoqueMinimo);
      return {
        lojaId: e.lojaId,
        local: depositos.includes(e.lojaId) ? "Depósito Principal" : f.cad.nomeLoja(e.lojaId),
        ehDeposito: depositos.includes(e.lojaId),
        produtoId: e.produtoId,
        emoji: p.emoji || "🎁",
        premio: p.nome || "Prêmio removido",
        categoria: p.categoria || "Sem categoria",
        quantidade,
        minimo,
        custoUnitario: custo(e.produtoId),
        valor: r2(quantidade * custo(e.produtoId)),
        situacao: quantidade <= 0 ? "Zerado" : minimo && quantidade < minimo ? "Abaixo do mínimo" : "OK",
      };
    });

  const naMaquina = ultimasMov
    .map((u) => ({ ...u, maquina: f.cad.maquinaPor.get(u.maquinaId) }))
    .filter((u) => u.maquina && u.maquina.ativo !== false && f.maquinaPassa(u.maquina))
    .filter((u) => !f.produtoId || u.maquina.produtoId === f.produtoId)
    .map((u) => ({
      maquina: `${u.maquina.codigo}${u.maquina.nome ? ` · ${u.maquina.nome}` : ""}`,
      loja: f.cad.nomeLoja(u.maquina.lojaId),
      premio: produtoPor.get(u.maquina.produtoId)?.nome || "—",
      quantidade: num(u.totalPos),
      capacidade: num(u.maquina.capacidadePadrao),
      ocupacao: u.maquina.capacidadePadrao ? Math.round((num(u.totalPos) / num(u.maquina.capacidadePadrao)) * 100) : null,
      valor: r2(num(u.totalPos) * custo(u.maquina.produtoId)),
      ultimaColeta: diaBrt(u.dataColeta),
    }));

  const porPremio = ordenarPor(
    agrupar(posicoes, (p) => p.produtoId, (p) => ({ produtoId: p.produtoId, emoji: p.emoji, premio: p.premio, categoria: p.categoria }), ["quantidade", "valor"]).map((p) => ({
      ...p,
      valor: r2(p.valor),
      deposito: soma(posicoes.filter((x) => x.produtoId === p.produtoId && x.ehDeposito), "quantidade"),
      lojas: soma(posicoes.filter((x) => x.produtoId === p.produtoId && !x.ehDeposito), "quantidade"),
    })),
    "quantidade",
  );
  const porLocal = ordenarPor(
    agrupar(posicoes, (p) => p.lojaId, (p) => ({ lojaId: p.lojaId, local: p.local }), ["quantidade", "valor"]).map((l) => ({
      ...l,
      valor: r2(l.valor),
      abaixoMinimo: posicoes.filter((x) => x.lojaId === l.lojaId && x.situacao !== "OK").length,
    })),
    "valor",
  );

  const movimentos = envios
    .filter((e) => !lojasDoEstoque || lojasDoEstoque.has(e.movimentacao?.lojaId) || f.lojaPassa(e.movimentacao?.lojaId))
    .map((e) => ({
      dia: diaBrt(e.movimentacao?.dataMovimentacao),
      local: depositos.includes(e.movimentacao?.lojaId) ? "Depósito Principal" : f.cad.nomeLoja(e.movimentacao?.lojaId),
      premio: produtoPor.get(e.produtoId)?.nome || "—",
      tipo: e.tipoMovimentacao === "entrada" ? "Entrada" : "Saída",
      quantidade: num(e.quantidade),
      valor: r2(num(e.quantidade) * custo(e.produtoId)),
      usuario: f.cad.usuarioPor.get(e.movimentacao?.usuarioId)?.nome || "—",
      observacao: e.movimentacao?.observacao || "",
    }))
    .sort((a, b) => (a.dia < b.dia ? 1 : -1));

  const listaPecas = pecas.map((p) => ({
    codigo: p.codigo || "—",
    peca: p.nome,
    quantidade: num(p.quantidadeEstoque),
    minimo: num(p.estoqueMinimo),
    quebradas: num(p.quantidadeQuebrada),
    custoUnitario: num(p.custoUnitario),
    valor: r2(num(p.quantidadeEstoque) * num(p.custoUnitario)),
    situacao: num(p.quantidadeEstoque) <= 0 ? "Zerado" : num(p.estoqueMinimo) && num(p.quantidadeEstoque) < num(p.estoqueMinimo) ? "Abaixo do mínimo" : "OK",
  }));

  const totais = {
    unidadesDeposito: soma(posicoes.filter((p) => p.ehDeposito), "quantidade"),
    unidadesLojas: soma(posicoes.filter((p) => !p.ehDeposito), "quantidade"),
    unidadesMaquinas: soma(naMaquina, "quantidade"),
    valorDeposito: soma(posicoes.filter((p) => p.ehDeposito), "valor"),
    valorLojas: soma(posicoes.filter((p) => !p.ehDeposito), "valor"),
    valorMaquinas: soma(naMaquina, "valor"),
    abaixoMinimo: posicoes.filter((p) => p.situacao === "Abaixo do mínimo").length,
    zerados: posicoes.filter((p) => p.situacao === "Zerado").length,
    entradas: soma(movimentos.filter((m) => m.tipo === "Entrada"), "quantidade"),
    saidas: soma(movimentos.filter((m) => m.tipo === "Saída"), "quantidade"),
    valorPecas: soma(listaPecas, "valor"),
    pecasAbaixoMinimo: listaPecas.filter((p) => p.situacao !== "OK").length,
  };
  totais.valorTotal = r2(totais.valorDeposito + totais.valorLojas + totais.valorMaquinas);
  return {
    totais,
    posicoes: posicoes.sort((a, b) => a.local.localeCompare(b.local, "pt-BR") || a.premio.localeCompare(b.premio, "pt-BR")),
    porPremio,
    porLocal,
    naMaquina: ordenarPor(naMaquina, "quantidade"),
    movimentos,
    pecas: listaPecas.sort((a, b) => a.peca.localeCompare(b.peca, "pt-BR")),
  };
};

// ---------------------------------------------------------------- manutenção

const NOMES_STATUS_MANUTENCAO = {
  SOLICITADA: "Solicitada",
  PENDENTE: "Pendente",
  ACEITA: "Em andamento",
  AGUARDANDO: "Aguardando",
  CONCLUIDA: "Concluída",
  FINALIZADA: "Finalizada",
  RECUSADA: "Recusada",
};
const MANUTENCAO_FECHADA = ["CONCLUIDA", "FINALIZADA", "RECUSADA"];

const manutencao = async (f) => {
  const where = { createdAt: { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] } };
  if (f.maquinaId) where.maquinaId = f.maquinaId;
  const [registros, abertasHoje] = await Promise.all([
    Manutencao.findAll({
      where,
      attributes: ["id", "titulo", "lojaId", "maquinaId", "tipoProblema", "status", "setor", "custo", "createdAt", "finalizadaEm", "resolvidoEm", "aceitaPorId", "criadoPorId", "prazo"],
      order: [["createdAt", "DESC"]],
      raw: true,
    }),
    Manutencao.findAll({ where: { status: { [Op.notIn]: MANUTENCAO_FECHADA } }, attributes: ["lojaId", "maquinaId"], raw: true }),
  ]);
  const passa = (m) => f.lojaPassa(m.lojaId || f.cad.maquinaPor.get(m.maquinaId)?.lojaId);
  const lista = registros.filter(passa).map((m) => {
    const aberta = diaBrt(m.createdAt);
    const fechada = diaBrt(m.finalizadaEm || m.resolvidoEm);
    const maquina = f.cad.maquinaPor.get(m.maquinaId);
    const lojaId = m.lojaId || maquina?.lojaId;
    return {
      id: m.id,
      aberta,
      titulo: m.titulo,
      lojaId,
      loja: f.cad.nomeLoja(lojaId),
      maquina: maquina ? `${maquina.codigo}${maquina.nome ? ` · ${maquina.nome}` : ""}` : "—",
      tipo: m.tipoProblema || "Outro",
      status: NOMES_STATUS_MANUTENCAO[m.status] || m.status,
      fechada: MANUTENCAO_FECHADA.includes(m.status),
      fechadaEm: fechada,
      dias: fechada ? diasEntre(aberta, fechada) : diasEntre(aberta, hojeBrt()),
      custo: r2(m.custo),
      responsavel: f.cad.usuarioPor.get(m.aceitaPorId)?.nome || "—",
      abertaPor: f.cad.usuarioPor.get(m.criadoPorId)?.nome || "—",
    };
  });
  const resolvidas = lista.filter((m) => m.fechada && m.fechadaEm);
  const totais = {
    total: lista.length,
    abertas: lista.filter((m) => !m.fechada).length,
    fechadas: lista.filter((m) => m.fechada).length,
    tempoMedioDias: resolvidas.length ? Number((soma(resolvidas, "dias") / resolvidas.length).toFixed(1)) : null,
    custo: soma(lista, "custo"),
    abertasHoje: abertasHoje.filter(passa).filter((m) => !f.maquinaId || m.maquinaId === f.maquinaId).length,
  };
  const serie = serieVazia(f, ["abertas", "fechadas"]);
  for (const m of lista) {
    const a = serie.get(chaveTempo(m.aberta, f.agrupar));
    if (a) a.abertas += 1;
    const b = m.fechadaEm && serie.get(chaveTempo(m.fechadaEm, f.agrupar));
    if (b) b.fechadas += 1;
  }
  return {
    totais,
    lista,
    serie: fecharSerie(serie),
    porStatus: agrupar(lista, (m) => m.status, (m) => ({ status: m.status }), []),
    porTipo: ordenarPor(agrupar(lista, (m) => m.tipo, (m) => ({ tipo: m.tipo }), ["custo", "dias"]).map((t) => ({ ...t, custo: r2(t.custo) })), "quantidade"),
    porLoja: ordenarPor(agrupar(lista, (m) => m.lojaId || "sem", (m) => ({ lojaId: m.lojaId, loja: m.loja }), ["custo"]).map((t) => ({ ...t, custo: r2(t.custo) })), "quantidade"),
    porMaquina: ordenarPor(
      agrupar(lista.filter((m) => m.maquina !== "—"), (m) => m.maquina, (m) => ({ maquina: m.maquina, loja: m.loja }), ["custo"]).map((t) => ({ ...t, custo: r2(t.custo) })),
      "quantidade",
    ),
  };
};

// ---------------------------------------------------------------- compras

const NOMES_STATUS_COMPRA = { PESQUISANDO: "Pesquisando", COMPRADO: "Comprado (a caminho)", RECEBIDO: "Recebido" };
const NOMES_TIPO_ITEM = { PRODUTO: "Prêmio", INSUMO: "Insumo", PECA: "Peça", OUTRO: "Outro" };

const compras = async (f) => {
  const where = {
    [Op.or]: [
      { dataCompra: { [Op.between]: [f.inicio, f.fim] } },
      { dataCompra: null, createdAt: { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] } },
    ],
  };
  const [registros, historicoUsd] = await Promise.all([
    Compra.findAll({
      where,
      include: [
        { model: Fornecedor, as: "fornecedor", attributes: ["id", "nome"] },
        {
          model: CompraItem,
          as: "itens",
          include: [
            { model: Produto, as: "produto", attributes: ["id", "nome", "subcategoria"] },
            { model: Insumo, as: "insumo", attributes: ["id", "nome"] },
            { model: Peca, as: "peca", attributes: ["id", "nome"] },
          ],
        },
        { model: CompraCustoAdicional, as: "custosAdicionais" },
      ],
      order: [["dataCompra", "DESC"]],
    }),
    buscarHistoricoCotacao("USD").catch(() => null),
  ]);
  const comprasLista = [];
  const itens = [];
  for (const registro of registros) {
    const c = comAgregados(registro, historicoUsd);
    if (f.produtoId && !(c.itens || []).some((i) => i.produtoId === f.produtoId)) continue;
    if (f.lojaIds && !(c.itens || []).some((i) => f.lojaIds.has(i.lojaId))) continue;
    const dia = c.dataCompra || diaBrt(c.createdAt);
    const moeda = c.moeda || "BRL";
    const emReais =
      moeda === "BRL" ? num(c.valorGeralPedido) : c.valorGeralPedidoBrl ?? converterParaReal(c.valorGeralPedido, moeda, historicoUsd, c.recebidoEm || new Date());
    comprasLista.push({
      id: c.id,
      dia,
      pedido: c.numeroPedido || "—",
      fornecedor: c.fornecedor?.nome || "—",
      status: NOMES_STATUS_COMPRA[c.status] || c.status,
      moeda,
      itens: (c.itens || []).length,
      valor: r2(c.valorGeralPedido),
      valorReais: r2(emReais),
      pendencia: Boolean(c.possuiPendencia),
      recebidoEm: diaBrt(c.recebidoEm),
    });
    const fator = num(c.valorGeralPedido) ? num(emReais) / num(c.valorGeralPedido) : 1;
    for (const i of c.itens || []) {
      if (f.produtoId && i.produtoId !== f.produtoId) continue;
      itens.push({
        dia,
        pedido: c.numeroPedido || "—",
        fornecedor: c.fornecedor?.nome || "—",
        tipo: NOMES_TIPO_ITEM[i.tipoItem] || i.tipoItem || "Outro",
        item: i.produto?.nome || i.insumo?.nome || i.peca?.nome || i.nomeItem || "—",
        quantidade: num(i.quantidade),
        recebida: num(i.quantidadeRecebida),
        valorUnitario: num(i.valorUnitario),
        valorTotal: r2(i.valorTotal),
        valorReais: r2(num(i.valorTotal) * fator),
        moeda,
        loja: i.lojaId ? f.cad.nomeLoja(i.lojaId) : "—",
      });
    }
  }
  const totais = {
    compras: comprasLista.length,
    valorReais: soma(comprasLista, "valorReais"),
    recebidas: comprasLista.filter((c) => c.status === NOMES_STATUS_COMPRA.RECEBIDO).length,
    aCaminho: comprasLista.filter((c) => c.status === NOMES_STATUS_COMPRA.COMPRADO).length,
    pesquisando: comprasLista.filter((c) => c.status === NOMES_STATUS_COMPRA.PESQUISANDO).length,
    comPendencia: comprasLista.filter((c) => c.pendencia).length,
    itens: itens.length,
    fornecedores: new Set(comprasLista.map((c) => c.fornecedor)).size,
  };
  const serie = serieVazia(f, ["valorReais", "compras"]);
  for (const c of comprasLista) {
    const linha = serie.get(chaveTempo(c.dia, f.agrupar));
    if (!linha) continue;
    linha.valorReais += c.valorReais;
    linha.compras += 1;
  }
  return {
    totais,
    lista: comprasLista,
    itens,
    serie: fecharSerie(serie, ["valorReais"]),
    porFornecedor: ordenarPor(
      agrupar(comprasLista, (c) => c.fornecedor, (c) => ({ fornecedor: c.fornecedor }), ["valorReais"]).map((x) => ({ ...x, valorReais: r2(x.valorReais) })),
      "valorReais",
    ),
    porStatus: agrupar(comprasLista, (c) => c.status, (c) => ({ status: c.status }), ["valorReais"]).map((x) => ({ ...x, valorReais: r2(x.valorReais) })),
    porTipo: ordenarPor(agrupar(itens, (i) => i.tipo, (i) => ({ tipo: i.tipo }), ["valorReais", "quantidade"]).map((x) => ({ ...x, valorReais: r2(x.valorReais) })), "valorReais"),
    porItem: ordenarPor(
      agrupar(itens, (i) => `${i.tipo}:${i.item}`, (i) => ({ tipo: i.tipo, item: i.item }), ["quantidade", "valorReais"]).map((x) => ({
        ...x,
        itens: x.quantidade,
        valorReais: r2(x.valorReais),
      })),
      "valorReais",
    ),
  };
};

// ---------------------------------------------------------------- ponto

const ponto = async (f) => {
  const fim = f.fim > hojeBrt() ? hojeBrt() : f.fim;
  let funcionarios = await funcionariosComPonto();
  if (f.usuarioId) funcionarios = funcionarios.filter((u) => u.id === f.usuarioId);
  const feriados = await carregarFeriados(f.inicio, fim);
  const lista = [];
  // Em lotes, para não abrir conexões demais de uma vez
  for (let i = 0; i < funcionarios.length; i += 8) {
    const lote = funcionarios.slice(i, i + 8);
    const espelhos = await Promise.all(lote.map((u) => espelhoDoUsuario(u, f.inicio, fim, feriados).catch(() => null)));
    lote.forEach((u, j) => {
      const t = espelhos[j]?.totais;
      if (!t) return;
      lista.push({
        usuarioId: u.id,
        nome: u.nome,
        perfil: u.role,
        diasTrabalhados: t.diasTrabalhados,
        trabalhadoMinutos: t.trabalhadoMinutos,
        extraMinutos: t.extraMinutos,
        debitoMinutos: t.debitoMinutos,
        saldoMinutos: t.saldoMinutos,
        diasIncompletos: t.diasIncompletos,
        foraDoLocal: t.foraDoLocal,
        ajustes: t.ajustes,
      });
    });
  }
  const totais = {
    funcionarios: lista.length,
    diasTrabalhados: soma(lista, "diasTrabalhados"),
    trabalhadoMinutos: soma(lista, "trabalhadoMinutos"),
    extraMinutos: soma(lista, "extraMinutos"),
    debitoMinutos: soma(lista, "debitoMinutos"),
    saldoMinutos: soma(lista, "saldoMinutos"),
    diasIncompletos: soma(lista, "diasIncompletos"),
    foraDoLocal: soma(lista, "foraDoLocal"),
  };
  return { totais, lista: ordenarPor(lista, "trabalhadoMinutos") };
};

// ---------------------------------------------------------------- operação (malotes, tarefas, envios, campanhas)

const NOMES_STATUS_MALOTE = {
  AGUARDANDO_RECOLHIMENTO: "Aguardando recolher",
  RECOLHIDO: "Recolhido",
  CONTADO: "Contado",
  NO_REGISTRO: "No registro de dinheiro",
};
const NOMES_STATUS_TAREFA = { PENDENTE: "Pendente", ACEITA: "Aceita", FEITA: "Feita", RECUSADA: "Recusada", CANCELADA: "Cancelada" };

const operacao = async (f) => {
  const entre = { [Op.between]: [inicioDoDia(f.inicio), fimDoDia(f.fim)] };
  const [malotes, tarefas, envios, campanhas] = await Promise.all([
    Malote.findAll({ where: { created_at: entre }, raw: true }).catch(() => []),
    Tarefa.findAll({
      where: { data: { [Op.between]: [f.inicio, f.fim] } },
      attributes: ["id", "codigo", "titulo", "tipo", "data", "lojaId", "status", "responsavelId", "feitaPorId", "feitaEm", "automatica"],
      raw: true,
    }).catch(() => []),
    Envio.findAll({ where: { createdAt: entre }, raw: true }).catch(() => []),
    Campanha.findAll({ where: { dataInicio: { [Op.lte]: f.fim }, [Op.or]: [{ dataFim: { [Op.gte]: f.inicio } }, { dataFim: null }] }, raw: true }).catch(() => []),
  ]);
  const listaMalotes = malotes
    .filter((m) => f.lojaPassa(m.lojaId))
    .map((m) => ({
      dia: diaBrt(m.created_at),
      malote: m.numeroMalote || "—",
      lacre: m.numeroLacre || "—",
      loja: f.cad.nomeLoja(m.lojaId),
      status: NOMES_STATUS_MALOTE[m.status] || m.status,
      recolhidoEm: diaBrt(m.recolhidoEm),
      recolhidoPor: f.cad.usuarioPor.get(m.recolhidoPorId)?.nome || "—",
      contadoEm: diaBrt(m.contadoEm),
      valorContado: r2(m.valorContado),
    }));
  const listaTarefas = tarefas
    .filter((t) => !f.lojaIds || f.lojaIds.has(t.lojaId))
    .filter((t) => !f.usuarioId || t.responsavelId === f.usuarioId || t.feitaPorId === f.usuarioId)
    .map((t) => ({
      dia: t.data,
      codigo: t.codigo || "—",
      titulo: t.titulo,
      tipo: t.tipo,
      loja: t.lojaId ? f.cad.nomeLoja(t.lojaId) : "—",
      status: NOMES_STATUS_TAREFA[t.status] || t.status,
      responsavel: f.cad.usuarioPor.get(t.responsavelId)?.nome || "—",
      feitaPor: f.cad.usuarioPor.get(t.feitaPorId)?.nome || "—",
      automatica: Boolean(t.automatica),
    }));
  const listaEnvios = envios
    .filter((e) => f.lojaPassa(e.lojaDestinoId))
    .map((e) => ({
      dia: diaBrt(e.createdAt),
      destino: f.cad.nomeLoja(e.lojaDestinoId),
      separadoPor: f.cad.usuarioPor.get(e.separadoPorId)?.nome || "—",
      despachado: e.despachadoEm ? diaBrt(e.despachadoEm) : "Não",
      observacao: e.observacao || "",
    }));
  const listaCampanhas = campanhas
    .filter((c) => !f.lojaIds || (Array.isArray(c.lojaIds) && c.lojaIds.some((id) => f.lojaIds.has(id))) || (!c.lojaIds?.length && !f.lojaId))
    .map((c) => ({ nome: c.nome, inicio: c.dataInicio, fim: c.dataFim, status: c.status }));
  const feitas = listaTarefas.filter((t) => t.status === "Feita").length;
  return {
    totais: {
      malotes: listaMalotes.length,
      malotesContados: listaMalotes.filter((m) => m.contadoEm).length,
      valorContado: soma(listaMalotes, "valorContado"),
      tarefas: listaTarefas.length,
      tarefasFeitas: feitas,
      tarefasPercentual: listaTarefas.length ? Math.round((feitas / listaTarefas.length) * 100) : null,
      envios: listaEnvios.length,
      campanhas: listaCampanhas.length,
    },
    malotes: listaMalotes,
    malotesPorStatus: agrupar(listaMalotes, (m) => m.status, (m) => ({ status: m.status }), ["valorContado"]).map((x) => ({ ...x, valorContado: r2(x.valorContado) })),
    tarefas: listaTarefas,
    tarefasPorStatus: agrupar(listaTarefas, (t) => t.status, (t) => ({ status: t.status }), []),
    tarefasPorPessoa: ordenarPor(
      agrupar(
        listaTarefas.filter((t) => t.responsavel !== "—"),
        (t) => t.responsavel,
        (t) => ({ pessoa: t.responsavel }),
        [],
      ).map((p) => ({ ...p, feitas: listaTarefas.filter((t) => t.responsavel === p.pessoa && t.status === "Feita").length })),
      "quantidade",
    ),
    envios: listaEnvios,
    campanhas: listaCampanhas,
  };
};

// ---------------------------------------------------------------- lojas

const lojas = async (f) => {
  const [fin, mov, maq, man, est] = await Promise.all([
    financeiro(f, { leve: true }),
    movimentacoes(f, { leve: true }),
    maquinas(f),
    manutencao(f),
    estoque(f),
  ]);
  const finPor = new Map(fin.porLoja.map((l) => [l.lojaId, l]));
  const movPor = new Map(mov.porLoja.map((l) => [l.lojaId, l]));
  const manPor = new Map(man.porLoja.map((l) => [l.lojaId, l]));
  const estPor = new Map(est.porLocal.map((l) => [l.lojaId, l]));
  const lista = f.cad.lojas
    .filter((l) => !ehDeposito(l) && f.lojaPassa(l.id))
    .filter((l) => l.ativo !== false || finPor.has(l.id) || movPor.has(l.id))
    .map((l) => {
      const fi = finPor.get(l.id) || {};
      const mo = movPor.get(l.id) || {};
      const maqs = maq.lista.filter((m) => m.lojaId === l.id);
      return {
        lojaId: l.id,
        loja: l.nome,
        tipo: l.tipo === "AVULSA" ? "Máquina avulsa" : "Loja",
        shopping: f.cad.nomeShopping(l.id),
        shoppingId: l.shoppingId || SEM_SHOPPING,
        cidade: l.cidade || "—",
        ativa: l.ativo !== false,
        maquinas: maqs.length,
        maquinasOperando: maqs.filter((m) => m.statusChave === "EM_OPERACAO").length,
        receita: num(fi.receita),
        custos: num(fi.custos),
        despesas: num(fi.despesas),
        resultado: num(fi.resultado),
        margem: fi.margem ?? null,
        fichas: num(mo.fichas),
        sairam: num(mo.sairam),
        movimentacoes: num(mo.quantidade),
        manutencoes: num(manPor.get(l.id)?.quantidade),
        estoqueValor: num(estPor.get(l.estoqueLojaId || l.id)?.valor),
      };
    });
  const campos = ["maquinas", "receita", "custos", "despesas", "resultado", "fichas", "sairam", "movimentacoes", "manutencoes"];
  const porShopping = ordenarPor(
    agrupar(lista, (l) => l.shoppingId, (l) => ({ shoppingId: l.shoppingId, shopping: l.shopping }), campos).map((s) => ({
      ...s,
      lojas: s.quantidade,
      receita: r2(s.receita),
      custos: r2(s.custos),
      despesas: r2(s.despesas),
      resultado: r2(s.resultado),
      margem: s.receita ? Number(((s.resultado / s.receita) * 100).toFixed(1)) : null,
    })),
    "receita",
  );
  const geral = fin.porLoja.find((l) => !l.lojaId);
  return {
    totais: {
      lojas: lista.filter((l) => l.tipo === "Loja").length,
      avulsas: lista.filter((l) => l.tipo !== "Loja").length,
      receita: soma(lista, "receita"),
      resultado: soma(lista, "resultado"),
      despesasGerais: geral ? r2(-geral.resultado) : 0,
      maquinas: soma(lista, "maquinas"),
      comPrejuizo: lista.filter((l) => l.resultado < 0).length,
    },
    lista: ordenarPor(lista, "receita"),
    porShopping,
  };
};

// ---------------------------------------------------------------- resumo

const resumo = async (f) => {
  const ant = periodoAnterior(f);
  const [fin, finAnt, mov, movAnt, maq, man, est, comp, prem] = await Promise.all([
    financeiro(f, { leve: true }),
    financeiro(ant, { leve: true }),
    movimentacoes(f, { leve: true }),
    movimentacoes(ant, { leve: true }),
    maquinas(f),
    manutencao(f),
    estoque(f),
    compras(f),
    premios(f),
  ]);
  const comparar = (atual, anterior) => ({ atual, anterior, variacao: variacao(atual, anterior) });
  const serieMov = new Map(mov.serie.map((s) => [s.periodo, s]));
  return {
    periodoAnterior: { inicio: ant.inicio, fim: ant.fim },
    indicadores: {
      receita: comparar(fin.totais.receitaBruta, finAnt.totais.receitaBruta),
      despesas: comparar(fin.totais.despesas, finAnt.totais.despesas),
      lucroLiquido: comparar(fin.totais.lucroLiquido, finAnt.totais.lucroLiquido),
      margem: comparar(fin.totais.margem, finAnt.totais.margem),
      fichas: comparar(mov.totais.fichas, movAnt.totais.fichas),
      premios: comparar(mov.totais.sairam, movAnt.totais.sairam),
      movimentacoes: comparar(mov.totais.movimentacoes, movAnt.totais.movimentacoes),
      fichasPorPremio: comparar(mov.totais.fichasPorPremio, movAnt.totais.fichasPorPremio),
    },
    financeiro: fin.totais,
    maquinas: maq.totais,
    manutencao: man.totais,
    estoque: est.totais,
    compras: comp.totais,
    premios: prem.totais,
    serie: fin.serie.map((s) => ({ ...s, ...(serieMov.get(s.periodo) || {}), periodo: s.periodo })),
    topLojas: fin.porLoja.filter((l) => l.lojaId).slice(0, 8),
    topPremios: prem.lista.slice(0, 8),
    topMaquinas: maq.lista.slice(0, 8),
    atencao: {
      maquinasSemColeta: maq.lista.filter((m) => m.statusChave === "EM_OPERACAO" && (m.diasSemColeta === null || m.diasSemColeta > 7)).slice(0, 10),
      estoqueBaixo: est.posicoes.filter((p) => p.situacao !== "OK").slice(0, 10),
      lojasNoPrejuizo: fin.porLoja.filter((l) => l.lojaId && l.resultado < 0).slice(0, 10),
    },
  };
};

// ---------------------------------------------------------------- entrada

const GERADORES = {
  opcoes,
  resumo,
  financeiro,
  lojas,
  maquinas,
  movimentacoes,
  premios,
  estoque,
  manutencao,
  compras,
  ponto,
  operacao,
};

// Listas linha a linha que crescem com o tempo: na tela vão só as mais
// recentes (LIMITE_LISTA); "completo=1" (Carregar todas / Excel "Tudo") traz
// tudo. Os totais da lista cortada são somados aqui, sobre a lista inteira.
export const LIMITE_LISTA = 1000;
const LISTAS_LONGAS = {
  financeiro: ["lancamentos"],
  movimentacoes: ["lista"],
  estoque: ["movimentos"],
  manutencao: ["lista"],
  compras: ["lista", "itens"],
  operacao: ["malotes", "tarefas", "envios"],
};
const cortarListas = (secao, dados, completo) => {
  const cortes = {};
  for (const chave of LISTAS_LONGAS[secao] || []) {
    const lista = dados[chave];
    if (!Array.isArray(lista) || completo || lista.length <= LIMITE_LISTA) continue;
    const somas = {};
    for (const linha of lista) {
      for (const [k, v] of Object.entries(linha)) if (typeof v === "number") somas[k] = (somas[k] || 0) + v;
    }
    for (const k of Object.keys(somas)) somas[k] = Number(somas[k].toFixed(2));
    cortes[chave] = { total: lista.length, mostrando: LIMITE_LISTA, somas };
    dados[chave] = lista.slice(0, LIMITE_LISTA);
  }
  return cortes;
};

const montarSecao = async (secao, query) => {
  const f = await lerFiltros(query);
  const dados = await GERADORES[secao](f);
  const cortes = cortarListas(secao, dados, query.completo === "1" || query.completo === 1 || query.completo === true);
  const { cad: _cad, memo: _memo, lojaPassa: _lp, maquinaPassa: _mp, lojaIds, ...filtros } = f;
  return { secao, filtros: { ...filtros, lojas: lojaIds ? lojaIds.size : null }, geradoEm: new Date().toISOString(), cortes, ...dados };
};

// Memória curta no servidor: o mesmo relatório (seção + filtros) pedido de
// novo em até 3 minutos não é recalculado, e pedidos iguais ao mesmo tempo
// esperam o mesmo cálculo. "atualizar=1" (botão Atualizar) ignora a memória.
// O "completo" não fica guardado (pode ser grande).
const MEMORIA_MS = 3 * 60 * 1000;
const MEMORIA_MAX = 40;
const memoria = new Map(); // chave -> { quando, promessa }

const chaveMemoria = (secao, query) => {
  const { atualizar: _a, ...resto } = query || {};
  const limpo = Object.keys(resto)
    .filter((k) => resto[k] !== undefined && resto[k] !== "")
    .sort()
    .map((k) => `${k}=${resto[k]}`);
  // "hoje" entra na chave: o período padrão muda à meia-noite
  return `${secao}|${hojeBrt()}|${limpo.join("&")}`;
};

export const gerarSecao = async (secao, query = {}) => {
  const completo = query.completo === "1" || query.completo === 1 || query.completo === true;
  if (completo) return montarSecao(secao, query);
  const chave = chaveMemoria(secao, query);
  const agora = Date.now();
  const guardado = memoria.get(chave);
  if (guardado && query.atualizar !== "1" && agora - guardado.quando < MEMORIA_MS) return guardado.promessa;
  const promessa = montarSecao(secao, query);
  memoria.set(chave, { quando: agora, promessa });
  promessa.catch(() => memoria.get(chave)?.promessa === promessa && memoria.delete(chave));
  // Tira o que venceu e, se passar do limite, o mais antigo
  for (const [k, v] of memoria) if (agora - v.quando >= MEMORIA_MS) memoria.delete(k);
  while (memoria.size > MEMORIA_MAX) memoria.delete(memoria.keys().next().value);
  return promessa;
};

// Para testes / quando dados mudam em massa
export const limparMemoriaRelatorios = () => memoria.clear();
