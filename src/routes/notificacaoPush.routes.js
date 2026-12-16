import express from "express";
import { autenticar } from "../middlewares/auth.js";
import { cancelar, chavePublica, inscrever, meuAparelho, mudarTipos, testar } from "../controllers/notificacaoPushController.js";

// Notificação no celular: cada um cuida do próprio aparelho (quem não tem
// alertas no acesso é recusado em /inscrever)
const router = express.Router();
router.get("/chave", autenticar, chavePublica);
router.get("/meu-aparelho", autenticar, meuAparelho);
router.post("/inscrever", autenticar, inscrever);
router.put("/tipos", autenticar, mudarTipos);
router.post("/cancelar", autenticar, cancelar);
router.post("/testar", autenticar, testar);

export default router;
