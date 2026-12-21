// Regra dos nomes do relatório de faturamento do VendTEF sem terminal.
// Linha com tid (nome bate com um terminal atual) sempre conta.
// Linha sem tid só conta se, NAQUELE MÊS, o nome foi ligado a uma máquina
// (conta para a máquina e no total) ou marcado "só no total geral".
// Padrão: fora dos totais. Cada vínculo vale só para o mês dele.
import { Op } from "sequelize";
import { Loja, Maquina, VendPagoFaturamentoDia, VendPagoNome, VendPagoTerminal } from "../models/index.js";

const fimDoMes = (mes) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const chave = (nome, mes) => `${String(mes).slice(0, 7)}|${nome}`;

// Map "AAAA-MM|nome" -> { maquinaId, noTotal }
export const vinculosDosNomes = async ({ inicio, fim } = {}) => {
  const where = {};
  if (inicio && fim) where.mes = { [Op.between]: [String(inicio).slice(0, 7), String(fim).slice(0, 7)] };
  const lista = await VendPagoNome.findAll({ where, raw: true });
  return new Map(lista.map((v) => [chave(v.nome, v.mes), v]));
};

export const vinculoDaLinha = (linha, vinculos) => vinculos.get(chave(linha.nome, linha.dia));

// A linha entra no total geral?
export const linhaConta = (linha, vinculos) => {
  if (linha.tid != null) return true;
  const v = vinculoDaLinha(linha, vinculos);
  return Boolean(v && (v.maquinaId || v.noTotal));
};

// Linhas de faturamento de uma máquina no período: as do terminal ligado a
// ela e as dos nomes sem terminal ligados a ela no mês da linha.
// Devolve null se a máquina não tem terminal nem nome ligado.
export const linhasDaMaquina = async (maquinaId, inicio, fim) => {
  const [terminal, nomes] = await Promise.all([
    VendPagoTerminal.findOne({ where: { maquinaId } }),
    VendPagoNome.findAll({
      where: { maquinaId, mes: { [Op.between]: [String(inicio).slice(0, 7), String(fim).slice(0, 7)] } },
      raw: true,
    }),
  ]);
  if (!terminal && !nomes.length) return null;
  const ou = [];
  if (terminal) ou.push({ tid: terminal.tid }, { nome: terminal.nome });
  for (const n of nomes) {
    ou.push({ nome: n.nome, tid: null, dia: { [Op.between]: [`${n.mes}-01`, fimDoMes(n.mes)] } });
  }
  const linhas = await VendPagoFaturamentoDia.findAll({
    where: { dia: { [Op.between]: [inicio, fim] }, [Op.or]: ou },
    raw: true,
  });
  const nomesLigados = [...new Set(nomes.map((n) => n.nome))];
  const rotulo = [terminal?.nome, ...nomesLigados.filter((n) => n !== terminal?.nome)].filter(Boolean).join(" + ");
  return { terminal, rotulo, linhas, atualizadoEm: terminal?.importadoEm || null };
};

// Soma por dia (cada linha é única por dia + nome)
export const somarPorDia = (linhas) => {
  const porDia = new Map();
  for (const l of linhas) {
    const dia = String(l.dia).slice(0, 10);
    const atual = porDia.get(dia) || { dia, dinheiro: 0, credito: 0, debito: 0, pix: 0, outros: 0, total: 0 };
    for (const campo of ["dinheiro", "credito", "debito", "pix", "outros", "total"]) atual[campo] += Number(l[campo] || 0);
    porDia.set(dia, atual);
  }
  return porDia;
};

// Total geral do período (centavos por linha), com filtro opcional de shopping
export const linhasDoTotal = async ({ inicio, fim }, shoppingId = null) => {
  const [linhas, vinculos] = await Promise.all([
    VendPagoFaturamentoDia.findAll({ where: { dia: { [Op.between]: [inicio, fim] } }, attributes: ["dia", "nome", "tid", "total"], raw: true }),
    vinculosDosNomes({ inicio, fim }),
  ]);
  if (!shoppingId) return linhas.filter((l) => linhaConta(l, vinculos));
  const maquinas = await Maquina.findAll({
    attributes: ["id"],
    include: [{ model: Loja, as: "loja", attributes: [], required: true, where: { shoppingId } }],
    raw: true,
  });
  const doShopping = new Set(maquinas.map((m) => m.id));
  const terminais = await VendPagoTerminal.findAll({ attributes: ["tid", "maquinaId"], raw: true });
  const tids = new Set(terminais.filter((t) => t.maquinaId && doShopping.has(t.maquinaId)).map((t) => t.tid));
  return linhas.filter((l) => {
    if (l.tid != null) return tids.has(l.tid);
    const v = vinculoDaLinha(l, vinculos);
    return Boolean(v?.maquinaId && doShopping.has(v.maquinaId));
  });
};
