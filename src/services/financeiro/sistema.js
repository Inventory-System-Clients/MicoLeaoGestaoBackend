// "Puxar do sistema": junta, num formato só, tudo dos outros módulos que é
// dinheiro (receitas, gastos, salários, aluguéis, campanhas...). Não grava
// nada: é lido na hora. Quando o financeiro "traz" um item para dentro
// (vira título com origemSistema/origemId), o item passa a contar pelo
// título e sai da conta aqui (nada é somado duas vezes).
//
// Regras de duplicidade (ver PLANO_FINANCEIRO.md):
// - Malote já está dentro do Registro de Dinheiro: não entra separado.
// - Manutencao.custo já virou Gasto Variável: entra só o Gasto Variável.
// - Abastecimento marcado na campanha é um Gasto Variável: entra só ele;
//   da campanha entra só o combustível digitado e os "outros gastos".
// - Pessoas da campanha são rateio do salário: não entram.
// - Compra de prêmio entra no custo quando o prêmio SAI da máquina (CMV);
//   a conta a pagar da compra conta só no caixa.
import { Op } from "sequelize";
import {
  Campanha,
  CampanhaCusto,
  CampanhaVeiculo,
  Compra,
  CompraCustoAdicional,
  CompraItem,
  ContaPagar,
  GastoFixoLoja,
  GastoVariavel,
  Insumo,
  InsumoCompra,
  Loja,
  Maquina,
  Movimentacao,
  MovimentacaoProduto,
  PontoExtraDia,
  ProjetoLoja,
  ProjetoLojaCusto,
  RegistroDinheiro,
  Usuario,
  Veiculo,
} from "../../models/index.js";
import { consolidarGastosFixosPorNome, gastoVigenteNoMes, normalizarNomeGasto } from "../gastoFixoService.js";
import { buscarHistoricoCustoProduto, calcularCustoMedioProdutos, custoUnitarioNaData } from "../custoProdutoService.js";
import { cotacaoNaData, buscarHistoricoCotacao } from "../cotacaoService.js";
import { dinheiro } from "./titulos.js";
import { FinSistemaExcluido } from "../../models/financeiro.js";

export const FONTES = {
  REGISTRO_DINHEIRO: { nome: "Registro de dinheiro (receita das máquinas)", link: "/registrar-dinheiro" },
  GASTO_VARIAVEL: { nome: "Gastos variáveis", link: "/gastos-variaveis" },
  GASTO_FIXO: { nome: "Gastos fixos das lojas (aluguel etc.)", link: "/visao-lojas" },
  SALARIO: { nome: "Salários (cadastro de usuários)", link: "/usuarios" },
  DIARIA_EXTRA: { nome: "Diárias e extras do ponto", link: "/controle-ponto" },
  CAMPANHA: { nome: "Campanhas (outros gastos e combustível digitado)", link: "/campanhas" },
  PROJETO_LOJA: { nome: "Projetos de loja (custos)", link: "/projetos-loja" },
  INSUMO_COMPRA: { nome: "Compras de insumos (fabricação)", link: "/fabricacao-pelucia" },
  CMV: { nome: "Custo dos prêmios que saíram das máquinas", link: "/relatorios" },
  COMPRA_SEM_CONTA: { nome: "Compras sem contas a pagar geradas", link: "/compras" },
};

// Data AAAA-MM-DD no horário de Brasília
export const diaBrt = (valor) => {
  if (!valor) return null;
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
};

const inicioDoDiaBrt = (dia) => new Date(`${dia}T00:00:00-03:00`);
const fimDoDiaBrt = (dia) => new Date(`${dia}T23:59:59.999-03:00`);

export const mesesEntre = (inicio, fim) => {
  const lista = [];
  let [a, m] = inicio.slice(0, 7).split("-").map(Number);
  const [af, mf] = fim.slice(0, 7).split("-").map(Number);
  while (a < af || (a === af && m <= mf)) {
    lista.push({ ano: a, mes: m, chave: `${a}-${String(m).padStart(2, "0")}` });
    m += 1;
    if (m > 12) {
      m = 1;
      a += 1;
    }
  }
  return lista;
};

