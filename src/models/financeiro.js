import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Módulo Financeiro (14/12/2026). Ver PLANO_FINANCEIRO.md na raiz.
//
// O título (conta a pagar OU a receber) é o model que já existia:
// ContaPagar (tabela contas_pagar), que ganhou a coluna `tipo`
// (PAGAR | RECEBER) e os campos de competência/categoria (ver
// services/financeiro/esquema.js). Aqui ficam as tabelas novas.
//
// Dinheiro: DECIMAL(15,2); percentuais de rateio DECIMAL(18,4).

const uuid = { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true };
const dinheiro = (extra = {}) => ({ type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0, ...extra });

// Empresas (CNPJs) do grupo. Visão por empresa ou consolidada.
export const FinEmpresa = sequelize.define(
  "FinEmpresa",
  {
    id: uuid,
    nomeFantasia: { type: DataTypes.STRING(150), allowNull: false, field: "nome_fantasia" },
    razaoSocial: { type: DataTypes.STRING(200), allowNull: true, field: "razao_social" },
    cnpj: { type: DataTypes.STRING(20), allowNull: true },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "fin_empresas", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

// Contas financeiras: banco, caixa/cofre, aplicação, adquirente (maquininha)
export const TIPOS_CONTA = ["CORRENTE", "POUPANCA", "CAIXA", "APLICACAO", "ADQUIRENTE", "CARTAO_CREDITO", "OUTRA"];
export const FinConta = sequelize.define(
  "FinConta",
  {
    id: uuid,
    empresaId: { type: DataTypes.UUID, allowNull: true, field: "empresa_id" },
    nome: { type: DataTypes.STRING(120), allowNull: false },
    tipo: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "CORRENTE", validate: { isIn: [TIPOS_CONTA] } },
    bancoCodigo: { type: DataTypes.STRING(10), allowNull: true, field: "banco_codigo" },
    bancoNome: { type: DataTypes.STRING(80), allowNull: true, field: "banco_nome" },
    agencia: { type: DataTypes.STRING(20), allowNull: true },
    conta: { type: DataTypes.STRING(30), allowNull: true },
    saldoInicial: dinheiro({ field: "saldo_inicial" }),
    dataSaldoInicial: { type: DataTypes.DATEONLY, allowNull: false, field: "data_saldo_inicial" },
    limite: dinheiro({ field: "limite", comment: "Cheque especial / limite do cartão (informativo)" }),
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id", comment: "Cofre/caixa de uma loja" },
    cor: { type: DataTypes.STRING(10), allowNull: true },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    observacao: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "fin_contas", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

// Plano de contas hierárquico (DRE / DFC). Só analítica recebe lançamento.
export const NATUREZAS = ["RECEITA", "DESPESA", "TRANSFERENCIA"];
export const GRUPOS_DRE = [
  "RECEITA_BRUTA",
  "DEDUCOES",
  "CUSTOS",
  "DESPESAS_PESSOAL",
  "DESPESAS_OCUPACAO",
  "DESPESAS_OPERACIONAIS",
  "DESPESAS_ADMINISTRATIVAS",
  "RECEITAS_FINANCEIRAS",
  "DESPESAS_FINANCEIRAS",
  "IMPOSTOS_LUCRO",
  "INVESTIMENTOS",
  "NAO_OPERACIONAL",
];
export const FinCategoria = sequelize.define(
  "FinCategoria",
  {
    id: uuid,
    parentId: { type: DataTypes.UUID, allowNull: true, field: "parent_id" },
    codigo: { type: DataTypes.STRING(20), allowNull: false },
    nome: { type: DataTypes.STRING(120), allowNull: false },
    natureza: { type: DataTypes.STRING(15), allowNull: false, validate: { isIn: [NATUREZAS] } },
    tipoNivel: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "ANALITICA",
      field: "tipo_nivel",
      validate: { isIn: [["SINTETICA", "ANALITICA"]] },
    },
    grupoDre: { type: DataTypes.STRING(30), allowNull: true, field: "grupo_dre" },
    // Categoria criada pelo sistema para receber o que vem dos outros módulos
    // (ex.: "sistema:aluguel"). Pode ser renomeada, não apagada.
    chaveSistema: { type: DataTypes.STRING(40), allowNull: true, unique: true, field: "chave_sistema" },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "fin_categorias", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

// Centros de custo (departamento, rota, projeto). Lojas já são centro de
// resultado por si (loja_id no título/rateio); aqui ficam os outros.
export const FinCentroCusto = sequelize.define(
  "FinCentroCusto",
  {
    id: uuid,
    empresaId: { type: DataTypes.UUID, allowNull: true, field: "empresa_id" },
    codigo: { type: DataTypes.STRING(20), allowNull: true },
    nome: { type: DataTypes.STRING(120), allowNull: false },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "fin_centros_custo", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

// Rateio do título entre categorias / centros de custo / lojas
export const FinRateio = sequelize.define(
  "FinRateio",
  {
    id: uuid,
    contaPagarId: { type: DataTypes.UUID, allowNull: false, field: "conta_pagar_id" },
    categoriaId: { type: DataTypes.UUID, allowNull: true, field: "categoria_id" },
    centroCustoId: { type: DataTypes.UUID, allowNull: true, field: "centro_custo_id" },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    percentual: { type: DataTypes.DECIMAL(18, 4), allowNull: false, defaultValue: 0 },
    valor: dinheiro(),
  },
  { tableName: "fin_rateios", timestamps: true, createdAt: "created_at", updatedAt: "updated_at", indexes: [{ fields: ["conta_pagar_id"] }] },
);

// Lote de baixas (vários títulos pagos numa transferência só)
export const FinLote = sequelize.define(
  "FinLote",
  {
    id: uuid,
    descricao: { type: DataTypes.STRING(200), allowNull: true },
    data: { type: DataTypes.DATEONLY, allowNull: false },
    contaId: { type: DataTypes.UUID, allowNull: true, field: "conta_id" },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
  },
  { tableName: "fin_lotes", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

// Baixa (regime de caixa). Parcial, várias por título, em lote.
// valorLiquido = o que de fato saiu/entrou na conta:
//   pagar:   principal + juros + multa - desconto + taxas
//   receber: principal + juros + multa - desconto - taxas
export const FORMAS_PAGAMENTO = ["PIX", "BOLETO", "TED", "DINHEIRO", "CARTAO_DEBITO", "CARTAO_CREDITO", "DEBITO_AUTOMATICO", "CHEQUE", "OUTRO"];
export const FinBaixa = sequelize.define(
  "FinBaixa",
  {
    id: uuid,
    contaPagarId: { type: DataTypes.UUID, allowNull: false, field: "conta_pagar_id" },
    contaId: { type: DataTypes.UUID, allowNull: true, field: "conta_id", comment: "Conta financeira (vazio = histórico sem conta)" },
    loteId: { type: DataTypes.UUID, allowNull: true, field: "lote_id" },
    dataPagamento: { type: DataTypes.DATEONLY, allowNull: false, field: "data_pagamento" },
    valorPrincipal: dinheiro({ field: "valor_principal" }),
    juros: dinheiro(),
    multa: dinheiro(),
    desconto: dinheiro(),
    taxas: dinheiro(),
    valorLiquido: dinheiro({ field: "valor_liquido" }),
    formaPagamento: { type: DataTypes.STRING(20), allowNull: true, field: "forma_pagamento" },
    observacao: { type: DataTypes.TEXT, allowNull: true },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
  },
  {
    tableName: "fin_baixas",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ fields: ["conta_pagar_id"] }, { fields: ["data_pagamento"] }, { fields: ["conta_id"] }],
  },
);

// Espelho do extrato: base do saldo e da conciliação
export const ORIGENS_MOVIMENTO = ["BAIXA", "TRANSFERENCIA", "AVULSO", "EXTRATO"];
export const FinMovimento = sequelize.define(
  "FinMovimento",
  {
    id: uuid,
    contaId: { type: DataTypes.UUID, allowNull: false, field: "conta_id" },
    baixaId: { type: DataTypes.UUID, allowNull: true, field: "baixa_id" },
    loteId: { type: DataTypes.UUID, allowNull: true, field: "lote_id" },
    transferenciaId: { type: DataTypes.UUID, allowNull: true, field: "transferencia_id" },
    origem: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "AVULSO" },
    data: { type: DataTypes.DATEONLY, allowNull: false },
    tipo: { type: DataTypes.STRING(7), allowNull: false, validate: { isIn: [["CREDITO", "DEBITO"]] } },
    valor: dinheiro(),
    descricao: { type: DataTypes.STRING(250), allowNull: true },
    categoriaId: { type: DataTypes.UUID, allowNull: true, field: "categoria_id" },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    centroCustoId: { type: DataTypes.UUID, allowNull: true, field: "centro_custo_id" },
    documento: { type: DataTypes.STRING(60), allowNull: true },
    conciliado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    conciliadoEm: { type: DataTypes.DATE, allowNull: true, field: "conciliado_em" },
    extratoItemId: { type: DataTypes.UUID, allowNull: true, field: "extrato_item_id" },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
  },
  {
    tableName: "fin_movimentos",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ fields: ["conta_id", "data"] }, { fields: ["baixa_id"] }, { fields: ["transferencia_id"] }],
  },
);

// Extrato importado (OFX/CSV)
export const FinImportacao = sequelize.define(
  "FinImportacao",
  {
    id: uuid,
    contaId: { type: DataTypes.UUID, allowNull: false, field: "conta_id" },
    arquivoNome: { type: DataTypes.STRING(200), allowNull: true, field: "arquivo_nome" },
    formato: { type: DataTypes.STRING(10), allowNull: false },
    quantidade: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    duplicados: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
  },
  { tableName: "fin_importacoes", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export const FinExtratoItem = sequelize.define(
  "FinExtratoItem",
  {
    id: uuid,
    contaId: { type: DataTypes.UUID, allowNull: false, field: "conta_id" },
    importacaoId: { type: DataTypes.UUID, allowNull: true, field: "importacao_id" },
    fitid: { type: DataTypes.STRING(120), allowNull: true },
    data: { type: DataTypes.DATEONLY, allowNull: false },
    valor: { type: DataTypes.DECIMAL(15, 2), allowNull: false, comment: "Com sinal: + crédito, - débito" },
    descricao: { type: DataTypes.STRING(250), allowNull: true },
    documento: { type: DataTypes.STRING(60), allowNull: true },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "PENDENTE", comment: "PENDENTE | CONCILIADO | IGNORADO" },
    movimentoId: { type: DataTypes.UUID, allowNull: true, field: "movimento_id" },
  },
  {
    tableName: "fin_extrato_itens",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ fields: ["conta_id", "data"] }, { unique: true, fields: ["conta_id", "fitid"] }],
  },
);

// Trilha de auditoria. Imutável: um gatilho no banco recusa UPDATE/DELETE
// (services/financeiro/esquema.js), inclusive para o admin da aplicação.
export const FinAuditoria = sequelize.define(
  "FinAuditoria",
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
    usuarioNome: { type: DataTypes.STRING(120), allowNull: true, field: "usuario_nome" },
    entidade: { type: DataTypes.STRING(64), allowNull: false },
    entidadeId: { type: DataTypes.STRING(64), allowNull: false, field: "entidade_id" },
    acao: { type: DataTypes.STRING(16), allowNull: false, comment: "CREATE | UPDATE | DELETE | RESTORE" },
    descricao: { type: DataTypes.STRING(300), allowNull: true },
    antes: { type: DataTypes.JSONB, allowNull: true },
    depois: { type: DataTypes.JSONB, allowNull: true },
    ip: { type: DataTypes.STRING(64), allowNull: true },
  },
  {
    tableName: "fin_auditoria",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: false,
    indexes: [{ fields: ["entidade", "entidade_id"] }, { fields: ["created_at"] }, { fields: ["acao"] }],
  },
);

// Configurações do financeiro (linha única id 1)
// Itens do sistema Mico Leão que o financeiro excluiu (não entram na DRE,
// no fluxo nem na lista "Do sistema"). Restaurar = apagar a linha.
export const FinSistemaExcluido = sequelize.define(
  "FinSistemaExcluido",
  {
    id: uuid,
    chave: { type: DataTypes.STRING(160), allowNull: false, unique: true, comment: "FONTE:id do item" },
    descricao: { type: DataTypes.STRING(250), allowNull: true },
    valor: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    data: { type: DataTypes.DATEONLY, allowNull: true },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
  },
  { tableName: "fin_sistema_excluidos", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export const FinConfig = sequelize.define(
  "FinConfig",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, defaultValue: 1 },
    dados: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  { tableName: "fin_config", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);
