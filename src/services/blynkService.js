import crypto from "crypto";
import WebSocketClient from "ws";

// Integração com o Blynk (blynk.cloud), onde ficam as trocadoras de ficha
// das lojas (modelo "Trocadora UI V4"). Trazida do sistema Agarra Mais
// (mesma placa e mesmos pinos) em 09/12/2026. O Blynk.Console não tem API REST para
// a conta de visualização: tudo passa por um websocket próprio
// (wss://blynk.cloud/dashws) com mensagens binárias:
//   [comando uint16][id da mensagem uint16][corpo utf-8]
// O corpo dos pedidos é a lista de parâmetros separados por \0 (quase sempre
// um JSON só). A resposta volta com o mesmo id: ou o mesmo comando com o JSON,
// ou o comando 0 (RESPONSE) com um status uint32 (200 = ok).
//
// Login: e-mail + hash = base64(sha256(senha + sha256(email minúsculo))),
// igual ao que o console faz no navegador. Configure BLYNK_EMAIL e
// BLYNK_PASSWORD no Render (de preferência um usuário só de visualização).
// Teste local: BLYNK_SIMULADO=1 troca tudo por services/blynkSimulador.js
// (ver services/blynk.js) e nada sai para o Blynk.

const DEFAULT_HOST = "blynk.cloud";
const CLIENT_VERSION = "0.117.0";
const TIMEOUT_MS = Number(process.env.BLYNK_TIMEOUT_MS) || 20000;
// Conexão logada fica aberta um tempo para as consultas seguidas (uma por
// loja) não fazerem um login cada.
const SESSAO_OCIOSA_MS = 2 * 60 * 1000;

export const COMANDO = {
  RESPONSE: 0,
  LOGIN: 2,
  COMMON_PING: 6,
  HARDWARE: 20,
  WEB_CONNECT_REDIRECT: 41,
  WEB_GET_DEVICES: 104,
  WEB_GET_DEVICE_DATASTREAM_VALUES: 16,
};

// Pinos virtuais da Trocadora UI V4 (template 295728). Valores em reais
// inteiros. "Cartão" é tudo que entrou pelo TEF (cartão e PIX juntos).
export const PINOS = {
  status: 0,
  hopperNivel: 8,
  totalDia: 10,
  cartaoPixDia: 11,
  dinheiroDia: 12,
  totalMes: 13,
  cartaoPixMes: 14,
  dinheiroMes: 15,
  fichasLiberadasContador: 16,
  qtdPix: 56,
  fichasUltimoMes: 26,
  precoFicha: 84,
  creditoAtual: 32,
  creditoMais: 30, // "Credito INC_PB" (botão +R$ 1)
  creditoMenos: 31, // "Credito DEC_PB" (botão -R$ 1)
  creditoQuantidade: 33, // "Credito Rem_SP": valor em REAIS (0 a 200)
  creditoEnviar: 34, // "Credito Enviar_PB" (botão)
  editarValoresOperador: 49, // trava: sem ela a placa ignora o crédito
  creditoMes: 35,
  creditoUltimoMes: 36,
  faturamentoCartaoPixAnoPassado: 159,
  faturamentoCartaoPixAno: 160,
  faturamentoCartaoPixMes1: 161, // Jan..Dez = 161..172
  faturamentoDinheiroAnoPassado: 179,
  faturamentoDinheiroAno: 180,
  faturamentoDinheiroMes1: 181, // Jan..Dez = 181..192
  faturamentoTotalAnoPassado: 199,
  faturamentoTotalAno: 200,
  faturamentoTotalMes1: 201, // Jan..Dez = 201..212
  terminal: 1, // "Terminal": a placa escreve os relatórios aqui, uma linha por mensagem
  tipoRelatorio: 29, // 1 = Total Diário, 2 = Últimas Vendas (aba Fat do app)
  resetGeral: 52, // botão "Reiniciar" Máquina
  resetHopper: 53, // botão "Reiniciar" Hopper
  resetNoteiro: 54, // botão "Reiniciar" Noteiro(s)
  precoBotao1: 80, // V80..V83: preço dos 4 botões da tela, em centavos
  textoBotao1: 101, // V101..V104: texto dos botões ("R$30 (10 Fichas)", "+2 Fichas Brinde")
};

// "Credito Rem_SP" vai até R$ 200 por envio.
export const LIMITE_REAIS_POR_ENVIO = 200;
export const LIMITE_FICHAS_POR_ENVIO = 66; // 200 / R$ 3

export class BlynkServiceError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "BlynkServiceError";
    this.status = status;
  }
}

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new BlynkServiceError(`Configure ${name} no ambiente do backend`, 500);
  }
  return value;
};

