import { SECOES, gerarSecao } from "../services/relatorioGeral.js";

// GET /api/relatorios/geral/:secao e /api/graficos/geral/:secao
// Filtros (query): inicio, fim, lojaId, shoppingId, maquinaId, produtoId,
// usuarioId, agrupar (dia | semana | mes).
export const relatorioGeral = async (req, res) => {
  const { secao } = req.params;
  if (!SECOES.includes(secao)) {
    return res.status(400).json({ error: "Seção de relatório desconhecida." });
  }
  try {
    return res.json(await gerarSecao(secao, req.query));
  } catch (error) {
    console.error(`Erro no relatório (${secao}):`, error);
    return res.status(500).json({ error: "Não foi possível montar este relatório agora. Tente de novo." });
  }
};
