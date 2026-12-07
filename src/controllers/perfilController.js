// Cadastro de perfis (07/12/2026). Perfil = nome + permissões padrão (lista
// de chaves do catálogo). Admin e Desenvolvedor são fixos. Excluir só sem
// usuários. Depois de gravar, recarrega o cache (vale na hora para todos).
import { Op } from "sequelize";
import { Perfil, Usuario } from "../models/index.js";
import { ACOES_POR_CHAVE } from "../permissoes/catalogo.js";
import { ehPerfilAcessoTotal, limparLimites, listaDeChaves, temAcao } from "../permissoes/acessos.js";
import { recarregarPerfis, listaDePerfis } from "../permissoes/perfisCache.js";
import { PERMISSOES_NOVAS } from "../services/perfisIniciais.js";
import { obterCatalogo } from "./permissoesController.js";

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responder = (res, e, padrao) => {
  if (e?.status) return res.status(e.status).json({ error: e.message });
  console.error(`[perfis] ${padrao}:`, e);
  return res.status(500).json({ error: padrao });
};

// "Auxiliar de Loja" -> "AUXILIAR_DE_LOJA"
const chaveDoNome = (nome) =>
  String(nome)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 34) || "PERFIL";

// Lista limpa + o que cada ação precisa (requer), como a tela de acessos faz
const comRequisitos = (chaves) => {
  const saida = new Set();
  const incluir = (chave) => {
    if (saida.has(chave) || !ACOES_POR_CHAVE.has(chave)) return;
    saida.add(chave);
    (ACOES_POR_CHAVE.get(chave).requer || []).forEach(incluir);
  };
  listaDeChaves(chaves).forEach(incluir);
  return [...saida];
};

const lerCorpo = (corpo = {}) => {
  const nome = String(corpo.nome ?? "").trim().slice(0, 60);
  if (!nome) throw erro(400, "Informe o nome do perfil.");
  return {
    nome,
    nomeCurto: String(corpo.nomeCurto ?? "").trim().slice(0, 30) || nome.slice(0, 30),
    cor: String(corpo.cor ?? "").trim().slice(0, 80) || "bg-gray-100 text-gray-800",
    descricao: String(corpo.descricao ?? "").trim().slice(0, 2000) || null,
    acoes: comRequisitos(corpo.acoes),
    limites: limparLimites(corpo.limites),
  };
};

const nomeEmUso = async (nome, menosChave) =>
  Perfil.findOne({
    where: { nome: { [Op.iLike]: nome }, ...(menosChave ? { chave: { [Op.ne]: menosChave } } : {}) },
  });

// Quem gerencia perfis sem acesso total não mexe no próprio perfil (senão
// se daria qualquer permissão)
const barrarProprioPerfil = (usuario, chave) => {
  if (!ehPerfilAcessoTotal(usuario.role) && usuario.role === chave) {
    throw erro(403, "Você não pode mudar o seu próprio perfil. Peça a um administrador.");
  }
};

const contarUsuarios = async () => {
  const linhas = await Usuario.findAll({
    attributes: ["role", "ativo", [Usuario.sequelize.fn("COUNT", Usuario.sequelize.col("id")), "total"]],
    group: ["role", "ativo"],
    raw: true,
  });
  const mapa = {};
  for (const l of linhas) {
    mapa[l.role] = mapa[l.role] || { ativos: 0, inativos: 0 };
    mapa[l.role][l.ativo ? "ativos" : "inativos"] += Number(l.total);
  }
  return mapa;
};

