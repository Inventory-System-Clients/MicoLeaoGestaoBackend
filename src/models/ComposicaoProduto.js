import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Produto montado a partir de outros produtos (ex.: boneco + cápsula = um
// prêmio só). Cada linha diz quantas unidades de um componente vão em 1
// unidade do produto montado. Os componentes saem do Depósito Principal na
// montagem (MontagemProduto) e o custo do montado é a soma dos custos.
const ComposicaoProduto = sequelize.define(
  "ComposicaoProduto",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    produtoId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "produto_id",
      comment: "Produto montado",
    },
    componenteId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "componente_id",
      comment: "Produto que vai dentro do montado",
    },
    quantidadePorUnidade: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
      field: "quantidade_por_unidade",
      validate: { min: 1 },
    },
  },
  {
    tableName: "composicao_produtos",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);

export default ComposicaoProduto;
