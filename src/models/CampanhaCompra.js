import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Compra ligada à campanha (ex.: as pelúcias Marvel compradas para ela). Serve
// de parâmetro: quanto foi comprado de cada prêmio, quanto já saiu nas
// máquinas da campanha e quanto falta. O custo da campanha continua sendo só o
// que saiu (decisão do usuário, 15/12/2026), para não contar duas vezes.
const CampanhaCompra = sequelize.define(
  "CampanhaCompra",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    compraId: { type: DataTypes.UUID, allowNull: false, field: "compra_id" },
    observacao: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "campanha_compras", timestamps: true },
);

export default CampanhaCompra;
