// Trilha de auditoria do Financeiro: toda criação, edição, exclusão e
// restauração grava o antes e o depois (fin_auditoria, imutável no banco).
// A "lixeira" é a lista de exclusões cujo registro ainda não voltou.
import { FinAuditoria } from "../../models/financeiro.js";

export const fotoDe = (registro) => {
  if (!registro) return null;
  const dados = typeof registro.get === "function" ? registro.get({ plain: true }) : registro;
  return JSON.parse(JSON.stringify(dados));
};

const ipDe = (req) => {
  const encaminhado = req?.headers?.["x-forwarded-for"];
  return (encaminhado ? String(encaminhado).split(",")[0] : req?.ip || req?.socket?.remoteAddress || "").trim() || null;
};

/**
 * Grava um evento de auditoria dentro da mesma transação da alteração.
 * @param {object} p { req, transaction, entidade, entidadeId, acao, antes, depois, descricao }
 */
export const auditar = async ({ req, transaction, entidade, entidadeId, acao, antes = null, depois = null, descricao = null }) => {
  await FinAuditoria.create(
    {
      usuarioId: req?.usuario?.id || null,
      usuarioNome: req?.usuario?.nome || null,
      entidade,
      entidadeId: String(entidadeId),
      acao,
      antes: fotoDe(antes),
      depois: fotoDe(depois),
      descricao: descricao ? String(descricao).slice(0, 300) : null,
      ip: ipDe(req),
    },
    { transaction },
  );
};

// Campos que mudaram entre duas fotos (para mostrar no histórico)
export const camposAlterados = (antes, depois) => {
  if (!antes || !depois) return [];
  const ignorar = new Set(["updatedAt", "updated_at", "createdAt", "created_at"]);
  const chaves = new Set([...Object.keys(antes), ...Object.keys(depois)]);
  const lista = [];
  for (const k of chaves) {
    if (ignorar.has(k)) continue;
    const a = antes[k];
    const d = depois[k];
    if (typeof a === "object" && a !== null) continue;
    if (typeof d === "object" && d !== null) continue;
    if (String(a ?? "") !== String(d ?? "")) lista.push({ campo: k, antes: a ?? null, depois: d ?? null });
  }
  return lista;
};
