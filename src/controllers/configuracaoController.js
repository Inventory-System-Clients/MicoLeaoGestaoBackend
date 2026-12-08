// Desenvolvimento → Configurações (08/12/2026)
import { listarConfiguracoes, salvarConfig } from "../services/configuracoes.js";

// GET /api/configuracoes — todo logado lê (as telas usam os mesmos valores)
export const listar = async (req, res) => {
  try {
    res.json(await listarConfiguracoes());
  } catch (e) {
    console.error("[configuracoes] listar:", e);
    res.status(500).json({ error: "Erro ao carregar as configurações" });
  }
};

// PUT /api/configuracoes/:chave { valor }
export const salvar = async (req, res) => {
  try {
    const valor = await salvarConfig(req.params.chave, req.body?.valor, req.usuario?.id);
    res.json({ chave: req.params.chave, valor });
  } catch (e) {
    if (e?.status) return res.status(e.status).json({ error: e.message });
    console.error("[configuracoes] salvar:", e);
    res.status(500).json({ error: "Erro ao salvar a configuração" });
  }
};