const sha256 = (dados) => crypto.createHash("sha256").update(dados).digest();

export const calcularHashSenha = (email, senha) =>
  sha256(
    Buffer.concat([
      Buffer.from(senha, "utf8"),
      sha256(Buffer.from(String(email).toLowerCase(), "utf8")),
    ]),
  ).toString("base64");

const montarMensagem = (comando, id, corpo = "") => {
  const body = Buffer.from(corpo, "utf8");
  const msg = Buffer.alloc(4 + body.length);
  msg.writeUInt16BE(comando, 0);
  msg.writeUInt16BE(id, 2);
  body.copy(msg, 4);
  return msg;
};

const lerMensagem = (dados) => {
  const buf = Buffer.isBuffer(dados) ? dados : Buffer.from(dados);
  const comando = buf.readUInt16BE(0);
  const id = buf.readUInt16BE(2);
  if (comando === COMANDO.RESPONSE) {
    return { comando, id, status: buf.length >= 8 ? buf.readUInt32BE(4) : 0 };
  }
  return { comando, id, texto: buf.subarray(4).toString("utf8") };
};

const parseJson = (texto) => {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
};

class SessaoBlynk {
  constructor(host) {
    this.host = host;
    this.ws = null;
    this.proximoId = 1;
    this.pendentes = new Map();
    this.ouvintes = new Set();
    this.orgId = null;
    this.fechada = false;
  }

  conectar() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocketClient(`wss://${this.host}/dashws`, {
        origin: `https://${this.host}`,
        handshakeTimeout: TIMEOUT_MS,
      });
      ws.binaryType = "nodebuffer";
      this.ws = ws;
      ws.once("open", () => resolve());
      ws.once("error", (err) =>
        reject(new BlynkServiceError(`Blynk: ${err.message}`)),
      );
      ws.on("message", (dados) => this.receber(dados));
      ws.on("close", () => {
        this.fechada = true;
        for (const { reject: rej, timer } of this.pendentes.values()) {
          clearTimeout(timer);
          rej(new BlynkServiceError("Conexão com o Blynk fechou"));
        }
        this.pendentes.clear();
      });
    });
  }

  receber(dados) {
    let msg;
    try {
      msg = lerMensagem(dados);
    } catch {
      return;
    }
    for (const ouvinte of this.ouvintes) ouvinte(msg);
    const pendente = this.pendentes.get(msg.id);
    if (!pendente) return;
    this.pendentes.delete(msg.id);
    clearTimeout(pendente.timer);
    pendente.resolve(msg);
  }

  enviar(comando, corpo = "") {
    if (!this.ws || this.fechada) {
      return Promise.reject(new BlynkServiceError("Sem conexão com o Blynk"));
    }
    const id = this.proximoId;
    this.proximoId = (this.proximoId % 0xfff0) + 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendentes.delete(id);
        reject(new BlynkServiceError("Tempo esgotado esperando o Blynk"));
      }, TIMEOUT_MS);
      this.pendentes.set(id, { resolve, reject, timer });
      this.ws.send(montarMensagem(comando, id, corpo));
    });
  }

  // Escrita em pino (HARDWARE): o Blynk não responde, então só envia.
  enviarSemResposta(comando, corpo = "") {
    if (!this.ws || this.fechada) {
      throw new BlynkServiceError("Sem conexão com o Blynk");
    }
    const id = this.proximoId;
    this.proximoId = (this.proximoId % 0xfff0) + 1;
    this.ws.send(montarMensagem(comando, id, corpo));
  }

  // Pedido com JSON: devolve o JSON da resposta (ou erro se vier status
  // diferente de 200 ou {"error": ...}).
  async pedir(comando, query) {
    const corpo = typeof query === "string" ? query : JSON.stringify(query);
    const resp = await this.enviar(comando, corpo);
    if (resp.comando === COMANDO.RESPONSE) {
      if (resp.status === 200) return null;
      throw new BlynkServiceError(`Blynk recusou o pedido (código ${resp.status})`);
    }
    const json = parseJson(resp.texto);
    if (json?.error) {
      throw new BlynkServiceError(
        `Blynk: ${json.error.message || JSON.stringify(json.error)}`,
      );
    }
    return json ?? resp.texto;
  }

  async login(email, senha) {
    const query = {
      email,
      hash: calcularHashSenha(email, senha),
      clientType: "web",
      version: CLIENT_VERSION,
      locale: "pt_BR",
    };
    const resp = await this.enviar(COMANDO.LOGIN, JSON.stringify(query));

    if (resp.comando === COMANDO.WEB_CONNECT_REDIRECT) {
      return { redirecionar: (resp.texto || "").replace(/\0/g, "").trim() };
    }
    if (resp.comando === COMANDO.RESPONSE && resp.status !== 200) {
      throw new BlynkServiceError(
        `Login no Blynk recusado (código ${resp.status}). Confira BLYNK_EMAIL e BLYNK_PASSWORD.`,
        502,
      );
    }
    const json = resp.texto ? parseJson(resp.texto) : null;
    if (json?.error) {
      throw new BlynkServiceError(
        `Login no Blynk recusado: ${json.error.message || "verifique e-mail e senha"}`,
      );
    }
    this.orgId =
      json?.organization?.id ??
      json?.user?.orgId ??
      (Number(process.env.BLYNK_ORG_ID) || null);
    return { ok: true };
  }

  fechar() {
    this.fechada = true;
    try {
      this.ws?.close();
    } catch {
      // nada
    }
  }
}

