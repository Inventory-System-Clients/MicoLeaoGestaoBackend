import express from "express";
import {
  criarEnvio,
  despacharEnvio,
  editarEnvio,
  excluirEnvio,
  listarEnvios,
} from "../controllers/envioController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

router.use(
  autenticar,
  autorizarRole("ADMIN", "FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"),
);

router.get("/", listarEnvios);
router.post("/", registrarLog("CRIAR_ENVIO", "Envio"), criarEnvio);
router.patch(
  "/:id/despachar",
  registrarLog("DESPACHAR_ENVIO", "Envio"),
  despacharEnvio,
);
// Editar e excluir: só Admin/Dev (ou quem ganhou a permissão)
router.put(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EDITAR_ENVIO", "Envio"),
  editarEnvio,
);
router.delete(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EXCLUIR_ENVIO", "Envio"),
  excluirEnvio,
);

export default router;
