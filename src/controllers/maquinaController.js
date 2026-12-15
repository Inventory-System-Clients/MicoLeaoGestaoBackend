import { Op } from "sequelize";
import {
  Maquina,
  Loja,
  Movimentacao,
  Produto,
  TransferenciaMaquina,
  Usuario,
  Shopping,
} from "../models/index.js";
import { sequelize } from "../database/connection.js";
import { sincronizarProjetosDaMaquina } from "../services/projetoLojaMaquinas.js";

const normalizarLojaId = (lojaId) => (lojaId ? lojaId : null);

// Máquina sem loja = Depósito Principal. Se escolherem a loja "Depósito
// Principal" (que guarda o estoque de prêmios), é o mesmo lugar: grava sem loja.
const NOMES_DEPOSITO_PRINCIPAL = ["deposito principal", "depósito principal"];
const lojaDaMaquina = async (lojaId, transaction) => {
  if (!lojaId) return null;
  const loja = await Loja.findByPk(lojaId, { attributes: ["id", "nome"], transaction });
  return loja && NOMES_DEPOSITO_PRINCIPAL.includes(String(loja.nome || "").trim().toLowerCase()) ? null : lojaId;
};

// Máquina com mais de um produto: lista [{ produtoId, padrao }] sem repetidos.
// Padrão é opcional (inteiro >= 0 ou null). Lista vazia = um produto só.
const normalizarProdutosDaMaquina = (lista) => {
  if (!Array.isArray(lista)) return [];
  const vistos = new Set();
  const resultado = [];
  for (const item of lista) {
    const produtoId = String(item?.produtoId || "").trim();
    if (!produtoId || vistos.has(produtoId)) continue;
    vistos.add(produtoId);
    const padrao = parseInt(item?.padrao, 10);
    resultado.push({ produtoId, padrao: Number.isFinite(padrao) && padrao >= 0 ? padrao : null });
  }
  return resultado;
};

// Produto da máquina pelo cadastro (produtoId) + o nome dele no campo nome
// (que cards e relatórios mostram). Vários produtos: o primeiro da lista.
// Sem produtoId (cliente antigo): acha pelo nome, se só um produto bate.
const resolverProdutoDaMaquina = async ({ listaProdutos, produtoId, nome, comPremio }) => {
  if (!comPremio) return { produtoId: null, nome };
  let produto = null;
  if (listaProdutos.length) {
    produto = await Produto.findByPk(listaProdutos[0].produtoId, { attributes: ["id", "nome"] });
  } else if (produtoId) {
    produto = await Produto.findByPk(produtoId, { attributes: ["id", "nome"] });
  } else if (nome && String(nome).trim()) {
    const iguais = await Produto.findAll({
      where: sequelize.where(
        sequelize.fn("lower", sequelize.fn("trim", sequelize.col("nome"))),
        String(nome).trim().toLowerCase(),
      ),
      attributes: ["id", "nome"],
      limit: 2,
    });
    if (iguais.length === 1) produto = iguais[0];
  }
  return produto ? { produtoId: produto.id, nome: produto.nome } : { produtoId: null, nome };
};

// Máquina avulsa (Loja tipo AVULSA) é ponto de uma máquina só
const erroAvulsaOcupada = async (lojaId, maquinaId, transaction) => {
  if (!lojaId) return null;
  const loja = await Loja.findByPk(lojaId, { attributes: ["id", "nome", "tipo"], transaction });
  if (loja?.tipo !== "AVULSA") return null;
  const outra = await Maquina.findOne({
    where: { lojaId, ativo: true, ...(maquinaId ? { id: { [Op.ne]: maquinaId } } : {}) },
    attributes: ["codigo"],
    transaction,
  });
  return outra
    ? `"${loja.nome}" é máquina avulsa e já tem a máquina ${outra.codigo}. Avulsa tem uma máquina só.`
    : null;
};

// Cadastro da máquina com "Virar máquina avulsa": cria o ponto (Loja tipo
// AVULSA) no shopping escolhido. Valida antes; cria só na hora de gravar.
const validarNovaAvulsa = async (novaAvulsa) => {
  if (!novaAvulsa) return { erro: null, shopping: null };
  const shoppingId = String(novaAvulsa.shoppingId || "").trim();
  if (!shoppingId) return { erro: "Máquina avulsa precisa estar dentro de um shopping. Escolha o shopping." };
  const shopping = await Shopping.findByPk(shoppingId, { attributes: ["id", "nome", "endereco", "cidade", "estado", "ativo"] });
  if (!shopping) return { erro: "Shopping não encontrado" };
  return { erro: null, shopping };
};

const criarPontoAvulso = (shopping, nome, codigoMaquina) =>
  Loja.create({
    nome: String(nome || "").trim().slice(0, 100) || `Avulsa ${codigoMaquina}`.slice(0, 100),
    tipo: "AVULSA",
    shoppingId: shopping.id,
    endereco: shopping.endereco || null,
    cidade: shopping.cidade || null,
    estado: shopping.estado || null,
    statusOperacao: "ATIVA",
    ativo: true,
    diasAvisoContrato: 60,
    valorFichaPadrao: 2.5,
  });