let sessaoAtual = null;
let loginEmAndamento = null;
let timerOcioso = null;

const agendarFechamento = () => {
  clearTimeout(timerOcioso);
  timerOcioso = setTimeout(() => {
    sessaoAtual?.fechar();
    sessaoAtual = null;
  }, SESSAO_OCIOSA_MS);
  timerOcioso.unref?.();
};

const abrirSessao = async () => {
  const email = required("BLYNK_EMAIL");
  const senha = required("BLYNK_PASSWORD");
  let host = process.env.BLYNK_HOST || DEFAULT_HOST;

  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    const sessao = new SessaoBlynk(host);
    await sessao.conectar();
    try {
      const resultado = await sessao.login(email, senha);
      if (resultado.redirecionar) {
        sessao.fechar();
        host = resultado.redirecionar;
        continue;
      }
      return sessao;
    } catch (err) {
      sessao.fechar();
      throw err;
    }
  }
  throw new BlynkServiceError("Blynk redirecionou o login vezes demais");
};

const obterSessao = async () => {
  if (sessaoAtual && !sessaoAtual.fechada) return sessaoAtual;
  if (!loginEmAndamento) {
    loginEmAndamento = abrirSessao().finally(() => {
      loginEmAndamento = null;
    });
  }
  sessaoAtual = await loginEmAndamento;
  return sessaoAtual;
};

const comSessao = async (fn) => {
  let sessao = await obterSessao();
  try {
    return await fn(sessao);
  } catch (err) {
    // Conexão velha caiu no meio: tenta uma vez com login novo.
    if (sessao.fechada) {
      sessaoAtual = null;
      sessao = await obterSessao();
      return await fn(sessao);
    }
    throw err;
  } finally {
    agendarFechamento();
  }
};

const normalizarDispositivo = (d) => ({
  id: d.id,
  nome: d.name,
  status: d.status,
  templateId: d.productId,
  ultimoReporte: d.lastReportedAt ? new Date(d.lastReportedAt) : null,
});

export const listarDispositivosBlynk = async () =>
  comSessao(async (sessao) => {
    const orgId = sessao.orgId || Number(process.env.BLYNK_ORG_ID) || null;
    if (!orgId) {
      throw new BlynkServiceError(
        "Não descobri a organização do Blynk no login. Configure BLYNK_ORG_ID.",
        500,
      );
    }
    const lista = await sessao.pedir(COMANDO.WEB_GET_DEVICES, { orgId });
    const dispositivos = Array.isArray(lista)
      ? lista
      : lista?.devices || lista?.content || [];
    return dispositivos.map(normalizarDispositivo);
  });

// Todos os datastreams do dispositivo com o valor atual: { V10: {...}, ... }
export const lerDatastreamsBlynk = async (deviceId) =>
  comSessao(async (sessao) => {
    const lista = await sessao.pedir(COMANDO.WEB_GET_DEVICE_DATASTREAM_VALUES, {
      id: Number(deviceId),
    });
    if (!Array.isArray(lista)) {
      throw new BlynkServiceError("Resposta inesperada do Blynk ao ler o dispositivo");
    }
    const porPino = {};
    for (const ds of lista) {
      if (ds.pinType !== "VIRTUAL") continue;
      porPino[ds.pin] = {
        pino: ds.pin,
        nome: ds.label,
        tipo: ds.dataType,
        valor: ds.value ?? null,
        atualizadoEm: ds.updatedAt ? new Date(ds.updatedAt) : null,
      };
    }
    return porPino;
  });

const numero = (pinos, pino) => {
  const v = Number(pinos[pino]?.valor);
  return Number.isFinite(v) ? v : 0;
};

