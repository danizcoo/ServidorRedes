// Testes das operações Update e Delete (Pessoa 3), com o validador completo plugado,
// como no servidor real (npm start).
// Usa apenas o que vem com o Node.js: node:test, node:assert e fetch (Node 18+).
// Executar: npm test

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { criarServidor } = require('../server');
const { validarPaciente } = require('../src/validacao/validarPaciente');
const { montarIdentifier } = require('../src/util/identificador');

// Armazenamento em memória com o mesmo comportamento de src/storage.js,
// sem gravar em data/patients.json.
function criarArmazenamentoMemoria() {
  const pacientes = new Map();
  const excluidos = new Set();
  let proximoId = 1;
  const comId = (recurso, id) => ({ ...recurso, resourceType: 'Patient', id: String(id), identifier: montarIdentifier(id) });
  return {
    criar(recurso) {
      const id = proximoId++;
      pacientes.set(id, comId(recurso, id));
      return pacientes.get(id);
    },
    ler: (id) => pacientes.get(id) || null,
    atualizar(id, recurso) {
      if (!pacientes.has(id)) return null;
      pacientes.set(id, comId(recurso, id));
      return pacientes.get(id);
    },
    excluir(id) {
      const existia = pacientes.delete(id);
      if (existia) excluidos.add(id);
      return existia;
    },
    listarIDs: () => [...pacientes.keys()].sort((a, b) => a - b),
    foiExcluido: (id) => excluidos.has(id),
  };
}

const ANA = {
  resourceType: 'Patient',
  name: [{ family: 'Lima', given: ['Ana'] }],
  gender: 'female',
  birthDate: '1992-03-15',
  telecom: [{ system: 'phone', value: '(51) 99999-0000' }],
};

