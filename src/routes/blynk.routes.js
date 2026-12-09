import express from "express";
import blynkController from "../controllers/blynkController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";

// Tela Blynk (trocadoras de ficha). Por padrão só Admin/Desenvolvedor; para
// outros perfis, liberar em Acessos (blynk.ver / blynk.vincular / blynk.reiniciar).
const router = express.Router();

router.get("/painel", autenticar, autorizarRole("ADMIN"), blynkController.painel);
router.get("/lojas/:lojaId/ultimas-vendas", autenticar, autorizarRole("ADMIN"), blynkController.ultimasVendas);
router.put("/lojas/:lojaId/trocadora", autenticar, autorizarRole("ADMIN"), blynkController.vincularTrocadora);
router.post("/lojas/:lojaId/reiniciar", autenticar, autorizarRole("ADMIN"), blynkController.reiniciar);
router.get("/lojas/:lojaId/reinicio", autenticar, autorizarRole("ADMIN"), blynkController.statusReinicio);

export default router;
