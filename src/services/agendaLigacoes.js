// Agenda do dia: o que está ligado a cada tarefa.
//
// Tudo o que tem data e pessoa no sistema aparece como tarefa na agenda
// (página de Rotas). A tarefa guarda de onde veio em `origem`
// ("MALOTE_RECOLHER:<id>", "MANUTENCAO:<id>"...). Mover a tarefa de dia
// (arrastar, "Mudar dia" ou editar o dia) passa por moverTarefa(), que muda
// junto a data lá na origem, na mesma transação.
//
// Exceção (decisão do usuário, 07/12/2026): data "de verdade" não muda.
// Vencimento de conta, vencimento de extintor e fim de contrato continuam
// iguais; só o dia de fazer muda.
import {
  Tarefa,
  Malote,
  Manutencao,
  ProjetoLoja,
} from "../models/index.js";
import { erroTarefa } from "./tarefaAcoes.js";
import { rotuloMalote } from "../utils/malote.js";

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
const dataBr = (data) => (data ? String(data).slice(0, 10).split("-").reverse().join("/") : "");

export const somarDias = (data, dias) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
export const diferencaDias = (de, ate) =>
  Math.round((new Date(`${ate}T12:00:00Z`) - new Date(`${de}T12:00:00Z`)) / 86400000);

// Origem "TIPO:id[:...]" -> { tipo, id }
export const lerOrigem = (origem) => {
  if (!origem) return null;
  const [tipo, id] = String(origem).split(":");
  return { tipo, id };
};

