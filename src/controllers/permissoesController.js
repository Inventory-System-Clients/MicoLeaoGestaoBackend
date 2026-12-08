import { CATALOGO } from "../permissoes/catalogo.js";
import { LIMITES_PADRAO } from "../permissoes/acessos.js";
import { listaDePerfis } from "../permissoes/perfisCache.js";

// Catálogo para a tela de acessos do usuário (sem as rotas da API). O padrão
// de cada perfil é a lista do cadastro de perfis (tabela `perfis`).
export const obterCatalogo = async (req, res) => {
  try {
    const perfis = listaDePerfis().filter((p) => !p.acessoTotal);
    res.json({
      areas: CATALOGO.map((area) => ({
        area: area.area,
        nome: area.nome,
        acoes: area.acoes.map(({ chave, nome, requer, telas, limites, capacidade, chefeDeSetor }) => ({
          chave,
          nome,
          requer: requer || [],
          somenteAdmin: false, // não existe mais: qualquer permissão pode ir para um perfil
          capacidade: Boolean(capacidade),
          chefeDeSetor: Boolean(chefeDeSetor), // vem junto para todo chefe de setor
          telas: telas || [],
          limites: limites || [],
        })),
      })),
      padroes: Object.fromEntries(perfis.map((p) => [p.chave, p.acoes || []])),
      limitesPorPerfil: Object.fromEntries(perfis.map((p) => [p.chave, p.limites || {}])),
      // Compatibilidade (telas antigas): limites dos perfis criados em 07/12/2026
      limitesPadrao: LIMITES_PADRAO,
    });
  } catch (error) {
    console.error("Erro ao montar catálogo de acessos:", error);
    res.status(500).json({ error: "Erro ao carregar catálogo de acessos" });
  }
};
