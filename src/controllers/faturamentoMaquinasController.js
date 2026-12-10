// Card "Faturamento Mensal" do Dashboard: o que as máquinas marcaram no mês,
// somando as trocadoras do Blynk e as maquininhas do Vending Pago.
// Mês atual: do dia 1 até agora. Comparação: mês passado, dias 1 até "ontem"
// inteiros + o mesmo dia até a mesma hora (quanto do dia costuma entrar até
// essa hora, pelas últimas vendas guardadas). Horário de Brasília.
import { Op } from "sequelize";
import { Loja, Maquina, VendPagoFaturamentoDia, VendPagoTerminal } from "../models/index.js";
import { faturamentoTrocadorasMesAteHoje } from "./blynkController.js";
import { fracaoDoDiaAte } from "../services/vendasMaquinas.js";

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
    anterior: {
      inicio: `${anoAnt}-${p2(mesAnt)}-01`,
      fim: `${anoAnt}-${p2(mesAnt)}-${p2(diaAnt)}`,
      ano: anoAnt,
      mes: mesAnt,
      diaInteiro: dia > ultimoDiaDoMes(anoAnt, mesAnt),
    },
  };
};

// Vending Pago (valores em centavos). Com shopping: só os terminais ligados a
// máquinas de lojas daquele shopping. fracaoUltimo: quanto do último dia conta.
const vendPagoNoPeriodo = async ({ inicio, fim }, shoppingId, fracaoUltimo = 1) => {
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
  const linhas = await VendPagoFaturamentoDia.findAll({ where, attributes: ["dia", "total"], raw: true });
  const total = linhas.reduce((s, l) => s + Number(l.total || 0) * (l.dia === fim ? fracaoUltimo : 1), 0);
  return dinheiro(total / 100);
};

// GET /api/relatorios/faturamento-maquinas?shoppingId=
export const faturamentoMaquinasMes = async (req, res) => {
  try {
    const shoppingId = req.query.shoppingId || null;
    const p = periodos();
    const agora = new Date();
    const hora = await fracaoDoDiaAte(agora);
    const fracaoUltimo = p.anterior.diaInteiro ? 1 : hora.fracao;
    const [blynk, vpAtual, vpAnterior] = await Promise.all([
      faturamentoTrocadorasMesAteHoje({ shoppingId, fracaoHoje: hora.fracao }).catch((err) => {
        console.error("[Faturamento máquinas] Blynk:", err.message);
        return { configurado: true, erro: err.message, atual: 0, anterior: 0, anteriorEstimado: false, trocadoras: 0, falhas: 0 };
      }),
      vendPagoNoPeriodo(p.atual, shoppingId),
      vendPagoNoPeriodo(p.anterior, shoppingId, fracaoUltimo),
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
      horaComparacao: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(agora),
      ritmoDoDia: {
        fracao: Number(hora.fracao.toFixed(3)),
        fonte: hora.fonte, // "vendas" (últimas vendas guardadas) ou "horario_shopping" (10h às 22h)
        vendas: hora.vendas,
      },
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
