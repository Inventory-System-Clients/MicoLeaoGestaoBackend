import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Perfil de usuário (desde 07/12/2026 é um cadastro): um nome com as
// permissões padrão de quem tem esse perfil (lista de chaves do catálogo em
// permissoes/catalogo.js). O usuário guarda a `chave` em usuarios.role.
// Admin e Desenvolvedor são fixos: acesso total, não editam nem excluem.
const Perfil = sequelize.define(
  "Perfil",
  {
    chave: {
      type: DataTypes.STRING(40),
      primaryKey: true,
    },
    nome: {
      type: DataTypes.STRING(60),
      allowNull: false,
    },
    nomeCurto: {
      type: DataTypes.STRING(30),
      allowNull: true,
      field: "nome_curto",
    },
    cor: {
      type: DataTypes.STRING(80),
      allowNull: true,
    },
    descricao: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    // Chaves das ações do catálogo que quem tem o perfil pode fazer
    acoes: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    // Limites padrão por ação: { "sangrias.ver": { somenteProprias: true } }
    limites: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: {},
    },
    acessoTotal: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "acesso_total",
    },
    fixo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    // Ids das "permissões novas" (services/perfisIniciais.js) já aplicadas
    novidadesAplicadas: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "novidades_aplicadas",
    },
    ordem: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 100,
    },
  },
  {
    tableName: "perfis",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);

export default Perfil;
