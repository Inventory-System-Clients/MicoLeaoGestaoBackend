import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Malote, Loja, Maquina, Usuario } from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";
import { sincronizarTarefasDoMalote } from "../services/agendaSincronizar.js";
import { rotuloMalote } from "../utils/malote.js";

// Malotes de dinheiro (Financeiro > Malotes). Ver models/Malote.js.
// Quem gerencia (malotes.gerenciar): cadastra, edita, exclui, desfaz e vê todos.
// Quem foi escolhido pra recolher/contar: vê os seus e marca recolhido/contado.
// Agenda do dia: cada malote tem a tarefa "Recolher" e a "Contar" na agenda
// das pessoas (services/agendaSincronizar.js). Toda mudança aqui acerta as
// tarefas na mesma transação; mover a tarefa na agenda muda a data aqui.

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responderErro = (res, e, contexto) => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error(`Erro ao ${contexto}:`, e);
  return res.status(500).json({ error: `Erro ao ${contexto}` });
};

const ehGestor = (usuario) => temAcao(usuario, "malotes.gerenciar");
const contem = (lista, id) => (lista || []).map(String).includes(String(id));
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

const ORDEM_STATUS = { AGUARDANDO_RECOLHIMENTO: 0, RECOLHIDO: 1, CONTADO: 2, NO_REGISTRO: 3 };

// Lista de lacres: aceita numerosLacre (vários) ou numeroLacre (um)
const lerLacres = (body) => {
  const lista = Array.isArray(body.numerosLacre) ? body.numerosLacre : [body.numeroLacre];
  const limpos = lista.map((n) => String(n ?? "").trim().toUpperCase()).filter(Boolean);
  if (!limpos.length) throw erro(400, "Informe o número do lacre.");
  if (limpos.some((n) => n.length > 50)) throw erro(400, "Número de lacre muito longo (máx. 50).");
  const repetidos = limpos.filter((n, i) => limpos.indexOf(n) !== i);
  if (repetidos.length) throw erro(400, `Lacre repetido: ${[...new Set(repetidos)].join(", ")}.`);
  return limpos;
};

// Número do malote: um para todos (numeroMalote) ou um por lacre
// (numerosMalote: { LACRE: "12" }). Vazio = sem número.
const lerNumeroMalote = (valor) => {
  const limpo = String(valor ?? "").trim().toUpperCase();
  if (limpo.length > 50) throw erro(400, "Número do malote muito longo (máx. 50).");
  return limpo || null;
};
const numeroMaloteDoLacre = (body, lacre) => {
  const porLacre = body.numerosMalote && typeof body.numerosMalote === "object" ? body.numerosMalote : {};
  return lerNumeroMalote(porLacre[lacre] ?? body.numeroMalote);
};

const lerPessoas = async (ids, papel) => {
  const limpos = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean).map(String))];
  if (!limpos.length) throw erro(400, `Escolha pelo menos uma pessoa para ${papel}.`);
  const usuarios = await Usuario.findAll({ where: { id: limpos }, attributes: ["id", "ativo"] });
  if (usuarios.length !== limpos.length || usuarios.some((u) => !u.ativo)) {
    throw erro(400, `Escolha pessoas ativas para ${papel}.`);
  }
  return limpos;
};

const lerDatas = (body) => {
  const { dataRecolhimento, dataContagem } = body;
  if (!DATA_RE.test(String(dataRecolhimento || ""))) throw erro(400, "Informe a data do recolhimento.");
  if (!DATA_RE.test(String(dataContagem || ""))) throw erro(400, "Informe a data da contagem.");
  if (dataContagem < dataRecolhimento) throw erro(400, "A contagem não pode ser antes do recolhimento.");
  return { dataRecolhimento, dataContagem };
};

