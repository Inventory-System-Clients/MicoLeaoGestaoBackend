import express from "express";
import {
  excluirMontagem,
  listarComposicoes,
  listarMontagens,
  montarProduto,
  resumoDeposito,
  salvarComposicao,
} from "../controllers/depositoPrincipalController.js";
import { autenticar, registrarLog, requireAdminCadastroOuEstoque } from "../middlewares/auth.js";

// Depósito Principal: máquinas, prêmios, insumos e peças + montagem de produto
const router = express.Router();

router.use(autenticar, requireAdminCadastroOuEstoque);

router.get("/resumo", resumoDeposito);
router.get("/composicoes", listarComposicoes);
router.get("/montagens", listarMontagens);
router.put(
  "/composicoes/:produtoId",
  registrarLog("SALVAR_COMPOSICAO_PRODUTO", "ComposicaoProduto"),
  salvarComposicao,
);
router.post("/montagens", registrarLog("MONTAR_PRODUTO", "MontagemProduto"), montarProduto);
router.delete("/montagens/:id", registrarLog("EXCLUIR_MONTAGEM_PRODUTO", "MontagemProduto"), excluirMontagem);

export default router;