const diaDoMes = (ano, mes, dia) => {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
};

const proximoMes = (ano, mes) => (mes === 12 ? { ano: ano + 1, mes: 1 } : { ano, mes: mes + 1 });

const item = (dados) => ({
  realizado: false,
  soCompetencia: false,
  pendencia: false,
  lojaId: null,
  lojaNome: null,
  ...dados,
  competencia: dados.competencia || dados.data,
  valor: dinheiro(dados.valor),
});

const dentro = (dia, inicio, fim) => dia && dia >= inicio && dia <= fim;

// ---------------------------------------------------------------- fontes

// Só as colunas usadas, em objetos simples (raw): com anos de registros, o
// findAll completo (todas as colunas, instâncias do Sequelize) levava segundos.
const COLUNAS_REGISTRO = ["id", "lojaId", "maquinaId", "inicio", "fim", "valorDinheiro", "valorCartaoPix", "valorCartaoPixLiquido", "taxaDeCartao", "valorBlink", "blinkNoTotal"];
const registrosDeDinheiro = async (inicio, fim) => {
  const where = { fim: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } };
  const registros = await RegistroDinheiro.findAll({
    where,
    attributes: COLUNAS_REGISTRO,
    include: [
      { model: Loja, as: "loja", attributes: ["id", "nome"], required: false },
      { model: Maquina, as: "maquina", attributes: ["id", "codigo", "nome"], required: false },
    ],
    raw: true,
    nest: true,
  }).catch(async () =>
    // Sem as associações com alias, busca sem include
    RegistroDinheiro.findAll({ where, attributes: COLUNAS_REGISTRO, raw: true }),
  );
  const lista = [];
  for (const r of registros) {
    // raw + nest: associação vazia vem como { id: null, ... }
    if (r.maquina && !r.maquina.id) r.maquina = null;
    if (r.loja && !r.loja.id) r.loja = null;
    const dia = diaBrt(r.fim);
    const onde = r.maquina ? `${r.loja?.nome || "Loja"} · máquina ${r.maquina.codigo}` : r.loja?.nome || "Loja";
    const periodo = `${diaBrt(r.inicio)?.split("-").reverse().join("/")} a ${dia.split("-").reverse().join("/")}`;
    const base = { data: dia, lojaId: r.lojaId, lojaNome: r.loja?.nome || null, realizado: true, fonte: "REGISTRO_DINHEIRO", link: "/registrar-dinheiro" };
    const dinheiroContado = Number(r.valorDinheiro || 0) + (r.blinkNoTotal ? Number(r.valorBlink || 0) : 0);
    const cartao = Number(r.valorCartaoPix || 0);
    const liquido = Number(r.valorCartaoPixLiquido || 0);
    const taxa = Number(r.taxaDeCartao || 0) || (cartao && liquido ? cartao - liquido : 0);
    if (dinheiroContado > 0) {
      lista.push(item({ ...base, chave: `REGISTRO_DINHEIRO:${r.id}:dinheiro`, natureza: "RECEITA", categoriaChave: "receita_dinheiro", valor: dinheiroContado, descricao: `Dinheiro · ${onde} (${periodo})` }));
    }
    if (cartao > 0) {
      lista.push(item({ ...base, chave: `REGISTRO_DINHEIRO:${r.id}:cartao`, natureza: "RECEITA", categoriaChave: "receita_cartao", valor: cartao, descricao: `Cartão/Pix (bruto) · ${onde} (${periodo})` }));
    }
    if (taxa > 0) {
      lista.push(item({ ...base, chave: `REGISTRO_DINHEIRO:${r.id}:taxa`, natureza: "DESPESA", categoriaChave: "taxa_cartao", valor: taxa, descricao: `Taxa de cartão · ${onde} (${periodo})` }));
    }
  }
  return lista;
};

