import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Outros gastos da campanha (montagem, adesivos, alimentação...). Pode ser
// digitado ou puxado de um gasto que já está no sistema (origem + origemId:
// GASTO_VARIAVEL ou CONTA_PAGAR). Puxado não entra de novo no Financeiro.
const CampanhaCusto = sequelize.define(
  "CampanhaCusto",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    categoria: { type: DataTypes.STRING(100), allowNull: false, comment: "Texto livre, ex: Montagem, Alimentação" },
    descricao: { type: DataTypes.TEXT, allowNull: true },
    valor: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    data: { type: DataTypes.DATEONLY, allowNull: true },
    origem: { type: DataTypes.STRING(20), allowNull: true, comment: "GASTO_VARIAVEL | CONTA_PAGAR (vazio = digitado)" },
    origemId: { type: DataTypes.UUID, allowNull: true, field: "origem_id" },
  },
  { tableName: "campanha_custos", timestamps: true },
);

export default CampanhaCusto;
