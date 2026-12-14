// Motor de títulos (contas a pagar/receber), baixas e movimentos bancários.
// Toda função recebe a transação aberta pelo controller: grava auditoria,
// altera os registros, recalcula status/saldo e só então o controller
// faz o COMMIT (tudo ou nada).
import { Op } from "sequelize";
import { ContaPagar } from "../../models/index.js";
import {
  FinBaixa,
  FinConta,
  FinExtratoItem,
  FinMovimento,
  FinRateio,
} from "../../models/financeiro.js";
import { auditar, fotoDe } from "./auditoria.js";

export const centavos = (v) => Math.round(Number(v || 0) * 100);
export const reaisDe = (c) => Math.round(c) / 100;
export const dinheiro = (v) => reaisDe(centavos(v));

export class ErroFinanceiro extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}
export const erro = (status, mensagem) => new ErroFinanceiro(status, mensagem);

// Valor do título em R$ (compra em dólar usa o valor convertido)
export const valorDoTitulo = (t) => {
  if (t.moeda === "USD") {
    if (t.valorBrl !== null && t.valorBrl !== undefined) return dinheiro(t.valorBrl);
    if (t.cotacaoDolar) return dinheiro(Number(t.valor) * Number(t.cotacaoDolar));
  }
  return dinheiro(t.valor);
};

export const saldoDoTitulo = (t) => reaisDe(centavos(valorDoTitulo(t)) - centavos(t.valorBaixado));

// valor líquido da baixa (o que de fato sai/entra na conta)
export const calcularLiquido = (tipo, { valorPrincipal, juros, multa, desconto, taxas }) => {
  const base = centavos(valorPrincipal) + centavos(juros) + centavos(multa) - centavos(desconto);
  return reaisDe(tipo === "RECEBER" ? base - centavos(taxas) : base + centavos(taxas));
};

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const validarData = (valor, nome) => {
  if (!valor || !DATA_RE.test(String(valor).slice(0, 10))) throw erro(400, `Informe ${nome} (AAAA-MM-DD).`);
  return String(valor).slice(0, 10);
};

// Recalcula valor baixado e status a partir das baixas
export const recalcularTitulo = async (tituloId, transaction) => {
  const titulo = await ContaPagar.findByPk(tituloId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!titulo) return null;
  const baixas = await FinBaixa.findAll({ where: { contaPagarId: tituloId }, transaction, order: [["dataPagamento", "ASC"]] });
  const baixado = baixas.reduce((s, b) => s + centavos(b.valorPrincipal), 0);
  const total = centavos(valorDoTitulo(titulo));
  let status = "PENDENTE";
  if (baixado > 0) status = baixado >= total ? "PAGA" : "PARCIAL";
  const ultima = baixas[baixas.length - 1];
  await titulo.update(
    {
      valorBaixado: reaisDe(baixado),
      status,
      pagoEm: status === "PAGA" ? new Date(`${ultima.dataPagamento}T12:00:00-03:00`) : null,
      pagoPorId: status === "PAGA" ? ultima.usuarioId || titulo.pagoPorId : null,
    },
    { transaction, hooks: false },
  );
  return titulo;
};

const descricaoMovimento = (titulo) => {
  const parcela = titulo.totalParcelas > 1 ? ` (${titulo.numeroParcela}/${titulo.totalParcelas})` : "";
  return `${titulo.tipo === "RECEBER" ? "Recebimento" : "Pagamento"}: ${titulo.descricao || "título"}${parcela}`.slice(0, 250);
};

// Solta a conciliação de um movimento (quando ele muda ou some)
const desconciliar = async (movimento, transaction) => {
  if (movimento.extratoItemId) {
    await FinExtratoItem.update(
      { status: "PENDENTE", movimentoId: null },
      { where: { id: movimento.extratoItemId }, transaction },
    );
  }
};

