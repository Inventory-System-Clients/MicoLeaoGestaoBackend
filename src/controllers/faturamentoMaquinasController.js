// Card "Faturamento Mensal" do Dashboard: o que as máquinas marcaram no mês,
// somando as trocadoras do Blynk e as maquininhas do Vending Pago.
// Mês atual: do dia 1 até hoje. Comparação: mês passado, do dia 1 até o
// mesmo dia (horário de Brasília).
import { Op } from "sequelize";
import { Loja, Maquina, VendPagoFaturamentoDia, VendPagoTerminal } from "../models/index.js";
import { faturamentoTrocadorasMesAteHoje } from "./blynkController.js";

const fuso = "America/Sao_Paulo";
const dataSP = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const p2 = (v) => String(v).padStart(2, "0");
const ultimoDiaDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const dinheiro = (v) => Number(Number(v || 0).toFixed(2));

const periodos = () => {
  const hoje = dataSP();
  const [ano, mes, dia] = hoje.split("-").map(Number);
  const anoAnt = mes === 1 ? ano - 1 : ano;
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const diaAnt = Math.min(dia, ultimoDiaDoMes(anoAnt, mesAnt));
  return {
    hoje,
    dia,
    atual: { inicio: `${ano}-${p2(mes)}-01`, fim: hoje },
    anterior: { inicio: `${anoAnt}-${p2(mesAnt)}-01`, fim: `${anoAnt}-${p2(mesAnt)}-${p2(diaAnt)}`, ano: anoAnt, mes: mesAnt },
  };
};

// Vending Pago (valores em centavos). Com shopping: só os terminais ligados a
// máquinas de lojas daquele shopping.
const vendPagoNoPeriodo = async ({ inicio, fim }, shoppingId) => {
  const where = { dia: { [Op.between]: [inicio, fim] } };
  if (shoppingId) {
    const terminais = await VendPagoTerminal.findAll({
      attributes: ["tid"],
      include: [
        {
          model: Maquina,
          as: "maquina",
          attributes: [],
          required: true,
          include: [{ model: Loja, as: "loja", attributes: [], required: true, where: { shoppingId } }],
        },
      ],
      raw: true,
    });
    if (!terminais.length) return 0;
    where.tid = { [Op.in]: terminais.map((t) => t.tid) };
  }
  const total = await VendPagoFaturamentoDia.sum("total", { where });
  return dinheiro(Number(total || 0) / 100);
};

// GET /api/relatorios/faturamento-maquinas?shoppingId=
export const faturamentoMaquinasMes = async (req, res) => {
  try {
    const shoppingId = req.query.shoppingId || null;
    const p = periodos();
    const [blynk, vpAtual, vpAnterior] = await Promise.all([
      faturamentoTrocadorasMesAteHoje({ shoppingId }).catch((err) => {
        console.error("[Faturamento máquinas] Blynk:", err.message);
        return { configurado: true, erro: err.message, atual: 0, anterior: 0, anteriorEstimado: false, trocadoras: 0, falhas: 0 };
      }),
      vendPagoNoPeriodo(p.atual, shoppingId),
      vendPagoNoPeriodo(p.anterior, shoppingId),
    ]);

    const atual = dinheiro(blynk.atual + vpAtual);
    const anterior = dinheiro(blynk.anterior + vpAnterior);
    const diferenca = dinheiro(atual - anterior);
    const nomeMesAnterior = new Date(Date.UTC(p.anterior.ano, p.anterior.mes - 1, 15)).toLocaleDateString("pt-BR", {
      month: "long",
      timeZone: "UTC",
    });

    res.json({
      hoje: p.hoje,
      diaComparacao: p.dia,
      nomeMesAnterior,
      periodoAtual: p.atual,
      periodoAnterior: { inicio: p.anterior.inicio, fim: p.anterior.fim },
      atual: { total: atual, blynk: blynk.atual, vendPago: vpAtual },
      anterior: { total: anterior, blynk: blynk.anterior, vendPago: vpAnterior, blynkEstimado: blynk.anteriorEstimado },
      diferenca,
      percentualVariacao: anterior > 0 ? Number(((diferenca / anterior) * 100).toFixed(1)) : null,
      blynk: {
        configurado: blynk.configurado,
        trocadoras: blynk.trocadoras,
        falhas: blynk.falhas,
        erro: blynk.erro || null,
      },
    });
  } catch (err) {
    console.error("[Faturamento máquinas]", err);
    res.status(500).json({ error: "Não foi possível calcular o faturamento das máquinas." });
  }
};
