// Cria os perfis que existiam antes do cadastro de perfis (07/12/2026), se
// ainda não existirem. A lista de permissões de cada um sai das regras de
// antes (regras de perfil de cada rota + PADRAO_PERFIS_RESTRITOS), então
// ninguém ganha nem perde acesso. Idempotente: perfil que já existe não muda.
import { Perfil } from "../models/index.js";
import { calcularPadroes, FINANCEIRO_MODULO, LIMITES_PADRAO } from "../permissoes/acessos.js";
import { listarRotasDaApi } from "../permissoes/rotasDaApi.js";
import { recarregarPerfis } from "../permissoes/perfisCache.js";

// Nomes, cores e descrições: os mesmos que ficavam em frontend/src/utils/perfis.js
export const PERFIS_INICIAIS = [
  { chave: "ADMIN", nome: "Administrador", nomeCurto: "Admin", cor: "bg-primary/20 text-primary", descricao: "Administradores têm acesso total ao sistema", acessoTotal: true, fixo: true },
  { chave: "DESENVOLVEDOR", nome: "Desenvolvedor", nomeCurto: "Dev", cor: "bg-purple-100 text-purple-800", descricao: "Desenvolvedores têm acesso de admin e controle do desenvolvimento", acessoTotal: true, fixo: true },
  { chave: "FUNCIONARIO", nome: "Funcionário", nomeCurto: "Funcionário", cor: "bg-blue-100 text-blue-800", descricao: "Funcionários têm acesso limitado às lojas autorizadas" },
  {
    chave: "FUNCIONARIO_ESTOQUE",
    nome: "Chefe de Expedição",
    nomeCurto: "Chefe Exped.",
    cor: "bg-orange-100 text-orange-800",
    descricao:
      "Além do acesso de funcionário, também vê estoque, monta envios/carrinhos, vê a lista de compras, cuida da Fabricação de Prêmios (insumos, receitas, pedidos) e acessa todas as lojas — sem acesso a financeiro ou edição de usuários/lojas",
  },
  {
    chave: "FUNCIONARIO_CADASTRO",
    nome: "Funcionário de Cadastro",
    nomeCurto: "Func. Cadastro",
    cor: "bg-teal-100 text-teal-800",
    descricao:
      "Acesso quase total ao sistema (lojas, máquinas, produtos, estoque, agenda do dia, manutenção etc) — sem acesso a financeiro, gráficos, relatórios ou gestão de usuários",
  },
  {
    chave: "CONSULTOR_VENDAS",
    nome: "Consultor de Vendas",
    nomeCurto: "Consultor",
    cor: "bg-pink-100 text-pink-800",
    descricao:
      "Trabalha nas lojas marcadas no cadastro: ao entrar bate o ponto e faz a movimentação em passos (foto do relógio, abastecimento, limpeza, conferência).",
  },
  {
    chave: "MOTORISTA",
    nome: "Motorista",
    nomeCurto: "Motorista",
    cor: "bg-yellow-100 text-yellow-800",
    descricao: "Segue a agenda do dia dele: ao entrar bate o ponto, pega o veículo, faz as visitas (cheguei, feito, saí) e devolve o veículo.",
  },
  {
    chave: "GERENTE_VENDAS",
    nome: "Gerente de Vendas",
    nomeCurto: "Gerente",
    cor: "bg-indigo-100 text-indigo-800",
    descricao: "Monta e acompanha a agenda do dia de todos, vê os envios e acompanha as Metas por Loja.",
  },
  {
    chave: "ABASTECEDOR",
    nome: "Abastecedor",
    nomeCurto: "Abastecedor",
    cor: "bg-green-100 text-green-800",
    descricao: "Como o Consultor, mas sem metas: trabalha nas lojas marcadas no cadastro, bate o ponto ao entrar e faz a movimentação em passos.",
  },
  {
    chave: "FINANCEIRO",
    nome: "Financeiro",
    nomeCurto: "Financeiro",
    cor: "bg-emerald-100 text-emerald-800",
    descricao: "Começa com Metas por Loja (lança o dinheiro que entrou e cadastra metas e comissões).",
  },
];

