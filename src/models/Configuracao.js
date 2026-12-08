import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Configurações do sistema que dá para mudar na tela (Desenvolvimento →
// Configurações). Só guarda o que alguém mudou; o resto vale o padrão de
// services/configuracoes.js (DEFINICOES).
const Configuracao = sequelize.define(
  "Configuracao",
  {
    chave: {
      type: DataTypes.STRING(60),
      primaryKey: true,
    },
    valor: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    atualizadoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "atualizado_por_id",
    },
  },
  {
    tableName: "configuracoes",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);

export default Configuracao;
