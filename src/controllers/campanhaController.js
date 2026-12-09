// Campanhas: evento com período em que se registra tudo o que foi gasto
// (pessoas, veículos, outros gastos), as máquinas envolvidas (receita no
// período), as lojas/shoppings onde foi e as tarefas ligadas. Lucro calculado
// em services/campanhaResultado.js. Plano: PLANO_CAMPANHAS.md.
import { Op } from "sequelize";
import {
  Campanha,
  CampanhaPessoa,
  CampanhaVeiculo,
  CampanhaCusto,
  CampanhaMaquina,
  Tarefa,
  Usuario,
  Loja,
  Shopping,
  Maquina,
  Veiculo,
  GastoVariavel,
} from "../models/index.js";
import { calcularResultadoCampanha, sugestaoDaPessoa } from "../services/campanhaResultado.js";

const STATUS = ["PLANEJADA", "EM_ANDAMENTO", "CONCLUIDA", "CANCELADA"];
const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responder = (res, error, padrao) => {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(`${padrao}:`, error);
  return res.status(500).json({ error: padrao });
};

const numero = (valor, { min = 0, nulo = false } = {}) => {
  if (valor === null || valor === undefined || String(valor).trim() === "") return nulo ? null : 0;
  const n = Number(String(valor).replace(",", "."));
  if (!Number.isFinite(n) || n < min) throw erro(400, "Informe um valor válido.");
  return n;
};
const inteiro = (valor) => {
  if (valor === null || valor === undefined || String(valor).trim() === "") return null;
  const n = parseInt(valor, 10);
  if (!Number.isInteger(n) || n < 0) throw erro(400, "Informe um km válido.");
  return n;
};
const texto = (valor) => (valor === null || valor === undefined ? null : String(valor).trim() || null);
const listaIds = (valor) => [...new Set((Array.isArray(valor) ? valor : []).filter(Boolean).map(String))];

const INCLUIR_COMPLETA = [
  { model: Usuario, as: "responsavel", attributes: ["id", "nome"] },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome"] },
  { model: CampanhaPessoa, as: "pessoas", include: [{ model: Usuario, as: "usuario", attributes: ["id", "nome"] }] },
  { model: CampanhaVeiculo, as: "veiculos", include: [{ model: Veiculo, as: "veiculo", attributes: ["id", "nome", "modelo", "placa", "emoji"] }] },
  { model: CampanhaCusto, as: "custos" },
  {
    model: CampanhaMaquina,
    as: "maquinas",
    include: [{ model: Maquina, as: "maquina", attributes: ["id", "codigo", "nome", "tipo", "lojaId"] }],
  },
];

const carregar = async (id) => {
  const campanha = await Campanha.findByPk(id, {
    include: INCLUIR_COMPLETA,
    order: [
      [{ model: CampanhaCusto, as: "custos" }, "createdAt", "ASC"],
      [{ model: CampanhaPessoa, as: "pessoas" }, "createdAt", "ASC"],
    ],
  });
  if (!campanha) throw erro(404, "Campanha não encontrada.");
  return campanha;
};

// Nomes das lojas e shoppings (ficam como lista de ids na campanha)
const nomesDosLocais = async (campanhas) => {
  const lojaIds = [...new Set(campanhas.flatMap((c) => c.lojaIds || []))];
  const shoppingIds = [...new Set(campanhas.flatMap((c) => c.shoppingIds || []))];
  const [lojas, shoppings] = await Promise.all([
    lojaIds.length ? Loja.findAll({ where: { id: lojaIds }, attributes: ["id", "nome"], raw: true }) : [],
    shoppingIds.length ? Shopping.findAll({ where: { id: shoppingIds }, attributes: ["id", "nome"], raw: true }) : [],
  ]);
  return {
    lojas: new Map(lojas.map((l) => [String(l.id), l])),
    shoppings: new Map(shoppings.map((s) => [String(s.id), s])),
  };
};