// Cria/atualiza/remove o movimento bancário espelho da baixa
const sincronizarMovimentoDaBaixa = async (baixa, titulo, transaction, usuarioId) => {
  const existente = await FinMovimento.findOne({ where: { baixaId: baixa.id }, transaction });
  if (!baixa.contaId) {
    if (existente) {
      await desconciliar(existente, transaction);
      await existente.destroy({ transaction });
    }
    return null;
  }
  const dados = {
    contaId: baixa.contaId,
    baixaId: baixa.id,
    loteId: baixa.loteId || null,
    origem: "BAIXA",
    data: baixa.dataPagamento,
    tipo: titulo.tipo === "RECEBER" ? "CREDITO" : "DEBITO",
    valor: dinheiro(baixa.valorLiquido),
    descricao: descricaoMovimento(titulo),
    categoriaId: titulo.categoriaId || null,
    lojaId: titulo.lojaId || null,
    documento: titulo.numeroDocumento || null,
    usuarioId: usuarioId || baixa.usuarioId || null,
  };
  if (!existente) return FinMovimento.create(dados, { transaction });
  const mudouDinheiro =
    existente.contaId !== dados.contaId ||
    existente.data !== dados.data ||
    centavos(existente.valor) !== centavos(dados.valor) ||
    existente.tipo !== dados.tipo;
  if (mudouDinheiro && existente.conciliado) {
    await desconciliar(existente, transaction);
    Object.assign(dados, { conciliado: false, conciliadoEm: null, extratoItemId: null });
  }
  await existente.update(dados, { transaction });
  return existente;
};

const normalizarBaixa = (titulo, dados) => {
  const valorPrincipal = dinheiro(dados.valorPrincipal);
  if (!(valorPrincipal > 0)) throw erro(400, "Informe o valor da baixa.");
  const partes = {
    valorPrincipal,
    juros: dinheiro(dados.juros),
    multa: dinheiro(dados.multa),
    desconto: dinheiro(dados.desconto),
    taxas: dinheiro(dados.taxas),
  };
  for (const [k, v] of Object.entries(partes)) if (v < 0) throw erro(400, `O campo ${k} não pode ser negativo.`);
  return {
    ...partes,
    valorLiquido: calcularLiquido(titulo.tipo, partes),
    dataPagamento: validarData(dados.dataPagamento, "a data do pagamento"),
    contaId: dados.contaId || null,
    formaPagamento: dados.formaPagamento || titulo.formaPagamento || null,
    observacao: dados.observacao || null,
  };
};

const conferirConta = async (contaId, transaction) => {
  if (!contaId) return;
  const conta = await FinConta.findByPk(contaId, { transaction });
  if (!conta) throw erro(400, "Conta financeira não encontrada.");
};

/** Dá baixa (total ou parcial) num título. */
export const criarBaixa = async ({ req, transaction, tituloId, dados, loteId = null, permitirExcedente = false }) => {
  const titulo = await ContaPagar.findByPk(tituloId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!titulo) throw erro(404, "Título não encontrado.");
  const valores = normalizarBaixa(titulo, dados);
  await conferirConta(valores.contaId, transaction);
  const saldo = centavos(saldoDoTitulo(titulo));
  if (!permitirExcedente && centavos(valores.valorPrincipal) > saldo) {
    throw erro(400, `O valor (${valores.valorPrincipal.toFixed(2)}) passa do saldo em aberto (${reaisDe(saldo).toFixed(2)}). Use juros/multa para a diferença.`);
  }
  const baixa = await FinBaixa.create(
    { ...valores, contaPagarId: titulo.id, loteId, usuarioId: req?.usuario?.id || null },
    { transaction },
  );
  const movimento = await sincronizarMovimentoDaBaixa(baixa, titulo, transaction, req?.usuario?.id);
  await recalcularTitulo(titulo.id, transaction);
  await auditar({
    req,
    transaction,
    entidade: "baixa",
    entidadeId: baixa.id,
    acao: "CREATE",
    depois: { ...fotoDe(baixa), movimento: fotoDe(movimento) },
    descricao: `Baixa de ${valores.valorPrincipal.toFixed(2)} em "${titulo.descricao}"`,
  });
  return baixa;
};

