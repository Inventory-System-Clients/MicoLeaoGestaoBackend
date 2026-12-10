import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// WhatsApp de alertas (Desenvolvimento → WhatsApp). Uma linha só (id 1).
// Usa a mesma Evolution API do sistema Grupo GK, numa instância própria.
// Manda mensagem quando trocadora (Blynk) ou terminal do Vending Pago fica off.
const WhatsappConfig = sequelize.define(
  "WhatsappConfig",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, defaultValue: 1 },
    ativo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    evolutionUrl: { type: DataTypes.TEXT, allowNull: true, field: "evolution_url" },
    apiKey: { type: DataTypes.TEXT, allowNull: true, field: "api_key" },
    instancia: { type: DataTypes.STRING(60), allowNull: true },
    // [{ nome, numero }] — quem recebe os alertas
    numeros: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    alertarTrocadoras: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "alertar_trocadoras" },
    alertarVendPago: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "alertar_vendpago" },
    avisarQuandoVoltar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "avisar_quando_voltar" },
    minutosTolerancia: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10, field: "minutos_tolerancia" },
    atualizadoPorId: { type: DataTypes.UUID, allowNull: true, field: "atualizado_por_id" },
  },
  { tableName: "whatsapp_config", timestamps: true, createdAt: "created_at", updatedAt: "updated_at" },
);

export default WhatsappConfig;