const comLocais = (json, nomes) => ({
  ...json,
  lojas: (json.lojaIds || []).map((id) => nomes.lojas.get(String(id))).filter(Boolean),
  shoppings: (json.shoppingIds || []).map((id) => nomes.shoppings.get(String(id))).filter(Boolean),
});

const detalhar = async (campanha) => {
  const [resultado, tarefas, nomes] = await Promise.all([
    calcularResultadoCampanha(campanha),
    Tarefa.findAll({
      where: { campanhaId: campanha.id },
      attributes: ["id", "titulo", "data", "dataFim", "status", "responsavelId", "pessoasIds"],
      include: [{ model: Usuario, as: "responsavel", attributes: ["id", "nome"] }],
      order: [["data", "ASC"], ["id", "ASC"]],
    }),
    nomesDosLocais([campanha]),
  ]);
  return { ...comLocais(campanha.toJSON(), nomes), resultado, tarefas };
};

const lerCabecalho = async (corpo, atual = null) => {
  const nome = corpo.nome !== undefined ? String(corpo.nome || "").trim() : atual?.nome;
  if (!nome) throw erro(400, "Dê um nome para a campanha.");
  const dataInicio = corpo.dataInicio !== undefined ? corpo.dataInicio : atual?.dataInicio;
  const dataFim = corpo.dataFim !== undefined ? corpo.dataFim : atual?.dataFim;
  if (!DATA_VALIDA.test(dataInicio || "") || !DATA_VALIDA.test(dataFim || "")) throw erro(400, "Informe o início e o fim da campanha.");
  if (dataFim < dataInicio) throw erro(400, "O fim não pode ser antes do início.");
  const status = corpo.status !== undefined ? corpo.status : atual?.status || "PLANEJADA";
  if (!STATUS.includes(status)) throw erro(400, "Status inválido.");

  const dados = { nome: nome.slice(0, 150), dataInicio, dataFim, status };
  if (corpo.descricao !== undefined) dados.descricao = texto(corpo.descricao);
  if (corpo.observacoes !== undefined) dados.observacoes = texto(corpo.observacoes);
  if (corpo.responsavelId !== undefined) dados.responsavelId = corpo.responsavelId || null;
  if (corpo.lojaIds !== undefined) {
    dados.lojaIds = listaIds(corpo.lojaIds);
    if (dados.lojaIds.length && (await Loja.count({ where: { id: dados.lojaIds } })) !== dados.lojaIds.length) {
      throw erro(400, "Alguma loja escolhida não existe.");
    }
  }
  if (corpo.shoppingIds !== undefined) {
    dados.shoppingIds = listaIds(corpo.shoppingIds);
    if (dados.shoppingIds.length && (await Shopping.count({ where: { id: dados.shoppingIds } })) !== dados.shoppingIds.length) {
      throw erro(400, "Algum shopping escolhido não existe.");
    }
  }
  return dados;
};

// Item (pessoa/veículo/custo/máquina) da campanha certa
const carregarItem = async (Modelo, campanhaId, itemId) => {
  const item = await Modelo.findOne({ where: { id: itemId, campanhaId } });
  if (!item) throw erro(404, "Item não encontrado nesta campanha.");
  return item;
};

const dadosPessoa = async (corpo, atual = null) => {
  const usuarioId = corpo.usuarioId !== undefined ? corpo.usuarioId : atual?.usuarioId;
  if (!usuarioId || !(await Usuario.count({ where: { id: usuarioId } }))) throw erro(400, "Escolha a pessoa.");
  const horas = corpo.horas !== undefined ? numero(corpo.horas) : Number(atual?.horas || 0);
  const custoHora = corpo.custoHora !== undefined ? numero(corpo.custoHora) : Number(atual?.custoHora || 0);
  return {
    usuarioId,
    horas,
    custoHora,
    custoTotal: Number((horas * custoHora).toFixed(2)),
    origemHoras: ["PONTO", "MANUAL"].includes(corpo.origemHoras) ? corpo.origemHoras : atual?.origemHoras || "MANUAL",
    ...(corpo.observacao !== undefined ? { observacao: texto(corpo.observacao) } : {}),
  };
};