const normalizarDatasAuditoria = (datas) => {
  if (!Array.isArray(datas)) return [];
  const validas = datas
    .map((data) => String(data || "").trim())
    .filter((data) => /^\d{4}-\d{2}-\d{2}$/.test(data));
  return [...new Set(validas)].sort();
};

export const normalizarStatusOperacao = ({ lojaId, statusOperacao }) => {
  const status = statusOperacao || (lojaId ? "EM_OPERACAO" : "PARADA");
  if (!lojaId && status === "EM_OPERACAO") return "PARADA";
  if (status === "EM_TRANSPORTE") return "PARADA";
  return status;
};

// Só mantém motivo quando a máquina está de fato PARADA; some junto com o status.
const normalizarMotivoParada = ({ statusOperacao, motivoParada }) => {
  if (statusOperacao !== "PARADA") return null;
  const motivo = String(motivoParada || "").trim();
  return motivo || null;
};

// Trocadora não tem produto (usa "Ficha") nem jogadas por pelúcia; categoria/telemetria
// só existem quando a máquina de fato gera receita.
const normalizarCamposGeradora = ({
  geradoraReceita,
  categoriaGeradora,
  telemetria,
  nome,
  jogadasBoasPorPelucia: jogadasInformadas,
}) => {
  // Jogadas por prêmio é número inteiro (ex.: 21); vazio/0 = sem valor
  const jogadasBoasPorPelucia =
    jogadasInformadas === null || jogadasInformadas === undefined || jogadasInformadas === ""
      ? null
      : Math.round(Number(jogadasInformadas)) || null;
  if (!geradoraReceita) {
    return {
      categoriaGeradora: null,
      telemetria: null,
      nome,
      jogadasBoasPorPelucia,
    };
  }

  const categoria = String(categoriaGeradora || "").toUpperCase();

  if (categoria === "TROCADORA") {
    return {
      categoriaGeradora: "TROCADORA",
      telemetria: null,
      nome: nome || "Ficha",
      jogadasBoasPorPelucia: null,
    };
  }

  return {
    categoriaGeradora: "MAQUINA",
    telemetria: String(telemetria || "").trim() || null,
    nome,
    jogadasBoasPorPelucia,
  };
};

// US05 - Listar máquinas
// Código de uma máquina excluída pode ser usado de novo: a antiga passa a
// se chamar "código (excluída)" (o histórico dela continua com esse nome).
const liberarCodigoDeExcluida = async (codigo) => {
  const existente = await Maquina.findOne({ where: { codigo } });
  if (!existente) return null;
  if (!existente.excluidaEm) return existente;
  let novo = `${codigo} (excluída)`;
  for (let n = 2; await Maquina.findOne({ where: { codigo: novo } }); n += 1) novo = `${codigo} (excluída ${n})`;
  await existente.update({ codigo: novo.slice(0, 50) });
  return null;
};

export const listarMaquinas = async (req, res) => {
  try {
    const { lojaId, incluirInativas } = req.query;
    const where = {};

    if (lojaId) {
      where.lojaId = lojaId;
    }

    // Por padrão, só mostra máquinas ativas
    // Para ver inativas, passar ?incluirInativas=true
    if (incluirInativas !== "true") {
      where.ativo = true;
    }
    // Excluída (tinha histórico): não aparece mais em lista nenhuma
    where.excluidaEm = null;

    const maquinas = await Maquina.findAll({
      where,
      attributes: { exclude: [] }, // Inclui todos os atributos da máquina, inclusive lojaId
      include: [
        {
          model: Loja,
          as: "loja",
          attributes: ["id", "nome", "cidade"],
        },
        // Prêmio da máquina: a subcategoria aparece junto do nome
        { model: Produto, as: "produto", attributes: ["id", "nome", "subcategoria"], required: false },
      ],
      order: [["codigo", "ASC"]],
    });

    res.json(maquinas);
  } catch (error) {
    console.error("Erro ao listar máquinas:", error);
    res.status(500).json({ error: "Erro ao listar máquinas" });
  }
};

// US05 - Obter máquina por ID
export const obterMaquina = async (req, res) => {
  try {
    const maquina = await Maquina.findByPk(req.params.id, {
      attributes: { exclude: [] }, // Inclui todos os atributos, inclusive lojaId
      include: [
        {
          model: Loja,
          as: "loja",
        },
      ],
    });

    if (!maquina) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }

    res.json(maquina);
  } catch (error) {
    console.error("Erro ao obter máquina:", error);
    res.status(500).json({ error: "Erro ao obter máquina" });
  }
};

