// Solicitações ao Financeiro (14/12/2026, ver PLANO_SOLICITACOES.md).
// Duas origens, mostradas juntas:
//   COMPRA     -> SugestaoCompra (pedido de compra, que já existia)
//   FINANCEIRA -> SolicitacaoFinanceira (reembolso, adiantamento, boleto)
// Qualquer funcionário pede (solicitacoes.pedir); o Financeiro aprova ou
// recusa (financeiro.solicitacoes). Aprovar cria um título a pagar com
// origem_sistema "SOLICITACAO" e origem_id "<ORIGEM>:<id>" (índice único:
// um título por solicitação).
import { Op } from "sequelize";
import {
  Compra,
  ContaPagar,
  Insumo,
  Loja,
  Peca,
  Produto,
  SolicitacaoFinanceira,
  SugestaoCompra,
  SugestaoCompraItem,
  Usuario,
} from "../models/index.js";
import { FinCategoria } from "../models/financeiro.js";
import { TIPOS_SOLICITACAO } from "../models/SolicitacaoFinanceira.js";
import { auditar } from "../services/financeiro/auditoria.js";
import { criarBaixa, dinheiro, erro, fotoCompletaDoTitulo, validarData } from "../services/financeiro/titulos.js";
import { hojeBrt } from "../services/financeiro/relatorios.js";
import { camposTitulo, emTransacao, leitura, validarTitulo } from "./financeiroController.js";
import { criarSugestaoCompra } from "./sugestaoCompraController.js";

const ORIGENS = ["COMPRA", "FINANCEIRA"];
const TIPOS_ITEM = ["PRODUTO", "INSUMO", "PECA", "OUTRO"];
const NOME_TIPO = { COMPRA: "Compra", REEMBOLSO: "Reembolso", ADIANTAMENTO: "Adiantamento", BOLETO: "Boleto/conta" };
const LINK_CLOUDINARY = /^https:\/\/res\.cloudinary\.com\//i;

const usuarioAttrs = ["id", "nome"];
const incluirCompra = [
  { model: Usuario, as: "criadoPor", attributes: usuarioAttrs },
  { model: Usuario, as: "respondidoPor", attributes: usuarioAttrs },
  { model: Compra, as: "compraGerada", attributes: ["id", "status", "numeroPedido"] },
  { model: ContaPagar, as: "contaGerada", attributes: ["id", "status", "valor", "valorBaixado", "vencimento"] },
  {
    model: SugestaoCompraItem,
    as: "itens",
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
  },
];
const incluirFinanceira = [
  { model: Usuario, as: "criadoPor", attributes: usuarioAttrs },
  { model: Usuario, as: "respondidoPor", attributes: usuarioAttrs },
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
  { model: ContaPagar, as: "titulo", attributes: ["id", "status", "valor", "valorBaixado", "vencimento"] },
];

const quantidadeTexto = (i) => `${Number(i.quantidade).toLocaleString("pt-BR")}${i.unidade ? ` ${i.unidade}` : ""} ${i.nomeItem}`;

// Formato único para as telas
const daCompra = (s) => {
  const p = s.get({ plain: true });
  const lojas = [...new Map((p.itens || []).filter((i) => i.loja).map((i) => [i.loja.id, i.loja])).values()];
  return {
    origem: "COMPRA",
    id: p.id,
    tipo: "COMPRA",
    status: p.status === "ACEITA" ? "APROVADA" : p.status,
    descricao: (p.itens || []).map(quantidadeTexto).join(", "),
    observacao: p.observacao,
    valor: null,
    itens: p.itens || [],
    loja: lojas.length === 1 ? lojas[0] : null,
    lojas,
    anexos: [],
    criadoPor: p.criadoPor,
    criadoEm: p.createdAt,
    respondidoPor: p.respondidoPor,
    respondidoEm: p.respondidoEm,
    resposta: p.resposta,
    destino: p.compraGeradaId ? "COMPRAS" : p.contaPagarGeradaId ? "CONTA" : null,
    compra: p.compraGerada || null,
    titulo: p.contaGerada || null,
  };
};

