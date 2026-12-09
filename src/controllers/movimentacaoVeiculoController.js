import MovimentacaoVeiculo from "../models/MovimentacaoVeiculo.js";
import Veiculo from "../models/Veiculo.js";
import Usuario from "../models/Usuario.js";
import { Op, Sequelize } from "sequelize";
import { sequelize } from "../database/connection.js";
import { GastoVariavel, LogAtividade } from "../models/index.js";
import { inicioDoDiaBrasilia, fimDoDiaBrasilia } from "../utils/dataBrasilia.js";
// Buscar a última movimentação de cada veículo
export const ultimasMovimentacoesPorVeiculo = async (req, res) => {
  try {
    // Busca todas as últimas movimentações para cada veículo
    const ultimas = await MovimentacaoVeiculo.findAll({
      attributes: [
        [Sequelize.col("veiculoid"), "veiculoId"],
        [Sequelize.fn("MAX", Sequelize.col("datahora")), "ultimaDataHora"],
      ],
      group: ["veiculoid"],
      raw: true,
    });

    // Buscar os detalhes completos das últimas movimentações
    const ultimasDetalhes = await Promise.all(
      ultimas.map(async (u) => {
        const mov = await MovimentacaoVeiculo.findOne({
          where: {
            veiculoId: u.veiculoId,
            dataHora: u.ultimaDataHora,
          },
          include: [
            {
              model: Veiculo,
              as: "veiculo",
              attributes: ["id", "nome", "modelo"],
            },
            {
              model: Usuario,
              as: "usuario",
              attributes: ["id", "nome", "email"],
            },
          ],
        });
        return mov ? mov.toJSON() : null;
      }),
    );
    // Retorna um objeto { [veiculoId]: movimentacao }
    const resultado = {};
    ultimasDetalhes.forEach((mov) => {
      if (mov && mov.veiculoId) resultado[mov.veiculoId] = mov;
    });
    res.json(resultado);
  } catch (error) {
    console.error("Erro ao buscar últimas movimentações por veículo:", error);
    res
      .status(500)
      .json({ error: "Erro ao buscar últimas movimentações por veículo" });
  }
};

// Registrar movimentação (retirada ou devolução)
export const registrarMovimentacaoVeiculo = async (req, res) => {
  try {
    const { veiculoId, tipo, gasolina, nivel_limpeza, estado, modo, obs, km } =
      req.body;
    const usuarioId = req.usuario?.id;
    if (!veiculoId || !tipo || !usuarioId) {
      return res.status(400).json({ error: "Dados obrigatórios ausentes." });
    }

    const kmNumerico = Number(km);
    const kmInvalido =
      km === undefined ||
      km === null ||
      String(km).trim() === "" ||
      !Number.isFinite(kmNumerico) ||
      kmNumerico < 0;

    if (kmInvalido) {
      return res.status(400).json({
        error:
          "Quilometragem é obrigatória para retirada e devolução. Informe um valor válido de km.",
      });
    }

    const veiculo = await Veiculo.findByPk(veiculoId);
    if (!veiculo) {
      return res.status(404).json({ error: "Veículo não encontrado." });
    }

    const kmAtualVeiculo = Number(veiculo.km || 0);
    if (kmNumerico < kmAtualVeiculo) {
      return res.status(400).json({
        error: `A quilometragem informada (${kmNumerico}) não pode ser menor que a quilometragem atual do veículo (${kmAtualVeiculo}).`,
      });
    }

    const movimentacao = await MovimentacaoVeiculo.create({
      veiculoId,
      usuarioId,
      tipo,
      dataHora: new Date(),
      gasolina,
      nivel_limpeza,
      estado,
      modo,
      obs,
      km: kmNumerico,
    });

    await veiculo.update({ km: kmNumerico });

    res.status(201).json(movimentacao);
  } catch (error) {
    console.error("Erro ao registrar movimentação de veículo:", error);
    res
      .status(500)
      .json({ error: "Erro ao registrar movimentação de veículo" });
  }
};

