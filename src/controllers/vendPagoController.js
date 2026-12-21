import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { guardarVendas } from "../services/vendasMaquinas.js";
import { Loja, LogAtividade, Maquina, Usuario, VendPagoFaturamentoDia, VendPagoNome, VendPagoTerminal } from "../models/index.js";
import { linhaConta, vinculoDaLinha, vinculosDosNomes } from "../services/vendPagoNomes.js";

// Tela Vending Pago (terminais do VendTEF). O sistema NÃO entra no portal da
// VendPago: quem traz os dados é o atalho (favorito) que o admin clica estando
// logado no VendTEF. O atalho lê os terminais e o faturamento diário com o
// login da própria pessoa e manda para a tela do Mico Leão, que chama
// POST /api/vendpago/importar. Valores em centavos.

class ErroVendPago extends Error {
  constructor(mensagem, status = 400) {
    super(mensagem);
    this.status = status;
  }
}

const responderErro = (res, err, contexto) => {
  if (err instanceof ErroVendPago) return res.status(err.status).json({ error: err.message });
  console.error(`Erro ao ${contexto} (Vending Pago):`, err);
  return res.status(500).json({ error: `Erro ao ${contexto}.` });
};

const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const somarDias = (dataIso, dias) => {
  const d = new Date(`${dataIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const inicioDoMes = (dataIso) => `${dataIso.slice(0, 7)}-01`;
const mesAnterior = (dataIso) => {
  const [a, m] = dataIso.slice(0, 7).split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
};
const fimDoMes = (mes) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};

// Nome do terminal comparável (o portal manda espaços sobrando)
const chaveNome = (nome) =>
  String(nome || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const inteiro = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};
const texto = (v, max) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
const dataOuNulo = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
// "01/12/2026" -> "2026-12-01"
const diaIso = (v) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || "").trim());
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null;
};

const SAUDES = ["operating", "attention", "critical", "notOperating"];

// Liga sozinho pelo código da máquina escrito no nome do terminal
// (palavra inteira do nome igual ao código, com pelo menos 3 caracteres e um número)
const sugerirMaquina = (nome, maquinas) => {
  const palavras = new Set(
    String(nome || "")
      .toUpperCase()
      .split(/[^0-9A-Z]+/)
      .filter((p) => p.length >= 3 && /\d/.test(p)),
  );
  if (!palavras.size) return null;
  const achadas = maquinas.filter((m) => palavras.has(String(m.codigo || "").trim().toUpperCase()));
  return achadas.length === 1 ? achadas[0] : null;
};

const maquinasGeradoras = () =>
  Maquina.findAll({
    where: { ativo: true, geradoraReceita: true },
    attributes: ["id", "codigo", "nome", "tipo", "lojaId", "categoriaGeradora"],
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
    order: [["codigo", "ASC"]],
  });

const somarLinhas = (linhas) =>
  linhas.reduce(
    (t, l) => ({
      total: t.total + l.total,
      dinheiro: t.dinheiro + l.dinheiro,
      cartao: t.cartao + l.credito + l.debito,
      credito: t.credito + l.credito,
      debito: t.debito + l.debito,
      pix: t.pix + l.pix,
      outros: t.outros + l.outros,
      vendas: t.vendas + l.qtdDinheiro + l.qtdCredito + l.qtdDebito + l.qtdPix + l.qtdOutros,
    }),
    { total: 0, dinheiro: 0, cartao: 0, credito: 0, debito: 0, pix: 0, outros: 0, vendas: 0 },
  );

const ultimaImportacao = async () => {
  const log = await LogAtividade.findOne({
    where: { acao: "IMPORTAR_VENDPAGO" },
    order: [["createdAt", "DESC"]],
  });
  if (!log) return null;
  const usuario = log.usuarioId ? await Usuario.findByPk(log.usuarioId, { attributes: ["nome"] }) : null;
  return { em: log.createdAt, por: usuario?.nome || null, detalhes: log.detalhes || null };
};

// GET /api/vendpago/painel
export const painel = async (req, res) => {
  try {
    const hj = hoje();
    const ontem = somarDias(hj, -1);
    const mes = hj.slice(0, 7);
    const mesAnt = mesAnterior(hj);
    const desde = `${mesAnt}-01`;

    const [terminais, linhas, maquinas, importacao, vinculos] = await Promise.all([
      VendPagoTerminal.findAll({
        include: [
          {
            model: Maquina,
            as: "maquina",
            attributes: ["id", "codigo", "nome", "lojaId"],
            include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
          },
        ],
        order: [["nome", "ASC"]],
      }),
      VendPagoFaturamentoDia.findAll({ where: { dia: { [Op.gte]: desde } }, raw: true }),
      maquinasGeradoras(),
      ultimaImportacao(),
      vinculosDosNomes({ inicio: desde, fim: hj }),
    ]);

    // Nome sem terminal ligado (no mês) a uma máquina que tem terminal:
    // o valor aparece nesse terminal
    const tidPorMaquina = new Map(terminais.filter((t) => t.maquinaId).map((t) => [t.maquinaId, t.tid]));
    const codigoPorMaquina = new Map(maquinas.map((m) => [m.id, m.codigo]));
    const porTid = new Map();
    const semTerminal = new Map();
    for (const l of linhas) {
      let tid = l.tid;
      if (tid == null) {
        const mesLinha = l.dia.slice(0, 7);
        const chave = `${mesLinha}|${l.nome}`;
        const v = vinculoDaLinha(l, vinculos);
        const item = semTerminal.get(chave) || {
          nome: l.nome,
          mes: mesLinha,
          total: 0,
          maquinaId: v?.maquinaId || null,
          maquinaCodigo: v?.maquinaId ? codigoPorMaquina.get(v.maquinaId) || "máquina" : null,
          noTotal: Boolean(v?.noTotal),
        };
        item.total += l.total;
        semTerminal.set(chave, item);
        tid = v?.maquinaId ? tidPorMaquina.get(v.maquinaId) ?? null : null;
        if (tid == null) continue;
      }
      if (!porTid.has(tid)) porTid.set(tid, []);
      porTid.get(tid).push(l);
    }

    const resumo = (lista) => ({
      hoje: somarLinhas(lista.filter((l) => l.dia === hj)),
      ontem: somarLinhas(lista.filter((l) => l.dia === ontem)),
      mes: somarLinhas(lista.filter((l) => l.dia.startsWith(mes))),
      mesAnterior: somarLinhas(lista.filter((l) => l.dia.startsWith(mesAnt))),
    });

    const lista = terminais.map((t) => {
      const json = t.toJSON();
      return { ...json, faturamento: resumo(porTid.get(t.tid) || []) };
    });

    const contagem = Object.fromEntries(SAUDES.map((s) => [s, 0]));
    for (const t of lista) if (contagem[t.saude] !== undefined) contagem[t.saude] += 1;

    res.json({
      hoje: hj,
      mes,
      mesAnterior: mesAnt,
      importacao,
      contagem: { ...contagem, total: lista.length, online: lista.filter((t) => t.conexao === "online").length },
      // Nomes sem terminal só entram se ligados no mês deles
      totais: resumo(linhas.filter((l) => linhaConta(l, vinculos))),
      terminais: lista,
      relatorioSemTerminal: [...semTerminal.values()].sort((a, b) => b.mes.localeCompare(a.mes) || b.total - a.total),
      maquinas: maquinas.map((m) => ({
        id: m.id,
        codigo: m.codigo,
        nome: m.nome,
        tipo: m.tipo,
        categoria: m.categoriaGeradora,
        lojaNome: m.loja?.nome || null,
      })),
    });
  } catch (err) {
    responderErro(res, err, "carregar o painel");
  }
};

// GET /api/vendpago/faturamento?inicio=&fim=&tid=
export const faturamento = async (req, res) => {
  try {
    const hj = hoje();
    const inicio = diaIso(req.query.inicio) || inicioDoMes(hj);
    const fim = diaIso(req.query.fim) || hj;
    if (fim < inicio) throw new ErroVendPago("O fim não pode ser antes do início.");
    const [todas, vinculos] = await Promise.all([
      VendPagoFaturamentoDia.findAll({ where: { dia: { [Op.between]: [inicio, fim] } }, raw: true, order: [["dia", "ASC"]] }),
      vinculosDosNomes({ inicio, fim }),
    ]);
    let linhas;
    if (req.query.tid) {
      // O terminal e os nomes sem terminal ligados (no mês) à máquina dele
      const tid = inteiro(req.query.tid);
      const terminal = await VendPagoTerminal.findByPk(tid, { attributes: ["tid", "maquinaId"] });
      linhas = todas.filter((l) => {
        if (l.tid != null) return l.tid === tid;
        const v = vinculoDaLinha(l, vinculos);
        return Boolean(terminal?.maquinaId && v?.maquinaId === terminal.maquinaId);
      });
    } else {
      linhas = todas.filter((l) => linhaConta(l, vinculos));
    }

    const porDia = new Map();
    for (const l of linhas) {
      if (!porDia.has(l.dia)) porDia.set(l.dia, []);
      porDia.get(l.dia).push(l);
    }
    const dias = [];
    for (let d = inicio; d <= fim; d = somarDias(d, 1)) {
      dias.push({ dia: d, ...somarLinhas(porDia.get(d) || []) });
      if (dias.length > 800) throw new ErroVendPago("Período grande demais (máximo ~2 anos).");
    }
    res.json({ inicio, fim, dias, total: somarLinhas(linhas) });
  } catch (err) {
    responderErro(res, err, "carregar o faturamento");
  }
};

// POST /api/vendpago/importar
// { terminais: [detalhe do VendTEF], faturamento: [{ mes: "2026-12", vendas: [...] }] }
export const importar = async (req, res) => {
  try {
    const terminaisRecebidos = Array.isArray(req.body?.terminais) ? req.body.terminais : [];
    const meses = Array.isArray(req.body?.faturamento) ? req.body.faturamento : [];
    if (!terminaisRecebidos.length && !meses.length) {
      throw new ErroVendPago("Nada para importar: abra o VendTEF logado e clique no atalho de novo.");
    }
    if (terminaisRecebidos.length > 2000) throw new ErroVendPago("Terminais demais numa importação.");

    const agora = new Date();
    const maquinas = await maquinasGeradoras();
    const resultado = { terminais: 0, novos: 0, ligadosPeloNome: 0, dias: 0, meses: [] };

    await sequelize.transaction(async (transaction) => {
      for (const t of terminaisRecebidos) {
        const tid = inteiro(t?.tid);
        const nome = texto(t?.nome, 150);
        if (!tid || !nome) continue;
        const dados = {
          nome,
          saude: SAUDES.includes(t.health) ? t.health : null,
          conexao: texto(t.connectionStatus, 20),
          situacao: texto(t.status, 80),
          nserial: texto(t.nserial, 40),
          matricula: texto(t.matricula, 40),
          macAddress: texto(t.mac_address, 40),
          versaoAutomacao: texto(t.versao_automacao, 60),
          versaoAdaptador: texto(t.versao_adaptador, 60),
          valorCentavos: t.valor != null ? inteiro(t.valor) : null,
          reiniciouEm: texto(t.reiniciou, 30),
          ultimaComunicacao: dataOuNulo(t.lastCommunicationAt || t.atualizado),
          ultimaVenda: dataOuNulo(t.lastSaleAt),
          ultimasTransacoes: (Array.isArray(t.ultimasTransacoes) ? t.ultimasTransacoes : []).slice(0, 20).map((v) => ({
            data: dataOuNulo(String(v?.dataVenda || "").replace(/\//g, "-").replace(" ", "T") + "-03:00"),
            produto: texto(v?.produto, 80),
            valor: inteiro(v?.valorCents),
          })),
          importadoEm: agora,
        };
        const existente = await VendPagoTerminal.findByPk(tid, { transaction });
        if (existente) {
          // Já conhecido: a máquina ligada (ou desligada de propósito) fica
          await existente.update(dados, { transaction });
        } else {
          // Terminal novo: tenta ligar pelo código da máquina no nome
          const ocupadas = new Set(
            (await VendPagoTerminal.findAll({ attributes: ["maquinaId"], where: { maquinaId: { [Op.ne]: null } }, transaction })).map((x) => x.maquinaId),
          );
          const achada = sugerirMaquina(nome, maquinas);
          const sugestao = achada && !ocupadas.has(achada.id) ? achada : null;
          if (sugestao) resultado.ligadosPeloNome += 1;
          await VendPagoTerminal.create(
            { tid, ...dados, maquinaId: sugestao?.id || null, ligadaPeloNome: Boolean(sugestao) },
            { transaction },
          );
          resultado.novos += 1;
        }
        resultado.terminais += 1;
      }

      // tid de cada nome (o relatório só traz o nome)
      const todos = await VendPagoTerminal.findAll({ attributes: ["tid", "nome"], transaction });
      const tidPorNome = new Map(todos.map((t) => [chaveNome(t.nome), t.tid]));

      for (const bloco of meses.slice(0, 24)) {
        const mes = /^\d{4}-\d{2}$/.test(String(bloco?.mes || "")) ? bloco.mes : null;
        if (!mes || !Array.isArray(bloco.vendas)) continue;
        const somado = new Map();
        for (const v of bloco.vendas) {
          const dia = diaIso(v?.dia);
          const nome = texto(v?.nome, 150);
          if (!dia || !nome || !dia.startsWith(mes)) continue;
          const chave = `${dia}|${nome}`;
          const linha = somado.get(chave) || {
            dia,
            nome,
            tid: tidPorNome.get(chaveNome(nome)) ?? null,
            dinheiro: 0,
            qtdDinheiro: 0,
            credito: 0,
            qtdCredito: 0,
            debito: 0,
            qtdDebito: 0,
            pix: 0,
            qtdPix: 0,
            outros: 0,
            qtdOutros: 0,
          };
          linha.dinheiro += inteiro(v.cash);
          linha.qtdDinheiro += inteiro(v.cash_count);
          linha.credito += inteiro(v.credito);
          linha.qtdCredito += inteiro(v.credito_count);
          linha.debito += inteiro(v.debito);
          linha.qtdDebito += inteiro(v.debito_count);
          linha.pix += inteiro(v.pix);
          linha.qtdPix += inteiro(v.pix_count);
          linha.outros += inteiro(v.pl);
          linha.qtdOutros += inteiro(v.pl_count);
          somado.set(chave, linha);
        }
        const linhas = [...somado.values()].map((l) => ({
          ...l,
          total: l.dinheiro + l.credito + l.debito + l.pix + l.outros,
        }));
        // O mês importado substitui o que havia dele
        await VendPagoFaturamentoDia.destroy({
          where: { dia: { [Op.between]: [`${mes}-01`, fimDoMes(mes)] } },
          transaction,
        });
        if (linhas.length) await VendPagoFaturamentoDia.bulkCreate(linhas, { transaction });
        resultado.dias += linhas.length;
        resultado.meses.push(mes);
      }

      await LogAtividade.create(
        {
          usuarioId: req.usuario.id,
          acao: "IMPORTAR_VENDPAGO",
          entidade: "VendPagoTerminal",
          entidadeId: null,
          detalhes: resultado,
          ip: req.ip,
        },
        { transaction },
      );
    });

    // Vendas com horário (hora do dia em que o dinheiro entra; card do Dashboard)
    try {
      const terminais = await VendPagoTerminal.findAll({ attributes: ["tid", "maquinaId", "ultimasTransacoes"], raw: true });
      for (const t of terminais) {
        const vendas = (Array.isArray(t.ultimasTransacoes) ? t.ultimasTransacoes : []).map((v) => ({
          quando: v.data,
          valor: Number(v.valor || 0) / 100,
          ref: v.produto || "",
        }));
        await guardarVendas("VENDPAGO", t.maquinaId, vendas, `tid${t.tid}`);
      }
    } catch (e) {
      console.error("[VendPago] guardar vendas com horário:", e.message);
    }

    res.json({
      ...resultado,
      mensagem: `${resultado.terminais} terminais e ${resultado.dias} linhas de faturamento (${
        resultado.meses.join(", ") || "sem faturamento"
      }) trazidos do VendTEF.`,
    });
  } catch (err) {
    responderErro(res, err, "importar os dados do VendTEF");
  }
};

// PUT /api/vendpago/terminais/:tid/maquina  { maquinaId | null }
export const ligarMaquina = async (req, res) => {
  try {
    const terminal = await VendPagoTerminal.findByPk(inteiro(req.params.tid));
    if (!terminal) throw new ErroVendPago("Terminal não encontrado.", 404);
    const maquinaId = req.body?.maquinaId || null;
    if (maquinaId) {
      const maquina = await Maquina.findByPk(maquinaId, { attributes: ["id", "geradoraReceita", "ativo"] });
      if (!maquina || !maquina.ativo) throw new ErroVendPago("Máquina não encontrada.");
      if (!maquina.geradoraReceita) throw new ErroVendPago("Escolha uma máquina que gera dinheiro.");
      const outro = await VendPagoTerminal.findOne({ where: { maquinaId, tid: { [Op.ne]: terminal.tid } } });
      if (outro) throw new ErroVendPago(`Essa máquina já está ligada ao terminal "${outro.nome}".`);
    }
    await terminal.update({ maquinaId, ligadaPeloNome: false });
    await LogAtividade.create({
      usuarioId: req.usuario.id,
      acao: "LIGAR_TERMINAL_VENDPAGO",
      entidade: "VendPagoTerminal",
      entidadeId: null,
      detalhes: { tid: terminal.tid, nome: terminal.nome, maquinaId },
      ip: req.ip,
    });
    res.json({ ok: true, tid: terminal.tid, maquinaId });
  } catch (err) {
    responderErro(res, err, "ligar o terminal à máquina");
  }
};

// PUT /api/vendpago/nomes  { nome, mes: "AAAA-MM", maquinaId?, noTotal? }
// Decide o que fazer com um nome do relatório sem terminal, SÓ naquele mês.
// Sem maquinaId e sem noTotal: volta ao padrão (fica fora dos totais).
export const vincularNome = async (req, res) => {
  try {
    const nome = texto(req.body?.nome, 150);
    const mes = /^\d{4}-\d{2}$/.test(String(req.body?.mes || "")) ? req.body.mes : null;
    if (!nome || !mes) throw new ErroVendPago("Informe o nome e o mês.");
    const existe = await VendPagoFaturamentoDia.findOne({
      where: { nome, tid: null, dia: { [Op.between]: [`${mes}-01`, fimDoMes(mes)] } },
      attributes: ["id"],
    });
    if (!existe) throw new ErroVendPago("Esse nome não tem faturamento sem terminal nesse mês.", 404);
    const maquinaId = req.body?.maquinaId || null;
    const noTotal = !maquinaId && Boolean(req.body?.noTotal);
    if (maquinaId) {
      const maquina = await Maquina.findByPk(maquinaId, { attributes: ["id", "geradoraReceita", "ativo"] });
      if (!maquina || !maquina.ativo) throw new ErroVendPago("Máquina não encontrada.");
      if (!maquina.geradoraReceita) throw new ErroVendPago("Escolha uma máquina que gera dinheiro.");
    }
    if (maquinaId || noTotal) {
      const [registro] = await VendPagoNome.findOrCreate({ where: { nome, mes }, defaults: { maquinaId, noTotal } });
      await registro.update({ maquinaId, noTotal });
    } else {
      await VendPagoNome.destroy({ where: { nome, mes } });
    }
    await LogAtividade.create({
      usuarioId: req.usuario.id,
      acao: "VINCULAR_NOME_VENDPAGO",
      entidade: "VendPagoNome",
      entidadeId: null,
      detalhes: { nome, mes, maquinaId, noTotal },
      ip: req.ip,
    });
    res.json({ ok: true, nome, mes, maquinaId, noTotal });
  } catch (err) {
    responderErro(res, err, "vincular o nome do relatório");
  }
};

// Login do portal VendPago guardado no Render (VENDPAGO_USUARIO / VENDPAGO_SENHA),
// só para a pessoa copiar e entrar à mão no navegador. O sistema nunca usa
// essa senha para entrar sozinho.
// GET /api/vendpago/acesso — usuário e se há senha (a senha não vem aqui)
export const acesso = async (req, res) => {
  res.set("Cache-Control", "no-store");
  const usuario = String(process.env.VENDPAGO_USUARIO || "").trim();
  res.json({ usuario: usuario || null, temSenha: Boolean(process.env.VENDPAGO_SENHA) });
};

// POST /api/vendpago/acesso/senha — devolve a senha para copiar (fica no log)
export const copiarSenha = async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    const senha = process.env.VENDPAGO_SENHA || "";
    if (!senha) throw new ErroVendPago("A senha da VendPago não está configurada no servidor (VENDPAGO_SENHA).", 404);
    await LogAtividade.create({
      usuarioId: req.usuario.id,
      acao: "COPIAR_SENHA_VENDPAGO",
      entidade: "VendPagoTerminal",
      entidadeId: null,
      detalhes: { usuarioVendPago: process.env.VENDPAGO_USUARIO || null },
      ip: req.ip,
    });
    res.json({ senha });
  } catch (err) {
    responderErro(res, err, "copiar a senha");
  }
};

export default { painel, faturamento, importar, ligarMaquina, vincularNome, acesso, copiarSenha };