const gastosVariaveis = async (inicio, fim) => {
  const gastos = await GastoVariavel.findAll({
    where: { dataInicio: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } },
  });
  const lojas = await mapaLojas(gastos.map((g) => g.lojaId));
  const veiculos = new Map(
    (await Veiculo.findAll({ where: { id: [...new Set(gastos.map((g) => g.veiculoId).filter(Boolean))] }, attributes: ["id", "nome", "placa"] }).catch(() => []))
      .map((v) => [v.id, v]),
  );
  return gastos.map((g) => {
    const nomeNorm = normalizarNomeGasto(g.nome);
    const categoriaChave = g.veiculoId ? "combustivel" : nomeNorm.startsWith("manutencao") ? "compra_peca" : "gasto_variavel";
    const veiculo = g.veiculoId ? veiculos.get(g.veiculoId) : null;
    return item({
      chave: `GASTO_VARIAVEL:${g.id}`,
      fonte: "GASTO_VARIAVEL",
      data: diaBrt(g.dataInicio),
      natureza: "DESPESA",
      categoriaChave,
      valor: g.valor,
      descricao: `${g.nome}${veiculo ? ` · ${veiculo.nome || ""} ${veiculo.placa || ""}`.trimEnd() : ""}${g.observacao ? ` — ${g.observacao}` : ""}`,
      lojaId: g.lojaId,
      lojaNome: lojas.get(g.lojaId) || null,
      realizado: true,
      link: "/gastos-variaveis",
    });
  });
};

const gastosFixos = async (inicio, fim, config) => {
  const diaVenc = Number(config.diaVencimentoFixos) || 10;
  const gastos = await GastoFixoLoja.findAll();
  const lojasAtivas = await Loja.findAll({ where: { ativo: true }, attributes: ["id", "nome"] });
  const nomes = new Map(lojasAtivas.map((l) => [l.id, l.nome]));
  const porLoja = new Map();
  for (const g of gastos) {
    if (!nomes.has(g.lojaId)) continue;
    if (!porLoja.has(g.lojaId)) porLoja.set(g.lojaId, []);
    porLoja.get(g.lojaId).push(g);
  }
  const lista = [];
  for (const { ano, mes, chave } of mesesEntre(inicio, fim)) {
    for (const [lojaId, doLoja] of porLoja) {
      const vigentes = consolidarGastosFixosPorNome(doLoja.filter((g) => gastoVigenteNoMes(g, ano, mes)));
      for (const g of vigentes) {
        if (!(Number(g.valor) > 0)) continue;
        const nomeNorm = normalizarNomeGasto(g.nome);
        lista.push(
          item({
            chave: `GASTO_FIXO:${lojaId}:${nomeNorm.slice(0, 40)}:${chave}`,
            fonte: "GASTO_FIXO",
            data: diaDoMes(ano, mes, diaVenc),
            competencia: diaDoMes(ano, mes, 1),
            natureza: "DESPESA",
            categoriaChave: nomeNorm.includes("aluguel") ? "aluguel" : "gasto_fixo",
            valor: g.valor,
            descricao: `${g.nome} · ${nomes.get(lojaId)} (${String(mes).padStart(2, "0")}/${ano})`,
            lojaId,
            lojaNome: nomes.get(lojaId),
            link: `/lojas/${lojaId}`,
          }),
        );
      }
    }
  }
  return lista.filter((i) => dentro(i.competencia, inicio.slice(0, 8) + "01", fim) || dentro(i.data, inicio, fim));
};

const salarios = async (inicio, fim, config) => {
  const diaPag = Number(config.diaPagamentoSalario) || 5;
  const usuarios = await Usuario.findAll({
    where: { ativo: true, salario: { [Op.gt]: 0 } },
    attributes: ["id", "nome", "salario"],
  });
  const lista = [];
  for (const { ano, mes, chave } of mesesEntre(inicio, fim)) {
    const pag = proximoMes(ano, mes);
    for (const u of usuarios) {
      lista.push(
        item({
          chave: `SALARIO:${u.id}:${chave}`,
          fonte: "SALARIO",
          data: diaDoMes(pag.ano, pag.mes, diaPag),
          competencia: diaDoMes(ano, mes, 1),
          natureza: "DESPESA",
          categoriaChave: "salario",
          valor: u.salario,
          descricao: `Salário · ${u.nome} (${String(mes).padStart(2, "0")}/${ano})`,
          link: `/usuarios/${u.id}/editar`,
        }),
      );
    }
  }
  return lista;
};

