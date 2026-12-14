import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Uma montagem feita no Depósito Principal: tirou os componentes do estoque
// e colocou `quantidade` do produto montado. `itens` guarda o que saiu e o
// custo de cada um na hora, para poder desfazer (Excluir) do jeito que foi.
const MontagemProduto = sequelize.define(
  "MontagemProduto",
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
    },
    quantidade: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: { min: 1 },
    },
    custoUnitario: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
      field: "custo_unitario",
      comment: "Soma dos custos dos componentes de 1 unidade, na hora da montagem",
    },
    custoAnterior: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      field: "custo_anterior",
      comment: "custoUnitario que o produto tinha antes desta montagem",
    },
    itens: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      comment: "[{ produtoId, nome, quantidade, custoUnitario }] que saíram do depósito",
    },
    observacao: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    usuarioId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "usuario_id",
    },
    movimentacaoEstoqueLojaId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "movimentacao_estoque_loja_id",
    },
  },
  {
    tableName: "montagens_produto",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);

export default MontagemProduto;