// US05 - Criar máquina
export const criarMaquina = async (req, res) => {
  try {
    const {
      codigo,
      nome,
      tipo,
      lojaId,
      statusOperacao,
      motivoParada,
      capacidadePadrao,
      custoAquisicao,
      valorFicha,
      valorJogada,
      fichasNecessarias,
      jogadasBoasPorPelucia,
      forcaForte,
      forcaFraca,
      forcaPremium,
      jogadasPremium,
      percentualAlertaEstoque,
      localizacao,
      datasAuditoria,
      auditoria,
      geradoraReceita,
      categoriaGeradora,
      telemetria,
      entregaPremio,
      produtosDaMaquina,
      produtoId,
      novaAvulsa,
    } = req.body;

    if (!codigo) {
      return res.status(400).json({ error: "Codigo da maquina e obrigatorio" });
    }

    // Verificar se código já existe
    const maquinaExistente = await liberarCodigoDeExcluida(codigo);
    if (maquinaExistente) {
      return res.status(400).json({ error: "Código de máquina já existe" });
    }

    const { erro: erroNovaAvulsa, shopping: shoppingAvulsa } = await validarNovaAvulsa(novaAvulsa);
    if (erroNovaAvulsa) return res.status(400).json({ error: erroNovaAvulsa });
    let lojaNormalizada = shoppingAvulsa ? null : await lojaDaMaquina(normalizarLojaId(lojaId));
    const erroAvulsa = await erroAvulsaOcupada(lojaNormalizada, null);
    if (erroAvulsa) return res.status(400).json({ error: erroAvulsa });
    const statusFinal = normalizarStatusOperacao({
      lojaId: shoppingAvulsa ? "avulsa-nova" : lojaNormalizada,
      statusOperacao,
    });

    const geradoraReceitaFinal = geradoraReceita === undefined ? true : Boolean(geradoraReceita);
    const camposGeradora = normalizarCamposGeradora({
      geradoraReceita: geradoraReceitaFinal,
      categoriaGeradora,
      telemetria,
      nome,
      jogadasBoasPorPelucia: jogadasBoasPorPelucia || null,
    });

    if (
      geradoraReceitaFinal &&
      camposGeradora.categoriaGeradora === "TROCADORA" &&
      !(valorFicha > 0)
    ) {
      return res.status(400).json({ error: "Informe o valor da ficha para a trocadora" });
    }

    if (
      geradoraReceitaFinal &&
      camposGeradora.categoriaGeradora === "MAQUINA" &&
      !(valorJogada > 0)
    ) {
      return res.status(400).json({ error: "Informe o valor da jogada para a máquina" });
    }

    // Máquina (categoria MAQUINA) não tem ficha própria: o sistema se baseia no
    // contador IN das coletas usando o valor da jogada, então zera valorFicha em
    // vez de cair no default de 5. Trocadora não usa valor da jogada.
    const valorFichaFinal =
      camposGeradora.categoriaGeradora === "MAQUINA" ? 0 : valorFicha || 5.0;
    const valorJogadaFinal =
      camposGeradora.categoriaGeradora === "MAQUINA" ? valorJogada || null : null;

    const comPremio = entregaPremio !== false && camposGeradora.categoriaGeradora !== "TROCADORA";
    const listaProdutos = comPremio ? normalizarProdutosDaMaquina(produtosDaMaquina) : [];
    const produtoDaMaquina = await resolverProdutoDaMaquina({
      listaProdutos,
      produtoId,
      nome: camposGeradora.nome,
      comPremio,
    });
    const pontoAvulso = shoppingAvulsa
      ? await criarPontoAvulso(shoppingAvulsa, novaAvulsa.nome, codigo)
      : null;
    if (pontoAvulso) lojaNormalizada = pontoAvulso.id;
    const maquina = await Maquina.create({
      codigo,
      nome: produtoDaMaquina.nome,
      produtoId: produtoDaMaquina.produtoId,
      produtosDaMaquina: listaProdutos,
      tipo,
      lojaId: lojaNormalizada,
      statusOperacao: statusFinal,
      motivoParada: normalizarMotivoParada({
        statusOperacao: statusFinal,
        motivoParada,
      }),
      capacidadePadrao:
        entregaPremio === false
          ? 0
          : capacidadePadrao === undefined || capacidadePadrao === null || capacidadePadrao === ""
            ? 100
            : Math.max(0, Math.floor(Number(capacidadePadrao)) || 0),
      custoAquisicao:
        custoAquisicao !== undefined && custoAquisicao !== null && custoAquisicao !== ""
          ? custoAquisicao
          : null,
      geradoraReceita: geradoraReceitaFinal,
      categoriaGeradora: camposGeradora.categoriaGeradora,
      telemetria: camposGeradora.telemetria,
      valorFicha: valorFichaFinal,
      valorJogada: valorJogadaFinal,
      fichasNecessarias: fichasNecessarias || null,
      jogadasBoasPorPelucia: camposGeradora.jogadasBoasPorPelucia,
      forcaForte: forcaForte || null,
      forcaFraca: forcaFraca || null,
      forcaPremium: forcaPremium || null,
      jogadasPremium: jogadasPremium || null,
      percentualAlertaEstoque: percentualAlertaEstoque || 30,
      localizacao,
      datasAuditoria: normalizarDatasAuditoria(datasAuditoria),
      auditoria: Boolean(auditoria),
      entregaPremio: entregaPremio === undefined ? true : Boolean(entregaPremio),
    }).catch(async (erro) => {
      // Não deixa ponto avulso vazio para trás se a máquina não foi gravada
      if (pontoAvulso) await pontoAvulso.destroy().catch(() => {});
      throw erro;
    });

    // Máquina já nasceu numa loja: registra nos projetos abertos dela
    if (maquina.lojaId) {
      await sincronizarProjetosDaMaquina(maquina.id, [maquina.lojaId]);
    }

    res.locals.entityId = maquina.id;
    res.status(201).json(maquina);
  } catch (error) {
    console.error("Erro ao criar máquina:", error);
    res.status(500).json({ error: "Erro ao criar máquina" });
  }
};

