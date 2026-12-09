import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Máquina que participou da campanha (continua na loja dela). A receita do
// período é calculada (telemetria, senão movimentações); receitaManual,
// quando preenchida, vale no lugar do cálculo.
const CampanhaMaquina = sequelize.define(
  "CampanhaMaquina",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    maquinaId: { type: DataTypes.UUID, allowNull: false, field: "maquina_id" },
    dataInicio: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_inicio",
      comment: "Vazio = início da campanha (máquina que ficou só parte do evento)",
    },
    dataFim: { type: DataTypes.DATEONLY, allowNull: true, field: "data_fim", comment: "Vazio = fim da campanha" },
    receitaManual: { type: DataTypes.DECIMAL(12, 2), allowNull: true, field: "receita_manual" },
    observacao: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "campanha_maquinas", timestamps: true },
);

export default CampanhaMaquina;
