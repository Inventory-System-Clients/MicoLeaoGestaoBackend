// Agenda do dia: o carro da pessoa (era a retirada/devolução da rota).
// Retirar e devolver gravam no veículo (em uso, km, combustível, limpeza,
// estado) e no histórico do veículo (MovimentacaoVeiculo), numa transação só.
// Mesmas regras da tela de Veículos: km obrigatório e nunca menor que o atual.
import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { Veiculo, MovimentacaoVeiculo, Usuario } from "../models/index.js";
import { erroTarefa } from "./tarefaAcoes.js";

const texto = (valor, max = 30) => {
  const limpo = String(valor ?? "").trim();
  return limpo ? limpo.slice(0, max) : null;
};

const lerKm = (km, atual) => {
  const numero = Math.floor(Number(km));
  if (km === undefined || km === null || String(km).trim() === "" || !Number.isFinite(numero) || numero < 0) {
    throw erroTarefa(400, "Informe a quilometragem do veículo.");
  }
  if (numero < Number(atual || 0)) throw erroTarefa(400, `A quilometragem não pode ser menor que ${atual} km.`);
  return numero;
};

// Última movimentação de cada veículo em uso -> quem está com ele
const ultimasDosEmUso = async (transaction) => {
  const emUso = await Veiculo.findAll({ where: { emUso: true }, transaction });
  const resultado = [];
  for (const veiculo of emUso) {
    const ultima = await MovimentacaoVeiculo.findOne({
      where: { veiculoId: veiculo.id, tipo: { [Op.in]: ["retirada", "devolucao"] } },
      order: [["dataHora", "DESC"]],
      transaction,
    });
    resultado.push({ veiculo, ultima });
  }
  return resultado;
};

// O carro que está com a pessoa agora (ou null)
export const carroComPessoa = async (usuarioId, { transaction } = {}) => {
  const emUso = await ultimasDosEmUso(transaction);
  const meu = emUso.find(
    ({ ultima }) => ultima?.tipo === "retirada" && String(ultima.usuarioId) === String(usuarioId),
  );
  if (!meu) return null;
  return { veiculo: meu.veiculo, retiradaEm: meu.ultima.dataHora, kmRetirada: meu.ultima.km };
};

// Retirar: { veiculoId, km, combustivel, limpeza, estado, modo, obs }
export const retirarCarro = async (usuario, corpo) =>
  sequelize.transaction(async (transaction) => {
    const jaTem = await carroComPessoa(usuario.id, { transaction });
    if (jaTem) throw erroTarefa(409, `Você já está com ${jaTem.veiculo.nome}. Devolva antes de pegar outro.`);
    const veiculo = corpo?.veiculoId
      ? await Veiculo.findByPk(corpo.veiculoId, { transaction, lock: transaction.LOCK.UPDATE })
      : null;
    if (!veiculo) throw erroTarefa(400, "Escolha o veículo.");
    if (veiculo.parada) throw erroTarefa(409, "Esse veículo está parado (fora de uso).");
    if (veiculo.emUso) throw erroTarefa(409, "Esse veículo já está em uso com outra pessoa.");
    const km = lerKm(corpo.km, veiculo.km);
    const agora = new Date();
    const dados = {
      emUso: true,
      km,
      ...(texto(corpo.combustivel) ? { nivelCombustivel: texto(corpo.combustivel) } : {}),
      ...(texto(corpo.limpeza) ? { nivelLimpeza: texto(corpo.limpeza) } : {}),
      ...(texto(corpo.estado) ? { estado: texto(corpo.estado) } : {}),
      ...(texto(corpo.modo) ? { modo: texto(corpo.modo) } : {}),
    };
    await veiculo.update(dados, { transaction });
    await MovimentacaoVeiculo.create(
      {
        veiculoId: veiculo.id,
        usuarioId: usuario.id,
        tipo: "retirada",
        dataHora: agora,
        gasolina: veiculo.nivelCombustivel,
        nivel_limpeza: veiculo.nivelLimpeza,
        estado: veiculo.estado,
        modo: veiculo.modo,
        km,
        obs: texto(corpo.obs, 500) ? `Agenda do dia — ${texto(corpo.obs, 500)}` : "Retirado pela agenda do dia",
      },
      { transaction },
    );
    return veiculo;
  });

