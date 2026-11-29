// Testes do validador completo do Patient (400 / 422) e da integração com Create e Update.
// Executar: npm test

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { criarServidor } = require('../server');
const { validarPaciente } = require('../src/validacao/validarPaciente');

// Paciente completo, no mesmo formato que o cliente (cliente/script.js) envia
const COMPLETO = {
  resourceType: 'Patient',
  active: true,
  name: [{ use: 'official', family: 'Souza', given: ['Maria', 'Clara'] }],
  gender: 'female',
  birthDate: '1990-05-10',
  telecom: [
    { system: 'phone', value: '(51) 99999-0000', use: 'mobile' },
    { system: 'email', value: 'maria@exemplo.com' },
  ],
  address: [{ line: ['Rua A, 10'], city: 'Porto Alegre', state: 'RS', postalCode: '90000-000' }],
  maritalStatus: {
    coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-MaritalStatus', code: 'M', display: 'Casado(a)' }],
    text: 'Casado(a)',
  },
  communication: [{
    language: { coding: [{ system: 'urn:ietf:bcp:47', code: 'pt-BR', display: 'Português (Brasil)' }], text: 'Português (Brasil)' },
    preferred: true,
  }],
  contact: [{
    relationship: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0131', code: 'C', display: 'Emergency Contact' }], text: 'Marido' }],
    name: { text: 'João Souza' },
    telecom: [{ system: 'phone', value: '(51) 98888-1111' }],
  }],
};

// Como o servidor devolve o recurso (o cliente reenvia isso no Update)
const GRAVADO = {
  ...COMPLETO,
  id: '1',
  identifier: [{ use: 'official', system: 'urn:patientsonfire:patient-id', value: '1' }],
  meta: { lastUpdated: '2026-11-29T12:00:00.000Z' },
};

function esperar(paciente, status, trecho) {
  const r = validarPaciente(paciente);
  assert.equal(r.ok, false, `esperava erro ${status}`);
  assert.equal(r.status, status, r.mensagem);
  if (trecho) assert.match(r.mensagem, trecho);
}

describe('validarPaciente: recursos válidos', () => {
  test('paciente completo enviado pelo cliente', () => {
    assert.deepEqual(validarPaciente(COMPLETO), { ok: true });
  });
  test('paciente como devolvido pelo servidor (id, identifier, meta)', () => {
    assert.deepEqual(validarPaciente(GRAVADO), { ok: true });
  });
  test('só resourceType', () => {
    assert.deepEqual(validarPaciente({ resourceType: 'Patient' }), { ok: true });
  });
  test('datas parciais e óbito', () => {
    assert.deepEqual(validarPaciente({ resourceType: 'Patient', birthDate: '1950' }), { ok: true });
    assert.deepEqual(validarPaciente({ resourceType: 'Patient', birthDate: '1950-03', deceasedDateTime: '2020-01-31T14:30:00-03:00' }), { ok: true });
  });
});

describe('validarPaciente: 400 (estrutura)', () => {
  test('gender fora da lista', () => esperar({ ...COMPLETO, gender: 'xyz' }, 400, /gender/));
  test('elemento desconhecido', () => esperar({ ...COMPLETO, idade: 30 }, 400, /idade/));
  test('birthDate em formato errado', () => esperar({ ...COMPLETO, birthDate: '10/05/1990' }, 400, /birthDate/));
  test('birthDate com dia inexistente', () => esperar({ ...COMPLETO, birthDate: '2023-02-30' }, 400, /birthDate/));
  test('name que não é lista', () => esperar({ ...COMPLETO, name: { family: 'Souza' } }, 400, /name/));
  test('given com número', () => esperar({ ...COMPLETO, name: [{ given: [123] }] }, 400, /name\[0\]\.given\[0\]/));
  test('texto vazio', () => esperar({ ...COMPLETO, name: [{ family: '  ' }] }, 400, /vazio/));
  test('telecom.system inválido', () => esperar({ ...COMPLETO, telecom: [{ system: 'whatsapp', value: '1' }] }, 400, /telecom\[0\]\.system/));
  test('active que não é booleano', () => esperar({ ...COMPLETO, active: 'sim' }, 400, /active/));
  test('communication sem language', () => esperar({ ...COMPLETO, communication: [{ preferred: true }] }, 400, /language/));
  test('deceasedBoolean e deceasedDateTime juntos', () => esperar({ ...COMPLETO, deceasedBoolean: true, deceasedDateTime: '2020' }, 400, /deceased/));
});