const fuso = "America/Sao_Paulo";
const anoMesAtual = () => {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  const [ano, mes] = partes.split("-").map(Number);
  return { ano, mes };
};

// Faturamento de um mês (ano/mês) pela trocadora:
//  - mês atual: acumulado do mês (V13/V14/V15)
//  - meses fechados do ano atual: V161..V172 (cartão/pix) e V181..V192
//    (dinheiro), que a placa atualiza todo dia de manhã
//  - dezembro do ano passado só enquanto ainda estamos em janeiro (a placa
//    só guarda o ano corrente mês a mês)
export const resumoMesBlynk = (pinos, { ano, mes }) => {
  const atual = anoMesAtual();
  let cartaoPix;
  let dinheiro;
  let total;
  let origem;

  if (ano === atual.ano && mes === atual.mes) {
    cartaoPix = numero(pinos, PINOS.cartaoPixMes);
    dinheiro = numero(pinos, PINOS.dinheiroMes);
    total = numero(pinos, PINOS.totalMes);
    origem = "mes_atual_parcial";
  } else if (
    (ano === atual.ano && mes < atual.mes) ||
    (ano === atual.ano - 1 && mes === 12 && atual.mes === 1)
  ) {
    cartaoPix = numero(pinos, PINOS.faturamentoCartaoPixMes1 + mes - 1);
    dinheiro = numero(pinos, PINOS.faturamentoDinheiroMes1 + mes - 1);
    total = numero(pinos, PINOS.faturamentoTotalMes1 + mes - 1);
    origem = "mes_fechado";
  } else {
    throw new BlynkServiceError(
      "A trocadora só guarda os meses do ano atual (e dezembro passado até o fim de janeiro).",
      400,
    );
  }

  return { ano, mes, cartaoPix, dinheiro, total: total || cartaoPix + dinheiro, origem };
};

// Os 12 meses do ano atual (Jan..Dez). Mês corrente vem do acumulado do mês;
// meses que ainda não chegaram ficam null.
export const mesesDoAnoBlynk = (pinos) => {
  const atual = anoMesAtual();
  return Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1;
    if (mes > atual.mes) return { ano: atual.ano, mes, total: null, cartaoPix: null, dinheiro: null };
    return resumoMesBlynk(pinos, { ano: atual.ano, mes });
  });
};

export const resumoAtualBlynk = (pinos) => ({
  status: pinos[PINOS.status]?.valor ?? null,
  hopperNivelPercentual: numero(pinos, PINOS.hopperNivel),
  dia: {
    cartaoPix: numero(pinos, PINOS.cartaoPixDia),
    dinheiro: numero(pinos, PINOS.dinheiroDia),
    total: numero(pinos, PINOS.totalDia),
    qtdPix: numero(pinos, PINOS.qtdPix),
    fichasLiberadas: numero(pinos, PINOS.fichasLiberadasContador),
  },
  mes: {
    cartaoPix: numero(pinos, PINOS.cartaoPixMes),
    dinheiro: numero(pinos, PINOS.dinheiroMes),
    total: numero(pinos, PINOS.totalMes),
  },
  ano: {
    cartaoPix: numero(pinos, PINOS.faturamentoCartaoPixAno),
    dinheiro: numero(pinos, PINOS.faturamentoDinheiroAno),
    total: numero(pinos, PINOS.faturamentoTotalAno),
  },
  credito: {
    atual: numero(pinos, PINOS.creditoAtual),
    mes: numero(pinos, PINOS.creditoMes),
    ultimoMes: numero(pinos, PINOS.creditoUltimoMes),
  },
  precoFicha: numero(pinos, PINOS.precoFicha) / 100,
  fichasUltimoMes: numero(pinos, PINOS.fichasUltimoMes),
  anoPassado: {
    cartaoPix: numero(pinos, PINOS.faturamentoCartaoPixAnoPassado),
    dinheiro: numero(pinos, PINOS.faturamentoDinheiroAnoPassado),
    total: numero(pinos, PINOS.faturamentoTotalAnoPassado),
  },
  atualizadoEm: pinos[PINOS.totalDia]?.atualizadoEm || null,
});

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Escreve num pino virtual, igual ao console: "<deviceId>\0vw\0<pino>\0<valor>".
// O Blynk não confirma a escrita; quem precisa ter certeza lê de volta
// (confirmarPino).
export const escreverPinoBlynk = async (deviceId, pino, valor) =>
  comSessao(async (sessao) => {
    sessao.enviarSemResposta(
      COMANDO.HARDWARE,
      `${Number(deviceId)}\0vw\0${Number(pino)}\0${valor}`,
    );
    return true;
  });

