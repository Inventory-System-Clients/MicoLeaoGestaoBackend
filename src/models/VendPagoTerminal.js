import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Terminal (maquininha) do VendTEF / Vending Pago, como veio na última
// importação. Os dados chegam pelo atalho que o admin clica logado no portal
// VendTEF (o sistema não guarda senha nem sessão da VendPago). Cada terminal
// pode ser ligado a uma máquina geradora de dinheiro do Mico Leão.
const VendPagoTerminal = sequelize.define(
  "VendPagoTerminal",
  {
    tid: { type: DataTypes.INTEGER, primaryKey: true, comment: "Id do terminal no VendTEF" },
    nome: { type: DataTypes.STRING(150), allowNull: false },
    maquinaId: { type: DataTypes.UUID, allowNull: true, field: "maquina_id" },
    ligadaPeloNome: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "ligada_pelo_nome",
      comment: "Ligada sozinha pelo código da máquina no nome do terminal (conferir)",
    },
    saude: { type: DataTypes.STRING(20), allowNull: true, comment: "operating | attention | critical | notOperating" },
    conexao: { type: DataTypes.STRING(20), allowNull: true, comment: "online | offline" },
    situacao: { type: DataTypes.STRING(80), allowNull: true, comment: "Texto do VendTEF (ex.: Aguardando transação)" },
    nserial: { type: DataTypes.STRING(40), allowNull: true },
    matricula: { type: DataTypes.STRING(40), allowNull: true },
    macAddress: { type: DataTypes.STRING(40), allowNull: true, field: "mac_address" },
    versaoAutomacao: { type: DataTypes.STRING(60), allowNull: true, field: "versao_automacao" },
    versaoAdaptador: { type: DataTypes.STRING(60), allowNull: true, field: "versao_adaptador" },
    valorCentavos: { type: DataTypes.INTEGER, allowNull: true, field: "valor_centavos", comment: "Valor configurado no terminal" },
    reiniciouEm: { type: DataTypes.STRING(30), allowNull: true, field: "reiniciou_em" },
    ultimaComunicacao: { type: DataTypes.DATE, allowNull: true, field: "ultima_comunicacao" },
    ultimaVenda: { type: DataTypes.DATE, allowNull: true, field: "ultima_venda" },
    ultimasTransacoes: { type: DataTypes.JSON, allowNull: false, defaultValue: [], field: "ultimas_transacoes" },
    importadoEm: { type: DataTypes.DATE, allowNull: true, field: "importado_em" },
  },
  { tableName: "vendpago_terminais", timestamps: true },
);

export default VendPagoTerminal;
