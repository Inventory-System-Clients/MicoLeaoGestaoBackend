import express from "express";
import campanhaController from "../controllers/campanhaController.js";
import { autenticar, requireAdmin } from "../middlewares/auth.js";

const router = express.Router();

// Campanhas mostram custo (salário/hora das pessoas) e lucro: informação
// financeira, então o padrão é ADMIN/DESENVOLVEDOR (outros perfis só com a
// ação liberada no cadastro de perfis/usuário).
router.use(autenticar, requireAdmin);

router.get("/", campanhaController.listar);
router.get("/opcoes", campanhaController.opcoes);
router.get("/custos-do-sistema", campanhaController.custosDoSistema);
router.get("/:id", campanhaController.obter);
router.post("/", campanhaController.criar);
router.put("/:id", campanhaController.atualizar);
router.delete("/:id", campanhaController.excluir);

// Lançamentos (pessoas, veículos, outros gastos, máquinas)
router.get("/:id/pessoas/sugestao", campanhaController.sugestaoPessoa);
router.get("/:id/veiculos/abastecimentos", campanhaController.abastecimentos);
for (const tipo of ["pessoas", "veiculos", "custos", "maquinas", "compras"]) {
  router.post(`/:id/${tipo}`, campanhaController[tipo].adicionar);
  router.put(`/:id/${tipo}/:itemId`, campanhaController[tipo].editar);
  router.delete(`/:id/${tipo}/:itemId`, campanhaController[tipo].remover);
}

export default router;
