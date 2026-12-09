import express from "express";
import registroDinheiroController from "../controllers/registroDinheiroController.js";
import { autenticar, requireAdmin, autorizarRole } from "../middlewares/auth.js";
const router = express.Router();

router.use(autenticar);

// GET /registro-dinheiro/valor-esperado — usado por qualquer funcionário
// enquanto está contando o dinheiro, pra ver a divergência em tempo real.
router.get("/valor-esperado", requireAdmin, registroDinheiroController.valorEsperado);

// GET /registro-dinheiro/conferencia — fechamento por máquina: malotes
// contados da loja + dinheiro e cartão/Pix da máquina (Blynk ou Vending Pago)
router.get("/conferencia", requireAdmin, registroDinheiroController.conferencia);

// GET /registro-dinheiro/conferencia-loja — todas as máquinas da loja de uma
// vez (fechar várias juntas) + fichas das trocadoras x lançadas
router.get("/conferencia-loja", requireAdmin, registroDinheiroController.conferenciaLoja);

// GET /registro-dinheiro/fechamentos — quais máquinas já foram fechadas no período
router.get("/fechamentos", requireAdmin, registroDinheiroController.fechamentos);

// GET /registro-dinheiro/ultimo-fechamento — pré-preenche a data de início
// do próximo fechamento com o fim do último já registrado pra essa
// máquina/loja.
router.get("/ultimo-fechamento", requireAdmin, registroDinheiroController.ultimoFechamento);

// POST /registro-dinheiro — registrar uma contagem é tarefa operacional de
// qualquer funcionário, não é "ver financeiro".
router.post("/", registroDinheiroController.criar);

// GET /registro-dinheiro — listar o histórico financeiro é só pra
// ADMIN/DESENVOLVEDOR.
router.get("/", requireAdmin, registroDinheiroController.listar);

// GET /registro-dinheiro/alertas-blink — divergências entre dinheiro+cartão
// e o valor do Blink, pra alimentar a página de Alertas. Só ADMIN.
router.get(
  "/alertas-blink",
  requireAdmin,
  registroDinheiroController.listarAlertasBlink,
);

// PATCH /registro-dinheiro/:id/resolver-alerta-blink — marca a divergência
// como revisada. Só ADMIN.
router.patch(
  "/:id/resolver-alerta-blink",
  requireAdmin,
  registroDinheiroController.resolverAlertaBlink,
);

// GET /registro-dinheiro/alertas-fichas-blink — divergências entre a
// quantidade de fichas coletadas pelo sistema e a lida na Blink. Só ADMIN.
router.get(
  "/alertas-fichas-blink",
  requireAdmin,
  registroDinheiroController.listarAlertasFichasBlink,
);

// PATCH /registro-dinheiro/:id/resolver-alerta-fichas-blink — marca a
// divergência de fichas como revisada. Só ADMIN.
router.patch(
  "/:id/resolver-alerta-fichas-blink",
  requireAdmin,
  registroDinheiroController.resolverAlertaFichasBlink,
);

// Editar e excluir: só Admin/Dev (ou quem ganhou a permissão em Perfis/Acessos).
// O log vai pelo próprio controller (id do registro é inteiro).
router.get("/:id/exclusao", autorizarRole("ADMIN"), registroDinheiroController.previaExclusao);
router.put("/:id", autorizarRole("ADMIN"), registroDinheiroController.editar);
router.delete("/:id", autorizarRole("ADMIN"), registroDinheiroController.excluir);

export default router;