const garantirLacresLivres = async (lacres, ignorarId) => {
  const usados = await Malote.findAll({
    where: { numeroLacre: lacres, ...(ignorarId ? { id: { [Op.ne]: ignorarId } } : {}) },
    attributes: ["numeroLacre"],
  });
  if (usados.length) {
    throw erro(409, `Lacre já cadastrado em outro malote: ${usados.map((m) => m.numeroLacre).join(", ")}.`);
  }
};

// Nomes de todas as pessoas citadas nos malotes, numa consulta
const nomesDasPessoas = async (malotes) => {
  const ids = new Set();
  for (const m of malotes) {
    [...(m.recolhimentoIds || []), ...(m.contagemIds || []), m.recolhidoPorId, m.contadoPorId, m.criadoPorId]
      .filter(Boolean)
      .forEach((id) => ids.add(String(id)));
  }
  if (!ids.size) return new Map();
  const usuarios = await Usuario.findAll({ where: { id: [...ids] }, attributes: ["id", "nome"] });
  return new Map(usuarios.map((u) => [String(u.id), u.nome]));
};

const serializar = (malote, nomes, usuario) => {
  const json = malote.toJSON ? malote.toJSON() : malote;
  const pessoas = (ids) => (ids || []).map((id) => ({ id, nome: nomes.get(String(id)) || "Usuário removido" }));
  const gestor = ehGestor(usuario);
  const souRecolhimento = contem(json.recolhimentoIds, usuario.id);
  const souContagem = contem(json.contagemIds, usuario.id);
  return {
    ...json,
    valorContado: json.valorContado === null || json.valorContado === undefined ? null : Number(json.valorContado),
    lojaNome: json.loja?.nome || null,
    maquinaRotulo: rotuloMaquina(json.maquina),
    recolhimento: pessoas(json.recolhimentoIds),
    contagem: pessoas(json.contagemIds),
    recolhidoPorNome: json.recolhidoPorId ? nomes.get(String(json.recolhidoPorId)) || null : null,
    contadoPorNome: json.contadoPorId ? nomes.get(String(json.contadoPorId)) || null : null,
    souRecolhimento,
    souContagem,
    podeRecolher: json.status === "AGUARDANDO_RECOLHIMENTO" && (gestor || souRecolhimento),
    podeContar: json.status === "RECOLHIDO" && (gestor || souContagem),
    podeEditar: gestor && (json.status !== "NO_REGISTRO" || temAcao(usuario, "malotes.editarNoRegistro")),
    // No registro de dinheiro: corrige só lacre, datas, pessoas e observação
    noRegistro: json.status === "NO_REGISTRO",
    podeExcluir: gestor && json.status !== "NO_REGISTRO",
    podeDesfazer: gestor && ["RECOLHIDO", "CONTADO"].includes(json.status),
  };
};

const incluirLoja = [
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
  { model: Maquina, as: "maquina", attributes: ["id", "codigo", "nome", "categoriaGeradora"], required: false },
];

// Máquinas que geram receita (trocadora/Blynk e máquina/Vending Pago): o
// malote diz de qual delas é o dinheiro
const whereGeradora = { ativo: true, geradoraReceita: true, excluidaEm: null };
const rotuloMaquina = (m) => (m ? [m.codigo, m.nome].filter(Boolean).join(" · ") : null);

// Máquina do malote: precisa ser geradora da loja. Loja com geradora exige
// escolher (com uma só, vai ela).
const lerMaquina = async (maquinaId, lojaId) => {
  const geradoras = await Maquina.findAll({ where: { ...whereGeradora, lojaId }, attributes: ["id"] });
  if (maquinaId) {
    if (!geradoras.some((m) => String(m.id) === String(maquinaId))) {
      throw erro(400, "Essa máquina não é uma geradora de receita desta loja.");
    }
    return String(maquinaId);
  }
  if (geradoras.length === 1) return String(geradoras[0].id);
  if (geradoras.length > 1) throw erro(400, "Escolha de qual máquina é o dinheiro do malote.");
  return null;
};

