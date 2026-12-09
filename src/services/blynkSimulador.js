// Trocadoras de mentira para o ambiente de teste (BLYNK_SIMULADO=1 no
// .env.teste). Mesma "cara" do blynkService.js (pinos, vendas, reinício), mas
// nada sai deste processo: nenhuma conexão com o Blynk, nenhuma máquina real.
// Os números são inventados, mas estáveis (mesmo dispositivo + mesmo dia =
// mesmo valor) e crescem ao longo do dia, para a tela parecer viva.
import { PINOS, BlynkServiceError, ALVOS_REINICIO } from "./blynkService.js";

const fuso = "America/Sao_Paulo";
const BASE_ID = 700000;

const partesHoje = (agora = new Date()) => {
  const [ano, mes, dia] = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(agora)
    .split("-")
    .map(Number);
  const [hh, mm] = new Intl.DateTimeFormat("en-GB", { timeZone: fuso, hour: "2-digit", minute: "2-digit", hour12: false })
    .format(agora)
    .split(":")
    .map(Number);
  return { ano, mes, dia, fracaoDia: (hh * 60 + mm) / 1440 };
};

// Número "aleatório" estável a partir de um texto (0..1)
const sorteio = (texto) => {
  let h = 2166136261;
  for (const c of String(texto)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 100000) / 100000;
};

// Movimento do dia (fim de semana vende mais), em reais inteiros
export const faturamentoDiaSimulado = (deviceId, ano, mes, dia) => {
  const semana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  const fimDeSemana = semana === 0 || semana === 6 ? 1.6 : 1;
  const base = 350 + sorteio(`base${deviceId}`) * 900;
  const total = Math.round(base * fimDeSemana * (0.7 + sorteio(`${deviceId}-${ano}-${mes}-${dia}`) * 0.6));
  const dinheiro = Math.round(total * (0.2 + sorteio(`d${deviceId}-${dia}`) * 0.2));
  return { total, dinheiro, cartaoPix: total - dinheiro, qtdPix: Math.round(total / 40) };
};

const diasNoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

const PRECO_FICHA_CENTAVOS = 250;
const PACOTES = [
  [1000, "R$10 (4 Fichas)"],
  [2000, "R$20 (8 Fichas) +1 Ficha Brinde"],
  [5000, "R$50 (20 Fichas) +3 Fichas Brinde"],
  [10000, "R$100 (40 Fichas) +8 Fichas Brinde"],
];

// Estado do display de cada trocadora (muda durante o reinício)
const lcdAtual = new Map();

const ds = (pino, valor, atualizadoEm = new Date()) => ({ pino, nome: `V${pino}`, tipo: "DOUBLE", valor, atualizadoEm });

const montarPinos = (deviceId) => {
  const hoje = partesHoje();
  const pinos = {};
  const por = (pino, valor) => {
    pinos[pino] = ds(pino, valor);
  };

  const dia = faturamentoDiaSimulado(deviceId, hoje.ano, hoje.mes, hoje.dia);
  const parcial = (v) => Math.round(v * Math.min(1, 0.08 + hoje.fracaoDia));
  const diaAgora = { total: parcial(dia.total), dinheiro: parcial(dia.dinheiro), cartaoPix: 0, qtdPix: parcial(dia.qtdPix) };
  diaAgora.cartaoPix = diaAgora.total - diaAgora.dinheiro;

  let mesTotal = diaAgora.total;
  let mesDinheiro = diaAgora.dinheiro;
  for (let d = 1; d < hoje.dia; d += 1) {
    const f = faturamentoDiaSimulado(deviceId, hoje.ano, hoje.mes, d);
    mesTotal += f.total;
    mesDinheiro += f.dinheiro;
  }

  por(PINOS.status, lcdAtual.get(deviceId) || "PRONTA: Aguardando Venda");
  por(PINOS.hopperNivel, Math.round(15 + sorteio(`hop${deviceId}-${hoje.dia}`) * 80 - hoje.fracaoDia * 10));
  por(PINOS.totalDia, diaAgora.total);
  por(PINOS.cartaoPixDia, diaAgora.cartaoPix);
  por(PINOS.dinheiroDia, diaAgora.dinheiro);
  por(PINOS.qtdPix, diaAgora.qtdPix);
  por(PINOS.fichasLiberadasContador, Math.round((diaAgora.total * 100) / PRECO_FICHA_CENTAVOS * 1.08));
  por(PINOS.totalMes, mesTotal);
  por(PINOS.dinheiroMes, mesDinheiro);
  por(PINOS.cartaoPixMes, mesTotal - mesDinheiro);
  por(PINOS.precoFicha, PRECO_FICHA_CENTAVOS);
  por(PINOS.creditoAtual, 0);
  por(PINOS.creditoMes, Math.round(sorteio(`cr${deviceId}`) * 40));
  por(PINOS.creditoUltimoMes, Math.round(sorteio(`crp${deviceId}`) * 60));

  let anoTotal = mesTotal;
  let anoDinheiro = mesDinheiro;
  for (let m = 1; m <= 12; m += 1) {
    let total = 0;
    let dinheiro = 0;
    if (m < hoje.mes) {
      for (let d = 1; d <= diasNoMes(hoje.ano, m); d += 1) {
        const f = faturamentoDiaSimulado(deviceId, hoje.ano, m, d);
        total += f.total;
        dinheiro += f.dinheiro;
      }
      anoTotal += total;
      anoDinheiro += dinheiro;
    }
    por(PINOS.faturamentoTotalMes1 + m - 1, total);
    por(PINOS.faturamentoDinheiroMes1 + m - 1, dinheiro);
    por(PINOS.faturamentoCartaoPixMes1 + m - 1, total - dinheiro);
  }
  por(PINOS.faturamentoTotalAno, anoTotal);
  por(PINOS.faturamentoDinheiroAno, anoDinheiro);
  por(PINOS.faturamentoCartaoPixAno, anoTotal - anoDinheiro);
  const anoPassado = Math.round(anoTotal * (12 / Math.max(1, hoje.mes)) * (0.8 + sorteio(`ap${deviceId}`) * 0.3));
  por(PINOS.faturamentoTotalAnoPassado, anoPassado);
  por(PINOS.faturamentoDinheiroAnoPassado, Math.round(anoPassado * 0.28));
  por(PINOS.faturamentoCartaoPixAnoPassado, anoPassado - Math.round(anoPassado * 0.28));
  por(PINOS.fichasUltimoMes, Math.round(sorteio(`fum${deviceId}`) * 12000 + 4000));

  PACOTES.forEach(([preco, texto], i) => {
    por(PINOS.precoBotao1 + i, preco);
    por(PINOS.textoBotao1 + i, texto);
  });
  return pinos;
};