const confirmarPino = async (deviceId, pino, valor, desde) => {
  for (let tentativa = 0; tentativa < 5; tentativa += 1) {
    await esperar(700);
    const pinos = await lerDatastreamsBlynk(deviceId);
    const ds = pinos[pino];
    if (
      String(ds?.valor) === String(valor) &&
      (!ds?.atualizadoEm || ds.atualizadoEm.getTime() >= desde - 5000)
    ) {
      return true;
    }
  }
  throw new BlynkServiceError(
    `A trocadora não confirmou o valor ${valor} no V${pino}. Nada foi enviado como crédito.`,
  );
};

const apertarBotao = async (deviceId, pino) => {
  await escreverPinoBlynk(deviceId, pino, 1);
  await esperar(300);
  await escreverPinoBlynk(deviceId, pino, 0);
};

const lerPino = async (deviceId, pino) =>
  Number((await lerDatastreamsBlynk(deviceId))[pino]?.valor ?? NaN);

// Crédito remoto da trocadora, igual ao app do Blynk (gravado no app em
// 01/12/2026, Aricanduva):
//  1. liga "Editar Valores Operador" (V49 = 1)
//  2. aperta "Crédito +" (V30) até o "Credito Rem_SP" (V33) chegar ao valor
//     em REAIS (cada aperto = R$ 1; 1 ficha de R$ 3 = 3 apertos)
//  3. aperta "Enviar" (V34): a placa mostra "CRÉDITO REMOTO: Recebido",
//     solta as fichas e soma no contador (V16) e no crédito do mês (V35)
//  4. desliga a trava de novo (V49 = 0)
export const liberarFichasBlynk = async ({ deviceId, quantidade }) => {
  const qtd = Number(quantidade);
  if (!Number.isInteger(qtd) || qtd < 1) {
    throw new BlynkServiceError("Quantidade de fichas inválida.", 400);
  }

  const antes = await lerDatastreamsBlynk(deviceId);
  const precoFicha = numero(antes, PINOS.precoFicha) / 100;
  const valor = qtd * precoFicha;
  if (!(precoFicha > 0) || !Number.isInteger(valor)) {
    throw new BlynkServiceError(
      `Preço da ficha da trocadora inválido (R$ ${precoFicha}). Não enviei nada.`,
    );
  }
  if (valor > LIMITE_REAIS_POR_ENVIO) {
    throw new BlynkServiceError(
      `${qtd} fichas = R$ ${valor}; a trocadora aceita até R$ ${LIMITE_REAIS_POR_ENVIO} por envio (${Math.floor(LIMITE_REAIS_POR_ENVIO / precoFicha)} fichas).`,
      400,
    );
  }

  const inicio = Date.now();
  await escreverPinoBlynk(deviceId, PINOS.editarValoresOperador, 1);
  try {
    await confirmarPino(deviceId, PINOS.editarValoresOperador, 1, inicio);

    // Sobe (ou desce) R$ 1 por aperto, conferindo o valor a cada passo.
    let atual = await lerPino(deviceId, PINOS.creditoQuantidade);
    for (let passo = 0; atual !== valor; passo += 1) {
      if (passo > valor + 10 || !Number.isFinite(atual)) {
        throw new BlynkServiceError(
          `A trocadora não chegou em R$ ${valor} no crédito (está em R$ ${atual}). Não enviei nada.`,
        );
      }
      await apertarBotao(
        deviceId,
        atual < valor ? PINOS.creditoMais : PINOS.creditoMenos,
      );
      await esperar(500);
      atual = await lerPino(deviceId, PINOS.creditoQuantidade);
    }

    // "Enviar crédito" tem que ficar SEGURADO (no app ficou ~4 s): segura até
    // a placa mostrar "CRÉDITO REMOTO" ou zerar o Rem_SP, no mínimo 4 s e no
    // máximo 10 s, e só então solta.
    const segurouEm = Date.now();
    await escreverPinoBlynk(deviceId, PINOS.creditoEnviar, 1);
    let recebido = false;
    while (Date.now() - segurouEm < 10000) {
      await esperar(700);
      const pinos = await lerDatastreamsBlynk(deviceId);
      const lcd = String(pinos[PINOS.status]?.valor || "");
      if (
        /CR[ÉE]DITO REMOTO/i.test(lcd) ||
        numero(pinos, PINOS.creditoAtual) > 0 ||
        numero(pinos, PINOS.creditoQuantidade) === 0
      ) {
        recebido = true;
      }
      if (recebido && Date.now() - segurouEm >= 4000) break;
    }
    await escreverPinoBlynk(deviceId, PINOS.creditoEnviar, 0);
    await esperar(3000);
  } finally {
    await escreverPinoBlynk(deviceId, PINOS.editarValoresOperador, 0).catch(
      () => {},
    );
  }
  const depois = await lerDatastreamsBlynk(deviceId);
  const creditoMesSubiu =
    numero(depois, PINOS.creditoMes) - numero(antes, PINOS.creditoMes);

  return {
    deviceId: Number(deviceId),
    quantidade: qtd,
    precoFicha,
    valorReais: valor,
    confirmado: creditoMesSubiu >= valor,
    creditoAntes: numero(antes, PINOS.creditoAtual),
    creditoDepois: numero(depois, PINOS.creditoAtual),
    creditoMesAntes: numero(antes, PINOS.creditoMes),
    creditoMesDepois: numero(depois, PINOS.creditoMes),
    fichasLiberadasAntes: numero(antes, PINOS.fichasLiberadasContador),
    fichasLiberadasDepois: numero(depois, PINOS.fichasLiberadasContador),
    status: depois[PINOS.status]?.valor ?? null,
  };
};