// US05 - Atualizar máquina
export const atualizarMaquina = async (req, res) => {
  try {
    const maquina = await Maquina.findByPk(req.params.id);

    if (!maquina) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }
    const lojaIdAnterior = maquina.lojaId;

    const {
      codigo,
      nome,
      tipo,
      lojaId,
      statusOperacao,
      motivoParada,
      capacidadePadrao,
      custoAquisicao,
      valorFicha,
      valorJogada,
      fichasNecessarias,
      jogadasBoasPorPelucia,
      forcaForte,
      forcaFraca,
      forcaPremium,
      jogadasPremium,
      percentualAlertaEstoque,
      localizacao,
      ativo,
      datasAuditoria,
      auditoria,
      geradoraReceita,
      categoriaGeradora,
      telemetria,
      entregaPremio,
      produtosDaMaquina,
      produtoId,
      novaAvulsa,
    } = req.body;

    // Verificar se novo código já existe em outra máquina
    if (codigo && codigo !== maquina.codigo) {
      const maquinaExistente = await liberarCodigoDeExcluida(codigo);
      if (maquinaExistente) {
        return res.status(400).json({ error: "Código de máquina já existe" });
      }
    }

    const { erro: erroNovaAvulsa, shopping: shoppingAvulsa } = await validarNovaAvulsa(novaAvulsa);
    if (erroNovaAvulsa) return res.status(400).json({ error: erroNovaAvulsa });
    let lojaNormalizada = shoppingAvulsa
      ? null
      : lojaId !== undefined ? await lojaDaMaquina(normalizarLojaId(lojaId)) : maquina.lojaId;
    if (lojaNormalizada !== maquina.lojaId) {
      const erroAvulsa = await erroAvulsaOcupada(lojaNormalizada, maquina.id);
      if (erroAvulsa) return res.status(400).json({ error: erroAvulsa });
    }
    const statusFinal = normalizarStatusOperacao({
      lojaId: shoppingAvulsa ? "avulsa-nova" : lojaNormalizada,
      statusOperacao: statusOperacao ?? maquina.statusOperacao,
    });

    const geradoraReceitaFinal =
      geradoraReceita !== undefined ? Boolean(geradoraReceita) : maquina.geradoraReceita;
    const camposGeradora = normalizarCamposGeradora({
      geradoraReceita: geradoraReceitaFinal,
      categoriaGeradora:
        categoriaGeradora !== undefined ? categoriaGeradora : maquina.categoriaGeradora,
      telemetria: telemetria !== undefined ? telemetria : maquina.telemetria,
      nome: nome !== undefined ? nome : maquina.nome,
      jogadasBoasPorPelucia:
        jogadasBoasPorPelucia !== undefined
          ? jogadasBoasPorPelucia
          : maquina.jogadasBoasPorPelucia,
    });

    if (
      geradoraReceitaFinal &&
      camposGeradora.categoriaGeradora === "TROCADORA" &&
      !((valorFicha ?? maquina.valorFicha) > 0)
    ) {
      return res.status(400).json({ error: "Informe o valor da ficha para a trocadora" });
    }

    if (
      geradoraReceitaFinal &&
      camposGeradora.categoriaGeradora === "MAQUINA" &&
      !((valorJogada ?? maquina.valorJogada) > 0)
    ) {
      return res.status(400).json({ error: "Informe o valor da jogada para a máquina" });
    }

    // Máquina (categoria MAQUINA) não tem ficha própria: o sistema se baseia no
    // contador IN das coletas usando o valor da jogada, então zera valorFicha em
    // vez de manter valor antigo. Trocadora não usa valor da jogada.
    const valorFichaFinal =
      camposGeradora.categoriaGeradora === "MAQUINA"
        ? 0
        : valorFicha ?? maquina.valorFicha;
    const valorJogadaFinal =
      camposGeradora.categoriaGeradora === "MAQUINA"
        ? valorJogada ?? maquina.valorJogada
        : null;

    const entregaPremioFinal =
      entregaPremio !== undefined ? Boolean(entregaPremio) : maquina.entregaPremio;
    const comPremio =
      entregaPremioFinal !== false && camposGeradora.categoriaGeradora !== "TROCADORA";
    const listaProdutos = !comPremio
      ? []
      : produtosDaMaquina !== undefined
        ? normalizarProdutosDaMaquina(produtosDaMaquina)
        : maquina.produtosDaMaquina || [];
    // Sem produtoId no corpo e sem trocar o nome: fica o produto que já tinha
    const nomeMudou = nome !== undefined && String(nome).trim() !== String(maquina.nome || "").trim();
    const produtoDaMaquina = await resolverProdutoDaMaquina({
      listaProdutos,
      produtoId: produtoId !== undefined ? produtoId : nomeMudou ? null : maquina.produtoId,
      nome: camposGeradora.nome,
      comPremio,
    });
    const pontoAvulso = shoppingAvulsa
      ? await criarPontoAvulso(shoppingAvulsa, novaAvulsa.nome, codigo ?? maquina.codigo)
      : null;
    if (pontoAvulso) lojaNormalizada = pontoAvulso.id;
    await maquina.update({
      codigo: codigo ?? maquina.codigo,
      nome: produtoDaMaquina.nome,
      produtoId: produtoDaMaquina.produtoId,
      produtosDaMaquina: listaProdutos,
      tipo: tipo ?? maquina.tipo,
      lojaId: lojaNormalizada,
      statusOperacao: statusFinal,
      motivoParada: normalizarMotivoParada({
        statusOperacao: statusFinal,
        motivoParada: motivoParada !== undefined ? motivoParada : maquina.motivoParada,
      }),
      // Não libera prêmio: capacidade sempre 0
      capacidadePadrao:
        entregaPremioFinal === false
          ? 0
          : capacidadePadrao === undefined || capacidadePadrao === null || capacidadePadrao === ""
            ? maquina.capacidadePadrao
            : Math.max(0, Math.floor(Number(capacidadePadrao)) || 0),
      custoAquisicao:
        custoAquisicao !== undefined
          ? custoAquisicao === "" ? null : custoAquisicao
          : maquina.custoAquisicao,
      geradoraReceita: geradoraReceitaFinal,
      categoriaGeradora: camposGeradora.categoriaGeradora,
      telemetria: camposGeradora.telemetria,
      valorFicha: valorFichaFinal,
      valorJogada: valorJogadaFinal,
      fichasNecessarias:
        fichasNecessarias !== undefined ? fichasNecessarias : maquina.fichasNecessarias,
      jogadasBoasPorPelucia: camposGeradora.jogadasBoasPorPelucia,
      forcaForte: forcaForte ?? maquina.forcaForte,
      forcaFraca: forcaFraca ?? maquina.forcaFraca,
      forcaPremium: forcaPremium ?? maquina.forcaPremium,
      jogadasPremium: jogadasPremium ?? maquina.jogadasPremium,
      percentualAlertaEstoque:
        percentualAlertaEstoque ?? maquina.percentualAlertaEstoque,
      localizacao: localizacao ?? maquina.localizacao,
      ativo: ativo ?? maquina.ativo,
      datasAuditoria:
        datasAuditoria !== undefined
          ? normalizarDatasAuditoria(datasAuditoria)
          : maquina.datasAuditoria,
      auditoria: auditoria !== undefined ? Boolean(auditoria) : maquina.auditoria,
      entregaPremio:
        entregaPremio !== undefined ? Boolean(entregaPremio) : maquina.entregaPremio,
    }).catch(async (erro) => {
      if (pontoAvulso) await pontoAvulso.destroy().catch(() => {});
      throw erro;
    });

    // Não libera prêmio: os prêmios na máquina ficam 0 (ajuste no histórico,
    // pelo mesmo caminho da Visão de Máquinas)
    if (entregaPremioFinal === false) {
      await registrarAjusteQuantidade({
        maquina,
        quantidade: 0,
        usuarioId: req.usuario.id,
        observacao: "Máquina marcada como sem prêmio automático",
      });
    }

    // Trocou de loja pelo cadastro: registra nos projetos abertos
    if (maquina.lojaId !== lojaIdAnterior) {
      await sincronizarProjetosDaMaquina(maquina.id, [lojaIdAnterior, maquina.lojaId]);
    }

    res.json(maquina);
  } catch (error) {
    console.error("Erro ao atualizar máquina:", error);
    res.status(500).json({ error: "Erro ao atualizar máquina" });
  }
};