const daFinanceira = (s) => {
  const p = s.get({ plain: true });
  return {
    origem: "FINANCEIRA",
    id: p.id,
    tipo: p.tipo,
    status: p.status,
    descricao: p.descricao,
    valor: Number(p.valor),
    dataDespesa: p.dataDespesa,
    vencimento: p.vencimento,
    codigoBarras: p.codigoBarras,
    favorecidoNome: p.favorecidoNome,
    chavePix: p.chavePix,
    loja: p.loja,
    lojas: p.loja ? [p.loja] : [],
    anexos: p.anexos || [],
    criadoPor: p.criadoPor,
    criadoEm: p.createdAt,
    respondidoPor: p.respondidoPor,
    respondidoEm: p.respondidoEm,
    resposta: p.resposta,
    destino: p.contaPagarId ? "CONTA" : null,
    titulo: p.titulo || null,
  };
};

const listar = async ({ whereCompra = {}, whereFinanceira = {}, limite = 300 }) => {
  const [compras, financeiras] = await Promise.all([
    SugestaoCompra.findAll({ where: whereCompra, include: incluirCompra, order: [["createdAt", "DESC"]], limit: limite }),
    SolicitacaoFinanceira.findAll({ where: whereFinanceira, include: incluirFinanceira, order: [["createdAt", "DESC"]], limit: limite }),
  ]);
  return [...compras.map(daCompra), ...financeiras.map(daFinanceira)].sort((a, b) => new Date(b.criadoEm) - new Date(a.criadoEm));
};

const buscar = async (origem, id, transaction) => {
  if (!ORIGENS.includes(origem)) throw erro(400, "Origem inválida.");
  const Model = origem === "COMPRA" ? SugestaoCompra : SolicitacaoFinanceira;
  // Trava a linha (sem os includes) e depois carrega tudo
  if (transaction) {
    const travada = await Model.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!travada) throw erro(404, "Solicitação não encontrada.");
  }
  const s = await Model.findByPk(id, { include: origem === "COMPRA" ? incluirCompra : incluirFinanceira, transaction });
  if (!s) throw erro(404, "Solicitação não encontrada.");
  return s;
};

const validarAnexos = (anexos) => {
  if (anexos === undefined || anexos === null) return [];
  if (!Array.isArray(anexos)) throw erro(400, "Anexos inválidos.");
  return anexos.slice(0, 10).map((a) => {
    const url = String(a?.url || "").trim();
    if (!LINK_CLOUDINARY.test(url)) throw erro(400, "Anexo inválido: envie a foto ou o PDF pelo botão.");
    return { url, nome: String(a?.nome || "").slice(0, 120) || null };
  });
};

