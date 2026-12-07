import express from "express";
import {
  verAgenda,
  lojasDaAgenda,
  listarRepeticoes,
  criarRepeticao,
  editarRepeticao,
  pararRepeticao,
  chegadaVisita,
  saidaVisita,
  reabrirVisita,
  retirarCarroAgenda,
  devolverCarroAgenda,
} from "../controllers/agendaController.js";
import { autenticar } from "../middlewares/auth.js";

// Agenda do dia (página de Rotas). Sem registrarLog: o log de atividades usa
// id UUID e a repetição tem número (como as rotas de tarefas). Ver a agenda de outra pessoa e mexer nela:
// quem tem "roteiros.verTodos" (ou "tarefas.gerenciar"); conferido no controller.
const router = express.Router();

router.get("/", autenticar, verAgenda);
// Lojas das visitas da pessoa no período (gasto variável, relatórios)
router.get("/lojas", autenticar, lojasDaAgenda);
router.get("/repeticoes", autenticar, listarRepeticoes);
router.post("/repeticoes", autenticar, criarRepeticao);
router.put("/repeticoes/:id", autenticar, editarRepeticao);
router.delete("/repeticoes/:id", autenticar, pararRepeticao);

// Visita à loja (era a parada da rota)
router.patch("/visitas/:id/chegada", autenticar, chegadaVisita);
router.patch("/visitas/:id/saida", autenticar, saidaVisita);
router.patch("/visitas/:id/reabrir", autenticar, reabrirVisita);

// Carro do dia (retirar/devolver com km)
router.post("/carro/retirar", autenticar, retirarCarroAgenda);
router.post("/carro/devolver", autenticar, devolverCarroAgenda);

export default router;