const diariasExtras = async (inicio, fim) => {
  const extras = await PontoExtraDia.findAll({ where: { dia: { [Op.between]: [inicio, fim] }, valor: { [Op.gt]: 0 } } });
  const nomes = new Map(
    (await Usuario.findAll({ where: { id: [...new Set(extras.map((e) => e.usuarioId))] }, attributes: ["id", "nome"] })).map((u) => [u.id, u.nome]),
  );
  return extras.map((e) =>
    item({
      chave: `DIARIA_EXTRA:${e.id}`,
      fonte: "DIARIA_EXTRA",
      data: e.dia,
      natureza: "DESPESA",
      categoriaChave: "diaria",
      valor: e.valor,
      descricao: `Diária/extra · ${nomes.get(e.usuarioId) || "funcionário"} (${e.dia.split("-").reverse().join("/")})`,
      link: "/controle-ponto",
    }),
  );
};

const campanhas = async (inicio, fim) => {
  const lista = [];
  const custos = await CampanhaCusto.findAll({ include: [{ model: Campanha, as: "campanha", attributes: ["id", "nome", "dataInicio"] }] });
  for (const c of custos) {
    // Puxado de um gasto variável / conta a pagar: já entra pela origem
    if (c.origemId) continue;
    const dia = c.data || c.campanha?.dataInicio;
    if (!dentro(dia, inicio, fim)) continue;
    lista.push(
      item({
        chave: `CAMPANHA:custo:${c.id}`,
        fonte: "CAMPANHA",
        data: dia,
        natureza: "DESPESA",
        categoriaChave: "campanha",
        valor: c.valor,
        descricao: `${c.categoria}${c.descricao ? ` — ${c.descricao}` : ""} · campanha ${c.campanha?.nome || ""}`,
        realizado: true,
        link: `/campanhas/${c.campanhaId}`,
      }),
    );
  }
  const veiculos = await CampanhaVeiculo.findAll({
    where: { valorCombustivel: { [Op.gt]: 0 } },
    include: [{ model: Campanha, as: "campanha", attributes: ["id", "nome", "dataInicio"] }],
  });
  for (const v of veiculos) {
    const dia = v.campanha?.dataInicio;
    if (!dentro(dia, inicio, fim)) continue;
    lista.push(
      item({
        chave: `CAMPANHA:combustivel:${v.id}`,
        fonte: "CAMPANHA",
        data: dia,
        natureza: "DESPESA",
        categoriaChave: "combustivel",
        valor: v.valorCombustivel,
        descricao: `Combustível digitado · campanha ${v.campanha?.nome || ""}`,
        realizado: true,
        link: `/campanhas/${v.campanhaId}`,
      }),
    );
  }
  return lista;
};

const projetosDeLoja = async (inicio, fim) => {
  const custos = await ProjetoLojaCusto.findAll({
    where: { createdAt: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } },
    include: [{ model: ProjetoLoja, as: "projeto", attributes: ["id", "nome", "lojaId"], required: false }],
  }).catch(() => ProjetoLojaCusto.findAll({ where: { createdAt: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } } }));
  return custos.map((c) => {
    const projeto = c.projeto || null;
    return item({
      chave: `PROJETO_LOJA:${c.id}`,
      fonte: "PROJETO_LOJA",
      data: diaBrt(c.createdAt),
      natureza: "DESPESA",
      categoriaChave: "projeto_loja",
      valor: c.valor,
      descricao: `${c.categoria || "Custo"}${c.descricao ? ` — ${c.descricao}` : ""}${projeto ? ` · projeto ${projeto.nome}` : ""}`,
      lojaId: projeto?.lojaId || null,
      realizado: true,
      link: "/projetos-loja",
    });
  });
};

