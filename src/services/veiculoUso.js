// Tela de Veículos (refeita em 07/12/2026): pegar e devolver um veículo numa
// transação só (antes eram duas chamadas soltas: PUT no veículo + POST no
// histórico), o painel da frota (quem está com cada veículo, desde quando) e
// as viagens (cada saída ligada à sua volta, com km rodado e tempo).
// Mesmas regras da agenda (services/agendaCarro.js): km obrigatório e nunca
// menor que o atual; um veículo por pessoa de cada vez.
import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Veiculo, MovimentacaoVeiculo, Usuario } from "../models/index.js";

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });

const texto = (valor, max = 30) => {
  const limpo = String(valor ?? "").trim();
  return limpo ? limpo.slice(0, max) : null;
};

const lerKm = (km, atual) => {
  const numero = Math.floor(Number(km));
  if (km === undefined || km === null || String(km).trim() === "" || !Number.isFinite(numero) || numero < 0) {
    throw erro(400, "Informe a quilometragem (km) do painel.");
  }
  if (numero < Number(atual || 0)) throw erro(400, `A quilometragem não pode ser menor que ${atual} km.`);
  return numero;
};

const nomeDe = async (usuarioId, transaction) => {
  const usuario = await Usuario.findByPk(usuarioId, { attributes: ["id", "nome"], transaction });
  return usuario?.nome || "";
};

// Quem está com o veículo agora: a última retirada/devolução dele
const ultimaSaidaOuVolta = (veiculoId, transaction) =>
  MovimentacaoVeiculo.findOne({
    where: { veiculoId, tipo: { [Op.in]: ["retirada", "devolucao"] } },
    order: [["dataHora", "DESC"]],
    transaction,
  });

// Veículo que já está com a pessoa (ou null)
const veiculoComPessoa = async (usuarioId, transaction) => {
  const emUso = await Veiculo.findAll({ where: { emUso: true }, transaction });
  for (const veiculo of emUso) {
    const ultima = await ultimaSaidaOuVolta(veiculo.id, transaction);
    if (ultima?.tipo === "retirada" && String(ultima.usuarioId) === String(usuarioId)) return veiculo;
  }
  return null;
};

// Pegar: { usuarioId (quem vai usar; vazio = quem registra), km, combustivel,
// limpeza, estado, modo, obs }
export const pegarVeiculo = async (registrador, veiculoId, corpo = {}) =>
  sequelize.transaction(async (transaction) => {
    const usuarioId = corpo.usuarioId || registrador.id;
    if (String(usuarioId) !== String(registrador.id)) {
      const pessoa = await Usuario.findByPk(usuarioId, { attributes: ["id", "ativo"], transaction });
      if (!pessoa || pessoa.ativo === false) throw erro(400, "Escolha uma pessoa ativa para usar o veículo.");
    }
    const veiculo = await Veiculo.findByPk(veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!veiculo) throw erro(404, "Veículo não encontrado.");
    if (veiculo.parada) throw erro(409, `${veiculo.nome} está parado (fora de uso). Coloque de volta em uso antes.`);
    if (veiculo.emUso) throw erro(409, `${veiculo.nome} já está em uso. Registre a devolução antes.`);
    const jaTem = await veiculoComPessoa(usuarioId, transaction);
    if (jaTem) {
      const quem = String(usuarioId) === String(registrador.id) ? "Você já está" : "Essa pessoa já está";
      throw erro(409, `${quem} com ${jaTem.nome}. Devolva antes de pegar outro.`);
    }
    const km = lerKm(corpo.km, veiculo.km);
    await veiculo.update(
      {
        emUso: true,
        km,
        ...(texto(corpo.combustivel) ? { nivelCombustivel: texto(corpo.combustivel) } : {}),
        ...(texto(corpo.limpeza) ? { nivelLimpeza: texto(corpo.limpeza) } : {}),
        ...(texto(corpo.estado) ? { estado: texto(corpo.estado) } : {}),
        ...(texto(corpo.modo) ? { modo: texto(corpo.modo) } : {}),
      },
      { transaction },
    );
    const outraPessoa = String(usuarioId) !== String(registrador.id);
    const obs = [texto(corpo.obs, 500), outraPessoa ? `Registrado por ${registrador.nome || "outra pessoa"}` : null]
      .filter(Boolean)
      .join(" — ");
    await MovimentacaoVeiculo.create(
      {
        veiculoId: veiculo.id,
        usuarioId,
        tipo: "retirada",
        dataHora: new Date(),
        gasolina: veiculo.nivelCombustivel,
        nivel_limpeza: veiculo.nivelLimpeza,
        estado: veiculo.estado,
        modo: veiculo.modo,
        km,
        obs: obs || null,
      },
      { transaction },
    );
    return { veiculo, pessoa: await nomeDe(usuarioId, transaction) };
  });