// US05 - Deletar máquina: 1ª vez desativa; inativa, exclui de vez.
// Sem histórico: apaga (e tira das campanhas, alertas e projetos).
// Com histórico (movimentações, dinheiro, transferências, manutenções): marca
// como excluída, some de todas as listas e o histórico continua nos relatórios
// (apagar de verdade levaria junto as movimentações e o dinheiro).
const TABELAS_HISTORICO = [
  ["movimentacoes", "maquinaId"],
  ["registro_dinheiro", "maquinaId"],
  ["transferencias_maquina", "maquinaId"],
  ["manutencoes", "maquinaId"],
];
const TABELAS_LIGACAO = [
  ["campanha_maquinas", "maquina_id"],
  ["alertas_ignorados", "maquinaId"],
  ["alertas_movimentacao", "maquinaId"],
  ["projeto_loja_maquinas", "maquinaId"],
  ["projeto_loja_maquina_historico", "maquinaId"],
];
const existeTabela = async (tabela, transaction) => {
  const [[linha]] = await sequelize.query("SELECT to_regclass(:tabela) AS t", { replacements: { tabela }, transaction });
  return Boolean(linha?.t);
};

export const deletarMaquina = async (req, res) => {
  try {
    const maquina = await Maquina.findByPk(req.params.id);

    if (!maquina || maquina.excluidaEm) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }

    // Se já está inativa, excluir de vez
    if (!maquina.ativo) {
      const resultado = await sequelize.transaction(async (transaction) => {
        let temHistorico = false;
        for (const [tabela, coluna] of TABELAS_HISTORICO) {
          if (!(await existeTabela(tabela, transaction))) continue;
          const [[linha]] = await sequelize.query(`SELECT 1 FROM "${tabela}" WHERE "${coluna}" = :id LIMIT 1`, {
            replacements: { id: maquina.id },
            transaction,
          });
          if (linha) {
            temHistorico = true;
            break;
          }
        }
        if (temHistorico) {
          await maquina.update({ excluidaEm: new Date(), ativo: false }, { transaction });
          return "excluida";
        }
        for (const [tabela, coluna] of TABELAS_LIGACAO) {
          if (!(await existeTabela(tabela, transaction))) continue;
          await sequelize.query(`DELETE FROM "${tabela}" WHERE "${coluna}" = :id`, { replacements: { id: maquina.id }, transaction });
        }
        await maquina.destroy({ transaction });
        return "apagada";
      });
      res.locals.entityId = req.params.id;
      return res.json({
        message:
          resultado === "apagada"
            ? "Máquina excluída permanentemente com sucesso"
            : "Máquina excluída. O histórico dela (movimentações, dinheiro) continua nos relatórios.",
        permanentDelete: true,
        manteveHistorico: resultado === "excluida",
      });
    }

    // Se está ativa, apenas desativar (soft delete)
    await maquina.update({ ativo: false });
    res.locals.entityId = maquina.id;
    res.json({
      message:
        "Máquina desativada com sucesso. Clique novamente para excluir permanentemente.",
      permanentDelete: false,
    });
  } catch (error) {
    console.error("Erro ao deletar máquina:", error);
    res.status(500).json({ error: "Erro ao deletar máquina" });
  }
};