// Cada ligação:
//   nome         -> de onde a tarefa vem (aparece na tela)
//   mudaOrigem   -> mover a tarefa muda a data lá na origem?
//   aviso(t)     -> o que a pessoa precisa saber antes de mover
//   aplicar      -> muda a data na origem (e o que mais depender dela).
//                   Devolve texto do que mudou (vai pro histórico).
export const LIGACOES = {
  MALOTE_RECOLHER: {
    nome: "Malote · recolher",
    mudaOrigem: true,
    link: () => "/malotes",
    // Nasce e muda junto com o malote: título, pessoas e cancelar são lá
    controlada: true,
    aviso: () => "Muda o dia do recolhimento do malote.",
    async aplicar({ id }, novaData, { transaction, moverRelacionada }) {
      const malote = await Malote.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!malote) return null;
      if (malote.status !== "AGUARDANDO_RECOLHIMENTO") {
        throw erroTarefa(409, "Esse malote já foi recolhido: o dia não muda mais.");
      }
      const mudancas = { dataRecolhimento: novaData };
      let extra = "";
      // A contagem não pode ficar antes do recolhimento: vai junto
      if (malote.dataContagem < novaData) {
        mudancas.dataContagem = novaData;
        extra = ` e a contagem foi junto para ${dataBr(novaData)}`;
        await moverRelacionada(`MALOTE_CONTAR:${malote.id}`, novaData);
      }
      await malote.update(mudancas, { transaction });
      return `Malote ${rotuloMalote(malote)}: recolhimento ${dataBr(novaData)}${extra}`;
    },
  },
  MALOTE_CONTAR: {
    nome: "Malote · contar",
    mudaOrigem: true,
    link: () => "/malotes",
    controlada: true,
    aviso: () => "Muda o dia da contagem do malote.",
    async aplicar({ id }, novaData, { transaction }) {
      const malote = await Malote.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!malote) return null;
      if (["CONTADO", "NO_REGISTRO"].includes(malote.status)) {
        throw erroTarefa(409, "Esse malote já foi contado: o dia não muda mais.");
      }
      if (novaData < malote.dataRecolhimento) {
        throw erroTarefa(400, `A contagem não pode ser antes do recolhimento (${dataBr(malote.dataRecolhimento)}).`);
      }
      await malote.update({ dataContagem: novaData }, { transaction });
      return `Malote ${rotuloMalote(malote)}: contagem ${dataBr(novaData)}`;
    },
  },
  MANUTENCAO: {
    nome: "Manutenção",
    mudaOrigem: true,
    link: (id) => `/manutencao?abrir=${id}`,
    // Aceitar e concluir são na tela de Manutenção (peças, gasto, máquina)
    soNaOrigem: true,
    aviso: (tarefa) =>
      tarefa.status === "ACEITA"
        ? "Muda o dia previsto da manutenção (e o prazo, se passar dele)."
        : "Muda o prazo da manutenção.",
    async aplicar({ id }, novaData, { transaction, usuario }) {
      const manutencao = await Manutencao.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!manutencao) return null;
      if (!["PENDENTE", "ACEITA"].includes(manutencao.status)) {
        throw erroTarefa(409, "Essa manutenção não está mais aberta: o dia não muda.");
      }
      const mudancas = {};
      const textos = [];
      if (manutencao.status === "ACEITA") {
        mudancas.dataPrevista = novaData;
        textos.push(`dia previsto ${dataBr(novaData)}`);
        if (manutencao.prazo && manutencao.prazo < novaData) {
          mudancas.prazo = novaData;
          textos.push(`prazo foi junto para ${dataBr(novaData)}`);
        }
      } else {
        mudancas.prazo = novaData;
        textos.push(`prazo ${dataBr(novaData)}`);
      }
      await manutencao.update(
        {
          ...mudancas,
          historico: [
            ...(manutencao.historico || []),
            {
              em: new Date().toISOString(),
              acao: "EDITADA",
              status: manutencao.status,
              usuarioId: usuario?.id || null,
              usuarioNome: usuario?.nome || null,
              detalhe: `Mudou na agenda: ${textos.join(", ")}`,
            },
          ],
        },
        { transaction },
      );
      return `Manutenção "${manutencao.titulo}": ${textos.join(", ")}`;
    },
  },
  PROJETO: {
    nome: "Projeto de loja",
    mudaOrigem: true,
    link: (id) => `/projetos-loja/${id}/editar`,
    soNaOrigem: true,
    aviso: () => "Muda a abertura prevista do projeto.",
    async aplicar({ id }, novaData, { transaction }) {
      const projeto = await ProjetoLoja.findByPk(id, { transaction });
      if (!projeto) return null;
      await projeto.update({ dataPrevisaoAbertura: novaData }, { transaction });
      return `Abertura prevista de "${projeto.nome}": ${dataBr(novaData)}`;
    },
  },
  EXTINTOR: {
    nome: "Extintor",
    link: () => "/lojas",
    mudaOrigem: false,
    aviso: () => "O vencimento do extintor continua o mesmo: só muda o dia de fazer.",
  },
  CONTRATO: {
    nome: "Contrato da loja",
    mudaOrigem: false,
    aviso: () => "O fim do contrato continua o mesmo: só muda o dia de fazer.",
  },
  REPETICAO: {
    nome: "Tarefa que se repete",
    mudaOrigem: false,
    aviso: () => "Muda só este dia; a repetição continua igual.",
  },
};

// Tarefas com ação também têm data ligada, mesmo sem origem
const AVISO_POR_TIPO = {
  VISITAR_LOJA: "Os envios ligados a esta visita vão junto para o novo dia.",
  PAGAR_CONTA: "O vencimento da conta continua o mesmo: só muda o dia de pagar.",
  PRECO_MAQUINA: "O preço da máquina vai mudar sozinho no novo dia.",
  TRANSFERIR_MAQUINA: "A máquina será transferida no novo dia.",
  STATUS_MAQUINA: "A máquina vai parar/ligar no novo dia.",
};

