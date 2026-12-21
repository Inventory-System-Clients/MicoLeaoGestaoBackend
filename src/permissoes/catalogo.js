// Catálogo de ações do sistema: cada ação liga/desliga um conjunto de rotas
// da API ("MÉTODO /api/caminho", com :parametros como no Express) e,
// opcionalmente, telas do frontend (caminhos do React Router).
//
// Regras (conferidas por `npm run verificar:permissoes`):
// - toda rota autenticada da API está em exatamente uma ação;
// - as rotas de uma mesma ação têm hoje os mesmos perfis com acesso
//   (assim o padrão de cada perfil fica idêntico ao comportamento atual);
// - ação só de tela (sem rotas) informa `perfisPadrao` (quem vê a tela hoje).
//
// Campos opcionais:
//   requer: outras ações que precisam vir junto (a tela marca sozinha)
//   capacidade: ação sem rota própria, conferida dentro do controller com
//     temAcao(usuario, chave) (ex.: ver valores em R$). Usa `perfisPadrao`.
//   limites: restrições que dá pra pôr em quem tem a ação (aplicadas dentro
//     da consulta, ver permissoes/limites.js). Tipos:
//       "dias" -> número de dias (vazio = sem limite)
//       "sim"  -> liga/desliga
//     Sem limite configurado, vale tudo (como sempre foi).

