// Porta de entrada do Blynk para o resto do sistema: usa o Blynk de verdade
// (blynkService.js) ou, no teste local com BLYNK_SIMULADO=1, as trocadoras de
// mentira (blynkSimulador.js). Também guarda as leituras por alguns segundos
// para a tela (que atualiza sozinha) não abrir uma consulta por usuário.
import * as real from "./blynkService.js";
import * as simulador from "./blynkSimulador.js";

export const blynkSimulado = () => process.env.BLYNK_SIMULADO === "1";
export const blynkConfigurado = () =>
  blynkSimulado() || Boolean(process.env.BLYNK_EMAIL && process.env.BLYNK_PASSWORD);

const fonte = () => (blynkSimulado() ? simulador : real);

const CACHE_MS = 15000;
const cache = new Map();
const comCache = async (chave, fn) => {
  const guardado = cache.get(chave);
  if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado.promessa;
  const promessa = fn();
  cache.set(chave, { em: Date.now(), promessa });
  promessa.catch(() => cache.delete(chave));
  return promessa;
};
export const limparCacheBlynk = (deviceId) => {
  if (deviceId === undefined) cache.clear();
  else cache.delete(`pinos:${deviceId}`);
  cache.delete("dispositivos");
};

// `lojas` só é usado pelo simulador (cria uma trocadora por loja)
export const listarDispositivos = (lojas) =>
  comCache("dispositivos", () => fonte().listarDispositivosBlynk(lojas));
export const lerPinos = (deviceId) =>
  comCache(`pinos:${deviceId}`, () => fonte().lerDatastreamsBlynk(deviceId));
export const ultimasVendas = (deviceId) => fonte().ultimasVendasBlynk(deviceId);
export const reiniciarTrocadora = (args) => fonte().reiniciarTrocadoraBlynk(args);

export {
  ALVOS_REINICIO,
  BlynkServiceError,
  PINOS,
  ligarTrocadoras,
  baseENumero,
  fichasPorValor,
  mesesDoAnoBlynk,
  pacotesTrocadora,
  resumoAtualBlynk,
  resumoMesBlynk,
  statusTrocadora,
} from "./blynkService.js";