// Devolver: { km, combustivel, limpeza, estado, obs }. Fica no nome de quem
// estava com o veículo (assim a viagem fecha certinho); se outra pessoa
// registrou, isso fica anotado.
export const devolverVeiculo = async (registrador, veiculoId, corpo = {}) =>
  sequelize.transaction(async (transaction) => {
    const veiculo = await Veiculo.findByPk(veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!veiculo) throw erro(404, "Veículo não encontrado.");
    if (!veiculo.emUso) throw erro(409, `${veiculo.nome} não está em uso.`);
    const ultima = await ultimaSaidaOuVolta(veiculo.id, transaction);
    const comQuem = ultima?.tipo === "retirada" && ultima.usuarioId ? ultima.usuarioId : registrador.id;
    const km = lerKm(corpo.km, veiculo.km);
    await veiculo.update(
      {
        emUso: false,
        km,
        ...(texto(corpo.combustivel) ? { nivelCombustivel: texto(corpo.combustivel) } : {}),
        ...(texto(corpo.limpeza) ? { nivelLimpeza: texto(corpo.limpeza) } : {}),
        ...(texto(corpo.estado) ? { estado: texto(corpo.estado) } : {}),
      },
      { transaction },
    );
    const outraPessoa = String(comQuem) !== String(registrador.id);
    const obs = [texto(corpo.obs, 500), outraPessoa ? `Devolução registrada por ${registrador.nome || "outra pessoa"}` : null]
      .filter(Boolean)
      .join(" — ");
    await MovimentacaoVeiculo.create(
      {
        veiculoId: veiculo.id,
        usuarioId: comQuem,
        tipo: "devolucao",
        dataHora: new Date(),
        gasolina: veiculo.nivelCombustivel,
        nivel_limpeza: veiculo.nivelLimpeza,
        estado: veiculo.estado,
        modo: veiculo.modo,
        km,
        obs: obs || null,
      },
      { transaction },
    );
    const kmSaida = ultima?.tipo === "retirada" ? Number(ultima.km || km) : km;
    return { veiculo, kmRodado: Math.max(0, km - kmSaida) };
  });

const DIA = 86400000;
// Dia de Brasília (UTC-3) -> limites em UTC
const inicioDoDia = (dia) => new Date(`${dia}T03:00:00Z`);
const fimDoDia = (dia) => new Date(inicioDoDia(dia).getTime() + DIA);
const diaValido = (dia) => /^\d{4}-\d{2}-\d{2}$/.test(String(dia || ""));

const registro = (m) =>
  m && {
    id: m.id,
    dataHora: m.dataHora,
    km: m.km,
    combustivel: m.gasolina,
    limpeza: m.nivel_limpeza,
    estado: m.estado,
    modo: m.modo,
    obs: m.obs,
  };

const resumoVeiculo = (v) => v && { id: v.id, nome: v.nome, modelo: v.modelo, emoji: v.emoji, tipo: v.tipo, placa: v.placa };