// Limites reaproveitados
const LIMITE_DIAS = { chave: "dias", tipo: "dias", nome: "Só dos últimos N dias" };
export const CATALOGO = [
  {
    area: "dashboard",
    nome: "Início",
    acoes: [
      {
        chave: "dashboard.ver",
        nome: "Ver o Dashboard (tela inicial)",
        telas: ["/"],
        perfisPadrao: ["FUNCIONARIO", "FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"],
      },
    ],
  },
  {
    area: "shoppings",
    nome: "Shoppings",
    acoes: [
      {
        chave: "shoppings.ver",
        nome: "Ver shoppings",
        rotas: ["GET /api/shoppings", "GET /api/shoppings/:id"],
        telas: ["/shoppings"],
      },
      {
        chave: "shoppings.gerenciar",
        nome: "Cadastrar, editar e excluir shopping",
        rotas: ["POST /api/shoppings", "PUT /api/shoppings/:id", "DELETE /api/shoppings/:id"],
        requer: ["shoppings.ver"],
      },
    ],
  },
  {
    area: "lojas",
    nome: "Lojas",
    acoes: [
      {
        chave: "lojas.ver",
        nome: "Ver lojas",
        rotas: ["GET /api/lojas", "GET /api/lojas/visao-dados", "GET /api/lojas/:id"],
        telas: ["/lojas", "/lojas/:id"],
      },
      {
        chave: "lojas.criar",
        nome: "Cadastrar loja",
        rotas: ["POST /api/lojas"],
        telas: ["/lojas/nova"],
        requer: ["lojas.ver"],
      },
      {
        chave: "lojas.editar",
        nome: "Editar loja",
        rotas: ["PUT /api/lojas/:id"],
        telas: ["/lojas/:id/editar"],
        requer: ["lojas.ver"],
      },
      { chave: "lojas.excluir", nome: "Excluir loja", rotas: ["DELETE /api/lojas/:id"] },
      {
        chave: "lojas.documentos",
        nome: "Ver, enviar e remover PDFs da loja (contratos)",
        rotas: [
          "GET /api/lojas/:id/documentos",
          "POST /api/lojas/:id/documentos",
          "DELETE /api/lojas/:id/documentos/:documentoId",
        ],
        requer: ["lojas.ver"],
      },
      {
        chave: "lojas.visaoGeral",
        // Desde 2026-11-26 é a lista de lojas do menu (a antiga /lojas redireciona pra cá)
        nome: "Ver lista de lojas (Visão das Lojas)",
        telas: ["/visao-lojas"],
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["lojas.ver"],
      },
      {
        chave: "lojas.todas",
        nome: "Ver e conferir lacre de todas as lojas (não só as autorizadas)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_ESTOQUE"],
      },
      {
        chave: "lojas.gastosFixosVer",
        nome: "Ver gastos fixos da loja",
        rotas: ["GET /api/gastos-fixos-loja/:lojaId"],
      },
      {
        chave: "lojas.gastosFixosSalvar",
        nome: "Lançar/editar gastos fixos da loja",
        rotas: ["POST /api/gastos-fixos-loja/:lojaId"],
        requer: ["lojas.gastosFixosVer"],
      },
      {
        chave: "lojas.extintoresVer",
        nome: "Ver extintores da loja",
        rotas: ["GET /api/extintores-loja/:lojaId"],
      },
      {
        chave: "lojas.extintoresSalvar",
        nome: "Lançar/editar extintores da loja",
        rotas: ["POST /api/extintores-loja/:lojaId"],
        requer: ["lojas.extintoresVer"],
      },
    ],
  },
  {
    area: "projetosLoja",
    nome: "Projetos de Loja",
    acoes: [
      {
        chave: "projetosLoja.ver",
        nome: "Ver projetos de loja",
        rotas: ["GET /api/projetos-loja", "GET /api/projetos-loja/:id"],
        telas: ["/projetos-loja"],
      },
      {
        chave: "projetosLoja.criar",
        nome: "Criar projeto de loja",
        rotas: ["POST /api/projetos-loja"],
        telas: ["/projetos-loja/novo"],
        requer: ["projetosLoja.ver"],
      },
      {
        chave: "projetosLoja.editar",
        nome: "Editar projeto de loja",
        rotas: ["PUT /api/projetos-loja/:id"],
        telas: ["/projetos-loja/:id/editar"],
        requer: ["projetosLoja.ver"],
      },
      {
        chave: "projetosLoja.concluir",
        nome: "Concluir projeto (loja vira real)",
        rotas: ["POST /api/projetos-loja/:id/concluir"],
        requer: ["projetosLoja.editar"],
      },
      {
        chave: "projetosLoja.excluir",
        nome: "Excluir projeto de loja",
        rotas: ["DELETE /api/projetos-loja/:id"],
      },
      {
        chave: "projetosLoja.documentos",
        nome: "Ver, enviar e remover PDFs do projeto",
        rotas: [
          "GET /api/projetos-loja/:id/documentos",
          "POST /api/projetos-loja/:id/documentos",
          "DELETE /api/projetos-loja/:id/documentos/:documentoId",
        ],
        requer: ["projetosLoja.ver"],
      },
    ],
  },
  {
    area: "campanhas",
    nome: "Campanhas",
    acoes: [
      {
        chave: "campanhas.ver",
        nome: "Ver campanhas (custos, receita e lucro)",
        rotas: ["GET /api/campanhas", "GET /api/campanhas/opcoes", "GET /api/campanhas/:id"],
        telas: ["/campanhas", "/campanhas/:id", "/campanhas/:id/relatorio"],
      },
      {
        chave: "campanhas.criar",
        nome: "Criar campanha",
        rotas: ["POST /api/campanhas"],
        telas: ["/campanhas/nova"],
        requer: ["campanhas.ver"],
      },
      {
        chave: "campanhas.editar",
        nome: "Editar campanha (nome, período, lojas, shoppings)",
        rotas: ["PUT /api/campanhas/:id"],
        telas: ["/campanhas/:id/editar"],
        requer: ["campanhas.ver"],
      },
      {
        chave: "campanhas.lancar",
        nome: "Lançar pessoas, veículos, gastos e máquinas na campanha",
        rotas: [
          "GET /api/campanhas/:id/pessoas/sugestao",
          "GET /api/campanhas/:id/veiculos/abastecimentos",
          "GET /api/campanhas/custos-do-sistema",
          "POST /api/campanhas/:id/pessoas",
          "PUT /api/campanhas/:id/pessoas/:itemId",
          "DELETE /api/campanhas/:id/pessoas/:itemId",
          "POST /api/campanhas/:id/veiculos",
          "PUT /api/campanhas/:id/veiculos/:itemId",
          "DELETE /api/campanhas/:id/veiculos/:itemId",
          "POST /api/campanhas/:id/custos",
          "PUT /api/campanhas/:id/custos/:itemId",
          "DELETE /api/campanhas/:id/custos/:itemId",
          "POST /api/campanhas/:id/maquinas",
          "PUT /api/campanhas/:id/maquinas/:itemId",
          "DELETE /api/campanhas/:id/maquinas/:itemId",
          "POST /api/campanhas/:id/compras",
          "PUT /api/campanhas/:id/compras/:itemId",
          "DELETE /api/campanhas/:id/compras/:itemId",
        ],
        requer: ["campanhas.ver"],
      },
      {
        chave: "campanhas.excluir",
        nome: "Excluir campanha",
        rotas: ["DELETE /api/campanhas/:id"],
        requer: ["campanhas.ver"],
      },
    ],
  },
  {
    area: "maquinas",
    nome: "Máquinas",
    acoes: [
      {
        chave: "maquinas.ver",
        nome: "Ver máquinas",
        rotas: [
          "GET /api/maquinas",
          "GET /api/maquinas/:id",
          "GET /api/maquinas/:id/estoque",
          "GET /api/maquinas/:id/produto-sugerido",
          "GET /api/maquinas/:id/problema",
          "GET /api/maquinas/:id/transferencias",
        ],
        telas: ["/maquinas", "/maquinas/:id"],
      },
      {
        chave: "maquinas.criar",
        nome: "Cadastrar máquina",
        rotas: ["POST /api/maquinas"],
        telas: ["/maquinas/nova"],
        requer: ["maquinas.ver"],
      },
      {
        chave: "maquinas.editar",
        nome: "Editar máquina",
        rotas: ["PUT /api/maquinas/:id"],
        telas: ["/maquinas/:id/editar"],
        requer: ["maquinas.ver"],
      },
      {
        chave: "maquinas.ajustarQuantidade",
        nome: "Editar capacidade padrão e quantidade de prêmios da máquina (ajuste)",
        rotas: ["PATCH /api/maquinas/:id/quantidade"],
        requer: ["maquinas.ver"],
      },
      {
        chave: "maquinas.transferir",
        nome: "Transferir máquina de loja",
        rotas: ["POST /api/maquinas/:id/transferir"],
        requer: ["maquinas.ver"],
      },
      { chave: "maquinas.excluir", nome: "Excluir máquina", rotas: ["DELETE /api/maquinas/:id"] },
      {
        chave: "maquinas.visaoGeral",
        // Desde 2026-11-11 é a lista de máquinas do menu (a antiga /maquinas redireciona pra cá)
        nome: "Ver lista de máquinas (Visão das Máquinas)",
        telas: ["/visao-maquinas"],
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["maquinas.ver"],
      },
      {
        chave: "maquinas.auditoria",
        nome: "Ver tela de Auditoria de Máquinas",
        telas: ["/auditoria-maquinas"],
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["maquinas.ver"],
      },
      {
        chave: "maquinas.relatorioTransferencias",
        nome: "Ver relatório de transferências de máquinas",
        rotas: ["GET /api/relatorios/transferencias-maquinas"],
        telas: ["/relatorios/transferencias-maquinas"],
      },
      { chave: "tiposMaquina.ver", nome: "Ver tipos de máquina", rotas: ["GET /api/tipos-maquina"] },
      {
        chave: "tiposMaquina.criar",
        nome: "Cadastrar tipo de máquina",
        rotas: ["POST /api/tipos-maquina"],
      },
      {
        chave: "tiposMaquina.editar",
        nome: "Editar tipo de máquina",
        rotas: ["PUT /api/tipos-maquina/:id"],
      },
      {
        chave: "tiposMaquina.excluir",
        nome: "Excluir tipo de máquina",
        rotas: ["DELETE /api/tipos-maquina/:id"],
      },
    ],
  },
  {
    area: "produtos",
    nome: "Produtos",
    acoes: [
      {
        chave: "produtos.ver",
        nome: "Ver produtos",
        rotas: ["GET /api/produtos", "GET /api/produtos/categorias", "GET /api/produtos/subcategorias", "GET /api/produtos/tipos", "GET /api/produtos/:id"],
        telas: ["/produtos"],
      },
      {
        chave: "produtos.categorias",
        nome: "Cadastrar, renomear e excluir categorias e subcategorias de produto",
        rotas: [
          "GET /api/produtos/tipos/cadastro",
          "POST /api/produtos/tipos",
          "PUT /api/produtos/tipos/:id",
          "DELETE /api/produtos/tipos/:id",
          "GET /api/produtos/categorias/cadastro",
          "POST /api/produtos/categorias",
          "PUT /api/produtos/categorias/:id",
          "DELETE /api/produtos/categorias/:id",
          "GET /api/produtos/subcategorias/cadastro",
          "POST /api/produtos/subcategorias",
          "PUT /api/produtos/subcategorias/:id",
          "DELETE /api/produtos/subcategorias/:id",
        ],
        requer: ["produtos.ver"],
      },
      {
        chave: "produtos.criar",
        nome: "Cadastrar produto",
        rotas: ["POST /api/produtos"],
        telas: ["/produtos/novo"],
        requer: ["produtos.ver"],
      },
      {
        chave: "produtos.editar",
        nome: "Editar produto",
        rotas: ["PUT /api/produtos/:id"],
        telas: ["/produtos/:id/editar"],
        requer: ["produtos.ver"],
      },
      { chave: "produtos.excluir", nome: "Excluir produto", rotas: ["DELETE /api/produtos/:id"] },
    ],
  },
  {
    area: "movimentacoes",
    nome: "Movimentações (contadores)",
    acoes: [
      {
        chave: "movimentacoes.ver",
        nome: "Consultar movimentações e última leitura",
        rotas: [
          "GET /api/movimentacoes",
          "GET /api/movimentacoes/maquina/:maquinaId/ultima",
          "GET /api/movimentacoes/loja/:lojaId/maquina/:maquinaId/ultima",
          "GET /api/movimentacoes/:id",
        ],
      },
      {
        chave: "movimentacoes.historico",
        nome: "Ver tela Histórico de Movimentações",
        telas: ["/movimentacoes"],
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["movimentacoes.ver"],
      },
      {
        chave: "movimentacoes.registrar",
        nome: "Registrar movimentação",
        rotas: ["POST /api/movimentacoes"],
      },
      {
        chave: "movimentacoes.editar",
        nome: "Editar movimentação",
        rotas: ["PUT /api/movimentacoes/:id"],
        limites: [
          { chave: "dias", tipo: "dias", nome: "Só movimentações lançadas nos últimos N dias" },
        ],
      },
      {
        chave: "movimentacoes.editarDeOutros",
        nome: "Editar movimentação lançada por outra pessoa",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["movimentacoes.editar"],
      },
      {
        chave: "movimentacoes.corrigirContadores",
        nome: "Lançar contador menor que o anterior / abastecer acima do total (correção)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
      },
      {
        chave: "movimentacoes.excluir",
        nome: "Excluir movimentação (o estoque abastecido volta para a loja)",
        rotas: ["DELETE /api/movimentacoes/:id"],
      },
      {
        chave: "movimentacoes.lerContadoresIa",
        nome: "Ler contadores por foto (IA)",
        rotas: ["POST /api/assistente-ia/ler-contadores"],
      },
    ],
  },
  {
    area: "alertas",
    nome: "Alertas",
    acoes: [
      {
        chave: "alertas.ver",
        nome: "Ver alertas (movimentação, estoque, extintor, contrato…)",
        rotas: [
          "GET /api/relatorios/alertas-movimentacao-out",
          "GET /api/relatorios/alertas-movimentacao-in",
          "GET /api/relatorios/alertas-movimentacao-inconsistente",
          "GET /api/relatorios/alertas-estoque",
          "GET /api/relatorios/alertas-maquina-parada",
          "GET /api/relatorios/alertas-offline",
          "GET /api/relatorios/alertas-extintor",
          "GET /api/relatorios/alertas-contrato",
          "GET /api/relatorios/alertas-abastecimento-incompleto",
          "GET /api/alertas-movimentacao",
        ],
        telas: ["/alertas"],
      },
      {
        // 08/12/2026: alerta próprio, para dar a quem não vê os outros
        // (ex.: Gerente). Chefe de setor ganha sozinho (chefeDeSetor).
        chave: "alertas.jogadas",
        nome: "Ver alerta de jogadas por prêmio fora do esperado (10% a mais ou a menos)",
        rotas: ["GET /api/relatorios/alertas-bom-desempenho"],
        telas: ["/alertas"],
        chefeDeSetor: true,
      },
      {
        chave: "alertas.resolver",
        nome: "Resolver/descartar alertas",
        rotas: [
          "DELETE /api/relatorios/alertas-movimentacao-inconsistente/:id",
          "PATCH /api/alertas-movimentacao/:id/resolver",
        ],
        requer: ["alertas.ver"],
      },
      {
        chave: "alertas.registrar",
        nome: "Registrar alerta de movimentação",
        rotas: ["POST /api/alertas-movimentacao"],
      },
    ],
  },
  {
    area: "relatorios",
    nome: "Relatórios e Gráficos",
    acoes: [
      {
        chave: "relatorios.ver",
        nome: "Ver relatórios (financeiro, lojas, máquinas, estoque, movimentações e tudo mais)",
        rotas: [
          "GET /api/relatorios/balanco-semanal",
          "GET /api/relatorios/performance-maquinas",
          "GET /api/relatorios/todas-lojas",
          "GET /api/relatorios/dashboard",
          "GET /api/relatorios/geral/:secao",
          "GET /api/relatorios/faturamento-maquinas",
        ],
        telas: ["/relatorios"],
      },
      {
        chave: "relatorios.imprimir",
        nome: "Gerar relatório para impressão/exportar",
        rotas: ["GET /api/relatorios/impressao"],
        requer: ["relatorios.ver"],
      },
      {
        chave: "relatorios.fechamentoVer",
        nome: "Ver fechamentos mensais",
        rotas: [
          "GET /api/fechamentos-mensais-relatorio",
          "GET /api/fechamentos-mensais-relatorio/:id",
        ],
      },
      {
        chave: "relatorios.fechamentoGerar",
        nome: "Gerar fechamento mensal",
        rotas: ["POST /api/fechamentos-mensais-relatorio"],
        requer: ["relatorios.fechamentoVer"],
      },
      {
        chave: "graficos.ver",
        nome: "Ver gráficos (evolução, rankings e composição)",
        rotas: ["GET /api/graficos/dashboard", "GET /api/graficos/ranking-lucro-bruto-lojas", "GET /api/graficos/geral/:secao"],
        telas: ["/graficos"],
      },
      {
        chave: "logs.ver",
        nome: "Ver log de atividades",
        rotas: ["GET /api/logs-atividade"],
      },
    ],
  },
  {
    area: "dinheiro",
    nome: "Dinheiro",
    acoes: [
      {
        chave: "dinheiro.registrar",
        nome: "Registrar contagem de dinheiro",
        rotas: ["POST /api/registro-dinheiro"],
      },
      {
        chave: "dinheiro.verValorEsperado",
        nome: "Ver valor esperado e conferência da máquina (malote, Blynk, Vending Pago)",
        rotas: ["GET /api/registro-dinheiro/valor-esperado", "GET /api/registro-dinheiro/conferencia", "GET /api/registro-dinheiro/conferencia-loja"],
      },
      {
        chave: "dinheiro.verUltimoFechamento",
        nome: "Ver último fechamento de dinheiro",
        rotas: ["GET /api/registro-dinheiro/ultimo-fechamento"],
      },
      {
        chave: "dinheiro.ver",
        nome: "Ver registros de dinheiro",
        rotas: ["GET /api/registro-dinheiro", "GET /api/registro-dinheiro/fechamentos"],
        telas: ["/registrar-dinheiro"],
        limites: [
          LIMITE_DIAS,
          { chave: "somenteProprios", tipo: "sim", nome: "Só o que ele mesmo contou" },
        ],
      },
      {
        chave: "dinheiro.editar",
        nome: "Editar registro de dinheiro (valores contados, fichas, quem conferiu)",
        rotas: ["PUT /api/registro-dinheiro/:id"],
        requer: ["dinheiro.ver"],
      },
      {
        chave: "dinheiro.excluir",
        nome: "Excluir registro de dinheiro (malotes voltam, gastos lançados junto saem)",
        rotas: [
          "GET /api/registro-dinheiro/:id/exclusao",
          "DELETE /api/registro-dinheiro/:id",
        ],
        requer: ["dinheiro.ver"],
      },
      {
        chave: "dinheiro.verAlertasBlink",
        nome: "Ver alertas Blink",
        rotas: [
          "GET /api/registro-dinheiro/alertas-blink",
          "GET /api/registro-dinheiro/alertas-fichas-blink",
        ],
      },
      {
        chave: "dinheiro.resolverAlertasBlink",
        nome: "Resolver alertas Blink",
        rotas: [
          "PATCH /api/registro-dinheiro/:id/resolver-alerta-blink",
          "PATCH /api/registro-dinheiro/:id/resolver-alerta-fichas-blink",
        ],
        requer: ["dinheiro.verAlertasBlink"],
      },
      {
        chave: "dinheiro.verTotais",
        nome: "Ver totais de dinheiro e Pix",
        rotas: ["GET /api/totais/dinheiro-pix"],
      },
    ],
  },
  {
    area: "financeiro",
    nome: "Financeiro",
    acoes: [
      {
        chave: "contasPagar.ver",
        nome: "Ver contas a pagar",
        rotas: ["GET /api/contas-pagar"],
        telas: ["/contas-a-pagar"],
      },
      {
        chave: "contasPagar.criar",
        nome: "Lançar conta a pagar",
        rotas: ["POST /api/contas-pagar"],
        requer: ["contasPagar.ver"],
      },
      {
        chave: "contasPagar.editar",
        nome: "Editar conta a pagar",
        rotas: ["PUT /api/contas-pagar/:id"],
        requer: ["contasPagar.ver"],
      },
      {
        chave: "contasPagar.pagar",
        nome: "Dar baixa (pagar) conta",
        rotas: ["PATCH /api/contas-pagar/:id/pagar"],
        requer: ["contasPagar.ver"],
      },
      {
        chave: "contasPagar.excluir",
        nome: "Excluir conta a pagar",
        rotas: ["DELETE /api/contas-pagar/:id"],
      },
      {
        // 09/12/2026 (item 8): conta paga volta para pendente; depois dá
        // para editar ou excluir. Padrão: só Admin/Dev.
        chave: "contasPagar.desfazerPagamento",
        nome: "Desfazer pagamento de conta já paga (volta para pendente)",
        rotas: ["PATCH /api/contas-pagar/:id/desfazer-pagamento"],
        requer: ["contasPagar.ver"],
      },
      {
        chave: "gastosVariaveis.ver",
        nome: "Ver gastos variáveis",
        rotas: ["GET /api/gastos-variaveis"],
        telas: ["/gastos-variaveis"],
      },
      {
        chave: "gastosVariaveis.criar",
        nome: "Lançar gasto variável",
        rotas: ["POST /api/gastos-variaveis"],
      },
      {
        chave: "gastosVariaveis.editar",
        nome: "Editar gasto variável",
        rotas: ["PUT /api/gastos-variaveis/:id"],
      },
      {
        chave: "gastosVariaveis.excluir",
        nome: "Excluir gasto variável",
        rotas: ["DELETE /api/gastos-variaveis/:id"],
      },
      {
        chave: "cotacao.ver",
        nome: "Ver cotação do dólar",
        rotas: ["GET /api/cotacoes-moeda"],
        telas: ["/configuracao-moeda"],
      },
      {
        chave: "cotacao.registrar",
        nome: "Registrar cotação do dólar",
        rotas: ["POST /api/cotacoes-moeda"],
        requer: ["cotacao.ver"],
      },
    ],
  },
  {
    // Módulo Financeiro completo (14/12/2026): /financeiro
    area: "financeiroModulo",
    nome: "Financeiro (módulo completo)",
    acoes: [
      {
        chave: "financeiro.ver",
        nome: "Entrar no Financeiro: painel, contas a pagar/receber, extratos e o que vem do sistema",
        rotas: [
          "GET /api/financeiro/painel",
          "GET /api/financeiro/opcoes",
          "GET /api/financeiro/empresas",
          "GET /api/financeiro/contas",
          "GET /api/financeiro/categorias",
          "GET /api/financeiro/centros-custo",
          "GET /api/financeiro/pessoas",
          "GET /api/financeiro/titulos",
          "GET /api/financeiro/titulos/:id",
          "GET /api/financeiro/contas/:id/extrato",
          "GET /api/financeiro/sistema",
          "GET /api/financeiro/historico/:entidade/:id",
        ],
        telas: ["/financeiro"],
      },
      {
        chave: "financeiro.lancar",
        nome: "Lançar e editar títulos, lançamentos avulsos e transferências; trazer itens do sistema",
        rotas: [
          "POST /api/financeiro/titulos",
          "PUT /api/financeiro/titulos/:id",
          "POST /api/financeiro/movimentos",
          "PUT /api/financeiro/movimentos/:id",
          "POST /api/financeiro/transferencias",
          "PUT /api/financeiro/transferencias/:id",
          "POST /api/financeiro/sistema/trazer",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.solicitacoes",
        nome: "Responder as solicitações dos funcionários (compra, reembolso, adiantamento, boleto)",
        rotas: [
          "GET /api/financeiro/solicitacoes",
          "GET /api/financeiro/solicitacoes/contagem",
          "GET /api/financeiro/solicitacoes/:origem/:id",
          "POST /api/financeiro/solicitacoes/:origem/:id/aprovar",
          "POST /api/financeiro/solicitacoes/:origem/:id/recusar",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.baixar",
        nome: "Dar baixa (pagar/receber), em lote, editar e estornar baixas",
        rotas: [
          "POST /api/financeiro/titulos/:id/baixas",
          "POST /api/financeiro/baixas/lote",
          "PUT /api/financeiro/baixas/:id",
          "DELETE /api/financeiro/baixas/:id",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.excluir",
        nome: "Excluir títulos, lançamentos, transferências e itens do sistema (vão para a lixeira com auditoria)",
        rotas: [
          "DELETE /api/financeiro/titulos/:id",
          "POST /api/financeiro/titulos/excluir",
          "DELETE /api/financeiro/movimentos/:id",
          "DELETE /api/financeiro/transferencias/:id",
          "POST /api/financeiro/sistema/excluir",
          "DELETE /api/financeiro/conciliacao/itens/:id",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.conciliar",
        nome: "Conciliação bancária (importar OFX/CSV e conciliar)",
        rotas: [
          "GET /api/financeiro/conciliacao/:contaId",
          "POST /api/financeiro/conciliacao/:contaId/importar",
          "POST /api/financeiro/conciliacao/:contaId/automatico",
          "POST /api/financeiro/conciliacao/itens/:id/conciliar",
          "POST /api/financeiro/conciliacao/itens/:id/desconciliar",
          "POST /api/financeiro/conciliacao/itens/:id/ignorar",
          "POST /api/financeiro/conciliacao/itens/:id/lancar",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.relatorios",
        nome: "Relatórios do financeiro (DRE, fluxo de caixa, vencimentos, movimentos)",
        rotas: [
          "GET /api/financeiro/relatorios/dre",
          "GET /api/financeiro/relatorios/fluxo",
          "GET /api/financeiro/relatorios/vencimentos",
          "GET /api/financeiro/relatorios/movimentos",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.cadastros",
        nome: "Cadastros do financeiro (contas bancárias, plano de contas, centros de custo, empresas, fornecedores/clientes, configurações)",
        rotas: [
          "POST /api/financeiro/empresas",
          "PUT /api/financeiro/empresas/:id",
          "DELETE /api/financeiro/empresas/:id",
          "POST /api/financeiro/contas",
          "PUT /api/financeiro/contas/:id",
          "DELETE /api/financeiro/contas/:id",
          "POST /api/financeiro/categorias",
          "PUT /api/financeiro/categorias/:id",
          "DELETE /api/financeiro/categorias/:id",
          "POST /api/financeiro/centros-custo",
          "PUT /api/financeiro/centros-custo/:id",
          "DELETE /api/financeiro/centros-custo/:id",
          "POST /api/financeiro/pessoas",
          "PUT /api/financeiro/pessoas/:id",
          "DELETE /api/financeiro/pessoas/:id",
          "PUT /api/financeiro/config",
        ],
        requer: ["financeiro.ver"],
      },
      {
        chave: "financeiro.auditoria",
        nome: "Ver a auditoria e a lixeira do financeiro e restaurar o que foi excluído",
        rotas: [
          "GET /api/financeiro/auditoria",
          "GET /api/financeiro/lixeira",
          "POST /api/financeiro/lixeira/:id/restaurar",
        ],
        requer: ["financeiro.ver"],
      },
    ],
  },
  {
    area: "estoque",
    nome: "Estoque das lojas",
    acoes: [
      {
        chave: "estoque.ver",
        nome: "Consultar estoque das lojas",
        rotas: [
          "GET /api/estoque-lojas/:lojaId/alertas",
          "GET /api/estoque-lojas/:lojaId/analise",
          "GET /api/estoque-lojas/:lojaId",
          "GET /api/movimentacao-estoque-loja",
        ],
      },
      {
        chave: "estoque.minhasLojas",
        nome: "Ver o estoque das minhas lojas (as do cadastro do usuário, só consulta)",
        rotas: ["GET /api/estoque-lojas/minhas"],
        telas: ["/estoque-minhas-lojas"],
      },
      {
        chave: "estoque.tela",
        nome: "Ver tela de Estoque",
        telas: ["/estoque"],
        perfisPadrao: ["FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"],
        requer: ["estoque.ver"],
      },
      {
        chave: "estoque.analise",
        nome: "Ver tela de Análise de Estoque",
        telas: ["/analise-estoque"],
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["estoque.ver"],
      },
      {
        chave: "estoque.ajustar",
        nome: "Ajustar estoque da loja",
        rotas: [
          "POST /api/estoque-lojas/:lojaId/varios",
          "POST /api/estoque-lojas/:lojaId",
          "PUT /api/estoque-lojas/:lojaId/varios",
          "PUT /api/estoque-lojas/:lojaId/:produtoId",
        ],
      },
      {
        chave: "estoque.removerProduto",
        nome: "Remover produto do estoque da loja",
        rotas: ["DELETE /api/estoque-lojas/:lojaId/:produtoId"],
      },
      {
        chave: "estoque.movimentar",
        nome: "Registrar entrada/saída e transferências de estoque",
        rotas: [
          "POST /api/movimentacao-estoque-loja/transferir-do-deposito-principal",
          "POST /api/movimentacao-estoque-loja/transferir-da-garagem",
          "POST /api/movimentacao-estoque-loja",
        ],
      },
      {
        chave: "estoque.editarMovimentacao",
        nome: "Editar movimentação de estoque",
        rotas: ["PUT /api/movimentacao-estoque-loja/:id"],
      },
      {
        chave: "estoque.excluirMovimentacao",
        nome: "Excluir movimentação de estoque",
        rotas: ["DELETE /api/movimentacao-estoque-loja/:id"],
      },
    ],
  },
  {
    area: "envios",
    nome: "Envios e Transportadores",
    acoes: [
      { chave: "envios.ver", nome: "Ver envios", rotas: ["GET /api/envios"], telas: ["/envios"] },
      {
        chave: "envios.criar",
        nome: "Montar envio",
        rotas: ["POST /api/envios"],
        requer: ["envios.ver"],
      },
      {
        chave: "envios.despachar",
        nome: "Despachar envio",
        rotas: ["PATCH /api/envios/:id/despachar"],
        requer: ["envios.ver"],
      },
      {
        chave: "envios.editar",
        nome: "Editar envio (observação, transportador e número dos lacres)",
        rotas: ["PUT /api/envios/:id"],
        requer: ["envios.ver"],
      },
      {
        // 09/12/2026 (item 8): corrigir número digitado errado num lacre
        // que a loja já conferiu. Padrão: só Admin/Dev.
        chave: "envios.corrigirLacreConferido",
        nome: "Corrigir o número de um lacre já conferido na loja",
        capacidade: true,
        perfisPadrao: [],
        requer: ["envios.editar"],
      },
      {
        chave: "envios.excluir",
        nome: "Excluir envio (devolve os prêmios ao estoque)",
        rotas: ["DELETE /api/envios/:id"],
        requer: ["envios.ver"],
      },
      {
        chave: "transportadores.ver",
        nome: "Ver transportadores",
        rotas: ["GET /api/transportadores"],
      },
      {
        chave: "transportadores.criar",
        nome: "Cadastrar transportador",
        rotas: ["POST /api/transportadores"],
      },
      {
        chave: "transportadores.editar",
        nome: "Editar transportador",
        rotas: ["PUT /api/transportadores/:id"],
      },
      {
        chave: "transportadores.excluir",
        nome: "Excluir transportador",
        rotas: ["DELETE /api/transportadores/:id"],
      },
    ],
  },
  {
    area: "lacres",
    nome: "Lacres",
    acoes: [
      {
        chave: "lacres.conferir",
        nome: "Conferir lacres pendentes",
        rotas: ["GET /api/lacres/pendentes", "PATCH /api/lacres/:id/conferir"],
        telas: ["/conferencia-lacre"],
      },
      {
        chave: "lacres.alertasEmTransito",
        nome: "Ver alertas de lacre em trânsito",
        rotas: ["GET /api/lacres/alertas/em-transito"],
      },
    ],
  },
  {
    area: "compras",
    nome: "Compras e Fornecedores",
    acoes: [
      {
        chave: "compras.ver",
        nome: "Ver compras e histórico de preços",
        rotas: ["GET /api/compras", "GET /api/compras/historico-precos"],
        telas: ["/compras"],
      },
      {
        chave: "compras.criar",
        nome: "Lançar compra",
        rotas: ["POST /api/compras"],
        requer: ["compras.ver"],
      },
      {
        chave: "compras.editar",
        nome: "Editar compra",
        rotas: ["PUT /api/compras/:id"],
        requer: ["compras.ver"],
      },
      {
        chave: "compras.mudarStatus",
        nome: "Mudar status da compra",
        rotas: ["PATCH /api/compras/:id/status"],
        requer: ["compras.ver"],
      },
      {
        chave: "compras.conferir",
        nome: "Conferir recebimento da compra",
        rotas: ["PATCH /api/compras/:id/conferencia"],
        requer: ["compras.ver"],
      },
      {
        chave: "compras.desfazerRecebimento",
        nome: "Desfazer recebimento da compra",
        rotas: ["PATCH /api/compras/:id/desfazer-recebimento"],
        requer: ["compras.ver"],
      },
      { chave: "compras.excluir", nome: "Excluir compra", rotas: ["DELETE /api/compras/:id"] },
      {
        chave: "compras.gerarContasPagar",
        nome: "Gerar contas a pagar da compra",
        rotas: ["POST /api/compras/:id/contas-pagar"],
        requer: ["compras.ver"],
      },
      {
        chave: "compras.verValores",
        nome: "Ver valores (R$) de compras e insumos",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO", "FUNCIONARIO_CADASTRO"],
      },
      {
        chave: "compras.gerarCusto",
        nome: "Dar compra como comprada e gerar contas a pagar (gera custo)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO", "FUNCIONARIO_CADASTRO"],
      },
      {
        // 08/12/2026: excluir compra já comprada/recebida desfaz estoque,
        // custo, contas a pagar e sugestão. Padrão: só Admin/Dev.
        chave: "compras.excluirComprada",
        nome: "Excluir compra já comprada ou recebida (desfaz estoque, custo e contas)",
        capacidade: true,
        perfisPadrao: [],
      },
      {
        chave: "compras.aceitarSugestao",
        nome: "Aceitar sugestão de compra ao lançar a compra",
        capacidade: true,
        perfisPadrao: [],
      },
      {
        chave: "sugestoesCompra.ver",
        nome: "Ver sugestões de compra",
        rotas: ["GET /api/sugestoes-compra"],
      },
      {
        chave: "sugestoesCompra.criar",
        nome: "Sugerir compra",
        rotas: ["POST /api/sugestoes-compra"],
      },
      {
        chave: "sugestoesCompra.recusar",
        nome: "Recusar sugestão de compra",
        rotas: ["PATCH /api/sugestoes-compra/:id/recusar"],
        requer: ["sugestoesCompra.ver"],
      },
      {
        chave: "sugestoesCompra.editar",
        nome: "Editar sugestão de compra (itens só enquanto pendente)",
        rotas: ["PUT /api/sugestoes-compra/:id"],
        requer: ["sugestoesCompra.ver"],
      },
      {
        chave: "sugestoesCompra.excluir",
        nome: "Excluir sugestão de compra",
        rotas: ["DELETE /api/sugestoes-compra/:id"],
        requer: ["sugestoesCompra.ver"],
      },
      {
        chave: "fornecedores.ver",
        nome: "Ver fornecedores e comparações",
        rotas: ["GET /api/fornecedores", "GET /api/fornecedores/comparacoes"],
      },
      {
        chave: "fornecedores.criar",
        nome: "Cadastrar fornecedor",
        rotas: ["POST /api/fornecedores"],
      },
      {
        chave: "fornecedores.editar",
        nome: "Editar fornecedor",
        rotas: ["PUT /api/fornecedores/:id"],
      },
      {
        chave: "fornecedores.excluir",
        nome: "Excluir fornecedor",
        rotas: ["DELETE /api/fornecedores/:id"],
      },
    ],
  },
  {
    area: "fabricacao",
    nome: "Fabricação de Prêmios",
    acoes: [
      {
        chave: "fabricacao.tela",
        nome: "Ver tela de Fabricação de Prêmios",
        telas: ["/fabricacao-pelucia"],
        perfisPadrao: ["FUNCIONARIO_ESTOQUE", "FUNCIONARIO_CADASTRO"],
        requer: ["insumos.ver", "receitas.ver", "pedidosPelucia.ver"],
      },
      {
        chave: "insumos.ver",
        nome: "Ver insumos e compras de insumo",
        rotas: ["GET /api/insumos", "GET /api/insumos/compras"],
      },
      { chave: "insumos.criar", nome: "Cadastrar insumo", rotas: ["POST /api/insumos"] },
      { chave: "insumos.editar", nome: "Editar insumo", rotas: ["PUT /api/insumos/:id"] },
      { chave: "insumos.excluir", nome: "Excluir insumo", rotas: ["DELETE /api/insumos/:id"] },
      {
        chave: "insumos.registrarCompra",
        nome: "Registrar compra de insumo",
        rotas: ["POST /api/insumos/:id/compras"],
      },
      { chave: "receitas.ver", nome: "Ver receitas", rotas: ["GET /api/receitas"] },
      {
        chave: "receitas.editar",
        nome: "Editar receita do produto",
        rotas: ["PUT /api/receitas/produto/:produtoId"],
      },
      {
        chave: "pedidosPelucia.ver",
        nome: "Ver pedidos de prêmios",
        rotas: ["GET /api/pedidos-pelucia"],
      },
      {
        chave: "pedidosPelucia.criar",
        nome: "Criar pedido de prêmio",
        rotas: ["POST /api/pedidos-pelucia"],
      },
      {
        chave: "pedidosPelucia.baixa",
        nome: "Dar baixa em pedido de prêmio",
        rotas: ["PATCH /api/pedidos-pelucia/:id/baixa"],
      },
      {
        chave: "pedidosPelucia.editar",
        nome: "Editar pedido de prêmio",
        rotas: ["PUT /api/pedidos-pelucia/:id"],
        requer: ["pedidosPelucia.ver"],
      },
      {
        chave: "pedidosPelucia.excluir",
        nome: "Excluir pedido de prêmio (concluído: desfaz a baixa no estoque e nos insumos)",
        rotas: ["DELETE /api/pedidos-pelucia/:id"],
        requer: ["pedidosPelucia.ver"],
      },
    ],
  },
  {
    area: "depositoPrincipal",
    nome: "Depósito Principal",
    acoes: [
      {
        chave: "depositoPrincipal.ver",
        nome: "Ver o Depósito Principal (máquinas, prêmios, insumos, peças e montagens)",
        rotas: [
          "GET /api/deposito-principal/resumo",
          "GET /api/deposito-principal/composicoes",
          "GET /api/deposito-principal/montagens",
        ],
        telas: ["/deposito-principal"],
      },
      {
        chave: "depositoPrincipal.composicao",
        nome: "Dizer de quais produtos um produto montado é feito",
        rotas: ["PUT /api/deposito-principal/composicoes/:produtoId"],
        requer: ["depositoPrincipal.ver"],
      },
      {
        chave: "depositoPrincipal.montar",
        nome: "Montar produto (tira os componentes do depósito e soma o custo)",
        rotas: ["POST /api/deposito-principal/montagens"],
        requer: ["depositoPrincipal.ver"],
      },
      {
        chave: "depositoPrincipal.excluirMontagem",
        nome: "Excluir montagem (desfaz: componentes voltam ao depósito)",
        rotas: ["DELETE /api/deposito-principal/montagens/:id"],
        requer: ["depositoPrincipal.ver"],
      },
    ],
  },
  {
    area: "pecas",
    nome: "Peças",
    acoes: [
      {
        chave: "pecas.ver",
        nome: "Consultar peças e estoque de peças do funcionário",
        rotas: ["GET /api/pecas", "GET /api/pecas/estoque-funcionario"],
      },
      {
        chave: "pecas.tela",
        nome: "Ver tela de Peças",
        telas: ["/pecas"],
        perfisPadrao: ["FUNCIONARIO", "FUNCIONARIO_CADASTRO"],
        requer: ["pecas.ver"],
      },
      { chave: "pecas.verEnvios", nome: "Ver envios de peças", rotas: ["GET /api/pecas/envios"] },
      { chave: "pecas.criar", nome: "Cadastrar peça", rotas: ["POST /api/pecas"] },
      { chave: "pecas.editar", nome: "Editar peça", rotas: ["PUT /api/pecas/:id"] },
      { chave: "pecas.excluir", nome: "Excluir peça", rotas: ["DELETE /api/pecas/:id"] },
      {
        chave: "pecas.lancarQuantidade",
        nome: "Lançar quantidade de peça",
        rotas: ["POST /api/pecas/:id/lancar-quantidade"],
      },
      {
        chave: "pecas.enviar",
        nome: "Enviar peça para funcionário",
        rotas: ["POST /api/pecas/:id/enviar"],
      },
      {
        chave: "pecas.devolver",
        nome: "Devolver peça",
        rotas: ["POST /api/pecas/:id/devolver"],
      },
      {
        chave: "pecas.carrinhoProprio",
        nome: "Tem carrinho de peças próprio (vê só as suas e devolve pelo carrinho)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO"],
      },
    ],
  },
  {
    area: "manutencao",
    nome: "Manutenção",
    acoes: [
      {
        chave: "manutencao.ver",
        nome: "Ver manutenções",
        rotas: [
          "GET /api/manutencoes",
          "GET /api/manutencoes/maquina/:maquinaId",
          "GET /api/manutencoes/:id/pecas",
          "GET /api/manutencoes/:id/pecas-quebradas",
          "GET /api/manutencoes/:id/pecas-disponiveis",
        ],
        telas: ["/manutencao"],
      },
      {
        chave: "manutencao.excluir",
        nome: "Excluir manutenções e corrigir qualquer uma (mesmo finalizada); excluir desfaz peças, gastos e tarefas",
        rotas: ["DELETE /api/manutencoes/:id"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.criar",
        nome: "Solicitar manutenção, juntar ocorrência numa aberta e editar a sua (Cadastro/admin já mandam para um setor ou pessoa)",
        rotas: [
          "POST /api/manutencoes",
          "GET /api/manutencoes/destinos",
          "PUT /api/manutencoes/:id",
          "POST /api/manutencoes/:id/ocorrencias",
        ],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.listarFuncionarios",
        nome: "Ver lista de funcionários para atribuir manutenção",
        rotas: ["GET /api/manutencoes/funcionarios"],
      },
      {
        chave: "manutencao.mudarStatus",
        nome: "Trabalhar na manutenção: aceitar, não consigo fazer, pedir serviço, concluir (chefe do setor escolhe quem faz)",
        rotas: [
          "POST /api/manutencoes/:id/aceitar",
          "POST /api/manutencoes/:id/designar",
          "POST /api/manutencoes/:id/aguardar",
          "POST /api/manutencoes/:id/servico",
          "POST /api/manutencoes/:id/concluir",
        ],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.autorizar",
        nome: "Autorizar ou recusar solicitações de manutenção",
        rotas: ["POST /api/manutencoes/:id/autorizar", "POST /api/manutencoes/:id/recusar"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.aceitarNaLoja",
        nome: "Aceitar manutenções das lojas dele (mesmo sem ser do setor)",
        capacidade: true,
        perfisPadrao: [],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.administrar",
        nome: "Reenviar manutenção e finalizar lançando o gasto",
        rotas: ["POST /api/manutencoes/:id/reenviar", "POST /api/manutencoes/:id/finalizar"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.registrarPeca",
        nome: "Peças da manutenção: registrar peça usada, adicionar peça necessária e pedir compra de peça",
        rotas: [
          "POST /api/manutencoes/:id/pecas",
          "POST /api/manutencoes/:id/pecas-necessarias",
          "DELETE /api/manutencoes/:id/pecas-necessarias/:itemId",
          "POST /api/manutencoes/:id/pedir-compra",
        ],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.removerPecaRegistrada",
        nome: "Tirar peça usada ou quebrada já registrada na manutenção (a usada volta para o carrinho de quem usou)",
        rotas: ["DELETE /api/manutencoes/:id/pecas/:itemId", "DELETE /api/manutencoes/:id/pecas-quebradas/:itemId"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.registrarPecaQuebrada",
        nome: "Registrar peça quebrada na manutenção",
        rotas: ["POST /api/manutencoes/:id/pecas-quebradas"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.gerenciarTodas",
        nome: "Ver e mexer em todas as manutenções (não só as atribuídas a ele)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["manutencao.ver"],
      },
      {
        chave: "manutencao.registrarPorOutro",
        nome: "Registrar peça usada/devolvida em nome de outro funcionário",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
      },
      {
        chave: "manutencao.lancarCusto",
        nome: "Informar custo na manutenção (gera gasto)",
        capacidade: true,
        perfisPadrao: [],
      },
      {
        chave: "manutencao.verAlertas",
        nome: "Ver alertas de manutenção (atrasadas, recorrentes)",
        rotas: [
          "GET /api/manutencoes/alertas/atrasadas",
          "GET /api/manutencoes/alertas/recorrentes",
        ],
      },
    ],
  },
  {
    area: "roteiros",
    nome: "Rotas · Agenda do dia",
    acoes: [
      {
        chave: "roteiros.ver",
        nome: "Ver a agenda do dia (e as rotas antigas) e criar tarefas que se repetem (cada um na sua)",
        rotas: [
          "GET /api/roteiros",
          "GET /api/agenda",
          "GET /api/agenda/lojas",
          "GET /api/agenda/repeticoes",
          "POST /api/agenda/repeticoes",
          "PUT /api/agenda/repeticoes/:id",
          "DELETE /api/agenda/repeticoes/:id",
        ],
        telas: ["/roteiros"],
      },
      {
        chave: "roteiros.executar",
        nome: "Fazer as visitas da agenda (cheguei/saí, feito, desfazer feito) e pegar/devolver o carro do dia",
        rotas: [
          "PATCH /api/agenda/visitas/:id/chegada",
          "PATCH /api/agenda/visitas/:id/saida",
          "PATCH /api/agenda/visitas/:id/reabrir",
          "POST /api/agenda/carro/retirar",
          "POST /api/agenda/carro/devolver",
        ],
        requer: ["roteiros.ver"],
      },
      {
        chave: "roteiros.verTodos",
        nome: "Ver e mexer na agenda de todos (adicionar tarefas para outras pessoas, mudar dia e ordem)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO", "FUNCIONARIO_ESTOQUE"],
        requer: ["roteiros.ver"],
      },
    ],
  },
  {
    area: "veiculos",
    nome: "Veículos",
    acoes: [
      {
        chave: "veiculos.ver",
        nome: "Consultar veículos, alertas e uso",
        rotas: [
          "GET /api/veiculos",
          "GET /api/veiculos/painel",
          "GET /api/veiculos/viagens",
          "GET /api/alertas-veiculos",
          "GET /api/movimentacao-veiculos/ultimas",
          "GET /api/movimentacao-veiculos",
        ],
      },
      {
        chave: "veiculos.tela",
        nome: "Ver tela de Veículos",
        telas: ["/veiculos"],
        perfisPadrao: ["FUNCIONARIO", "FUNCIONARIO_CADASTRO"],
        requer: ["veiculos.ver"],
      },
      {
        chave: "veiculos.registrarUso",
        nome: "Registrar retirada/devolução/abastecimento",
        rotas: ["POST /api/movimentacao-veiculos", "POST /api/veiculos/:id/pegar", "POST /api/veiculos/:id/devolver"],
      },
      { chave: "veiculos.criar", nome: "Cadastrar veículo", rotas: ["POST /api/veiculos"] },
      { chave: "veiculos.editar", nome: "Editar veículo", rotas: ["PUT /api/veiculos/:id"] },
      { chave: "veiculos.excluir", nome: "Excluir veículo", rotas: ["DELETE /api/veiculos/:id"] },
      {
        chave: "veiculos.excluirComHistorico",
        nome: "Excluir veículo com histórico (apaga o histórico de uso junto)",
        capacidade: true,
        perfisPadrao: [],
      },
      {
        chave: "veiculos.editarRegistro",
        nome: "Corrigir registro do histórico do veículo (km, combustível, estado)",
        rotas: ["PUT /api/movimentacao-veiculos/:id"],
        requer: ["veiculos.ver"],
      },
      {
        chave: "veiculos.excluirRegistro",
        nome: "Excluir registro do histórico do veículo (o veículo volta ao registro anterior)",
        rotas: ["DELETE /api/movimentacao-veiculos/:id"],
        requer: ["veiculos.ver"],
      },
    ],
  },
  {
    area: "treinamentos",
    nome: "Treinamentos",
    acoes: [
      {
        chave: "treinamentos.ver",
        nome: "Assistir treinamentos",
        rotas: ["GET /api/treinamentos/videos"],
        telas: ["/treinamentos"],
      },
      {
        chave: "treinamentos.verTodos",
        nome: "Ver todos os vídeos (inativos e de todos os perfis)",
        capacidade: true,
        perfisPadrao: ["FUNCIONARIO_CADASTRO"],
        requer: ["treinamentos.ver"],
      },
      {
        chave: "treinamentos.enviarFeedback",
        nome: "Enviar feedback de treinamento",
        rotas: ["POST /api/treinamentos/feedbacks"],
      },
      {
        chave: "treinamentos.criarVideo",
        nome: "Cadastrar vídeo de treinamento",
        rotas: ["POST /api/treinamentos/videos"],
      },
      {
        chave: "treinamentos.editarVideo",
        nome: "Editar vídeo de treinamento",
        rotas: ["PUT /api/treinamentos/videos/:id"],
      },
      {
        chave: "treinamentos.excluirVideo",
        nome: "Excluir vídeo de treinamento",
        rotas: ["DELETE /api/treinamentos/videos/:id"],
      },
      {
        chave: "treinamentos.verFeedbacks",
        nome: "Ver feedbacks de treinamento",
        rotas: [
          "GET /api/treinamentos/feedbacks",
          "PATCH /api/treinamentos/feedbacks/:id/visualizado",
        ],
      },
    ],
  },
  {
    area: "sistema",
    nome: "Sistema",
    acoes: [
      {
        chave: "assistenteIa.comando",
        nome: "Usar o assistente IA Mico",
        rotas: ["POST /api/assistente-ia/comando"],
      },
      {
        chave: "desenvolvimento.ver",
        nome: "Ver sugestões de desenvolvimento",
        rotas: ["GET /api/desenvolvimento"],
        telas: ["/desenvolvimento"],
      },
      {
        chave: "desenvolvimento.criar",
        nome: "Enviar sugestão de desenvolvimento",
        rotas: ["POST /api/desenvolvimento"],
      },
      {
        chave: "desenvolvimento.gerenciar",
        nome: "Responder, revisar, mover e baixar sugestões",
        rotas: [
          "PATCH /api/desenvolvimento/:id/responder",
          "PATCH /api/desenvolvimento/:id/revisao",
          "PATCH /api/desenvolvimento/:id/mover",
          "PATCH /api/desenvolvimento/:id/baixar",
        ],
      },
      {
        chave: "desenvolvimento.editarExcluir",
        nome: "Editar e excluir sugestões de desenvolvimento",
        rotas: ["PUT /api/desenvolvimento/:id", "DELETE /api/desenvolvimento/:id"],
        requer: ["desenvolvimento.ver"],
      },
      {
        // 08/12/2026: Desenvolvimento → Configurações (ex.: % do alerta de jogadas)
        chave: "configuracoes.editar",
        nome: "Mudar as configurações do sistema (prazos e porcentagens dos alertas)",
        rotas: ["PUT /api/configuracoes/:chave"],
        telas: ["/desenvolvimento"],
      },
      {
        // 10/12/2026: Desenvolvimento → WhatsApp (Evolution API, alertas de offline)
        chave: "whatsapp.configurar",
        nome: "Configurar o WhatsApp dos alertas (trocadora e Vending Pago offline)",
        rotas: [
          "GET /api/whatsapp/config",
          "PUT /api/whatsapp/config",
          "GET /api/whatsapp/conexao",
          "POST /api/whatsapp/conectar",
          "POST /api/whatsapp/teste",
          "GET /api/whatsapp/alertas",
          "POST /api/whatsapp/verificar",
        ],
        telas: ["/desenvolvimento"],
      },
      {
        chave: "modoSeguranca.ativar",
        nome: "Ativar o modo segurança",
        rotas: ["POST /api/modo-seguranca/ativar"],
      },
      {
        chave: "sistema.limpezaDados",
        nome: "Limpar dados antigos",
        rotas: ["GET /api/admin/verificar-limpeza", "POST /api/admin/limpar-dados-antigos"],
      },
    ],
  },
  {
    area: "visitas",
    nome: "Movimentação em passos",
    acoes: [
      {
        chave: "visitas.registrar",
        nome: "Fazer movimentação em passos nas próprias lojas (foto, abastecimento, limpeza, conferência)",
        rotas: ["GET /api/visitas/lojas", "GET /api/visitas/maquinas/:id", "POST /api/visitas", "POST /api/visitas/analisar-foto"],
        telas: ["/nova-movimentacao"],
      },
    ],
  },
  {
    area: "metas",
    nome: "Metas por loja",
    acoes: [
      {
        chave: "metas.minhas",
        nome: "Ver a barra de progresso das metas em que tem comissão (só %)",
        rotas: ["GET /api/metas/minhas"],
      },
      {
        chave: "metas.gerenciar",
        nome: "Metas por loja: lançar dinheiro, cadastrar metas e comissões (vê valores)",
        rotas: [
          "GET /api/metas",
          "PUT /api/metas",
          "POST /api/metas/copiar-mes-anterior",
          "GET /api/metas/lancamentos",
          "POST /api/metas/lancamentos",
          "DELETE /api/metas/lancamentos/:id",
          "DELETE /api/metas/:id",
        ],
        telas: ["/metas"],
      },
    ],
  },
  {
    area: "ponto",
    nome: "Ponto",
    acoes: [
      {
        chave: "ponto.bater",
        nome: "Bater o próprio ponto (entrada, intervalo e saída)",
        rotas: ["GET /api/ponto/meu", "POST /api/ponto/batidas"],
        telas: ["/ponto"],
      },
      {
        chave: "ponto.gerenciar",
        nome: "Controle de ponto: ver todos, ajustar batidas, locais e jornadas",
        rotas: [
          "GET /api/ponto/admin/painel",
          "GET /api/ponto/admin/batidas",
          "GET /api/ponto/admin/espelho",
          "GET /api/ponto/admin/resumo",
          "POST /api/ponto/admin/ajustes",
          "PATCH /api/ponto/admin/batidas/:id/desconsiderar",
          "GET /api/ponto/admin/locais",
          "POST /api/ponto/admin/locais",
          "PUT /api/ponto/admin/locais/:id",
          "DELETE /api/ponto/admin/locais/:id",
          "PUT /api/ponto/admin/jornadas/:usuarioId",
          "GET /api/ponto/admin/extras",
          "POST /api/ponto/admin/extras/dia",
          "GET /api/ponto/admin/alertas",
        ],
        telas: ["/controle-ponto"],
      },
    ],
  },
  {
    area: "tarefas",
    nome: "Tarefas e calendário",
    acoes: [
      {
        chave: "tarefas.minhas",
        nome: "Tarefas: criar, ver as suas, aceitar, recusar e marcar feito",
        rotas: [
          "GET /api/tarefas",
          "GET /api/tarefas/opcoes",
          "POST /api/tarefas",
          "PUT /api/tarefas/:id",
          "PATCH /api/tarefas/ordem",
          "PATCH /api/tarefas/:id/mover",
          "PATCH /api/tarefas/:id/urgencia",
          "POST /api/tarefas/:id/aceitar",
          "POST /api/tarefas/:id/recusar",
          "POST /api/tarefas/:id/feito",
          "POST /api/tarefas/:id/cancelar",
        ],
        telas: ["/tarefas"],
      },
      {
        chave: "tarefas.gerenciar",
        nome: "Calendário, todas as tarefas (escolher responsável, marcar feito) e relatório de tarefas",
        rotas: [
          "GET /api/tarefas/relatorio",
          "GET /api/calendario",
          "POST /api/calendario/periodos",
          "PUT /api/calendario/periodos/:id",
          "DELETE /api/calendario/periodos/:id",
        ],
        telas: ["/calendario"],
        requer: ["tarefas.minhas"],
      },
      {
        chave: "tarefas.excluir",
        nome: "Excluir tarefa de vez",
        rotas: ["DELETE /api/tarefas/:id"],
        requer: ["tarefas.minhas"],
      },
      {
        // 09/12/2026 (item 8): tarefa feita ou cancelada. Só o texto muda
        // (dia, pessoas e o que ela fez ficam como estão).
        chave: "tarefas.editarFechada",
        nome: "Corrigir título e descrição de tarefa já feita ou cancelada",
        capacidade: true,
        perfisPadrao: [],
        requer: ["tarefas.minhas"],
      },
    ],
  },
  {
    area: "solicitacoes",
    nome: "Pedir ao Financeiro",
    acoes: [
      {
        chave: "solicitacoes.pedir",
        nome: "Pedir ao Financeiro: compra, reembolso, adiantamento/vale e boleto (e ver as suas)",
        rotas: [
          "GET /api/solicitacoes/minhas",
          "GET /api/solicitacoes/opcoes",
          "POST /api/solicitacoes",
          "POST /api/solicitacoes/compra",
          "DELETE /api/solicitacoes/minhas/:origem/:id",
        ],
        telas: ["/solicitacoes"],
      },
    ],
  },
  {
    area: "malotes",
    nome: "Malotes de dinheiro",
    acoes: [
      {
        chave: "malotes.ver",
        nome: "Malotes: ver os seus (recolhimento/contagem) e marcar recolhido ou contado",
        rotas: ["GET /api/malotes", "PATCH /api/malotes/:id/recolher", "PATCH /api/malotes/:id/contar"],
        telas: ["/malotes"],
      },
      {
        chave: "malotes.gerenciar",
        nome: "Malotes: cadastrar, editar, excluir, desfazer e ver todos",
        rotas: [
          "GET /api/malotes/opcoes",
          "GET /api/malotes/disponiveis",
          "POST /api/malotes",
          "PUT /api/malotes/:id",
          "DELETE /api/malotes/:id",
          "PATCH /api/malotes/:id/desfazer",
        ],
        requer: ["malotes.ver"],
      },
      {
        // 09/12/2026 (item 8): malote já no registro de dinheiro. Loja e
        // valor contado continuam travados (mexeriam no registro).
        chave: "malotes.editarNoRegistro",
        nome: "Malotes: corrigir malote já usado no registro de dinheiro (lacre, datas, pessoas e observação)",
        capacidade: true,
        perfisPadrao: [],
        requer: ["malotes.gerenciar"],
      },
    ],
  },
  {
    area: "vendpago",
    nome: "Vending Pago (terminais VendTEF)",
    acoes: [
      {
        chave: "vendpago.ver",
        nome: "Vending Pago: ver terminais, status e faturamento",
        rotas: ["GET /api/vendpago/painel", "GET /api/vendpago/faturamento"],
        telas: ["/vending-pago"],
      },
      {
        chave: "vendpago.importar",
        nome: "Vending Pago: trazer os dados do VendTEF (atalho)",
        rotas: ["POST /api/vendpago/importar"],
        requer: ["vendpago.ver"],
      },
      {
        chave: "vendpago.vincular",
        nome: "Vending Pago: ligar terminal a uma máquina",
        rotas: ["PUT /api/vendpago/terminais/:tid/maquina", "PUT /api/vendpago/nomes"],
        requer: ["vendpago.ver"],
      },
      {
        // A senha fica no Render; a tela só copia (cada cópia vai para o log)
        chave: "vendpago.copiarAcesso",
        nome: "Vending Pago: copiar usuário e senha do portal VendPago",
        rotas: ["GET /api/vendpago/acesso", "POST /api/vendpago/acesso/senha"],
        requer: ["vendpago.ver"],
      },
    ],
  },
  {
    area: "blynk",
    nome: "Blynk (trocadoras de ficha)",
    acoes: [
      {
        chave: "blynk.ver",
        nome: "Blynk: ver trocadoras, faturamento, últimas vendas e fichas",
        rotas: ["GET /api/blynk/painel", "GET /api/blynk/maquinas/:maquinaId/ultimas-vendas"],
        telas: ["/blynk"],
      },
      {
        chave: "blynk.vincular",
        nome: "Blynk: ligar cada trocadora do Blynk à máquina trocadora certa",
        rotas: ["PUT /api/blynk/maquinas/:maquinaId/trocadora"],
        requer: ["blynk.ver"],
      },
      {
        chave: "blynk.reiniciar",
        nome: "Blynk: reiniciar trocadora (máquina, hopper e noteiro) de verdade, à distância",
        rotas: ["POST /api/blynk/maquinas/:maquinaId/reiniciar", "GET /api/blynk/maquinas/:maquinaId/reinicio"],
        requer: ["blynk.ver"],
      },
    ],
  },
  {
    area: "usuarios",
    nome: "Usuários",
    acoes: [
      {
        chave: "usuarios.ver",
        nome: "Consultar usuários",
        rotas: ["GET /api/usuarios", "GET /api/usuarios/:id"],
      },
      {
        chave: "usuarios.gerenciar",
        nome: "Cadastrar, editar, desativar usuários e mudar acessos",
        rotas: [
          "POST /api/usuarios",
          "PUT /api/usuarios/:id",
          "DELETE /api/usuarios/:id",
          "PATCH /api/usuarios/:id/reativar",
          "PUT /api/usuarios/:id/acessos",
          "GET /api/permissoes/catalogo",
        ],
        telas: ["/usuarios", "/usuarios/novo", "/usuarios/:id/editar"],
      },
      {
        chave: "perfis.gerenciar",
        nome: "Cadastrar, editar e excluir perfis (e as permissões padrão de cada um)",
        rotas: ["GET /api/perfis/catalogo", "POST /api/perfis", "PUT /api/perfis/:chave", "DELETE /api/perfis/:chave"],
        telas: ["/perfis"],
      },
    ],
  },
];

export const ACOES = CATALOGO.flatMap((area) =>
  area.acoes.map((acao) => ({ ...acao, area: area.area })),
);

export const ACOES_POR_CHAVE = new Map(ACOES.map((acao) => [acao.chave, acao]));
