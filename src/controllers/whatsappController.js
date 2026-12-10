// Desenvolvimento → WhatsApp (10/12/2026): alertas de trocadora e Vending Pago offline
import {
  configParaTela,
  conectarWhatsapp,
  conexaoWhatsapp,
  enviarTesteWhatsapp,
  ErroWhatsapp,
  alertasOfflineSistema,
  salvarConfigWhatsapp,
  situacaoAlertas,
  verificarOffline,
} from "../services/whatsappAlertas.js";

const responder = (fn, contexto) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    if (e instanceof ErroWhatsapp) return res.status(e.status).json({ error: e.message });
    console.error(`[whatsapp] ${contexto}:`, e);
    res.status(500).json({ error: `Não foi possível ${contexto}.` });
  }
};

export const getConfig = responder(() => configParaTela(), "carregar a configuração");
export const putConfig = responder((req) => salvarConfigWhatsapp(req.body, req.usuario?.id), "salvar a configuração");
export const getConexao = responder(() => conexaoWhatsapp(), "ver a conexão");
export const postConectar = responder(() => conectarWhatsapp(), "gerar o QR Code");
export const postTeste = responder(() => enviarTesteWhatsapp(), "mandar o teste");
export const getAlertas = responder(() => situacaoAlertas(), "carregar os alertas");
export const postVerificar = responder(async () => {
  await verificarOffline();
  return situacaoAlertas();
}, "verificar agora");

// GET /api/relatorios/alertas-offline — sino de Alertas ("Máquina offline")
export const alertasOffline = responder(async () => ({ alertas: await alertasOfflineSistema() }), "carregar as máquinas offline");
