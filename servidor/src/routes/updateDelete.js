// Operações Update e Delete (Pessoa 3).
//
//   PUT    {caminho}/Patient/<ID>  -> 200 OK          | 400, 404, 413, 422
//   DELETE {caminho}/Patient/<ID>  -> 204 No Content  | 400
//
// Update: o identifier do corpo precisa ser igual ao <ID> da URL (senão 400). O recurso
// é gravado como foi enviado (substitui o anterior, sem mesclar). PUT em ID inexistente
// ou excluído responde 404: o Update não cria recursos.
// Delete: sempre 204 (idempotente). Depois dele, o Read responde 410 Gone.
//
// `validar` é o validador completo (src/validacao/validarPaciente.js), o mesmo do Create.

const { interpretarId, extrairIdentificador } = require('../util/identificador');
const { lerCorpoJson } = require('../util/corpo');
const { enviarJson, enviarSemConteudo, enviarErro } = require('../util/resposta');
const { validarMinimo } = require('../validacao/validarMinimo');
const { interpretarValidacao } = require('./createRead');

function criarRotasUpdateDelete({ armazenamento, validar = null } = {}) {
  if (!armazenamento) throw new Error('criarRotasUpdateDelete: informe o armazenamento.');

  // ---------- PUT /Patient/<ID> — Update ----------
  async function update(req, res, { params }) {
    const id = interpretarId(params.id);
    if (id === null) return enviarErro(res, 400, 'invalid', 'ID deve ser um inteiro positivo.');

    const corpo = await lerCorpoJson(req);
    if (!corpo.ok) return enviarErro(res, corpo.status, corpo.code, corpo.mensagem);

    const minimo = validarMinimo(corpo.dados);
    if (!minimo.ok) return enviarErro(res, 400, 'invalid', minimo.mensagem);

    if (extrairIdentificador(corpo.dados) !== id) {
      return enviarErro(res, 400, 'invalid', 'identifier ausente ou diferente do ID da URL.');
    }

    if (typeof validar === 'function') {
      const completo = interpretarValidacao(await validar(corpo.dados));
      if (!completo.ok) return enviarErro(res, completo.status, completo.code, completo.mensagem);
    }

    const atualizado = await armazenamento.atualizar(id, corpo.dados);
    if (!atualizado) return enviarErro(res, 404, 'not-found', `Recurso Patient/${id} não encontrado.`);
    return enviarJson(res, 200, atualizado);
  }

  // ---------- DELETE /Patient/<ID> — Delete ----------
  async function remover(req, res, { params }) {
    const id = interpretarId(params.id);
    if (id === null) return enviarErro(res, 400, 'invalid', 'ID deve ser um inteiro positivo.');

    await armazenamento.excluir(id);
    return enviarSemConteudo(res, 204);
  }

  return [
    { metodo: 'PUT', caminho: '/Patient/:id', tratar: update },
    { metodo: 'DELETE', caminho: '/Patient/:id', tratar: remover },
  ];
}

module.exports = { criarRotasUpdateDelete };
