import express from "express";
import blynkController from "../controllers/blynkController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";

// Tela Blynk (trocadoras de ficha), por máquina trocadora. Por padrão só
// Admin/Desenvolvedor; para outros perfis, liberar em Acessos
// (blynk.ver / blynk.vincular / blynk.reiniciar).
const router = express.Router();

router.get("/painel", autenticar, autorizarRole("ADMIN"), blynkController.painel);
router.get("/maquinas/:maquinaId/ultimas-vendas", autenticar, autorizarRole("ADMIN"), blynkController.ultimasVendas);
router.put("/maquinas/:maquinaId/trocadora", autenticar, autorizarRole("ADMIN"), blynkController.ligarTrocadora);
router.post("/maquinas/:maquinaId/reiniciar", autenticar, autorizarRole("ADMIN"), blynkController.reiniciar);
router.get("/maquinas/:maquinaId/reinicio", autenticar, autorizarRole("ADMIN"), blynkController.statusReinicio);

export default router;
