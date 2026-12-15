// Ações que uma tarefa agendada faz sozinha quando o responsável marca "Feito".
//
// Cada tipo:
//   nome         -> como aparece na tela
//   rota         -> a rota da API que faz a mesma coisa hoje. Quem cria a
//                   tarefa precisa ter acesso a ela (mesma regra de perfil e de
//                   Acessos), e a regra é conferida de novo no "Feito".
//   pedeNoFeito  -> informação que só se sabe na hora (ex.: nova validade)
//   preparar     -> confere os dados ao criar; devolve os dados limpos, a loja
//                   e um título sugerido. Lança erro com status 400/404.
//   executar     -> faz a ação; devolve o que foi feito (fica na tarefa)
import {
  Maquina,
  Loja,
  ContaPagar,
  ExtintorLoja,
  Malote,
} from "../models/index.js";
import { executarTransferenciaMaquina } from "../controllers/maquinaController.js";
import { decidirAcesso, ehPerfilAcessoTotal } from "../permissoes/acessos.js";
import { listarRotasDaApi } from "../permissoes/rotasDaApi.js";
import { rotuloMalote } from "../utils/malote.js";

export const erroTarefa = (status, mensagem) =>
  Object.assign(new Error(mensagem), { status });

export const hojeBrasilia = () =>
  new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;