/** Edita uma baixa: desfaz o impacto antigo e aplica o novo (mesma transação). */
export const editarBaixa = async ({ req, transaction, baixaId, dados }) => {
  const baixa = await FinBaixa.findByPk(baixaId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!baixa) throw erro(404, "Baixa não encontrada.");
  const titulo = await ContaPagar.findByPk(baixa.contaPagarId, { transaction });
  const antes = { ...fotoDe(baixa), movimento: fotoDe(await FinMovimento.findOne({ where: { baixaId }, transaction })) };
  const valores = normalizarBaixa(titulo, { ...fotoDe(baixa), ...dados });
  await conferirConta(valores.contaId, transaction);
  const saldoSemEla = centavos(saldoDoTitulo(titulo)) + centavos(baixa.valorPrincipal);
  if (centavos(valores.valorPrincipal) > saldoSemEla) {
    throw erro(400, `O valor passa do saldo em aberto do título (${reaisDe(saldoSemEla).toFixed(2)}).`);
  }
  await baixa.update(valores, { transaction });
  const movimento = await sincronizarMovimentoDaBaixa(baixa, titulo, transaction, req?.usuario?.id);
  await recalcularTitulo(titulo.id, transaction);
  await auditar({
    req,
    transaction,
    entidade: "baixa",
    entidadeId: baixa.id,
    acao: "UPDATE",
    antes,
    depois: { ...fotoDe(baixa), movimento: fotoDe(movimento) },
    descricao: `Baixa editada em "${titulo.descricao}"`,
  });
  return baixa;
};

/** Exclui (estorna) uma baixa: some o movimento e o título volta a ficar em aberto. */
export const excluirBaixa = async ({ req, transaction, baixaId, auditarExclusao = true }) => {
  const baixa = await FinBaixa.findByPk(baixaId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!baixa) throw erro(404, "Baixa não encontrada.");
  const movimento = await FinMovimento.findOne({ where: { baixaId }, transaction });
  const antes = { ...fotoDe(baixa), movimento: fotoDe(movimento) };
  if (movimento) {
    await desconciliar(movimento, transaction);
    await movimento.destroy({ transaction });
  }
  await baixa.destroy({ transaction });
  const titulo = await recalcularTitulo(baixa.contaPagarId, transaction);
  if (auditarExclusao) {
    await auditar({
      req,
      transaction,
      entidade: "baixa",
      entidadeId: baixa.id,
      acao: "DELETE",
      antes,
      descricao: `Baixa estornada em "${titulo?.descricao || ""}"`,
    });
  }
  return antes;
};

// Foto completa do título com tudo que pende dele (para auditoria/lixeira)
export const fotoCompletaDoTitulo = async (tituloId, transaction) => {
  const titulo = await ContaPagar.findByPk(tituloId, { transaction });
  if (!titulo) return null;
  const rateios = await FinRateio.findAll({ where: { contaPagarId: tituloId }, transaction });
  const baixas = await FinBaixa.findAll({ where: { contaPagarId: tituloId }, transaction });
  const movimentos = baixas.length
    ? await FinMovimento.findAll({ where: { baixaId: { [Op.in]: baixas.map((b) => b.id) } }, transaction })
    : [];
  return {
    ...fotoDe(titulo),
    rateios: rateios.map(fotoDe),
    baixas: baixas.map(fotoDe),
    movimentos: movimentos.map(fotoDe),
  };
};

/** Exclui o título em cascata: estorna as baixas (saldo volta) e apaga rateios. */
export const excluirTitulo = async ({ req, transaction, tituloId }) => {
  const foto = await fotoCompletaDoTitulo(tituloId, transaction);
  if (!foto) throw erro(404, "Título não encontrado.");
  for (const m of foto.movimentos) {
    const mov = await FinMovimento.findByPk(m.id, { transaction });
    if (mov) {
      await desconciliar(mov, transaction);
      await mov.destroy({ transaction });
    }
  }
  await FinBaixa.destroy({ where: { contaPagarId: tituloId }, transaction });
  await FinRateio.destroy({ where: { contaPagarId: tituloId }, transaction });
  await ContaPagar.destroy({ where: { id: tituloId }, transaction });
  // Veio de uma solicitação ao Financeiro: ela volta para "aguardando"
  if (foto.origemSistema === "SOLICITACAO") {
    const { devolverSolicitacao } = await import("../../controllers/financeiroSolicitacoesController.js");
    await devolverSolicitacao(foto.origemId, transaction);
  }
  await auditar({
    req,
    transaction,
    entidade: "titulo",
    entidadeId: tituloId,
    acao: "DELETE",
    antes: foto,
    descricao: `Título excluído: "${foto.descricao}"${foto.baixas.length ? ` (com ${foto.baixas.length} baixa(s) estornada(s))` : ""}`,
  });
  return foto;
};

