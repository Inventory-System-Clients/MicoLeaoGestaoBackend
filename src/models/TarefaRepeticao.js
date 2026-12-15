import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

// Tarefa que se repete (agenda do dia, na página de Rotas). Ex.: "Visitar a
// loja X toda segunda e quinta". O sistema cria a tarefa de cada dia
// (Tarefa.repeticaoId) com alguns dias de antecedência
// (services/agendaRepeticoes.js). Mover a tarefa de um dia não mexe na
// repetição; mudar a repetição refaz só as tarefas futuras que ninguém mexeu.
const TarefaRepeticao = sequelize.define(
  "TarefaRepeticao",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    titulo: {
      type: DataTypes.STRING(200),
      allowNull: false,
    },
    descricao: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    tipo: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: "LIVRE",
    },
    dados: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: {},
    },
    lojaId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "loja_id",
    },
    responsavelId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "responsavel_id",
    },
    pessoasIds: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "pessoas_ids",
    },
    criadoPorId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "criado_por_id",
    },
    hora: {
      type: DataTypes.STRING(5),
      allowNull: true,
    },
    // Urgência das tarefas geradas: BAIXA (verde), MEDIA (amarelo), ALTA (vermelho)
    urgencia: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: "BAIXA",
    },
    // Dias da semana (0 = domingo ... 6 = sábado)
    diasSemana: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
      field: "dias_semana",
    },
    dataInicio: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_inicio",
    },
    // Vazio = sem fim
    dataFim: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_fim",
    },
    ativo: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "tarefa_repeticoes",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
);

export default TarefaRepeticao;
