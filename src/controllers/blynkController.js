import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { BlynkLeituraDiaria, LogAtividade, Loja, Maquina, Shopping } from "../models/index.js";
import {
  ALVOS_REINICIO,
  BlynkServiceError,
  blynkConfigurado,
  blynkSimulado,
  fichasPorValor,
  lerPinos,
  ligarTrocadoras,
  limparCacheBlynk,
  listarDispositivos,
  mesesDoAnoBlynk,
  pacotesTrocadora,
  PINOS,
  reiniciarTrocadora,
  resumoAtualBlynk,
  resumoMesBlynk,
  statusTrocadora,
  ultimasVendas,
} from "../services/blynk.js";
import { faturamentoDiaSimulado } from "../services/blynkSimulador.js";
import { guardarVendas } from "../services/vendasMaquinas.js";

// Tela Blynk: trocadoras de ficha (faturamento, vendas, fichas e reinício
// remoto). Integração trazida do sistema Agarra Mais. Cada trocadora do
// Blynk fica ligada a uma MÁQUINA do sistema com categoria TROCADORA (uma
// loja pode ter duas ou mais), ver ligarTrocadoras em services/blynkService.js.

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

// Máquinas trocadoras ativas que estão numa loja ativa
const trocadorasDoSistema = () =>
  Maquina.findAll({
    where: { ativo: true, categoriaGeradora: "TROCADORA", lojaId: { [Op.ne]: null } },
    attributes: ["id", "codigo", "nome", "lojaId", "blynkDeviceId"],
    include: [
      {
        model: Loja,
        as: "loja",
        attributes: ["id", "nome", "tipo", "shoppingId"],
        where: { ativo: true },
        include: [{ model: Shopping, as: "shopping", attributes: ["id", "nome"], required: false }],
      },
    ],
    order: [["codigo", "ASC"]],
  });

const resumoLoja = (loja) => ({
  id: loja.id,
  nome: loja.nome,
  tipo: loja.tipo,
  shopping: loja.shopping ? { id: loja.shopping.id, nome: loja.shopping.nome } : null,
});
const resumoMaquina = (m) => ({ id: m.id, codigo: m.codigo, nome: m.nome });

// Para o simulador: uma trocadora "do Blynk" por máquina trocadora
const paraSimulador = (maquinas) =>
  maquinas.map((m) => ({ id: m.id, codigo: m.codigo, loja: { id: m.loja.id, nome: m.loja.nome } }));

const carregarLigacoes = async () => {
  const maquinas = await trocadorasDoSistema();
  const dispositivos = await listarDispositivos(paraSimulador(maquinas));
  const { porMaquina, semMaquina } = ligarTrocadoras(maquinas, dispositivos);
  return { maquinas, dispositivos, porMaquina, semMaquina };
};

// Para o alerta de WhatsApp (services/whatsappAlertas.js): cada trocadora do
// Blynk, online ou não, com a loja ligada no nome. null = Blynk não configurado.
export const trocadorasParaAlerta = async () => {
  if (!blynkConfigurado()) return null;
  const { maquinas, dispositivos, porMaquina } = await carregarLigacoes();
  const lojaDe = new Map();
  const maquinaDe = new Map();
  for (const m of maquinas) {
    const d = porMaquina.get(m.id)?.dispositivo;
    if (d) {
      lojaDe.set(String(d.id), `${m.loja.nome} · ${m.codigo}`);
      maquinaDe.set(String(d.id), m);
    }
  }
  return dispositivos.map((d) => ({
    maquinaId: maquinaDe.get(String(d.id))?.id || null,
    lojaId: maquinaDe.get(String(d.id))?.lojaId || null,
    chave: `blynk:${d.id}`,
    nome: lojaDe.has(String(d.id)) ? `Trocadora ${d.nome} (${lojaDe.get(String(d.id))})` : `Trocadora ${d.nome}`,
    online: !d.status || d.status === "ONLINE",
  }));
};

