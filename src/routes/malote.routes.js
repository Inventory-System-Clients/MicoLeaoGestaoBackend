import express from "express";
import malote from "../controllers/maloteController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

// Quem gerencia (Admin; outros perfis por acesso "malotes.gerenciar")
const gestao = autorizarRole("ADMIN");

router.get("/opcoes", autenticar, gestao, malote.opcoes);
router.get("/disponiveis", autenticar, gestao, malote.disponiveis);

// Cada um vê os malotes em que está (recolhimento/contagem); o gestor vê todos
router.get("/", autenticar, malote.listar);

router.post("/", autenticar, gestao, registrarLog("CRIAR_MALOTE", "Malote"), malote.criar);
router.put("/:id", autenticar, gestao, registrarLog("EDITAR_MALOTE", "Malote"), malote.editar);
router.delete("/:id", autenticar, gestao, registrarLog("EXCLUIR_MALOTE", "Malote"), malote.excluir);
router.patch("/:id/desfazer", autenticar, gestao, registrarLog("DESFAZER_MALOTE", "Malote"), malote.desfazer);

// Quem foi escolhido (o controller confere) ou o gestor
router.patch("/:id/recolher", autenticar, registrarLog("RECOLHER_MALOTE", "Malote"), malote.recolher);
router.patch("/:id/contar", autenticar, registrarLog("CONTAR_MALOTE", "Malote"), malote.contar);

export default router;
