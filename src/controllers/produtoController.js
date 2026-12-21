import { Op } from "sequelize";
import { CategoriaProduto, Maquina, Produto, ProdutoCustoHistorico, SubcategoriaProduto, TipoProduto, Usuario } from "../models/index.js";
import { TIPO_PREMIO } from "../utils/tipoProduto.js";
import { sequelize } from "../database/connection.js";
import { gerarSkuProduto } from "../utils/skuProduto.js";
import { registrarTrocaCustoProduto } from "../services/custoProdutoService.js";
import { sincronizarNomeNasMaquinas } from "../services/vinculoMaquinaProduto.js";
import {
  buscarNomeRepetido,
  chaveNome,
  mensagemNomeRepetido,
} from "../utils/nomeCadastro.js";

const normalizarCusto = (valor) => {
  if (valor === undefined || valor === null || valor === "") return null;
  const numero = Number(String(valor).replace(",", "."));
  if (!Number.isFinite(numero) || numero < 0) return NaN;
  return Number(numero.toFixed(2));
};

// Subcategoria escolhida no produto: vazia = sem subcategoria; senão precisa
// estar cadastrada dentro da categoria do produto. Devolve o nome cadastrado.
const resolverSubcategoria = async (categoria, subcategoria) => {
  const nome = String(subcategoria ?? "").trim();
  if (!nome) return { nome: null };
  const cat = String(categoria ?? "").trim();
  const erro = { erro: `A subcategoria "${nome}" não é da categoria "${cat || "(sem categoria)"}". Escolha outra ou cadastre em Subcategorias.` };
  if (!cat) return erro;
  const categoriaCadastrada = await CategoriaProduto.findOne({
    where: sequelize.where(sequelize.fn("lower", sequelize.col("nome")), cat.toLowerCase()),
  });
  if (!categoriaCadastrada) return erro;
  const encontrada = await SubcategoriaProduto.findOne({
    where: {
      [Op.and]: [{ categoriaId: categoriaCadastrada.id }, sequelize.where(sequelize.fn("lower", sequelize.col("nome")), nome.toLowerCase())],
    },
  });
  return encontrada ? { nome: encontrada.nome } : erro;
};

// US06 - Listar produtos
export const listarProdutos = async (req, res) => {
  try {
    const { categoria, subcategoria, incluirInativos, tipo } = req.query;
    const where = {};
    // ?tipo=Prêmio (telas de máquina) ou ?tipo=Limpeza
    if (tipo) {
      where.tipo = tipo;
    }

    if (categoria) {
      where.categoria = categoria;
    }
    if (subcategoria) {
      where.subcategoria = subcategoria;
    }

    // Por padrão, só mostra produtos ativos
    // Para ver inativos, passar ?incluirInativos=true
    if (incluirInativos !== "true") {
      where.ativo = true;
    }

    const produtos = await Produto.findAll({
      where,
      order: [["nome", "ASC"]],
    });

    res.json(produtos);
  } catch (error) {
    console.error("Erro ao listar produtos:", error);
    res.status(500).json({ error: "Erro ao listar produtos" });
  }
};

// US06 - Obter produto por ID
export const obterProduto = async (req, res) => {
  try {
    const produto = await Produto.findByPk(req.params.id);

    if (!produto) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    const historicoCustos = await ProdutoCustoHistorico.findAll({
      where: { produtoId: produto.id },
      order: [["vigenteDesde", "DESC"]],
      include: [{ model: Usuario, as: "usuario", attributes: ["id", "nome"] }],
    });

    res.json({ ...produto.toJSON(), historicoCustos });
  } catch (error) {
    console.error("Erro ao obter produto:", error);
    res.status(500).json({ error: "Erro ao obter produto" });
  }
};