const carregar = async (id) => {
  const malote = await Malote.findByPk(id, { include: incluirLoja });
  if (!malote) throw erro(404, "Malote não encontrado.");
  return malote;
};

const responderMalote = async (res, malote, usuario, status = 200) => {
  const recarregado = await carregar(malote.id);
  const nomes = await nomesDasPessoas([recarregado]);
  return res.status(status).json(serializar(recarregado, nomes, usuario));
};

// GET /malotes?status=&lojaId=&escopo=minhas|todos&busca=
export const listar = async (req, res) => {
  try {
    const usuario = req.usuario;
    const { status, lojaId, busca } = req.query;
    const gestor = ehGestor(usuario);
    const escopo = gestor ? req.query.escopo || "todos" : "minhas";

    const where = {};
    if (status && ORDEM_STATUS[status] !== undefined) where.status = status;
    if (lojaId) where.lojaId = lojaId;
    if (busca) {
      const termo = `%${String(busca).trim()}%`;
      where[Op.and] = [{ [Op.or]: [{ numeroLacre: { [Op.iLike]: termo } }, { numeroMalote: { [Op.iLike]: termo } }] }];
    }
    if (escopo === "minhas") {
      where[Op.or] = [
        { recolhimentoIds: { [Op.contains]: [String(usuario.id)] } },
        { contagemIds: { [Op.contains]: [String(usuario.id)] } },
      ];
    }
    // Já usados em registro de dinheiro: só os últimos 60 dias (a não ser que filtre por status)
    if (!status) {
      const limite = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: [{ status: { [Op.ne]: "NO_REGISTRO" } }, { updated_at: { [Op.gte]: limite } }] }];
    }

    const malotes = await Malote.findAll({ where, include: incluirLoja, limit: 2000 });
    malotes.sort(
      (a, b) =>
        ORDEM_STATUS[a.status] - ORDEM_STATUS[b.status] ||
        String(a.dataRecolhimento).localeCompare(String(b.dataRecolhimento)) ||
        String(a.numeroLacre).localeCompare(String(b.numeroLacre)),
    );
    const nomes = await nomesDasPessoas(malotes);
    res.json({ gestor, escopo, malotes: malotes.map((m) => serializar(m, nomes, usuario)) });
  } catch (e) {
    responderErro(res, e, "listar malotes");
  }
};

// GET /malotes/opcoes — lojas e pessoas para o cadastro
export const opcoes = async (req, res) => {
  try {
    const [lojas, usuarios, maquinas] = await Promise.all([
      Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome", "tipo"], order: [["nome", "ASC"]] }),
      Usuario.findAll({ where: { ativo: true }, attributes: ["id", "nome", "role"], order: [["nome", "ASC"]] }),
      Maquina.findAll({
        where: { ...whereGeradora, lojaId: { [Op.ne]: null } },
        attributes: ["id", "codigo", "nome", "lojaId", "categoriaGeradora"],
        order: [["codigo", "ASC"]],
      }),
    ]);
    res.json({ lojas, usuarios, maquinas });
  } catch (e) {
    responderErro(res, e, "carregar opções de malote");
  }
};

