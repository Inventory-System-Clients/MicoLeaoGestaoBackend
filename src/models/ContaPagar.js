import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

const ContaPagar = sequelize.define(
  "ContaPagar",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    origem: {
      type: DataTypes.STRING(10),
      allowNull: false,
      comment: "COMPRA | AVULSO",
    },
    compraId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "compra_id",
      references: {
        model: "compras",
        key: "id",
      },
    },
    fornecedorId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "fornecedor_id",
      references: {
        model: "fornecedores",
        key: "id",
      },
    },
    descricao: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
    numeroParcela: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "numero_parcela",
    },
    totalParcelas: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "total_parcelas",
    },
    valor: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
    },
    moeda: {
      type: DataTypes.STRING(3),
      allowNull: false,
      defaultValue: "BRL",
    },
    cotacaoDolar: {
      type: DataTypes.DECIMAL(10, 4),
      allowNull: true,
      field: "cotacao_dolar",
    },
    valorBrl: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      field: "valor_brl",
    },
    vencimento: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    formaPagamento: {
      type: DataTypes.STRING(20),
      allowNull: false,
      field: "forma_pagamento",
      comment: "PIX | DINHEIRO | BOLETO",
    },
    status: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "PENDENTE",
      comment: "PENDENTE | PARCIAL | PAGA",
    },
    pagoEm: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "pago_em",
    },
    pagoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "pago_por_id",
      references: {
        model: "usuarios",
        key: "id",
      },
    },
    criadoPorId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "criado_por_id",
      references: {
        model: "usuarios",
        key: "id",
      },
    },
    observacao: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    // --- Financeiro (14/12/2026): o título serve para pagar E receber ---
    // Colunas criadas por services/financeiro/esquema.js em bancos antigos.
    tipo: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "PAGAR", comment: "PAGAR | RECEBER" },
    empresaId: { type: DataTypes.UUID, allowNull: true, field: "empresa_id" },
    numeroDocumento: { type: DataTypes.STRING(60), allowNull: true, field: "numero_documento" },
    dataEmissao: { type: DataTypes.DATEONLY, allowNull: true, field: "data_emissao" },
    dataCompetencia: { type: DataTypes.DATEONLY, allowNull: true, field: "data_competencia" },
    categoriaId: { type: DataTypes.UUID, allowNull: true, field: "categoria_id" },
    centroCustoId: { type: DataTypes.UUID, allowNull: true, field: "centro_custo_id" },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    contaPrevistaId: { type: DataTypes.UUID, allowNull: true, field: "conta_prevista_id" },
    // Soma das baixas (principal), mantida pelo services/financeiro/titulos.js
    valorBaixado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0, field: "valor_baixado" },
    recorrenciaId: { type: DataTypes.UUID, allowNull: true, field: "recorrencia_id" },
    // Veio de outro módulo (ex.: "GASTO_FIXO" + "lojaId:nome:2026-12")
    origemSistema: { type: DataTypes.STRING(30), allowNull: true, field: "origem_sistema" },
    origemId: { type: DataTypes.STRING(80), allowNull: true, field: "origem_id" },
    codigoBarras: { type: DataTypes.STRING(80), allowNull: true, field: "codigo_barras" },
    // Solicitações (14/12/2026): funcionário que recebe (reembolso/adiantamento)
    favorecidoUsuarioId: { type: DataTypes.UUID, allowNull: true, field: "favorecido_usuario_id" },
  },
  {
    tableName: "contas_pagar",
    timestamps: true,
  },
);

export default ContaPagar;
