import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Produto montado a partir de outros itens (ex.: boneco + cápsula = um
// prêmio só). Cada linha diz quanto de um componente vai em 1 unidade do
// produto montado. O componente pode ser um produto (estoque do Depósito
// Principal), um insumo ou uma peça. Na montagem (MontagemProduto) eles saem
// do estoque e o custo do montado é a soma dos custos.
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
      comment: "Item que vai dentro do montado (produto, insumo ou peça, ver tipo)",
    },
    tipo: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "PRODUTO",
      comment: "PRODUTO | INSUMO | PECA",
    },
    quantidadePorUnidade: {
      // Decimal por causa de insumo (ex.: 0,5 m de fita)
      type: DataTypes.DECIMAL(12, 4),
      allowNull: false,
      defaultValue: 1,
      field: "quantidade_por_unidade",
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