// Link do Google Maps: confere o domínio de verdade (google.com/maps,
// google.com.br/maps, maps.google.com, maps.app.goo.gl, goo.gl/maps)
const ehLinkGoogleMaps = (texto) => {
  let url;
  try {
    url = new URL(texto);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  const google = /^(www\.)?google\.(com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})$/.test(host);
  if (google) return url.pathname.startsWith("/maps");
  if (/^maps\.google\.(com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})$/.test(host)) return true;
  if (host === "maps.app.goo.gl") return true;
  return host === "goo.gl" && url.pathname.startsWith("/maps");
};
const reais = (valor) =>
  Number(valor || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (data) => (data ? String(data).slice(0, 10).split("-").reverse().join("/") : "");

// --- Permissão: o usuário consegue usar esta rota da API? ---
let rotasComPerfis = null;
const perfisDaRota = (metodo, caminho) => {
  // Lido do router na primeira vez (o router importa este arquivo)
  if (!rotasComPerfis) {
    rotasComPerfis = new Map(
      listarRotasDaApi().map((rota) => [`${rota.metodo} ${rota.caminho}`, rota.roles]),
    );
  }
  return rotasComPerfis.get(`${metodo} ${caminho}`);
};

export const podeUsarRota = (usuario, [metodo, caminho]) => {
  if (!usuario || usuario.ativo === false) return false;
  if (ehPerfilAcessoTotal(usuario.role)) return true;
  const exemplo = caminho.replace(/:[^/]+/g, "1");
  const decisao = decidirAcesso(usuario, metodo, exemplo);
  if (decisao === "NEGAR") return false;
  if (decisao === "LIBERAR") return true;
  const roles = perfisDaRota(metodo, caminho);
  return roles === null || (Array.isArray(roles) && roles.includes(usuario.role));
};

// --- Ajudantes ---
const buscarMaquina = async (maquinaId) => {
  const maquina = maquinaId
    ? await Maquina.findByPk(maquinaId, {
        include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
      })
    : null;
  if (!maquina || maquina.ativo === false) throw erroTarefa(400, "Escolha a máquina.");
  return maquina;
};
const nomeMaquina = (maquina) => `${maquina.codigo}${maquina.nome ? ` (${maquina.nome})` : ""}`;

const pedirNovaData = (corpo, rotulo) => {
  const novaData = String(corpo?.novaData || "");
  if (!DATA_VALIDA.test(novaData)) throw erroTarefa(400, `Informe a ${rotulo.toLowerCase()}.`);
  if (novaData <= hojeBrasilia()) throw erroTarefa(400, `A ${rotulo.toLowerCase()} tem que ser depois de hoje.`);
  return novaData;
};

export const ACOES_TAREFA = {
  LIVRE: {
    nome: "Tarefa livre",
    async preparar() {
      return { dados: {}, lojaId: null, titulo: null };
    },
    async executar() {
      return null;
    },
  },

  // Visita à loja (era a parada da rota). A movimentação feita na loja marca
  // a chegada; "Feito" conclui (e conta a chegada, se não tiver).
  VISITAR_LOJA: {
    nome: "Visitar loja",
    async preparar({ lojaId }) {
      const loja = lojaId ? await Loja.findByPk(lojaId, { attributes: ["id", "nome", "ativo"] }) : null;
      if (!loja || loja.ativo === false) throw erroTarefa(400, "Escolha a loja da visita.");
      return { dados: { lojaId: loja.id }, lojaId: loja.id, titulo: `Visitar ${loja.nome}` };
    },
    async executar(tarefa, { executor } = {}) {
      const visita = { ...(tarefa.visita || {}) };
      const agora = new Date();
      // Feito sem ter marcado "cheguei": conta a chegada agora (e sai da
      // loja em que a pessoa estava). Como era a parada da rota.
      if (!visita.chegadaEm) {
        const { fecharVisitaAberta } = await import("./agendaVisitas.js");
        await fecharVisitaAberta(executor?.id || tarefa.responsavelId, agora, { excetoId: tarefa.id });
        visita.chegadaEm = agora.toISOString();
        visita.chegadaOrigem = "ENTREGA";
      }
      // A saída fica para o "Saí" ou para a chegada na próxima loja
      await tarefa.update({ visita });
      const loja = await Loja.findByPk(tarefa.lojaId, { attributes: ["nome"] });
      return { mensagem: `Visita em ${loja?.nome || "loja"} concluída.` };
    },
  },

  // Ir até um lugar que não é loja (fornecedor, banco, depósito...). Guarda o
  // endereço e/ou o link do Google Maps; na agenda vira o botão "Abrir no
  // Maps" com a rota até lá. "Feito" só conclui.
  IR_LOCAL: {
    nome: "Ir até um lugar",
    async preparar({ local, endereco, linkMapa }) {
      const nomeLocal = String(local || "").trim().slice(0, 120);
      const enderecoLimpo = String(endereco || "").trim().slice(0, 300);
      const link = String(linkMapa || "").trim().slice(0, 1000);
      if (link && !ehLinkGoogleMaps(link)) {
        throw erroTarefa(400, "O link tem que ser do Google Maps (no Maps: Compartilhar → Copiar link).");
      }
      if (!enderecoLimpo && !link) throw erroTarefa(400, "Informe o endereço ou cole o link do Google Maps.");
      return {
        dados: { local: nomeLocal || null, endereco: enderecoLimpo || null, linkMapa: link || null },
        lojaId: null,
        titulo: `Ir até ${nomeLocal || enderecoLimpo || "o lugar marcado no mapa"}`,
      };
    },
    async executar() {
      return null;
    },
  },

  TRANSFERIR_MAQUINA: {
    nome: "Transferir máquina",
    rota: ["POST", "/api/maquinas/:id/transferir"],
    async preparar({ maquinaId, lojaDestinoId }) {
      const maquina = await buscarMaquina(maquinaId);
      const destino = lojaDestinoId ? await Loja.findByPk(lojaDestinoId) : null;
      if (lojaDestinoId && !destino) throw erroTarefa(400, "Loja de destino não encontrada.");
      if ((maquina.lojaId || null) === (destino?.id || null)) {
        throw erroTarefa(400, destino ? "A máquina já está nessa loja." : "A máquina já está no Depósito Principal.");
      }
      return {
        dados: { maquinaId: maquina.id, lojaDestinoId: destino?.id || null },
        lojaId: maquina.lojaId || destino?.id || null,
        titulo: `Transferir máquina ${nomeMaquina(maquina)} para ${destino ? destino.nome : "o Depósito Principal"}`,
      };
    },
    async executar(tarefa, { executor }) {
      const { maquina, transferencia } = await executarTransferenciaMaquina({
        maquinaId: tarefa.dados.maquinaId,
        lojaDestinoId: tarefa.dados.lojaDestinoId,
        dataTransferencia: hojeBrasilia(),
        observacao: `Tarefa ${tarefa.codigo}`,
        usuarioId: executor.id,
      });
      return {
        mensagem: `Máquina ${maquina.codigo} transferida para ${maquina.loja?.nome || "o Depósito Principal"}.`,
        transferenciaId: transferencia.id,
      };
    },
  },

  STATUS_MAQUINA: {
    nome: "Parar ou ligar máquina",
    rota: ["PUT", "/api/maquinas/:id"],
    async preparar({ maquinaId, statusOperacao, motivoParada }) {
      const maquina = await buscarMaquina(maquinaId);
      if (!["PARADA", "EM_OPERACAO"].includes(statusOperacao)) {
        throw erroTarefa(400, "Escolha se a máquina vai parar ou voltar a funcionar.");
      }
      const motivo = String(motivoParada || "").trim() || null;
      return {
        dados: { maquinaId: maquina.id, statusOperacao, motivoParada: statusOperacao === "PARADA" ? motivo : null },
        lojaId: maquina.lojaId || null,
        titulo:
          statusOperacao === "PARADA"
            ? `Parar máquina ${nomeMaquina(maquina)}${motivo ? ` (${motivo})` : ""}`
            : `Ligar máquina ${nomeMaquina(maquina)}`,
      };
    },
    async executar(tarefa) {
      const maquina = await buscarMaquina(tarefa.dados.maquinaId);
      const { statusOperacao } = tarefa.dados;
      if (statusOperacao === "EM_OPERACAO" && !maquina.lojaId) {
        throw erroTarefa(400, "A máquina está no Depósito Principal: transfira para uma loja antes de ligar.");
      }
      const anterior = maquina.statusOperacao;
      await maquina.update({
        statusOperacao,
        motivoParada:
          statusOperacao === "PARADA" ? tarefa.dados.motivoParada || `Parada pela tarefa ${tarefa.codigo}` : null,
      });
      return {
        mensagem: `Máquina ${maquina.codigo} ${statusOperacao === "PARADA" ? "parada" : "em operação"}.`,
        statusAnterior: anterior,
      };
    },
  },

  PRECO_MAQUINA: {
    nome: "Mudar preço da máquina",
    rota: ["PUT", "/api/maquinas/:id"],
    async preparar({ maquinaId, valor }) {
      const maquina = await buscarMaquina(maquinaId);
      const novo = Number(valor);
      if (!(novo > 0)) throw erroTarefa(400, "Informe o novo preço.");
      const rotulo = maquina.categoriaGeradora === "MAQUINA" ? "jogada" : "ficha";
      return {
        dados: { maquinaId: maquina.id, valor: Number(novo.toFixed(2)) },
        lojaId: maquina.lojaId || null,
        titulo: `Mudar o valor da ${rotulo} da máquina ${nomeMaquina(maquina)} para ${reais(novo)}`,
      };
    },
    async executar(tarefa) {
      const maquina = await buscarMaquina(tarefa.dados.maquinaId);
      // Mesma regra do cadastro: máquina (categoria MAQUINA) usa valor da
      // jogada; as outras, valor da ficha
      const campo = maquina.categoriaGeradora === "MAQUINA" ? "valorJogada" : "valorFicha";
      const anterior = Number(maquina[campo] || 0);
      await maquina.update({ [campo]: tarefa.dados.valor });
      return {
        mensagem: `Valor da ${campo === "valorJogada" ? "jogada" : "ficha"} da máquina ${maquina.codigo}: ${reais(anterior)} → ${reais(tarefa.dados.valor)}.`,
        campo,
        anterior,
        novo: tarefa.dados.valor,
      };
    },
  },

  PAGAR_CONTA: {
    nome: "Pagar conta",
    rota: ["PATCH", "/api/contas-pagar/:id/pagar"],
    async preparar({ contaPagarId }) {
      const conta = contaPagarId ? await ContaPagar.findByPk(contaPagarId) : null;
      if (!conta) throw erroTarefa(400, "Escolha a conta a pagar.");
      if (conta.status === "PAGA") throw erroTarefa(400, "Essa conta já está paga.");
      const parcela = conta.totalParcelas > 1 ? ` (${conta.numeroParcela}/${conta.totalParcelas})` : "";
      return {
        dados: { contaPagarId: conta.id },
        lojaId: null,
        titulo: `Pagar ${conta.descricao}${parcela} · ${reais(conta.valorBrl ?? conta.valor)} · vence ${dataBr(conta.vencimento)}`,
      };
    },
    async executar(tarefa, { executor }) {
      const conta = await ContaPagar.findByPk(tarefa.dados.contaPagarId);
      if (!conta) throw erroTarefa(400, "A conta a pagar não existe mais.");
      if (conta.status === "PAGA") throw erroTarefa(400, "Essa conta já está paga.");
      // Vira baixa no Financeiro (com auditoria e saldo da conta padrão)
      const { pagarContaPeloSistema } = await import("../controllers/contaPagarController.js");
      await pagarContaPeloSistema({ conta, usuario: executor });
      return { mensagem: `Conta "${conta.descricao}" marcada como paga.` };
    },
  },

  TROCAR_EXTINTOR: {
    nome: "Trocar extintor",
    rota: ["POST", "/api/extintores-loja/:lojaId"],
    pedeNoFeito: { campo: "novaData", rotulo: "Nova validade do extintor" },
    async preparar({ extintorId }) {
      const extintor = extintorId
        ? await ExtintorLoja.findByPk(extintorId, {
            include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
          })
        : null;
      if (!extintor) throw erroTarefa(400, "Escolha o extintor.");
      const nome = extintor.identificacao || extintor.numero;
      return {
        dados: { extintorId: extintor.id },
        lojaId: extintor.lojaId,
        titulo: `Trocar extintor${nome ? ` (${nome})` : ""} · ${extintor.loja?.nome || "loja"} · vence ${dataBr(extintor.dataVencimento)}`,
      };
    },
    async executar(tarefa, { corpo }) {
      const novaData = pedirNovaData(corpo, "Nova validade do extintor");
      const extintor = await ExtintorLoja.findByPk(tarefa.dados.extintorId);
      if (!extintor) throw erroTarefa(400, "O extintor não existe mais no cadastro da loja.");
      const anterior = extintor.dataVencimento;
      await extintor.update({ dataVencimento: novaData });
      return {
        mensagem: `Extintor trocado: validade ${dataBr(anterior)} → ${dataBr(novaData)}.`,
        anterior,
        novaData,
      };
    },
  },

  RENOVAR_CONTRATO: {
    nome: "Renovar contrato da loja",
    rota: ["PUT", "/api/lojas/:id"],
    // semData: contrato passa a ser por prazo indeterminado (tira a data)
    pedeNoFeito: { campo: "novaData", rotulo: "Novo fim do contrato", semData: "Sem data (prazo indeterminado)" },
    async preparar({ lojaId }) {
      const loja = lojaId ? await Loja.findByPk(lojaId) : null;
      if (!loja) throw erroTarefa(400, "Escolha a loja.");
      return {
        dados: { lojaId: loja.id },
        lojaId: loja.id,
        titulo: `Renovar contrato · ${loja.nome}${loja.dataFimContrato ? ` · vence ${dataBr(loja.dataFimContrato)}` : ""}`,
      };
    },
    async executar(tarefa, { corpo }) {
      const indeterminado = corpo?.semData === true || corpo?.semData === "true";
      const novaData = indeterminado ? null : pedirNovaData(corpo, "Novo fim do contrato");
      const loja = await Loja.findByPk(tarefa.dados.lojaId);
      if (!loja) throw erroTarefa(400, "A loja não existe mais.");
      const anterior = loja.dataFimContrato;
      // Mesma regra da edição da loja: contrato novo zera o "adiar aviso"
      await loja.update({ dataFimContrato: novaData, contratoAvisoAdiadoDias: null });
      return {
        mensagem: indeterminado
          ? `Contrato de ${loja.nome} agora é por prazo indeterminado (sem data de fim).`
          : `Contrato de ${loja.nome} renovado até ${dataBr(novaData)}.`,
        anterior,
        novaData,
      };
    },
  },
};

// --- Tarefas que o sistema cria a partir de outra tela (agenda do dia) ---
// `interno`: ninguém cria à mão; nascem e mudam junto com a origem
// (services/agendaSincronizar.js).
const carregarMaloteTravado = async (tarefa, transaction) => {
  const malote = await Malote.findByPk(tarefa.dados?.maloteId, {
    ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!malote) throw erroTarefa(400, "Esse malote não existe mais.");
  return malote;
};

const lerValorDinheiro = (valor) => {
  const texto = String(valor ?? "").trim();
  const numero = Number(texto.includes(",") ? texto.replace(/\./g, "").replace(",", ".") : texto);
  if (texto === "" || !Number.isFinite(numero) || numero < 0) throw erroTarefa(400, "Informe o valor contado.");
  return Number(numero.toFixed(2));
};

Object.assign(ACOES_TAREFA, {
  MALOTE_RECOLHER: {
    nome: "Recolher malote",
    interno: true,
    async preparar() {
      throw erroTarefa(400, "Malote se cadastra na tela de Malotes.");
    },
    async executar(tarefa, { executor }) {
      const malote = await carregarMaloteTravado(tarefa);
      if (malote.status !== "AGUARDANDO_RECOLHIMENTO") throw erroTarefa(409, "Esse malote já foi recolhido.");
      await malote.update({ status: "RECOLHIDO", recolhidoEm: new Date(), recolhidoPorId: executor.id });
      return { mensagem: `Malote ${rotuloMalote(malote)} recolhido.` };
    },
  },
  MALOTE_CONTAR: {
    nome: "Contar malote",
    interno: true,
    pedeNoFeito: { campo: "valorContado", rotulo: "Valor contado", tipo: "dinheiro" },
    async preparar() {
      throw erroTarefa(400, "Malote se cadastra na tela de Malotes.");
    },
    async executar(tarefa, { executor, corpo }) {
      const malote = await carregarMaloteTravado(tarefa);
      if (malote.status === "AGUARDANDO_RECOLHIMENTO") throw erroTarefa(409, "Marque o malote como recolhido antes de contar.");
      if (malote.status !== "RECOLHIDO") throw erroTarefa(409, "Esse malote já foi contado.");
      const valor = lerValorDinheiro(corpo?.valorContado);
      await malote.update({
        status: "CONTADO",
        valorContado: valor,
        observacaoContagem: String(corpo?.observacao || "").trim() || null,
        contadoEm: new Date(),
        contadoPorId: executor.id,
      });
      return { mensagem: `Malote ${rotuloMalote(malote)} contado: ${reais(valor)}.`, valorContado: valor };
    },
  },
  // Manutenção e projeto: aceitar/concluir continuam nas telas deles (têm
  // peças, gasto, máquinas...). Na agenda: ver, mudar o dia e abrir a tela.
  MANUTENCAO: {
    nome: "Manutenção",
    interno: true,
    async preparar() {
      throw erroTarefa(400, "Manutenção se abre na tela de Manutenção.");
    },
    async executar() {
      throw erroTarefa(400, "Conclua pela tela de Manutenção.");
    },
  },
  PROJETO_LOJA: {
    nome: "Abertura de loja (projeto)",
    interno: true,
    async preparar() {
      throw erroTarefa(400, "Projeto se cadastra na tela de Projetos.");
    },
    async executar() {
      throw erroTarefa(400, "Conclua pela tela do projeto.");
    },
  },
});

export const TIPOS_TAREFA = Object.keys(ACOES_TAREFA);
// Os que alguém pode criar à mão
export const TIPOS_CRIAVEIS = TIPOS_TAREFA.filter((tipo) => !ACOES_TAREFA[tipo].interno);

// Tipos que o usuário pode agendar (LIVRE: todos)
export const tiposPermitidos = (usuario) =>
  TIPOS_CRIAVEIS.filter((tipo) => !ACOES_TAREFA[tipo].rota || podeUsarRota(usuario, ACOES_TAREFA[tipo].rota));
