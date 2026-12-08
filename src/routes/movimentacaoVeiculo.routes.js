import express from "express";
import {
  registrarMovimentacaoVeiculo,
  listarMovimentacoesVeiculo,
  ultimasMovimentacoesPorVeiculo,
  editarMovimentacaoVeiculo,
  excluirMovimentacaoVeiculo,
} from "../controllers/movimentacaoVeiculoController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";

const router = express.Router();

// Buscar últimas movimentações de cada veículo
router.get("/ultimas", autenticar, ultimasMovimentacoesPorVeiculo);

// Registrar retirada ou devolução
router.post("/", autenticar, registrarMovimentacaoVeiculo);
// Listar movimentações com filtro
router.get("/", autenticar, listarMovimentacoesVeiculo);

// Corrigir/excluir um registro do histórico: Admin/Dev (ou com permissão).
// O log vai pelo próprio controller.
router.put("/:id", autenticar, autorizarRole("ADMIN"), editarMovimentacaoVeiculo);
router.delete("/:id", autenticar, autorizarRole("ADMIN"), excluirMovimentacaoVeiculo);

export default router;
