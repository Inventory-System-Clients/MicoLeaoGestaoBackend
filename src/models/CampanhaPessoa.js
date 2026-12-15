import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Pessoa que trabalhou na campanha. Duas formas de custo:
//   HORA:   horas (puxadas do ponto ou digitadas) x custo por hora (do salário)
//   DIARIA: dias x valor da diária (do cadastro, ou digitado)
// Pode ser alguém de fora (terceiro contratado): sem usuarioId, com nomeExterno.
// custoTotal é recalculado no backend.
const CampanhaPessoa = sequelize.define(
  "CampanhaPessoa",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    usuarioId: { type: DataTypes.UUID, allowNull: true, field: "usuario_id" },
    nomeExterno: { type: DataTypes.STRING(120), allowNull: true, field: "nome_externo", comment: "Terceiro (não é usuário do sistema)" },
    forma: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "HORA", comment: "HORA | DIARIA" },
    dias: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
    valorDiaria: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0, field: "valor_diaria" },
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
