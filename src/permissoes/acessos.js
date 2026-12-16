import { ACOES, ACOES_POR_CHAVE } from "./catalogo.js";
import { perfilDaChave } from "./perfisCache.js";

// Desde 07/12/2026 (cadastro de perfis) o acesso de todo perfil, menos
// Admin/Desenvolvedor, é a lista de permissões do perfil (tabela `perfis`)
// mais os ajustes do usuário. As listas abaixo (PERFIS_LEGADOS,
// PADRAO_PERFIS_RESTRITOS, LIMITES_PADRAO) só servem para criar os perfis
// de antes (services/perfisIniciais.js) e para os scripts de conferência.

// Acesso total, sem lista
export const PERFIS_ACESSO_TOTAL = ["ADMIN", "DESENVOLVEDOR"];

// Perfis que já existiam: o padrão é o comportamento atual do sistema (as
// regras de perfil de cada rota). A checagem central só age quando o usuário
// tem ajuste: ação tirada -> bloqueia; ação dada a mais -> libera.
export const PERFIS_LEGADOS = ["FUNCIONARIO", "FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"];

// Perfis que começam sem nada: só usam o que está na lista (padrão + ajustes).
// Para mudar o padrão de um desses perfis, edite a lista aqui.
// Todo mundo abre manutenção e trabalha nas que vierem pro seu setor
const MANUTENCAO_BASICA = [
  "manutencao.ver",
  "manutencao.criar",
  "manutencao.mudarStatus",
  "manutencao.registrarPeca",
  "manutencao.registrarPecaQuebrada",
];

// Agenda do dia (página de Rotas): vê a sua, adiciona as suas tarefas e faz as visitas
const ROTAS_PROPRIAS = ["roteiros.ver", "roteiros.executar"];

// Todo mundo vê e trabalha nas próprias tarefas (Análise > Tarefas)
const TAREFAS = ["tarefas.minhas"];

// Todo mundo vê os malotes em que foi escolhido (recolher/contar) e marca feito
// e pede ao Financeiro (compra, reembolso, adiantamento, boleto — 14/12/2026)
const MALOTES = ["malotes.ver", "solicitacoes.pedir"];

// Todo mundo vê o estoque das lojas do seu cadastro (só consulta)
const ESTOQUE_MINHAS_LOJAS = ["estoque.minhasLojas"];

// A movimentação em passos (Operacional > Movimentação, "visitas.registrar")
// é de todos os perfis, menos Motorista e Financeiro; nas lojas marcadas no
// cadastro ou em todas (lojas.todas)
// Módulo Financeiro (14/12/2026)
export const FINANCEIRO_MODULO = [
  "financeiro.ver",
  "financeiro.lancar",
  "financeiro.baixar",
  "financeiro.excluir",
  "financeiro.conciliar",
  "financeiro.relatorios",
  "financeiro.cadastros",
  "financeiro.auditoria",
  "financeiro.solicitacoes",
  "contasPagar.ver",
  "contasPagar.criar",
  "contasPagar.editar",
  "contasPagar.pagar",
  "contasPagar.excluir",
  "gastosVariaveis.ver",
  "cotacao.ver",
];
export const PADRAO_PERFIS_RESTRITOS = {
  // Rotas: vê as que está e as que passam pelas lojas dela; faz as que está
  // Também cria as próprias rotas (precisa estar nela)
  CONSULTOR_VENDAS: ["ponto.bater", "metas.minhas", "visitas.registrar", "manutencao.aceitarNaLoja", ...ROTAS_PROPRIAS, ...MANUTENCAO_BASICA, ...TAREFAS, ...ESTOQUE_MINHAS_LOJAS, ...MALOTES],
  // Faz as rotas dele: inicia, entrega nas paradas e finaliza devolvendo o veículo
  MOTORISTA: ["ponto.bater", "metas.minhas", ...ROTAS_PROPRIAS, ...MANUTENCAO_BASICA, ...TAREFAS, ...ESTOQUE_MINHAS_LOJAS, ...MALOTES],
  // Mesmo trabalho do Consultor (ponto + movimentação nas lojas dele), sem metas
  // Rotas: vê as que está e as que passam pelas lojas dele; faz as que está
  ABASTECEDOR: ["ponto.bater", "visitas.registrar", ...ROTAS_PROPRIAS, ...MANUTENCAO_BASICA, ...TAREFAS, ...ESTOQUE_MINHAS_LOJAS, ...MALOTES],
  // Começa só com as metas por loja; os outros acessos vêm depois
  // Malotes: cadastra e acompanha todos (dinheiro é com o Financeiro)
  // 14/12/2026: entra direto no módulo Financeiro (tudo dele)
  FINANCEIRO: ["ponto.bater", "metas.minhas", "metas.gerenciar", ...MANUTENCAO_BASICA, ...TAREFAS, ...ESTOQUE_MINHAS_LOJAS, ...MALOTES, "malotes.gerenciar", ...FINANCEIRO_MODULO],
  // Cria e acompanha as rotas, vê os envios e acompanha as metas por loja.
  // Trabalha em todas as lojas (movimentação e lacre)
  GERENTE_VENDAS: [
    "ponto.bater",
    "visitas.registrar",
    "lojas.todas",
    ...MANUTENCAO_BASICA,
    "manutencao.aceitarNaLoja",
    ...TAREFAS, ...ESTOQUE_MINHAS_LOJAS, ...MALOTES,
    "roteiros.ver",
    "roteiros.verTodos",
    "roteiros.executar", // faz as visitas da agenda dela
    "envios.ver",
    "metas.gerenciar",
    "metas.minhas",
    "alertas.jogadas",
  ],
};

