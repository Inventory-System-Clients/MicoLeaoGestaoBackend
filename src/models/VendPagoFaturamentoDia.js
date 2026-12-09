import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Faturamento de cada terminal por dia, do relatório "Faturamento Diário Por
// Máquina" do VendTEF. O relatório identifica o terminal só pelo nome; o tid
// é preenchido quando o nome bate com um terminal importado. Valores em
// centavos, como vêm do portal. Reimportar o mesmo dia substitui os valores.
const VendPagoFaturamentoDia = sequelize.define(
  "VendPagoFaturamentoDia",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    dia: { type: DataTypes.DATEONLY, allowNull: false },
    nome: { type: DataTypes.STRING(150), allowNull: false, comment: "Nome do terminal no relatório" },
    tid: { type: DataTypes.INTEGER, allowNull: true },
    dinheiro: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    qtdDinheiro: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_dinheiro" },
    credito: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    qtdCredito: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_credito" },
    debito: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    qtdDebito: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_debito" },
    pix: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    qtdPix: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_pix" },
    outros: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, comment: "Private label (pl)" },
    qtdOutros: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_outros" },
    total: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    tableName: "vendpago_faturamento_dia",
    timestamps: true,
    indexes: [{ unique: true, fields: ["dia", "nome"] }, { fields: ["tid", "dia"] }],
  },
);

export default VendPagoFaturamentoDia;
