import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Notificação no celular (16/12/2026): cada aparelho em que a pessoa tocou
// "Ativar notificações" (Alertas). `tipos` = quais alertas quer receber
// (null = todos). O aparelho some sozinho quando o navegador diz que a
// inscrição acabou (desinstalou, limpou dados, bloqueou).
const PushInscricao = sequelize.define(
  "PushInscricao",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    usuarioId: { type: DataTypes.UUID, allowNull: false, field: "usuario_id" },
    endpoint: { type: DataTypes.TEXT, allowNull: false, unique: true },
    p256dh: { type: DataTypes.TEXT, allowNull: false },
    auth: { type: DataTypes.TEXT, allowNull: false },
    tipos: { type: DataTypes.JSONB, allowNull: true },
    aparelho: { type: DataTypes.STRING(120), allowNull: true },
    ultimoEnvioEm: { type: DataTypes.DATE, allowNull: true, field: "ultimo_envio_em" },
  },
  { tableName: "push_inscricoes", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default PushInscricao;