const comprasDeInsumo = async (inicio, fim) => {
  const compras = await InsumoCompra.findAll({
    where: { dataCompra: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } },
    include: [{ model: Insumo, as: "insumo", attributes: ["id", "nome", "unidade"] }],
  });
  return compras
    .map((c) => {
      const valor = Number(c.custoTotal || 0) || Number(c.custoUnitario || 0) * Number(c.quantidade || 0);
      return item({
        chave: `INSUMO_COMPRA:${c.id}`,
        fonte: "INSUMO_COMPRA",
        data: diaBrt(c.dataCompra),
        natureza: "DESPESA",
        categoriaChave: "compra_insumo",
        valor,
        descricao: `Insumo ${c.insumo?.nome || ""} · ${Number(c.quantidade || 0)} ${c.insumo?.unidade || ""}`.trim(),
        realizado: true,
        link: "/fabricacao-pelucia",
      });
    })
    .filter((i) => i.valor > 0);
};

// Custo dos prêmios que saíram das máquinas (por loja e mês). Só competência.
const custoDosPremios = async (inicio, fim) => {
  const saidas = await MovimentacaoProduto.findAll({
    attributes: ["produtoId", "quantidadeSaiu"],
    where: { quantidadeSaiu: { [Op.gt]: 0 } },
    include: [
      {
        model: Movimentacao,
        attributes: ["dataColeta"],
        required: true,
        where: { dataColeta: { [Op.between]: [inicioDoDiaBrt(inicio), fimDoDiaBrt(fim)] } },
        include: [{ model: Maquina, as: "maquina", attributes: ["lojaId"], required: true }],
      },
    ],
    raw: true,
    nest: true,
  });
  if (!saidas.length) return [];
  const ids = [...new Set(saidas.map((s) => s.produtoId))];
  const [medio, historico] = await Promise.all([calcularCustoMedioProdutos(ids, fimDoDiaBrt(fim)), buscarHistoricoCustoProduto(ids)]);
  const grupos = new Map();
  for (const s of saidas) {
    const dataColeta = s.Movimentacao?.dataColeta;
    const lojaId = s.Movimentacao?.maquina?.lojaId;
    const mes = diaBrt(dataColeta).slice(0, 7);
    const custo = Number(s.quantidadeSaiu) * custoUnitarioNaData(historico, medio, s.produtoId, dataColeta || fimDoDiaBrt(fim));
    const chave = `${lojaId}:${mes}`;
    grupos.set(chave, (grupos.get(chave) || 0) + custo);
  }
  const lojas = await mapaLojas([...grupos.keys()].map((k) => k.split(":")[0]));
  return [...grupos.entries()]
    .filter(([, v]) => v > 0)
    .map(([chave, valor]) => {
      const [lojaId, mes] = chave.split(":");
      const [a, m] = mes.split("-").map(Number);
      const ultimoDia = diaDoMes(a, m, 31);
      return item({
        chave: `CMV:${chave}`,
        fonte: "CMV",
        data: ultimoDia > fim ? fim : ultimoDia,
        competencia: ultimoDia > fim ? fim : ultimoDia,
        natureza: "DESPESA",
        categoriaChave: "compra_produto",
        valor,
        descricao: `Prêmios que saíram · ${lojas.get(lojaId) || "loja"} (${m}/${a})`,
        lojaId,
        lojaNome: lojas.get(lojaId) || null,
        soCompetencia: true,
        realizado: true,
        link: "/relatorios",
      });
    });
};

