import express from "express";
import {
  getAlertas,
  getConexao,
  getConfig,
  postConectar,
  postTeste,
  postVerificar,
  putConfig,
} from "../controllers/whatsappController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

// Desenvolvimento → WhatsApp: só Admin/Dev (ou quem ganhou "whatsapp.configurar")
const router = express.Router();
router.use(autenticar, autorizarRole("ADMIN"));

router.get("/config", getConfig);
router.put("/config", registrarLog("ALTERAR_WHATSAPP_ALERTAS", "WhatsappConfig"), putConfig);
router.get("/conexao", getConexao);
router.post("/conectar", registrarLog("CONECTAR_WHATSAPP_ALERTAS", "WhatsappConfig"), postConectar);
router.post("/teste", postTeste);
router.get("/alertas", getAlertas);
router.post("/verificar", postVerificar);

export default router;
