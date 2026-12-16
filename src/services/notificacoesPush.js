// Notificação no celular (16/12/2026). Quem ativou em Alertas recebe uma
// notificação (Web Push, igual app) quando aparece alerta NOVO no sino dele.
//
// Como acha os alertas: a cada 5 min, para cada pessoa com aparelho ativado,
// chama as mesmas rotas que o sino chama (com um token dela, de 5 min), então
// vale exatamente o que ela veria — perfil, acessos e lojas dela.
import jwt from "jsonwebtoken";
import webpush from "web-push";
import { Op } from "sequelize";
import { Configuracao, PushAlertaVisto, PushInscricao, Usuario } from "../models/index.js";
import { temAcao } from "../permissoes/acessos.js";

const SITE = "https://micoleaogestao.selfmachine.com.br";
const CHAVE_INICIO = "__inicio__";
const HORAS_PARA_ESQUECER = 24;

// Tipos de alerta (mesmos ids, nomes e ícones do sino — AlertasContext.jsx)
export const TIPOS_PUSH = [
  { id: "maquina-offline", label: "Máquina offline", icone: "📴", rotas: ["/relatorios/alertas-offline"] },
  { id: "movimentacao", label: "Movimentação (contador)", icone: "🔄", rotas: ["/relatorios/alertas-movimentacao-out", "/relatorios/alertas-movimentacao-in"] },
  { id: "estoque-maquina", label: "Estoque baixo em máquina", icone: "🎮", rotas: ["/relatorios/alertas-estoque"] },
  { id: "estoque-loja", label: "Estoque baixo em loja", icone: "🏪", rotas: ["/estoque-lojas/todas/alertas"] },
  { id: "abastecimento-incompleto", label: "Abastecimento incompleto", icone: "📦", rotas: ["/relatorios/alertas-abastecimento-incompleto"] },
  { id: "desempenho", label: "Prêmios fora do esperado", icone: "⚠️", rotas: ["/relatorios/alertas-bom-desempenho"] },
  { id: "manutencao", label: "Manutenção pendente", icone: "🛠️", rotas: ["/manutencoes?abertas=1"] },
  { id: "manutencao-atrasada", label: "Manutenção atrasada", icone: "⏰", rotas: ["/manutencoes/alertas/atrasadas"] },
  { id: "manutencao-recorrente", label: "Manutenção recorrente", icone: "🔁", rotas: ["/manutencoes/alertas/recorrentes"] },
  { id: "maquina-parada", label: "Máquina sem movimentação", icone: "⏸️", rotas: ["/relatorios/alertas-maquina-parada"] },
  { id: "extintor", label: "Extintor vencendo", icone: "🧯", rotas: ["/relatorios/alertas-extintor"] },
  { id: "contrato", label: "Contrato vencendo", icone: "📄", rotas: ["/relatorios/alertas-contrato"] },
  { id: "carrinho-transito", label: "Carrinho não conferido", icone: "🔏", rotas: ["/lacres/alertas/em-transito"] },
  { id: "compra-pendente", label: "Compra pendente", icone: "🛒", rotas: ["/compras?status=PESQUISANDO,COMPRADO"] },
  { id: "sugestao-compra-pendente", label: "Sugestão de compra pendente", icone: "📝", rotas: ["/sugestoes-compra?status=PENDENTE"] },
  { id: "veiculos", label: "Veículos", icone: "🚗", rotas: ["/alertas-veiculos"] },
  { id: "divergencia-blink", label: "Divergência Blink", icone: "⚡", rotas: ["/registro-dinheiro/alertas-blink"] },
  { id: "divergencia-fichas-blink", label: "Divergência de fichas Blink", icone: "🎟️", rotas: ["/registro-dinheiro/alertas-fichas-blink"] },
];

// Quem tem só "alertas.jogadas" vê só esse tipo (igual ao sino)
export const tiposDoUsuario = (usuario) => {
  if (temAcao(usuario, "alertas.ver")) return TIPOS_PUSH;
  if (temAcao(usuario, "alertas.jogadas")) return TIPOS_PUSH.filter((t) => t.id === "desempenho");
  return [];
};