// Limites que já vêm para todos, menos Admin e Desenvolvedor. No usuário dá
// pra trocar por outro limite ou tirar (ajustes.limites[chave] = {}).
// (eram os da sangria, que saiu do sistema em 08/12/2026; hoje nenhum)
export const LIMITES_PADRAO = {};

// Sempre liberado pra quem está logado: ver e editar o próprio perfil
// e a lista de perfis (nome e cor, para as telas; as permissões só vão para quem gerencia perfis)
export const ROTAS_SEMPRE_LIBERADAS = [
  "GET /api/auth/perfil",
  "PUT /api/auth/perfil",
  "GET /api/perfis",
  "GET /api/configuracoes", // valores dos alertas (as telas usam os mesmos)
  // Notificação no celular: cada um no próprio aparelho (o controller confere alertas)
  "GET /api/notificacoes-push/chave",
  "GET /api/notificacoes-push/meu-aparelho",
  "POST /api/notificacoes-push/inscrever",
  "PUT /api/notificacoes-push/tipos",
  "POST /api/notificacoes-push/cancelar",
  "POST /api/notificacoes-push/testar",
];

// Admin e Desenvolvedor sempre; perfil do cadastro marcado como acesso total também
export const ehPerfilAcessoTotal = (role) =>
  PERFIS_ACESSO_TOTAL.includes(role) || Boolean(perfilDaChave(role)?.acessoTotal);
// Mantido por compatibilidade: hoje todo perfil sem acesso total é "por lista"
export const ehPerfilRestrito = (role) => !ehPerfilAcessoTotal(role);

// Permissões padrão do perfil (cadastro de perfis)
export const acoesDoPerfil = (role) => {
  const lista = perfilDaChave(role)?.acoes;
  return Array.isArray(lista) ? lista : [];
};

// "GET /api/lojas/:id" -> { metodo, regex, parametros }
const compilarRota = (rota) => {
  const [metodo, caminho] = rota.split(" ");
  const partes = caminho.split("/");
  const regex = new RegExp(
    `^${partes.map((parte) => (parte.startsWith(":") ? "[^/]+" : parte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/")}$`,
  );
  return { metodo, regex, parametros: partes.filter((p) => p.startsWith(":")).length };
};

const ROTAS_COMPILADAS = [
  ...ROTAS_SEMPRE_LIBERADAS.map((rota) => ({ ...compilarRota(rota), chave: null, sempre: true })),
  ...ACOES.flatMap((acao) =>
    (acao.rotas || []).map((rota) => ({ ...compilarRota(rota), chave: acao.chave })),
  ),
];