// US06 - Criar produto
export const criarProduto = async (req, res) => {
  try {
    // O SKU (`codigo`) não é mais digitado: o sistema gera (utils/skuProduto.js)
    const {
      nome,
      descricao,
      categoria,
      subcategoria,
      tamanho,
      emoji,
      preco,
      custoUnitario,
      estoqueAtual,
      estoqueMinimo,
      imagemUrl,
      ativo,
      tipo,
    } = req.body;

    const custoNormalizado = normalizarCusto(custoUnitario);
    if (Number.isNaN(custoNormalizado)) {
      return res.status(400).json({ error: "Custo unitário inválido" });
    }

    const tipoFinal = await resolverTipo(tipo);
    if (tipoFinal.erro) return res.status(400).json({ error: tipoFinal.erro });

    const sub = await resolverSubcategoria(categoria, subcategoria);
    if (sub.erro) return res.status(400).json({ error: sub.erro });

    if (!nome || !String(nome).trim()) {
      return res.status(400).json({ error: "Nome do produto é obrigatório" });
    }

    const nomeRepetido = await buscarNomeRepetido(Produto, nome);
    if (nomeRepetido) {
      return res
        .status(400)
        .json({ error: mensagemNomeRepetido("um produto", nomeRepetido) });
    }

    const produto = await sequelize.transaction(async (transaction) =>
      Produto.create(
        {
          codigo: await gerarSkuProduto(transaction),
          nome,
          descricao,
          categoria,
          subcategoria: sub.nome,
          tamanho,
          emoji,
          preco,
          custoUnitario: custoNormalizado ?? undefined,
          estoqueAtual,
          estoqueMinimo,
          imagemUrl,
          ativo,
          tipo: tipoFinal.nome,
        },
        { transaction },
      ),
    );

    await registrarTrocaCustoProduto({
      produtoId: produto.id,
      custoAnterior: 0,
      custoNovo: custoNormalizado,
      usuarioId: req.usuario?.id,
    });

    res.locals.entityId = produto.id;
    res.status(201).json(produto);
  } catch (error) {
    console.error("Erro ao criar produto:", error);
    res.status(500).json({ error: "Erro ao criar produto" });
  }
};

// US06 - Atualizar produto
export const atualizarProduto = async (req, res) => {
  try {
    const produto = await Produto.findByPk(req.params.id);

    if (!produto) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    // SKU (`codigo`) é do sistema: não muda na edição
    const {
      nome,
      descricao,
      categoria,
      subcategoria,
      tamanho,
      emoji,
      preco,
      custoUnitario,
      estoqueAtual,
      estoqueMinimo,
      imagemUrl,
      ativo,
      tipo,
    } = req.body;

    const custoNormalizado = normalizarCusto(custoUnitario);
    if (Number.isNaN(custoNormalizado)) {
      return res.status(400).json({ error: "Custo unitário inválido" });
    }

    const tipoFinal = tipo === undefined ? { nome: produto.tipo } : await resolverTipo(tipo);
    if (tipoFinal.erro) return res.status(400).json({ error: tipoFinal.erro });

    // Subcategoria: a enviada precisa ser da categoria; sem enviar, a atual
    // fica (ou sai, se a categoria mudou e ela não é da nova)
    const categoriaFinal = categoria ?? produto.categoria;
    let subcategoriaFinal = null;
    if (subcategoria !== undefined) {
      const sub = await resolverSubcategoria(categoriaFinal, subcategoria);
      if (sub.erro) return res.status(400).json({ error: sub.erro });
      subcategoriaFinal = sub.nome;
    } else if (produto.subcategoria) {
      const sub = await resolverSubcategoria(categoriaFinal, produto.subcategoria);
      subcategoriaFinal = sub.erro ? null : sub.nome;
    }

    if (nome !== undefined && nome !== null) {
      if (!String(nome).trim()) {
        return res.status(400).json({ error: "Nome do produto é obrigatório" });
      }
      // Só checa se o nome mudou de fato: duplicados antigos continuam editáveis
      if (chaveNome(nome) !== chaveNome(produto.nome)) {
        const nomeRepetido = await buscarNomeRepetido(Produto, nome, {
          ignorarId: produto.id,
        });
        if (nomeRepetido) {
          return res
            .status(400)
            .json({ error: mensagemNomeRepetido("um produto", nomeRepetido) });
        }
      }
    }

    const custoAnterior = produto.custoUnitario;
    const nomeAnterior = produto.nome;

    await produto.update({
      nome: nome ?? produto.nome,
      descricao: descricao ?? produto.descricao,
      categoria: categoriaFinal,
      subcategoria: subcategoriaFinal,
      tipo: tipoFinal.nome,
      tamanho: tamanho ?? produto.tamanho,
      emoji: emoji ?? produto.emoji,
      preco: preco ?? produto.preco,
      custoUnitario: custoNormalizado ?? produto.custoUnitario,
      estoqueAtual: estoqueAtual ?? produto.estoqueAtual,
      estoqueMinimo: estoqueMinimo ?? produto.estoqueMinimo,
      imagemUrl: imagemUrl ?? produto.imagemUrl,
      ativo: ativo ?? produto.ativo,
    });

    await registrarTrocaCustoProduto({
      produtoId: produto.id,
      custoAnterior,
      custoNovo: custoNormalizado,
      usuarioId: req.usuario?.id,
    });

    // Nome novo vai para as máquinas com esse produto: as ligadas pelo
    // cadastro e, por garantia, as antigas ainda só com o nome igual
    if (String(nomeAnterior || "").trim() && produto.nome !== nomeAnterior) {
      await sincronizarNomeNasMaquinas(produto);
      await Maquina.update(
        { nome: produto.nome, produtoId: produto.id },
        {
          where: {
            produtoId: null,
            entregaPremio: true,
            [Op.and]: [
              sequelize.where(
                sequelize.fn("lower", sequelize.fn("trim", sequelize.col("nome"))),
                String(nomeAnterior).trim().toLowerCase()
              ),
              {
                [Op.or]: [
                  { categoriaGeradora: null },
                  { categoriaGeradora: { [Op.ne]: "TROCADORA" } },
                ],
              },
            ],
          },
        }
      );
    }

    res.json(produto);
  } catch (error) {
    console.error("Erro ao atualizar produto:", error);
    res.status(500).json({ error: "Erro ao atualizar produto" });
  }
};

