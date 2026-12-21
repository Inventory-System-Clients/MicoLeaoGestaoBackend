import { Op } from "sequelize";
import { TIPO_PREMIO } from "../utils/tipoProduto.js";
import {
  Loja,
  Maquina,
  Movimentacao,
  MovimentacaoProduto,
  Produto,
  EstoqueLoja,
  UsuarioLoja, Shopping } from "../models/index.js";
import { lojaDoEstoque } from "../utils/estoqueCompartilhado.js";
import { temAcao } from "../permissoes/acessos.js";
import { registrarMovimentacao } from "./movimentacaoController.js";
import { marcarChegadaPelaMovimentacaoNaAgenda } from "../services/agendaVisitas.js";
import { analisarFotoPelucias } from "./assistenteIaController.js";

// Fotos da movimentação vêm do Cloudinary (upload direto do navegador)
const URL_FOTO_VALIDA = /^https:\/\/res\.cloudinary\.com\//;

// Movimentação em passos (tela do Consultor de Vendas): escolhe a loja e a
// máquina, e faz a visita como um checklist — foto do relógio com IN/OUT,
// abastecimento, movimentação, limpeza do vidro, recolhimento de fichas,
// limpeza do piso e conferência final (portas, cadeados, chaves).
// Só nas lojas escolhidas no cadastro do usuário (ou todas, com lojas.todas).

const PASSOS_OBRIGATORIOS = ["limpezaVidro", "limpezaPiso", "portas", "cadeados", "chaves"];

// Fichas que ficaram na máquina sem recolher: soma das movimentações mais
// recentes marcadas como "não recolhidas", até a última que recolheu.
// Movimentação antiga (sem checklist, do roteiro) conta como recolhida.
const fichasPendentes = async (maquinaId) => {
  const recentes = await Movimentacao.findAll({
    where: { maquinaId },
    order: [["dataColeta", "DESC"]],
    attributes: ["fichas", "checklist"],
    limit: 60,
  });
  let total = 0;
  let movimentacoes = 0;
  for (const mov of recentes) {
    if (mov.checklist?.recolhimentoFichas !== false) break;
    total += Number(mov.fichas) || 0;
    movimentacoes += 1;
  }
  return { total, movimentacoes };
};
const inicioDeHojeEmBrasilia = () =>
  new Date(`${new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)}T00:00:00.000-03:00`);

const lojasDoUsuario = async (usuario) => {
  if (temAcao(usuario, "lojas.todas")) return null; // null = todas
  const vinculos = await UsuarioLoja.findAll({ where: { usuarioId: usuario.id }, attributes: ["lojaId"] });
  return vinculos.map((v) => v.lojaId);
};

const podeNaLoja = async (usuario, lojaId) => {
  const permitidas = await lojasDoUsuario(usuario);
  return permitidas === null || permitidas.includes(lojaId);
};

