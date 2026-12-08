import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Subcategorias de produto: cada uma é de uma categoria (botão
// "Subcategorias" na tela de Produtos). O produto guarda o nome em
// produtos.subcategoria, igual à categoria.
const SubcategoriaProduto = sequelize.define(
  "SubcategoriaProduto",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    categoriaId: { type: DataTypes.UUID, allowNull: false, field: "categoria_id" },
    nome: { type: DataTypes.STRING(50), allowNull: false },
  },
  {
    tableName: "subcategorias_produto",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [{ unique: true, fields: ["categoria_id", "nome"] }],
  },
);

export default SubcategoriaProduto;