// Ação da requisição; rota estática ganha de rota com parâmetro
// (ex.: /api/produtos/categorias antes de /api/produtos/:id)
export const encontrarRota = (metodo, url) => {
  const caminho = String(url || "").split("?")[0].replace(/\/+$/, "") || "/";
  const candidatas = ROTAS_COMPILADAS.filter(
    (rota) => rota.metodo === String(metodo).toUpperCase() && rota.regex.test(caminho),
  );
  if (candidatas.length === 0) return null;
  return candidatas.reduce((melhor, rota) => (rota.parametros < melhor.parametros ? rota : melhor));
};

export const listaDeChaves = (valor) =>
  Array.isArray(valor) ? [...new Set(valor.filter((chave) => ACOES_POR_CHAVE.has(chave)))] : [];

// Limites por ação: { "sangrias.ver": { dias: 3, somenteProprias: true } }.
// Só ficam os limites que a ação declara no catálogo, com valor válido.
export const limparLimites = (limites) => {
  if (!limites || typeof limites !== "object") return {};
  const saida = {};
  for (const [chave, valores] of Object.entries(limites)) {
    const definicoes = ACOES_POR_CHAVE.get(chave)?.limites || [];
    const limpo = {};
    for (const definicao of definicoes) {
      const valor = valores?.[definicao.chave];
      if (definicao.tipo === "dias") {
        const dias = parseInt(valor, 10);
        if (Number.isInteger(dias) && dias >= 1 && dias <= 3650) limpo[definicao.chave] = dias;
      } else if (definicao.tipo === "sim" && valor === true) {
        limpo[definicao.chave] = true;
      }
    }
    // Objeto vazio também fica: quer dizer "este usuário não tem limite"
    // (tira o limite padrão do perfil para ele)
    if (definicoes.length > 0) saida[chave] = limpo;
  }
  return saida;
};

// Ajustes gravados no usuário (coluna acessos_personalizados)
// Ação que saiu de dentro de outra: o ajuste por usuário feito na antiga
// (dar ou tirar) vale também para a nova, a não ser que a nova tenha ajuste
// próprio. 08/12/2026: alerta de jogadas saiu de "Ver alertas".
const DIVIDIDAS = { "alertas.ver": ["alertas.jogadas"] };

export const lerAjustes = (usuario) => {
  const dados = usuario?.acessosPersonalizados || {};
  const adicionadas = listaDeChaves(dados.adicionadas);
  const removidas = listaDeChaves(dados.removidas);
  for (const [antiga, novas] of Object.entries(DIVIDIDAS)) {
    for (const nova of novas) {
      if (adicionadas.includes(nova) || removidas.includes(nova)) continue;
      if (adicionadas.includes(antiga)) adicionadas.push(nova);
      else if (removidas.includes(antiga)) removidas.push(nova);
    }
  }
  return { adicionadas, removidas, limites: limparLimites(dados.limites) };
};

// Limites que valem para o usuário numa ação ({} = sem limite).
// Admin e Desenvolvedor nunca têm limite.
export const limitesDaAcao = (usuario, chave) => {
  if (ehPerfilAcessoTotal(usuario?.role)) return {};
  const doUsuario = lerAjustes(usuario).limites;
  if (Object.prototype.hasOwnProperty.call(doUsuario, chave)) return doUsuario[chave];
  return perfilDaChave(usuario?.role)?.limites?.[chave] || {};
};

// O que o usuário pode: lista do perfil + dadas a mais − tiradas
// Permissões que todo chefe de setor ganha (ação com `chefeDeSetor: true`).
// Dá para tirar de um chefe nos Acessos dele (removidas).
export const ACOES_DE_CHEFE = ACOES.filter((acao) => acao.chefeDeSetor).map((acao) => acao.chave);

export const acoesDoUsuario = (usuario) => {
  const { adicionadas, removidas } = lerAjustes(usuario);
  const deChefe = usuario?.chefeSetor ? ACOES_DE_CHEFE : [];
  return [...new Set([...acoesDoPerfil(usuario?.role), ...deChefe, ...adicionadas])].filter(
    (chave) => !removidas.includes(chave),
  );
};