// US06 - Deletar produto (soft delete na 1ª vez, hard delete na 2ª)
export const deletarProduto = async (req, res) => {
  try {
    const produto = await Produto.findByPk(req.params.id);

    if (!produto) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    // Se já está inativo, deletar permanentemente
    if (!produto.ativo) {
      await produto.destroy();
      res.locals.entityId = req.params.id;
      return res.json({
        message: "Produto excluído permanentemente com sucesso",
        permanentDelete: true,
      });
    }

    // Se está ativo, apenas desativar (soft delete)
    await produto.update({ ativo: false });
    res.locals.entityId = produto.id;
    res.json({
      message:
        "Produto desativado com sucesso. Clique novamente para excluir permanentemente.",
      permanentDelete: false,
    });
  } catch (error) {
    console.error("Erro ao deletar produto:", error);
    res.status(500).json({ error: "Erro ao deletar produto" });
  }
};

// Categorias usadas nos produtos que ainda não estão cadastradas entram no
// cadastro (assim o cadastro sempre tem todas)
const sincronizarCategorias = async () => {
  const usadas = await Produto.findAll({
    attributes: [[sequelize.fn("DISTINCT", sequelize.col("categoria")), "categoria"]],
    where: { categoria: { [Op.ne]: null } },
    raw: true,
  });
  const cadastradas = await CategoriaProduto.findAll({ attributes: ["nome"], raw: true });
  const nomes = new Set(cadastradas.map((c) => c.nome.trim().toLowerCase()));
  for (const { categoria } of usadas) {
    const nome = String(categoria || "").trim();
    if (nome && !nomes.has(nome.toLowerCase())) {
      await CategoriaProduto.create({ nome: nome.slice(0, 50) }).catch(() => {});
      nomes.add(nome.toLowerCase());
    }
  }
};

// Nomes das categorias (cadastradas + usadas), em ordem
// ---------- Tipos de produto (Prêmio, Limpeza...) ----------
const nomeDoTipo = (valor) => String(valor || "").trim().replace(/\s+/g, " ").slice(0, 40);
const ehPremio = (nome) => nomeDoTipo(nome).toLowerCase() === TIPO_PREMIO.toLowerCase();
const tipoPorNome = (nome, extra = {}) =>
  TipoProduto.findOne({ where: { [Op.and]: [sequelize.where(sequelize.fn("lower", sequelize.col("nome")), nome.toLowerCase()), extra] } });

// Tipo enviado no produto: vazio = Prêmio; precisa estar cadastrado
const resolverTipo = async (valor) => {
  const nome = nomeDoTipo(valor);
  if (!nome) return { nome: TIPO_PREMIO };
  const tipo = await tipoPorNome(nome);
  if (!tipo) return { erro: `Tipo "${nome}" não está cadastrado.` };
  return { nome: tipo.nome };
};

export const listarTipos = async (req, res) => {
  try {
    const tipos = await TipoProduto.findAll({ attributes: ["nome"], order: [["nome", "ASC"]], raw: true });
    res.json(tipos.map((t) => t.nome));
  } catch (error) {
    console.error("Erro ao listar tipos:", error);
    res.status(500).json({ error: "Erro ao listar tipos" });
  }
};

