import express from "express";
import controller from "../controllers/transportadorController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

router.use(
  autenticar,
  autorizarRole("ADMIN", "FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"),
);

router.get("/", controller.listarTransportadores);
router.post("/", controller.criarTransportador);
router.put(
  "/:id",
  registrarLog("EDITAR_TRANSPORTADOR", "Transportador"),
  controller.atualizarTransportador,
);
// Excluir: só Admin/Dev (ou quem ganhou a permissão)
router.delete(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EXCLUIR_TRANSPORTADOR", "Transportador"),
  controller.excluirTransportador,
);

export default router;
