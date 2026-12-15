import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Campanha: evento com período (início e fim) em que se registra tudo o que
// foi gasto (pessoas, veículos, outros gastos) e as máquinas envolvidas. A
// receita das máquinas no período e o lucro são calculados na hora
// (services/campanhaResultado.js), não ficam gravados.
const Campanha = sequelize.define(
  "Campanha",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    nome: { type: DataTypes.STRING(150), allowNull: false },
    descricao: { type: DataTypes.TEXT, allowNull: true },
    dataInicio: { type: DataTypes.DATEONLY, allowNull: false, field: "data_inicio" },
    // Vazio = fim indeterminado ("até acabarem os produtos"); as contas usam hoje
    dataFim: { type: DataTypes.DATEONLY, allowNull: true, field: "data_fim" },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "PLANEJADA",
      comment: "PLANEJADA | EM_ANDAMENTO | CONCLUIDA | CANCELADA",
    },
    // Onde a campanha aconteceu (uma ou várias lojas / shoppings)
    lojaIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "loja_ids" },
    shoppingIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "shopping_ids" },
    // Responsáveis (um ou vários). responsavelId = o primeiro (telas antigas)
    responsavelIds: { type: DataTypes.JSONB, allowNull: false, defaultValue: [], field: "responsavel_ids" },
    responsavelId: { type: DataTypes.UUID, allowNull: true, field: "responsavel_id" },
    observacoes: { type: DataTypes.TEXT, allowNull: true },
    criadoPorId: { type: DataTypes.UUID, allowNull: true, field: "criado_por_id" },
  },
  { tableName: "campanhas", timestamps: true },
);

export default Campanha;
