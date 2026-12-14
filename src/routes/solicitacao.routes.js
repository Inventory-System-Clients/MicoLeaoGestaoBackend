import express from "express";
import * as s from "../controllers/financeiroSolicitacoesController.js";
import { autenticar, registrarLog } from "../middlewares/auth.js";

// Solicitações ao Financeiro (14/12/2026): qualquer funcionário pede
// (ação solicitacoes.pedir, de todos os perfis). Quem responde é o
// Financeiro, pelas rotas /api/financeiro/solicitacoes.
const router = express.Router();
router.use(autenticar);

router.get("/minhas", s.minhas);
router.get("/opcoes", s.opcoesPedido);
router.post("/", registrarLog("CRIAR_SOLICITACAO_FINANCEIRO", "SolicitacaoFinanceira"), s.criarSolicitacao);
router.post("/compra", registrarLog("CRIAR_SUGESTAO_COMPRA", "SugestaoCompra"), s.criarPedidoCompra);
router.delete("/minhas/:origem/:id", s.cancelarMinha);

export default router;
