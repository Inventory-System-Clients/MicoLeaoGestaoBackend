import express from "express";
import {
  criarPedidoPelucia,
  darBaixaPedidoPelucia,
  listarPedidosPelucia,
  editarPedidoPelucia,
  excluirPedidoPelucia,
} from "../controllers/pedidoPeluciaController.js";
import { autenticar, autorizarRole, registrarLog, requireAdminCadastroOuEstoque } from "../middlewares/auth.js";

const router = express.Router();

router.use(autenticar);

router.get("/", listarPedidosPelucia);
router.post(
  "/",
  requireAdminCadastroOuEstoque,
  registrarLog("CRIAR_PEDIDO_PELUCIA", "PedidoPelucia"),
  criarPedidoPelucia,
);
router.patch(
  "/:id/baixa",
  requireAdminCadastroOuEstoque,
  registrarLog("BAIXA_PEDIDO_PELUCIA", "PedidoPelucia"),
  darBaixaPedidoPelucia,
);

// Editar e excluir: Admin/Dev (ou quem ganhou a permissão). Excluir pedido
// concluído desfaz a baixa (estoque do depósito e insumos).
router.put(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EDITAR_PEDIDO_PELUCIA", "PedidoPelucia"),
  editarPedidoPelucia,
);
router.delete(
  "/:id",
  autorizarRole("ADMIN"),
  registrarLog("EXCLUIR_PEDIDO_PELUCIA", "PedidoPelucia"),
  excluirPedidoPelucia,
);

export default router;