// Listar movimentações com filtro por veiculo e data
export const listarMovimentacoesVeiculo = async (req, res) => {
  try {
    const { veiculoId, dataInicio, dataFim, tipo } = req.query;
    const where = {};
    if (veiculoId) where.veiculoId = veiculoId;
    if (tipo) where.tipo = tipo;
    let inicio, fim;
    if (dataInicio && dataFim) {
      inicio = inicioDoDiaBrasilia(dataInicio);
      fim = fimDoDiaBrasilia(dataFim);
      where.dataHora = { [Op.gte]: inicio, [Op.lte]: fim };
      console.log("[Filtro] Período:", { dataInicio, dataFim, inicio, fim });
    } else if (dataInicio && !dataFim) {
      inicio = inicioDoDiaBrasilia(dataInicio);
      fim = fimDoDiaBrasilia(dataInicio);
      where.dataHora = { [Op.gte]: inicio, [Op.lte]: fim };
      console.log("[Filtro] Só início:", { dataInicio, inicio, fim });
    } else if (!dataInicio && dataFim) {
      fim = fimDoDiaBrasilia(dataFim);
      where.dataHora = { [Op.lte]: fim };
      console.log("[Filtro] Só fim:", { dataFim, fim });
    }
    console.log("[Filtro] where:", JSON.stringify(where));
    const movimentacoes = await MovimentacaoVeiculo.findAll({
      where,
      include: [
        {
          model: Veiculo,
          as: "veiculo",
          attributes: ["id", "nome", "modelo", "km"],
        },
        { model: Usuario, as: "usuario", attributes: ["id", "nome", "email"] },
      ],
      order: [["dataHora", "DESC"]],
    });
    res.json(movimentacoes);
  } catch (error) {
    console.error("Erro ao listar movimentações de veículo:", error);
    res.status(500).json({ error: "Erro ao listar movimentações de veículo" });
  }
};

// ---------------------------------------------------------------------------
// Editar / excluir um registro do histórico do veículo (Admin/Dev ou quem
// ganhou a permissão). Cada registro guarda como o veículo ficou depois dele
// (km, combustível, limpeza, estado, modo); o veículo mostra o último.
// ---------------------------------------------------------------------------

const erroVeiculo = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const textoCurto = (valor, max = 30) => {
  const limpo = String(valor ?? "").trim();
  return limpo ? limpo.slice(0, max) : null;
};
const ordemCronologica = [
  ["dataHora", "ASC"],
  ["id", "ASC"],
];

// Registros do veículo em ordem cronológica
const historicoDoVeiculo = async (veiculoId, transaction) =>
  MovimentacaoVeiculo.findAll({ where: { veiculoId }, order: ordemCronologica, transaction });

// Abastecimento lançado pelo gasto variável de combustível (mesmo veículo e
// mesmo instante): o gasto é dono dele.
const gastoDoAbastecimento = (mov, transaction) =>
  mov.tipo === "abastecimento"
    ? GastoVariavel.findAll({ where: { veiculoId: mov.veiculoId, dataInicio: mov.dataHora }, transaction })
    : Promise.resolve([]);

const logVeiculo = (req, acao, entidadeId, detalhes) =>
  LogAtividade.create({
    usuarioId: req.usuario?.id,
    acao,
    entidade: "MovimentacaoVeiculo",
    entidadeId,
    detalhes,
    ipAddress: req.ip,
    userAgent: req.get("user-agent"),
  }).catch((err) => console.error("Erro ao criar log:", err));