// ---------------------------------------------------------------- estado
// A trocadora está funcionando quando o LCD (V0) diz "PRONTA: Aguardando
// Venda". Qualquer outra coisa (ou offline) = travada/com problema.
export const statusTrocadora = (pinos, dispositivo) => {
  const lcd = String(pinos[PINOS.status]?.valor ?? "").trim();
  const online = !dispositivo?.status || dispositivo.status === "ONLINE";
  return {
    lcd,
    online,
    pronta: online && /PRONTA/i.test(lcd),
    hopperNivelPercentual: numero(pinos, PINOS.hopperNivel),
    fichasLiberadasContador: numero(pinos, PINOS.fichasLiberadasContador),
    atualizadoEm: pinos[PINOS.status]?.atualizadoEm || null,
  };
};

// Pacotes vendidos na tela: preço (V80..V83, centavos) -> fichas do texto
// (V101..V104: "R$30 (10 Fichas)", " R$60 (20 Fichas)  +2 Fichas Brinde").
export const pacotesTrocadora = (pinos) => {
  const pacotes = [];
  for (let i = 0; i < 4; i += 1) {
    const preco = numero(pinos, PINOS.precoBotao1 + i) / 100;
    const texto = String(pinos[PINOS.textoBotao1 + i]?.valor ?? "");
    const base = Number(texto.match(/(\d+)\s*Fichas?(?!\s*Brinde)/i)?.[1] || 0);
    const brinde = Number(texto.match(/\+\s*(\d+)\s*Fichas?\s*Brinde/i)?.[1] || 0);
    if (preco > 0) pacotes.push({ preco, fichas: base + brinde, texto: texto.trim() });
  }
  return pacotes;
};

// Quantas fichas a trocadora solta por um valor: o pacote com esse preço ou,
// sem pacote, valor / preço da ficha.
export const fichasPorValor = (pinos, valor) => {
  const pacote = pacotesTrocadora(pinos).find((p) => Math.abs(p.preco - valor) < 0.01);
  if (pacote?.fichas) return pacote.fichas;
  const precoFicha = numero(pinos, PINOS.precoFicha) / 100;
  return precoFicha > 0 ? Math.floor(valor / precoFicha) : 0;
};

// ---------------------------------------------------------------- vendas
// "3/12 20:47:40, DEB, R$30.00, CARTÃO:**9889" / "4/12 02:45:51, PIX, R$6.00, IDENT.:**7205"
const LINHA_VENDA =
  /^\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2}),\s*([A-Z]+),\s*R\$\s*([\d.,]+),\s*(CART[ÃA]O|IDENT)\.?:\s*\**(\w+)/i;

export const lerLinhaVenda = (linha, agora = new Date()) => {
  const m = String(linha).match(LINHA_VENDA);
  if (!m) return null;
  const [, dia, mes, hh, mm, ss, tipo, valorTxt, idTipo, final] = m;
  const { ano: anoAtual, mes: mesAtual } = (() => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit" })
      .format(agora)
      .split("-")
      .map(Number);
    return { ano: p[0], mes: p[1] };
  })();
  // a placa não manda o ano: venda de dezembro lida em janeiro é do ano passado
  const ano = Number(mes) > mesAtual ? anoAtual - 1 : anoAtual;
  const p2 = (n) => String(n).padStart(2, "0");
  const data = new Date(`${ano}-${p2(mes)}-${p2(dia)}T${p2(hh)}:${mm}:${ss}-03:00`);
  return {
    quando: data.toISOString(),
    dia: `${p2(dia)}/${p2(mes)}`,
    hora: `${p2(hh)}:${mm}:${ss}`,
    tipo: tipo.toUpperCase(), // DEB, CRE, PIX
    valor: Number(valorTxt.replace(",", ".")),
    meio: /CART/i.test(idTipo) ? "cartao" : "pix",
    final: final, // cartão: 4 últimos dígitos; Pix: identificador
    linha: String(linha).trim(),
  };
};