export const listarCadastroTipos = async (req, res) => {
  try {
    const [tipos, contagem] = await Promise.all([
      TipoProduto.findAll({ order: [["nome", "ASC"]] }),
      Produto.findAll({ attributes: ["tipo", [sequelize.fn("COUNT", sequelize.col("id")), "total"]], group: ["tipo"], raw: true }),
    ]);
    const porNome = new Map(contagem.map((c) => [String(c.tipo).trim().toLowerCase(), Number(c.total)]));
    res.json(
      tipos.map((t) => ({ id: t.id, nome: t.nome, produtos: porNome.get(t.nome.trim().toLowerCase()) || 0, fixo: ehPremio(t.nome) })),
    );
  } catch (error) {
    console.error("Erro ao listar tipos:", error);
    res.status(500).json({ error: "Erro ao listar tipos" });
  }
};

export const criarTipo = async (req, res) => {
  try {
    const nome = nomeDoTipo(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome do tipo." });
    if (await tipoPorNome(nome)) return res.status(400).json({ error: "Já existe um tipo com esse nome." });
    res.status(201).json(await TipoProduto.create({ nome }));
  } catch (error) {
    console.error("Erro ao criar tipo:", error);
    res.status(500).json({ error: "Erro ao criar tipo" });
  }
};

// Renomear: os produtos desse tipo passam para o nome novo. Prêmio é fixo.
export const renomearTipo = async (req, res) => {
  try {
    const tipo = await TipoProduto.findByPk(req.params.id);
    if (!tipo) return res.status(404).json({ error: "Tipo não encontrado" });
    if (ehPremio(tipo.nome)) return res.status(400).json({ error: "O tipo Prêmio é do sistema e não muda de nome." });
    const nome = nomeDoTipo(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome do tipo." });
    if (ehPremio(nome) || (await tipoPorNome(nome, { id: { [Op.ne]: tipo.id } }))) {
      return res.status(400).json({ error: "Já existe um tipo com esse nome." });
    }
    const antigo = tipo.nome;
    await sequelize.transaction(async (transaction) => {
      await tipo.update({ nome }, { transaction });
      await Produto.update(
        { tipo: nome },
        { where: sequelize.where(sequelize.fn("lower", sequelize.fn("trim", sequelize.col("tipo"))), antigo.trim().toLowerCase()), transaction },
      );
    });
    res.json(tipo);
  } catch (error) {
    console.error("Erro ao renomear tipo:", error);
    res.status(500).json({ error: "Erro ao renomear tipo" });
  }
};

// Excluir: só se nenhum produto usa. Prêmio é fixo.
export const excluirTipo = async (req, res) => {
  try {
    const tipo = await TipoProduto.findByPk(req.params.id);
    if (!tipo) return res.status(404).json({ error: "Tipo não encontrado" });
    if (ehPremio(tipo.nome)) return res.status(400).json({ error: "O tipo Prêmio é do sistema e não pode ser excluído." });
    const usando = await Produto.count({
      where: sequelize.where(sequelize.fn("lower", sequelize.fn("trim", sequelize.col("tipo"))), tipo.nome.trim().toLowerCase()),
    });
    if (usando) {
      return res.status(400).json({ error: `${usando} produto(s) são desse tipo. Troque o tipo deles antes de excluir.` });
    }
    await tipo.destroy();
    res.json({ ok: true });
  } catch (error) {
    console.error("Erro ao excluir tipo:", error);
    res.status(500).json({ error: "Erro ao excluir tipo" });
  }
};

export const listarCategorias = async (req, res) => {
  try {
    await sincronizarCategorias();
    const categorias = await CategoriaProduto.findAll({ attributes: ["nome"], order: [["nome", "ASC"]], raw: true });
    res.json(categorias.map((c) => c.nome));
  } catch (error) {
    console.error("Erro ao listar categorias:", error);
    res.status(500).json({ error: "Erro ao listar categorias" });
  }
};

// ---------- Cadastro de categorias ----------
const nomeDaCategoria = (valor) => String(valor || "").trim().replace(/\s+/g, " ").slice(0, 50);

export const listarCadastroCategorias = async (req, res) => {
  try {
    await sincronizarCategorias();
    const [categorias, contagem] = await Promise.all([
      CategoriaProduto.findAll({ order: [["nome", "ASC"]] }),
      Produto.findAll({
        attributes: ["categoria", [sequelize.fn("COUNT", sequelize.col("id")), "total"]],
        where: { categoria: { [Op.ne]: null } },
        group: ["categoria"],
        raw: true,
      }),
    ]);
    const porNome = new Map(contagem.map((c) => [String(c.categoria).trim().toLowerCase(), Number(c.total)]));
    res.json(categorias.map((c) => ({ id: c.id, nome: c.nome, produtos: porNome.get(c.nome.trim().toLowerCase()) || 0 })));
  } catch (error) {
    console.error("Erro ao listar categorias:", error);
    res.status(500).json({ error: "Erro ao listar categorias" });
  }
};

export const criarCategoria = async (req, res) => {
  try {
    const nome = nomeDaCategoria(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome da categoria." });
    const existe = await CategoriaProduto.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("nome")), nome.toLowerCase()) });
    if (existe) return res.status(400).json({ error: "Já existe uma categoria com esse nome." });
    const categoria = await CategoriaProduto.create({ nome });
    res.status(201).json(categoria);
  } catch (error) {
    console.error("Erro ao criar categoria:", error);
    res.status(500).json({ error: "Erro ao criar categoria" });
  }
};