const visitaController = {
  // Lojas do usuário com as máquinas e se já tiveram movimentação hoje
  async lojas(req, res) {
    try {
      const permitidas = await lojasDoUsuario(req.usuario);
      const where = { ativo: true };
      if (permitidas !== null) where.id = permitidas;
      const lojas = await Loja.findAll({
        where,
        attributes: ["id", "nome", "cidade", "tipo", "shoppingId"],
        include: [
          { model: Shopping, as: "shopping", attributes: ["id", "nome"], required: false },
          {
            model: Maquina,
            as: "maquinas",
            required: false,
            where: { ativo: true },
            attributes: ["id", "codigo", "nome", "tipo", "capacidadePadrao", "statusOperacao", "lojaId"],
          },
        ],
        order: [["nome", "ASC"]],
      });
      const maquinaIds = lojas.flatMap((loja) => loja.maquinas.map((m) => m.id));
      const feitasHoje = new Set(
        maquinaIds.length
          ? (
              await Movimentacao.findAll({
                where: { maquinaId: maquinaIds, dataColeta: { [Op.gte]: inicioDeHojeEmBrasilia() } },
                attributes: ["maquinaId"],
              })
            ).map((m) => m.maquinaId)
          : [],
      );
      res.json(
        lojas.map((loja) => ({
          ...loja.toJSON(),
          maquinas: loja.maquinas
            .map((m) => ({ ...m.toJSON(), feitaHoje: feitasHoje.has(m.id) }))
            .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true })),
        })),
      );
    } catch (error) {
      console.error("Erro ao listar lojas da movimentação:", error);
      res.status(500).json({ error: "Erro ao carregar as lojas" });
    }
  },

  // Dados da máquina para a visita: última movimentação, produto da máquina
  // e o estoque da loja (de onde sai o abastecimento)
  async maquina(req, res) {
    try {
      const maquina = await Maquina.findByPk(req.params.id, {
        attributes: [
          "id",
          "codigo",
          "nome",
          "tipo",
          "capacidadePadrao",
          "lojaId",
          "entregaPremio",
          "produtosDaMaquina",
          "produtoId",
        ],
      });
      if (!maquina) return res.status(404).json({ error: "Máquina não encontrada" });
      if (!(await podeNaLoja(req.usuario, maquina.lojaId))) {
        return res.status(403).json({ error: "Você não tem acesso a essa loja." });
      }
      const [ultima, estoque, produtoDaMaquina] = await Promise.all([
        Movimentacao.findOne({
          where: { maquinaId: maquina.id },
          order: [["dataColeta", "DESC"]],
          attributes: ["id", "dataColeta", "contadorIn", "contadorOut", "totalPos", "fichas"],
          include: [{ model: MovimentacaoProduto, as: "detalhesProdutos", attributes: ["produtoId"] }],
        }),
        EstoqueLoja.findAll({
          where: { lojaId: await lojaDoEstoque(maquina.lojaId), quantidade: { [Op.gt]: 0 } },
          attributes: ["produtoId", "quantidade"],
          // Só prêmio vai na máquina (limpeza etc. fica no estoque da loja)
          include: [{ model: Produto, as: "produto", attributes: ["id", "nome", "codigo", "subcategoria"], where: { tipo: TIPO_PREMIO } }],
        }),
        maquina.produtoId
          ? { id: maquina.produtoId }
          : maquina.nome
            ? Produto.findOne({ where: { nome: { [Op.iLike]: maquina.nome.trim() } }, attributes: ["id"] })
            : null,
      ]);
      const produtoSugeridoId =
        produtoDaMaquina?.id || ultima?.detalhesProdutos?.[0]?.produtoId || null;
      const lista = estoque
        .filter((item) => item.produto)
        .map((item) => ({
          produtoId: item.produtoId,
          nome: item.produto.nome,
          codigo: item.produto.codigo,
          quantidade: Number(item.quantidade),
        }));
      // O produto cadastrado na máquina sempre aparece (já escolhido), mesmo
      // sem estoque na loja — aí mostra "0 na loja"
      if (produtoSugeridoId && !lista.some((item) => item.produtoId === produtoSugeridoId)) {
        const produto = await Produto.findByPk(produtoSugeridoId, { attributes: ["id", "nome", "codigo"] });
        if (produto) {
          lista.push({ produtoId: produto.id, nome: produto.nome, codigo: produto.codigo, quantidade: 0 });
        }
      }
      // Máquina com mais de um produto: cada produto com o padrão, o que tem
      // na loja e quanto ficou dele na última movimentação (pra calcular o
      // que saiu e sugerir o abastecimento)
      let produtosDaMaquina = [];
      const listaCadastro = maquina.produtosDaMaquina || [];
      if (listaCadastro.length) {
        const ids = listaCadastro.map((item) => item.produtoId);
        const [produtos, estoqueDeles, anteriores] = await Promise.all([
          Produto.findAll({ where: { id: ids }, attributes: ["id", "nome", "codigo"] }),
          EstoqueLoja.findAll({
            where: { lojaId: await lojaDoEstoque(maquina.lojaId), produtoId: ids },
            attributes: ["produtoId", "quantidade"],
          }),
          MovimentacaoProduto.findAll({
            where: { produtoId: ids, quantidadeAtual: { [Op.ne]: null } },
            attributes: ["produtoId", "quantidadeAtual", "quantidadeAbastecida", "retiradaProduto", "createdAt"],
            include: [
              {
                model: Movimentacao,
                where: { maquinaId: maquina.id },
                attributes: [],
              },
            ],
            order: [["createdAt", "DESC"]],
            limit: 100,
          }),
        ]);
        produtosDaMaquina = listaCadastro
          .map((item) => {
            const produto = produtos.find((p) => p.id === item.produtoId);
            if (!produto) return null;
            const estoqueItem = estoqueDeles.find((e) => e.produtoId === item.produtoId);
            const anterior = anteriores.find((a) => a.produtoId === item.produtoId);
            return {
              produtoId: produto.id,
              nome: produto.nome,
              codigo: produto.codigo,
              padrao: item.padrao ?? null,
              naLoja: Number(estoqueItem?.quantidade || 0),
              ficouNaUltima: anterior
                ? Math.max(
                    0,
                    Number(anterior.quantidadeAtual) +
                      Number(anterior.quantidadeAbastecida || 0) -
                      Number(anterior.retiradaProduto || 0),
                  )
                : null,
            };
          })
          .filter(Boolean);
      }
      res.json({
        maquina,
        ultima,
        produtosDaMaquina,
        produtoSugeridoId,
        fichasPendentes: await fichasPendentes(maquina.id),
        estoque: lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
      });
    } catch (error) {
      console.error("Erro ao carregar máquina da movimentação:", error);
      res.status(500).json({ error: "Erro ao carregar a máquina" });
    }
  },

  // Salva a visita: confere loja e checklist, e grava pela mesma regra da
  // movimentação de sempre (contadores, estoque da loja, faturamento)
  async registrar(req, res, next) {
    try {
      const maquina = await Maquina.findByPk(req.body.maquinaId, { attributes: ["id", "lojaId", "entregaPremio"] });
      if (!maquina) return res.status(404).json({ error: "Máquina não encontrada" });
      if (!(await podeNaLoja(req.usuario, maquina.lojaId))) {
        return res.status(403).json({ error: "Você não tem acesso a essa loja." });
      }
      if (!req.body.fotoRelogioUrl) {
        return res.status(400).json({ error: "Tire a foto do relógio antes de salvar." });
      }
      const checklist = req.body.checklist || {};
      const faltando = PASSOS_OBRIGATORIOS.filter((passo) => checklist[passo] !== true);
      if (faltando.length) {
        return res.status(400).json({ error: "Complete todos os passos do checklist antes de salvar.", faltando });
      }
      // Recolhimento de fichas é opcional: se recolheu, leva as do dia e as
      // que ficaram de movimentações anteriores sem recolher
      const recolheu = checklist.recolhimentoFichas === true;
      const pendentes = await fichasPendentes(maquina.id);
      const fichasDoDia = Math.max(0, Math.floor(Number(req.body.fichas) || 0));
      req.body.checklist = {
        ...Object.fromEntries(PASSOS_OBRIGATORIOS.map((passo) => [passo, true])),
        recolhimentoFichas: recolheu,
        fichasPendentesAntes: pendentes.total,
        fichasRecolhidas: recolheu ? pendentes.total + fichasDoDia : 0,
        // Foto final das pelúcias e o que a IA disse (só aviso)
        fotoFinalUrl: URL_FOTO_VALIDA.test(checklist.fotoFinalUrl || "") ? checklist.fotoFinalUrl : null,
        analiseFotoFinal:
          checklist.analiseFotoFinal && typeof checklist.analiseFotoFinal === "object"
            ? {
                todasDeFrente: checklist.analiseFotoFinal.todasDeFrente === true,
                mensagem: String(checklist.analiseFotoFinal.mensagem || "").slice(0, 300),
              }
            : null,
      };
      // Máquina que não entrega prêmio: sem contador OUT, sem abastecimento
      // e sem produto (só o contador IN e as fichas contam)
      if (maquina.entregaPremio === false) {
        Object.assign(req.body, {
          totalPre: 0,
          sairam: 0,
          abastecidas: 0,
          totalPos: 0,
          contadorOut: null,
          retiradaEstoque: false,
          produtos: [],
        });
      }
      // Movimentação salva na loja = chegou nela (visita da agenda do dia)
      const responder = res.json.bind(res);
      res.json = (corpo) => {
        if (res.statusCode < 400) {
          // Agenda do dia: chegou na visita dessa loja
          marcarChegadaPelaMovimentacaoNaAgenda(req.usuario.id, maquina.lojaId).catch((erro) =>
            console.error("Erro ao marcar chegada na visita:", erro.message),
          );
        }
        return responder(corpo);
      };
      return registrarMovimentacao(req, res, next);
    } catch (error) {
      console.error("Erro ao registrar movimentação em passos:", error);
      res.status(500).json({ error: "Erro ao salvar a movimentação" });
    }
  },
};

// IA confere se as pelúcias estão de frente na foto final (só aviso)
visitaController.analisarFoto = async (req, res) => {
  const fotoUrl = String(req.body?.fotoUrl || "");
  if (!URL_FOTO_VALIDA.test(fotoUrl)) {
    return res.status(400).json({ error: "Foto inválida." });
  }
  try {
    const analise = await analisarFotoPelucias({ imagemUrl: fotoUrl });
    res.json({ disponivel: true, ...analise });
  } catch (error) {
    console.error("Erro ao analisar foto das pelúcias:", error.message);
    // Sem IA (sem chave, fora do ar): segue sem aviso, não trava a visita
    res.json({ disponivel: false, mensagem: "Não foi possível analisar a foto agora." });
  }
};

export default visitaController;