// ---------- chaves VAPID (identificam o servidor para o navegador) ----------
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY no ambiente, se tiver; senão cria uma
// vez e guarda em `configuracoes` (chave fora da tela de Configurações).
let chaves = null;
export const obterChaves = async () => {
  if (chaves) return chaves;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    chaves = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const linha = await Configuracao.findByPk("push.vapid");
    if (linha?.valor?.publicKey && linha?.valor?.privateKey) {
      chaves = linha.valor;
    } else {
      const novas = webpush.generateVAPIDKeys();
      // Outra instância pode ter criado ao mesmo tempo: fica a que gravou primeiro
      await Configuracao.findOrCreate({ where: { chave: "push.vapid" }, defaults: { valor: novas } });
      chaves = (await Configuracao.findByPk("push.vapid")).valor;
    }
  }
  webpush.setVapidDetails(SITE, chaves.publicKey, chaves.privateKey);
  return chaves;
};

// Manda para um aparelho. Inscrição vencida (404/410) é apagada.
export const enviarParaInscricao = async (inscricao, mensagem) => {
  await obterChaves();
  try {
    await webpush.sendNotification(
      { endpoint: inscricao.endpoint, keys: { p256dh: inscricao.p256dh, auth: inscricao.auth } },
      JSON.stringify(mensagem),
      { TTL: 6 * 60 * 60, urgency: "high" },
    );
    await inscricao.update({ ultimoEnvioEm: new Date() }).catch(() => {});
    return true;
  } catch (erro) {
    if (erro.statusCode === 404 || erro.statusCode === 410) {
      await inscricao.destroy().catch(() => {});
    } else {
      console.error("[push] envio:", erro.statusCode || "", erro.body || erro.message);
    }
    return false;
  }
};

// ---------- leitura dos alertas como a própria pessoa ----------
const PORTA = process.env.PORT || 3001;

