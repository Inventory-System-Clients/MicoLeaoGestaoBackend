// Liga as máquinas aos produtos pelo cadastro (maquinas.produto_id) e acerta o
// nome delas. O servidor já faz isso sozinho ao subir
// (services/vinculoMaquinaProduto.js); este script serve para simular antes.
//
// Só mostra:   node --env-file=.env.teste scripts/corrigirNomeMaquinasProdutoRenomeado.js
// Corrige:     ... scripts/corrigirNomeMaquinasProdutoRenomeado.js --aplicar
import { sequelize } from "../src/database/connection.js";
import { vincularMaquinasAosProdutos } from "../src/services/vinculoMaquinaProduto.js";

sequelize.options.logging = false;
const aplicar = process.argv.includes("--aplicar");
const resultado = await vincularMaquinasAosProdutos({ aplicar });

for (const linha of resultado.ligadas) console.log(`🔗 ${linha.codigo}: "${linha.de}" -> "${linha.para}"`);
for (const linha of resultado.nomeAcertado) console.log(`✏️  ${linha.codigo}: "${linha.de}" -> "${linha.para}"`);
for (const linha of resultado.semProduto) console.log(`?  ${linha.codigo}: "${linha.nome}" (${linha.motivo})`);
console.log(
  `\n${resultado.ligadas.length} ligada(s), ${resultado.nomeAcertado.length} nome(s) acertado(s), ${resultado.semProduto.length} sem produto` +
    (aplicar ? "" : " — simulação, rode com --aplicar para gravar"),
);
await sequelize.close();