const textoOuNull = (v, max) => {
  const t = String(v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

// ============================================================ funcionário

// GET /api/solicitacoes/minhas
export const minhas = leitura("listar suas solicitações", async (req) =>
  listar({ whereCompra: { criadoPorId: req.usuario.id }, whereFinanceira: { criadoPorId: req.usuario.id }, limite: 200 }),
);

// GET /api/solicitacoes/opcoes — lojas e itens do catálogo (só nome)
export const opcoesPedido = leitura("carregar opções", async () => {
  const [lojas, pecas, produtos, insumos] = await Promise.all([
    Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome"], order: [["nome", "ASC"]] }),
    Peca.findAll({ attributes: ["id", "nome", "codigo", "unidade"], order: [["nome", "ASC"]] }),
    Produto.findAll({ attributes: ["id", "nome", "codigo"], order: [["nome", "ASC"]] }),
    Insumo.findAll({ attributes: ["id", "nome", "unidade"], order: [["nome", "ASC"]] }),
  ]);
  return { lojas, pecas, produtos, insumos };
});

// POST /api/solicitacoes — reembolso, adiantamento ou boleto
export const criarSolicitacao = emTransacao("enviar a solicitação", async (req, transaction, res) => {
  const b = req.body || {};
  const tipo = String(b.tipo || "").toUpperCase();
  if (!TIPOS_SOLICITACAO.includes(tipo)) throw erro(400, "Escolha o tipo da solicitação.");
  const descricao = textoOuNull(b.descricao, 2000);
  if (!descricao) throw erro(400, tipo === "ADIANTAMENTO" ? "Conte o motivo do adiantamento." : "Descreva a despesa.");
  const valor = dinheiro(b.valor);
  if (!(valor > 0)) throw erro(400, "Informe o valor.");
  const anexos = validarAnexos(b.anexos);
  const dados = {
    tipo,
    descricao,
    valor,
    anexos,
    lojaId: b.lojaId || null,
    chavePix: tipo === "BOLETO" ? null : textoOuNull(b.chavePix, 150),
    criadoPorId: req.usuario.id,
  };
  if (tipo === "REEMBOLSO") {
    dados.dataDespesa = validarData(b.dataDespesa || hojeBrt(), "a data da despesa");
    if (!anexos.length) throw erro(400, "Mande a foto do comprovante (nota ou recibo).");
  }
  if (tipo === "BOLETO") {
    dados.vencimento = validarData(b.vencimento, "o vencimento");
    dados.codigoBarras = textoOuNull(b.codigoBarras, 80);
    dados.favorecidoNome = textoOuNull(b.favorecidoNome, 150);
    if (!dados.favorecidoNome) throw erro(400, "Informe quem está cobrando.");
    if (!anexos.length && !dados.codigoBarras) throw erro(400, "Mande a foto do boleto ou digite o código de barras.");
  }
  if (dados.lojaId && !(await Loja.findByPk(dados.lojaId, { attributes: ["id"], transaction }))) throw erro(400, "Loja não encontrada.");
  const s = await SolicitacaoFinanceira.create(dados, { transaction });
  res.locals.entityId = s.id;
  res.status(201);
  return { id: s.id };
});

// POST /api/solicitacoes/compra — pedido de compra (vira SugestaoCompra)
export const criarPedidoCompra = (req, res) => {
  const itens = Array.isArray(req.body?.itens) ? req.body.itens : [];
  const invalido = itens.find((i) => i.tipoItem && !TIPOS_ITEM.includes(i.tipoItem));
  if (invalido) return res.status(400).json({ error: "Tipo de item inválido." });
  // Item "Outros" (limpeza, escritório...) não liga com o catálogo
  req.body.itens = itens.map((i) =>
    i.tipoItem === "OUTRO" ? { ...i, produtoId: null, insumoId: null, pecaId: null, itemNovo: true } : i,
  );
  return criarSugestaoCompra(req, res);
};

// DELETE /api/solicitacoes/minhas/:origem/:id — cancela a sua, enquanto aguarda
export const cancelarMinha = emTransacao("cancelar a solicitação", async (req, transaction) => {
  const origem = String(req.params.origem).toUpperCase();
  const s = await buscar(origem, req.params.id, transaction);
  if (s.criadoPorId !== req.usuario.id) throw erro(403, "Só quem pediu pode cancelar.");
  if (s.status !== "PENDENTE") throw erro(400, "O Financeiro já respondeu: não dá mais para cancelar.");
  if (origem === "COMPRA") await SugestaoCompraItem.destroy({ where: { sugestaoCompraId: s.id }, transaction });
  await s.destroy({ transaction });
  return { ok: true };
});

// ============================================================ financeiro

// GET /api/financeiro/solicitacoes?situacao=PENDENTE|RESPONDIDAS|TODAS
export const listarNoFinanceiro = leitura("listar solicitações", async (req) => {
  const situacao = String(req.query.situacao || "PENDENTE").toUpperCase();
  if (situacao === "PENDENTE") return listar({ whereCompra: { status: "PENDENTE" }, whereFinanceira: { status: "PENDENTE" }, limite: 1000 });
  if (situacao === "RESPONDIDAS") {
    return listar({
      whereCompra: { status: { [Op.in]: ["ACEITA", "RECUSADA"] } },
      whereFinanceira: { status: { [Op.in]: ["APROVADA", "RECUSADA"] } },
      limite: 400,
    });
  }
  return listar({ limite: 400 });
});

// GET /api/financeiro/solicitacoes/contagem — para o número no menu
export const contagem = leitura("contar solicitações", async () => {
  const [compras, financeiras] = await Promise.all([
    SugestaoCompra.count({ where: { status: "PENDENTE" } }),
    SolicitacaoFinanceira.count({ where: { status: "PENDENTE" } }),
  ]);
  return { pendentes: compras + financeiras };
});

const categoriaPorChave = async (chave, transaction) =>
  chave ? FinCategoria.findOne({ where: { chaveSistema: `sistema:${chave}` }, transaction }) : null;

// Categoria sugerida (o Financeiro pode trocar na aprovação)
const chaveSugerida = (item) => {
  if (item.tipo === "ADIANTAMENTO") return "adiantamento";
  if (item.tipo === "REEMBOLSO") return "outras_despesas";
  if (item.tipo === "COMPRA") {
    const tipos = new Set((item.itens || []).map((i) => i.tipoItem));
    if (tipos.size === 1 && tipos.has("PECA")) return "compra_peca";
    if (tipos.size === 1 && tipos.has("INSUMO")) return "compra_insumo";
    if (tipos.size === 1 && tipos.has("PRODUTO")) return "compra_estoque";
    return "outras_despesas";
  }
  return null;
};

// GET /api/financeiro/solicitacoes/:origem/:id — detalhe + sugestão do título
export const detalhe = leitura("abrir a solicitação", async (req) => {
  const origem = String(req.params.origem).toUpperCase();
  const s = await buscar(origem, req.params.id);
  const item = origem === "COMPRA" ? daCompra(s) : daFinanceira(s);
  const cat = await categoriaPorChave(chaveSugerida(item));
  return { ...item, sugestao: { categoriaId: cat?.id || null, descricao: descricaoDoTitulo(item) } };
});

const descricaoDoTitulo = (item) => {
  const quem = item.criadoPor?.nome || "funcionário";
  const curto = (t) => (t.length > 120 ? `${t.slice(0, 117)}...` : t);
  if (item.tipo === "COMPRA") return curto(`Compra (pedido de ${quem}): ${item.descricao}`);
  if (item.tipo === "REEMBOLSO") return curto(`Reembolso · ${quem}: ${item.descricao}`);
  if (item.tipo === "ADIANTAMENTO") return curto(`Adiantamento · ${quem}`);
  return curto(`${item.favorecidoNome || "Boleto"}: ${item.descricao}`);
};

// POST /api/financeiro/solicitacoes/:origem/:id/aprovar
// body: dados do título (valor, vencimento, categoriaId, fornecedorId,
// formaPagamento, lojaId, contaPrevistaId, centroCustoId, empresaId,
// descricao, observacao) + pagarAgora { contaId, dataPagamento } + recado
export const aprovar = emTransacao("aprovar a solicitação", async (req, transaction) => {
  const origem = String(req.params.origem).toUpperCase();
  const s = await buscar(origem, req.params.id, transaction);
  if (s.status !== "PENDENTE") throw erro(400, "Essa solicitação já foi respondida.");
  const item = origem === "COMPRA" ? daCompra(s) : daFinanceira(s);
  const b = req.body || {};

  const notas = [];
  if (item.tipo === "COMPRA" && item.observacao) notas.push(item.observacao);
  if (item.tipo !== "COMPRA" && item.tipo !== "ADIANTAMENTO") notas.push(item.descricao);
  if (item.tipo === "ADIANTAMENTO") notas.push(`Motivo: ${item.descricao}`);
  if (item.chavePix) notas.push(`Pix: ${item.chavePix}`);
  item.anexos.forEach((a, i) => notas.push(`Anexo ${i + 1}: ${a.url}`));
  if (b.observacao) notas.push(String(b.observacao));

  const base = camposTitulo({
    tipo: "PAGAR",
    empresaId: b.empresaId,
    fornecedorId: b.fornecedorId,
    descricao: b.descricao || descricaoDoTitulo(item),
    vencimento: b.vencimento || item.vencimento || hojeBrt(),
    dataCompetencia: b.dataCompetencia || item.dataDespesa || null,
    valor: b.valor ?? item.valor,
    formaPagamento: b.formaPagamento || (item.tipo === "BOLETO" ? "BOLETO" : "PIX"),
    categoriaId: b.categoriaId,
    centroCustoId: b.centroCustoId,
    lojaId: b.lojaId === undefined ? item.loja?.id : b.lojaId,
    contaPrevistaId: b.contaPrevistaId,
    codigoBarras: b.codigoBarras || item.codigoBarras,
    observacao: notas.join("\n") || null,
  });
  await validarTitulo(base, transaction);

  const titulo = await ContaPagar.create(
    {
      ...base,
      origem: "AVULSO",
      origemSistema: "SOLICITACAO",
      origemId: `${origem}:${s.id}`,
      moeda: "BRL",
      dataEmissao: hojeBrt(),
      favorecidoUsuarioId: ["REEMBOLSO", "ADIANTAMENTO"].includes(item.tipo) ? s.criadoPorId : null,
      status: "PENDENTE",
      criadoPorId: req.usuario.id,
    },
    { transaction },
  );
  await auditar({
    req,
    transaction,
    entidade: "titulo",
    entidadeId: titulo.id,
    acao: "CREATE",
    depois: await fotoCompletaDoTitulo(titulo.id, transaction),
    descricao: `Título criado da solicitação (${NOME_TIPO[item.tipo]}) de ${item.criadoPor?.nome || "funcionário"}: "${titulo.descricao}"`,
  });
  if (b.pagarAgora) {
    const p = b.pagarAgora;
    await criarBaixa({
      req,
      transaction,
      tituloId: titulo.id,
      dados: { valorPrincipal: titulo.valor, contaId: p.contaId || null, dataPagamento: p.dataPagamento || hojeBrt(), formaPagamento: titulo.formaPagamento },
    });
  }

  const resposta = { respondidoPorId: req.usuario.id, respondidoEm: new Date(), resposta: textoOuNull(b.recado, 1000) };
  if (origem === "COMPRA") await s.update({ ...resposta, status: "ACEITA", contaPagarGeradaId: titulo.id }, { transaction });
  else await s.update({ ...resposta, status: "APROVADA", contaPagarId: titulo.id }, { transaction });
  return { ok: true, tituloId: titulo.id };
});

// POST /api/financeiro/solicitacoes/:origem/:id/recusar  { resposta }
export const recusar = emTransacao("recusar a solicitação", async (req, transaction) => {
  const origem = String(req.params.origem).toUpperCase();
  const s = await buscar(origem, req.params.id, transaction);
  if (s.status !== "PENDENTE") throw erro(400, "Essa solicitação já foi respondida.");
  const resposta = textoOuNull(req.body?.resposta, 1000);
  if (!resposta) throw erro(400, "Conte o motivo para quem pediu.");
  await s.update({ status: "RECUSADA", resposta, respondidoPorId: req.usuario.id, respondidoEm: new Date() }, { transaction });
  return { ok: true };
});

// Título da solicitação excluído no Financeiro: ela volta para "aguardando"
export const devolverSolicitacao = async (origemId, transaction) => {
  const [origem, id] = String(origemId || "").split(":");
  if (origem === "COMPRA") {
    await SugestaoCompra.update(
      { status: "PENDENTE", contaPagarGeradaId: null, respondidoPorId: null, respondidoEm: null, resposta: null },
      { where: { id, contaPagarGeradaId: { [Op.ne]: null } }, transaction },
    );
  } else if (origem === "FINANCEIRA") {
    await SolicitacaoFinanceira.update(
      { status: "PENDENTE", contaPagarId: null, respondidoPorId: null, respondidoEm: null, resposta: null },
      { where: { id }, transaction },
    );
  }
};

// Título restaurado da lixeira: a solicitação (se ainda aguarda) volta a apontar para ele
export const religarSolicitacao = async (origemId, tituloId, usuarioId, transaction) => {
  const [origem, id] = String(origemId || "").split(":");
  const resposta = { respondidoPorId: usuarioId, respondidoEm: new Date() };
  if (origem === "COMPRA") {
    await SugestaoCompra.update({ ...resposta, status: "ACEITA", contaPagarGeradaId: tituloId }, { where: { id, status: "PENDENTE" }, transaction });
  } else if (origem === "FINANCEIRA") {
    await SolicitacaoFinanceira.update({ ...resposta, status: "APROVADA", contaPagarId: tituloId }, { where: { id, status: "PENDENTE" }, transaction });
  }
};
