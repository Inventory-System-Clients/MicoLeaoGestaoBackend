import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// O que está offline agora (trocadora do Blynk ou terminal do Vending Pago)
// e se o WhatsApp já avisou. Some quando volta a ficar online. Também é o
// alerta "Máquina offline" do sino de Alertas.
const AlertaOffline = sequelize.define(
  "AlertaOffline",
  {
    chave: { type: DataTypes.STRING(80), primaryKey: true, comment: "blynk:<deviceId> | vendpago:<tid>" },
    origem: { type: DataTypes.STRING(20), allowNull: false, comment: "BLYNK | VENDPAGO" },
    nome: { type: DataTypes.STRING(200), allowNull: false },
    maquinaId: { type: DataTypes.UUID, allowNull: true, field: "maquina_id" },
    lojaId: { type: DataTypes.UUID, allowNull: true, field: "loja_id" },
    offlineDesde: { type: DataTypes.DATE, allowNull: false, field: "offline_desde" },
    avisadoEm: { type: DataTypes.DATE, allowNull: true, field: "avisado_em" },
  },
  { tableName: "alertas_offline", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default AlertaOffline;
