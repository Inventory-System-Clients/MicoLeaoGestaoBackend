import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import morgan from "morgan";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { sequelize } from "./database/connection.js";
import routes from "./routes/index.js";
import { agendarTarefasAutomaticas } from "./controllers/tarefaController.js";
import { sincronizarLigacoesExistentes } from "./services/agendaSincronizar.js";
import { migrarRotasParaAgenda } from "./services/agendaMigracao.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;
const dataRetentionEnabled = process.env.DATA_RETENTION_ENABLED === "true";

// O Render fica na frente com um proxy: sem isso req.ip é sempre o IP do
// proxy (usado no limite de tentativas do modo segurança e nos logs).
app.set("trust proxy", 1);

// Middlewares
app.use(
  helmet({
    contentSecurityPolicy: false, // Permitir recursos inline para a página de relatório
  }),
);

// Configurar CORS para aceitar localhost e produção
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:5174",
  "https://micoleaogestao.selfmachine.com.br",
  "https://grupogk.selfmachine.com.br",
  process.env.FRONTEND_URL,
]
  .filter(Boolean)
  .map((origin) => origin.replace(/\/$/, "")); // Remove undefined e barra final

const isOriginAllowed = (origin) => {
  if (!origin) return true; // Permitir requisições sem origin (Postman, curl, health checks)
  if (allowedOrigins.includes("*")) return true;

  const normalizedOrigin = origin.replace(/\/$/, "");
  if (allowedOrigins.includes(normalizedOrigin)) return true;

  try {
    const { protocol, hostname } = new URL(normalizedOrigin);
    return protocol === "https:" && hostname.endsWith(".selfmachine.com.br");
  } catch {
    return false;
  }
};