// Viagens: cada retirada ligada à devolução seguinte do mesmo veículo.
// Filtros: veiculoId, usuarioId, inicio, fim (dias de Brasília, AAAA-MM-DD).
// Busca 15 dias antes do início para achar a saída de quem voltou no período.
export const viagensDeVeiculos = async ({ veiculoId, usuarioId, inicio, fim } = {}) => {
  if (!diaValido(inicio) || !diaValido(fim)) throw erro(400, "Informe o período (início e fim).");
  if (inicio > fim) throw erro(400, "O início do período é depois do fim.");
  const de = inicioDoDia(inicio);
  const ate = fimDoDia(fim);
  const movimentos = await MovimentacaoVeiculo.findAll({
    where: {
      ...(veiculoId ? { veiculoId } : {}),
      dataHora: { [Op.gte]: new Date(de.getTime() - 15 * DIA), [Op.lt]: ate },
    },
    include: [
      { model: Veiculo, as: "veiculo", attributes: ["id", "nome", "modelo", "emoji", "tipo", "placa"] },
      { model: Usuario, as: "usuario", attributes: ["id", "nome"] },
    ],
    order: [["dataHora", "ASC"]],
  });

  const abertas = new Map(); // veiculoId -> viagem aberta
  const viagens = [];
  const abastecimentos = [];
  const pessoa = (m) => (m.usuario ? { id: m.usuario.id, nome: m.usuario.nome } : null);

  for (const m of movimentos) {
    const chave = String(m.veiculoId);
    if (m.tipo === "retirada") {
      const anterior = abertas.get(chave);
      if (anterior) anterior.semVolta = true; // saiu de novo sem registrar a volta
      const viagem = {
        id: m.id,
        veiculo: resumoVeiculo(m.veiculo),
        pessoa: pessoa(m),
        saida: registro(m),
        volta: null,
        abastecimentos: [],
      };
      viagens.push(viagem);
      abertas.set(chave, viagem);
    } else if (m.tipo === "devolucao") {
      const aberta = abertas.get(chave);
      if (aberta) {
        aberta.volta = registro(m);
        abertas.delete(chave);
      } else {
        // devolução sem saída registrada (dados antigos)
        viagens.push({
          id: m.id,
          veiculo: resumoVeiculo(m.veiculo),
          pessoa: pessoa(m),
          saida: null,
          volta: registro(m),
          abastecimentos: [],
        });
      }
    } else {
      const item = { ...registro(m), veiculo: resumoVeiculo(m.veiculo), pessoa: pessoa(m) };
      const aberta = abertas.get(chave);
      if (aberta) aberta.abastecimentos.push(item);
      if (new Date(m.dataHora) >= de && (!usuarioId || String(m.usuarioId) === String(usuarioId))) {
        abastecimentos.push(item);
      }
    }
  }

  const noPeriodo = (r) => r && new Date(r.dataHora) >= de && new Date(r.dataHora) < ate;
  const lista = viagens
    .filter((v) => noPeriodo(v.saida) || noPeriodo(v.volta) || (!v.volta && !v.semVolta && v.saida))
    .filter((v) => !usuarioId || String(v.pessoa?.id) === String(usuarioId))
    .map((v) => {
      const kmRodado = v.saida && v.volta ? Math.max(0, Number(v.volta.km || 0) - Number(v.saida.km || 0)) : null;
      const minutos =
        v.saida && v.volta ? Math.max(0, Math.round((new Date(v.volta.dataHora) - new Date(v.saida.dataHora)) / 60000)) : null;
      const situacao = v.volta ? (v.saida ? "fechada" : "sem_saida") : v.semVolta ? "sem_volta" : "em_andamento";
      return { ...v, kmRodado, minutos, situacao };
    })
    .reverse(); // mais recentes primeiro

  const somar = (mapa, chave, base, viagem) => {
    if (!chave) return;
    const atual = mapa.get(chave) || { ...base, viagens: 0, km: 0, minutos: 0 };
    atual.viagens += 1;
    atual.km += viagem.kmRodado || 0;
    atual.minutos += viagem.minutos || 0;
    mapa.set(chave, atual);
  };
  const porVeiculo = new Map();
  const porPessoa = new Map();
  for (const v of lista) {
    somar(porVeiculo, v.veiculo?.id, { veiculo: v.veiculo }, v);
    somar(porPessoa, v.pessoa?.id, { pessoa: v.pessoa }, v);
  }
  const ordenar = (mapa) => [...mapa.values()].sort((a, b) => b.km - a.km || b.viagens - a.viagens);

  return {
    viagens: lista,
    abastecimentos: abastecimentos.reverse(),
    resumo: {
      viagens: lista.length,
      km: lista.reduce((s, v) => s + (v.kmRodado || 0), 0),
      minutos: lista.reduce((s, v) => s + (v.minutos || 0), 0),
      abastecimentos: abastecimentos.length,
      porVeiculo: ordenar(porVeiculo),
      porPessoa: ordenar(porPessoa),
    },
  };
};

// Painel: todos os veículos + com quem está, desde quando, último registro e
// o uso dos últimos 30 dias (viagens e km).
export const painelDeVeiculos = async () => {
  const veiculos = await Veiculo.findAll({ order: [["nome", "ASC"]] });
  const ids = veiculos.map((v) => v.id);
  const desde = new Date(Date.now() - 30 * DIA);
  const movimentos = ids.length
    ? await MovimentacaoVeiculo.findAll({
        where: { veiculoId: { [Op.in]: ids } },
        include: [{ model: Usuario, as: "usuario", attributes: ["id", "nome"] }],
        order: [["dataHora", "DESC"]],
        limit: 5000,
      })
    : [];
  const porVeiculo = new Map();
  for (const m of movimentos) {
    const lista = porVeiculo.get(String(m.veiculoId)) || [];
    lista.push(m);
    porVeiculo.set(String(m.veiculoId), lista);
  }

  return veiculos.map((v) => {
    const lista = porVeiculo.get(String(v.id)) || []; // mais recente primeiro
    const ultimaSaidaVolta = lista.find((m) => m.tipo === "retirada" || m.tipo === "devolucao");
    const comQuem =
      v.emUso && ultimaSaidaVolta?.tipo === "retirada"
        ? {
            pessoa: ultimaSaidaVolta.usuario ? { id: ultimaSaidaVolta.usuario.id, nome: ultimaSaidaVolta.usuario.nome } : null,
            desde: ultimaSaidaVolta.dataHora,
            kmSaida: ultimaSaidaVolta.km,
          }
        : null;
    // uso dos últimos 30 dias: viagens fechadas (retirada -> devolução)
    let viagens = 0;
    let km = 0;
    const cronologico = [...lista].reverse();
    let saida = null;
    for (const m of cronologico) {
      if (m.tipo === "retirada") saida = m;
      else if (m.tipo === "devolucao" && saida) {
        if (new Date(m.dataHora) >= desde) {
          viagens += 1;
          km += Math.max(0, Number(m.km || 0) - Number(saida.km || 0));
        }
        saida = null;
      }
    }
    const ultimo = lista[0];
    return {
      ...v.toJSON(),
      comQuem,
      ultimoRegistro: ultimo
        ? {
            tipo: ultimo.tipo,
            dataHora: ultimo.dataHora,
            pessoa: ultimo.usuario ? { id: ultimo.usuario.id, nome: ultimo.usuario.nome } : null,
          }
        : null,
      uso30dias: { viagens, km },
      totalRegistros: lista.length,
    };
  });
};