// Devolver o carro que está com a pessoa: { km, combustivel, limpeza, estado, obs }
export const devolverCarro = async (usuario, corpo) =>
  sequelize.transaction(async (transaction) => {
    const comigo = await carroComPessoa(usuario.id, { transaction });
    if (!comigo) throw erroTarefa(409, "Você não está com nenhum veículo.");
    const veiculo = await Veiculo.findByPk(comigo.veiculo.id, { transaction, lock: transaction.LOCK.UPDATE });
    const km = lerKm(corpo?.km, veiculo.km);
    await veiculo.update(
      {
        emUso: false,
        km,
        ...(texto(corpo?.combustivel) ? { nivelCombustivel: texto(corpo.combustivel) } : {}),
        ...(texto(corpo?.limpeza) ? { nivelLimpeza: texto(corpo.limpeza) } : {}),
        ...(texto(corpo?.estado) ? { estado: texto(corpo.estado) } : {}),
      },
      { transaction },
    );
    await MovimentacaoVeiculo.create(
      {
        veiculoId: veiculo.id,
        usuarioId: usuario.id,
        tipo: "devolucao",
        dataHora: new Date(),
        gasolina: veiculo.nivelCombustivel,
        nivel_limpeza: veiculo.nivelLimpeza,
        estado: veiculo.estado,
        modo: veiculo.modo,
        km,
        obs: texto(corpo?.obs, 500) ? `Agenda do dia — ${texto(corpo.obs, 500)}` : "Devolvido pela agenda do dia",
      },
      { transaction },
    );
    return { veiculo, kmRodado: km - Number(comigo.kmRetirada || km) };
  });

// Para a agenda: carro que está com a pessoa, o que ela fez com carro em cada
// dia do período (retiradas e devoluções) e os carros livres para retirar.
export const carroNaAgenda = async (usuarioId, inicio, fim) => {
  const comigo = usuarioId ? await carroComPessoa(usuarioId) : null;
  const [movimentos, livres] = await Promise.all([
    usuarioId
      ? MovimentacaoVeiculo.findAll({
          where: {
            usuarioId,
            tipo: { [Op.in]: ["retirada", "devolucao"] },
            // dia de Brasília: de 03:00Z do início até 03:00Z do dia seguinte ao fim
            dataHora: {
              [Op.gte]: new Date(`${inicio}T03:00:00Z`),
              [Op.lt]: new Date(new Date(`${fim}T03:00:00Z`).getTime() + 86400000),
            },
          },
          include: [{ model: Veiculo, as: "veiculo", attributes: ["id", "nome", "modelo", "emoji", "tipo"] }],
          order: [["dataHora", "ASC"]],
        })
      : [],
    Veiculo.findAll({
      where: { emUso: false, parada: false },
      attributes: ["id", "nome", "modelo", "emoji", "tipo", "km", "nivelCombustivel", "nivelLimpeza", "estado"],
      order: [["nome", "ASC"]],
    }),
  ]);
  const diaDe = (data) => new Date(new Date(data).getTime() - 3 * 3600000).toISOString().slice(0, 10);
  return {
    comigo: comigo
      ? {
          veiculo: {
            id: comigo.veiculo.id,
            nome: comigo.veiculo.nome,
            modelo: comigo.veiculo.modelo,
            emoji: comigo.veiculo.emoji,
            tipo: comigo.veiculo.tipo,
            km: comigo.veiculo.km,
          },
          retiradaEm: comigo.retiradaEm,
          kmRetirada: comigo.kmRetirada,
        }
      : null,
    movimentos: movimentos.map((m) => ({
      id: m.id,
      dia: diaDe(m.dataHora),
      tipo: m.tipo,
      dataHora: m.dataHora,
      km: m.km,
      gasolina: m.gasolina,
      veiculo: m.veiculo,
    })),
    livres,
  };
};
