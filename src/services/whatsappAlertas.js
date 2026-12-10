// WhatsApp de alertas (Desenvolvimento → WhatsApp), 10/12/2026.
// Usa a mesma Evolution API do Grupo GK (GrupoGK/backend/src/services/
// whatsappService.js), numa instância própria do Mico Leão. A cada poucos
// minutos olha as trocadoras do Blynk e os terminais do Vending Pago; o que
// ficou offline (passada a tolerância) vira uma mensagem para os números
// cadastrados. Quando volta, avisa também (se ligado).
import { Op } from "sequelize";
import { AlertaOffline, Loja, Maquina, VendPagoTerminal, WhatsappConfig } from "../models/index.js";

export class ErroWhatsapp extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const MAX_NUMEROS = 20;
const fuso = "America/Sao_Paulo";
const horaSP = (d) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(d));

export const lerConfigWhatsapp = async () => WhatsappConfig.findByPk(1);

const mascararChave = (apiKey) => {
  if (!apiKey) return null;
  return apiKey.length <= 8 ? "••••" : `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}`;
};

// 55 + DDD + número, ou null
export const normalizarTelefone = (telefone) => {
  let d = String(telefone || "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^55\d{10,11}$/.test(d) ? d : null;
};

// Para a tela (a chave nunca volta inteira)
export const configParaTela = async () => {
  const c = await lerConfigWhatsapp();
  return {
    ativo: Boolean(c?.ativo),
    evolutionUrl: c?.evolutionUrl ?? null,
    apiKeyConfigurada: Boolean(c?.apiKey),
    apiKeyMascarada: mascararChave(c?.apiKey),
    instancia: c?.instancia ?? "micoleao-alertas",
    numeros: Array.isArray(c?.numeros) ? c.numeros : [],
    alertarTrocadoras: c ? c.alertarTrocadoras : true,
    alertarVendPago: c ? c.alertarVendPago : true,
    avisarQuandoVoltar: c ? c.avisarQuandoVoltar : true,
    minutosTolerancia: c?.minutosTolerancia ?? 10,
    atualizadoEm: c?.updated_at ?? c?.updatedAt ?? null,
  };
};

// Salva. apiKey vazio mantém a atual.
export const salvarConfigWhatsapp = async (payload = {}, usuarioId = null) => {
  const atual = await lerConfigWhatsapp();
  const data = { atualizadoPorId: usuarioId };

  if (payload.evolutionUrl !== undefined) {
    const url = String(payload.evolutionUrl || "").trim().replace(/\/+$/, "");
    if (url && !/^https?:\/\/[^\s/]+/i.test(url)) {
      throw new ErroWhatsapp("A URL da Evolution API deve começar com https://");
    }
    data.evolutionUrl = url || null;
  }
  if (payload.apiKey !== undefined && String(payload.apiKey).trim()) {
    data.apiKey = String(payload.apiKey).trim();
  }
  if (payload.instancia !== undefined) {
    const instancia = String(payload.instancia || "").trim();
    if (instancia && !/^[\w.-]{1,60}$/.test(instancia)) {
      throw new ErroWhatsapp("Nome da instância: use letras, números, ponto, hífen ou _.");
    }
    data.instancia = instancia || null;
  }
  if (payload.numeros !== undefined) {
    if (!Array.isArray(payload.numeros)) throw new ErroWhatsapp("Lista de números inválida.");
    const vistos = new Set();
    const numeros = [];
    for (const item of payload.numeros) {
      const bruto = typeof item === "string" ? item : item?.numero;
      if (!String(bruto || "").trim()) continue;
      const numero = normalizarTelefone(bruto);
      if (!numero) throw new ErroWhatsapp(`Número inválido: ${bruto}. Use DDD + número (ex.: 11 99999-0000).`);
      if (vistos.has(numero)) continue;
      vistos.add(numero);
      numeros.push({ nome: String(item?.nome || "").trim().slice(0, 60), numero });
    }
    if (numeros.length > MAX_NUMEROS) throw new ErroWhatsapp(`No máximo ${MAX_NUMEROS} números.`);
    data.numeros = numeros;
  }
  for (const campo of ["alertarTrocadoras", "alertarVendPago", "avisarQuandoVoltar", "ativo"]) {
    if (payload[campo] !== undefined) data[campo] = Boolean(payload[campo]);
  }
  if (payload.minutosTolerancia !== undefined) {
    const m = Number(payload.minutosTolerancia);
    if (!Number.isInteger(m) || m < 0 || m > 240) {
      throw new ErroWhatsapp("A tolerância deve ficar entre 0 e 240 minutos.");
    }
    data.minutosTolerancia = m;
  }

  const final = { ...(atual?.get({ plain: true }) || {}), ...data };
  if (final.ativo && (!final.evolutionUrl || !final.apiKey || !final.instancia)) {
    throw new ErroWhatsapp("Preencha URL, chave e instância da Evolution API antes de ligar.");
  }
  if (final.ativo && !(final.numeros || []).length) {
    throw new ErroWhatsapp("Cadastre ao menos um número para receber os alertas antes de ligar.");
  }

  if (atual) await atual.update(data);
  else await WhatsappConfig.create({ id: 1, instancia: "micoleao-alertas", ...data });
  return configParaTela();
};

// Chamada à Evolution API (mesmo jeito do Grupo GK)
const chamarEvolution = async (config, caminho, { method = "GET", body } = {}) => {
  if (!config?.evolutionUrl || !config?.apiKey) {
    throw new ErroWhatsapp("Configure a URL e a chave da Evolution API.");
  }
  let resposta;
  try {
    resposta = await fetch(`${config.evolutionUrl}${caminho}`, {
      method,
      headers: { apikey: config.apiKey, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    throw new ErroWhatsapp(`Não foi possível falar com a Evolution API: ${error.message}`, 502);
  }
  const texto = await resposta.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = { message: texto };
  }
  if (!resposta.ok) {
    const bruto = dados?.response?.message ?? dados?.message ?? dados?.error ?? resposta.statusText;
    const detalhe = Array.isArray(bruto)
      ? bruto.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("; ")
      : String(bruto);
    const erro = new ErroWhatsapp(
      resposta.status === 401 || resposta.status === 403
        ? "A Evolution API recusou a chave (apikey). Confira a configuração."
        : /"exists":\s*false/.test(detalhe)
          ? "Este número não tem WhatsApp."
          : `Evolution API respondeu ${resposta.status}: ${detalhe}`,
      resposta.status === 404 ? 404 : 502,
    );
    erro.httpStatus = resposta.status;
    throw erro;
  }
  return dados;
};

const lerEstadoConexao = async (config) => {
  const r = await chamarEvolution(config, `/instance/connectionState/${encodeURIComponent(config.instancia)}`);
  return r?.instance?.state || r?.state || "unknown";
};

const configCompleta = (c) => Boolean(c?.evolutionUrl && c?.apiKey && c?.instancia);

// Situação do número: open = conectado
export const conexaoWhatsapp = async () => {
  const config = await lerConfigWhatsapp();
  if (!configCompleta(config)) return { configurado: false, estado: null };
  try {
    return { configurado: true, estado: await lerEstadoConexao(config) };
  } catch (error) {
    if (error.httpStatus === 404) return { configurado: true, estado: "inexistente" };
    return { configurado: true, estado: "erro", erro: error.message };
  }
};

// QR Code para conectar o número (cria a instância se ainda não existir)
export const conectarWhatsapp = async () => {
  const config = await lerConfigWhatsapp();
  if (!configCompleta(config)) {
    throw new ErroWhatsapp("Salve URL, chave e instância da Evolution API antes de conectar.");
  }
  const estado = await lerEstadoConexao(config).catch((error) => {
    if (error.httpStatus === 404) return "inexistente";
    throw error;
  });
  if (estado === "open") return { estado, qrBase64: null, pairingCode: null };

  let r;
  if (estado === "inexistente") {
    r = await chamarEvolution(config, "/instance/create", {
      method: "POST",
      body: { instanceName: config.instancia, integration: "WHATSAPP-BAILEYS", qrcode: true },
    });
    r = r?.qrcode || r;
  } else {
    r = await chamarEvolution(config, `/instance/connect/${encodeURIComponent(config.instancia)}`);
  }
  const base64 = r?.base64 || null;
  return {
    estado: "connecting",
    qrBase64: base64 && !base64.startsWith("data:") ? `data:image/png;base64,${base64}` : base64,
    pairingCode: r?.pairingCode || null,
  };
};

const enviarTexto = (config, numero, texto) =>
  chamarEvolution(config, `/message/sendText/${encodeURIComponent(config.instancia)}`, {
    method: "POST",
    body: { number: numero, text: texto, delay: 1200 },
  });

// Manda para todos os números. Devolve quantos receberam e os erros.
const enviarParaTodos = async (config, texto) => {
  const erros = [];
  let enviados = 0;
  for (const { numero, nome } of config.numeros || []) {
    try {
      await enviarTexto(config, numero, texto);
      enviados += 1;
    } catch (error) {
      erros.push(`${nome || numero}: ${error.message}`);
    }
  }
  return { enviados, erros };
};

// Botão "Mandar teste"
export const enviarTesteWhatsapp = async () => {
  const config = await lerConfigWhatsapp();
  if (!configCompleta(config)) throw new ErroWhatsapp("Salve a configuração da Evolution API antes.");
  if (!(config.numeros || []).length) throw new ErroWhatsapp("Cadastre ao menos um número.");
  const estado = await lerEstadoConexao(config).catch((e) => e.message);
  if (estado !== "open") throw new ErroWhatsapp("O WhatsApp não está conectado. Leia o QR Code antes.", 409);
  const r = await enviarParaTodos(
    config,
    "✅ *Mico Leão* — teste dos alertas de WhatsApp.\nVocê vai receber aqui quando uma trocadora ou máquina do Vending Pago ficar offline.",
  );
  if (!r.enviados) throw new ErroWhatsapp(`Nenhum número recebeu: ${r.erros.join("; ")}`, 502);
  return r;
};

// ---------- Vigia de offline ----------

const terminaisParaAlerta = async () => {
  const terminais = await VendPagoTerminal.findAll({
    attributes: ["tid", "nome", "conexao", "importadoEm"],
    include: [
      {
        model: Maquina,
        as: "maquina",
        attributes: ["id", "codigo", "lojaId"],
        required: false,
        include: [{ model: Loja, as: "loja", attributes: ["id", "nome"], required: false }],
      },
    ],
  });
  return terminais.map((t) => {
    const onde = t.maquina ? ` (${[t.maquina.loja?.nome, t.maquina.codigo].filter(Boolean).join(" · ")})` : "";
    return {
      chave: `vendpago:${t.tid}`,
      nome: `Vending Pago ${t.nome}${onde}`,
      online: t.conexao !== "offline",
      maquinaId: t.maquina?.id || null,
      lojaId: t.maquina?.lojaId || null,
    };
  });
};

// Compara o que está offline agora com o que já se sabia, para uma origem.
// Devolve as linhas a avisar (offline) e as que voltaram (já avisadas).
const atualizarOrigem = async (origem, itens, toleranciaMs) => {
  const anteriores = await AlertaOffline.findAll({ where: { origem } });
  const porChave = new Map(anteriores.map((a) => [a.chave, a]));
  const vistos = new Set();
  const avisar = [];
  const voltaram = [];

  for (const item of itens) {
    vistos.add(item.chave);
    const antes = porChave.get(item.chave);
    if (!item.online) {
      const dados = { nome: item.nome.slice(0, 200), maquinaId: item.maquinaId || null, lojaId: item.lojaId || null };
      let linha = antes;
      if (!linha) linha = await AlertaOffline.create({ chave: item.chave, origem, offlineDesde: new Date(), ...dados });
      else if (linha.nome !== dados.nome || linha.maquinaId !== dados.maquinaId || linha.lojaId !== dados.lojaId) await linha.update(dados);
      if (!linha.avisadoEm && Date.now() - new Date(linha.offlineDesde).getTime() >= toleranciaMs) avisar.push(linha);
    } else if (antes) {
      if (antes.avisadoEm) voltaram.push(antes);
      await antes.destroy();
    }
  }
  // Sumiu da lista (trocadora apagada no Blynk, por exemplo): esquece
  for (const a of anteriores) if (!vistos.has(a.chave)) await a.destroy();
  return { avisar, voltaram };
};

let verificando = false;
let ultimaVerificacao = null;

// Acompanha SEMPRE (vira alerta no sistema, sino de Alertas) e, se o
// WhatsApp estiver ligado, manda a mensagem.
export const verificarOffline = async () => {
  if (verificando) return null;
  verificando = true;
  try {
    const config = await lerConfigWhatsapp();
    const toleranciaMs = toleranciaDe(config);
    const avisar = [];
    const voltaram = [];

    try {
      const { trocadorasParaAlerta } = await import("../controllers/blynkController.js");
      const itens = await trocadorasParaAlerta();
      if (itens) {
        const r = await atualizarOrigem("BLYNK", itens, toleranciaMs);
        if (config?.alertarTrocadoras !== false) {
          avisar.push(...r.avisar);
          voltaram.push(...r.voltaram);
        }
      }
    } catch (e) {
      // Blynk fora do ar: não mexe no que já se sabia das trocadoras
      console.warn("[alerta offline] Blynk:", e.message);
    }
    // Os dados do Vending Pago chegam pelo atalho (importação); vale a
    // última importação. Sem tolerância: o VendTEF já espera antes de
    // marcar offline e a leitura não muda sozinha.
    const rv = await atualizarOrigem("VENDPAGO", await terminaisParaAlerta(), 0);
    if (config?.alertarVendPago !== false) {
      avisar.push(...rv.avisar);
      voltaram.push(...rv.voltaram);
    }

    ultimaVerificacao = { em: new Date(), avisados: 0, erro: null };
    if (!config?.ativo || !configCompleta(config) || !(config.numeros || []).length) return ultimaVerificacao;

    const linhas = [];
    if (avisar.length) {
      linhas.push(`⚠️ *Mico Leão* — ${avisar.length === 1 ? "ficou OFFLINE" : `${avisar.length} ficaram OFFLINE`}:`);
      for (const a of avisar) linhas.push(`• ${a.nome} — desde ${horaSP(a.offlineDesde)}`);
    }
    if (voltaram.length && config.avisarQuandoVoltar) {
      if (linhas.length) linhas.push("");
      linhas.push(`✅ *Mico Leão* — ${voltaram.length === 1 ? "voltou a ficar ONLINE" : `${voltaram.length} voltaram a ficar ONLINE`}:`);
      for (const v of voltaram) linhas.push(`• ${v.nome}`);
    }
    if (!linhas.length) return ultimaVerificacao;

    const estado = await lerEstadoConexao(config).catch((e) => e.message);
    if (estado !== "open") {
      // Fica sem avisado_em: tenta de novo na próxima volta
      ultimaVerificacao.erro = "WhatsApp desconectado: os alertas ficam esperando.";
      console.warn("[whatsapp] alerta não enviado: WhatsApp", estado);
      return ultimaVerificacao;
    }
    const r = await enviarParaTodos(config, linhas.join("\n"));
    if (r.erros.length) console.warn("[whatsapp] alerta:", r.erros.join("; "));
    if (r.enviados && avisar.length) {
      await AlertaOffline.update(
        { avisadoEm: new Date() },
        { where: { chave: { [Op.in]: avisar.map((a) => a.chave) } } },
      );
    }
    ultimaVerificacao.avisados = r.enviados ? avisar.length : 0;
    ultimaVerificacao.erro = r.enviados ? null : r.erros.join("; ");
    return ultimaVerificacao;
  } finally {
    verificando = false;
  }
};

const toleranciaDe = (config) => (config?.minutosTolerancia ?? 10) * 60 * 1000;

// Sino de Alertas: o que está offline além da tolerância (trocadora) ou
// já offline na última importação (Vending Pago)
export const alertasOfflineSistema = async () => {
  const toleranciaMs = toleranciaDe(await lerConfigWhatsapp());
  const linhas = await AlertaOffline.findAll({ order: [["offlineDesde", "ASC"]] });
  const ids = [...new Set(linhas.map((a) => a.maquinaId).filter(Boolean))];
  const maquinas = ids.length ? await Maquina.findAll({ where: { id: ids }, attributes: ["id", "codigo", "tipo"] }) : [];
  const maquinaPorId = new Map(maquinas.map((m) => [m.id, m]));
  return linhas
    .filter((a) => a.origem !== "BLYNK" || Date.now() - new Date(a.offlineDesde).getTime() >= toleranciaMs)
    .map((a) => ({
      id: a.chave,
      titulo: a.nome,
      origem: a.origem,
      maquinaId: a.maquinaId,
      maquina: maquinaPorId.has(a.maquinaId)
        ? { id: a.maquinaId, codigo: maquinaPorId.get(a.maquinaId).codigo, tipo: maquinaPorId.get(a.maquinaId).tipo }
        : undefined,
      lojaId: a.lojaId,
      mensagem: `${a.origem === "BLYNK" ? "Trocadora" : "Vending Pago"} offline desde ${horaSP(a.offlineDesde)}${a.avisadoEm ? " · avisado no WhatsApp" : ""}`,
      createdAt: a.offlineDesde,
    }));
};

// Para a tela: o que está offline agora
export const situacaoAlertas = async () => ({
  offline: await AlertaOffline.findAll({ order: [["offlineDesde", "ASC"]] }),
  ultimaVerificacao,
});
