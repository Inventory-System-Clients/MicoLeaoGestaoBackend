import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Malote de dinheiro de uma loja (Financeiro > Malotes). Identificado pelo
// número do lacre (único) e pelo número do malote. Tem dia e pessoas para recolher (aparece na rota e no
// calendário) e dia e pessoas para contar (podem ser as mesmas ou outras).
//
// Status: AGUARDANDO_RECOLHIMENTO -> RECOLHIDO -> CONTADO -> NO_REGISTRO
// (usado num Registrar Dinheiro da loja; vários malotes da loja se somam).
// Não tem relação com o Lacre de envio (que vai do depósito pra loja).
export const STATUS_MALOTE = ["AGUARDANDO_RECOLHIMENTO", "RECOLHIDO", "CONTADO", "NO_REGISTRO"];

const Malote = sequelize.define(
  "Malote",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    numeroLacre: {
      type: DataTypes.STRING(50),
      allowNull: false,
      unique: true,
      field: "numero_lacre",
    },
    // Número do malote (a bolsa). Não é único: a mesma bolsa volta com outro lacre.
    numeroMalote: {
      type: DataTypes.STRING(50),
      allowNull: true,
      field: "numero_malote",
    },
    lojaId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "loja_id",
      references: { model: "lojas", key: "id" },
    },
    // Máquina geradora de receita de onde saiu o dinheiro (21/12/2026). Ao
    // contar, o valor já vai para ela no Registrar Dinheiro.
    maquinaId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "maquina_id",
    },
    status: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: "AGUARDANDO_RECOLHIMENTO",
      validate: { isIn: [STATUS_MALOTE] },
    },
    dataRecolhimento: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_recolhimento",
    },
    // Pessoas que recolhem / que contam (ids de usuário)
    recolhimentoIds: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "recolhimento_ids",
    },
    dataContagem: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_contagem",
    },
    contagemIds: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "contagem_ids",
    },
    recolhidoEm: { type: DataTypes.DATE, allowNull: true, field: "recolhido_em" },
    recolhidoPorId: { type: DataTypes.UUID, allowNull: true, field: "recolhido_por_id" },
    contadoEm: { type: DataTypes.DATE, allowNull: true, field: "contado_em" },
    contadoPorId: { type: DataTypes.UUID, allowNull: true, field: "contado_por_id" },
    // Valor contado (vai pro Registrar Dinheiro da loja)
    valorContado: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
      field: "valor_contado",
    },
    observacao: { type: DataTypes.TEXT, allowNull: true },
    observacaoContagem: { type: DataTypes.TEXT, allowNull: true, field: "observacao_contagem" },
    // Registro de dinheiro que usou este malote
    registroDinheiroId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "registro_dinheiro_id",
    },
    criadoPorId: { type: DataTypes.UUID, allowNull: true, field: "criado_por_id" },
  },
  {
    tableName: "malotes",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ fields: ["loja_id"] }, { fields: ["status"] }],
  },
);

export default Malote;