// US07 - Obter estoque atual da máquina
// Estoque da máquina = "depois" (totalPos) da última coleta
const resumoEstoqueMaquina = (maquina, ultima) => {
  const estoqueAtual = ultima ? ultima.totalPos : 0;
  const capacidade = Number(maquina.capacidadePadrao) || 0;
  // Capacidade 0 (sem padrão / sem prêmio): sem percentual e sem alerta
  const percentualEstoque = capacidade > 0 ? (estoqueAtual / capacidade) * 100 : 0;
  const estoqueMinimo = (maquina.capacidadePadrao * maquina.percentualAlertaEstoque) / 100;
  return {
    maquina: {
      id: maquina.id,
      codigo: maquina.codigo,
      nome: maquina.nome,
      capacidadePadrao: maquina.capacidadePadrao,
    },
    estoqueAtual,
    percentualEstoque: percentualEstoque.toFixed(2),
    estoqueMinimo,
    alertaEstoqueBaixo: maquina.entregaPremio !== false && estoqueAtual < estoqueMinimo,
    ultimaAtualizacao: ultima?.dataColeta,
  };
};

// GET /maquinas/:id/estoque — com id "todas" (opcional ?ids=a,b,c ou
// ?lojaId=): a lista de todas numa consulta só. As telas faziam uma chamada
// por máquina.
export const obterEstoqueAtual = async (req, res) => {
  try {
    const { id } = req.params;

    if (id === "todas") {
      const where = {};
      if (req.query.ids) where.id = { [Op.in]: String(req.query.ids).split(",").filter(Boolean) };
      if (req.query.lojaId) where.lojaId = req.query.lojaId;
      const maquinas = await Maquina.findAll({
        where,
        attributes: ["id", "codigo", "nome", "capacidadePadrao", "percentualAlertaEstoque", "entregaPremio"],
        raw: true,
      });
      const ids = maquinas.map((m) => m.id);
      const ultimas = ids.length
        ? await sequelize.query(
            `SELECT DISTINCT ON ("maquinaId") "maquinaId", "totalPos", "dataColeta" FROM movimentacoes
              WHERE "maquinaId" IN (:ids) ORDER BY "maquinaId", "dataColeta" DESC`,
            { replacements: { ids }, type: sequelize.QueryTypes.SELECT },
          )
        : [];
      const ultimaPor = new Map(ultimas.map((u) => [u.maquinaId, u]));
      return res.json(maquinas.map((m) => resumoEstoqueMaquina(m, ultimaPor.get(m.id))));
    }

    const maquina = await Maquina.findByPk(id);

    if (!maquina) {
      return res.status(404).json({ error: "Máquina não encontrada" });
    }

    // Última movimentação (só o que a conta usa)
    const ultimaMovimentacao = await Movimentacao.findOne({
      where: { maquinaId: maquina.id },
      attributes: ["totalPos", "dataColeta"],
      order: [["dataColeta", "DESC"]],
    });

    res.json(resumoEstoqueMaquina(maquina, ultimaMovimentacao));
  } catch (error) {
    console.error("❌ [obterEstoqueAtual] Erro ao obter estoque:", error);
    res.status(500).json({ error: "Erro ao obter estoque" });
  }
};

