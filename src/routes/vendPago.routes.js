import express from "express";
import vendPagoController from "../controllers/vendPagoController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";

// Tela Vending Pago (terminais do VendTEF). Por padrão só Admin/Desenvolvedor;
// para outros perfis, liberar em Acessos (vendpago.ver / importar / vincular).
const router = express.Router();

router.get("/painel", autenticar, autorizarRole("ADMIN"), vendPagoController.painel);
router.get("/faturamento", autenticar, autorizarRole("ADMIN"), vendPagoController.faturamento);
router.post("/importar", autenticar, autorizarRole("ADMIN"), vendPagoController.importar);
router.get("/acesso", autenticar, autorizarRole("ADMIN"), vendPagoController.acesso);
router.post("/acesso/senha", autenticar, autorizarRole("ADMIN"), vendPagoController.copiarSenha);
router.put("/terminais/:tid/maquina", autenticar, autorizarRole("ADMIN"), vendPagoController.ligarMaquina);
router.put("/nomes", autenticar, autorizarRole("ADMIN"), vendPagoController.vincularNome);

export default router;
