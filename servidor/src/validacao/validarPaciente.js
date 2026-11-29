// Validação completa do recurso Patient (FHIR v5.0.0), usada no Create e no Update.
//
// Roda depois de validarMinimo() (que já garante objeto JSON com resourceType "Patient").
// Contrato (o mesmo esperado por criarRotasCreateRead e criarRotasUpdateDelete):
//   { ok: true } | { ok: false, status: 400 | 422, mensagem }
//
//   400 (invalid)       -> o recurso não segue a estrutura do Patient: elemento desconhecido,
//                          tipo errado, código fora da lista, data em formato inválido...
//   422 (business-rule) -> a estrutura está certa, mas os dados violam uma regra:
//                          data de nascimento no futuro, óbito antes do nascimento,
//                          contato sem nenhum dado (pat-1), telecom com valor e sem sistema (cpt-2).
//
// Devolve o primeiro problema encontrado; a mensagem indica o caminho do campo (ex.: telecom[0].system).

// ---------- listas de códigos (value sets obrigatórios do FHIR) ----------
const GENEROS = ['male', 'female', 'other', 'unknown'];
const USOS_NOME = ['usual', 'official', 'temp', 'nickname', 'anonymous', 'old', 'maiden'];
const SISTEMAS_TELECOM = ['phone', 'fax', 'email', 'pager', 'url', 'sms', 'other'];
const USOS_TELECOM = ['home', 'work', 'temp', 'old', 'mobile'];
const USOS_ENDERECO = ['home', 'work', 'temp', 'old', 'billing'];
const TIPOS_ENDERECO = ['postal', 'physical', 'both'];
const TIPOS_LINK = ['replaced-by', 'replaces', 'refer', 'seealso'];

const SISTEMA_ESTADO_CIVIL = 'http://terminology.hl7.org/CodeSystem/v3-MaritalStatus';
const ESTADOS_CIVIS = ['A', 'D', 'I', 'L', 'M', 'C', 'P', 'T', 'U', 'S', 'W', 'UNK'];

// Formatos FHIR: date = AAAA, AAAA-MM ou AAAA-MM-DD; dateTime = date ou data + hora com fuso
const RE_DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const RE_DATETIME = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00)))?)?)?$/;

// Erro interno usado para interromper a validação no primeiro problema
class Problema extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}
const invalido = (mensagem) => { throw new Problema(400, mensagem); };
const regra = (mensagem) => { throw new Problema(422, mensagem); };

// ---------- tipos primitivos ----------