const lerRota = async (rota, token) => {
  try {
    const resposta = await fetch(`http://127.0.0.1:${PORTA}/api${rota}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60000),
    });
    if (!resposta.ok) return [];
    const dados = await resposta.json();
    if (Array.isArray(dados)) return dados;
    if (Array.isArray(dados?.alertas)) return dados.alertas;
    return [];
  } catch {
    return [];
  }
};

const idDe = (...valores) => valores.find((v) => v !== undefined && v !== null && v !== "");

// Identidade estável do alerta: o mesmo alerta continua com a mesma chave
const chaveDoItem = (tipo, item) => {
  const partes = [
    idDe(item.id),
    idDe(item.maquina?.id, item.maquinaId),
    idDe(item.loja?.id, item.lojaId),
    idDe(item.produto?.id, item.produtoId),
    idDe(item.veiculo?.id, item.veiculoId, typeof item.veiculo === "string" ? item.veiculo : undefined),
    idDe(item.tipo),
  ].map((v) => (v === undefined ? "" : String(v)));
  return `${tipo}:${partes.join("|")}`.slice(0, 300);
};

const nomeComSub = (produto) =>
  produto?.nome
    ? produto.subcategoria && !produto.nome.toLowerCase().includes(String(produto.subcategoria).toLowerCase())
      ? `${produto.nome} · ${produto.subcategoria}`
      : produto.nome
    : "";

// Texto curto de um alerta (parecido com o cartão da tela de Alertas)
const descrever = (tipo, item) => {
  if (tipo === "compra-pendente") {
    return `Pedido de compra${item.fornecedor?.nome ? ` — ${item.fornecedor.nome}` : ""} (${item.status === "COMPRADO" ? "aguardando recebimento" : "em pesquisa"})`;
  }
  if (tipo === "sugestao-compra-pendente") {
    return `${item.itens?.length || 0} item(ns) sugerido(s) por ${item.criadoPor?.nome || "-"}`;
  }
  if (tipo === "divergencia-blink" || tipo === "divergencia-fichas-blink") {
    const dif = tipo === "divergencia-blink"
      ? `diferença R$ ${Number(item.diferencaBlink || 0).toFixed(2).replace(".", ",")}`
      : `diferença de ${Number(item.diferencaFichasBlink || 0)} ficha(s)`;
    return [item.loja?.nome, dif].filter(Boolean).join(" · ");
  }
  const maquina = [idDe(item.maquina?.codigo, item.codigoMaquina, item.maquinaCodigo), idDe(item.maquina?.nome, item.maquinaNome)]
    .filter(Boolean)
    .join(" · ");
  const principal =
    nomeComSub(item.produto) || item.produtoNome || item.nomeProduto || item.titulo ||
    (typeof item.veiculo === "string" ? item.veiculo : item.veiculo?.nome) || maquina || "";
  const loja = item.loja?.nome || item.lojaNome || (typeof item.maquina?.loja === "string" ? item.maquina.loja : "");
  const mensagem = item.mensagem || item.descricao || "";
  return [principal, principal === maquina ? "" : maquina, loja, mensagem]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(" · ")
    .slice(0, 200);
};

// Alertas atuais da pessoa: [{ tipo, chave, texto }]
export const alertasDoUsuario = async (usuario) => {
  const token = jwt.sign({ id: usuario.id, email: usuario.email, role: usuario.role }, process.env.JWT_SECRET, {
    expiresIn: "5m",
  });
  const tipos = tiposDoUsuario(usuario);
  const listas = await Promise.all(
    tipos.map(async (tipo) => {
      let itens = (await Promise.all(tipo.rotas.map((rota) => lerRota(rota, token)))).flat();
      if (tipo.id === "manutencao") {
        itens = itens.filter((item) => !["CONCLUIDA", "FINALIZADA"].includes(item.status));
      }
      return itens.map((item) => ({ tipo: tipo.id, chave: chaveDoItem(tipo.id, item), texto: descrever(tipo.id, item) }));
    }),
  );
  return listas.flat();
};

const mensagemDoTipo = (tipo, novos) => {
  const definicao = TIPOS_PUSH.find((t) => t.id === tipo);
  const titulo = `${definicao?.icone || "🔔"} ${definicao?.label || "Alerta"}`;
  if (novos.length === 1) {
    return { title: titulo, body: novos[0].texto || "Novo alerta", url: "/alertas", tag: tipo };
  }
  const exemplos = novos.slice(0, 3).map((n) => n.texto).filter(Boolean);
  return {
    title: `${titulo} (${novos.length} novos)`,
    body: exemplos.join("\n") + (novos.length > 3 ? `\ne mais ${novos.length - 3}` : ""),
    url: "/alertas",
    tag: tipo,
  };
};

let rodando = false;

// Uma rodada: para cada pessoa com aparelho, acha alertas novos e avisa
export const verificarAlertasPush = async () => {
  if (rodando) return;
  rodando = true;
  try {
    const inscricoes = await PushInscricao.findAll();
    const porUsuario = new Map();
    for (const inscricao of inscricoes) {
      if (!porUsuario.has(inscricao.usuarioId)) porUsuario.set(inscricao.usuarioId, []);
      porUsuario.get(inscricao.usuarioId).push(inscricao);
    }
    for (const [usuarioId, aparelhos] of porUsuario) {
      const usuario = await Usuario.findByPk(usuarioId);
      if (!usuario?.ativo || tiposDoUsuario(usuario).length === 0) continue;

      const atuais = await alertasDoUsuario(usuario);
      const vistos = await PushAlertaVisto.findAll({ where: { usuarioId }, attributes: ["chave"], raw: true });
      const jaVistas = new Set(vistos.map((v) => v.chave));
      const primeiraVez = !jaVistas.has(CHAVE_INICIO);
      const novos = primeiraVez ? [] : atuais.filter((a) => !jaVistas.has(a.chave));

      const agora = new Date();
      const linhas = [...new Set([CHAVE_INICIO, ...atuais.map((a) => a.chave)])].map((chave) => ({
        usuarioId,
        chave,
        vistoEm: agora,
      }));
      for (let i = 0; i < linhas.length; i += 500) {
        await PushAlertaVisto.bulkCreate(linhas.slice(i, i + 500), { updateOnDuplicate: ["vistoEm"] });
      }
      await PushAlertaVisto.destroy({
        where: { usuarioId, vistoEm: { [Op.lt]: new Date(agora.getTime() - HORAS_PARA_ESQUECER * 3600 * 1000) } },
      });
      if (novos.length === 0) continue;

      const porTipo = new Map();
      for (const novo of novos) {
        if (!porTipo.has(novo.tipo)) porTipo.set(novo.tipo, []);
        porTipo.get(novo.tipo).push(novo);
      }
      for (const aparelho of aparelhos) {
        const querTipo = (tipo) => !Array.isArray(aparelho.tipos) || aparelho.tipos.includes(tipo);
        for (const [tipo, lista] of porTipo) {
          if (querTipo(tipo)) await enviarParaInscricao(aparelho, mensagemDoTipo(tipo, lista));
        }
      }
    }
  } catch (erro) {
    console.error("[push] vigia:", erro.message);
  } finally {
    rodando = false;
  }
};
