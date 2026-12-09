import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { BlynkLeituraDiaria, LogAtividade, Loja, Shopping } from "../models/index.js";
import {
  ALVOS_REINICIO,
  BlynkServiceError,
  acharDispositivoPorNome,
  blynkConfigurado,
  blynkSimulado,
  fichasPorValor,
  lerPinos,
  limparCacheBlynk,
  listarDispositivos,
  mesesDoAnoBlynk,
  pacotesTrocadora,
  PINOS,
  reiniciarTrocadora,
  resumoAtualBlynk,
  statusTrocadora,
  ultimasVendas,
} from "../services/blynk.js";
import { faturamentoDiaSimulado } from "../services/blynkSimulador.js";

// Tela Blynk: trocadoras de ficha das lojas (faturamento, vendas, fichas e
// reinício remoto). Integração trazida do sistema Agarra Mais.

const fuso = "America/Sao_Paulo";
const dataSP = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const n = (v) => Number(v) || 0;
const p2 = (v) => String(v).padStart(2, "0");
const ultimoDiaDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

const responderErro = (res, err, contexto) => {
  console.error(`[Blynk] ${contexto}:`, err.message);
  const status = err instanceof BlynkServiceError ? err.status : 500;
  return res.status(status).json({ error: err.message || `Não foi possível ${contexto.toLowerCase()}.` });
};

const naoConfigurado = () =>
  new BlynkServiceError(
    "O Blynk ainda não está configurado no servidor (faltam BLYNK_EMAIL e BLYNK_PASSWORD no Render).",
    503,
  );

const lojasAtivas = () =>
  Loja.findAll({
    where: { ativo: true },
    attributes: ["id", "nome", "tipo", "shoppingId", "blynkDeviceId"],
    include: [{ model: Shopping, as: "shopping", attributes: ["id", "nome"], required: false }],
    order: [["nome", "ASC"]],
  });

// Liga cada loja à sua trocadora: a cadastrada na loja (blynkDeviceId) ou a
// que casa pelo nome (desde que ninguém tenha cadastrado aquela trocadora).
const vincular = (lojas, dispositivos) => {
  const cadastrados = new Set(lojas.map((l) => String(l.blynkDeviceId || "")).filter(Boolean));
  const livres = dispositivos.filter((d) => !cadastrados.has(String(d.id)));
  const porLoja = new Map();
  for (const loja of lojas) {
    if (loja.blynkDeviceId) {
      const d = dispositivos.find((x) => String(x.id) === String(loja.blynkDeviceId));
      porLoja.set(loja.id, d ? { dispositivo: d, vinculo: "cadastrado" } : { dispositivo: null, vinculo: "sumiu" });
      continue;
    }
    const d = acharDispositivoPorNome(loja.nome, livres);
    if (d) porLoja.set(loja.id, { dispositivo: d, vinculo: "pelo_nome" });
  }
  const usados = new Set([...porLoja.values()].map((v) => v.dispositivo && String(v.dispositivo.id)).filter(Boolean));
  return { porLoja, semLoja: dispositivos.filter((d) => !usados.has(String(d.id))) };
};

const resumoLoja = (loja) => ({
  id: loja.id,
  nome: loja.nome,
  tipo: loja.tipo,
  shopping: loja.shopping ? { id: loja.shopping.id, nome: loja.shopping.nome } : null,
});

// Grava (ou sobe) o dia da trocadora. O dia é o da última atualização do
// "Total do dia" (V10), não o do relógio: logo depois da meia-noite a placa
// ainda pode estar com o dia anterior.
const gravarLeitura = async (loja, deviceId, pinos) => {
  const agora = resumoAtualBlynk(pinos);
  const data = dataSP(agora.atualizadoEm || new Date());
  await sequelize.query(
    `INSERT INTO blynk_leituras_diarias
       (id, loja_id, device_id, data, total, cartao_pix, dinheiro, qtd_pix, fichas_contador, simulado, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), :lojaId, :deviceId, :data, :total, :cartaoPix, :dinheiro, :qtdPix, :fichas, :simulado, now(), now())
     ON CONFLICT (loja_id, data) DO UPDATE SET
       device_id = EXCLUDED.device_id,
       total = GREATEST(blynk_leituras_diarias.total, EXCLUDED.total),
       cartao_pix = GREATEST(blynk_leituras_diarias.cartao_pix, EXCLUDED.cartao_pix),
       dinheiro = GREATEST(blynk_leituras_diarias.dinheiro, EXCLUDED.dinheiro),
       qtd_pix = GREATEST(blynk_leituras_diarias.qtd_pix, EXCLUDED.qtd_pix),
       fichas_contador = EXCLUDED.fichas_contador,
       "updatedAt" = now()`,
    {
      replacements: {
        lojaId: loja.id,
        deviceId: String(deviceId),
        data,
        total: agora.dia.total,
        cartaoPix: agora.dia.cartaoPix,
        dinheiro: agora.dia.dinheiro,
        qtdPix: Math.round(agora.dia.qtdPix),
        fichas: Math.round(agora.dia.fichasLiberadas),
        simulado: blynkSimulado(),
      },
    },
  );
};