// POST /malotes — cadastra um ou vários (um por lacre) com os mesmos dados
export const criar = async (req, res) => {
  try {
    const lacres = lerLacres(req.body);
    const { dataRecolhimento, dataContagem } = lerDatas(req.body);
    const recolhimentoIds = await lerPessoas(req.body.recolhimentoIds, "o recolhimento");
    const contagemIds = await lerPessoas(req.body.contagemIds, "a contagem");
    const loja = req.body.lojaId ? await Loja.findByPk(req.body.lojaId, { attributes: ["id"] }) : null;
    if (!loja) throw erro(400, "Escolha a loja do malote.");
    const maquinaId = await lerMaquina(req.body.maquinaId, loja.id);
    await garantirLacresLivres(lacres);

    const criados = await sequelize.transaction(async (transaction) => {
      const novos = await Malote.bulkCreate(
        lacres.map((numeroLacre) => ({
          numeroLacre,
          numeroMalote: numeroMaloteDoLacre(req.body, numeroLacre),
          lojaId: loja.id,
          maquinaId,
          dataRecolhimento,
          dataContagem,
          recolhimentoIds,
          contagemIds,
          observacao: req.body.observacao?.trim() || null,
          criadoPorId: req.usuario.id,
        })),
        { transaction, returning: true },
      );
      for (const malote of novos) await sincronizarTarefasDoMalote(malote, { transaction });
      return novos;
    });

    const malotes = await Malote.findAll({ where: { id: criados.map((m) => m.id) }, include: incluirLoja });
    const nomes = await nomesDasPessoas(malotes);
    res.status(201).json(malotes.map((m) => serializar(m, nomes, req.usuario)));
  } catch (e) {
    if (e.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ error: "Lacre já cadastrado em outro malote." });
    }
    responderErro(res, e, "cadastrar malote");
  }
};

// PUT /malotes/:id
export const editar = async (req, res) => {
  try {
    const malote = await carregar(req.params.id);
    const noRegistro = malote.status === "NO_REGISTRO";
    if (noRegistro && !temAcao(req.usuario, "malotes.editarNoRegistro")) {
      throw erro(400, "Malote já usado no registro de dinheiro não pode ser editado.");
    }
    // Já no registro: loja e valor ficam (mexeriam no registro de dinheiro)
    if (noRegistro && req.body.lojaId && req.body.lojaId !== malote.lojaId) {
      throw erro(400, "Este malote já está num registro de dinheiro: a loja não muda. Exclua o registro antes, se precisar.");
    }
    const [numeroLacre] = lerLacres({ numeroLacre: req.body.numeroLacre ?? malote.numeroLacre });
    const { dataRecolhimento, dataContagem } = lerDatas({
      dataRecolhimento: req.body.dataRecolhimento ?? malote.dataRecolhimento,
      dataContagem: req.body.dataContagem ?? malote.dataContagem,
    });
    const recolhimentoIds = await lerPessoas(req.body.recolhimentoIds ?? malote.recolhimentoIds, "o recolhimento");
    const contagemIds = await lerPessoas(req.body.contagemIds ?? malote.contagemIds, "a contagem");
    let lojaId = malote.lojaId;
    if (req.body.lojaId && req.body.lojaId !== malote.lojaId) {
      const loja = await Loja.findByPk(req.body.lojaId, { attributes: ["id"] });
      if (!loja) throw erro(400, "Loja não encontrada.");
      lojaId = loja.id;
    }
    // Já no registro: a máquina fica (é a do registro de dinheiro)
    const maquinaId = noRegistro
      ? malote.maquinaId
      : await lerMaquina(req.body.maquinaId !== undefined ? req.body.maquinaId : lojaId === malote.lojaId ? malote.maquinaId : null, lojaId);
    await garantirLacresLivres([numeroLacre], malote.id);

    await sequelize.transaction(async (transaction) => {
      await malote.update(
        {
          numeroLacre,
          numeroMalote: req.body.numeroMalote !== undefined ? lerNumeroMalote(req.body.numeroMalote) : malote.numeroMalote,
          lojaId,
          maquinaId,
          dataRecolhimento,
          dataContagem,
          recolhimentoIds,
          contagemIds,
          observacao: req.body.observacao !== undefined ? req.body.observacao?.trim() || null : malote.observacao,
          ...(malote.status === "CONTADO" && req.body.valorContado !== undefined
            ? { valorContado: lerValor(req.body.valorContado) }
            : {}),
        },
        { transaction },
      );
      await sincronizarTarefasDoMalote(malote, { transaction });
    });
    await responderMalote(res, malote, req.usuario);
  } catch (e) {
    if (e.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ error: "Lacre já cadastrado em outro malote." });
    }
    responderErro(res, e, "editar malote");
  }
};