// GET /api/perfis — todos logados veem nome/cor; quem gerencia perfis vê
// também as permissões e quantos usuários cada perfil tem
export const listarPerfis = async (req, res) => {
  try {
    const gerencia = temAcao(req.usuario, "perfis.gerenciar");
    const contagem = gerencia ? await contarUsuarios() : {};
    res.json(
      listaDePerfis().map((p) => ({
        chave: p.chave,
        nome: p.nome,
        nomeCurto: p.nomeCurto,
        cor: p.cor,
        descricao: p.descricao,
        acessoTotal: p.acessoTotal,
        fixo: p.fixo,
        ordem: p.ordem,
        // Para o cadastro de usuário: entra em todas as lojas, ou trabalha
        // nas lojas marcadas (registra movimentação/visita)
        todasAsLojas: p.acessoTotal || (p.acoes || []).includes("lojas.todas"),
        trabalhaEmLojas:
          !p.acessoTotal && (p.acoes || []).some((c) => c === "movimentacoes.registrar" || c === "visitas.registrar"),
        ...(gerencia
          ? { acoes: p.acessoTotal ? [] : p.acoes, limites: p.limites, usuarios: contagem[p.chave] || { ativos: 0, inativos: 0 } }
          : {}),
      })),
    );
  } catch (e) {
    responder(res, e, "Erro ao listar perfis");
  }
};

// GET /api/perfis/catalogo — as permissões que dá para marcar
export const catalogoDePerfis = obterCatalogo;

// POST /api/perfis { nome, nomeCurto, cor, descricao, acoes, limites }
export const criarPerfil = async (req, res) => {
  try {
    const dados = lerCorpo(req.body);
    if (await nomeEmUso(dados.nome)) throw erro(409, `Já existe um perfil chamado "${dados.nome}".`);
    const base = chaveDoNome(dados.nome);
    let chave = base;
    for (let i = 2; await Perfil.findByPk(chave); i++) chave = `${base}_${i}`;
    const maiorOrdem = Math.max(0, ...listaDePerfis().map((p) => p.ordem || 0));
    const perfil = await Perfil.create({
      ...dados,
      chave,
      acessoTotal: false,
      fixo: false,
      ordem: maiorOrdem + 1,
      novidadesAplicadas: PERMISSOES_NOVAS.map((n) => n.id),
    });
    await recarregarPerfis();
    res.status(201).json(perfil);
  } catch (e) {
    responder(res, e, "Erro ao criar perfil");
  }
};

// PUT /api/perfis/:chave
export const atualizarPerfil = async (req, res) => {
  try {
    const perfil = await Perfil.findByPk(req.params.chave);
    if (!perfil) throw erro(404, "Perfil não encontrado.");
    if (perfil.fixo || perfil.acessoTotal) throw erro(403, `${perfil.nome} é fixo: tem tudo liberado e não pode ser mudado.`);
    barrarProprioPerfil(req.usuario, perfil.chave);
    const dados = lerCorpo({ ...perfil.toJSON(), ...req.body });
    if (await nomeEmUso(dados.nome, perfil.chave)) throw erro(409, `Já existe um perfil chamado "${dados.nome}".`);
    await perfil.update(dados);
    await recarregarPerfis();
    res.json(perfil);
  } catch (e) {
    responder(res, e, "Erro ao salvar perfil");
  }
};

// DELETE /api/perfis/:chave — só sem nenhum usuário (ativo ou desativado)
export const excluirPerfil = async (req, res) => {
  try {
    const perfil = await Perfil.findByPk(req.params.chave);
    if (!perfil) throw erro(404, "Perfil não encontrado.");
    if (perfil.fixo || perfil.acessoTotal) throw erro(403, `${perfil.nome} é fixo e não pode ser excluído.`);
    barrarProprioPerfil(req.usuario, perfil.chave);
    const usuarios = await Usuario.findAll({ where: { role: perfil.chave }, attributes: ["nome", "ativo"], order: [["nome", "ASC"]] });
    if (usuarios.length) {
      const nomes = usuarios.slice(0, 8).map((u) => `${u.nome}${u.ativo ? "" : " (desativado)"}`);
      return res.status(409).json({
        error: `${perfil.nome} ainda tem ${usuarios.length} usuário(s): ${nomes.join(", ")}${usuarios.length > 8 ? "..." : ""}. Troque o perfil deles antes de excluir.`,
        usuarios: usuarios.map((u) => ({ nome: u.nome, ativo: u.ativo })),
      });
    }
    await perfil.destroy();
    await recarregarPerfis();
    res.json({ ok: true });
  } catch (e) {
    responder(res, e, "Erro ao excluir perfil");
  }
};