// Teste local: inventa os dias que faltam no período (só com BLYNK_SIMULADO=1)
const preencherHistoricoSimulado = async (itens, inicio, fim) => {
  if (!blynkSimulado()) return;
  const hoje = dataSP();
  const linhas = [];
  for (const { loja, dispositivo } of itens) {
    for (let d = new Date(`${inicio}T12:00:00Z`); dataSP(d) <= fim && dataSP(d) < hoje; d.setUTCDate(d.getUTCDate() + 1)) {
      const [a, m, dia] = d.toISOString().slice(0, 10).split("-").map(Number);
      const f = faturamentoDiaSimulado(dispositivo.id, a, m, dia);
      linhas.push({
        lojaId: loja.id,
        deviceId: String(dispositivo.id),
        data: d.toISOString().slice(0, 10),
        total: f.total,
        cartaoPix: f.cartaoPix,
        dinheiro: f.dinheiro,
        qtdPix: f.qtdPix,
        fichasContador: Math.round((f.total / 2.5) * 1.08),
        simulado: true,
      });
    }
  }
  if (linhas.length) await BlynkLeituraDiaria.bulkCreate(linhas, { ignoreDuplicates: true });
};

const lerPeriodo = (req) => {
  const hoje = dataSP();
  let inicio = String(req.query.inicio || "");
  let fim = String(req.query.fim || "");
  if (!DATA_RE.test(inicio)) inicio = `${hoje.slice(0, 8)}01`;
  if (!DATA_RE.test(fim)) fim = hoje;
  if (fim < inicio) [inicio, fim] = [fim, inicio];
  const dias = (new Date(`${fim}T00:00:00Z`) - new Date(`${inicio}T00:00:00Z`)) / 86400000;
  if (dias > 800) throw new BlynkServiceError("Período grande demais (máximo ~2 anos).", 400);
  return { inicio, fim, hoje };
};

