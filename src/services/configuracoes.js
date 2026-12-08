// Configurações que dá para mudar na tela (Desenvolvimento → Configurações).
// Cada uma tem um padrão (o valor que era fixo no código); o que alguém muda
// fica na tabela `configuracoes` e vale na hora (cache em memória,
// recarregado após gravar e a cada minuto para outras instâncias).
import { Configuracao, Usuario } from "../models/index.js";

export const DEFINICOES = [
  {
    chave: "alertas.jogadasPercentual",
    grupo: "Alertas",
    nome: "Prêmios fora do esperado",
    descricao:
      "Alerta quando as jogadas por prêmio da máquina ficam essa porcentagem (ou mais) acima ou abaixo do \"Jogadas por prêmio\" cadastrado.",
    unidade: "%",
    padrao: 10,
    min: 1,
    max: 100,
  },
  {
    chave: "alertas.diasMaquinaParada",
    grupo: "Alertas",
    nome: "Máquina sem movimentação",
    descricao: "Alerta quando a máquina passa esses dias sem nenhuma movimentação.",
    unidade: "dias",
    padrao: 15,
    min: 1,
    max: 365,
  },
  {
    chave: "alertas.diasExtintor",
    grupo: "Alertas",
    nome: "Extintor vencendo",
    descricao: "Avisa (alerta e tarefa automática) quando falta isso para o extintor vencer.",
    unidade: "dias antes",
    padrao: 30,
    min: 1,
    max: 365,
  },
  {
    chave: "alertas.diasContrato",
    grupo: "Alertas",
    nome: "Contrato da loja vencendo",
    descricao:
      "Avisa (alerta e tarefa automática) quando falta isso para o contrato vencer. Vale para a loja que não tem um prazo próprio no cadastro dela.",
    unidade: "dias antes",
    padrao: 60,
    min: 1,
    max: 730,
  },
  {
    chave: "manutencao.diasSemPrazo",
    grupo: "Manutenção",
    nome: "Manutenção sem prazo vira atrasada",
    descricao: "Manutenção aberta sem prazo entra no alerta de atrasadas depois desses dias.",
    unidade: "dias",
    padrao: 15,
    min: 1,
    max: 365,
  },
  {
    chave: "manutencao.recorrenciaDias",
    grupo: "Manutenção",
    nome: "Manutenção recorrente: período olhado",
    descricao: "Período olhado para saber se a máquina está quebrando demais.",
    unidade: "dias",
    padrao: 30,
    min: 1,
    max: 365,
  },
  {
    chave: "manutencao.recorrenciaMinimo",
    grupo: "Manutenção",
    nome: "Manutenção recorrente: quantas no período",
    descricao: "A partir de quantas manutenções no período a máquina entra no alerta de recorrente.",
    unidade: "manutenções",
    padrao: 3,
    min: 2,
    max: 50,
  },
  {
    chave: "manutencao.recorrenciaMesmoTipo",
    grupo: "Manutenção",
    nome: "Manutenção recorrente: mesmo problema",
    descricao:
      "A partir de quantas manutenções com o mesmo problema (contando todas, de qualquer época) a máquina entra no alerta de recorrente.",
    unidade: "manutenções",
    padrao: 2,
    min: 2,
    max: 50,
  },
];

const DEFINICAO = new Map(DEFINICOES.map((d) => [d.chave, d]));
let valores = new Map();

// Valor atual (o salvo ou o padrão)
export const lerConfig = (chave) => {
  const definicao = DEFINICAO.get(chave);
  if (!definicao) throw new Error(`Configuração desconhecida: ${chave}`);
  return valores.has(chave) ? valores.get(chave) : definicao.padrao;
};

export const recarregarConfiguracoes = async () => {
  const linhas = await Configuracao.findAll();
  valores = new Map(
    linhas
      .filter((l) => DEFINICAO.has(l.chave) && l.valor !== null && l.valor !== undefined)
      .map((l) => [l.chave, l.valor]),
  );
  return valores;
};

// Para a tela: definição + valor + quem mudou por último
export const listarConfiguracoes = async () => {
  const linhas = await Configuracao.findAll({
    include: [{ model: Usuario, as: "atualizadoPor", attributes: ["id", "nome"] }],
  });
  const porChave = new Map(linhas.map((l) => [l.chave, l]));
  return DEFINICOES.map((d) => {
    const linha = porChave.get(d.chave);
    return {
      ...d,
      valor: lerConfig(d.chave),
      alterada: lerConfig(d.chave) !== d.padrao,
      atualizadoEm: linha?.updated_at || linha?.updatedAt || null,
      atualizadoPor: linha?.atualizadoPor?.nome || null,
    };
  });
};

export const erroConfig = (status, mensagem) => Object.assign(new Error(mensagem), { status });

// Grava (número inteiro entre min e max). Devolve o valor gravado.
export const salvarConfig = async (chave, valorInformado, usuarioId) => {
  const definicao = DEFINICAO.get(chave);
  if (!definicao) throw erroConfig(404, "Configuração não encontrada.");
  const numero = Number(String(valorInformado ?? "").replace(",", "."));
  if (!Number.isFinite(numero) || !Number.isInteger(numero)) {
    throw erroConfig(400, "Informe um número inteiro.");
  }
  if (numero < definicao.min || numero > definicao.max) {
    throw erroConfig(400, `O valor tem que ficar entre ${definicao.min} e ${definicao.max}.`);
  }
  await Configuracao.upsert({ chave, valor: numero, atualizadoPorId: usuarioId || null });
  await recarregarConfiguracoes();
  return numero;
};