const dadosVeiculo = async (corpo, atual = null) => {
  const veiculoId = corpo.veiculoId !== undefined ? corpo.veiculoId : atual?.veiculoId;
  if (!veiculoId || !(await Veiculo.count({ where: { id: veiculoId } }))) throw erro(400, "Escolha o veículo.");
  const dados = { veiculoId };
  if (corpo.kmInicial !== undefined) dados.kmInicial = inteiro(corpo.kmInicial);
  if (corpo.kmFinal !== undefined) dados.kmFinal = inteiro(corpo.kmFinal);
  const kmI = dados.kmInicial !== undefined ? dados.kmInicial : atual?.kmInicial;
  const kmF = dados.kmFinal !== undefined ? dados.kmFinal : atual?.kmFinal;
  if (kmI !== null && kmI !== undefined && kmF !== null && kmF !== undefined && kmF < kmI) {
    throw erro(400, "O km final não pode ser menor que o inicial.");
  }
  if (corpo.valorCombustivel !== undefined) dados.valorCombustivel = numero(corpo.valorCombustivel);
  if (corpo.gastoVariavelIds !== undefined) {
    const ids = listaIds(corpo.gastoVariavelIds);
    if (ids.length && (await GastoVariavel.count({ where: { id: ids, veiculoId } })) !== ids.length) {
      throw erro(400, "Algum abastecimento marcado não é deste veículo.");
    }
    dados.gastoVariavelIds = ids;
  }
  if (corpo.observacao !== undefined) dados.observacao = texto(corpo.observacao);
  return dados;
};

const dadosCusto = (corpo, atual = null) => {
  const categoria = corpo.categoria !== undefined ? String(corpo.categoria || "").trim() : atual?.categoria;
  if (!categoria) throw erro(400, "Diga qual é o gasto (ex.: Montagem, Alimentação).");
  const data = corpo.data !== undefined ? corpo.data || null : atual?.data ?? null;
  if (data && !DATA_VALIDA.test(data)) throw erro(400, "Data inválida.");
  return {
    categoria: categoria.slice(0, 100),
    valor: corpo.valor !== undefined ? numero(corpo.valor) : Number(atual?.valor || 0),
    data,
    ...(corpo.descricao !== undefined ? { descricao: texto(corpo.descricao) } : {}),
  };
};

const dadosMaquina = async (corpo, campanha, atual = null) => {
  const maquinaId = corpo.maquinaId !== undefined ? corpo.maquinaId : atual?.maquinaId;
  if (!maquinaId || !(await Maquina.count({ where: { id: maquinaId } }))) throw erro(400, "Escolha a máquina.");
  const repetida = await CampanhaMaquina.count({
    where: { campanhaId: campanha.id, maquinaId, ...(atual ? { id: { [Op.ne]: atual.id } } : {}) },
  });
  if (repetida) throw erro(400, "Esta máquina já está na campanha.");
  const dados = { maquinaId };
  for (const campo of ["dataInicio", "dataFim"]) {
    if (corpo[campo] === undefined) continue;
    const valor = corpo[campo] || null;
    if (valor && !DATA_VALIDA.test(valor)) throw erro(400, "Data inválida.");
    if (valor && (valor < campanha.dataInicio || valor > campanha.dataFim)) {
      throw erro(400, "As datas da máquina precisam ficar dentro do período da campanha.");
    }
    dados[campo] = valor;
  }
  const ini = dados.dataInicio !== undefined ? dados.dataInicio : atual?.dataInicio;
  const fim = dados.dataFim !== undefined ? dados.dataFim : atual?.dataFim;
  if (ini && fim && fim < ini) throw erro(400, "O fim não pode ser antes do início.");
  if (corpo.receitaManual !== undefined) dados.receitaManual = numero(corpo.receitaManual, { nulo: true });
  if (corpo.observacao !== undefined) dados.observacao = texto(corpo.observacao);
  return dados;
};