// Faturamento da trocadora no período. Mês inteiro (ou do dia 1 até hoje no
// mês atual) vem do fechamento mensal da placa, que é exato; pedaço de mês
// vem da soma dos dias gravados pelo sistema.
const calcularPeriodo = ({ pinos, leituras, inicio, fim, hoje, precoFicha }) => {
  const [anoAtual, mesAtual] = hoje.split("-").map(Number);
  const meses = mesesDoAnoBlynk(pinos);
  const soma = { total: 0, cartaoPix: 0, dinheiro: 0 };
  const partes = [];
  let diasSemLeitura = 0;

  let [a, m] = inicio.split("-").map(Number);
  const [aFim, mFim] = fim.split("-").map(Number);
  while (a < aFim || (a === aFim && m <= mFim)) {
    const primeiro = `${a}-${p2(m)}-01`;
    const ultimo = `${a}-${p2(m)}-${p2(ultimoDiaDoMes(a, m))}`;
    const de = inicio > primeiro ? inicio : primeiro;
    const ate = fim < ultimo ? fim : ultimo;
    const ehMesAtual = a === anoAtual && m === mesAtual;
    const inteiro = de === primeiro && (ate === ultimo || (ehMesAtual && ate >= hoje));
    const temPino = (a === anoAtual && m <= mesAtual) || (a === anoAtual - 1 && m === 12 && mesAtual === 1);

    let parte;
    if (inteiro && temPino && a === anoAtual) {
      const mes = meses[m - 1];
      parte = { mes: `${a}-${p2(m)}`, fonte: "mes", total: n(mes.total), cartaoPix: n(mes.cartaoPix), dinheiro: n(mes.dinheiro) };
    } else {
      const doMes = leituras.filter((l) => l.data >= de && l.data <= ate);
      parte = {
        mes: `${a}-${p2(m)}`,
        fonte: "dias",
        total: doMes.reduce((s, l) => s + n(l.total), 0),
        cartaoPix: doMes.reduce((s, l) => s + n(l.cartaoPix), 0),
        dinheiro: doMes.reduce((s, l) => s + n(l.dinheiro), 0),
      };
      const limite = ate < hoje ? ate : hoje;
      if (de <= limite) {
        const diasNoTrecho = Math.round((new Date(`${limite}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000) + 1;
        diasSemLeitura += Math.max(0, diasNoTrecho - doMes.length);
      }
    }
    partes.push(parte);
    soma.total += parte.total;
    soma.cartaoPix += parte.cartaoPix;
    soma.dinheiro += parte.dinheiro;
    m += 1;
    if (m > 12) {
      m = 1;
      a += 1;
    }
  }

  return {
    ...soma,
    fichasAprox: precoFicha > 0 ? Math.round(soma.total / precoFicha) : null,
    partes,
    diasSemLeitura,
    dias: leituras.map((l) => ({
      data: l.data,
      total: n(l.total),
      cartaoPix: n(l.cartaoPix),
      dinheiro: n(l.dinheiro),
      qtdPix: n(l.qtdPix),
      fichasAprox: precoFicha > 0 ? Math.round(n(l.total) / precoFicha) : null,
    })),
  };
};

// Uma rodada de leitura de todas as trocadoras vinculadas (painel e job)
const lerTrocadoras = async (itens) =>
  Promise.all(
    itens.map(async ({ loja, dispositivo, vinculo }) => {
      const base = {
        loja: resumoLoja(loja),
        trocadora: dispositivo
          ? { id: dispositivo.id, nome: dispositivo.nome, status: dispositivo.status, ultimoReporte: dispositivo.ultimoReporte, vinculo }
          : null,
      };
      if (!dispositivo) return { ...base, erro: "A trocadora cadastrada na loja não aparece mais na conta do Blynk." };
      try {
        const pinos = await lerPinos(dispositivo.id);
        await gravarLeitura(loja, dispositivo.id, pinos).catch((e) => console.error("[Blynk] gravar leitura:", e.message));
        return { ...base, pinos };
      } catch (err) {
        return { ...base, erro: err.message };
      }
    }),
  );

export const registrarLeiturasBlynk = async () => {
  if (!blynkConfigurado() || blynkSimulado()) return;
  const lojas = await lojasAtivas();
  const dispositivos = await listarDispositivos(lojas);
  const { porLoja } = vincular(lojas, dispositivos);
  const itens = lojas
    .filter((l) => porLoja.get(l.id)?.dispositivo)
    .map((loja) => ({ loja, ...porLoja.get(loja.id) }));
  const lidas = await lerTrocadoras(itens);
  const falhas = lidas.filter((l) => l.erro).length;
  if (falhas) console.warn(`[Blynk] leitura automática: ${falhas} de ${lidas.length} trocadoras falharam`);
};

// Reinícios em andamento/terminados (memória do servidor): a tela acompanha
// o display da trocadora ao vivo
const reinicios = new Map();

const resolverTrocadoraDaLoja = async (lojaId) => {
  if (!blynkConfigurado()) throw naoConfigurado();
  const lojas = await lojasAtivas();
  const loja = lojas.find((l) => l.id === lojaId);
  if (!loja) throw new BlynkServiceError("Loja não encontrada (ou inativa).", 404);
  const dispositivos = await listarDispositivos(lojas);
  const { porLoja } = vincular(lojas, dispositivos);
  const v = porLoja.get(loja.id);
  if (!v?.dispositivo) throw new BlynkServiceError(`A loja ${loja.nome} não tem trocadora no Blynk.`, 404);
  return { loja, dispositivo: v.dispositivo };
};

// Shoppings e lojas que têm trocadora (para os filtros da tela)
const opcoesDosFiltros = (lojas, porLoja) => {
  const comTrocadora = lojas.filter((l) => porLoja?.get(l.id)?.dispositivo);
  const shoppings = new Map();
  for (const l of comTrocadora) if (l.shopping) shoppings.set(l.shopping.id, { id: l.shopping.id, nome: l.shopping.nome });
  return {
    shoppings: [...shoppings.values()].sort((a, b) => a.nome.localeCompare(b.nome)),
    lojas: comTrocadora.map((l) => ({ id: l.id, nome: l.nome, tipo: l.tipo, shoppingId: l.shoppingId })),
  };
};

const blynkController = {
  // GET /api/blynk/painel?shoppingId=&lojaId=&inicio=AAAA-MM-DD&fim=AAAA-MM-DD
  async painel(req, res) {
    try {
      const { inicio, fim, hoje } = lerPeriodo(req);
      const todas = await lojasAtivas();
      const filtradas = todas.filter(
        (l) =>
          (!req.query.shoppingId || l.shoppingId === req.query.shoppingId) &&
          (!req.query.lojaId || l.id === req.query.lojaId),
      );

      if (!blynkConfigurado()) {
        return res.json({
          configurado: false,
          simulado: false,
          periodo: { inicio, fim, hoje },
          trocadoras: [],
          lojasSemTrocadora: filtradas.map(resumoLoja),
          dispositivosSemLoja: [],
          opcoes: opcoesDosFiltros([], null),
        });
      }

      const dispositivos = await listarDispositivos(todas);
      const { porLoja, semLoja } = vincular(todas, dispositivos);
      const itens = filtradas
        .filter((l) => porLoja.has(l.id))
        .map((loja) => ({ loja, ...porLoja.get(loja.id) }));

      await preencherHistoricoSimulado(itens.filter((i) => i.dispositivo), inicio, fim);
      const lidas = await lerTrocadoras(itens);

      const leituras = itens.length
        ? await BlynkLeituraDiaria.findAll({
            where: { lojaId: { [Op.in]: itens.map((i) => i.loja.id) }, data: { [Op.between]: [inicio, fim] } },
            order: [["data", "ASC"]],
            raw: true,
          })
        : [];

      const trocadoras = lidas.map(({ pinos, ...item }) => {
        if (!pinos) return item;
        const agora = resumoAtualBlynk(pinos);
        return {
          ...item,
          estado: statusTrocadora(pinos, item.trocadora),
          agora,
          meses: mesesDoAnoBlynk(pinos),
          pacotes: pacotesTrocadora(pinos),
          precoFicha: agora.precoFicha,
          periodo: calcularPeriodo({
            pinos,
            leituras: leituras.filter((l) => l.lojaId === item.loja.id),
            inicio,
            fim,
            hoje,
            precoFicha: agora.precoFicha,
          }),
          reinicio: reinicios.get(item.loja.id)?.emAndamento ? { emAndamento: true } : null,
        };
      });

      return res.json({
        configurado: true,
        simulado: blynkSimulado(),
        periodo: { inicio, fim, hoje },
        trocadoras,
        lojasSemTrocadora: filtradas.filter((l) => !porLoja.has(l.id)).map(resumoLoja),
        dispositivosSemLoja: semLoja.map((d) => ({ id: d.id, nome: d.nome, status: d.status })),
        opcoes: opcoesDosFiltros(todas, porLoja),
        lidoEm: new Date(),
      });
    } catch (err) {
      return responderErro(res, err, "Montar o painel do Blynk");
    }
  },

  // GET /api/blynk/lojas/:lojaId/ultimas-vendas: o mesmo que "i > Fat >
  // Últimas Vendas" no app, com quantas fichas cada venda soltou
  async ultimasVendas(req, res) {
    try {
      const { loja, dispositivo } = await resolverTrocadoraDaLoja(req.params.lojaId);
      const pinos = await lerPinos(dispositivo.id);
      const vendas = dispositivo.status && dispositivo.status !== "ONLINE" ? [] : await ultimasVendas(dispositivo.id);
      return res.json({
        loja: resumoLoja(loja),
        offline: Boolean(dispositivo.status && dispositivo.status !== "ONLINE"),
        precoFicha: Number(pinos[PINOS.precoFicha]?.valor ?? 0) / 100,
        pacotes: pacotesTrocadora(pinos),
        vendas: vendas.map((v) => ({ ...v, fichas: fichasPorValor(pinos, v.valor) })),
      });
    } catch (err) {
      return responderErro(res, err, "Ler as últimas vendas da trocadora");
    }
  },

  // PUT /api/blynk/lojas/:lojaId/trocadora { deviceId } (null = volta a casar pelo nome)
  async vincularTrocadora(req, res) {
    try {
      if (!blynkConfigurado()) throw naoConfigurado();
      const loja = await Loja.findByPk(req.params.lojaId);
      if (!loja) return res.status(404).json({ error: "Loja não encontrada." });
      const deviceId = req.body?.deviceId;
      if (deviceId === null || deviceId === undefined || deviceId === "") {
        await loja.update({ blynkDeviceId: null });
        limparCacheBlynk();
        return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: null });
      }
      const dispositivos = await listarDispositivos(await lojasAtivas());
      const dispositivo = dispositivos.find((d) => String(d.id) === String(deviceId));
      if (!dispositivo) return res.status(404).json({ error: "Essa trocadora não está na conta do Blynk." });
      await loja.update({ blynkDeviceId: String(dispositivo.id) });
      limparCacheBlynk();
      return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo });
    } catch (err) {
      return responderErro(res, err, "Vincular a trocadora");
    }
  },

  // POST /api/blynk/lojas/:lojaId/reiniciar { alvo: maquina|hopper|noteiro, motivo, confirmado: true }
  // Começa o reinício e responde na hora; a tela acompanha em GET .../reinicio.
  async reiniciar(req, res) {
    try {
      const alvo = String(req.body?.alvo || "").toLowerCase();
      if (!ALVOS_REINICIO[alvo]) {
        return res.status(400).json({ error: `Escolha o que reiniciar: ${Object.keys(ALVOS_REINICIO).join(", ")}.` });
      }
      if (req.body?.confirmado !== true) {
        return res.status(400).json({ error: "Confirme o reinício na tela antes de enviar." });
      }
      const motivo = String(req.body?.motivo || "").trim().slice(0, 500) || null;
      const { loja, dispositivo } = await resolverTrocadoraDaLoja(req.params.lojaId);
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res.status(409).json({ error: `A trocadora da loja ${loja.nome} está ${dispositivo.status}. Não dá para reiniciar remoto.` });
      }
      if (reinicios.get(loja.id)?.emAndamento) {
        return res.status(409).json({ error: "Já tem um reinício em andamento nessa trocadora. Espere terminar." });
      }

      const estado = {
        lojaId: loja.id,
        loja: loja.nome,
        alvo,
        emAndamento: true,
        inicio: new Date(),
        fim: null,
        por: req.usuario?.nome || null,
        simulado: blynkSimulado(),
        linhaDoTempo: [],
        resultado: null,
        erro: null,
      };
      reinicios.set(loja.id, estado);
      const onLcd = (lcd) => {
        const ultima = estado.linhaDoTempo[estado.linhaDoTempo.length - 1];
        if (ultima?.lcd !== lcd) estado.linhaDoTempo.push({ lcd, em: new Date() });
      };

      reiniciarTrocadora({ deviceId: dispositivo.id, alvo, onLcd })
        .then((resultado) => {
          estado.resultado = resultado;
        })
        .catch((err) => {
          estado.erro = err.message;
        })
        .finally(() => {
          estado.emAndamento = false;
          estado.fim = new Date();
          limparCacheBlynk(dispositivo.id);
          LogAtividade.create({
            usuarioId: req.usuario.id,
            acao: "BLYNK_REINICIAR",
            entidade: "Loja",
            entidadeId: loja.id,
            detalhes: {
              loja: loja.nome,
              trocadora: dispositivo.nome,
              deviceId: dispositivo.id,
              alvo,
              motivo,
              simulado: estado.simulado,
              erro: estado.erro,
              voltouPronta: estado.resultado?.voltouPronta ?? null,
              linhaDoTempo: estado.linhaDoTempo,
            },
            ipAddress: req.ip,
            userAgent: req.get("user-agent"),
          }).catch((e) => console.error("[Blynk] Erro ao gravar log:", e.message));
        });

      return res.status(202).json(estado);
    } catch (err) {
      return responderErro(res, err, "Reiniciar a trocadora");
    }
  },

  // GET /api/blynk/lojas/:lojaId/reinicio: como está o último reinício
  async statusReinicio(req, res) {
    return res.json(reinicios.get(req.params.lojaId) || null);
  },
};

export default blynkController;
