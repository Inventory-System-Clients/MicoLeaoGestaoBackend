import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Veículo usado na campanha. Combustível = abastecimentos marcados (gastos
// variáveis do veículo no período) + valor digitado à mão.
const CampanhaVeiculo = sequelize.define(
  "CampanhaVeiculo",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    campanhaId: { type: DataTypes.UUID, allowNull: false, field: "campanha_id" },
    veiculoId: { type: DataTypes.UUID, allowNull: false, field: "veiculo_id" },
    kmInicial: { type: DataTypes.INTEGER, allowNull: true, field: "km_inicial" },
    kmFinal: { type: DataTypes.INTEGER, allowNull: true, field: "km_final" },
    gastoVariavelIds: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "gasto_variavel_ids",
      comment: "Abastecimentos (GastoVariavel com veiculoId) contados como combustível da campanha",
    },
    valorCombustivel: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0,
      field: "valor_combustivel",
      comment: "Combustível digitado à mão (além dos abastecimentos marcados)",
    },
    observacao: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "campanha_veiculos", timestamps: true },
);

export default CampanhaVeiculo;