// DELETE /malotes/:id
export const excluir = async (req, res) => {
  try {
    const malote = await carregar(req.params.id);
    if (malote.status === "NO_REGISTRO") {
      throw erro(400, "Malote já usado no registro de dinheiro não pode ser excluído. Exclua o registro de dinheiro antes: o malote volta para contado.");
    }
    await sequelize.transaction(async (transaction) => {
      await malote.destroy({ transaction });
      await sincronizarTarefasDoMalote(malote.id, { transaction, excluido: true });
    });
    res.json({ ok: true });
  } catch (e) {
    responderErro(res, e, "excluir malote");
  }
};

// PATCH /malotes/:id/recolher — quem foi escolhido pro recolhimento (ou gestor)
export const recolher = async (req, res) => {
  try {
    const malote = await carregar(req.params.id);
    if (malote.status !== "AGUARDANDO_RECOLHIMENTO") throw erro(400, "Este malote já foi recolhido.");
    if (!ehGestor(req.usuario) && !contem(malote.recolhimentoIds, req.usuario.id)) {
      throw erro(403, "Você não está no recolhimento deste malote.");
    }
    await sequelize.transaction(async (transaction) => {
      await malote.update({ status: "RECOLHIDO", recolhidoEm: new Date(), recolhidoPorId: req.usuario.id }, { transaction });
      await sincronizarTarefasDoMalote(malote, { transaction });
    });
    await responderMalote(res, malote, req.usuario);
  } catch (e) {
    responderErro(res, e, "marcar malote como recolhido");
  }
};

const lerValor = (valor) => {
  const texto = String(valor ?? "").trim();
  const numero = Number(texto.includes(",") ? texto.replace(/\./g, "").replace(",", ".") : texto);
  if (texto === "" || !Number.isFinite(numero) || numero < 0) throw erro(400, "Informe o valor contado.");
  return Number(numero.toFixed(2));
};

// PATCH /malotes/:id/contar { valorContado, observacao } — quem conta (ou gestor)
export const contar = async (req, res) => {
  try {
    const malote = await carregar(req.params.id);
    if (malote.status === "AGUARDANDO_RECOLHIMENTO") throw erro(400, "Marque o malote como recolhido antes de contar.");
    if (malote.status !== "RECOLHIDO") throw erro(400, "Este malote já foi contado.");
    if (!ehGestor(req.usuario) && !contem(malote.contagemIds, req.usuario.id)) {
      throw erro(403, "Você não está na contagem deste malote.");
    }
    const valorContado = lerValor(req.body.valorContado);
    await sequelize.transaction(async (transaction) => {
      await malote.update(
        {
          status: "CONTADO",
          valorContado,
          observacaoContagem: req.body.observacao?.trim() || null,
          contadoEm: new Date(),
          contadoPorId: req.usuario.id,
        },
        { transaction },
      );
      await sincronizarTarefasDoMalote(malote, { transaction });
    });
    await responderMalote(res, malote, req.usuario);
  } catch (e) {
    responderErro(res, e, "marcar malote como contado");
  }
};

// PATCH /malotes/:id/desfazer — volta um passo (CONTADO -> RECOLHIDO -> AGUARDANDO)
export const desfazer = async (req, res) => {
  try {
    const malote = await carregar(req.params.id);
    let dados;
    if (malote.status === "CONTADO") {
      dados = { status: "RECOLHIDO", valorContado: null, observacaoContagem: null, contadoEm: null, contadoPorId: null };
    } else if (malote.status === "RECOLHIDO") {
      dados = { status: "AGUARDANDO_RECOLHIMENTO", recolhidoEm: null, recolhidoPorId: null };
    } else {
      throw erro(400, "Não há o que desfazer neste malote.");
    }
    // A tarefa volta a ficar aberta na agenda
    await sequelize.transaction(async (transaction) => {
      await malote.update(dados, { transaction });
      await sincronizarTarefasDoMalote(malote, { transaction });
    });
    await responderMalote(res, malote, req.usuario);
  } catch (e) {
    responderErro(res, e, "desfazer malote");
  }
};

