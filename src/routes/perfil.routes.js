import express from "express";
import { autenticar, autorizarRole } from "../middlewares/auth.js";
import { listarPerfis, catalogoDePerfis, criarPerfil, atualizarPerfil, excluirPerfil } from "../controllers/perfilController.js";

const router = express.Router();

// Lista: todo mundo logado (nome e cor dos perfis nas telas)
router.get("/", autenticar, listarPerfis);
// Cadastro de perfis: ação perfis.gerenciar (padrão: só Admin)
router.get("/catalogo", autenticar, autorizarRole("ADMIN"), catalogoDePerfis);
router.post("/", autenticar, autorizarRole("ADMIN"), criarPerfil);
router.put("/:chave", autenticar, autorizarRole("ADMIN"), atualizarPerfil);
router.delete("/:chave", autenticar, autorizarRole("ADMIN"), excluirPerfil);

export default router;