// Pede "Últimas Vendas" como o app (aba Fat): V29 = 2 faz a placa escrever as
// vendas no Terminal (V1), uma mensagem por linha, entre "clr" e "Deslize p/
// baixo...". As linhas chegam em ~2 s pelo websocket (ler o pino depois só
// mostra a última).
export const ultimasVendasBlynk = async (deviceId) =>
  comSessao(async (sessao) => {
    const prefixo = `${Number(deviceId)}\0vw\0${PINOS.terminal}\0`;
    const linhas = [];
    let comecou = false;
    let terminou;
    const fim = new Promise((resolve) => {
      terminou = resolve;
    });
    const ouvinte = (msg) => {
      if (msg.comando !== COMANDO.HARDWARE || !msg.texto?.startsWith(prefixo)) return;
      const texto = msg.texto.slice(prefixo.length);
      if (texto === "clr") {
        comecou = true;
        linhas.length = 0;
        return;
      }
      if (!comecou) return;
      if (/Deslize p\/ baixo/i.test(texto)) return terminou();
      for (const l of texto.split(/\r?\n/)) if (l.trim()) linhas.push(l.trim());
    };
    sessao.ouvintes.add(ouvinte);
    try {
      // a placa só reage quando o valor muda: zera e pede de novo
      sessao.enviarSemResposta(COMANDO.HARDWARE, `${Number(deviceId)}\0vw\0${PINOS.tipoRelatorio}\0${0}`);
      await esperar(600);
      sessao.enviarSemResposta(COMANDO.HARDWARE, `${Number(deviceId)}\0vw\0${PINOS.tipoRelatorio}\0${2}`);
      const timeout = esperar(12000).then(() => "timeout");
      const r = await Promise.race([fim, timeout]);
      if (r === "timeout" && !linhas.length) {
        throw new BlynkServiceError("A trocadora não mandou as últimas vendas (está online?).", 504);
      }
    } finally {
      sessao.ouvintes.delete(ouvinte);
    }
    const agora = new Date();
    return linhas.map((l) => lerLinhaVenda(l, agora)).filter(Boolean);
  });

// ---------------------------------------------------------------- reiniciar
export const ALVOS_REINICIO = {
  maquina: PINOS.resetGeral,
  hopper: PINOS.resetHopper,
  noteiro: PINOS.resetNoteiro,
};

// Reiniciar como no app (ensinado pelo Gabriel em 04/12): abre o cadeado
// ("Editar Valores Operador", V49), SEGURA o "Reiniciar" até o display mostrar
// o reset (no mínimo 3 s, no máximo 10 s), solta, fecha o cadeado e espera a
// placa voltar a "PRONTA". Testado no Tatuapé (04/12, ~3 min no total):
//   "Reset geral executando..." -> "VMLynk SN-xxx | FW" -> "SETUP CONCLUÍDO!" ->
//   "RESET: Ligando noteiro(s)" -> "RESET: Ligando computador PDV" ->
//   "RESET: Inicializando PDV" (~1,5 min) -> "RESET: PDV pronto!" -> "PRONTA"
const REINICIANDO = /REINICI|RESET|SETUP|VMLynk/i;
// onLcd(texto): chamado a cada leitura do display (a tela mostra a linha do tempo).
export const reiniciarTrocadoraBlynk = async ({ deviceId, alvo = "maquina", esperarMs = 300000, onLcd = () => {} }) => {
  const pino = ALVOS_REINICIO[alvo];
  if (!pino) throw new BlynkServiceError(`Reiniciar o quê? Use: ${Object.keys(ALVOS_REINICIO).join(", ")}.`, 400);
  const antes = statusTrocadora(await lerDatastreamsBlynk(deviceId));
  let viuReiniciando = false;
  const inicioTrava = Date.now();
  await escreverPinoBlynk(deviceId, PINOS.editarValoresOperador, 1);
  try {
    await confirmarPino(deviceId, PINOS.editarValoresOperador, 1, inicioTrava);
    const segurouEm = Date.now();
    await escreverPinoBlynk(deviceId, pino, 1);
    try {
      while (Date.now() - segurouEm < 10000) {
        await esperar(700);
        const lcd = String((await lerDatastreamsBlynk(deviceId).catch(() => ({})))[PINOS.status]?.valor || "");
        if (lcd) onLcd(lcd);
        if (REINICIANDO.test(lcd)) viuReiniciando = true;
        if (viuReiniciando && Date.now() - segurouEm >= 3000) break;
      }
    } finally {
      await escreverPinoBlynk(deviceId, pino, 0).catch(() => {});
    }
  } finally {
    await escreverPinoBlynk(deviceId, PINOS.editarValoresOperador, 0).catch(() => {});
  }
  const inicio = Date.now();
  let depois = antes;
  await esperar(5000);
  while (Date.now() - inicio < esperarMs) {
    const pinos = await lerDatastreamsBlynk(deviceId).catch(() => ({}));
    depois = statusTrocadora(pinos);
    if (depois.lcd) onLcd(depois.lcd);
    if (REINICIANDO.test(depois.lcd)) viuReiniciando = true;
    if (depois.pronta && viuReiniciando) break;
    if (depois.pronta && Date.now() - inicio > 20000) break; // ja estava/voltou pronta
    await esperar(3000);
  }
  return { alvo, antes, depois, viuReiniciando, voltouPronta: depois.pronta };
};

