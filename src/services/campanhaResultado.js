// Campanhas: receita das máquinas no período, custos por tipo e lucro.
// Nada disso fica gravado: é calculado na hora, a partir do que já existe no
// sistema. O Financeiro/DRE (próximo passo) usa este mesmo serviço.
//
// Receita de cada máquina (decisão do usuário, 09/12/2026):
//   1. receitaManual da campanha, se preenchida;
//   2. telemetria dia a dia: VendPago (terminal ligado à máquina) ou Blynk
//      (trocadora), quando tem dado no período;
//   3. senão, as movimentações (valor faturado) coletadas no período.
// Custos: pessoas (horas x custo/hora), veículos (abastecimentos marcados +
// combustível digitado), outros gastos e prêmios que saíram nas máquinas da
// campanha no período (custo do prêmio na data da saída).
import { Op } from "sequelize";
import {
  Movimentacao,
  MovimentacaoProduto,
  VendPagoTerminal,
  VendPagoFaturamentoDia,
  BlynkLeituraDiaria,
  GastoVariavel,
  RegistroPonto,
} from "../models/index.js";
import {
  buscarHistoricoCustoProduto,
  calcularCustoMedioProdutos,
  custoUnitarioNaData,
} from "./custoProdutoService.js";
import { buscarHistoricoCotacao, converterParaReal } from "./cotacaoService.js";
import { montarEspelho, somarDias, valorDaHora } from "../utils/ponto.js";
import { diaBrasilia, hojeBrasilia } from "../utils/dataBrasilia.js";

const dinheiro = (valor) => Number(Number(valor || 0).toFixed(2));
const inicioDoDia = (dia) => new Date(`${dia}T00:00:00.000-03:00`);
const fimDoDia = (dia) => new Date(`${dia}T23:59:59.999-03:00`);

// Fim indeterminado ("até acabarem os produtos"): as contas vão até hoje
export const fimDaCampanha = (campanha) => campanha.dataFim || hojeBrasilia();

// Período da máquina dentro da campanha (pode ter ficado só uma parte)
export const periodoDaMaquina = (campanha, item) => {
  const inicio = item.dataInicio && item.dataInicio > campanha.dataInicio ? item.dataInicio : campanha.dataInicio;
  const fimCampanha = fimDaCampanha(campanha);
  const fim = item.dataFim && item.dataFim < fimCampanha ? item.dataFim : fimCampanha;
  return { inicio, fim };
};

const receitaVendPago = async (maquinaId, inicio, fim) => {
  const terminal = await VendPagoTerminal.findOne({ where: { maquinaId } });
  if (!terminal) return null;
  const dias = await VendPagoFaturamentoDia.findAll({
    where: { dia: { [Op.between]: [inicio, fim] }, [Op.or]: [{ tid: terminal.tid }, { nome: terminal.nome }] },
    raw: true,
  });
  if (!dias.length) return null;
  const porDia = new Map();
  for (const d of dias) porDia.set(d.dia, d); // um por dia (tid ou nome)
  const total = [...porDia.values()].reduce((s, d) => s + Number(d.total || 0), 0) / 100;
  const valoresPorDia = {};
  for (const [dia, d] of porDia) valoresPorDia[String(dia).slice(0, 10)] = dinheiro(Number(d.total || 0) / 100);
  return { valor: dinheiro(total), fonte: "VENDPAGO", detalhe: `VendPago (${terminal.nome}) · ${porDia.size} dia(s)`, porDia: valoresPorDia };
};

const receitaBlynk = async (maquinaId, inicio, fim) => {
  const leituras = await BlynkLeituraDiaria.findAll({
    where: { maquinaId, data: { [Op.between]: [inicio, fim] } },
    attributes: ["data", "total"],
    raw: true,
  });
  if (!leituras.length) return null;
  const total = leituras.reduce((s, l) => s + Number(l.total || 0), 0);
  const porDia = {};
  for (const l of leituras) {
    const dia = String(l.data).slice(0, 10);
    porDia[dia] = dinheiro((porDia[dia] || 0) + Number(l.total || 0));
  }
  return { valor: dinheiro(total), fonte: "BLYNK", detalhe: `Blynk · ${leituras.length} dia(s)`, porDia };
};