/** Grava o rateio (substitui o anterior). Soma tem que fechar com o valor do título. */
export const salvarRateios = async ({ transaction, titulo, rateios }) => {
  await FinRateio.destroy({ where: { contaPagarId: titulo.id }, transaction });
  const lista = (Array.isArray(rateios) ? rateios : []).filter((r) => r && (r.categoriaId || r.centroCustoId || r.lojaId));
  if (!lista.length) return [];
  const total = centavos(valorDoTitulo(titulo));
  const linhas = lista.map((r) => {
    let valor = r.valor !== undefined && r.valor !== null && r.valor !== "" ? centavos(r.valor) : null;
    const percentual = r.percentual !== undefined && r.percentual !== null && r.percentual !== "" ? Number(r.percentual) : null;
    if (valor === null && percentual !== null) valor = Math.round((total * percentual) / 100);
    if (valor === null) throw erro(400, "Cada linha do rateio precisa de valor ou percentual.");
    return { ...r, valorC: valor };
  });
  const soma = linhas.reduce((s, l) => s + l.valorC, 0);
  if (Math.abs(soma - total) > linhas.length) {
    throw erro(400, `O rateio soma ${reaisDe(soma).toFixed(2)}, mas o título vale ${reaisDe(total).toFixed(2)}.`);
  }
  // Acerta o arredondamento na última linha
  linhas[linhas.length - 1].valorC += total - soma;
  return FinRateio.bulkCreate(
    linhas.map((l) => ({
      contaPagarId: titulo.id,
      categoriaId: l.categoriaId || null,
      centroCustoId: l.centroCustoId || null,
      lojaId: l.lojaId || null,
      valor: reaisDe(l.valorC),
      percentual: total ? Number(((l.valorC / total) * 100).toFixed(4)) : 0,
    })),
    { transaction },
  );
};

/**
 * Contas antigas marcadas como PAGA (antes do Financeiro) ganham uma baixa
 * "histórica" sem conta bancária (não mexe em saldo de banco). Idempotente.
 */
export const migrarContasPagasAntigas = async (sequelize) => {
  const [linhas] = await sequelize.query(`
    SELECT c.id FROM contas_pagar c
    WHERE c.status = 'PAGA'
      AND NOT EXISTS (SELECT 1 FROM fin_baixas b WHERE b.conta_pagar_id = c.id)
  `);
  if (!linhas.length) return 0;
  for (const { id } of linhas) {
    const t = await sequelize.transaction();
    try {
      const titulo = await ContaPagar.findByPk(id, { transaction: t });
      const valor = valorDoTitulo(titulo);
      const data = titulo.pagoEm
        ? new Date(new Date(titulo.pagoEm).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10)
        : String(titulo.vencimento).slice(0, 10);
      await FinBaixa.create(
        {
          contaPagarId: id,
          contaId: null,
          dataPagamento: data,
          valorPrincipal: valor,
          valorLiquido: valor,
          formaPagamento: titulo.formaPagamento,
          observacao: "Baixa histórica (conta paga antes do Financeiro)",
          usuarioId: titulo.pagoPorId,
        },
        { transaction: t },
      );
      await titulo.update({ valorBaixado: valor }, { transaction: t, hooks: false });
      await t.commit();
    } catch (e) {
      await t.rollback();
      console.error("Financeiro: falha ao migrar conta paga", id, e.message);
    }
  }
  console.log(`✅ Financeiro: ${linhas.length} conta(s) já paga(s) ganharam baixa histórica`);
  return linhas.length;
};