const erroDeTransferencia = (status, mensagem) =>
  Object.assign(new Error(mensagem), { status });

// Transferência em si (usada pela rota abaixo e pela tarefa agendada
// "Transferir máquina", no "Feito"). Lança erro com `status` 400/404.
export const executarTransferenciaMaquina = async ({
  maquinaId,
  lojaDestinoId,
  dataTransferencia,
  observacao,
  usuarioId,
}) => {
  if (!dataTransferencia || !/^\d{4}-\d{2}-\d{2}$/.test(dataTransferencia)) {
    throw erroDeTransferencia(400, "Informe a data da transferência");
  }

  const lojaDestinoNormalizada = await lojaDaMaquina(lojaDestinoId || null);
  const transaction = await sequelize.transaction();
  let transferencia;
  let maquina;
  let lojaOrigemId;

  try {
    maquina = await Maquina.findByPk(maquinaId, { transaction });
    if (!maquina) throw erroDeTransferencia(404, "Máquina não encontrada");

    if (lojaDestinoNormalizada) {
      const lojaDestino = await Loja.findByPk(lojaDestinoNormalizada, {
        transaction,
      });
      if (!lojaDestino) {
        throw erroDeTransferencia(400, "Loja de destino não encontrada");
      }
      const erroAvulsa = await erroAvulsaOcupada(lojaDestinoNormalizada, maquina.id, transaction);
      if (erroAvulsa) throw erroDeTransferencia(400, erroAvulsa);
    }

    lojaOrigemId = maquina.lojaId || null;

    if (lojaOrigemId === lojaDestinoNormalizada) {
      throw erroDeTransferencia(
        400,
        lojaDestinoNormalizada
          ? "A máquina já está nessa loja"
          : "A máquina já está no depósito",
      );
    }

    const statusFinal = lojaDestinoNormalizada ? "EM_OPERACAO" : "PARADA";
    const motivoParadaFinal = lojaDestinoNormalizada
      ? null
      : (observacao && observacao.trim()) || "Transferida para o depósito";

    await maquina.update(
      {
        lojaId: lojaDestinoNormalizada,
        statusOperacao: statusFinal,
        motivoParada: motivoParadaFinal,
      },
      { transaction },
    );

    transferencia = await TransferenciaMaquina.create(
      {
        maquinaId: maquina.id,
        lojaOrigemId,
        lojaDestinoId: lojaDestinoNormalizada,
        dataTransferencia,
        usuarioId,
        observacao: observacao?.trim() || null,
      },
      { transaction },
    );

    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }

  // Registra a entrada/saída nos projetos abertos das duas lojas
  await sincronizarProjetosDaMaquina(maquina.id, [lojaOrigemId, lojaDestinoNormalizada]);

  const maquinaAtualizada = await Maquina.findByPk(maquina.id, {
    include: [
      { model: Loja, as: "loja", attributes: ["id", "nome", "cidade"] },
    ],
  });

  return { maquina: maquinaAtualizada, transferencia };
};

// Transferir máquina para outra loja (ou para o depósito) sem criar um novo cadastro
export const transferirMaquina = async (req, res) => {
  try {
    const { lojaDestinoId, dataTransferencia, observacao } = req.body;
    const resultado = await executarTransferenciaMaquina({
      maquinaId: req.params.id,
      lojaDestinoId,
      dataTransferencia,
      observacao,
      usuarioId: req.usuario.id,
    });
    res.locals.entityId = resultado.maquina.id;
    res.json(resultado);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Erro ao transferir máquina:", error);
    res.status(500).json({ error: "Erro ao transferir máquina" });
  }
};

