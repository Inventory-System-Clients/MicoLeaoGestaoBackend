// Notificação no celular (16/12/2026) — ativar/desativar por aparelho,
// escolher quais alertas e mandar um teste. Ver services/notificacoesPush.js.
import { PushInscricao } from "../models/index.js";
import { enviarParaInscricao, obterChaves, tiposDoUsuario, verificarAlertasPush } from "../services/notificacoesPush.js";

const lerTipos = (tipos, usuario) => {
  if (!Array.isArray(tipos)) return null;
  const validos = new Set(tiposDoUsuario(usuario).map((t) => t.id));
  return [...new Set(tipos.filter((t) => validos.has(t)))];
};

export const chavePublica = async (req, res) => {
  try {
    const { publicKey } = await obterChaves();
    res.json({
      publicKey,
      tipos: tiposDoUsuario(req.usuario).map(({ id, label, icone }) => ({ id, label, icone })),
    });
  } catch (error) {
    console.error("[push] chave:", error);
    res.status(500).json({ error: "Não foi possível preparar as notificações." });
  }
};

export const meuAparelho = async (req, res) => {
  const endpoint = String(req.query.endpoint || "");
  const inscricao = endpoint
    ? await PushInscricao.findOne({ where: { endpoint, usuarioId: req.usuario.id } })
    : null;
  res.json({ ativo: Boolean(inscricao), tipos: inscricao?.tipos ?? null });
};

export const inscrever = async (req, res) => {
  try {
    if (tiposDoUsuario(req.usuario).length === 0) {
      return res.status(403).json({ error: "Seu acesso não inclui alertas." });
    }
    const { subscription, tipos, aparelho } = req.body || {};
    const endpoint = subscription?.endpoint;
    const { p256dh, auth } = subscription?.keys || {};
    if (!endpoint || !p256dh || !auth || !/^https:\/\//.test(endpoint)) {
      return res.status(400).json({ error: "Inscrição inválida." });
    }
    const dados = {
      usuarioId: req.usuario.id,
      endpoint,
      p256dh,
      auth,
      tipos: lerTipos(tipos, req.usuario),
      aparelho: String(aparelho || "").slice(0, 120) || null,
    };
    // O mesmo aparelho com outra pessoa logada passa a ser dessa pessoa
    const existente = await PushInscricao.findOne({ where: { endpoint } });
    if (existente) await existente.update(dados);
    else await PushInscricao.create(dados);
    // Já guarda o que tem no sino agora (só o que surgir depois vira aviso)
    verificarAlertasPush().catch(() => {});
    res.status(201).json({ ativo: true, tipos: dados.tipos });
  } catch (error) {
    console.error("[push] inscrever:", error);
    res.status(500).json({ error: "Não foi possível ativar as notificações." });
  }
};

export const mudarTipos = async (req, res) => {
  const inscricao = await PushInscricao.findOne({
    where: { endpoint: String(req.body?.endpoint || ""), usuarioId: req.usuario.id },
  });
  if (!inscricao) return res.status(404).json({ error: "Notificações não estão ativas neste aparelho." });
  await inscricao.update({ tipos: lerTipos(req.body?.tipos, req.usuario) });
  res.json({ ativo: true, tipos: inscricao.tipos });
};

export const cancelar = async (req, res) => {
  await PushInscricao.destroy({
    where: { endpoint: String(req.body?.endpoint || ""), usuarioId: req.usuario.id },
  });
  res.json({ ativo: false });
};

export const testar = async (req, res) => {
  const inscricao = await PushInscricao.findOne({
    where: { endpoint: String(req.body?.endpoint || ""), usuarioId: req.usuario.id },
  });
  if (!inscricao) return res.status(404).json({ error: "Notificações não estão ativas neste aparelho." });
  const ok = await enviarParaInscricao(inscricao, {
    title: "🔔 Mico Leão",
    body: "Pronto! Os alertas novos vão aparecer assim neste aparelho.",
    url: "/alertas",
    tag: "teste",
  });
  if (!ok) return res.status(502).json({ error: "O aparelho não recebeu. Desative e ative de novo." });
  res.json({ enviado: true });
};