describe('Update e Delete', () => {
  let servidor;
  let base;

  before(async () => {
    servidor = criarServidor({ armazenamento: criarArmazenamentoMemoria(), validar: validarPaciente });
    await new Promise((ok) => servidor.listen(0, ok));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });
  after(() => new Promise((ok) => servidor.close(ok)));

  function enviar(metodo, caminho, corpo, tipo = 'application/json') {
    const opcoes = { method: metodo, headers: tipo ? { 'Content-Type': tipo } : {} };
    if (corpo !== undefined) opcoes.body = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
    return fetch(base + caminho, opcoes);
  }

  const ler = (id) => fetch(`${base}/Patient/${id}`);

  async function criar(paciente = ANA) {
    const r = await enviar('POST', '/Patient', paciente);
    assert.equal(r.status, 201);
    return r.json();
  }

  async function esperarErro(resposta, status, code) {
    assert.equal(resposta.status, status);
    const oo = await resposta.json();
    assert.equal(oo.resourceType, 'OperationOutcome');
    assert.equal(oo.issue[0].code, code);
    assert.equal(typeof oo.issue[0].diagnostics, 'string');
    return oo;
  }

  // ---------- PUT /Patient/<ID> — Update ----------

  test('PUT com identifier igual ao ID -> 200 com o recurso atualizado', async () => {
    const atual = await criar();
    const r = await enviar('PUT', `/Patient/${atual.id}`, { ...atual, gender: 'other' });
    assert.equal(r.status, 200);
    const corpo = await r.json();
    assert.equal(corpo.gender, 'other');
    assert.equal(corpo.id, atual.id);
    assert.deepEqual(corpo.identifier, atual.identifier);
    assert.equal((await (await ler(atual.id)).json()).gender, 'other');
  });

  test('PUT aceita o recurso como enviado (substitui, não mescla)', async () => {
    const atual = await criar();
    const { telecom: _removido, ...semTelecom } = atual;
    const r = await enviar('PUT', `/Patient/${atual.id}`, semTelecom);
    assert.equal(r.status, 200);
    assert.equal((await (await ler(atual.id)).json()).telecom, undefined);
  });

  test('PUT aceita identifier em forma simplificada', async () => {
    const atual = await criar();
    const { identifier: _i, ...resto } = atual;
    assert.equal((await enviar('PUT', `/Patient/${atual.id}`, { ...resto, identifier: [{ value: atual.id }] })).status, 200);
    assert.equal((await enviar('PUT', `/Patient/${atual.id}`, { ...resto, identifier: { value: Number(atual.id) } })).status, 200);
  });

  test('PUT com identifier diferente do ID da URL -> 400 e o recurso não muda', async () => {
    const atual = await criar();
    const outroId = String(Number(atual.id) + 100);
    await esperarErro(await enviar('PUT', `/Patient/${atual.id}`, {
      ...atual,
      gender: 'male',
      identifier: montarIdentifier(outroId),
    }), 400, 'invalid');
    assert.equal((await (await ler(atual.id)).json()).gender, 'female');
  });

  test('PUT sem identifier -> 400', async () => {
    const atual = await criar();
    const { identifier: _i, ...semIdentifier } = atual;
    await esperarErro(await enviar('PUT', `/Patient/${atual.id}`, semIdentifier), 400, 'invalid');
  });

  test('PUT com ID inválido na URL -> 400', async () => {
    for (const id of ['abc', '0', '-1', '01', '1.5']) {
      await esperarErro(await enviar('PUT', `/Patient/${id}`, ANA), 400, 'invalid');
    }
  });

  test('PUT em ID inexistente -> 404', async () => {
    await esperarErro(await enviar('PUT', '/Patient/999', { ...ANA, identifier: montarIdentifier(999) }), 404, 'not-found');
  });

  test('PUT com Content-Type errado, JSON malformado ou resourceType errado -> 400', async () => {
    const atual = await criar();
    const caminho = `/Patient/${atual.id}`;
    await esperarErro(await enviar('PUT', caminho, atual, 'text/plain'), 400, 'invalid');
    await esperarErro(await enviar('PUT', caminho, '{ "resourceType": '), 400, 'structure');
    await esperarErro(await enviar('PUT', caminho, { ...atual, resourceType: 'Observation' }), 400, 'invalid');
  });

  test('PUT com dados inválidos -> 400 (estrutura) ou 422 (regra de negócio)', async () => {
    const atual = await criar();
    const caminho = `/Patient/${atual.id}`;
    await esperarErro(await enviar('PUT', caminho, { ...atual, active: 'sim' }), 400, 'invalid');
    await esperarErro(await enviar('PUT', caminho, { ...atual, birthDate: '2023-02-30' }), 400, 'invalid');
    await esperarErro(await enviar('PUT', caminho, { ...atual, birthDate: '2999-01-01' }), 422, 'business-rule');
    await esperarErro(await enviar('PUT', caminho, { ...atual, telecom: [{ value: '123' }] }), 422, 'business-rule');
    assert.equal((await (await ler(atual.id)).json()).birthDate, '1992-03-15');
  });

  // ---------- DELETE /Patient/<ID> — Delete ----------

  test('DELETE -> 204 sem corpo; Read depois -> 410; some do PatientIDs', async () => {
    const atual = await criar();
    const r = await enviar('DELETE', `/Patient/${atual.id}`, undefined, null);
    assert.equal(r.status, 204);
    assert.equal(await r.text(), '');
    await esperarErro(await ler(atual.id), 410, 'deleted');

    const ids = await fetch(`${base}/PatientIDs`);
    if (ids.status === 200) assert.ok(!(await ids.json()).includes(Number(atual.id)));
    else assert.equal(ids.status, 204);
  });

  test('DELETE repetido ou em ID inexistente -> 204', async () => {
    const atual = await criar();
    assert.equal((await enviar('DELETE', `/Patient/${atual.id}`, undefined, null)).status, 204);
    assert.equal((await enviar('DELETE', `/Patient/${atual.id}`, undefined, null)).status, 204);
    assert.equal((await enviar('DELETE', '/Patient/999', undefined, null)).status, 204);
    await esperarErro(await ler(999), 404, 'not-found');
  });

  test('DELETE com ID inválido -> 400', async () => {
    for (const id of ['abc', '0', '-1']) {
      await esperarErro(await enviar('DELETE', `/Patient/${id}`, undefined, null), 400, 'invalid');
    }
  });

  test('PUT em paciente excluído -> 404 (não recria o recurso)', async () => {
    const atual = await criar();
    await enviar('DELETE', `/Patient/${atual.id}`, undefined, null);
    await esperarErro(await enviar('PUT', `/Patient/${atual.id}`, atual), 404, 'not-found');
    await esperarErro(await ler(atual.id), 410, 'deleted');
  });
});
