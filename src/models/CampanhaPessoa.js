import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Pessoa que trabalhou na campanha: horas (puxadas do ponto ou digitadas) x
// custo por hora (do salário, ou digitado). custoTotal é recalculado no backend.
const CampanhaPessoa = sequelize.define(
  "CampanhaPessoa",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    usuarioId: { type: DataTypes.UUID, allowNull: false, field: "usuario_id" },
    horas: { type: DataTypes.DECIMAL(8, 2), allowNull: false, defaultValue: 0 },
    custoHora: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0, field: "custo_hora" },
    custoTotal: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: "custo_total" },
    origemHoras: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "MANUAL",
      field: "origem_horas",
      comment: "PONTO (puxadas do registro de ponto) | MANUAL",
    },
    observacao: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "campanha_pessoas", timestamps: true },
);

export default CampanhaPessoa;