// Renomear: os produtos dessa categoria passam para o nome novo
export const renomearCategoria = async (req, res) => {
  try {
    const categoria = await CategoriaProduto.findByPk(req.params.id);
    if (!categoria) return res.status(404).json({ error: "Categoria não encontrada" });
    const nome = nomeDaCategoria(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome da categoria." });
    const outra = await CategoriaProduto.findOne({
      where: { [Op.and]: [sequelize.where(sequelize.fn("lower", sequelize.col("nome")), nome.toLowerCase()), { id: { [Op.ne]: categoria.id } }] },
    });
    if (outra) return res.status(400).json({ error: "Já existe uma categoria com esse nome." });
    const antigo = categoria.nome;
    await sequelize.transaction(async (transaction) => {
      await categoria.update({ nome }, { transaction });
      await Produto.update(
        { categoria: nome },
        { where: sequelize.where(sequelize.fn("lower", sequelize.fn("trim", sequelize.col("categoria"))), antigo.trim().toLowerCase()), transaction },
      );
    });
    res.json(categoria);
  } catch (error) {
    console.error("Erro ao renomear categoria:", error);
    res.status(500).json({ error: "Erro ao renomear categoria" });
  }
};

// Excluir: só se nenhum produto usa
export const excluirCategoria = async (req, res) => {
  try {
    const categoria = await CategoriaProduto.findByPk(req.params.id);
    if (!categoria) return res.status(404).json({ error: "Categoria não encontrada" });
    const usando = await Produto.count({
      where: sequelize.where(sequelize.fn("lower", sequelize.fn("trim", sequelize.col("categoria"))), categoria.nome.trim().toLowerCase()),
    });
    if (usando) {
      return res.status(400).json({ error: `${usando} produto(s) usam essa categoria. Troque a categoria deles antes de excluir.` });
    }
    await SubcategoriaProduto.destroy({ where: { categoriaId: categoria.id } });
    await categoria.destroy();
    res.json({ ok: true });
  } catch (error) {
    console.error("Erro ao excluir categoria:", error);
    res.status(500).json({ error: "Erro ao excluir categoria" });
  }
};

// ---------- Subcategorias (dentro de cada categoria) ----------
const lowerTrim = (coluna) => sequelize.fn("lower", sequelize.fn("trim", sequelize.col(coluna)));
const produtosDaSubcategoria = (categoriaNome, subNome) => ({
  [Op.and]: [
    sequelize.where(lowerTrim("categoria"), categoriaNome.trim().toLowerCase()),
    sequelize.where(lowerTrim("subcategoria"), subNome.trim().toLowerCase()),
  ],
});

// Lista simples (formulário do produto e filtro): [{ id, nome, categoria }]
export const listarSubcategorias = async (req, res) => {
  try {
    const subs = await SubcategoriaProduto.findAll({
      include: [{ model: CategoriaProduto, as: "categoria", attributes: ["nome"] }],
      order: [["nome", "ASC"]],
    });
    res.json(subs.map((s) => ({ id: s.id, nome: s.nome, categoria: s.categoria?.nome || null })));
  } catch (error) {
    console.error("Erro ao listar subcategorias:", error);
    res.status(500).json({ error: "Erro ao listar subcategorias" });
  }
};

// Cadastro: com quantos produtos usam cada uma
export const listarCadastroSubcategorias = async (req, res) => {
  try {
    const [subs, contagem] = await Promise.all([
      SubcategoriaProduto.findAll({
        include: [{ model: CategoriaProduto, as: "categoria", attributes: ["id", "nome"] }],
        order: [["nome", "ASC"]],
      }),
      Produto.findAll({
        attributes: ["categoria", "subcategoria", [sequelize.fn("COUNT", sequelize.col("id")), "total"]],
        where: { subcategoria: { [Op.ne]: null } },
        group: ["categoria", "subcategoria"],
        raw: true,
      }),
    ]);
    const chave = (c, s) => `${String(c || "").trim().toLowerCase()}|${String(s || "").trim().toLowerCase()}`;
    const porChave = new Map(contagem.map((c) => [chave(c.categoria, c.subcategoria), Number(c.total)]));
    res.json(
      subs.map((s) => ({
        id: s.id,
        nome: s.nome,
        categoriaId: s.categoriaId,
        categoria: s.categoria?.nome || null,
        produtos: porChave.get(chave(s.categoria?.nome, s.nome)) || 0,
      })),
    );
  } catch (error) {
    console.error("Erro ao listar subcategorias:", error);
    res.status(500).json({ error: "Erro ao listar subcategorias" });
  }
};

const subcategoriaRepetida = (categoriaId, nome, ignorarId) =>
  SubcategoriaProduto.findOne({
    where: {
      [Op.and]: [
        { categoriaId },
        sequelize.where(sequelize.fn("lower", sequelize.col("nome")), nome.toLowerCase()),
        ...(ignorarId ? [{ id: { [Op.ne]: ignorarId } }] : []),
      ],
    },
  });

export const criarSubcategoria = async (req, res) => {
  try {
    const categoria = await CategoriaProduto.findByPk(req.body.categoriaId || null).catch(() => null);
    if (!categoria) return res.status(400).json({ error: "Escolha a categoria." });
    const nome = nomeDaCategoria(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome da subcategoria." });
    if (await subcategoriaRepetida(categoria.id, nome)) {
      return res.status(400).json({ error: `Já existe a subcategoria "${nome}" em ${categoria.nome}.` });
    }
    const sub = await SubcategoriaProduto.create({ categoriaId: categoria.id, nome });
    res.status(201).json({ id: sub.id, nome: sub.nome, categoriaId: categoria.id, categoria: categoria.nome });
  } catch (error) {
    console.error("Erro ao criar subcategoria:", error);
    res.status(500).json({ error: "Erro ao criar subcategoria" });
  }
};

// Renomear: os produtos dessa subcategoria passam para o nome novo
export const renomearSubcategoria = async (req, res) => {
  try {
    const sub = await SubcategoriaProduto.findByPk(req.params.id, {
      include: [{ model: CategoriaProduto, as: "categoria", attributes: ["nome"] }],
    });
    if (!sub) return res.status(404).json({ error: "Subcategoria não encontrada" });
    const nome = nomeDaCategoria(req.body.nome);
    if (nome.length < 2) return res.status(400).json({ error: "Escreva o nome da subcategoria." });
    if (await subcategoriaRepetida(sub.categoriaId, nome, sub.id)) {
      return res.status(400).json({ error: `Já existe a subcategoria "${nome}" nessa categoria.` });
    }
    const antigo = sub.nome;
    await sequelize.transaction(async (transaction) => {
      await sub.update({ nome }, { transaction });
      if (sub.categoria?.nome) {
        await Produto.update({ subcategoria: nome }, { where: produtosDaSubcategoria(sub.categoria.nome, antigo), transaction });
      }
    });
    res.json({ id: sub.id, nome, categoriaId: sub.categoriaId });
  } catch (error) {
    console.error("Erro ao renomear subcategoria:", error);
    res.status(500).json({ error: "Erro ao renomear subcategoria" });
  }
};

// Excluir: só se nenhum produto usa
export const excluirSubcategoria = async (req, res) => {
  try {
    const sub = await SubcategoriaProduto.findByPk(req.params.id, {
      include: [{ model: CategoriaProduto, as: "categoria", attributes: ["nome"] }],
    });
    if (!sub) return res.status(404).json({ error: "Subcategoria não encontrada" });
    const usando = sub.categoria?.nome ? await Produto.count({ where: produtosDaSubcategoria(sub.categoria.nome, sub.nome) }) : 0;
    if (usando) {
      return res.status(400).json({ error: `${usando} produto(s) usam essa subcategoria. Troque a subcategoria deles antes de excluir.` });
    }
    await sub.destroy();
    res.json({ ok: true });
  } catch (error) {
    console.error("Erro ao excluir subcategoria:", error);
    res.status(500).json({ error: "Erro ao excluir subcategoria" });
  }
};