// Movimentações coletadas no período (retirada de estoque não é receita)
const movimentacoesDoPeriodo = (maquinaId, inicio, fim) =>
  Movimentacao.findAll({
    where: {
      maquinaId,
      retiradaEstoque: false,
      dataColeta: { [Op.between]: [inicioDoDia(inicio), fimDoDia(fim)] },
    },
    attributes: ["id", "dataColeta", "valorFaturado", "fichas", "sairam"],
    include: [
      {
        model: MovimentacaoProduto,
        as: "detalhesProdutos",
        attributes: ["produtoId", "quantidadeSaiu"],
        required: false,
      },
    ],
  });

// Resultado de uma campanha carregada com pessoas, veiculos, custos e
// maquinas (com maquina). Devolve o resumo e o detalhe por item.
export const calcularResultadoCampanha = async (campanha) => {
  const json = campanha.toJSON ? campanha.toJSON() : campanha;

  // Máquinas: receita e prêmios que saíram
  const saidasPremio = []; // { produtoId, quantidade, data, campanhaMaquinaId }
  const maquinas = [];
  for (const item of json.maquinas || []) {
    const { inicio, fim } = periodoDaMaquina(json, item);
    const movs = inicio <= fim ? await movimentacoesDoPeriodo(item.maquinaId, inicio, fim) : [];
    for (const mov of movs) {
      for (const p of mov.detalhesProdutos || []) {
        if (Number(p.quantidadeSaiu) > 0) {
          saidasPremio.push({ produtoId: p.produtoId, quantidade: Number(p.quantidadeSaiu), data: mov.dataColeta, itemId: item.id });
        }
      }
    }
    const porDiaMovs = {};
    for (const m of movs) {
      const dia = diaBrasilia(new Date(m.dataColeta));
      porDiaMovs[dia] = dinheiro((porDiaMovs[dia] || 0) + Number(m.valorFaturado || 0));
    }
    const pelasMovimentacoes = {
      valor: dinheiro(movs.reduce((s, m) => s + Number(m.valorFaturado || 0), 0)),
      fonte: "MOVIMENTACOES",
      detalhe: `${movs.length} movimentação(ões) no período`,
      porDia: porDiaMovs,
    };
    let calculada = pelasMovimentacoes;
    if (inicio <= fim) {
      calculada =
        (await receitaVendPago(item.maquinaId, inicio, fim)) ||
        (await receitaBlynk(item.maquinaId, inicio, fim)) ||
        pelasMovimentacoes;
    }
    const manual = item.receitaManual === null || item.receitaManual === undefined ? null : dinheiro(item.receitaManual);
    maquinas.push({
      id: item.id,
      maquinaId: item.maquinaId,
      inicio,
      fim,
      receitaCalculada: calculada.valor,
      fonteCalculada: calculada.fonte,
      detalheCalculada: calculada.detalhe,
      receitaManual: manual,
      receita: manual ?? calculada.valor,
      fonte: manual !== null ? "MANUAL" : calculada.fonte,
      // Dia a dia (relatório). Receita digitada não tem dia: fica em "sem dia"
      receitaPorDia: manual !== null ? {} : calculada.porDia || {},
      premiosQuantidade: 0,
      premiosCusto: 0,
      premiosPorDia: {}, // { dia: { quantidade, custo } }
    });
  }

  // Custo dos prêmios na data da saída
  const produtoIds = [...new Set(saidasPremio.map((s) => s.produtoId).filter(Boolean))];
  if (produtoIds.length) {
    const [historico, custoMedio] = await Promise.all([
      buscarHistoricoCustoProduto(produtoIds),
      calcularCustoMedioProdutos(produtoIds, fimDoDia(fimDaCampanha(json))),
    ]);
    const porItem = new Map(maquinas.map((m) => [m.id, m]));
    for (const saida of saidasPremio) {
      const custo = custoUnitarioNaData(historico, custoMedio, saida.produtoId, saida.data);
      const alvo = porItem.get(saida.itemId);
      alvo.premiosQuantidade += saida.quantidade;
      alvo.premiosCusto += saida.quantidade * custo;
      const dia = diaBrasilia(new Date(saida.data));
      const noDia = alvo.premiosPorDia[dia] || { quantidade: 0, custo: 0 };
      noDia.quantidade += saida.quantidade;
      noDia.custo = dinheiro(noDia.custo + saida.quantidade * custo);
      alvo.premiosPorDia[dia] = noDia;
    }
    for (const m of maquinas) m.premiosCusto = dinheiro(m.premiosCusto);
  }

  // Veículos: abastecimentos marcados + combustível digitado
  const idsGastos = [...new Set((json.veiculos || []).flatMap((v) => v.gastoVariavelIds || []).map(String))];
  const gastos = idsGastos.length
    ? await GastoVariavel.findAll({ where: { id: idsGastos }, attributes: ["id", "valor"], raw: true })
    : [];
  const valorGasto = new Map(gastos.map((g) => [String(g.id), Number(g.valor || 0)]));
  const veiculos = (json.veiculos || []).map((v) => {
    const abastecimentos = (v.gastoVariavelIds || []).reduce((s, id) => s + (valorGasto.get(String(id)) || 0), 0);
    const km = v.kmInicial !== null && v.kmFinal !== null && v.kmFinal >= v.kmInicial ? v.kmFinal - v.kmInicial : null;
    return {
      id: v.id,
      abastecimentos: dinheiro(abastecimentos),
      total: dinheiro(abastecimentos + Number(v.valorCombustivel || 0)),
      kmRodado: km,
    };
  });

  const soma = (lista, campo) => dinheiro(lista.reduce((s, x) => s + Number(x[campo] || 0), 0));
  const receita = soma(maquinas, "receita");
  const custos = {
    pessoas: soma(json.pessoas || [], "custoTotal"),
    veiculos: soma(veiculos, "total"),
    outros: soma(json.custos || [], "valor"),
    premios: soma(maquinas, "premiosCusto"),
  };
  custos.total = dinheiro(custos.pessoas + custos.veiculos + custos.outros + custos.premios);

  const lucro = dinheiro(receita - custos.total);
  const compras = await acompanharCompras(json, saidasPremio, { receita, lucro });

  return {
    receita,
    custos,
    lucro,
    maquinas,
    veiculos,
    compras,
  };
};