// Permissões criadas depois que os perfis já existiam: entram uma vez (por
// id) nos perfis indicados. Perfil criado depois já nasce com elas aplicadas.
// Para uma permissão nova que algum perfil deve ganhar, acrescente aqui.
export const PERMISSOES_NOVAS = [
  {
    id: "2026-12-07-regras-por-perfil",
    // Regras que olhavam o nome do perfil no código viraram permissão
    acoes: {
      "pecas.carrinhoProprio": ["FUNCIONARIO"],
      "treinamentos.verTodos": ["FUNCIONARIO_CADASTRO"],
      "manutencao.aceitarNaLoja": ["CONSULTOR_VENDAS", "GERENTE_VENDAS"],
    },
  },
  {
    id: "2026-12-08-alerta-jogadas",
    // O alerta de jogadas por prêmio saiu de "Ver alertas" e virou permissão
    // própria: quem já via os alertas continua vendo; o Gerente passa a ver
    acoes: { "alertas.jogadas": ["GERENTE_VENDAS"] },
    quemTem: { "alertas.jogadas": "alertas.ver" },
  },
  {
    id: "2026-12-14-modulo-financeiro",
    // Módulo Financeiro: o perfil Financeiro entra direto nele
    acoes: Object.fromEntries(FINANCEIRO_MODULO.map((chave) => [chave, ["FINANCEIRO"]])),
  },
  {
    id: "2026-12-14-solicitacoes",
    // Qualquer funcionário pede ao Financeiro; o perfil Financeiro responde
    todos: ["solicitacoes.pedir"],
    acoes: { "financeiro.solicitacoes": ["FINANCEIRO"] },
  },
  {
    id: "2026-12-14-deposito-principal",
    // Tela Depósito Principal: quem cuida de estoque (mesmos da Fabricação)
    acoes: Object.fromEntries(
      ["depositoPrincipal.ver", "depositoPrincipal.composicao", "depositoPrincipal.montar", "depositoPrincipal.excluirMontagem"].map(
        (chave) => [chave, ["FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"]],
      ),
    ),
  },
  {
    id: "2026-12-21-remover-peca-manutencao",
    // Tirar peça usada/quebrada já registrada: quem gerencia manutenção (Cadastro)
    acoes: { "manutencao.removerPecaRegistrada": ["FUNCIONARIO_CADASTRO"] },
  },
];

const aplicarPermissoesNovas = async () => {
  const perfis = await Perfil.findAll();
  for (const perfil of perfis) {
    const aplicadas = Array.isArray(perfil.novidadesAplicadas) ? perfil.novidadesAplicadas : [];
    const pendentes = PERMISSOES_NOVAS.filter((n) => !aplicadas.includes(n.id));
    if (!pendentes.length) continue;
    const acoes = new Set(perfil.acoes || []);
    for (const novidade of pendentes) {
      for (const [chave, chavesPerfis] of Object.entries(novidade.acoes || {})) {
        if (!perfil.acessoTotal && chavesPerfis.includes(perfil.chave)) acoes.add(chave);
      }
      // todos: [acoes] -> todo perfil (sem acesso total) ganha
      for (const chave of novidade.todos || []) {
        if (!perfil.acessoTotal) acoes.add(chave);
      }
      // quemTem: { novaAcao: "acaoQueJaTinha" } -> perfil que tinha a outra ganha a nova
      for (const [chave, jaTinha] of Object.entries(novidade.quemTem || {})) {
        if (!perfil.acessoTotal && (perfil.acoes || []).includes(jaTinha)) acoes.add(chave);
      }
    }
    await perfil.update({ acoes: [...acoes], novidadesAplicadas: [...aplicadas, ...pendentes.map((n) => n.id)] });
  }
};

export const semearPerfis = async () => {
  const existentes = new Set((await Perfil.findAll({ attributes: ["chave"] })).map((p) => p.chave));
  const faltando = PERFIS_INICIAIS.filter((p) => !existentes.has(p.chave));
  if (faltando.length) {
    const padroes = calcularPadroes(listarRotasDaApi());
    for (const perfil of faltando) {
      const ordem = PERFIS_INICIAIS.indexOf(perfil) + 1;
      await Perfil.create({
        ...perfil,
        ordem,
        acoes: perfil.acessoTotal ? [] : padroes[perfil.chave] || [],
        limites: perfil.acessoTotal ? {} : LIMITES_PADRAO,
        // a lista acima já sai do código atual (com as permissões novas)
        novidadesAplicadas: PERMISSOES_NOVAS.map((n) => n.id),
      });
    }
    console.log(`✅ Perfis criados no cadastro de perfis: ${faltando.map((p) => p.chave).join(", ")}`);
  }
  await aplicarPermissoesNovas();
  return recarregarPerfis();
};