// ---------------------------------------------------------------- ligação
// Cada trocadora do Blynk é ligada a uma MÁQUINA do sistema com categoria
// TROCADORA (uma loja pode ter duas ou mais). Quando a máquina não tem o
// dispositivo gravado (maquinas.blynk_device_id), casa pelo nome:
//   "JL Shopping Campo Limpo 2" -> base "campo limpo", número 2
//   loja "Campo Limpo - Loja 1"  -> base "campo limpo"
// Só casa sozinho quando a base é de UMA loja e o número de trocadoras do
// Blynk com essa base é igual ao de máquinas trocadoras da loja (na ordem:
// número do Blynk x código da máquina). Ex.: Taboão tem Loja 1 e Loja 2 ->
// não casa sozinho, alguém escolhe na tela.
const PALAVRAS_FORA = /\b(jl|ml|shopping|loja|trocadora|mico\s*leao|micoleao|agarra\s*mais|agarramais)\b/g;
const normalizarNome = (texto) =>
  String(texto || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(PALAVRAS_FORA, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const baseENumero = (nome) => {
  const m = normalizarNome(nome).match(/^(.*?)(?:\s+(\d+))?$/);
  return { base: (m?.[1] || "").trim(), numero: m?.[2] ? Number(m[2]) : null };
};

// maquinas: [{ id, codigo, blynkDeviceId, loja: { id, nome } }]
// Devolve { porMaquina: Map(maquinaId -> { dispositivo, vinculo }), semMaquina }
export const ligarTrocadoras = (maquinas, dispositivos) => {
  const porId = new Map(dispositivos.map((d) => [String(d.id), d]));
  const porMaquina = new Map();
  const usados = new Set();
  for (const m of maquinas) {
    if (!m.blynkDeviceId) continue;
    const d = porId.get(String(m.blynkDeviceId));
    porMaquina.set(m.id, d ? { dispositivo: d, vinculo: "cadastrado" } : { dispositivo: null, vinculo: "sumiu" });
    if (d) usados.add(String(d.id));
  }

  const grupos = new Map();
  const grupo = (base) => {
    if (!grupos.has(base)) grupos.set(base, { lojas: new Set(), maquinas: [], dispositivos: [] });
    return grupos.get(base);
  };
  for (const m of maquinas) {
    if (m.blynkDeviceId || !m.loja) continue;
    const { base } = baseENumero(m.loja.nome);
    if (!base) continue;
    grupo(base).lojas.add(m.loja.id);
    grupo(base).maquinas.push(m);
  }
  for (const d of dispositivos) {
    if (usados.has(String(d.id))) continue;
    const { base, numero } = baseENumero(d.nome);
    if (base && grupos.has(base)) grupo(base).dispositivos.push({ d, numero });
  }
  for (const g of grupos.values()) {
    if (g.lojas.size !== 1 || !g.maquinas.length || g.dispositivos.length !== g.maquinas.length) continue;
    const ds = [...g.dispositivos].sort((a, b) => (a.numero ?? 0) - (b.numero ?? 0) || a.d.nome.localeCompare(b.d.nome));
    const ms = [...g.maquinas].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }));
    ms.forEach((m, i) => {
      porMaquina.set(m.id, { dispositivo: ds[i].d, vinculo: "pelo_nome" });
      usados.add(String(ds[i].d.id));
    });
  }
  return { porMaquina, semMaquina: dispositivos.filter((d) => !usados.has(String(d.id))) };
};
