import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Alertas que já estavam no sino de cada pessoa: só alerta NOVO vira
// notificação. Some 24 h depois de o alerta sumir do sino (se voltar depois
// disso, avisa de novo). A linha "__inicio__" marca que a pessoa já tem a
// lista de partida (o que já existia ao ativar não é notificado).
const PushAlertaVisto = sequelize.define(
  "PushAlertaVisto",
  {
    usuarioId: { type: DataTypes.UUID, primaryKey: true, field: "usuario_id" },
    chave: { type: DataTypes.STRING(300), primaryKey: true },
    vistoEm: { type: DataTypes.DATE, allowNull: false, field: "visto_em" },
  },
  { tableName: "push_alertas_vistos", timestamps: false },
);

export default PushAlertaVisto;
