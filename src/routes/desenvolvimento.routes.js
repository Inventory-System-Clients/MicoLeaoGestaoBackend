import express from "express";
import {
  baixarSugestaoDesenvolvimento,
  criarSugestaoDesenvolvimento,
  editarSugestaoDesenvolvimento,
  excluirSugestaoDesenvolvimento,
  listarSugestoesDesenvolvimento,
  moverSugestaoDesenvolvimento,
  responderSugestaoDesenvolvimento,
  solicitarRevisaoSugestao,
} from "../controllers/desenvolvimentoController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

router.use(
  autenticar,
  autorizarRole("ADMIN", "DESENVOLVEDOR", "FUNCIONARIO_CADASTRO"),
);

router.get("/", listarSugestoesDesenvolvimento);
router.post(
  "/",
  registrarLog("CRIAR_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  criarSugestaoDesenvolvimento,
);
router.patch(
  "/:id/responder",
  registrarLog("RESPONDER_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  responderSugestaoDesenvolvimento,
);
router.patch(
  "/:id/revisao",
  registrarLog("SOLICITAR_REVISAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  solicitarRevisaoSugestao,
);
router.patch(
  "/:id/mover",
  registrarLog("MOVER_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  moverSugestaoDesenvolvimento,
);
router.patch(
  "/:id/baixar",
  registrarLog("BAIXAR_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  baixarSugestaoDesenvolvimento,
);
// Editar e excluir: só Admin/Dev (ou quem ganhou a permissão)
router.put(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EDITAR_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  editarSugestaoDesenvolvimento,
);
router.delete(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EXCLUIR_SUGESTAO_DESENVOLVIMENTO", "DesenvolvimentoSugestao"),
  excluirSugestaoDesenvolvimento,
);

export default router;
