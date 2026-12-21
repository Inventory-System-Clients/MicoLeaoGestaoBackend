import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Tipos de produto (21/12/2026): Prêmio (o que vai nas máquinas), Limpeza,
// Escritório... O produto guarda o nome em produtos.tipo (igual à categoria).
// "Prêmio" é fixo: não renomeia nem exclui (as telas de máquina filtram por ele).
const TipoProduto = sequelize.define(
  "TipoProduto",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    nome: { type: DataTypes.STRING(40), allowNull: false, unique: true },
  },
  { tableName: "tipos_produto", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default TipoProduto;