// Compras compradas/recebidas que ainda não geraram contas a pagar
const comprasSemConta = async (inicio, fim) => {
  const compras = await Compra.findAll({
    where: { status: { [Op.in]: ["COMPRADO", "RECEBIDO"] } },
    include: [
      { model: CompraItem, as: "itens", attributes: ["valorTotal", "tipoItem"] },
      { model: CompraCustoAdicional, as: "custosAdicionais", attributes: ["valor", "tipoValor", "moeda"], required: false },
      { model: ContaPagar, as: "contasPagar", attributes: ["id"], required: false },
    ],
  }).catch(() => []);
  const historicoCotacao = await buscarHistoricoCotacao("USD").catch(() => []);
  const lista = [];
  for (const c of compras) {
    if ((c.contasPagar || []).length) continue;
    const dia = c.dataCompra || diaBrt(c.createdAt);
    if (!dentro(dia, "2000-01-01", fim)) continue;
    const itens = (c.itens || []).reduce((s, i) => s + Number(i.valorTotal || 0), 0);
    const desconto =
      c.descontoTipo === "PERCENTUAL" ? (itens * Number(c.descontoValor || 0)) / 100 : Number(c.descontoValor || 0);
    const adicionais = (c.custosAdicionais || [])
      .filter((a) => (a.moeda || "BRL") === (c.moeda || "BRL"))
      .reduce((s, a) => s + (a.tipoValor === "PERCENTUAL" ? (itens * Number(a.valor || 0)) / 100 : Number(a.valor || 0)), 0);
    let total = itens - desconto + adicionais;
    if (c.moeda === "USD") {
      const cot = Number(cotacaoNaData(historicoCotacao, new Date()) || 5);
      total *= cot;
    }
    if (!(total > 0)) continue;
    lista.push(
      item({
        chave: `COMPRA_SEM_CONTA:${c.id}`,
        fonte: "COMPRA_SEM_CONTA",
        data: dia,
        natureza: "DESPESA",
        categoriaChave: "compra_estoque",
        valor: total,
        descricao: `Pedido ${c.numeroPedido ? `#${c.numeroPedido}` : ""} sem contas a pagar (${c.status === "RECEBIDO" ? "recebido" : "comprado"})`.replace("  ", " "),
        pendencia: true,
        link: "/compras",
      }),
    );
  }
  return lista;
};

const mapaLojas = async (ids) => {
  const unicos = [...new Set(ids.filter(Boolean))];
  if (!unicos.length) return new Map();
  const lojas = await Loja.findAll({ where: { id: unicos }, attributes: ["id", "nome"] });
  return new Map(lojas.map((l) => [l.id, l.nome]));
};

const LEITORES = {
  REGISTRO_DINHEIRO: registrosDeDinheiro,
  GASTO_VARIAVEL: gastosVariaveis,
  GASTO_FIXO: gastosFixos,
  SALARIO: salarios,
  DIARIA_EXTRA: diariasExtras,
  CAMPANHA: campanhas,
  PROJETO_LOJA: projetosDeLoja,
  INSUMO_COMPRA: comprasDeInsumo,
  CMV: custoDosPremios,
  COMPRA_SEM_CONTA: comprasSemConta,
};

/**
 * Itens do sistema no período. Cada item: { chave, fonte, data, competencia,
 * natureza, categoriaChave, valor, descricao, lojaId, realizado,
 * soCompetencia, pendencia, link, noFinanceiro, tituloId }
 */
export const lancamentosDoSistema = async ({ inicio, fim, config = {}, fontes, lojaId }) => {
  const ativas = Object.keys(LEITORES).filter((f) => (config.fontes?.[f] ?? true) && (!fontes || fontes.includes(f)));
  const resultados = await Promise.all(
    ativas.map((f) =>
      LEITORES[f](inicio, fim, config).catch((e) => {
        console.error(`Financeiro: erro ao ler ${f}:`, e.message);
        return [];
      }),
    ),
  );
  let lista = resultados.flat();
  if (lojaId) lista = lista.filter((i) => i.lojaId === lojaId);
  // Excluídos pelo financeiro não contam em lugar nenhum (voltam pela lixeira)
  if (lista.length) {
    const excluidos = new Set((await FinSistemaExcluido.findAll({ attributes: ["chave"] })).map((e) => e.chave));
    if (excluidos.size) lista = lista.filter((i) => !excluidos.has(i.chave));
  }

  // Itens já trazidos para o financeiro (viraram título)
  const chaves = lista.map((i) => i.chave);
  if (chaves.length) {
    const titulos = await ContaPagar.findAll({
      where: { origemSistema: { [Op.ne]: null } },
      attributes: ["id", "origemSistema", "origemId"],
    });
    const trazidos = new Map(titulos.map((t) => [`${t.origemSistema}:${t.origemId}`, t.id]));
    for (const i of lista) {
      const tituloId = trazidos.get(i.chave);
      i.noFinanceiro = Boolean(tituloId);
      i.tituloId = tituloId || null;
    }
  }
  return lista.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
};
