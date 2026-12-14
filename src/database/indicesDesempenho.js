// Índices de desempenho (15/12/2026): as tabelas que crescem todo dia são
// filtradas por data/máquina/loja em relatórios, gráficos, financeiro e
// telas de lista. Sem índice, o banco lê a tabela inteira a cada consulta.
//
// Criados com CONCURRENTLY (não travam gravações) e IF NOT EXISTS (rodar de
// novo não faz nada). Roda depois que o servidor já está no ar, um por vez;
// se um falhar (tabela/coluna não existe), só registra e segue.
import { sequelize } from "./connection.js";

const INDICES = [
  // Movimentações (coletas): por período e "última coleta da máquina"
  ["movimentacoes_data_coleta", `movimentacoes ("dataColeta")`],
  ["movimentacoes_maquina_data", `movimentacoes ("maquinaId", "dataColeta" DESC)`],
  ["movimentacoes_usuario", `movimentacoes ("usuarioId")`],
  ["movimentacao_produtos_produto", `movimentacao_produtos ("produtoId")`],
  // Dinheiro contado (receita no financeiro e nos relatórios)
  ["registro_dinheiro_fim", `registro_dinheiro (fim)`],
  ["registro_dinheiro_maquina", `registro_dinheiro ("maquinaId")`],
  ["registro_dinheiro_loja", `registro_dinheiro ("lojaId")`],
  // Manutenções: por período, máquina e situação
  ["manutencoes_created", `manutencoes ("createdAt")`],
  ["manutencoes_maquina", `manutencoes ("maquinaId")`],
  ["manutencoes_status", `manutencoes (status)`],
  // Outras listas que crescem
  ["malotes_created", `malotes (created_at)`],
  ["gasto_variavel_inicio", `"GastoVariavel" ("dataInicio")`],
  ["mov_estoque_loja_data", `movimentacao_estoque_lojas ("lojaId", "dataMovimentacao")`],
  ["logs_atividades_created", `logs_atividades ("createdAt")`],
  ["alertas_movimentacao_status", `alertas_movimentacao (status, "createdAt")`],
  ["envios_created", `envios ("createdAt")`],
  ["transferencias_maquina_data", `transferencias_maquina ("dataTransferencia")`],
];

export const criarIndicesDesempenho = async () => {
  let criados = 0;
  for (const [nome, alvo] of INDICES) {
    try {
      const [existe] = await sequelize.query(`SELECT 1 FROM pg_indexes WHERE indexname = :nome`, { replacements: { nome }, logging: false });
      if (existe.length) continue;
      await sequelize.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${nome} ON ${alvo}`, { logging: false });
      criados += 1;
    } catch (erro) {
      console.warn(`Índice ${nome} não criado: ${erro.message}`);
      // CONCURRENTLY que falha no meio deixa o índice inválido: apaga para tentar de novo depois
      await sequelize.query(`DROP INDEX CONCURRENTLY IF EXISTS ${nome}`, { logging: false }).catch(() => {});
    }
  }
  if (criados) console.log(`✅ ${criados} índice(s) de desempenho criado(s)`);
};