// Grava (ou sobe) o dia da trocadora. O dia é o da última atualização do
// "Total do dia" (V10), não o do relógio: logo depois da meia-noite a placa
// ainda pode estar com o dia anterior.
const gravarLeitura = async (maquina, deviceId, pinos) => {
  const agora = resumoAtualBlynk(pinos);
  const data = dataSP(agora.atualizadoEm || new Date());
  await sequelize.query(
    `INSERT INTO blynk_leituras_diarias
       (id, loja_id, maquina_id, device_id, data, total, cartao_pix, dinheiro, qtd_pix, fichas_contador, simulado, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), :lojaId, :maquinaId, :deviceId, :data, :total, :cartaoPix, :dinheiro, :qtdPix, :fichas, :simulado, now(), now())
     ON CONFLICT (device_id, data) DO UPDATE SET
       loja_id = EXCLUDED.loja_id,
       maquina_id = EXCLUDED.maquina_id,
       total = GREATEST(blynk_leituras_diarias.total, EXCLUDED.total),
       cartao_pix = GREATEST(blynk_leituras_diarias.cartao_pix, EXCLUDED.cartao_pix),
       dinheiro = GREATEST(blynk_leituras_diarias.dinheiro, EXCLUDED.dinheiro),
       qtd_pix = GREATEST(blynk_leituras_diarias.qtd_pix, EXCLUDED.qtd_pix),
       fichas_contador = EXCLUDED.fichas_contador,
       "updatedAt" = now()`,
    {
      replacements: {
        lojaId: maquina.loja.id,
        maquinaId: maquina.id,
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
  for (const { maquina, dispositivo } of itens) {
    for (let d = new Date(`${inicio}T12:00:00Z`); dataSP(d) <= fim && dataSP(d) < hoje; d.setUTCDate(d.getUTCDate() + 1)) {
      const [a, m, dia] = d.toISOString().slice(0, 10).split("-").map(Number);
      const f = faturamentoDiaSimulado(dispositivo.id, a, m, dia);
      linhas.push({
        lojaId: maquina.loja.id,
        maquinaId: maquina.id,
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
      fichasAprox: precoFicha > 0 ? Math.round(n(l.total) / precoFicha) : null,
    })),
  };
};

// Uma rodada de leitura das trocadoras ligadas (painel e job)
const lerTrocadoras = async (itens) =>
  Promise.all(
    itens.map(async ({ maquina, dispositivo, vinculo }) => {
      const base = {
        id: maquina.id,
        maquina: resumoMaquina(maquina),
        loja: resumoLoja(maquina.loja),
        trocadora: dispositivo
          ? { id: dispositivo.id, nome: dispositivo.nome, status: dispositivo.status, ultimoReporte: dispositivo.ultimoReporte, vinculo }
          : null,
      };
      if (!dispositivo) return { ...base, erro: "A trocadora do Blynk gravada nesta máquina não aparece mais na conta do Blynk." };
      try {
        const pinos = await lerPinos(dispositivo.id);
        await gravarLeitura(maquina, dispositivo.id, pinos).catch((e) => console.error("[Blynk] gravar leitura:", e.message));
        return { ...base, pinos };
      } catch (err) {
        return { ...base, erro: err.message };
      }
    }),
  );

const itensLigados = (maquinas, porMaquina) =>
  maquinas.filter((m) => porMaquina.has(m.id)).map((maquina) => ({ maquina, ...porMaquina.get(maquina.id) }));

export const registrarLeiturasBlynk = async () => {
  if (!blynkConfigurado() || blynkSimulado()) return;
  const { maquinas, porMaquina } = await carregarLigacoes();
  const lidas = await lerTrocadoras(itensLigados(maquinas, porMaquina).filter((i) => i.dispositivo));
  const falhas = lidas.filter((l) => l.erro).length;
  if (falhas) console.warn(`[Blynk] leitura automática: ${falhas} de ${lidas.length} trocadoras falharam`);
  // Uma vez por hora: guarda as últimas vendas (com horário) de cada trocadora
  if (Date.now() - ultimaColetaVendas >= 55 * 60 * 1000) {
    ultimaColetaVendas = Date.now();
    for (const l of lidas) {
      if (!l.pinos || !l.trocadora || (l.trocadora.status && l.trocadora.status !== "ONLINE")) continue;
      try {
        const vendas = await ultimasVendas(l.trocadora.id);
        await guardarVendas("BLYNK", l.id, vendas.map((v) => ({ quando: v.quando, valor: v.valor, ref: v.final })));
      } catch (e) {
        console.warn(`[Blynk] últimas vendas de ${l.maquina?.codigo}:`, e.message);
      }
    }
  }
};
let ultimaColetaVendas = 0;

// Reinícios em andamento/terminados por máquina (memória do servidor): a
// tela acompanha o display da trocadora ao vivo
const reinicios = new Map();

const resolverTrocadora = async (maquinaId) => {
  if (!blynkConfigurado()) throw naoConfigurado();
  const { maquinas, porMaquina } = await carregarLigacoes();
  const maquina = maquinas.find((m) => m.id === maquinaId);
  if (!maquina) throw new BlynkServiceError("Máquina trocadora não encontrada (ou inativa).", 404);
  const v = porMaquina.get(maquina.id);
  if (!v?.dispositivo) {
    throw new BlynkServiceError(
      `A trocadora ${maquina.codigo} (${maquina.loja.nome}) não está ligada a nenhuma trocadora do Blynk.`,
      404,
    );
  }
  return { maquina, dispositivo: v.dispositivo };
};

// Shoppings e lojas que têm trocadora ligada (para os filtros da tela)
const opcoesDosFiltros = (maquinas, porMaquina) => {
  const lojas = new Map();
  const shoppings = new Map();
  for (const m of maquinas) {
    if (!porMaquina.get(m.id)?.dispositivo) continue;
    lojas.set(m.loja.id, { id: m.loja.id, nome: m.loja.nome, tipo: m.loja.tipo, shoppingId: m.loja.shoppingId });
    if (m.loja.shopping) shoppings.set(m.loja.shopping.id, { id: m.loja.shopping.id, nome: m.loja.shopping.nome });
  }
  const porNome = (a, b) => a.nome.localeCompare(b.nome);
  return { shoppings: [...shoppings.values()].sort(porNome), lojas: [...lojas.values()].sort(porNome) };
};

const blynkController = {
  // GET /api/blynk/painel?shoppingId=&lojaId=&inicio=AAAA-MM-DD&fim=AAAA-MM-DD
  async painel(req, res) {
    try {
      const { inicio, fim, hoje } = lerPeriodo(req);

      if (!blynkConfigurado()) {
        return res.json({
          configurado: false,
          simulado: false,
          periodo: { inicio, fim, hoje },
          trocadoras: [],
          maquinasSemTrocadora: [],
          dispositivosSemMaquina: [],
          opcoes: { shoppings: [], lojas: [] },
        });
      }

      const { maquinas, porMaquina, semMaquina } = await carregarLigacoes();
      const filtradas = maquinas.filter(
        (m) =>
          (!req.query.shoppingId || m.loja.shoppingId === req.query.shoppingId) &&
          (!req.query.lojaId || m.loja.id === req.query.lojaId),
      );
      const itens = itensLigados(filtradas, porMaquina);

      await preencherHistoricoSimulado(itens.filter((i) => i.dispositivo), inicio, fim);
      const lidas = await lerTrocadoras(itens);

      const devices = itens.filter((i) => i.dispositivo).map((i) => String(i.dispositivo.id));
      const leituras = devices.length
        ? await BlynkLeituraDiaria.findAll({
            where: { deviceId: { [Op.in]: devices }, data: { [Op.between]: [inicio, fim] } },
            order: [["data", "ASC"]],
            raw: true,
          })
        : [];

      // Quantas trocadoras cada loja tem (a tela mostra o código quando são várias)
      const porLoja = new Map();
      for (const m of maquinas) porLoja.set(m.loja.id, (porLoja.get(m.loja.id) || 0) + 1);

      const trocadoras = lidas.map(({ pinos, ...item }) => {
        const extra = {
          trocadorasNaLoja: porLoja.get(item.loja.id) || 1,
          reinicio: reinicios.get(item.id)?.emAndamento ? { emAndamento: true } : null,
        };
        if (!pinos) return { ...item, ...extra };
        const agora = resumoAtualBlynk(pinos);
        return {
          ...item,
          ...extra,
          estado: statusTrocadora(pinos, item.trocadora),
          agora,
          meses: mesesDoAnoBlynk(pinos),
          pacotes: pacotesTrocadora(pinos),
          precoFicha: agora.precoFicha,
          periodo: calcularPeriodo({
            pinos,
            leituras: leituras.filter((l) => l.deviceId === String(item.trocadora.id)),
            inicio,
            fim,
            hoje,
            precoFicha: agora.precoFicha,
          }),
        };
      });

      return res.json({
        configurado: true,
        simulado: blynkSimulado(),
        periodo: { inicio, fim, hoje },
        trocadoras,
        maquinasSemTrocadora: filtradas
          .filter((m) => !porMaquina.get(m.id)?.dispositivo)
          .map((m) => ({ maquina: resumoMaquina(m), loja: resumoLoja(m.loja) })),
        dispositivosSemMaquina: semMaquina.map((d) => ({ id: d.id, nome: d.nome, status: d.status })),
        // Todas as trocadoras do Blynk (para trocar a ligação de uma máquina)
        dispositivos: (await listarDispositivos(paraSimulador(maquinas))).map((d) => ({ id: d.id, nome: d.nome, status: d.status })),
        opcoes: opcoesDosFiltros(maquinas, porMaquina),
        lidoEm: new Date(),
      });
    } catch (err) {
      return responderErro(res, err, "Montar o painel do Blynk");
    }
  },

  // GET /api/blynk/maquinas/:maquinaId/ultimas-vendas: o mesmo que "i > Fat >
  // Últimas Vendas" no app, com quantas fichas cada venda soltou
  async ultimasVendas(req, res) {
    try {
      const { maquina, dispositivo } = await resolverTrocadora(req.params.maquinaId);
      const pinos = await lerPinos(dispositivo.id);
      const offline = Boolean(dispositivo.status && dispositivo.status !== "ONLINE");
      const vendas = offline ? [] : await ultimasVendas(dispositivo.id);
      guardarVendas("BLYNK", maquina.id, vendas.map((v) => ({ quando: v.quando, valor: v.valor, ref: v.final }))).catch((e) =>
        console.error("[Blynk] guardar vendas:", e.message),
      );
      return res.json({
        maquina: resumoMaquina(maquina),
        loja: resumoLoja(maquina.loja),
        offline,
        precoFicha: Number(pinos[PINOS.precoFicha]?.valor ?? 0) / 100,
        pacotes: pacotesTrocadora(pinos),
        vendas: vendas.map((v) => ({ ...v, fichas: fichasPorValor(pinos, v.valor) })),
      });
    } catch (err) {
      return responderErro(res, err, "Ler as últimas vendas da trocadora");
    }
  },

  // PUT /api/blynk/maquinas/:maquinaId/trocadora { deviceId } (null = volta a casar pelo nome)
  // Uma trocadora do Blynk fica em uma máquina só: sai de onde estava.
  async ligarTrocadora(req, res) {
    try {
      if (!blynkConfigurado()) throw naoConfigurado();
      const maquina = await Maquina.findByPk(req.params.maquinaId, {
        include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
      });
      if (!maquina || maquina.categoriaGeradora !== "TROCADORA") {
        return res.status(404).json({ error: "Máquina trocadora não encontrada." });
      }
      const deviceId = req.body?.deviceId;
      if (deviceId === null || deviceId === undefined || deviceId === "") {
        await maquina.update({ blynkDeviceId: null });
        limparCacheBlynk();
        return res.json({ maquina: resumoMaquina(maquina), trocadora: null });
      }
      const { dispositivos } = await carregarLigacoes();
      const dispositivo = dispositivos.find((d) => String(d.id) === String(deviceId));
      if (!dispositivo) return res.status(404).json({ error: "Essa trocadora não está na conta do Blynk." });
      await Maquina.update(
        { blynkDeviceId: null },
        { where: { blynkDeviceId: String(dispositivo.id), id: { [Op.ne]: maquina.id } } },
      );
      await maquina.update({ blynkDeviceId: String(dispositivo.id) });
      limparCacheBlynk();
      LogAtividade.create({
        usuarioId: req.usuario.id,
        acao: "BLYNK_LIGAR_TROCADORA",
        entidade: "Maquina",
        entidadeId: maquina.id,
        detalhes: { maquina: maquina.codigo, loja: maquina.loja?.nome, deviceId: dispositivo.id, nomeNoBlynk: dispositivo.nome },
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      }).catch((e) => console.error("[Blynk] Erro ao gravar log:", e.message));
      return res.json({ maquina: resumoMaquina(maquina), trocadora: dispositivo });
    } catch (err) {
      return responderErro(res, err, "Ligar a trocadora");
    }
  },

  // POST /api/blynk/maquinas/:maquinaId/reiniciar { alvo: maquina|hopper|noteiro, motivo, confirmado: true }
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
      const { maquina, dispositivo } = await resolverTrocadora(req.params.maquinaId);
      const rotulo = `${maquina.loja.nome} (trocadora ${maquina.codigo})`;
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res
          .status(409)
          .json({ error: `A trocadora ${rotulo} está ${dispositivo.status} no Blynk. Não dá para reiniciar remoto.` });
      }
      if (reinicios.get(maquina.id)?.emAndamento) {
        return res.status(409).json({ error: "Já tem um reinício em andamento nessa trocadora. Espere terminar." });
      }

      const estado = {
        maquinaId: maquina.id,
        loja: maquina.loja.nome,
        maquina: maquina.codigo,
        nomeNoBlynk: dispositivo.nome,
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
      reinicios.set(maquina.id, estado);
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
            entidade: "Maquina",
            entidadeId: maquina.id,
            detalhes: {
              loja: maquina.loja.nome,
              maquina: maquina.codigo,
              nomeNoBlynk: dispositivo.nome,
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

  // GET /api/blynk/maquinas/:maquinaId/reinicio: como está o último reinício
  async statusReinicio(req, res) {
    return res.json(reinicios.get(req.params.maquinaId) || null);
  },
};

export default blynkController;

// Registrar Dinheiro: faturamento de uma máquina trocadora no período
// (dias inteiros, AAAA-MM-DD). null quando a máquina não tem trocadora do
// Blynk ligada ou o Blynk não está configurado.
export const faturamentoTrocadoraNoPeriodo = async (maquinaId, inicio, fim) => {
  if (!blynkConfigurado()) return null;
  const { maquinas, porMaquina } = await carregarLigacoes();
  const maquina = maquinas.find((m) => m.id === maquinaId);
  const dispositivo = maquina && porMaquina.get(maquina.id)?.dispositivo;
  if (!dispositivo) return null;
  const hoje = dataSP();
  await preencherHistoricoSimulado([{ maquina, dispositivo }], inicio, fim);
  const pinos = await lerPinos(dispositivo.id);
  await gravarLeitura(maquina, dispositivo.id, pinos).catch(() => {});
  const leituras = await BlynkLeituraDiaria.findAll({
    where: { deviceId: String(dispositivo.id), data: { [Op.between]: [inicio, fim] } },
    order: [["data", "ASC"]],
    raw: true,
  });
  const agora = resumoAtualBlynk(pinos);
  const periodo = calcularPeriodo({ pinos, leituras, inicio, fim: fim > hoje ? hoje : fim, hoje, precoFicha: agora.precoFicha });
  // Fichas soltas no período. A placa só guarda o total do mês passado
  // (V26, exato). Fora isso, estima pelo valor vendido / preço da ficha,
  // corrigido pelo bônus dos combos que a própria trocadora deu no mês passado.
  const [anoHoje, mesHoje] = hoje.split("-").map(Number);
  const mesPassado = new Date(Date.UTC(anoHoje, mesHoje - 2, 1));
  const aMP = mesPassado.getUTCFullYear();
  const mMP = mesPassado.getUTCMonth() + 1;
  const inicioMP = `${aMP}-${p2(mMP)}-01`;
  const fimMP = `${aMP}-${p2(mMP)}-${p2(ultimoDiaDoMes(aMP, mMP))}`;
  const fichasMesPassado = n(agora.fichasUltimoMes);
  const totalMesPassado = aMP === anoHoje ? n(mesesDoAnoBlynk(pinos)[mMP - 1]?.total) : 0;
  const fator =
    fichasMesPassado > 0 && totalMesPassado > 0 && agora.precoFicha > 0
      ? fichasMesPassado / (totalMesPassado / agora.precoFicha)
      : 1;
  const fichas =
    inicio === inicioMP && fim === fimMP && fichasMesPassado > 0
      ? { quantidade: Math.round(fichasMesPassado), exato: true }
      : {
          quantidade: agora.precoFicha > 0 ? Math.round((periodo.total / agora.precoFicha) * fator) : null,
          exato: false,
          bonusCombos: Number(((fator - 1) * 100).toFixed(1)),
        };

  return {
    nomeNoBlynk: dispositivo.nome,
    status: dispositivo.status,
    fichas,
    dinheiro: Number(periodo.dinheiro.toFixed(2)),
    cartaoPix: Number(periodo.cartaoPix.toFixed(2)),
    total: Number(periodo.total.toFixed(2)),
    diasSemLeitura: periodo.diasSemLeitura,
  };
};

// Dashboard (card Faturamento Mensal): soma das trocadoras do Blynk no mês
// atual até agora e no mesmo trecho do mês passado: dias 1 até ontem inteiros
// + o mesmo dia até a mesma hora (fracaoHoje = quanto do dia costuma ter
// entrado até agora, pelas últimas vendas). O mês atual vem do acumulado da
// placa (exato). Trocadora sem os dias do mês passado gravados usa o mês
// fechado da placa proporcional (estimado = true).
export const faturamentoTrocadorasMesAteHoje = async ({ shoppingId, fracaoHoje = 1 } = {}) => {
  const vazio = { configurado: false, atual: 0, anterior: 0, anteriorEstimado: false, trocadoras: 0, falhas: 0 };
  if (!blynkConfigurado()) return vazio;
  const hoje = dataSP();
  const [ano, mes, dia] = hoje.split("-").map(Number);
  const anoAnt = mes === 1 ? ano - 1 : ano;
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const diasMesAnt = ultimoDiaDoMes(anoAnt, mesAnt);
  const diaAnt = Math.min(dia, diasMesAnt);
  // mês passado mais curto (ex.: 31/03 x fevereiro): o último dia entra inteiro
  const fracaoUltimo = dia > diasMesAnt ? 1 : fracaoHoje;
  const inicioAtual = `${ano}-${p2(mes)}-01`;
  const inicioAnt = `${anoAnt}-${p2(mesAnt)}-01`;
  const fimAnt = `${anoAnt}-${p2(mesAnt)}-${p2(diaAnt)}`;
  const ultimoAnt = fimAnt;

  const { maquinas, porMaquina } = await carregarLigacoes();
  const filtradas = maquinas.filter((m) => !shoppingId || m.loja.shoppingId === shoppingId);
  const itens = itensLigados(filtradas, porMaquina).filter((i) => i.dispositivo);
  await preencherHistoricoSimulado(itens, inicioAnt, hoje);
  const lidas = await lerTrocadoras(itens);

  const devices = itens.map((i) => String(i.dispositivo.id));
  const leituras = devices.length
    ? await BlynkLeituraDiaria.findAll({
        where: { deviceId: { [Op.in]: devices }, data: { [Op.between]: [inicioAnt, fimAnt] } },
        raw: true,
      })
    : [];

  let atual = 0;
  let anterior = 0;
  let anteriorEstimado = false;
  let falhas = 0;
  for (const l of lidas) {
    if (!l.pinos) {
      falhas += 1;
      continue;
    }
    const agora = resumoAtualBlynk(l.pinos);
    atual += calcularPeriodo({ pinos: l.pinos, leituras: [], inicio: inicioAtual, fim: hoje, hoje, precoFicha: agora.precoFicha }).total;

    const doDevice = leituras.filter((x) => x.deviceId === String(l.trocadora.id));
    if (doDevice.length >= diaAnt) {
      for (const x of doDevice) anterior += x.data === ultimoAnt ? n(x.total) * fracaoUltimo : n(x.total);
    } else {
      // sem os dias do mês passado: mês fechado da placa, proporcional
      let fechado = 0;
      try {
        fechado = n(resumoMesBlynk(l.pinos, { ano: anoAnt, mes: mesAnt }).total);
      } catch {
        fechado = 0;
      }
      anterior += (fechado * (diaAnt - 1 + fracaoUltimo)) / diasMesAnt;
      anteriorEstimado = true;
    }
  }

  return {
    configurado: true,
    atual: Number(atual.toFixed(2)),
    anterior: Number(anterior.toFixed(2)),
    anteriorEstimado,
    trocadoras: lidas.length,
    falhas,
  };
};