// CRUD genérico dos itens: devolve a campanha detalhada depois de mudar
const rotasDeItens = (Modelo, ler, nome) => ({
  async adicionar(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      await Modelo.create({ ...(await ler(req.body || {}, campanha, null)), campanhaId: campanha.id });
      res.status(201).json(await detalhar(await carregar(campanha.id)));
    } catch (error) {
      responder(res, error, `Erro ao adicionar ${nome}`);
    }
  },
  async editar(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      const item = await carregarItem(Modelo, campanha.id, req.params.itemId);
      await item.update(await ler(req.body || {}, campanha, item));
      res.json(await detalhar(await carregar(campanha.id)));
    } catch (error) {
      responder(res, error, `Erro ao editar ${nome}`);
    }
  },
  async remover(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      const item = await carregarItem(Modelo, campanha.id, req.params.itemId);
      await item.destroy();
      res.json(await detalhar(await carregar(campanha.id)));
    } catch (error) {
      responder(res, error, `Erro ao remover ${nome}`);
    }
  },
});

const campanhaController = {
  async listar(req, res) {
    try {
      const where = {};
      if (STATUS.includes(req.query.status)) where.status = req.query.status;
      const campanhas = await Campanha.findAll({
        where,
        include: INCLUIR_COMPLETA,
        order: [["dataInicio", "DESC"]],
      });
      const nomes = await nomesDosLocais(campanhas);
      const lista = [];
      for (const campanha of campanhas) {
        const resultado = await calcularResultadoCampanha(campanha);
        const json = comLocais(campanha.toJSON(), nomes);
        lista.push({
          id: json.id,
          nome: json.nome,
          dataInicio: json.dataInicio,
          dataFim: json.dataFim,
          status: json.status,
          responsavel: json.responsavel,
          lojas: json.lojas,
          shoppings: json.shoppings,
          quantidadeMaquinas: (json.maquinas || []).length,
          quantidadePessoas: (json.pessoas || []).length,
          receita: resultado.receita,
          custoTotal: resultado.custos.total,
          lucro: resultado.lucro,
        });
      }
      res.json(lista);
    } catch (error) {
      responder(res, error, "Erro ao listar campanhas");
    }
  },

  // Tudo o que as telas da campanha precisam para escolher
  async opcoes(req, res) {
    try {
      const [lojas, shoppings, usuarios, veiculos, maquinas] = await Promise.all([
        Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome", "shoppingId"], order: [["nome", "ASC"]] }),
        Shopping.findAll({ attributes: ["id", "nome"], order: [["nome", "ASC"]] }),
        Usuario.findAll({ where: { ativo: true }, attributes: ["id", "nome", "salario"], order: [["nome", "ASC"]] }),
        Veiculo.findAll({ attributes: ["id", "nome", "modelo", "placa", "emoji", "km"], order: [["nome", "ASC"]] }),
        Maquina.findAll({
          where: { ativo: true },
          attributes: ["id", "codigo", "nome", "tipo", "lojaId"],
          order: [["codigo", "ASC"]],
        }),
      ]);
      res.json({
        lojas,
        shoppings,
        usuarios: usuarios.map((u) => ({ id: u.id, nome: u.nome, temSalario: Number(u.salario || 0) > 0 })),
        veiculos,
        maquinas,
      });
    } catch (error) {
      responder(res, error, "Erro ao carregar opções da campanha");
    }
  },

  async obter(req, res) {
    try {
      res.json(await detalhar(await carregar(req.params.id)));
    } catch (error) {
      responder(res, error, "Erro ao carregar campanha");
    }
  },

  async criar(req, res) {
    try {
      const dados = await lerCabecalho(req.body || {});
      const campanha = await Campanha.create({ ...dados, criadoPorId: req.usuario.id });
      res.status(201).json(await detalhar(await carregar(campanha.id)));
    } catch (error) {
      responder(res, error, "Erro ao criar campanha");
    }
  },

  async atualizar(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      await campanha.update(await lerCabecalho(req.body || {}, campanha));
      res.json(await detalhar(await carregar(campanha.id)));
    } catch (error) {
      responder(res, error, "Erro ao atualizar campanha");
    }
  },

  // Apaga a campanha e os lançamentos dela; as tarefas ficam (só soltam da campanha)
  async excluir(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      await Tarefa.update({ campanhaId: null }, { where: { campanhaId: campanha.id } });
      await Promise.all([
        CampanhaPessoa.destroy({ where: { campanhaId: campanha.id } }),
        CampanhaVeiculo.destroy({ where: { campanhaId: campanha.id } }),
        CampanhaCusto.destroy({ where: { campanhaId: campanha.id } }),
        CampanhaMaquina.destroy({ where: { campanhaId: campanha.id } }),
      ]);
      await campanha.destroy();
      res.json({ ok: true });
    } catch (error) {
      responder(res, error, "Erro ao excluir campanha");
    }
  },

  // Horas do ponto nos dias da campanha + custo/hora do salário
  async sugestaoPessoa(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      const usuario = await Usuario.findByPk(req.query.usuarioId, {
        attributes: ["id", "nome", "jornadaDiariaMinutos", "escala", "diasTrabalho", "escalaInicio", "salario", "valorDiaria"],
      });
      if (!usuario) throw erro(404, "Pessoa não encontrada.");
      res.json(await sugestaoDaPessoa(usuario, campanha.dataInicio, campanha.dataFim));
    } catch (error) {
      responder(res, error, "Erro ao puxar as horas do ponto");
    }
  },

  // Abastecimentos do veículo no período da campanha (para marcar)
  async abastecimentos(req, res) {
    try {
      const campanha = await carregar(req.params.id);
      if (!req.query.veiculoId) throw erro(400, "Escolha o veículo.");
      const gastos = await GastoVariavel.findAll({
        where: {
          veiculoId: req.query.veiculoId,
          dataInicio: {
            [Op.between]: [new Date(`${campanha.dataInicio}T00:00:00.000-03:00`), new Date(`${campanha.dataFim}T23:59:59.999-03:00`)],
          },
        },
        order: [["dataInicio", "ASC"]],
      });
      const lojaIds = [...new Set(gastos.map((g) => g.lojaId).filter(Boolean))];
      const lojas = lojaIds.length ? await Loja.findAll({ where: { id: lojaIds }, attributes: ["id", "nome"], raw: true }) : [];
      const nomeLoja = new Map(lojas.map((l) => [String(l.id), l.nome]));
      res.json(
        gastos.map((g) => ({
          id: g.id,
          nome: g.nome,
          valor: Number(g.valor),
          data: g.dataInicio,
          loja: nomeLoja.get(String(g.lojaId)) || null,
          observacao: g.observacao,
        })),
      );
    } catch (error) {
      responder(res, error, "Erro ao buscar abastecimentos");
    }
  },

  pessoas: rotasDeItens(CampanhaPessoa, (corpo, _c, atual) => dadosPessoa(corpo, atual), "pessoa"),
  veiculos: rotasDeItens(CampanhaVeiculo, (corpo, _c, atual) => dadosVeiculo(corpo, atual), "veículo"),
  custos: rotasDeItens(CampanhaCusto, async (corpo, _c, atual) => dadosCusto(corpo, atual), "gasto"),
  maquinas: rotasDeItens(CampanhaMaquina, (corpo, campanha, atual) => dadosMaquina(corpo, campanha, atual), "máquina"),
};

export default campanhaController;
