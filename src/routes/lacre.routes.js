import express from "express";
import {
  alertasLacresEmTransito,
  conferirLacre,
  listarLacresPendentes,
} from "../controllers/lacreController.js";
import {
  autenticar,
  registrarLog,
  requireAdminOuCadastro,
} from "../middlewares/auth.js";

const router = express.Router();

router.use(autenticar);

// Não existe mais "Divergente": número errado fica no histórico de tentativas
// e o lacre continua em trânsito até a pessoa acertar (08/12/2026).
router.get("/pendentes", listarLacresPendentes);
router.get(
  "/alertas/em-transito",
  requireAdminOuCadastro,
  alertasLacresEmTransito,
);
router.patch(
  "/:id/conferir",
  registrarLog("CONFERIR_LACRE", "Lacre"),
  conferirLacre,
);

export default router;
