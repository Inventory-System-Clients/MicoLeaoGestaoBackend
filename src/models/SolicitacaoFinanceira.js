import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Solicitações ao Financeiro (14/12/2026, ver PLANO_SOLICITACOES.md):
// reembolso, adiantamento/vale e boleto/conta recebida. O pedido de compra
// é a SugestaoCompra (que já existia). Aprovada, vira um título a pagar
// (contas_pagar, origem_sistema "SOLICITACAO").
export const TIPOS_SOLICITACAO = ["REEMBOLSO", "ADIANTAMENTO", "BOLETO"];

const SolicitacaoFinanceira = sequelize.define(
  "SolicitacaoFinanceira",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    tipo: { type: DataTypes.STRING(15), allowNull: false, validate: { isIn: [TIPOS_SOLICITACAO] } },
    status: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "PENDENTE", comment: "PENDENTE | APROVADA | RECUSADA" },
    descricao: { type: DataTypes.TEXT, allowNull: false },
    valor: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Reembolso: dia em que o funcionário pagou
    dataDespesa: { type: DataTypes.DATEONLY, allowNull: true, field: "data_despesa" },
    // Boleto: vencimento e código de barras
    vencimento: { type: DataTypes.DATEONLY, allowNull: true },
    codigoBarras: { type: DataTypes.STRING(80), allowNull: true, field: "codigo_barras" },
    // Boleto: quem está cobrando (nome livre)
    favorecidoNome: { type: DataTypes.STRING(150), allowNull: true, field: "favorecido_nome" },
    // Reembolso/adiantamento: onde o funcionário recebe
    chavePix: { type: DataTypes.STRING(150), allowNull: true, field: "chave_pix" },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    // [{ url, nome }] (Cloudinary)
    anexos: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    criadoPorId: { type: DataTypes.UUID, allowNull: false, field: "criado_por_id" },
    respondidoPorId: { type: DataTypes.UUID, allowNull: true, field: "respondido_por_id" },
    respondidoEm: { type: DataTypes.DATE, allowNull: true, field: "respondido_em" },
    resposta: { type: DataTypes.TEXT, allowNull: true, comment: "Motivo da recusa ou recado do Financeiro" },
    contaPagarId: { type: DataTypes.UUID, allowNull: true, field: "conta_pagar_id" },
  },
  { tableName: "solicitacoes_financeiras", timestamps: true },
);

export default SolicitacaoFinanceira;
