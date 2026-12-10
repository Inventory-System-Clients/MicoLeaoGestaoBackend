import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Vendas avulsas com horário, guardadas das "últimas vendas" das trocadoras
// do Blynk e das últimas transações do Vending Pago. Servem para saber em que
// hora do dia o dinheiro costuma entrar (comparar o mês "até a mesma hora").
// Não é o faturamento oficial: a placa só manda as últimas linhas.
const VendaMaquina = sequelize.define(
  "VendaMaquina",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    fonte: { type: DataTypes.STRING(10), allowNull: false, comment: "BLYNK | VENDPAGO" },
    maquinaId: { type: DataTypes.UUID, allowNull: true, field: "maquina_id" },
    quando: { type: DataTypes.DATE, allowNull: false },
    valor: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    chave: { type: DataTypes.STRING(160), allowNull: false, unique: true, comment: "Evita gravar a mesma venda duas vezes" },
  },
  {
    tableName: "vendas_maquinas",
    timestamps: true,
    indexes: [{ fields: ["quando"] }],
  },
);

export default VendaMaquina;