function ehObjeto(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function objeto(v, caminho) {
  if (!ehObjeto(v)) invalido(`${caminho} deve ser um objeto.`);
}

function lista(v, caminho) {
  if (!Array.isArray(v)) invalido(`${caminho} deve ser uma lista (array).`);
}

// No FHIR, string não pode ser vazia nem só espaços
function texto(v, caminho) {
  if (typeof v !== 'string') invalido(`${caminho} deve ser um texto.`);
  if (v.trim() === '') invalido(`${caminho} não pode ser vazio.`);
}

function booleano(v, caminho) {
  if (typeof v !== 'boolean') invalido(`${caminho} deve ser true ou false.`);
}

function codigo(v, caminho, permitidos) {
  texto(v, caminho);
  if (!permitidos.includes(v)) invalido(`${caminho} deve ser um destes valores: ${permitidos.join(', ')}.`);
}

// Confere se o dia existe no mês (ex.: 2023-02-30 é recusado)
function diaExiste(valor) {
  const [ano, mes, dia] = valor.slice(0, 10).split('-').map(Number);
  if (!dia) return true;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function data(v, caminho) {
  if (typeof v !== 'string' || !RE_DATE.test(v) || !diaExiste(v)) {
    invalido(`${caminho} deve ser uma data válida no formato AAAA-MM-DD (recebido: ${JSON.stringify(v)}).`);
  }
}

function dataHora(v, caminho) {
  if (typeof v !== 'string' || !RE_DATETIME.test(v) || !diaExiste(v)) {
    invalido(`${caminho} deve ser uma data/hora FHIR válida, ex.: 2020-01-31 ou 2020-01-31T14:30:00-03:00 (recebido: ${JSON.stringify(v)}).`);
  }
}

// Confere cada campo presente no objeto. `campos` = { nome: função(valor, caminho) }.
// Campos que não estão na lista são recusados.
function campos(obj, caminho, regras) {
  objeto(obj, caminho);
  for (const [nome, valor] of Object.entries(obj)) {
    if (nome === 'id' || nome === 'extension') continue; // permitidos em todo elemento FHIR
    const conferir = regras[nome];
    if (!conferir) invalido(`${caminho}.${nome} não é um elemento válido.`);
    conferir(valor, `${caminho}.${nome}`);
  }
}

function listaDe(conferirItem) {
  return (v, caminho) => {
    lista(v, caminho);
    v.forEach((item, i) => conferirItem(item, `${caminho}[${i}]`));
  };
}

// ---------- tipos de dados FHIR ----------

function period(v, caminho) {
  campos(v, caminho, { start: dataHora, end: dataHora });
}

function coding(v, caminho) {
  campos(v, caminho, { system: texto, version: texto, code: texto, display: texto, userSelected: booleano });
}

function codeableConcept(v, caminho) {
  campos(v, caminho, { coding: listaDe(coding), text: texto });
}

function humanName(v, caminho) {
  campos(v, caminho, {
    use: (x, c) => codigo(x, c, USOS_NOME),
    text: texto,
    family: texto,
    given: listaDe(texto),
    prefix: listaDe(texto),
    suffix: listaDe(texto),
    period,
  });
}

function contactPoint(v, caminho) {
  campos(v, caminho, {
    system: (x, c) => codigo(x, c, SISTEMAS_TELECOM),
    value: texto,
    use: (x, c) => codigo(x, c, USOS_TELECOM),
    rank: (x, c) => { if (!Number.isInteger(x) || x < 1) invalido(`${c} deve ser um inteiro positivo.`); },
    period,
  });
  // cpt-2: se tem valor, precisa dizer o que é (telefone, e-mail...)
  if (v.value !== undefined && v.system === undefined) {
    regra(`${caminho} tem value mas não tem system (regra cpt-2 do FHIR): informe se é phone, email etc.`);
  }
}

function address(v, caminho) {
  campos(v, caminho, {
    use: (x, c) => codigo(x, c, USOS_ENDERECO),
    type: (x, c) => codigo(x, c, TIPOS_ENDERECO),
    text: texto,
    line: listaDe(texto),
    city: texto,
    district: texto,
    state: texto,
    postalCode: texto,
    country: texto,
    period,
  });
}

function reference(v, caminho) {
  campos(v, caminho, { reference: texto, type: texto, identifier: objeto, display: texto });
}

function attachment(v, caminho) {
  objeto(v, caminho); // foto: só confere que é um objeto
}

// ---------- elementos do Patient ----------

function contato(v, caminho) {
  campos(v, caminho, {
    relationship: listaDe(codeableConcept),
    role: listaDe(codeableConcept),
    name: humanName,
    additionalName: listaDe(humanName),
    telecom: listaDe(contactPoint),
    address,
    additionalAddress: listaDe(address),
    gender: (x, c) => codigo(x, c, GENEROS),
    organization: reference,
    period,
  });
  // pat-1: o contato precisa ter algum dado (nome, telefone, endereço ou organização)
  const temDado = v.name || v.telecom || v.address || v.organization;
  if (!temDado) {
    regra(`${caminho} precisa ter pelo menos nome, telecom, endereço ou organização (regra pat-1 do FHIR).`);
  }
}

function comunicacao(v, caminho) {
  campos(v, caminho, { language: codeableConcept, preferred: booleano });
  if (v.language === undefined) invalido(`${caminho}.language é obrigatório.`);
}

function link(v, caminho) {
  campos(v, caminho, { other: reference, type: (x, c) => codigo(x, c, TIPOS_LINK) });
  if (v.other === undefined || v.type === undefined) invalido(`${caminho} precisa de other e type.`);
}

// Elementos do recurso Patient e como conferir cada um. Qualquer outro elemento é recusado.
const REGRAS_PATIENT = {
  resourceType: () => {},       // já conferido por validarMinimo
  id: () => {},                 // definido pelo servidor
  identifier: () => {},         // definido pelo servidor (Update confere à parte)
  meta: objeto,
  implicitRules: texto,
  language: texto,
  text: objeto,
  contained: lista,
  extension: lista,
  modifierExtension: lista,
  active: booleano,
  name: listaDe(humanName),
  telecom: listaDe(contactPoint),
  gender: (x, c) => codigo(x, c, GENEROS),
  birthDate: data,
  deceasedBoolean: booleano,
  deceasedDateTime: dataHora,
  address: listaDe(address),
  maritalStatus: codeableConcept,
  multipleBirthBoolean: booleano,
  multipleBirthInteger: (x, c) => { if (!Number.isInteger(x) || x < 1) invalido(`${c} deve ser um inteiro positivo.`); },
  photo: listaDe(attachment),
  contact: listaDe(contato),
  communication: listaDe(comunicacao),
  generalPractitioner: listaDe(reference),
  managingOrganization: reference,
  link: listaDe(link),
};

// ---------- regras de negócio (422) ----------

function hojeISO() {
  return new Date().toISOString().slice(0, 10);
}

function regrasDeNegocio(p) {
  if (p.deceasedBoolean !== undefined && p.deceasedDateTime !== undefined) {
    invalido('Use apenas um de deceasedBoolean ou deceasedDateTime.');
  }
  if (p.multipleBirthBoolean !== undefined && p.multipleBirthInteger !== undefined) {
    invalido('Use apenas um de multipleBirthBoolean ou multipleBirthInteger.');
  }

  const hoje = hojeISO();
  // Compara só a parte que a data tem (ano, ano-mês ou ano-mês-dia)
  if (p.birthDate && p.birthDate > hoje.slice(0, p.birthDate.length)) {
    regra(`birthDate (${p.birthDate}) não pode estar no futuro.`);
  }
  if (p.deceasedDateTime) {
    const obito = p.deceasedDateTime.slice(0, 10);
    if (obito > hoje.slice(0, obito.length)) regra(`deceasedDateTime (${p.deceasedDateTime}) não pode estar no futuro.`);
    if (p.birthDate) {
      const n = Math.min(obito.length, p.birthDate.length);
      if (obito.slice(0, n) < p.birthDate.slice(0, n)) {
        regra(`deceasedDateTime (${p.deceasedDateTime}) é anterior a birthDate (${p.birthDate}).`);
      }
    }
  }

  // Estado civil com o sistema oficial precisa usar um código desse sistema
  for (const [i, c] of ((p.maritalStatus && p.maritalStatus.coding) || []).entries()) {
    if (c.system === SISTEMA_ESTADO_CIVIL && c.code !== undefined && !ESTADOS_CIVIS.includes(c.code)) {
      regra(`maritalStatus.coding[${i}].code "${c.code}" não existe em ${SISTEMA_ESTADO_CIVIL} (use ${ESTADOS_CIVIS.join(', ')}).`);
    }
  }
}

// ---------- função principal ----------

function validarPaciente(paciente) {
  try {
    for (const [nome, valor] of Object.entries(paciente)) {
      if (!Object.hasOwn(REGRAS_PATIENT, nome)) invalido(`"${nome}" não é um elemento do recurso Patient.`);
      REGRAS_PATIENT[nome](valor, nome);
    }
    regrasDeNegocio(paciente);
    return { ok: true };
  } catch (err) {
    if (err instanceof Problema) return { ok: false, status: err.status, mensagem: err.message };
    throw err;
  }
}

module.exports = { validarPaciente };
