import express from "express";
import { listarRoteiros } from "../controllers/roteiroController.js";
import { autenticar } from "../middlewares/auth.js";

// Rotas antigas: só a consulta das finalizadas. Desde 07/12/2026 o trabalho
// de cada dia é a agenda (routes/agenda.routes.js).
const router = express.Router();

router.get("/", autenticar, listarRoteiros);

export default router;
