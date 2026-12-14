import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

const Fornecedor = sequelize.define(
  "Fornecedor",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    nome: {
      type: DataTypes.STRING(160),
      allowNull: false,
    },
    contato: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    telefoneWhatsapp: {
      type: DataTypes.STRING(40),
      allowNull: true,
      field: "telefone_whatsapp",
    },
    cidade: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    observacoes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    ativo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    // Financeiro (14/12/2026): o mesmo cadastro serve para cliente
    tipoCadastro: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "FORNECEDOR", field: "tipo_cadastro", comment: "FORNECEDOR | CLIENTE | AMBOS" },
    documento: { type: DataTypes.STRING(20), allowNull: true, comment: "CPF ou CNPJ" },
    email: { type: DataTypes.STRING(150), allowNull: true },
    chavePix: { type: DataTypes.STRING(150), allowNull: true, field: "chave_pix" },
    dadosBancarios: { type: DataTypes.JSONB, allowNull: true, field: "dados_bancarios", comment: "{ banco, agencia, conta, tipo, titular }" },
  },
  {
    tableName: "fornecedores",
    timestamps: true,
  },
);

export default Fornecedor;