// Compras ligadas à campanha (parâmetro): por prêmio, quanto foi comprado,
// quanto já saiu nas máquinas da campanha e quanto falta. Não entra no custo
// (o custo é o que saiu). "Lucro se vender tudo" = lucro de hoje + o que falta
// x (receita média por prêmio que saiu − custo médio do prêmio na compra).
const acompanharCompras = async (json, saidasPremio, { receita, lucro }) => {
  const ligadas = (json.compras || []).filter((c) => c.compra);
  if (!ligadas.length) return null;
  const moedas = [...new Set(ligadas.map((c) => c.compra.moeda).filter((m) => m && m !== "BRL"))];
  const historicos = new Map();
  for (const moeda of moedas) historicos.set(moeda, await buscarHistoricoCotacao(moeda));

  const porProduto = new Map();
  for (const ligacao of ligadas) {
    const compra = ligacao.compra;
    const dataCambio = compra.recebidoEm || compra.dataCompra || compra.createdAt;
    for (const item of compra.itens || []) {
      if (item.tipoItem !== "PRODUTO" || !item.produtoId) continue;
      const quantidade = Number(item.quantidadeRecebida ?? item.quantidade ?? 0);
      const valorMoeda = item.valorTotal !== null && item.valorTotal !== undefined ? Number(item.valorTotal) : quantidade * Number(item.valorUnitario || 0);
      const valor = converterParaReal(valorMoeda, compra.moeda, historicos.get(compra.moeda), dataCambio);
      const atual = porProduto.get(item.produtoId) || { produtoId: item.produtoId, nome: item.nomeItem, comprado: 0, valor: 0 };
      atual.comprado += quantidade;
      atual.valor += valor;
      porProduto.set(item.produtoId, atual);
    }
  }
  const saiuPorProduto = new Map();
  for (const s of saidasPremio) saiuPorProduto.set(s.produtoId, (saiuPorProduto.get(s.produtoId) || 0) + s.quantidade);

  const itens = [...porProduto.values()].map((p) => {
    const custoUnitario = p.comprado > 0 ? p.valor / p.comprado : 0;
    const saiu = Math.min(saiuPorProduto.get(p.produtoId) || 0, p.comprado);
    const falta = Math.max(p.comprado - saiu, 0);
    return {
      ...p,
      valor: dinheiro(p.valor),
      custoUnitario: dinheiro(custoUnitario),
      saiu,
      falta,
      valorFalta: dinheiro(falta * custoUnitario),
      percentualSaiu: p.comprado > 0 ? Math.round((saiu / p.comprado) * 100) : 0,
    };
  });
  const soma = (campo) => itens.reduce((s, i) => s + Number(i[campo] || 0), 0);
  const totais = { comprado: soma("comprado"), saiu: soma("saiu"), falta: soma("falta"), valor: dinheiro(soma("valor")), valorFalta: dinheiro(soma("valorFalta")) };
  totais.percentualSaiu = totais.comprado > 0 ? Math.round((totais.saiu / totais.comprado) * 100) : 0;

  // Estimativa: cada prêmio que falta rende, em média, o mesmo que os que já saíram
  const premiosSaidos = saidasPremio.reduce((s, x) => s + x.quantidade, 0);
  let lucroSeVenderTudo = null;
  let receitaPorPremio = null;
  if (premiosSaidos > 0 && totais.falta > 0) {
    receitaPorPremio = receita / premiosSaidos;
    const custoMedioFalta = totais.valorFalta / totais.falta;
    lucroSeVenderTudo = dinheiro(lucro + totais.falta * (receitaPorPremio - custoMedioFalta));
  } else if (totais.falta === 0) {
    lucroSeVenderTudo = lucro;
  }

  return {
    lista: ligadas.map((c) => ({
      id: c.id,
      compraId: c.compraId,
      numeroPedido: c.compra.numeroPedido || null,
      dataCompra: c.compra.dataCompra || null,
      status: c.compra.status,
      fornecedor: c.compra.fornecedor?.nome || null,
      observacao: c.observacao || null,
    })),
    itens: itens.sort((a, b) => b.comprado - a.comprado),
    totais,
    receitaPorPremio: receitaPorPremio === null ? null : dinheiro(receitaPorPremio),
    lucroSeVenderTudo,
    // Fim "até acabarem os produtos": avisa quando acabou (alguém conclui)
    produtosAcabaram: totais.comprado > 0 && totais.falta === 0,
  };
};