describe('validarPaciente: 422 (regras)', () => {
  test('birthDate no futuro', () => esperar({ ...COMPLETO, birthDate: '2999-01-01' }, 422, /futuro/));
  test('óbito antes do nascimento', () => esperar({ ...COMPLETO, deceasedDateTime: '1980-01-01' }, 422, /anterior/));
  test('contato sem nenhum dado (pat-1)', () => esperar({ ...COMPLETO, contact: [{ relationship: [{ text: 'Mãe' }] }] }, 422, /pat-1/));
  test('telecom com valor e sem system (cpt-2)', () => esperar({ ...COMPLETO, telecom: [{ value: '5199' }] }, 422, /cpt-2/));
  test('código de estado civil inexistente', () => esperar({
    ...COMPLETO,
    maritalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-MaritalStatus', code: 'XX' }] },
  }, 422, /maritalStatus/));
});

// ---------- integração: servidor com o validador plugado ----------

function armazenamentoMemoria() {
  const pacientes = new Map();
  let proximo = 1;
  return {
    criar: () => proximo++,
    ler: (id) => pacientes.get(id) || null,
    atualizar(id, recurso) { pacientes.set(id, recurso); return recurso; },
    excluir: (id) => pacientes.delete(id),
    listarIDs: () => [...pacientes.keys()],
  };
}

describe('Create e Update com o validador', () => {
  let servidor;
  let base;
  before(async () => {
    servidor = criarServidor({ armazenamento: armazenamentoMemoria(), validar: validarPaciente });
    await new Promise((ok) => servidor.listen(0, ok));
    base = `http://127.0.0.1:${servidor.address().port}`;
  });
  after(() => new Promise((ok) => servidor.close(ok)));

  const enviar = (metodo, caminho, corpo) => fetch(base + caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });

  async function esperarHttp(resposta, status, code) {
    assert.equal(resposta.status, status);
    const oo = await resposta.json();
    assert.equal(oo.resourceType, 'OperationOutcome');
    assert.equal(oo.issue[0].code, code);
  }

  test('POST com gender inválido -> 400 e nenhum ID consumido', async () => {
    await esperarHttp(await enviar('POST', '/Patient', { ...COMPLETO, gender: 'xyz' }), 400, 'invalid');
  });

  test('POST com nascimento no futuro -> 422', async () => {
    await esperarHttp(await enviar('POST', '/Patient', { ...COMPLETO, birthDate: '2999-01-01' }), 422, 'business-rule');
  });

  test('POST válido -> 201 /Patient/1', async () => {
    const r = await enviar('POST', '/Patient', COMPLETO);
    assert.equal(r.status, 201);
    assert.equal(r.headers.get('location'), '/Patient/1');
  });

  test('PUT com o recurso devolvido pelo servidor -> 200', async () => {
    const atual = await (await fetch(`${base}/Patient/1`)).json();
    const r = await enviar('PUT', '/Patient/1', { ...atual, gender: 'other' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).gender, 'other');
  });

  test('PUT inválido -> 400 / 422 e o recurso não muda', async () => {
    const atual = await (await fetch(`${base}/Patient/1`)).json();
    await esperarHttp(await enviar('PUT', '/Patient/1', { ...atual, gender: 'xyz' }), 400, 'invalid');
    await esperarHttp(await enviar('PUT', '/Patient/1', { ...atual, birthDate: '2999-01-01' }), 422, 'business-rule');
    assert.equal((await (await fetch(`${base}/Patient/1`)).json()).gender, 'other');
  });
});