// Tem a ação? (rota ou capacidade conferida dentro do controller)
// Admin e Desenvolvedor sempre podem.
export const temAcao = (usuario, chave) => {
  if (ehPerfilAcessoTotal(usuario?.role)) return true;
  if (!ACOES_POR_CHAVE.has(chave)) return false;
  return acoesDoUsuario(usuario).includes(chave);
};

// Valida e limpa ajustes antes de gravar. Lança erro com mensagem amigável.
export const normalizarAjustes = ({ adicionadas, removidas, limites } = {}) => {
  const ajustes = {
    adicionadas: listaDeChaves(adicionadas),
    removidas: listaDeChaves(removidas),
    limites: limparLimites(limites),
  };
  ajustes.removidas = ajustes.removidas.filter((chave) => !ajustes.adicionadas.includes(chave));
  return ajustes;
};

// Decisão para uma requisição:
//   SEGUIR   -> Admin/Dev (ou rota sempre liberada): valem as regras da rota
//   LIBERAR  -> a ação da rota está na lista do usuário; regras de perfil
//               da rota (autorizarRole, requireAdmin...) não barram
//   NEGAR    -> bloqueada (fora da lista, ou rota fora do catálogo)
export const decidirAcesso = (usuario, metodo, url) => {
  if (ehPerfilAcessoTotal(usuario?.role)) return "SEGUIR";
  const rota = encontrarRota(metodo, url);
  if (rota?.sempre) return "SEGUIR";
  if (!rota) return "NEGAR";
  return acoesDoUsuario(usuario).includes(rota.chave) ? "LIBERAR" : "NEGAR";
};

const telasDe = (chaves) => [
  ...new Set(chaves.flatMap((chave) => ACOES_POR_CHAVE.get(chave)?.telas || [])),
];

// O que vai pro frontend junto com o usuário (login e /auth/perfil). Perfis
// antigos sem ajuste continuam com as regras de tela de sempre; telasLiberadas
// e telasBloqueadas só carregam o que o ajuste mudou.
export const resumoDeAcessos = (usuario) => {
  const role = usuario?.role;
  if (ehPerfilAcessoTotal(role)) return { total: true };

  const { adicionadas, removidas } = lerAjustes(usuario);
  const liberadas = acoesDoUsuario(usuario);

  return {
    total: false,
    // Todo perfil é "por lista": telas e botões seguem só `liberadas`
    restrito: true,
    adicionadas,
    removidas,
    liberadas,
    telasLiberadas: telasDe(liberadas),
    telasBloqueadas: telasDe(removidas).filter((tela) => !telasDe(liberadas).includes(tela)),
    // Nome de cada tela liberada (para a tela inicial de quem não vê o Dashboard)
    menuLiberado: liberadas
      .map((chave) => ACOES_POR_CHAVE.get(chave))
      .flatMap((acao) =>
        (acao.telas || [])
          .filter((tela) => !tela.includes(":") && tela !== "/")
          .map((tela) => ({ tela, nome: acao.nome })),
      ),
  };
};

// Padrão de cada perfil (o que vem marcado na tela de acessos). Perfis
// antigos: calculado das regras de perfil das rotas (`rotas` vem de
// listarRotasDaApi) e de `perfisPadrao` nas ações só de tela.
export const calcularPadroes = (rotas) => {
  const rolesDaRota = new Map(rotas.map((r) => [`${r.metodo} ${r.caminho}`, r.roles]));
  const padroes = Object.fromEntries(
    PERFIS_LEGADOS.map((role) => [role, []]),
  );

  for (const acao of ACOES) {
    for (const role of PERFIS_LEGADOS) {
      const temAcesso = acao.rotas?.length
        ? acao.rotas.every((rota) => {
            const roles = rolesDaRota.get(rota);
            return roles === null || (roles || []).includes(role);
          })
        : (acao.perfisPadrao || []).includes(role);
      if (temAcesso) padroes[role].push(acao.chave);
    }
  }

  return { ...padroes, ...PADRAO_PERFIS_RESTRITOS };
};