// Histórico de transferências de uma máquina
export const listarTransferenciasMaquina = async (req, res) => {
  try {
    const { id } = req.params;

    const transferencias = await TransferenciaMaquina.findAll({
      where: { maquinaId: id },
      include: [
        { model: Loja, as: "lojaOrigem", attributes: ["id", "nome"] },
        { model: Loja, as: "lojaDestino", attributes: ["id", "nome"] },
        { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
      ],
      order: [
        ["dataTransferencia", "DESC"],
        ["createdAt", "DESC"],
      ],
    });

    res.json(transferencias);
  } catch (error) {
    console.error("Erro ao listar transferências da máquina:", error);
    res.status(500).json({ error: "Erro ao listar transferências da máquina" });
  }
};

// A quantidade de prêmios na máquina é o totalPos da última movimentação:
// mudar a quantidade = criar uma movimentação "Ajuste" (sem saída, sem
// abastecimento, sem fichas) que mantém os contadores IN/OUT e as fichas não
// recolhidas da anterior. quantidade null ou igual à atual = não cria nada.
const registrarAjusteQuantidade = async ({ maquina, quantidade, usuarioId, observacao, transaction }) => {
  const ultima = await Movimentacao.findOne({
    where: { maquinaId: maquina.id },
    order: [["dataColeta", "DESC"]],
    transaction,
  });
  const atual = ultima ? Number(ultima.totalPos) || 0 : 0;
  let ajuste = null;
  if (quantidade !== null && quantidade !== atual) {
    const naoRecolhida = ultima?.checklist?.recolhimentoFichas === false;
    ajuste = await Movimentacao.create(
      {
        maquinaId: maquina.id,
        usuarioId,
        dataColeta: new Date(),
        totalPre: atual,
        sairam: 0,
        abastecidas: 0,
        totalPos: quantidade,
        fichas: 0,
        contadorIn: ultima?.contadorIn ?? null,
        contadorOut: ultima?.contadorOut ?? null,
        valorFaturado: 0,
        tipoOcorrencia: "Ajuste",
        observacoes: `${observacao}: ${atual} → ${quantidade}`,
        // Não zera as fichas que ficaram sem recolher
        checklist: naoRecolhida ? { ajuste: true, recolhimentoFichas: false } : { ajuste: true },
      },
      { transaction },
    );
  }
  return { anterior: atual, ajuste };
};

// Ajuste rápido pela Visão de Máquinas: capacidade padrão e/ou quantidade de
// pelúcias que está na máquina agora. A quantidade fica na última
// movimentação (totalPos), então o ajuste entra como uma movimentação
// "Ajuste" (sem saída, sem abastecimento, sem fichas), que mantém os
// contadores IN/OUT e as fichas não recolhidas da anterior.
export const ajustarQuantidade = async (req, res) => {
  try {
    const maquina = await Maquina.findByPk(req.params.id);
    if (!maquina) return res.status(404).json({ error: "Máquina não encontrada" });

    const inteiroOuNulo = (valor) =>
      valor === undefined || valor === null || valor === "" ? null : Math.floor(Number(valor));
    // Máquina que não libera prêmio: capacidade e prêmios ficam sempre 0
    const semPremio = maquina.entregaPremio === false;
    const capacidade = semPremio ? 0 : inteiroOuNulo(req.body.capacidadePadrao);
    const quantidade = semPremio ? 0 : inteiroOuNulo(req.body.quantidadeAtual);
    if (capacidade !== null && (!Number.isFinite(capacidade) || capacidade < 0)) {
      return res.status(400).json({ error: "A capacidade padrão não pode ser negativa." });
    }
    if (quantidade !== null && (!Number.isFinite(quantidade) || quantidade < 0)) {
      return res.status(400).json({ error: "A quantidade não pode ser negativa." });
    }

    const resultado = await sequelize.transaction(async (transaction) => {
      if (capacidade !== null && capacidade !== Number(maquina.capacidadePadrao)) {
        await maquina.update({ capacidadePadrao: capacidade }, { transaction });
      }
      return registrarAjusteQuantidade({
        maquina,
        quantidade,
        usuarioId: req.usuario.id,
        observacao: "Ajuste de quantidade pela Visão de Máquinas",
        transaction,
      });
    });

    res.json({
      capacidadePadrao: Number(maquina.capacidadePadrao),
      quantidadeAnterior: resultado.anterior,
      quantidadeAtual: resultado.ajuste ? Number(resultado.ajuste.totalPos) : resultado.anterior,
      ajusteId: resultado.ajuste?.id || null,
    });
  } catch (error) {
    console.error("Erro ao ajustar quantidade da máquina:", error);
    res.status(500).json({ error: "Erro ao ajustar a quantidade" });
  }
};
