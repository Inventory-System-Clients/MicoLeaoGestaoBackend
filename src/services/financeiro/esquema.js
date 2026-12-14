// Preparo do banco do Financeiro, chamado no server.js logo depois do
// sequelize.sync() (antes de qualquer consulta de ContaPagar/Fornecedor).
// Tudo idempotente: só cria o que falta.
import { DataTypes } from "sequelize";
import { sequelize } from "../../database/connection.js";
import { FinCategoria, FinConfig, FinEmpresa } from "../../models/financeiro.js";

// Colunas novas no título (contas_pagar) e no cadastro de fornecedores
const COLUNAS_CONTAS_PAGAR = {
  tipo: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "PAGAR" },
  empresa_id: { type: DataTypes.UUID, allowNull: true },
  numero_documento: { type: DataTypes.STRING(60), allowNull: true },
  data_emissao: { type: DataTypes.DATEONLY, allowNull: true },
  data_competencia: { type: DataTypes.DATEONLY, allowNull: true },
  categoria_id: { type: DataTypes.UUID, allowNull: true },
  centro_custo_id: { type: DataTypes.UUID, allowNull: true },
  loja_id: { type: DataTypes.UUID, allowNull: true },
  conta_prevista_id: { type: DataTypes.UUID, allowNull: true },
  valor_baixado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
  recorrencia_id: { type: DataTypes.UUID, allowNull: true },
  origem_sistema: { type: DataTypes.STRING(30), allowNull: true },
  origem_id: { type: DataTypes.STRING(80), allowNull: true },
  codigo_barras: { type: DataTypes.STRING(80), allowNull: true },
  favorecido_usuario_id: { type: DataTypes.UUID, allowNull: true },
};

const COLUNAS_FORNECEDORES = {
  tipo_cadastro: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "FORNECEDOR" },
  documento: { type: DataTypes.STRING(20), allowNull: true },
  email: { type: DataTypes.STRING(150), allowNull: true },
  chave_pix: { type: DataTypes.STRING(150), allowNull: true },
  dados_bancarios: { type: DataTypes.JSONB, allowNull: true },
};

const adicionarColunas = async (tabela, colunas) => {
  const qi = sequelize.getQueryInterface();
  const existentes = await qi.describeTable(tabela);
  const criadas = [];
  for (const [nome, def] of Object.entries(colunas)) {
    if (!existentes[nome]) {
      await qi.addColumn(tabela, nome, def);
      criadas.push(nome);
    }
  }
  if (criadas.length) console.log(`✅ ${tabela}: colunas novas ${criadas.join(", ")}`);
};

// A trilha de auditoria não aceita UPDATE nem DELETE (nem do admin do app)
const travarAuditoria = async () => {
  await sequelize.query(`
    CREATE OR REPLACE FUNCTION fin_auditoria_imutavel() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'A trilha de auditoria do financeiro não pode ser alterada nem apagada';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await sequelize.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fin_auditoria_sem_alteracao') THEN
        CREATE TRIGGER fin_auditoria_sem_alteracao
          BEFORE UPDATE OR DELETE ON fin_auditoria
          FOR EACH ROW EXECUTE FUNCTION fin_auditoria_imutavel();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fin_auditoria_sem_truncate') THEN
        CREATE TRIGGER fin_auditoria_sem_truncate
          BEFORE TRUNCATE ON fin_auditoria
          FOR EACH STATEMENT EXECUTE FUNCTION fin_auditoria_imutavel();
      END IF;
    END $$;
  `);
};