// PUT /movimentacao-veiculos/:id — km, combustível, limpeza, estado, modo e
// observação. Tipo, pessoa e horário não mudam (mudariam quem está com o
// veículo e as viagens): para isso, exclua e registre de novo.
export const editarMovimentacaoVeiculo = async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (transaction) => {
      const mov = await MovimentacaoVeiculo.findByPk(req.params.id, { transaction });
      if (!mov) throw erroVeiculo(404, "Registro não encontrado.");
      const veiculo = await Veiculo.findByPk(mov.veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
      const lista = await historicoDoVeiculo(mov.veiculoId, transaction);
      const pos = lista.findIndex((m) => m.id === mov.id);
      const anterior = pos > 0 ? lista[pos - 1] : null;
      const seguinte = pos < lista.length - 1 ? lista[pos + 1] : null;

      const b = req.body || {};
      const tem = (campo) => Object.prototype.hasOwnProperty.call(b, campo);
      const dados = {};
      if (tem("km")) {
        const km = Math.floor(Number(b.km));
        if (b.km === null || String(b.km).trim() === "" || !Number.isFinite(km) || km < 0) {
          throw erroVeiculo(400, "Informe uma quilometragem válida.");
        }
        if (anterior && anterior.km !== null && km < Number(anterior.km)) {
          throw erroVeiculo(400, `O km não pode ser menor que ${anterior.km}, do registro anterior.`);
        }
        if (seguinte && seguinte.km !== null && km > Number(seguinte.km)) {
          throw erroVeiculo(400, `O km não pode ser maior que ${seguinte.km}, do registro seguinte.`);
        }
        dados.km = km;
      }
      if (tem("combustivel")) dados.gasolina = textoCurto(b.combustivel);
      if (tem("limpeza")) dados.nivel_limpeza = textoCurto(b.limpeza);
      if (tem("estado")) dados.estado = textoCurto(b.estado);
      if (tem("modo")) dados.modo = textoCurto(b.modo);
      if (tem("obs")) dados.obs = textoCurto(b.obs, 1000);

      const antes = mov.toJSON();
      await mov.update(dados, { transaction });

      // O último registro é o que o veículo mostra: acompanha a correção
      if (!seguinte && veiculo) {
        const novo = {};
        if (dados.km !== undefined) novo.km = dados.km;
        if (dados.gasolina) novo.nivelCombustivel = dados.gasolina;
        if (dados.nivel_limpeza) novo.nivelLimpeza = dados.nivel_limpeza;
        if (dados.estado) novo.estado = dados.estado;
        if (dados.modo) novo.modo = dados.modo;
        if (Object.keys(novo).length) await veiculo.update(novo, { transaction });
      }
      return { mov, antes, veiculoAtualizado: !seguinte };
    });
    logVeiculo(req, "EDITAR_MOVIMENTACAO_VEICULO", resultado.mov.id, { antes: resultado.antes, depois: req.body });
    res.json({ ...resultado.mov.toJSON(), veiculoAtualizado: resultado.veiculoAtualizado });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Erro ao editar movimentação de veículo:", error);
    res.status(500).json({ error: "Erro ao editar o registro do veículo" });
  }
};

