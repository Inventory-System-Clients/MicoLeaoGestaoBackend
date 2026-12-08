import express from "express";
import { listar, salvar } from "../controllers/configuracaoController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

router.get("/", autenticar, listar);
router.put(
  "/:chave",
  autenticar,
  autorizarRole("ADMIN"),
  registrarLog("ALTERAR_CONFIGURACAO", "Configuracao"),
  salvar,
);

export default router;