// GET /malotes/disponiveis?lojaId= — contados e ainda não usados (Registrar Dinheiro)
export const disponiveis = async (req, res) => {
  try {
    if (!req.query.lojaId) return res.json([]);
    const malotes = await Malote.findAll({
      where: { lojaId: req.query.lojaId, status: "CONTADO", registroDinheiroId: null },
      include: incluirLoja,
      order: [["dataContagem", "ASC"], ["numeroLacre", "ASC"]],
    });
    const nomes = await nomesDasPessoas(malotes);
    res.json(malotes.map((m) => serializar(m, nomes, req.usuario)));
  } catch (e) {
    responderErro(res, e, "listar malotes disponíveis");
  }
};

// Usado no Registrar Dinheiro: liga os malotes contados da loja ao registro.
// Devolve quantos foram ligados; ignora os que não estão mais disponíveis.
// O malote passa a ser da máquina do registro (se o registro é de uma máquina).
export const vincularMalotesAoRegistro = async ({ maloteIds, lojaId, registroId, maquinaId, transaction }) => {
  const ids = [...new Set((Array.isArray(maloteIds) ? maloteIds : []).filter(Boolean).map(String))];
  if (!ids.length) return 0;
  const [quantidade] = await Malote.update(
    { status: "NO_REGISTRO", registroDinheiroId: registroId, ...(maquinaId ? { maquinaId } : {}) },
    { where: { id: ids, lojaId, status: "CONTADO", registroDinheiroId: null }, transaction },
  );
  return quantidade;
};

// Calendário (admin): um evento pro recolhimento e um pra contagem
export const eventosDeMalotes = async (inicio, fim) => {
  const malotes = await Malote.findAll({
    where: {
      [Op.or]: [
        { dataRecolhimento: { [Op.between]: [inicio, fim] } },
        { dataContagem: { [Op.between]: [inicio, fim] } },
      ],
    },
    include: incluirLoja,
  });
  if (!malotes.length) return [];
  const nomes = await nomesDasPessoas(malotes);
  const nomesDe = (ids) => (ids || []).map((id) => nomes.get(String(id)) || "?").join(", ");
  const hoje = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const eventos = [];
  for (const m of malotes) {
    const loja = m.loja?.nome || "Loja";
    if (m.dataRecolhimento >= inicio && m.dataRecolhimento <= fim) {
      const feito = m.status !== "AGUARDANDO_RECOLHIMENTO";
      eventos.push({
        id: `malote-rec-${m.id}`,
        categoria: "malote",
        titulo: `💰 Recolher malote ${rotuloMalote(m)} · ${loja}`,
        detalhe: `Recolhimento: ${nomesDe(m.recolhimentoIds)}${feito ? " · ✅ recolhido" : ""}`,
        data: m.dataRecolhimento,
        status: feito ? "FEITA" : "PENDENTE",
        atrasada: !feito && m.dataRecolhimento < hoje,
        link: "/malotes",
        lojaId: m.lojaId,
      });
    }
    if (m.dataContagem >= inicio && m.dataContagem <= fim) {
      const feito = ["CONTADO", "NO_REGISTRO"].includes(m.status);
      eventos.push({
        id: `malote-cont-${m.id}`,
        categoria: "malote",
        titulo: `🧮 Contar malote ${rotuloMalote(m)} · ${loja}`,
        detalhe: `Contagem: ${nomesDe(m.contagemIds)}${feito ? " · ✅ contado" : ""}`,
        data: m.dataContagem,
        status: feito ? "FEITA" : "PENDENTE",
        atrasada: !feito && m.dataContagem < hoje,
        link: "/malotes",
        lojaId: m.lojaId,
      });
    }
  }
  return eventos;
};

export default { listar, opcoes, criar, editar, excluir, recolher, contar, desfazer, disponiveis };