// Horas trabalhadas pela pessoa nos dias da campanha (registro de ponto) e o
// custo/hora do salário (÷ 220h, ou ÷ 180h na 12x36, igual ao ponto)
export const sugestaoDaPessoa = async (usuario, inicio, fim) => {
  const batidas = await RegistroPonto.findAll({
    where: {
      usuarioId: usuario.id,
      desconsiderada: false,
      dataReferencia: { [Op.between]: [somarDias(inicio, -3), fim] },
    },
    order: [["dataHora", "ASC"]],
    raw: true,
  });
  const config = {
    escala: usuario.escala || "DIARIA",
    diasTrabalho: usuario.diasTrabalho,
    escalaInicio: usuario.escalaInicio,
    salario: usuario.salario,
    valorDiaria: usuario.valorDiaria,
  };
  const espelho = montarEspelho({ inicio, fim, batidas, jornadaMinutos: usuario.jornadaDiariaMinutos ?? 480, config });
  const minutos = espelho.totais.trabalhadoMinutos || 0;
  return {
    horas: Number((minutos / 60).toFixed(2)),
    diasComPonto: espelho.dias.filter((d) => d.trabalhadoMinutos > 0).length,
    custoHora: dinheiro(valorDaHora(config)),
    temSalario: Number(usuario.salario || 0) > 0,
  };
};