// DELETE /movimentacao-veiculos/:id — apaga o registro e devolve o veículo ao
// que estava antes dele:
// - se era o último registro, km/combustível/limpeza/estado/modo voltam aos
//   do registro anterior;
// - se era a última saída/volta, "em uso" volta ao que era (saída apagada:
//   livre; volta apagada: com a pessoa de novo).
// Recusa: único registro do veículo (não há como saber o km de antes),
// abastecimento lançado por um gasto variável (exclua o gasto) e volta
// apagada quando a pessoa já está com outro veículo.
export const excluirMovimentacaoVeiculo = async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (transaction) => {
      const mov = await MovimentacaoVeiculo.findByPk(req.params.id, { transaction });
      if (!mov) throw erroVeiculo(404, "Registro não encontrado.");
      const veiculo = await Veiculo.findByPk(mov.veiculoId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!veiculo) throw erroVeiculo(404, "Veículo não encontrado.");

      const gastos = await gastoDoAbastecimento(mov, transaction);
      if (gastos.length) {
        const valor = gastos.reduce((s, g) => s + Number(g.valor || 0), 0);
        throw erroVeiculo(
          400,
          `Este abastecimento foi lançado junto com o gasto variável "${gastos[0].nome}" (R$ ${valor.toFixed(2).replace(".", ",")}). Exclua o gasto em Gastos variáveis antes; depois este registro pode ser excluído.`,
        );
      }

      const lista = await historicoDoVeiculo(mov.veiculoId, transaction);
      const pos = lista.findIndex((m) => m.id === mov.id);
      const restantes = lista.filter((m) => m.id !== mov.id);
      const eraUltimo = pos === lista.length - 1;
      if (eraUltimo && restantes.length === 0) {
        throw erroVeiculo(
          400,
          "É o único registro deste veículo: não há como saber o km e o estado de antes dele. Corrija o registro pelo ✏️ em vez de excluir.",
        );
      }

      const saidasVoltas = (arr) => arr.filter((m) => m.tipo === "retirada" || m.tipo === "devolucao");
      const mexeNoUso = saidasVoltas(lista).at(-1)?.id === mov.id;
      const novaUltimaSaidaVolta = saidasVoltas(restantes).at(-1) || null;
      const voltaComPessoa = mexeNoUso && novaUltimaSaidaVolta?.tipo === "retirada";

      if (voltaComPessoa) {
        // A pessoa da saída anterior não pode estar com outro veículo agora
        const outros = await Veiculo.findAll({
          where: { emUso: true, id: { [Op.ne]: veiculo.id } },
          transaction,
        });
        for (const outro of outros) {
          const ultima = await MovimentacaoVeiculo.findOne({
            where: { veiculoId: outro.id, tipo: { [Op.in]: ["retirada", "devolucao"] } },
            order: [["dataHora", "DESC"]],
            transaction,
          });
          if (ultima?.tipo === "retirada" && String(ultima.usuarioId) === String(novaUltimaSaidaVolta.usuarioId)) {
            throw erroVeiculo(
              400,
              `Excluir esta devolução deixaria ${veiculo.nome} de novo com a pessoa que saiu com ele, mas ela já está com ${outro.nome}. Registre a devolução de ${outro.nome} antes.`,
            );
          }
        }
      }

      const dadosVeiculo = {};
      if (eraUltimo) {
        const anterior = restantes.at(-1);
        if (anterior.km !== null && anterior.km !== undefined) dadosVeiculo.km = Number(anterior.km);
        if (anterior.gasolina) dadosVeiculo.nivelCombustivel = anterior.gasolina;
        if (anterior.nivel_limpeza) dadosVeiculo.nivelLimpeza = anterior.nivel_limpeza;
        if (anterior.estado) dadosVeiculo.estado = anterior.estado;
        if (anterior.modo) dadosVeiculo.modo = anterior.modo;
      }
      if (mexeNoUso) dadosVeiculo.emUso = voltaComPessoa;

      const antesVeiculo = {
        km: veiculo.km,
        emUso: veiculo.emUso,
        nivelCombustivel: veiculo.nivelCombustivel,
        nivelLimpeza: veiculo.nivelLimpeza,
        estado: veiculo.estado,
        modo: veiculo.modo,
      };
      if (Object.keys(dadosVeiculo).length) await veiculo.update(dadosVeiculo, { transaction });
      const apagado = mov.toJSON();
      await mov.destroy({ transaction });
      return { apagado, antesVeiculo, veiculo: dadosVeiculo };
    });
    logVeiculo(req, "EXCLUIR_MOVIMENTACAO_VEICULO", resultado.apagado.id, resultado);
    res.json({ ok: true, veiculoVoltou: resultado.veiculo });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Erro ao excluir movimentação de veículo:", error);
    res.status(500).json({ error: "Erro ao excluir o registro do veículo" });
  }
};