const corsOptions = {
  origin: function (origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Not allowed by CORS: ${origin}`));
    }
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
// Respostas compactadas (gzip): listas e relatórios grandes chegam bem menores
app.use(compression({ threshold: 2048 }));
app.use(morgan("dev"));
app.use(express.json({ limit: "12mb" }));
app.use(express.urlencoded({ extended: true }));

// Servir arquivos estáticos da pasta public
app.use("/public", express.static(path.join(__dirname, "..", "public")));

// Root route
app.get("/", (req, res) => {
  res.json({
    message: "Agarra Mais API",
    version: "1.0.0",
    status: "online",
    endpoints: {
      health: "/health",
      auth: "/api/auth",
      usuarios: "/api/usuarios",
      lojas: "/api/lojas",
      maquinas: "/api/maquinas",
      produtos: "/api/produtos",
      movimentacoes: "/api/movimentacoes",
      relatorios: "/api/relatorios",
    },
  });
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString() });
});

// Routes
app.use("/api", routes);

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);

  if (isOriginAllowed(req.headers.origin)) {
    res.header("Access-Control-Allow-Origin", req.headers.origin);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Credentials", "true");
  }

  res.status(err.status || 500).json({
    error: {
      message: err.message || "Erro interno do servidor",
      status: err.status || 500,
    },
  });
});

// Database connection and server start
const startServer = async () => {
  try {
    await sequelize.authenticate();
    console.log("✅ Conexão com PostgreSQL estabelecida com sucesso!");

    // Sync database - cria novas tabelas/colunas mas não altera existentes
    // Para evitar erros de sintaxe SQL ao adicionar constraints
    // Blynk: a 1ª versão (09/12/2026, manhã) gravava um dia por LOJA; agora é
    // por trocadora (máquina). A tabela só tinha horas de leitura: recria.
    {
      const qi = sequelize.getQueryInterface();
      const colunas = await qi.describeTable("blynk_leituras_diarias").catch(() => null);
      if (colunas && !colunas.maquina_id) {
        await qi.dropTable("blynk_leituras_diarias");
        console.log("♻️ blynk_leituras_diarias recriada (agora por trocadora)");
      }
    }
    await sequelize.sync();
    console.log("✅ Database sincronizado!");
    // Tipo de produto (21/12/2026): todo produto que já existe é Prêmio
    {
      const qi = sequelize.getQueryInterface();
      // Malote ligado à máquina geradora (21/12/2026)
      const colunasMalote = await qi.describeTable("malotes").catch(() => null);
      if (colunasMalote && !colunasMalote.maquina_id) {
        const { DataTypes } = await import("sequelize");
        await qi.addColumn("malotes", "maquina_id", { type: DataTypes.UUID, allowNull: true });
      }
      const colunasProduto = await qi.describeTable("produtos");
      if (!colunasProduto.tipo) {
        const { DataTypes } = await import("sequelize");
        await qi.addColumn("produtos", "tipo", { type: DataTypes.STRING(40), allowNull: false, defaultValue: "Prêmio" });
      }
      const { TipoProduto } = await import("./models/index.js");
      const { TIPOS_INICIAIS } = await import("./utils/tipoProduto.js");
      for (const nome of TIPOS_INICIAIS) await TipoProduto.findOrCreate({ where: { nome } });
    }
    // Financeiro (14/12/2026): colunas novas em contas_pagar/fornecedores,
    // trava da auditoria e plano de contas padrão. Antes de qualquer consulta.
    try {
      const { prepararFinanceiro } = await import("./services/financeiro/esquema.js");
      await prepararFinanceiro();
      const { migrarContasPagasAntigas } = await import("./services/financeiro/titulos.js");
      await migrarContasPagasAntigas(sequelize);
    } catch (erro) {
      console.error("Erro ao preparar o Financeiro:", erro);
    }
    {
      // Trocadora do Blynk ligada à máquina trocadora (tela Blynk). Logo após
      // o sync: qualquer consulta de Maquina já lê essa coluna.
      // (lojas.blynk_device_id, da 1ª versão de 09/12, ficou sem uso.)
      const { DataTypes } = await import("sequelize");
      const colunas = await sequelize.getQueryInterface().describeTable("maquinas");
      // Máquina excluída com histórico (15/12/2026)
      if (!colunas.excluida_em) {
        await sequelize.getQueryInterface().addColumn("maquinas", "excluida_em", { type: DataTypes.DATE, allowNull: true });
        console.log("✅ Coluna excluida_em adicionada em maquinas!");
      }
      if (!colunas.blynk_device_id) {
        await sequelize.getQueryInterface().addColumn("maquinas", "blynk_device_id", { type: DataTypes.STRING(30), allowNull: true });
        console.log("✅ Coluna blynk_device_id adicionada em maquinas!");
      }
      // Máquina ligada ao produto pelo cadastro (antes só pelo nome)
      if (!colunas.produto_id) {
        await sequelize.getQueryInterface().addColumn("maquinas", "produto_id", {
          type: DataTypes.UUID,
          allowNull: true,
          references: { model: "produtos", key: "id" },
          onDelete: "SET NULL",
        });
        console.log("✅ Coluna produto_id adicionada em maquinas!");
      }
      // Tarefa ligada a uma campanha (09/12/2026). Antes das consultas de Tarefa.
      const colunasTarefas = await sequelize.getQueryInterface().describeTable("tarefas");
      if (!colunasTarefas.campanha_id) {
        await sequelize.getQueryInterface().addColumn("tarefas", "campanha_id", { type: DataTypes.UUID, allowNull: true });
        console.log("✅ Coluna campanha_id adicionada em tarefas!");
      }
      // Urgência (verde/amarelo/vermelho) em tarefas e manutenções (15/12/2026)
      if (!colunasTarefas.urgencia) {
        await sequelize.getQueryInterface().addColumn("tarefas", "urgencia", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "BAIXA" });
        console.log("✅ Coluna urgencia adicionada em tarefas!");
      }
      const colunasManutencoes = await sequelize.getQueryInterface().describeTable("manutencoes");
      if (!colunasManutencoes.urgencia) {
        await sequelize.getQueryInterface().addColumn("manutencoes", "urgencia", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "BAIXA" });
        console.log("✅ Coluna urgencia adicionada em manutencoes!");
      }
      const colunasRepeticoes = await sequelize.getQueryInterface().describeTable("tarefa_repeticoes").catch(() => null);
      if (colunasRepeticoes && !colunasRepeticoes.urgencia) {
        await sequelize.getQueryInterface().addColumn("tarefa_repeticoes", "urgencia", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "BAIXA" });
        console.log("✅ Coluna urgencia adicionada em tarefa_repeticoes!");
      }
    }
    // Liga as máquinas que ainda não têm produto_id e acerta o nome das
    // ligadas (idempotente: só mexe no que está diferente)
    try {
      const { vincularMaquinasAosProdutos } = await import("./services/vinculoMaquinaProduto.js");
      const vinculo = await vincularMaquinasAosProdutos();
      console.log(
        `🔗 Máquina x produto: ${vinculo.ligadas.length} ligada(s), ${vinculo.nomeAcertado.length} nome(s) acertado(s), ${vinculo.semProduto.length} sem produto achado`,
      );
    } catch (erro) {
      console.error("Erro ao ligar máquinas aos produtos:", erro.message);
    }
    // Extintor e contrato vencendo viram tarefa (Análise > Tarefas)
    agendarTarefasAutomaticas();

    const queryInterface = sequelize.getQueryInterface();

    {
      // Acessos personalizáveis por usuário (ver src/permissoes). Fica logo
      // após o sync: as consultas de Usuario mais abaixo já leem essa coluna.
      const { DataTypes } = await import("sequelize");
      const colunasUsuarios = await queryInterface.describeTable("usuarios");
      if (!colunasUsuarios.acessos_personalizados) {
        await queryInterface.addColumn("usuarios", "acessos_personalizados", {
          type: DataTypes.JSONB,
          allowNull: false,
          defaultValue: {},
        });
        console.log("✅ Coluna acessos_personalizados adicionada aos usuários!");
      }
      // Veículos: placa (opcional) — tela de Veículos refeita em 07/12/2026
      const colunasVeiculos = await queryInterface.describeTable("veiculos");
      if (!colunasVeiculos.placa) {
        await queryInterface.addColumn("veiculos", "placa", { type: DataTypes.STRING(10), allowNull: true });
        console.log("✅ Coluna placa adicionada aos veículos!");
      }
      // Jornada diária do ponto (minutos)
      if (!colunasUsuarios.jornada_diaria_minutos) {
        await queryInterface.addColumn("usuarios", "jornada_diaria_minutos", {
          type: DataTypes.INTEGER,
          allowNull: false,
          defaultValue: 480,
        });
        console.log("✅ Coluna jornada_diaria_minutos adicionada aos usuários!");
      }
      // Ponto: escala, salário e diária
      for (const [coluna, definicao] of [
        ["escala", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "DIARIA" }],
        ["dias_trabalho", { type: DataTypes.JSONB, allowNull: false, defaultValue: [0, 1, 2, 3, 4, 5, 6] }],
        ["escala_inicio", { type: DataTypes.DATEONLY, allowNull: true }],
        ["salario", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
        ["valor_diaria", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
      ]) {
        if (!colunasUsuarios[coluna]) {
          await queryInterface.addColumn("usuarios", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada aos usuários!`);
        }
      }
      // Padrão dos dias de trabalho passou de seg-sáb para todos os dias (domingo
      // não é folga automática). Roda uma vez: enquanto o padrão antigo estiver na
      // coluna, passa quem ainda está no padrão antigo para todos os dias
      const [[padraoDias]] = await sequelize.query(
        "SELECT column_default FROM information_schema.columns WHERE table_name = 'usuarios' AND column_name = 'dias_trabalho'",
      );
      if (String(padraoDias?.column_default || "").replace(/\s/g, "").startsWith("'[1,2,3,4,5,6]'")) {
        await sequelize.query(`UPDATE usuarios SET dias_trabalho = '[0,1,2,3,4,5,6]'::jsonb WHERE dias_trabalho = '[1,2,3,4,5,6]'::jsonb`);
        await sequelize.query(`ALTER TABLE usuarios ALTER COLUMN dias_trabalho SET DEFAULT '[0,1,2,3,4,5,6]'::jsonb`);
        console.log("✅ Dias de trabalho padrão: todos os dias");
      }
      // Período do calendário pode ser feriado (vale no ponto: extra 100%)
      const colunasPeriodos = await queryInterface.describeTable("periodos_calendario").catch(() => null);
      if (colunasPeriodos && !colunasPeriodos.feriado) {
        await queryInterface.addColumn("periodos_calendario", "feriado", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
        console.log("✅ Coluna feriado adicionada aos períodos do calendário!");
      }
      // Chefe do setor (manutenção)
      if (!colunasUsuarios.chefe_setor) {
        await queryInterface.addColumn("usuarios", "chefe_setor", {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        });
        console.log("✅ Coluna chefe_setor adicionada aos usuários!");
      }
      // Lacre: histórico das tentativas erradas na conferência (08/12/2026)
      const colunasLacres = await queryInterface.describeTable("lacres").catch(() => null);
      if (colunasLacres && !colunasLacres.tentativas) {
        await queryInterface.addColumn("lacres", "tentativas", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] });
        console.log("✅ Coluna tentativas adicionada aos lacres!");
      }
      // Fim do "Divergente" (08/12/2026): lacre com número errado volta para
      // "em trânsito" e o número digitado vai para o histórico de tentativas.
      // Só mexe nos que ainda estão DIVERGENTE, então rodar de novo não faz nada.
      if (colunasLacres) {
        const [, migrados] = await sequelize.query(`
          UPDATE lacres l SET
            status = 'EM_TRANSITO',
            tentativas = COALESCE(l.tentativas, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'numeroDigitado', l."numeroDigitado",
              'usuarioId', l."conferidoPorId",
              'usuarioNome', (SELECT u.nome FROM usuarios u WHERE u.id = l."conferidoPorId"),
              'em', l."conferidoEm"
            )),
            "numeroDigitado" = NULL,
            "conferidoPorId" = NULL,
            "conferidoEm" = NULL,
            "updatedAt" = NOW()
          WHERE l.status = 'DIVERGENTE'
        `);
        const qtd = Number(migrados?.rowCount ?? migrados ?? 0);
        if (qtd > 0) console.log(`✅ ${qtd} lacre(s) divergente(s) voltaram para em trânsito com o histórico.`);
      }
      // Custo anterior no histórico de custo (08/12/2026): excluir/desfazer
      // compra volta o custo certo mesmo sem outra linha no histórico
      const colunasCustoHist = await queryInterface.describeTable("produto_custo_historico").catch(() => null);
      if (colunasCustoHist && !colunasCustoHist.custoAnterior) {
        await queryInterface.addColumn("produto_custo_historico", "custoAnterior", { type: DataTypes.DECIMAL(10, 2), allowNull: true });
        console.log("✅ Coluna custoAnterior adicionada ao histórico de custo!");
      }
      // Subcategoria do produto (08/12/2026)
      const colunasProdutos = await queryInterface.describeTable("produtos");
      if (!colunasProdutos.subcategoria) {
        await queryInterface.addColumn("produtos", "subcategoria", { type: DataTypes.STRING(50), allowNull: true });
        console.log("✅ Coluna subcategoria adicionada aos produtos!");
      }
      // Personalização do ponto por usuário (08/12/2026)
      for (const coluna of ["sem_ponto", "ponto_so_no_local"]) {
        if (!colunasUsuarios[coluna]) {
          await queryInterface.addColumn("usuarios", coluna, { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
          console.log(`✅ Coluna ${coluna} adicionada aos usuários!`);
        }
      }

      // Rotas: período previsto, períodos das pessoas, carro devolvido antes de
      // finalizar e horários de chegada/saída em cada parada
      const colunasRoteiros = await queryInterface.describeTable("roteiros");
      for (const [coluna, definicao] of [
        ["previsao_fim", { type: DataTypes.DATE, allowNull: true }],
        ["periodos", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }],
        ["veiculo_devolvido_em", { type: DataTypes.DATE, allowNull: true }],
      ]) {
        if (!colunasRoteiros[coluna]) {
          await queryInterface.addColumn("roteiros", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada às rotas!`);
        }
      }
      const colunasRoteiroItens = await queryInterface.describeTable("roteiro_itens");
      for (const [coluna, definicao] of [
        ["chegada_em", { type: DataTypes.DATE, allowNull: true }],
        ["chegada_origem", { type: DataTypes.STRING(20), allowNull: true }],
        ["saida_em", { type: DataTypes.DATE, allowNull: true }],
      ]) {
        if (!colunasRoteiroItens[coluna]) {
          await queryInterface.addColumn("roteiro_itens", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada às paradas das rotas!`);
        }
      }

      // Shopping: loja dentro do shopping e máquina avulsa (Loja tipo AVULSA).
      // (maquinas.shopping_id, criada na 1ª versão, ficou sem uso.)
      const colunasLojasShopping = await queryInterface.describeTable("lojas");
      if (!colunasLojasShopping.shopping_id) {
        await queryInterface.addColumn("lojas", "shopping_id", { type: DataTypes.UUID, allowNull: true });
        console.log("✅ Coluna shopping_id adicionada em lojas!");
      }
      // Máquina sem loja = Depósito Principal (é o mesmo lugar). Máquina que
      // tenha sido posta na loja "Depósito Principal" volta a ficar sem loja.
      const [, maquinasNoDeposito] = await sequelize.query(`
        UPDATE maquinas SET "lojaId" = NULL,
               status_operacao = CASE WHEN status_operacao = 'EM_OPERACAO' THEN 'PARADA' ELSE status_operacao END
         WHERE "lojaId" IN (SELECT id FROM lojas WHERE lower(trim(nome)) IN ('deposito principal', 'depósito principal'))`);
      if (maquinasNoDeposito?.rowCount) {
        console.log(`✅ ${maquinasNoDeposito.rowCount} máquina(s) da loja Depósito Principal passaram para o depósito (sem loja)`);
      }
      // Campanhas (15/12/2026): fim indeterminado, vários responsáveis, diárias e terceiros
      await sequelize.query(`ALTER TABLE campanhas ALTER COLUMN data_fim DROP NOT NULL`);
      const colunasCampanhas = await queryInterface.describeTable("campanhas");
      if (!colunasCampanhas.responsavel_ids) {
        await queryInterface.addColumn("campanhas", "responsavel_ids", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] });
        await sequelize.query(
          `UPDATE campanhas SET responsavel_ids = jsonb_build_array(responsavel_id::text) WHERE responsavel_id IS NOT NULL`,
        );
        console.log("✅ Coluna responsavel_ids adicionada em campanhas!");
      }
      await sequelize.query(`ALTER TABLE campanha_pessoas ALTER COLUMN usuario_id DROP NOT NULL`);
      // Gasto da campanha puxado do sistema (gasto variável ou conta a pagar)
      const colunasCampanhaCustos = await queryInterface.describeTable("campanha_custos");
      for (const [coluna, definicao] of [
        ["origem", { type: DataTypes.STRING(20), allowNull: true }],
        ["origem_id", { type: DataTypes.UUID, allowNull: true }],
      ]) {
        if (!colunasCampanhaCustos[coluna]) {
          await queryInterface.addColumn("campanha_custos", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada em campanha_custos!`);
        }
      }
      const colunasCampanhaPessoas = await queryInterface.describeTable("campanha_pessoas");
      for (const [coluna, definicao] of [
        ["nome_externo", { type: DataTypes.STRING(120), allowNull: true }],
        ["forma", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "HORA" }],
        ["dias", { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 }],
        ["valor_diaria", { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 }],
      ]) {
        if (!colunasCampanhaPessoas[coluna]) {
          await queryInterface.addColumn("campanha_pessoas", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada em campanha_pessoas!`);
        }
      }
      // Número do malote (a bolsa), além do lacre
      const colunasMalotes = await queryInterface.describeTable("malotes");
      if (!colunasMalotes.numero_malote) {
        await queryInterface.addColumn("malotes", "numero_malote", { type: DataTypes.STRING(50), allowNull: true });
        console.log("✅ Coluna numero_malote adicionada em malotes!");
      }
      // Produto montado: componente pode ser produto, insumo ou peça
      const colunasComposicao = await queryInterface.describeTable("composicao_produtos");
      if (!colunasComposicao.tipo) {
        await queryInterface.addColumn("composicao_produtos", "tipo", { type: DataTypes.STRING(10), allowNull: false, defaultValue: "PRODUTO" });
        console.log("✅ Coluna tipo adicionada em composicao_produtos!");
      }
      await sequelize.query(`ALTER TABLE composicao_produtos DROP CONSTRAINT IF EXISTS composicao_produtos_componente_id_fkey`);
      if (String(colunasComposicao.quantidade_por_unidade?.type || "").toUpperCase().includes("INT")) {
        await sequelize.query(`ALTER TABLE composicao_produtos ALTER COLUMN quantidade_por_unidade TYPE DECIMAL(12,4)`);
        console.log("✅ composicao_produtos.quantidade_por_unidade agora aceita decimal");
      }
      // Manutenção para várias pessoas
      const colunasManutencoes = await queryInterface.describeTable("manutencoes");
      if (!colunasManutencoes.destinatariosIds) {
        await queryInterface.addColumn("manutencoes", "destinatariosIds", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] });
        console.log("✅ Coluna destinatariosIds adicionada às manutenções!");
      }
      // Ocorrências juntadas, peças necessárias e dia previsto
      for (const [coluna, definicao] of [
        ["ocorrencias", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }],
        ["pecasNecessarias", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }],
        ["dataPrevista", { type: DataTypes.DATEONLY, allowNull: true }],
      ]) {
        if (!colunasManutencoes[coluna]) {
          await queryInterface.addColumn("manutencoes", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada às manutenções!`);
        }
      }

      // Tarefas com várias pessoas: o responsável de cada tarefa antiga entra na lista
      const colunasTarefasPessoas = await queryInterface.describeTable("tarefas");
      if (!colunasTarefasPessoas.pessoas_ids) {
        await queryInterface.addColumn("tarefas", "pessoas_ids", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] });
        await sequelize.query(
          `UPDATE tarefas SET pessoas_ids = jsonb_build_array(responsavel_id::text) WHERE responsavel_id IS NOT NULL`,
        );
        console.log("✅ Coluna pessoas_ids adicionada às tarefas!");
      }

      // Rotas com várias pessoas: o motorista de cada rota antiga entra na lista
      await sequelize.query(`
        INSERT INTO roteiro_usuarios (id, roteiro_id, usuario_id, created_at, updated_at)
        SELECT gen_random_uuid(), r.id, r.usuario_id, now(), now()
        FROM roteiros r
        WHERE r.usuario_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM roteiro_usuarios ru WHERE ru.roteiro_id = r.id AND ru.usuario_id = r.usuario_id
          )
      `);

      const colunasProjetos = await queryInterface.describeTable("projetos_loja");
      if (!colunasProjetos.shopping_id) {
        await queryInterface.addColumn("projetos_loja", "shopping_id", { type: DataTypes.UUID, allowNull: true });
        console.log("✅ Coluna shopping_id adicionada em projetos_loja!");
      }
      if (!colunasLojasShopping.estoque_loja_id) {
        await queryInterface.addColumn("lojas", "estoque_loja_id", { type: DataTypes.UUID, allowNull: true });
        console.log("✅ Coluna estoque_loja_id adicionada em lojas!");
      }
      if (!colunasLojasShopping.tipo) {
        await queryInterface.addColumn("lojas", "tipo", { type: DataTypes.STRING(20), allowNull: false, defaultValue: "LOJA" });
        console.log("✅ Coluna tipo adicionada em lojas!");
      }

      // Tarefa de período (de um dia até outro)
      const colunasTarefas = await queryInterface.describeTable("tarefas");
      if (!colunasTarefas.data_fim) {
        await queryInterface.addColumn("tarefas", "data_fim", { type: DataTypes.DATEONLY, allowNull: true });
        console.log("✅ Coluna data_fim adicionada às tarefas!");
      }

      // Agenda do dia (rotas viraram tarefas por dia): horário, ordem no dia,
      // repetição e dados da visita à loja
      const novasAgenda = [
        ["hora", { type: DataTypes.STRING(5), allowNull: true }],
        ["ordem", { type: DataTypes.INTEGER, allowNull: true }],
        ["repeticao_id", { type: DataTypes.INTEGER, allowNull: true }],
        ["visita", { type: DataTypes.JSONB, allowNull: true }],
      ];
      for (const [coluna, definicao] of novasAgenda) {
        if (!colunasTarefas[coluna]) {
          await queryInterface.addColumn("tarefas", coluna, definicao);
          console.log(`✅ Coluna ${coluna} adicionada às tarefas!`);
        }
      }
      await sequelize.query(
        `CREATE INDEX IF NOT EXISTS tarefas_repeticao_id ON tarefas (repeticao_id)`,
      );

      // Rotas do motorista (roteiros com início/fim) e envio ligado à rota
      const colunasRoteirosRota = await queryInterface.describeTable("roteiros");
      const novasRoteiros = [
        ["data_inicio", { type: DataTypes.DATE, allowNull: true }],
        ["data_fim", { type: DataTypes.DATE, allowNull: true }],
        ["status", { type: DataTypes.STRING(20), allowNull: false, defaultValue: "AGENDADA" }],
        ["iniciada_em", { type: DataTypes.DATE, allowNull: true }],
        ["km_inicial", { type: DataTypes.INTEGER, allowNull: true }],
        ["km_final", { type: DataTypes.INTEGER, allowNull: true }],
        ["criado_por_id", { type: DataTypes.UUID, allowNull: true }],
      ];
      for (const [coluna, definicao] of novasRoteiros) {
        if (!colunasRoteirosRota[coluna]) {
          await queryInterface.addColumn("roteiros", coluna, definicao);
        }
      }
      const colunasEnvios = await queryInterface.describeTable("envios");
      if (!colunasEnvios.roteiroId) {
        await queryInterface.addColumn("envios", "roteiroId", { type: DataTypes.UUID, allowNull: true });
      }
      // Agenda do dia: envio ligado à visita (tarefa) de quem leva
      if (!colunasEnvios.tarefaId) {
        await queryInterface.addColumn("envios", "tarefaId", { type: DataTypes.INTEGER, allowNull: true });
        console.log("✅ Coluna tarefaId adicionada aos envios!");
      }
      if (colunasEnvios.transportadorId && colunasEnvios.transportadorId.allowNull === false) {
        await sequelize.query('ALTER TABLE envios ALTER COLUMN "transportadorId" DROP NOT NULL;');
      }

      // Movimentação em passos: foto do relógio e checklist da visita
      const colunasMovimentacoes = await queryInterface.describeTable("movimentacoes");
      if (!colunasMovimentacoes.foto_relogio_url) {
        await queryInterface.addColumn("movimentacoes", "foto_relogio_url", {
          type: DataTypes.TEXT,
          allowNull: true,
        });
      }
      if (!colunasMovimentacoes.checklist) {
        await queryInterface.addColumn("movimentacoes", "checklist", {
          type: DataTypes.JSONB,
          allowNull: true,
        });
      }
    }

    // Até 07/12/2026 usuarios.role era um ENUM; virou texto (cadastro de
    // perfis, mais abaixo). Estes ajustes antigos do ENUM só rodam enquanto
    // ele existir (banco ainda não convertido).
    const [[{ existe: enumRoleExiste }]] = await sequelize.query(
      `SELECT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_usuarios_role') AS existe`,
    );
    if (enumRoleExiste) {
      for (const perfil of [
        "DESENVOLVEDOR",
        "FUNCIONARIO_ESTOQUE",
        "FUNCIONARIO_CADASTRO",
        "CONSULTOR_VENDAS",
        "MOTORISTA",
        "ABASTECEDOR",
        "FINANCEIRO",
        "GERENTE_VENDAS",
      ]) {
        await sequelize.query(`ALTER TYPE "enum_usuarios_role" ADD VALUE IF NOT EXISTS '${perfil}';`);
      }
    }

    {
      // Perfil "Funcionário de Fábrica" foi descontinuado: as tarefas de
      // fábrica (insumos, receitas, pedidos de pelúcia) passaram a ser
      // feitas pelo Funcionário de Estoque. Migra quem ainda estiver com
      // o perfil antigo e remove o valor do enum do Postgres. Idempotente:
      // só roda se o enum ainda tiver o valor antigo.
      const [enumRows] = await sequelize.query(`
        SELECT e.enumlabel FROM pg_type t
        JOIN pg_enum e ON t.oid = e.enumtypid
        WHERE t.typname = 'enum_usuarios_role'
        ORDER BY e.enumsortorder
      `);
      const roleLabels = enumRows.map((linha) => linha.enumlabel);

      if (roleLabels.includes("FUNCIONARIO_FABRICA")) {
        const novosLabels = roleLabels.filter(
          (label) => label !== "FUNCIONARIO_FABRICA",
        );
        const listaEnumSql = novosLabels
          .map((label) => `'${label}'`)
          .join(", ");

        await sequelize.query(`
          ALTER TABLE usuarios ALTER COLUMN role DROP DEFAULT;
          ALTER TABLE usuarios ALTER COLUMN role TYPE VARCHAR(30) USING role::text;
          UPDATE usuarios SET role = 'FUNCIONARIO_ESTOQUE' WHERE role = 'FUNCIONARIO_FABRICA';
          DROP TYPE IF EXISTS "enum_usuarios_role";
          CREATE TYPE "enum_usuarios_role" AS ENUM (${listaEnumSql});
          ALTER TABLE usuarios ALTER COLUMN role TYPE "enum_usuarios_role" USING role::"enum_usuarios_role";
          ALTER TABLE usuarios ALTER COLUMN role SET DEFAULT 'FUNCIONARIO';
        `);
        console.log(
          "✅ Perfil Funcionário de Fábrica removido: usuários migrados para Funcionário de Estoque!",
        );
      }
    }

    {
      // Transportador deixou de ser um usuário com login: agora é só um
      // nome cadastrado (tabela `transportadores`, sem autenticação). Solta
      // a FK antiga de envios.transportadorId -> usuarios (se ainda
      // apontar pra lá), migra quem hoje tem perfil ENTREGADOR pra um
      // registro de Transportador (reaproveitando o nome nos envios já
      // feitos), desativa a conta (não loga mais) e garante a FK nova
      // apontando pra transportadores. Idempotente.
      const [fkAntigas] = await sequelize.query(`
        SELECT tc.constraint_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
          AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON tc.constraint_name = ccu.constraint_name
          AND tc.table_schema = ccu.table_schema
        WHERE tc.table_name = 'envios'
          AND tc.constraint_type = 'FOREIGN KEY'
          AND kcu.column_name = 'transportadorId'
          AND ccu.table_name = 'usuarios'
      `);
      for (const fk of fkAntigas) {
        await sequelize.query(
          `ALTER TABLE envios DROP CONSTRAINT IF EXISTS "${fk.constraint_name}"`,
        );
      }

      const { Usuario, Envio, Transportador } = await import(
        "./models/index.js"
      );

      // Depois que o enum perde o valor ENTREGADOR (bloco mais abaixo), o
      // Postgres rejeita QUALQUER comparação com o literal 'ENTREGADOR' —
      // não dá pra simplesmente filtrar e não achar nada, a query falha
      // antes disso. Por isso o find só roda enquanto o valor ainda existe
      // no tipo do enum.
      const [enumRowsAntesEntregador] = await sequelize.query(`
        SELECT e.enumlabel FROM pg_type t
        JOIN pg_enum e ON t.oid = e.enumtypid
        WHERE t.typname = 'enum_usuarios_role'
      `);
      const enumAindaTemEntregador = enumRowsAntesEntregador.some(
        (linha) => linha.enumlabel === "ENTREGADOR",
      );

      const entregadores = enumAindaTemEntregador
        ? await Usuario.findAll({ where: { role: "ENTREGADOR" } })
        : [];

      for (const usuarioEntregador of entregadores) {
        let transportador = await Transportador.findOne({
          where: { nome: usuarioEntregador.nome },
        });
        if (!transportador) {
          transportador = await Transportador.create({
            nome: usuarioEntregador.nome,
          });
        }

        await Envio.update(
          { transportadorId: transportador.id },
          { where: { transportadorId: usuarioEntregador.id } },
        );

        await usuarioEntregador.update({ ativo: false, role: "FUNCIONARIO" });
      }

      if (entregadores.length > 0) {
        console.log(
          `✅ ${entregadores.length} conta(s) de entregador migradas para transportador (cadastro simples) e desativadas!`,
        );
      }

      const [fkNovas] = await sequelize.query(`
        SELECT tc.constraint_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.constraint_column_usage ccu
          ON tc.constraint_name = ccu.constraint_name
          AND tc.table_schema = ccu.table_schema
        WHERE tc.table_name = 'envios'
          AND tc.constraint_type = 'FOREIGN KEY'
          AND ccu.table_name = 'transportadores'
      `);
      if (fkNovas.length === 0) {
        await sequelize.query(`
          ALTER TABLE envios
          ADD CONSTRAINT envios_transportadorid_transportadores_fkey
          FOREIGN KEY ("transportadorId") REFERENCES transportadores(id);
        `);
      }
    }

    {
      // Remove o valor ENTREGADOR do enum de roles — ninguém mais loga
      // como entregador (virou o cadastro simples de Transportador acima).
      // Idempotente: só roda se o enum ainda tiver o valor antigo.
      const [enumRowsEntregador] = await sequelize.query(`
        SELECT e.enumlabel FROM pg_type t
        JOIN pg_enum e ON t.oid = e.enumtypid
        WHERE t.typname = 'enum_usuarios_role'
        ORDER BY e.enumsortorder
      `);
      const roleLabelsEntregador = enumRowsEntregador.map(
        (linha) => linha.enumlabel,
      );

      if (roleLabelsEntregador.includes("ENTREGADOR")) {
        const novosLabelsEntregador = roleLabelsEntregador.filter(
          (label) => label !== "ENTREGADOR",
        );
        const listaEnumSqlEntregador = novosLabelsEntregador
          .map((label) => `'${label}'`)
          .join(", ");

        await sequelize.query(`
          ALTER TABLE usuarios ALTER COLUMN role DROP DEFAULT;
          ALTER TABLE usuarios ALTER COLUMN role TYPE VARCHAR(30) USING role::text;
          UPDATE usuarios SET role = 'FUNCIONARIO' WHERE role = 'ENTREGADOR';
          DROP TYPE IF EXISTS "enum_usuarios_role";
          CREATE TYPE "enum_usuarios_role" AS ENUM (${listaEnumSqlEntregador});
          ALTER TABLE usuarios ALTER COLUMN role TYPE "enum_usuarios_role" USING role::"enum_usuarios_role";
          ALTER TABLE usuarios ALTER COLUMN role SET DEFAULT 'FUNCIONARIO';
        `);
        console.log(
          "✅ Perfil Entregador removido: enum atualizado!",
        );
      }
    }

    {
      // Cadastro de perfis (07/12/2026): usuarios.role deixa de ser ENUM e vira
      // texto com a chave do perfil (tabela `perfis`), para aceitar perfis
      // novos. Os valores não mudam. Idempotente: só converte enquanto a
      // coluna ainda for do tipo ENUM.
      const [[colunaRole]] = await sequelize.query(`
        SELECT data_type, udt_name FROM information_schema.columns
        WHERE table_name = 'usuarios' AND column_name = 'role'
      `);
      if (colunaRole?.udt_name === "enum_usuarios_role") {
        await sequelize.transaction(async (transaction) => {
          await sequelize.query(
            `ALTER TABLE usuarios ALTER COLUMN role DROP DEFAULT;
             ALTER TABLE usuarios ALTER COLUMN role TYPE VARCHAR(40) USING role::text;
             ALTER TABLE usuarios ALTER COLUMN role SET DEFAULT 'FUNCIONARIO';
             DROP TYPE IF EXISTS "enum_usuarios_role";`,
            { transaction },
          );
        });
        console.log("✅ Perfil do usuário (usuarios.role) convertido de ENUM para texto!");
      }
      // Perfis: coluna nova das "permissões novas" já aplicadas
      const colunasPerfis = await queryInterface.describeTable("perfis");
      if (!colunasPerfis.novidades_aplicadas) {
        const { DataTypes } = await import("sequelize");
        await queryInterface.addColumn("perfis", "novidades_aplicadas", {
          type: DataTypes.JSONB,
          allowNull: false,
          defaultValue: [],
        });
      }
      // Vídeo de treinamento pode ser de qualquer perfil (chave até 40 letras)
      const colunasVideos = await queryInterface.describeTable("treinamento_videos").catch(() => null);
      if (colunasVideos?.tipo_usuario && /\(30\)/.test(colunasVideos.tipo_usuario.type)) {
        await sequelize.query('ALTER TABLE "treinamento_videos" ALTER COLUMN "tipo_usuario" TYPE VARCHAR(40)');
      }
      // Cria os perfis de antes no cadastro (mesmos acessos) e carrega na memória
      const { semearPerfis } = await import("./services/perfisIniciais.js");
      await semearPerfis();
      // Mudança feita por outra instância do servidor chega em até 1 minuto
      const { recarregarPerfis } = await import("./permissoes/perfisCache.js");
      setInterval(() => recarregarPerfis().catch((e) => console.error("[perfis] recarregar:", e.message)), 60000).unref();
      // Blynk: grava o dia de cada trocadora a cada 20 min (histórico por dia
      // da tela Blynk). Só com BLYNK_EMAIL/BLYNK_PASSWORD e fora do simulado.
      const { registrarLeiturasBlynk } = await import("./controllers/blynkController.js");
      setInterval(
        () => registrarLeiturasBlynk().catch((e) => console.error("[Blynk] leitura automática:", e.message)),
        20 * 60 * 1000,
      ).unref();
      setTimeout(() => registrarLeiturasBlynk().catch((e) => console.error("[Blynk] leitura automática:", e.message)), 60000).unref();
      // Máquina offline: a cada 2 min olha trocadoras e Vending Pago. Vira
      // alerta no sino de Alertas e, se ligado (Desenvolvimento → WhatsApp),
      // mensagem no WhatsApp. Colunas novas de 10/12/2026 em alertas_offline:
      const colunasOffline = await queryInterface.describeTable("alertas_offline").catch(() => null);
      if (colunasOffline && !colunasOffline.maquina_id) {
        const { DataTypes } = await import("sequelize");
        await queryInterface.addColumn("alertas_offline", "maquina_id", { type: DataTypes.UUID, allowNull: true });
        await queryInterface.addColumn("alertas_offline", "loja_id", { type: DataTypes.UUID, allowNull: true });
      }
      const { verificarOffline } = await import("./services/whatsappAlertas.js");
      const vigiaOffline = () => verificarOffline().catch((e) => console.error("[alerta offline] vigia:", e.message));
      setInterval(vigiaOffline, 2 * 60 * 1000).unref();
      setTimeout(vigiaOffline, 45 * 1000).unref();
      // Notificação no celular (16/12/2026): a cada 5 min avisa alerta novo
      // no sino de quem ativou (Alertas → Notificações neste aparelho)
      const { verificarAlertasPush } = await import("./services/notificacoesPush.js");
      setInterval(() => verificarAlertasPush(), 5 * 60 * 1000).unref();
      setTimeout(() => verificarAlertasPush(), 90 * 1000).unref();
      // Configurações (Desenvolvimento → Configurações): mesmo esquema
      const { recarregarConfiguracoes } = await import("./services/configuracoes.js");
      await recarregarConfiguracoes();
      setInterval(
        () => recarregarConfiguracoes().catch((e) => console.error("[configuracoes] recarregar:", e.message)),
        60000,
      ).unref();
    }

    {
      // Semeia o catálogo de Tipo de Máquina a partir dos valores de
      // `tipo` já usados nas máquinas cadastradas — assim quem já tinha
      // "Garra", "Poltrona" etc. digitado à mão continua vendo essas
      // opções no select novo, sem precisar recadastrar nada. Idempotente:
      // só cria o que ainda não existe no catálogo.
      const { Op } = await import("sequelize");
      const { Maquina, TipoMaquina } = await import("./models/index.js");

      const maquinasComTipo = await Maquina.findAll({
        attributes: ["tipo", "capacidadePadrao"],
        where: { tipo: { [Op.ne]: null } },
        raw: true,
      });

      const capacidadePorTipo = new Map();
      for (const maquina of maquinasComTipo) {
        const nomeTipo = String(maquina.tipo || "").trim();
        if (!nomeTipo || capacidadePorTipo.has(nomeTipo)) continue;
        capacidadePorTipo.set(nomeTipo, maquina.capacidadePadrao || 100);
      }

      let tiposCriados = 0;
      for (const [nomeTipo, capacidadePadrao] of capacidadePorTipo) {
        const [, criado] = await TipoMaquina.findOrCreate({
          where: { nome: nomeTipo },
          defaults: { capacidadePadrao },
        });
        if (criado) tiposCriados++;
      }

      if (tiposCriados > 0) {
        console.log(
          `✅ ${tiposCriados} tipo(s) de máquina migrados pro catálogo novo!`,
        );
      }
    }

    const colunasMaquinas = await queryInterface.describeTable("maquinas");
    const colunasLojas = await queryInterface.describeTable("lojas");

    {
      if (colunasMaquinas.lojaId?.allowNull === false) {
        // queryInterface.changeColumn com "references" não estava emitindo o
        // DROP NOT NULL no Postgres (só recriava a FK) — por isso o SQL direto.
        await sequelize.query(
          'ALTER TABLE "maquinas" ALTER COLUMN "lojaId" DROP NOT NULL;',
        );
        console.log("✅ Coluna lojaId das máquinas agora aceita sem loja!");
      }
    }

    // Criar admin padrão se não existir
    if (!colunasMaquinas.jogadas_boas_por_pelucia) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("maquinas", "jogadas_boas_por_pelucia", {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: true,
        comment: "Quantidade ideal de jogadas para sair uma pelúcia",
      });
      console.log(
        "âÅ“… Coluna de jogadas boas por pelúcia adicionada às máquinas!",
      );
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasNovasMaquinas = [
        [
          "status_operacao",
          {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "EM_OPERACAO",
          },
        ],
        [
          "datas_auditoria",
          {
            type: DataTypes.JSON,
            allowNull: false,
            defaultValue: [],
          },
        ],
        [
          "motivo_parada",
          {
            type: DataTypes.TEXT,
            allowNull: true,
          },
        ],
        [
          "auditoria",
          {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          },
        ],
        [
          "entrega_premio",
          {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: true,
          },
        ],
        [
          "produtos_da_maquina",
          {
            type: DataTypes.JSON,
            allowNull: false,
            defaultValue: [],
          },
        ],
        [
          "geradora_receita",
          {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: true,
          },
        ],
        [
          "categoria_geradora",
          {
            type: DataTypes.STRING(20),
            allowNull: true,
          },
        ],
        [
          "telemetria",
          {
            type: DataTypes.STRING(100),
            allowNull: true,
          },
        ],
        [
          "valor_jogada",
          {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
          },
        ],
        [
          "custo_aquisicao",
          {
            type: DataTypes.DECIMAL(10, 2),
            allowNull: true,
          },
        ],
      ];

      for (const [nomeColuna, definicao] of colunasNovasMaquinas) {
        if (!colunasMaquinas[nomeColuna]) {
          await queryInterface.addColumn("maquinas", nomeColuna, definicao);
          console.log(`✅ Coluna ${nomeColuna} adicionada às máquinas!`);
        }
      }

      // Máquina com mais de um produto: quanto tinha de cada um antes de abastecer
      const colunasMovProdutos = await queryInterface.describeTable("movimentacao_produtos");
      if (!colunasMovProdutos.quantidade_atual) {
        await queryInterface.addColumn("movimentacao_produtos", "quantidade_atual", {
          type: DataTypes.INTEGER,
          allowNull: true,
        });
        console.log("✅ Coluna quantidade_atual adicionada em movimentacao_produtos!");
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const tabelas = await queryInterface.showAllTables();
      if (tabelas.includes("roteiros")) {
        const colunasRoteiros = await queryInterface.describeTable("roteiros");
        const colunasResetRoteiros = [
          [
            "dia_semana_reset",
            { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
          ],
          [
            "hora_reset",
            { type: DataTypes.STRING(5), allowNull: false, defaultValue: "23:59" },
          ],
          ["ultimo_reset_em", { type: DataTypes.DATE, allowNull: true }],
        ];

        for (const [nomeColuna, definicao] of colunasResetRoteiros) {
          if (!colunasRoteiros[nomeColuna]) {
            await queryInterface.addColumn("roteiros", nomeColuna, definicao);
            console.log(`✅ Coluna ${nomeColuna} adicionada aos roteiros!`);
          }
        }

        // Migração: diaSemanaReset/horaReset (par único) -> resetsAgendados (lista de pares)
        if (!colunasRoteiros.resets_agendados) {
          await queryInterface.addColumn("roteiros", "resets_agendados", {
            type: DataTypes.JSON,
            allowNull: true,
          });
          console.log("✅ Coluna resets_agendados adicionada aos roteiros!");

          if (colunasRoteiros.dia_semana_reset && colunasRoteiros.hora_reset) {
            const [roteirosAntigos] = await sequelize.query(
              `SELECT id, dia_semana_reset, hora_reset FROM roteiros WHERE resets_agendados IS NULL`,
            );
            for (const linha of roteirosAntigos) {
              const resetsAgendados = JSON.stringify([
                {
                  diaSemana: Number(linha.dia_semana_reset ?? 0),
                  hora: linha.hora_reset || "23:59",
                },
              ]);
              await sequelize.query(
                `UPDATE roteiros SET resets_agendados = :resetsAgendados WHERE id = :id`,
                { replacements: { resetsAgendados, id: linha.id } },
              );
            }
            console.log(
              `✅ ${roteirosAntigos.length} roteiro(s) migrados para resets_agendados!`,
            );
          }

          await sequelize.query(
            `UPDATE roteiros SET resets_agendados = '[{"diaSemana":0,"hora":"23:59"}]' WHERE resets_agendados IS NULL`,
          );
          await queryInterface.changeColumn("roteiros", "resets_agendados", {
            type: DataTypes.JSON,
            allowNull: false,
            defaultValue: [{ diaSemana: 0, hora: "23:59" }],
          });
        }
      }

      if (tabelas.includes("roteiro_itens")) {
        const colunasRoteiroItens =
          await queryInterface.describeTable("roteiro_itens");
        if (!colunasRoteiroItens.concluido) {
          await queryInterface.addColumn("roteiro_itens", "concluido", {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          });
          console.log("✅ Coluna concluido adicionada aos itens de roteiro!");
        }
        if (!colunasRoteiroItens.concluido_em) {
          await queryInterface.addColumn("roteiro_itens", "concluido_em", {
            type: DataTypes.DATE,
            allowNull: true,
          });
          console.log("✅ Coluna concluido_em adicionada aos itens de roteiro!");
        }
        if (!colunasRoteiroItens.maquinas_concluidas) {
          await queryInterface.addColumn(
            "roteiro_itens",
            "maquinas_concluidas",
            {
              type: DataTypes.JSON,
              allowNull: false,
              defaultValue: [],
            },
          );
          console.log(
            "✅ Coluna maquinas_concluidas adicionada aos itens de roteiro!",
          );
        }
      }

      if (tabelas.includes("compras")) {
        const colunasCompras = await queryInterface.describeTable("compras");
        if (!colunasCompras.pecaId) {
          await queryInterface.addColumn("compras", "pecaId", {
            type: DataTypes.UUID,
            allowNull: true,
            references: { model: "pecas", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "SET NULL",
          });
          console.log("✅ Coluna pecaId adicionada às compras!");
        }
        if (!colunasCompras.possuiPendencia) {
          await queryInterface.addColumn("compras", "possuiPendencia", {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          });
          console.log("✅ Coluna possuiPendencia adicionada às compras!");
        }
      }

      if (tabelas.includes("compra_itens")) {
        const colunasCompraItens =
          await queryInterface.describeTable("compra_itens");
        if (!colunasCompraItens.quantidade_recebida) {
          await queryInterface.addColumn(
            "compra_itens",
            "quantidade_recebida",
            {
              type: DataTypes.DECIMAL(10, 2),
              allowNull: true,
            },
          );
          console.log(
            "✅ Coluna quantidade_recebida adicionada aos itens de compra!",
          );
        }
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasManutencoes =
        await queryInterface.describeTable("manutencoes");

      const colunasNovasManutencoes = [
        ["maquinaId", { type: DataTypes.UUID, allowNull: true }],
        ["responsavelId", { type: DataTypes.UUID, allowNull: true }],
        ["tipoProblema", { type: DataTypes.STRING(50), allowNull: true }],
        ["prazo", { type: DataTypes.DATEONLY, allowNull: true }],
        ["pecaPlanejadaId", { type: DataTypes.UUID, allowNull: true }],
        [
          "pecaPlanejadaFuncionarioId",
          { type: DataTypes.UUID, allowNull: true },
        ],
        ["pecaPlanejadaQuantidade", { type: DataTypes.INTEGER, allowNull: true }],
        ["pecaPlanejadaObservacao", { type: DataTypes.TEXT, allowNull: true }],
        [
          "pecaPlanejadaConsumida",
          { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        ],
        // Fluxo novo (setor/pessoa, aceitar, aguardando, serviço, finalizar)
        ["setor", { type: DataTypes.STRING(30), allowNull: true }],
        ["destinatarioId", { type: DataTypes.UUID, allowNull: true }],
        ["aceitaPorId", { type: DataTypes.UUID, allowNull: true }],
        ["aceitaEm", { type: DataTypes.DATE, allowNull: true }],
        ["motivoAguardando", { type: DataTypes.TEXT, allowNull: true }],
        ["servicoExterno", { type: DataTypes.STRING(150), allowNull: true }],
        ["servicoSolicitadoEm", { type: DataTypes.DATE, allowNull: true }],
        ["finalizadaPorId", { type: DataTypes.UUID, allowNull: true }],
        ["finalizadaEm", { type: DataTypes.DATE, allowNull: true }],
        ["gastoDescricao", { type: DataTypes.TEXT, allowNull: true }],
        ["autorizadaPorId", { type: DataTypes.UUID, allowNull: true }],
        ["autorizadaEm", { type: DataTypes.DATE, allowNull: true }],
        ["motivoRecusa", { type: DataTypes.TEXT, allowNull: true }],
        ["historico", { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }],
      ];

      for (const [nomeColuna, definicao] of colunasNovasManutencoes) {
        if (!colunasManutencoes[nomeColuna]) {
          await queryInterface.addColumn(
            "manutencoes",
            nomeColuna,
            definicao,
          );
          console.log(`✅ Coluna ${nomeColuna} adicionada às manutenções!`);
        }
      }

      // Nota: o sync() acima já adiciona os novos valores do ENUM sozinho
      // (ALTER TYPE ... ADD VALUE), então não dá pra usar "o valor novo já
      // existe" como sinal de que a migração já rodou. Em vez disso,
      // verificamos se os valores antigos ainda estão no tipo — assim que
      // o cleanup abaixo rodar uma vez, eles somem e o bloco não roda de novo.
      const [enumRows] = await sequelize.query(`
        SELECT e.enumlabel FROM pg_type t
        JOIN pg_enum e ON t.oid = e.enumtypid
        WHERE t.typname = 'enum_manutencoes_status'
      `);
      const statusLabels = enumRows.map((linha) => linha.enumlabel);

      // Fluxo de 2026-11-12: PENDENTE, ACEITA, AGUARDANDO, CONCLUIDA,
      // FINALIZADA. Roda enquanto o tipo ainda tiver algum valor antigo
      // (ABERTA, EM_ANDAMENTO, AGUARDANDO_PECA ou o bem antigo RESOLVIDA).
      // As que estavam CONCLUIDA no fluxo antigo já estavam encerradas:
      // viram FINALIZADA. Em andamento vira ACEITA por quem era responsável.
      const valoresAntigos = ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO_PECA", "RESOLVIDA"];
      if (statusLabels.some((valor) => valoresAntigos.includes(valor))) {
        await sequelize.query(`
          ALTER TABLE manutencoes ALTER COLUMN status DROP DEFAULT;
          ALTER TABLE manutencoes ALTER COLUMN status TYPE VARCHAR(30) USING status::text;
          UPDATE manutencoes SET status = 'FINALIZADA', "finalizadaEm" = COALESCE("resolvidoEm", "updatedAt")
            WHERE status IN ('CONCLUIDA', 'RESOLVIDA');
          UPDATE manutencoes SET status = 'PENDENTE' WHERE status = 'ABERTA';
          UPDATE manutencoes SET status = 'AGUARDANDO', "motivoAguardando" = 'Aguardando peça'
            WHERE status = 'AGUARDANDO_PECA';
          UPDATE manutencoes m SET status = 'ACEITA', "aceitaEm" = m."updatedAt",
            "aceitaPorId" = COALESCE(m."responsavelId",
              (SELECT mu."usuarioId" FROM manutencao_usuarios mu WHERE mu."manutencaoId" = m.id LIMIT 1))
            WHERE status = 'EM_ANDAMENTO';
          DROP TYPE IF EXISTS "enum_manutencoes_status";
          CREATE TYPE "enum_manutencoes_status" AS ENUM ('SOLICITADA', 'PENDENTE', 'ACEITA', 'AGUARDANDO', 'CONCLUIDA', 'FINALIZADA', 'RECUSADA');
          ALTER TABLE manutencoes ALTER COLUMN status TYPE "enum_manutencoes_status" USING status::"enum_manutencoes_status";
          ALTER TABLE manutencoes ALTER COLUMN status SET DEFAULT 'PENDENTE';
        `);
        console.log("✅ Status das manutenções migrado para o fluxo novo (pendente/aceita/aguardando/concluída/finalizada)!");
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasCustoHistorico = await queryInterface.describeTable(
        "produto_custo_historico",
      );
      if (!colunasCustoHistorico.compraId) {
        await queryInterface.addColumn("produto_custo_historico", "compraId", {
          type: DataTypes.UUID,
          allowNull: true,
        });
        console.log("✅ Coluna compraId adicionada ao histórico de custo!");
      }
    }

    {
      // Primeira cotação do dólar (R$ 5,00), valendo desde sempre, pra
      // compras em dólar já existentes terem conversão. Trocas depois são
      // feitas em Financeiro > Configuração de moeda e só valem pra frente.
      const { CotacaoMoeda } = await import("./models/index.js");
      const { COTACAO_DOLAR_PADRAO } = await import(
        "./services/cotacaoService.js"
      );
      const totalCotacoesDolar = await CotacaoMoeda.count({
        where: { moeda: "USD" },
      });
      if (totalCotacoesDolar === 0) {
        await CotacaoMoeda.create({
          moeda: "USD",
          valorEmReal: COTACAO_DOLAR_PADRAO,
          vigenteDesde: new Date("2000-01-01T00:00:00.000Z"),
        });
        console.log("✅ Cotação inicial do dólar (R$ 5,00) registrada!");
      }
    }

    {
      // Máquinas do projeto de loja: "origem" separa as reservadas à mão
      // (RESERVA) das que estão na loja e são gravadas automaticamente (LOJA).
      const { DataTypes } = await import("sequelize");
      const colunasProjetoMaquinas = await queryInterface.describeTable(
        "projeto_loja_maquinas",
      );

      if (!colunasProjetoMaquinas.origem) {
        await queryInterface.addColumn("projeto_loja_maquinas", "origem", {
          type: DataTypes.STRING(20),
          allowNull: false,
          defaultValue: "RESERVA",
        });
        console.log("✅ Coluna origem adicionada às máquinas do projeto de loja!");
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasPecas = await queryInterface.describeTable("pecas");

      if (!colunasPecas.quantidadeQuebrada) {
        await queryInterface.addColumn("pecas", "quantidadeQuebrada", {
          type: DataTypes.INTEGER,
          allowNull: false,
          defaultValue: 0,
        });
        console.log("✅ Coluna quantidadeQuebrada adicionada às peças!");
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasNovasLojas = [
        [
          "status_operacao",
          {
            type: DataTypes.STRING(30),
            allowNull: false,
            defaultValue: "ATIVA",
          },
        ],
        ["data_inicio", { type: DataTypes.DATEONLY, allowNull: true }],
        ["observacoes", { type: DataTypes.TEXT, allowNull: true }],
        [
          "data_vencimento_extintor",
          { type: DataTypes.DATEONLY, allowNull: true },
        ],
        ["data_fim_contrato", { type: DataTypes.DATEONLY, allowNull: true }],
        [
          "dias_aviso_contrato",
          { type: DataTypes.INTEGER, allowNull: true, defaultValue: 60 },
        ],
        [
          "contrato_aviso_adiado_dias",
          { type: DataTypes.INTEGER, allowNull: true },
        ],
      ];

      for (const [nomeColuna, definicao] of colunasNovasLojas) {
        if (!colunasLojas[nomeColuna]) {
          await queryInterface.addColumn("lojas", nomeColuna, definicao);
          console.log(`✅ Coluna ${nomeColuna} adicionada às lojas!`);
        }
      }
    }

    {
      // Migração de dados: lojas que já tinham um único vencimento de
      // extintor (coluna antiga data_vencimento_extintor) ganham o
      // equivalente como primeiro item da nova lista de extintores.
      // Idempotente: só cria se a loja ainda não tiver nenhum extintor
      // cadastrado na tabela nova.
      const { Op } = await import("sequelize");
      const { Loja, ExtintorLoja } = await import("./models/index.js");

      const lojasComExtintorAntigo = await Loja.findAll({
        where: { dataVencimentoExtintor: { [Op.ne]: null } },
        attributes: ["id", "dataVencimentoExtintor"],
      });

      for (const loja of lojasComExtintorAntigo) {
        const jaTemExtintor = await ExtintorLoja.count({
          where: { lojaId: loja.id },
        });

        if (!jaTemExtintor) {
          await ExtintorLoja.create({
            lojaId: loja.id,
            dataVencimento: loja.dataVencimentoExtintor,
          });
          console.log(`✅ Extintor migrado para a lista da loja ${loja.id}`);
        }
      }
    }

    {
      // Novo campo opcional de numeração do extintor. Extintores já
      // cadastrados ficam com numero = null (continuam funcionando
      // normalmente, sem precisar recadastrar nada).
      const colunasExtintorLoja =
        await queryInterface.describeTable("ExtintorLoja");
      if (!colunasExtintorLoja.numero) {
        const { DataTypes } = await import("sequelize");
        await queryInterface.addColumn("ExtintorLoja", "numero", {
          type: DataTypes.STRING(50),
          allowNull: true,
          comment: "Número/numeração de identificação do extintor. Opcional.",
        });
        console.log("✅ Coluna numero adicionada aos extintores!");
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const tabelas = await queryInterface.showAllTables();
      if (tabelas.includes("GastoFixoLoja")) {
        const colunasGastoFixoLoja =
          await queryInterface.describeTable("GastoFixoLoja");
        const colunasNovasGastoFixoLoja = [
          ["vigencia_inicio", { type: DataTypes.DATEONLY, allowNull: true }],
          ["vigencia_fim", { type: DataTypes.DATEONLY, allowNull: true }],
        ];

        for (const [nomeColuna, definicao] of colunasNovasGastoFixoLoja) {
          if (!colunasGastoFixoLoja[nomeColuna]) {
            await queryInterface.addColumn(
              "GastoFixoLoja",
              nomeColuna,
              definicao,
            );
            console.log(`✅ Coluna ${nomeColuna} adicionada aos gastos fixos de loja!`);
          }
        }
      }
    }

    {
      const { DataTypes } = await import("sequelize");
      const colunasRegistroDinheiro = await queryInterface.describeTable(
        "registro_dinheiro",
      );

      const colunasNovasRegistroDinheiro = [
        ["valorBlink", { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: 0 }],
        ["valorEsperadoSistema", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
        ["diferenca", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
        ["contadoPorId", { type: DataTypes.UUID, allowNull: true }],
        ["conferidoPorId", { type: DataTypes.UUID, allowNull: true }],
        ["comprovanteUrl", { type: DataTypes.STRING(700), allowNull: true }],
        ["diferencaBlink", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
        ["alertaBlinkResolvidoEm", { type: DataTypes.DATE, allowNull: true }],
        ["alertaBlinkResolvidoPorId", { type: DataTypes.UUID, allowNull: true }],
        // Fichas do Blink x sistema (estavam só no modelo: sem elas o
        // histórico de registros dava erro onde a coluna não existia)
        ["quantidadeFichasBlink", { type: DataTypes.INTEGER, allowNull: true }],
        ["quantidadeFichasSistema", { type: DataTypes.INTEGER, allowNull: true }],
        ["diferencaFichasBlink", { type: DataTypes.INTEGER, allowNull: true }],
        ["alertaFichasBlinkResolvidoEm", { type: DataTypes.DATE, allowNull: true }],
        ["alertaFichasBlinkResolvidoPorId", { type: DataTypes.UUID, allowNull: true }],
        // Blink soma no total (registros novos)
        ["blinkNoTotal", { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
        // Conferência por máquina (desde 09/12/2026): BLYNK (trocadora) ou
        // VENDPAGO (geradora), e o dinheiro que a máquina marcou no período
        ["fonteConferencia", { type: DataTypes.STRING(20), allowNull: true }],
        ["valorDinheiroMaquina", { type: DataTypes.DECIMAL(10, 2), allowNull: true }],
      ];

      for (const [nomeColuna, definicao] of colunasNovasRegistroDinheiro) {
        if (!colunasRegistroDinheiro[nomeColuna]) {
          await queryInterface.addColumn(
            "registro_dinheiro",
            nomeColuna,
            definicao,
          );
          console.log(`✅ Coluna ${nomeColuna} adicionada a registro_dinheiro!`);
        }
      }
    }

    await sequelize.query(`
      ALTER TYPE "enum_movimentacoes_veiculos_tipo" ADD VALUE IF NOT EXISTS 'abastecimento';
    `);

    // A coluna "tipo" em produção é validada por uma CHECK constraint
    // (não pelo tipo enum acima), então ela também precisa ser atualizada
    // para aceitar o valor 'abastecimento'.
    await sequelize.query(`
      ALTER TABLE "movimentacoes_veiculos"
        DROP CONSTRAINT IF EXISTS "movimentacoes_veiculos_tipo_check";
      ALTER TABLE "movimentacoes_veiculos"
        ADD CONSTRAINT "movimentacoes_veiculos_tipo_check"
        CHECK (tipo IN ('retirada', 'devolucao', 'abastecimento'));
    `);

    const colunasGastoVariavel = await queryInterface.describeTable(
      "GastoVariavel",
    );
    if (!colunasGastoVariavel.usuarioId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("GastoVariavel", "usuarioId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      console.log("✅ Coluna usuarioId adicionada a GastoVariavel!");
    }
    if (!colunasGastoVariavel.veiculoId) {
      const { DataTypes } = await import("sequelize");
      await queryInterface.addColumn("GastoVariavel", "veiculoId", {
        type: DataTypes.UUID,
        allowNull: true,
      });
      console.log("✅ Coluna veiculoId adicionada a GastoVariavel!");
    }


    const { Usuario } = await import("./models/index.js");
    const adminEmail = process.env.ADMIN_EMAIL || "admin@agarramais.com";
    const adminExistente = await Usuario.findOne({
      where: { email: adminEmail },
    });

    if (!adminExistente) {
      const adminPassword = process.env.ADMIN_PASSWORD || "Admin@123";
      await Usuario.create({
        nome: "Administrador",
        email: adminEmail,
        senha: adminPassword,
        role: "ADMIN",
        telefone: "(11) 99999-9999",
        ativo: true,
      });
      console.log("✅ Usuário admin criado:", adminEmail);
    }

    // Agenda do dia: malotes, manutenções e projetos abertos viram tarefa
    // (já com as colunas novas criadas acima). Idempotente.
    sincronizarLigacoesExistentes();

    // Agenda do dia, etapa 6: rotas abertas viram visitas na agenda; as
    // "sem data" são apagadas. Antes de abrir a porta (e antes do início
    // automático das rotas). Idempotente: rota migrada fica finalizada.
    try {
      await migrarRotasParaAgenda();
    } catch (error) {
      console.error("[agenda] Falha na migração das rotas:", error.message);
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`🚀 Servidor rodando na porta ${PORT}`);
      console.log(`📍 http://localhost:${PORT}`);
      console.log(`🏥 Health check: http://localhost:${PORT}/health`);

      // Índices de desempenho: depois de subir, sem travar o banco
      import("./database/indicesDesempenho.js")
        .then(({ criarIndicesDesempenho }) => criarIndicesDesempenho())
        .catch((erro) => console.warn("Índices de desempenho:", erro.message));

      // Agendar limpeza automática de dados antigos apenas quando explicitamente habilitada
      if (process.env.NODE_ENV === "production" && dataRetentionEnabled) {
        iniciarLimpezaAutomatica();
      } else {
        console.log("⏸️ Limpeza automática de dados antigos desativada");
      }
    });
  } catch (error) {
    console.error("❌ Erro ao conectar com o banco de dados:", error);
    process.exit(1);
  }
};

// Função para executar limpeza automática diariamente
const iniciarLimpezaAutomatica = async () => {
  const { limparDadosAntigos } = await import("./utils/dataRetention.js");

  const executarLimpeza = async () => {
    const agora = new Date();
    const horas = agora.getHours();

    // Executar apenas às 3h da manhã
    if (horas === 3) {
      console.log("🗑️  Executando limpeza automática de dados antigos...");
      try {
        await limparDadosAntigos();
      } catch (error) {
        console.error("❌ Erro na limpeza automática:", error);
      }
    }
  };

  // Executar a cada 1 hora para verificar se é 3h da manhã
  setInterval(executarLimpeza, 60 * 60 * 1000); // 1 hora em ms
  console.log("⏰ Limpeza automática agendada para 3h da manhã (diariamente)");
};

startServer();

export default app;
