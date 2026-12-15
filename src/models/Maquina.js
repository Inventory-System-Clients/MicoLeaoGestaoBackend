import { DataTypes } from "sequelize";
import { sequelize } from "../database/connection.js";

const Maquina = sequelize.define(
  "Maquina",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    codigo: {
      type: DataTypes.STRING(50),
      allowNull: true,
      unique: true,
      comment: "Ex: M01, M02, TK BALL",
    },
    nome: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    tipo: {
      type: DataTypes.STRING(50),
      allowNull: true,
      comment: "Ex: Agarra Mais, TakeBall",
    },
    lojaId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: "lojas",
        key: "id",
      },
    },
    statusOperacao: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: "EM_OPERACAO",
      field: "status_operacao",
      comment:
        "Status operacional: EM_OPERACAO, EM_MANUTENCAO, PRONTA_PARA_SAIDA, PARADA ou SEM_LOJA",
    },
    motivoParada: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "motivo_parada",
      comment: "Motivo pelo qual a máquina está com status PARADA",
    },
    capacidadePadrao: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 100,
      comment: "Quantidade máxima que a máquina comporta",
    },
    custoAquisicao: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      field: "custo_aquisicao",
      comment: "Quanto custou a máquina, opcional",
    },
    valorFicha: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 5.0,
      comment: "Valor em R$ de cada ficha",
    },
    valorJogada: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      field: "valor_jogada",
      comment:
        "Valor em R$ de cada jogada (categoria MAQUINA, que não tem ficha própria; usado com o contador IN)",
    },
    fichasNecessarias: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "fichas_necessarias",
      comment: "Quantidade de fichas necessárias para liberar uma jogada",
      validate: {
        min: 1,
      },
    },
    jogadasBoasPorPelucia: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      field: "jogadas_boas_por_pelucia",
      comment: "Quantidade ideal de jogadas para sair uma pelúcia",
    },
    forcaForte: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "forca_forte",
      comment: "Força forte da garra em percentual (0-100%)",
      validate: {
        min: 0,
        max: 100,
      },
    },
    forcaFraca: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "forca_fraca",
      comment: "Força fraca da garra em percentual (0-100%)",
      validate: {
        min: 0,
        max: 100,
      },
    },
    forcaPremium: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "forca_premium",
      comment: "Força premium da garra em percentual (0-100%)",
      validate: {
        min: 0,
        max: 100,
      },
    },
    jogadasPremium: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "jogadas_premium",
      comment: "Quantidade de jogadas para usar a força premium",
      validate: {
        min: 1,
      },
    },
    percentualAlertaEstoque: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 30,
      comment: "Porcentagem mínima para alertar estoque baixo",
    },
    localizacao: {
      type: DataTypes.STRING(100),
      allowNull: true,
      comment: "Posição dentro da loja",
    },
    datasAuditoria: {
      type: DataTypes.JSON,
      allowNull: false,
      defaultValue: [],
      field: "datas_auditoria",
      comment: "Lista de datas (YYYY-MM-DD) em que a máquina passa por auditoria manual",
    },
    auditoria: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      comment: "Se a máquina passa por auditoria (campo de cadastro, ainda sem uso na lógica do sistema)",
    },
    geradoraReceita: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
      field: "geradora_receita",
      comment: "Se a máquina gera receita diretamente (ficha/venda)",
    },
    categoriaGeradora: {
      type: DataTypes.STRING(20),
      allowNull: true,
      field: "categoria_geradora",
      comment:
        "Quando geradoraReceita=true: TROCADORA (só troca dinheiro por ficha) ou MAQUINA (jogo com prêmio)",
    },
    // Produto da máquina pelo cadastro (o campo nome guarda o nome dele, só
    // para exibir). Máquina com vários produtos: é o primeiro da lista.
    produtoId: {
      type: DataTypes.UUID,
      allowNull: true,
      field: "produto_id",
      references: { model: "produtos", key: "id" },
      onDelete: "SET NULL",
    },
    produtosDaMaquina: {
      type: DataTypes.JSON,
      allowNull: false,
      defaultValue: [],
      field: "produtos_da_maquina",
      comment:
        "Máquina com mais de um produto: [{ produtoId, padrao }] (padrao opcional = quanto deve ter de cada um). Vazio = um produto só (campo nome)",
    },
    entregaPremio: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
      field: "entrega_premio",
      comment:
        "false = máquina não entrega prêmio: sem produto, sem abastecimento e sem contador OUT na movimentação",
    },
    // Trocadora do Blynk (blynk.cloud) desta máquina, para máquina com
    // categoriaGeradora TROCADORA. Vazio: casa pelo nome (services/blynkService.js).
    blynkDeviceId: {
      type: DataTypes.STRING(30),
      allowNull: true,
      field: "blynk_device_id",
    },
    telemetria: {
      type: DataTypes.STRING(100),
      allowNull: true,
      comment: "Identificador de telemetria da máquina (texto livre, reaproveitado entre cadastros)",
    },
    ativo: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    // Excluída depois de inativa, mas com histórico (movimentações, dinheiro,
    // transferências, manutenções): some das listas e o histórico fica
    excluidaEm: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "excluida_em",
    },
  },
  {
    tableName: "maquinas",
    timestamps: true,
  }
);

export default Maquina;
