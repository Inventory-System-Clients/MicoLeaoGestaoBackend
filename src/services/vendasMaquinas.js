// Hora do dia em que o dinheiro entra, pelas vendas com horário guardadas
// (últimas vendas do Blynk e do Vending Pago). Usado pelo card Faturamento
// Mensal para comparar o mês "até a mesma hora" do mês passado.
import { Op } from "sequelize";
import { VendaMaquina } from "../models/index.js";

const fuso = "America/Sao_Paulo";
const MIN_VENDAS = 40; // abaixo disso usa o horário de shopping
const ABRE = 10 * 60; // 10:00
const FECHA = 22 * 60; // 22:00

const minutosSP = (d) => {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: fuso, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(d)
    .split(":")
    .map(Number);
  return h * 60 + m;
};

// vendas: [{ quando: Date|ISO, valor: number, ref?: string }]
export const guardarVendas = async (fonte, maquinaId, vendas, refBase = "") => {
  const linhas = (vendas || [])
    .filter((v) => v?.quando && Number(v.valor) > 0)
    .map((v) => {
      const quando = new Date(v.quando);
      return {
        fonte,
        maquinaId: maquinaId || null,
        quando,
        valor: Number(v.valor),
        chave: `${fonte}|${maquinaId || refBase}|${quando.toISOString()}|${Number(v.valor).toFixed(2)}|${v.ref || ""}`.slice(0, 160),
      };
    })
    .filter((l) => !Number.isNaN(l.quando.getTime()));
  if (!linhas.length) return 0;
  await VendaMaquina.bulkCreate(linhas, { ignoreDuplicates: true });
  return linhas.length;
};

let cache = null; // { em, minutos: [{min, valor}] }

const carregar = async () => {
  if (cache && Date.now() - cache.em < 30 * 60 * 1000) return cache;
  const desde = new Date(Date.now() - 60 * 86400000);
  const vendas = await VendaMaquina.findAll({
    where: { quando: { [Op.gte]: desde } },
    attributes: ["quando", "valor"],
    raw: true,
  });
  cache = { em: Date.now(), minutos: vendas.map((v) => ({ min: minutosSP(new Date(v.quando)), valor: Number(v.valor) || 0 })) };
  return cache;
};

// Quanto do faturamento de um dia costuma ter entrado até a hora de "agora"
// (0 a 1). Com poucas vendas guardadas, conta o dia de shopping (10h às 22h)
// por igual.
export const fracaoDoDiaAte = async (agora = new Date()) => {
  const minAgora = minutosSP(agora);
  const { minutos } = await carregar();
  const total = minutos.reduce((s, v) => s + v.valor, 0);
  if (minutos.length >= MIN_VENDAS && total > 0) {
    const ate = minutos.filter((v) => v.min <= minAgora).reduce((s, v) => s + v.valor, 0);
    return { fracao: ate / total, fonte: "vendas", vendas: minutos.length };
  }
  const fracao = Math.min(1, Math.max(0, (minAgora - ABRE) / (FECHA - ABRE)));
  return { fracao, fonte: "horario_shopping", vendas: minutos.length };
};