// De onde vem e o que acontece ao mover (para a tela)
export const ligacaoDaTarefa = (tarefa) => {
  const origem = lerOrigem(tarefa.origem);
  const ligacao = origem && LIGACOES[origem.tipo];
  const aviso = ligacao?.aviso?.(tarefa) || AVISO_POR_TIPO[tarefa.tipo] || null;
  return {
    origemTipo: origem?.tipo || null,
    origemId: origem?.id || null,
    origemNome: ligacao?.nome || null,
    origemLink: ligacao?.link ? ligacao.link(origem.id) : null,
    mudaOrigem: Boolean(ligacao?.mudaOrigem),
    // controlada: título/pessoas/cancelar são na origem
    // soNaOrigem: além disso, aceitar e concluir também são lá
    controladaPelaOrigem: Boolean(ligacao?.controlada || ligacao?.soNaOrigem),
    soNaOrigem: Boolean(ligacao?.soNaOrigem),
    avisoAoMover: aviso,
  };
};

const ABERTAS = ["PENDENTE", "ACEITA", "RECUSADA"];

// Move a tarefa para novaData (e o período junto, se tiver dataFim) e muda a
// origem ligada. Use dentro de uma transação. Devolve o texto do que mudou.
export const moverTarefa = async (tarefa, novaData, { transaction, ordem, usuario } = {}) => {
  if (!DATA_VALIDA.test(String(novaData || ""))) throw erroTarefa(400, "Escolha o novo dia.");
  if (!ABERTAS.includes(tarefa.status)) {
    throw erroTarefa(409, "Só dá para mudar o dia de uma tarefa que ainda não foi feita nem cancelada.");
  }
  const mudancas = {};
  if (ordem !== undefined) mudancas.ordem = ordem;
  if (novaData === tarefa.data) {
    if (Object.keys(mudancas).length) await tarefa.update(mudancas, { transaction });
    return null;
  }

  const delta = diferencaDias(tarefa.data, novaData);
  mudancas.data = novaData;
  if (tarefa.dataFim) mudancas.dataFim = somarDias(tarefa.dataFim, delta);

  const detalhes = [`dia ${dataBr(tarefa.data)} → ${dataBr(novaData)}`];
  const origem = lerOrigem(tarefa.origem);
  const ligacao = origem && LIGACOES[origem.tipo];
  if (ligacao?.mudaOrigem && ligacao.aplicar) {
    // Outra tarefa ligada que precisa ir junto (ex.: contagem do malote)
    const moverRelacionada = async (outraOrigem, data) => {
      const outra = await Tarefa.findOne({ where: { origem: outraOrigem }, transaction });
      if (outra && ABERTAS.includes(outra.status) && outra.data < data) {
        await outra.update(
          {
            data,
            historico: [
              ...(outra.historico || []),
              { em: new Date().toISOString(), porId: null, porNome: "Sistema", acao: "MOVIDA", detalhe: `Foi junto com ${tarefa.titulo}` },
            ],
          },
          { transaction },
        );
      }
    };
    const texto = await ligacao.aplicar(origem, novaData, { transaction, moverRelacionada, usuario });
    if (texto) detalhes.push(texto);
  }
  await tarefa.update(mudancas, { transaction });
  return detalhes.join(" · ");
};

// O contrário: a data mudou lá na origem (editou o malote, a manutenção...).
// A tarefa ligada e aberta vai junto para o novo dia.
export const acompanharOrigem = async (origem, novaData, { transaction, porNome = "Sistema" } = {}) => {
  if (!novaData) return;
  const tarefas = await Tarefa.findAll({ where: { origem }, transaction });
  for (const tarefa of tarefas) {
    if (!ABERTAS.includes(tarefa.status) || tarefa.data === novaData) continue;
    await tarefa.update(
      {
        data: novaData,
        historico: [
          ...(tarefa.historico || []),
          {
            em: new Date().toISOString(),
            porId: null,
            porNome,
            acao: "MOVIDA",
            detalhe: `A data mudou na origem: ${dataBr(tarefa.data)} → ${dataBr(novaData)}`,
          },
        ],
      },
      { transaction },
    );
  }
};