// Uma trocadora "do Blynk" por máquina trocadora do sistema, com nomes no
// estilo da conta real ("JL Shopping Campo Limpo 1", "JL Shopping Campo
// Limpo 2"), mais uma que não é de nenhuma máquina. A última fica OFFLINE.
export const listarDispositivosBlynk = async (maquinas = []) => {
  const porLoja = new Map();
  for (const m of maquinas) porLoja.set(m.loja.id, [...(porLoja.get(m.loja.id) || []), m]);
  const nomes = [];
  for (const lista of porLoja.values()) {
    const base = String(lista[0].loja.nome).replace(/\s*-\s*Loja\s*\d+\s*$/i, "").replace(/^Shopping\s+/i, "");
    lista.forEach((m, i) => nomes.push({ chave: m.id, nome: lista.length > 1 ? `JL Shopping ${base} ${i + 1}` : `JL Shopping ${base}` }));
  }
  nomes.push({ chave: "fantasma", nome: "JL Shopping Fantasma" });
  return nomes.map((d, i) => ({
    id: BASE_ID + Math.floor(sorteio(d.chave) * 90000) + i,
    nome: d.nome,
    status: i === nomes.length - 2 && nomes.length > 2 ? "OFFLINE" : "ONLINE",
    templateId: 295728,
    ultimoReporte: new Date(Date.now() - 20e3),
  }));
};

export const lerDatastreamsBlynk = async (deviceId) => montarPinos(Number(deviceId));

export const ultimasVendasBlynk = async (deviceId) => {
  await new Promise((r) => setTimeout(r, 800));
  const vendas = [];
  let momento = Date.now();
  for (let i = 0; i < 14; i += 1) {
    momento -= Math.round((3 + sorteio(`v${deviceId}-${i}`) * 40) * 60000);
    const [preco] = PACOTES[Math.floor(sorteio(`p${deviceId}-${i}`) * 3.4)];
    const tipo = ["DEB", "CRE", "PIX"][Math.floor(sorteio(`t${deviceId}-${i}`) * 3)];
    const quando = new Date(momento);
    const dia = new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit" }).format(quando);
    const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(quando);
    const final = String(1000 + Math.floor(sorteio(`f${deviceId}-${i}`) * 8999));
    vendas.push({
      quando: quando.toISOString(),
      dia,
      hora,
      tipo,
      valor: preco / 100,
      meio: tipo === "PIX" ? "pix" : "cartao",
      final,
      linha: `${dia} ${hora}, ${tipo}, R$${(preco / 100).toFixed(2)}, ${tipo === "PIX" ? "IDENT." : "CARTÃO"}:**${final}`,
    });
  }
  return vendas;
};

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Reinício de mentira: o display passa pelas mesmas mensagens da placa real
// (Tatuapé, 04/12) em ~15 s.
export const reiniciarTrocadoraBlynk = async ({ deviceId, alvo = "maquina", onLcd = () => {} }) => {
  if (!ALVOS_REINICIO[alvo]) throw new BlynkServiceError(`Reiniciar o quê? Use: ${Object.keys(ALVOS_REINICIO).join(", ")}.`, 400);
  const id = Number(deviceId);
  const antes = { lcd: "PRONTA: Aguardando Venda", online: true, pronta: true };
  const etapas = {
    maquina: [
      "Reset geral executando...",
      "VMLynk SN-0000 | FW 4.2",
      "SETUP CONCLUÍDO!",
      "RESET: Ligando noteiro(s)",
      "RESET: Ligando computador PDV",
      "RESET: Inicializando PDV",
      "RESET: PDV pronto!",
    ],
    hopper: ["RESET: Hopper", "Hopper: testando motor", "Hopper OK"],
    noteiro: ["RESET: Noteiro(s)", "Noteiro: inicializando", "Noteiro OK"],
  }[alvo];
  for (const lcd of etapas) {
    lcdAtual.set(id, lcd);
    onLcd(lcd);
    await esperar(alvo === "maquina" ? 2200 : 1800);
  }
  lcdAtual.delete(id);
  onLcd("PRONTA: Aguardando Venda");
  const depois = { lcd: "PRONTA: Aguardando Venda", online: true, pronta: true };
  return { alvo, antes, depois, viuReiniciando: true, voltouPronta: true, simulado: true };
};