// Plano de contas padrão: [codigo, nome, natureza, grupoDre, chaveSistema]
// Sintéticas (com filhas) não têm grupo; as analíticas herdam o da linha.
export const PLANO_PADRAO = [
  ["1", "Receitas", "RECEITA"],
  ["1.01", "Receita das máquinas", "RECEITA"],
  ["1.01.01", "Dinheiro das máquinas", "RECEITA", "RECEITA_BRUTA", "receita_dinheiro"],
  ["1.01.02", "Cartão e Pix das máquinas", "RECEITA", "RECEITA_BRUTA", "receita_cartao"],
  ["1.02", "Outras receitas operacionais", "RECEITA"],
  ["1.02.01", "Vendas e serviços", "RECEITA", "RECEITA_BRUTA", "receita_outras"],
  ["1.02.02", "Eventos e campanhas", "RECEITA", "RECEITA_BRUTA"],
  ["1.03", "Receitas financeiras", "RECEITA"],
  ["1.03.01", "Rendimentos de aplicações", "RECEITA", "RECEITAS_FINANCEIRAS", "rendimentos"],
  ["1.03.02", "Juros e multas recebidos", "RECEITA", "RECEITAS_FINANCEIRAS", "juros_recebidos"],
  ["1.04", "Receitas não operacionais", "RECEITA"],
  ["1.04.01", "Venda de máquinas, veículos e bens", "RECEITA", "NAO_OPERACIONAL"],
  ["1.04.02", "Outras entradas", "RECEITA", "NAO_OPERACIONAL"],

  ["2", "Deduções da receita", "DESPESA"],
  ["2.01", "Taxas de cartão e maquininha", "DESPESA", "DEDUCOES", "taxa_cartao"],
  ["2.02", "Impostos sobre o faturamento (Simples, ISS)", "DESPESA", "DEDUCOES"],

  ["3", "Custos (CMV)", "DESPESA"],
  ["3.01", "Prêmios (mercadoria)", "DESPESA", "CUSTOS", "compra_produto"],
  ["3.02", "Insumos de fabricação", "DESPESA", "CUSTOS", "compra_insumo"],
  ["3.03", "Peças e manutenção de máquinas", "DESPESA", "CUSTOS", "compra_peca"],
  ["3.04", "Frete, impostos e custos de importação", "DESPESA", "CUSTOS", "compra_adicional"],
  // Sem grupo de DRE: o custo do prêmio entra quando ele sai da máquina (3.01)
  ["3.05", "Compras de prêmios para estoque", "DESPESA", null, "compra_estoque"],

  ["4", "Despesas com pessoal", "DESPESA"],
  ["4.01", "Salários", "DESPESA", "DESPESAS_PESSOAL", "salario"],
  ["4.02", "Diárias e horas extras", "DESPESA", "DESPESAS_PESSOAL", "diaria"],
  ["4.03", "Encargos (INSS, FGTS)", "DESPESA", "DESPESAS_PESSOAL"],
  ["4.04", "Benefícios (VT, VR, plano)", "DESPESA", "DESPESAS_PESSOAL"],
  ["4.05", "Comissões e metas", "DESPESA", "DESPESAS_PESSOAL", "comissao"],
  ["4.06", "Pró-labore", "DESPESA", "DESPESAS_PESSOAL"],

  ["5", "Ocupação das lojas", "DESPESA"],
  ["5.01", "Aluguel e shopping", "DESPESA", "DESPESAS_OCUPACAO", "aluguel"],
  ["5.02", "Condomínio e fundo de promoção", "DESPESA", "DESPESAS_OCUPACAO"],
  ["5.03", "Energia e água", "DESPESA", "DESPESAS_OCUPACAO"],
  ["5.04", "Outros gastos fixos das lojas", "DESPESA", "DESPESAS_OCUPACAO", "gasto_fixo"],

  ["6", "Despesas operacionais", "DESPESA"],
  ["6.01", "Combustível", "DESPESA", "DESPESAS_OPERACIONAIS", "combustivel"],
  ["6.02", "Manutenção de veículos", "DESPESA", "DESPESAS_OPERACIONAIS"],
  ["6.03", "Gastos variáveis das lojas", "DESPESA", "DESPESAS_OPERACIONAIS", "gasto_variavel"],
  ["6.04", "Campanhas e eventos", "DESPESA", "DESPESAS_OPERACIONAIS", "campanha"],
  ["6.05", "Projetos e implantação de lojas", "DESPESA", "DESPESAS_OPERACIONAIS", "projeto_loja"],
  ["6.06", "Fretes e entregas", "DESPESA", "DESPESAS_OPERACIONAIS"],

  ["7", "Despesas administrativas", "DESPESA"],
  ["7.01", "Contabilidade e jurídico", "DESPESA", "DESPESAS_ADMINISTRATIVAS"],
  ["7.02", "Sistemas, internet e telefone", "DESPESA", "DESPESAS_ADMINISTRATIVAS"],
  ["7.03", "Material de escritório e limpeza", "DESPESA", "DESPESAS_ADMINISTRATIVAS"],
  ["7.04", "Outras despesas", "DESPESA", "DESPESAS_ADMINISTRATIVAS", "outras_despesas"],

  ["8", "Despesas financeiras", "DESPESA"],
  ["8.01", "Tarifas bancárias", "DESPESA", "DESPESAS_FINANCEIRAS", "tarifas"],
  ["8.02", "Juros e multas pagos", "DESPESA", "DESPESAS_FINANCEIRAS", "juros_pagos"],
  ["8.03", "IOF e variação cambial", "DESPESA", "DESPESAS_FINANCEIRAS"],

  ["9", "Impostos sobre o lucro", "DESPESA"],
  ["9.01", "IRPJ e CSLL", "DESPESA", "IMPOSTOS_LUCRO"],

  ["10", "Investimentos", "DESPESA"],
  ["10.01", "Compra de máquinas", "DESPESA", "INVESTIMENTOS"],
  ["10.02", "Compra de veículos", "DESPESA", "INVESTIMENTOS"],
  ["10.03", "Reformas e instalações", "DESPESA", "INVESTIMENTOS"],

  ["11", "Movimentações sem resultado", "TRANSFERENCIA"],
  ["11.01", "Transferência entre contas", "TRANSFERENCIA", null, "transferencia"],
  ["11.02", "Aporte de sócios", "TRANSFERENCIA"],
  ["11.03", "Distribuição de lucros", "TRANSFERENCIA"],
  ["11.04", "Empréstimos (entrada e amortização)", "TRANSFERENCIA"],
  // Dinheiro adiantado ao funcionário (desconta depois): não é despesa
  ["11.05", "Adiantamentos a funcionários", "TRANSFERENCIA", null, "adiantamento"],
];

