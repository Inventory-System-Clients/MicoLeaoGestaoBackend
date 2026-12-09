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
import { montarEspelho, somarDias, valorDaHora } from "../utils/ponto.js";

const dinheiro = (valor) => Number(Number(valor || 0).toFixed(2));
const inicioDoDia = (dia) => new Date(`${dia}T00:00:00.000-03:00`);
const fimDoDia = (dia) => new Date(`${dia}T23:59:59.999-03:00`);

// Período da máquina dentro da campanha (pode ter ficado só uma parte)
export const periodoDaMaquina = (campanha, item) => {
  const inicio = item.dataInicio && item.dataInicio > campanha.dataInicio ? item.dataInicio : campanha.dataInicio;
  const fim = item.dataFim && item.dataFim < campanha.dataFim ? item.dataFim : campanha.dataFim;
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
  return { valor: dinheiro(total), fonte: "VENDPAGO", detalhe: `VendPago (${terminal.nome}) · ${porDia.size} dia(s)` };
};

const receitaBlynk = async (maquinaId, inicio, fim) => {
  const leituras = await BlynkLeituraDiaria.findAll({
    where: { maquinaId, data: { [Op.between]: [inicio, fim] } },
    attributes: ["data", "total"],
    raw: true,
  });
  if (!leituras.length) return null;
  const total = leituras.reduce((s, l) => s + Number(l.total || 0), 0);
  return { valor: dinheiro(total), fonte: "BLYNK", detalhe: `Blynk · ${leituras.length} dia(s)` };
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
    const pelasMovimentacoes = {
      valor: dinheiro(movs.reduce((s, m) => s + Number(m.valorFaturado || 0), 0)),
      fonte: "MOVIMENTACOES",
      detalhe: `${movs.length} movimentação(ões) no período`,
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
      premiosQuantidade: 0,
      premiosCusto: 0,
    });
  }

  // Custo dos prêmios na data da saída
  const produtoIds = [...new Set(saidasPremio.map((s) => s.produtoId).filter(Boolean))];
  if (produtoIds.length) {
    const [historico, custoMedio] = await Promise.all([
      buscarHistoricoCustoProduto(produtoIds),
      calcularCustoMedioProdutos(produtoIds, fimDoDia(json.dataFim)),
    ]);
    const porItem = new Map(maquinas.map((m) => [m.id, m]));
    for (const saida of saidasPremio) {
      const custo = custoUnitarioNaData(historico, custoMedio, saida.produtoId, saida.data);
      const alvo = porItem.get(saida.itemId);
      alvo.premiosQuantidade += saida.quantidade;
      alvo.premiosCusto += saida.quantidade * custo;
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

  return {
    receita,
    custos,
    lucro: dinheiro(receita - custos.total),
    maquinas,
    veiculos,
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
