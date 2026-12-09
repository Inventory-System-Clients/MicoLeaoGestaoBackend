import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Fechamento de cada dia da trocadora (Blynk). A placa só guarda o dia de
// hoje e os meses do ano; o sistema grava o dia a cada leitura (tela da
// Blynk e a leitura automática a cada 20 min), e é daqui que sai o
// faturamento por dia em qualquer período. Um registro por trocadora do Blynk
// (device_id) e dia, com a máquina e a loja dela; os valores só sobem dentro
// do dia (o maior visto fica).
const BlynkLeituraDiaria = sequelize.define(
  "BlynkLeituraDiaria",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    lojaId: { type: DataTypes.UUID, allowNull: false, field: "loja_id" },
    maquinaId: { type: DataTypes.UUID, allowNull: true, field: "maquina_id" },
    deviceId: { type: DataTypes.STRING(30), allowNull: false, field: "device_id" },
    data: { type: DataTypes.DATEONLY, allowNull: false },
    total: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    cartaoPix: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: "cartao_pix" },
    dinheiro: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    qtdPix: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "qtd_pix" },
    fichasContador: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "fichas_contador", comment: "Contador de fichas liberadas da placa (V16) na última leitura do dia" },
    simulado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    tableName: "blynk_leituras_diarias",
    timestamps: true,
    indexes: [{ unique: true, fields: ["device_id", "data"] }, { fields: ["loja_id", "data"] }],
  },
);

export default BlynkLeituraDiaria;
