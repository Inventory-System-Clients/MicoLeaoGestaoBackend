// Extrato bancário: leitura de OFX (1.x SGML e 2.x XML) e CSV, importação
// sem duplicar (FITID) e pareamento automático com os movimentos do
// sistema (mesmo valor, ±2 dias; lote pelo total).
import { Op } from "sequelize";
import { FinExtratoItem, FinImportacao, FinMovimento } from "../../models/financeiro.js";
import { centavos, erro, reaisDe } from "./titulos.js";
import { auditar } from "./auditoria.js";
import crypto from "node:crypto";

const tag = (bloco, nome) => {
  const m = bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i"));
  return m ? m[1].trim() : null;
};

const dataOfx = (v) => {
  const m = String(v || "").match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

export const lerOfx = (texto) => {
  const blocos = texto.split(/<STMTTRN>/i).slice(1);
  const itens = [];
  for (const bruto of blocos) {
    const bloco = bruto.split(/<\/STMTTRN>/i)[0];
    const valor = Number(String(tag(bloco, "TRNAMT") || "").replace(",", "."));
    const data = dataOfx(tag(bloco, "DTPOSTED"));
    if (!data || !Number.isFinite(valor)) continue;
    itens.push({
      fitid: tag(bloco, "FITID"),
      data,
      valor,
      descricao: [tag(bloco, "NAME"), tag(bloco, "MEMO")].filter(Boolean).join(" — ").slice(0, 250) || tag(bloco, "TRNTYPE"),
      documento: tag(bloco, "CHECKNUM") || tag(bloco, "REFNUM"),
    });
  }
  return itens;
};

// Número "1.234,56" / "-1234.56" / "1.234,56 D"
const numeroBr = (texto) => {
  let t = String(texto || "").trim().replace(/[R$\s]/g, "");
  let sinal = 1;
  if (/[dD]$/.test(t)) {
    sinal = -1;
    t = t.slice(0, -1);
  } else if (/[cC]$/.test(t)) t = t.slice(0, -1);
  if (/^\(.*\)$/.test(t)) {
    sinal = -1;
    t = t.slice(1, -1);
  }
  if (t.includes(",") && t.lastIndexOf(",") > t.lastIndexOf(".")) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n * sinal : null;
};

const dataBr = (texto) => {
  const t = String(texto || "").trim();
  let m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
};

/**
 * CSV com cabeçalho. Procura as colunas de data, descrição e valor (ou
 * crédito/débito). Separador ; , ou tab.
 */
export const lerCsv = (texto) => {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (linhas.length < 2) return [];
  const sep = [";", "\t", ","].map((s) => [s, linhas[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const partir = (l) => l.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
  const cab = partir(linhas[0]).map((c) => c.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase());
  const achar = (...nomes) => cab.findIndex((c) => nomes.some((n) => c.includes(n)));
  const iData = achar("data", "date");
  const iDesc = achar("descri", "historico", "lancamento", "memo");
  const iValor = achar("valor", "amount", "quantia");
  const iCred = achar("credito", "entrada");
  const iDeb = achar("debito", "saida");
  const iDoc = achar("documento", "doc", "fitid", "id");
  if (iData < 0 || (iValor < 0 && iCred < 0 && iDeb < 0)) {
    throw erro(400, "CSV sem as colunas esperadas: precisa de Data e Valor (ou Crédito/Débito).");
  }
  const itens = [];
  for (const linha of linhas.slice(1)) {
    const c = partir(linha);
    const data = dataBr(c[iData]);
    let valor = iValor >= 0 ? numeroBr(c[iValor]) : null;
    if (valor === null) {
      const cred = iCred >= 0 ? numeroBr(c[iCred]) || 0 : 0;
      const deb = iDeb >= 0 ? numeroBr(c[iDeb]) || 0 : 0;
      valor = cred - Math.abs(deb);
    }
    if (!data || !valor) continue;
    itens.push({
      fitid: iDoc >= 0 && c[iDoc] ? c[iDoc] : null,
      data,
      valor,
      descricao: (iDesc >= 0 ? c[iDesc] : "").slice(0, 250),
      documento: iDoc >= 0 ? c[iDoc] || null : null,
    });
  }
  return itens;
};

// Sem FITID (CSV), gera um a partir de data+valor+descrição+ordem
const fitidSintetico = (i, ordem) =>
  `csv:${crypto.createHash("sha1").update(`${i.data}|${i.valor}|${i.descricao}|${ordem}`).digest("hex").slice(0, 24)}`;

export const importarExtrato = async ({ req, transaction, contaId, nomeArquivo, conteudo }) => {
  const texto = String(conteudo || "");
  const ehOfx = /<OFX>|OFXHEADER|<STMTTRN>/i.test(texto);
  const itens = ehOfx ? lerOfx(texto) : lerCsv(texto);
  if (!itens.length) throw erro(400, "Nenhum lançamento encontrado no arquivo.");
  const contagem = new Map();
  const comFitid = itens.map((i) => {
    if (i.fitid) return i;
    const base = `${i.data}|${i.valor}|${i.descricao}`;
    const n = (contagem.get(base) || 0) + 1;
    contagem.set(base, n);
    return { ...i, fitid: fitidSintetico(i, n) };
  });
  const existentes = new Set(
    (await FinExtratoItem.findAll({ where: { contaId, fitid: comFitid.map((i) => i.fitid) }, attributes: ["fitid"], transaction })).map((e) => e.fitid),
  );
  const novos = comFitid.filter((i) => !existentes.has(i.fitid));
  const importacao = await FinImportacao.create(
    { contaId, arquivoNome: nomeArquivo || null, formato: ehOfx ? "OFX" : "CSV", quantidade: novos.length, duplicados: comFitid.length - novos.length, usuarioId: req?.usuario?.id || null },
    { transaction },
  );
  await FinExtratoItem.bulkCreate(
    novos.map((i) => ({ ...i, contaId, importacaoId: importacao.id, valor: reaisDe(centavos(i.valor)) })),
    { transaction },
  );
  await auditar({
    req,
    transaction,
    entidade: "importacao",
    entidadeId: importacao.id,
    acao: "CREATE",
    depois: importacao,
    descricao: `Extrato importado (${importacao.formato}): ${novos.length} novo(s), ${importacao.duplicados} repetido(s)`,
  });
  return { importacao, novos: novos.length, duplicados: comFitid.length - novos.length };
};

const distancia = (a, b) => Math.abs((new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 86400000);

/** Pareamento automático dos itens pendentes de uma conta. */
export const conciliarAutomatico = async ({ req, transaction, contaId, janelaDias = 2 }) => {
  const pendentes = await FinExtratoItem.findAll({ where: { contaId, status: "PENDENTE" }, transaction, order: [["data", "ASC"]] });
  if (!pendentes.length) return { conciliados: 0 };
  const datas = pendentes.map((p) => p.data).sort();
  const desde = new Date(`${datas[0]}T12:00:00Z`);
  desde.setUTCDate(desde.getUTCDate() - janelaDias - 1);
  const ate = new Date(`${datas[datas.length - 1]}T12:00:00Z`);
  ate.setUTCDate(ate.getUTCDate() + janelaDias + 1);
  const livres = await FinMovimento.findAll({
    where: { contaId, conciliado: false, data: { [Op.between]: [desde.toISOString().slice(0, 10), ate.toISOString().slice(0, 10)] } },
    transaction,
  });
  const usados = new Set();
  let conciliados = 0;
  for (const item of pendentes) {
    const alvo = centavos(Math.abs(item.valor));
    const tipo = Number(item.valor) >= 0 ? "CREDITO" : "DEBITO";
    // 1) um movimento com o mesmo valor
    const candidatos = livres
      .filter((m) => !usados.has(m.id) && m.tipo === tipo && centavos(m.valor) === alvo && distancia(m.data, item.data) <= janelaDias)
      .sort((a, b) => distancia(a.data, item.data) - distancia(b.data, item.data));
    let escolhidos = candidatos.length ? [candidatos[0]] : [];
    // 2) um lote inteiro (soma dos movimentos do mesmo lote)
    if (!escolhidos.length) {
      const lotes = new Map();
      for (const m of livres) {
        if (!m.loteId || usados.has(m.id) || m.tipo !== tipo || distancia(m.data, item.data) > janelaDias) continue;
        if (!lotes.has(m.loteId)) lotes.set(m.loteId, []);
        lotes.get(m.loteId).push(m);
      }
      for (const grupo of lotes.values()) {
        if (grupo.reduce((s, m) => s + centavos(m.valor), 0) === alvo) {
          escolhidos = grupo;
          break;
        }
      }
    }
    if (!escolhidos.length) continue;
    for (const m of escolhidos) {
      usados.add(m.id);
      await m.update({ conciliado: true, conciliadoEm: new Date(), extratoItemId: item.id }, { transaction });
    }
    await item.update({ status: "CONCILIADO", movimentoId: escolhidos[0].id }, { transaction });
    conciliados += 1;
  }
  if (conciliados) {
    await auditar({ req, transaction, entidade: "conciliacao", entidadeId: contaId, acao: "UPDATE", descricao: `Conciliação automática: ${conciliados} item(ns) do extrato` });
  }
  return { conciliados };
};

/** Liga um item do extrato a um ou mais movimentos escolhidos à mão. */
export const conciliarManual = async ({ req, transaction, itemId, movimentoIds }) => {
  const item = await FinExtratoItem.findByPk(itemId, { transaction });
  if (!item) throw erro(404, "Item do extrato não encontrado.");
  if (item.status === "CONCILIADO") throw erro(400, "Esse item já está conciliado.");
  const movimentos = await FinMovimento.findAll({ where: { id: movimentoIds || [], contaId: item.contaId }, transaction });
  if (!movimentos.length) throw erro(400, "Escolha ao menos um movimento da mesma conta.");
  const soma = movimentos.reduce((s, m) => s + (m.tipo === "CREDITO" ? 1 : -1) * centavos(m.valor), 0);
  if (soma !== centavos(item.valor)) {
    throw erro(400, `Os movimentos somam ${reaisDe(soma).toFixed(2)} e o extrato diz ${Number(item.valor).toFixed(2)}.`);
  }
  for (const m of movimentos) {
    if (m.conciliado) throw erro(400, "Um dos movimentos já está conciliado com outro item.");
    await m.update({ conciliado: true, conciliadoEm: new Date(), extratoItemId: item.id }, { transaction });
  }
  await item.update({ status: "CONCILIADO", movimentoId: movimentos[0].id }, { transaction });
  await auditar({ req, transaction, entidade: "conciliacao", entidadeId: item.id, acao: "UPDATE", descricao: `Conciliado à mão: ${item.descricao || ""} (${Number(item.valor).toFixed(2)})` });
  return item;
};

/** Desfaz a conciliação de um item. */
export const desconciliarItem = async ({ req, transaction, itemId }) => {
  const item = await FinExtratoItem.findByPk(itemId, { transaction });
  if (!item) throw erro(404, "Item do extrato não encontrado.");
  await FinMovimento.update({ conciliado: false, conciliadoEm: null, extratoItemId: null }, { where: { extratoItemId: item.id }, transaction });
  await item.update({ status: "PENDENTE", movimentoId: null }, { transaction });
  await auditar({ req, transaction, entidade: "conciliacao", entidadeId: item.id, acao: "UPDATE", descricao: `Conciliação desfeita: ${item.descricao || ""}` });
  return item;
};
