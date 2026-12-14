import express from "express";
import * as f from "../controllers/financeiroController.js";
import * as sol from "../controllers/financeiroSolicitacoesController.js";
import { autenticar, requireAdmin } from "../middlewares/auth.js";

const router = express.Router();

// Financeiro: padrão ADMIN/DESENVOLVEDOR; os outros perfis (ex.: Financeiro)
// entram pelas ações financeiro.* do catálogo de acessos.
router.use(autenticar, requireAdmin);

// Solicitações dos funcionários (compra, reembolso, adiantamento, boleto)
router.get("/solicitacoes", sol.listarNoFinanceiro);
router.get("/solicitacoes/contagem", sol.contagem);
router.get("/solicitacoes/:origem/:id", sol.detalhe);
router.post("/solicitacoes/:origem/:id/aprovar", sol.aprovar);
router.post("/solicitacoes/:origem/:id/recusar", sol.recusar);

// Painel e opções
router.get("/painel", f.verPainel);
router.get("/opcoes", f.opcoes);
router.put("/config", f.salvarConfig);

// Cadastros
for (const [caminho, c] of [
  ["empresas", f.empresas],
  ["contas", f.contas],
  ["categorias", f.categorias],
  ["centros-custo", f.centrosCusto],
  ["pessoas", f.pessoas],
]) {
  router.get(`/${caminho}`, c.listar);
  router.post(`/${caminho}`, c.criar);
  router.put(`/${caminho}/:id`, c.editar);
  router.delete(`/${caminho}/:id`, c.excluir);
}

// Títulos (contas a pagar e a receber) e baixas
router.get("/titulos", f.listarTitulos);
router.post("/titulos", f.criarTitulo);
router.post("/titulos/excluir", f.removerTitulo);
router.post("/baixas/lote", f.baixarEmLote);
router.get("/titulos/:id", f.obterTitulo);
router.put("/titulos/:id", f.editarTitulo);
router.delete("/titulos/:id", f.removerTitulo);
router.post("/titulos/:id/baixas", f.baixar);
router.put("/baixas/:id", f.alterarBaixa);
router.delete("/baixas/:id", f.estornarBaixa);

// Contas: extrato, lançamentos avulsos e transferências
router.get("/contas/:id/extrato", f.extrato);
router.post("/movimentos", f.criarMovimento);
router.put("/movimentos/:id", f.editarMovimento);
router.delete("/movimentos/:id", f.excluirMovimento);
router.post("/transferencias", f.criarTransferencia);
router.put("/transferencias/:id", f.editarTransferencia);
router.delete("/transferencias/:id", f.excluirTransferencia);

// Conciliação bancária
router.get("/conciliacao/:contaId", f.verConciliacao);
router.post("/conciliacao/:contaId/importar", f.importar);
router.post("/conciliacao/:contaId/automatico", f.conciliarAuto);
router.post("/conciliacao/itens/:id/conciliar", f.conciliarItem);
router.post("/conciliacao/itens/:id/desconciliar", f.desconciliar);
router.post("/conciliacao/itens/:id/ignorar", f.ignorarItem);
router.post("/conciliacao/itens/:id/lancar", f.criarDoExtrato);
router.delete("/conciliacao/itens/:id", f.excluirItemExtrato);

// O que vem dos outros módulos
router.get("/sistema", f.verSistema);
router.post("/sistema/trazer", f.trazerDoSistema);
router.post("/sistema/excluir", f.excluirDoSistema);

// Relatórios
router.get("/relatorios/dre", f.relatorioDre);
router.get("/relatorios/fluxo", f.relatorioFluxo);
router.get("/relatorios/vencimentos", f.relatorioVencimentos);
router.get("/relatorios/movimentos", f.relatorioMovimentos);

// Auditoria e lixeira
router.get("/auditoria", f.listarAuditoria);
router.get("/historico/:entidade/:id", f.historico);
router.get("/lixeira", f.lixeira);
router.post("/lixeira/:id/restaurar", f.restaurar);

export default router;