const semearPlanoDeContas = async () => {
  const total = await FinCategoria.count();
  if (total > 0) {
    // Plano já existe: só garante as categorias do sistema (versões novas)
    const todas = await FinCategoria.findAll();
    const chaves = new Set(todas.map((c) => c.chaveSistema).filter(Boolean));
    const codigos = new Map(todas.map((c) => [c.codigo, c]));
    for (const [codigo, nome, natureza, grupoDre, chave] of PLANO_PADRAO) {
      if (!chave || chaves.has(`sistema:${chave}`)) continue;
      const pai = codigos.get(codigo.slice(0, codigo.lastIndexOf(".")));
      const livre = codigos.has(codigo) ? `${codigo}.S` : codigo;
      await FinCategoria.create({ codigo: livre, nome, natureza, tipoNivel: "ANALITICA", grupoDre: grupoDre || null, chaveSistema: `sistema:${chave}`, parentId: pai?.id || null });
    }
    return;
  }
  const porCodigo = new Map();
  const temFilha = (codigo) => PLANO_PADRAO.some(([c]) => c.startsWith(`${codigo}.`));
  for (const [codigo, nome, natureza, grupoDre, chave] of PLANO_PADRAO) {
    const pai = codigo.includes(".") ? porCodigo.get(codigo.slice(0, codigo.lastIndexOf("."))) : null;
    const cat = await FinCategoria.create({
      codigo,
      nome,
      natureza,
      tipoNivel: temFilha(codigo) ? "SINTETICA" : "ANALITICA",
      grupoDre: grupoDre || null,
      chaveSistema: chave ? `sistema:${chave}` : null,
      parentId: pai?.id || null,
    });
    porCodigo.set(codigo, cat);
  }
  console.log(`✅ Financeiro: plano de contas padrão criado (${PLANO_PADRAO.length} categorias)`);
};

export const prepararFinanceiro = async () => {
  await adicionarColunas("contas_pagar", COLUNAS_CONTAS_PAGAR);
  await adicionarColunas("fornecedores", COLUNAS_FORNECEDORES);
  // Solicitações ao Financeiro (14/12/2026)
  await adicionarColunas("sugestoes_compra", { conta_pagar_gerada_id: { type: DataTypes.UUID, allowNull: true } });
  await sequelize.query(
    "CREATE INDEX IF NOT EXISTS contas_pagar_tipo_venc ON contas_pagar (tipo, vencimento)",
  );
  await sequelize.query(
    "CREATE UNIQUE INDEX IF NOT EXISTS contas_pagar_origem_sistema ON contas_pagar (origem_sistema, origem_id) WHERE origem_sistema IS NOT NULL",
  );
  await travarAuditoria();
  await semearPlanoDeContas();
  if ((await FinEmpresa.count()) === 0) {
    await FinEmpresa.create({ nomeFantasia: "Mico Leão" });
    console.log("✅ Financeiro: empresa padrão criada");
  }
  await FinConfig.findOrCreate({ where: { id: 1 }, defaults: { id: 1, dados: {} } });
};
