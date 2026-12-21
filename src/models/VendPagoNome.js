import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Nome do relatório de faturamento do VendTEF que não bate com nenhum
// terminal atual (terminal renomeado ou removido), num mês. Padrão: o valor
// desse nome fica FORA dos totais. A pessoa decide mês a mês: ligar a uma
// máquina (conta para a máquina e no total) ou "só no total geral". O
// vínculo vale só para aquele mês; no mês seguinte o nome volta a ficar fora.
const VendPagoNome = sequelize.define(
  "VendPagoNome",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    nome: { type: DataTypes.STRING(150), allowNull: false, comment: "Nome exato como está em vendpago_faturamento_dia" },
    mes: { type: DataTypes.STRING(7), allowNull: false, comment: "AAAA-MM: o vínculo vale só para este mês" },
    maquinaId: { type: DataTypes.UUID, allowNull: true, field: "maquina_id" },
    noTotal: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "no_total",
      comment: "Entra só no total geral, sem máquina",
    },
  },
  { tableName: "vendpago_nomes", timestamps: true, indexes: [{ unique: true, fields: ["nome", "mes"] }] },
);

export default VendPagoNome;
