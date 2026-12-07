import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

const Envio = sequelize.define(
  "Envio",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    lojaDestinoId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: "lojas",
        key: "id",
      },
    },
    separadoPorId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: "usuarios",
        key: "id",
      },
      comment: "Quem separou/montou o envio no depósito",
    },
    // Quem leva: um transportador (nome) ou uma rota do nosso motorista
    roteiroId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "roteiros", key: "id" },
    },
    // Agenda do dia (desde 07/12/2026): a visita (Tarefa VISITAR_LOJA) de
    // quem leva o envio. Substitui a rota.
    tarefaId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    transportadorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: "transportadores",
        key: "id",
      },
      comment: "Transportador (cadastro simples, sem login) que está levando o envio",
    },
    despachadoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: "usuarios",
        key: "id",
      },
    },
    despachadoEm: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    observacao: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    tableName: "envios",
    timestamps: true,
  },
);

export default Envio;
