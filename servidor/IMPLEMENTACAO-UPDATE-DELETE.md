# PatientsOnFIRE — Implementação de Update, Delete e Validação

Responsável: Pessoa 3 (Arthur) · 29/11/2026

Este documento descreve as operações **Update** e **Delete** e o **módulo de validação** do recurso Patient do servidor PatientsOnFIRE. Ele serve de base para a seção "Implementação: Update, Delete, validação" do relatório.

---

## 1. Resumo

- `PUT /Patient/<ID>` e `DELETE /Patient/<ID>` estão implementados em `src/routes/updateDelete.js`.
- O validador completo do Patient (`src/validacao/validarPaciente.js`) confere elementos, tipos, códigos e datas e aplica regras de negócio. Erros de estrutura respondem **400**; violações de regra respondem **422**.
- O validador está integrado ao **Create** (Pessoa 2) e ao **Update**, e é ligado em `server.js` quando o servidor sobe com `npm start`.
- Testes: `test/updateDelete.test.js` (13 testes das rotas) e `test/validarPaciente.test.js` (25 testes do validador e da integração). A suíte inteira tem 67 testes, todos passando.

---

## 2. Arquivos

| Arquivo | Conteúdo |
|---|---|
| `src/routes/updateDelete.js` | Rotas `PUT` e `DELETE`. Exporta `criarRotasUpdateDelete({ armazenamento, validar })`. |
| `src/validacao/validarPaciente.js` | Validação completa do Patient. Exporta `validarPaciente(paciente)`. |
| `src/validacao/validarMinimo.js` | Pré-checagem: objeto JSON com `resourceType: "Patient"`. |
| `server.js` | Passa `validar: validarPaciente` para as rotas de Create e de Update. |
| `test/updateDelete.test.js` | Testes de Update e Delete. |
| `test/validarPaciente.test.js` | Testes do validador e de Create/Update com ele. |

As duas rotas reaproveitam as funções compartilhadas do servidor: `interpretarId` e `extrairIdentificador` (`util/identificador.js`), `lerCorpoJson` (`util/corpo.js`) e `enviarErro`, que monta o `OperationOutcome` (`util/resposta.js`).

---

## 3. PUT /Patient/<ID> — Update

Ordem das verificações:

1. **ID da URL**: precisa ser um inteiro positivo (`"abc"`, `"0"`, `"-1"`, `"01"`, `"1.5"` são recusados). Se não for, **400** `invalid`.
2. **Corpo**: o `Content-Type` precisa ser `application/json` ou `application/fhir+json`, o corpo não pode estar vazio e precisa ser JSON válido. Corpo acima de 1 MB responde **413** `too-costly`; JSON malformado responde **400** `structure`; os outros casos, **400** `invalid`.
3. **Estrutura mínima**: o corpo é um objeto com `resourceType: "Patient"`. Se não for, **400** `invalid`.
4. **Identificador**: o `identifier` do corpo precisa conter o mesmo número do `<ID>` da URL. Se estiver ausente ou for diferente, **400** `invalid`. São aceitos o formato gravado pelo servidor (`[{ use, system, value }]`) e formas simplificadas (`[{ value: "5" }]`, `{ value: 5 }`). Numa lista, tem preferência o item com o `system` do servidor (`urn:patientsonfire:patient-id`).
5. **Validação completa** (seção 5): **400** `invalid` ou **422** `business-rule`.
6. **Gravação**: `armazenamento.atualizar(id, recurso)`. Se o ID não existir, **404** `not-found`.
7. **200 OK** com o recurso como ficou gravado.

**O recurso é aceito como enviado.** O Update substitui o recurso inteiro e não mescla com a versão anterior. Um campo que o cliente omitir deixa de existir. O armazenamento reescreve apenas `id` e `identifier` com o valor do servidor, que já foi conferido no passo 4. Por isso o cliente CRUDEPatients parte do recurso recebido no Read, altera os campos do formulário e reenvia o objeto completo. Assim, campos que o formulário não mostra são preservados.

**O Update não cria recursos.** Um `PUT` num ID que nunca existiu, ou que já foi excluído, responde 404. Os IDs continuam sendo gerados só pelo Create e são sempre sequenciais.

Nenhuma verificação que falha altera o recurso gravado: todas acontecem antes de `armazenamento.atualizar`.

---

## 4. DELETE /Patient/<ID> — Delete

1. **ID da URL** inválido → **400** `invalid`.
2. `armazenamento.excluir(id)` remove o recurso e registra o ID no conjunto de excluídos, que também é salvo em `data/patients.json`.
3. **204 No Content**, sem corpo.

O Delete é **idempotente**: excluir de novo o mesmo ID, ou um ID que não existe, também responde 204, porque nos dois casos o estado final é o mesmo (o recurso não existe). Depois da exclusão:

- `GET /Patient/<ID>` responde **410 Gone** (`deleted`). Um ID que nunca existiu responde 404. O 410 continua valendo depois de reiniciar o servidor.
- `GET /PatientIDs` não lista mais o ID.
- O ID não é reutilizado por um novo Create.

---

## 5. Módulo de validação (`validarPaciente.js`)

### 5.1 Contrato

```js
validarPaciente(paciente) // -> { ok: true } | { ok: false, status: 400 | 422, mensagem }
```

As rotas convertem o resultado num `OperationOutcome`: `status 400` vira `code: "invalid"` e `status 422` vira `code: "business-rule"`. A validação para no primeiro problema, e a mensagem indica o caminho do campo, por exemplo `telecom[0].system deve ser um destes valores: phone, fax, email, pager, url, sms, other.`

### 5.2 Critério entre 400 e 422

- **400 (sintaxe / estrutura)**: o JSON não descreve um Patient FHIR válido. Um cliente que segue o modelo nunca deveria enviar isso.
- **422 (regra de negócio)**: o recurso está bem formado, mas o conteúdo é inconsistente ou viola uma restrição do FHIR (invariantes como pat-1 e cpt-2) ou do domínio (datas no futuro).

### 5.3 Verificações de estrutura (400)

| Verificação | Exemplo recusado |
|---|---|
| Só elementos que existem no Patient FHIR v5.0.0, também dentro dos tipos (`name`, `telecom`, `address`...) | `{"cpf": "..."}`, `name[0].sobrenome` |
| Tipos: lista, objeto, texto, booleano, inteiro | `active: "sim"`, `name: {...}`, `given: [1]` |
| Texto não pode ser vazio (regra do FHIR para `string`) | `family: "  "` |
| Códigos de value sets obrigatórios: `gender`, `name.use`, `telecom.system`, `telecom.use`, `address.use`, `address.type`, `link.type` | `gender: "xyz"` |
| `date` (`AAAA`, `AAAA-MM`, `AAAA-MM-DD`) e `dateTime` FHIR, com checagem de dia existente | `birthDate: "10/05/1990"`, `"2023-02-30"` |
| `telecom.rank` e `multipleBirthInteger` inteiros positivos | `rank: 0` |
| Elementos obrigatórios: `communication.language`, `link.other` e `link.type` | `communication: [{ preferred: true }]` |
| Escolhas `[x]` exclusivas: só um de `deceasedBoolean`/`deceasedDateTime` e de `multipleBirthBoolean`/`multipleBirthInteger` | os dois juntos |

Elementos que o servidor controla (`id`, `identifier`) e elementos genéricos (`meta`, `text`, `extension`, `contained`...) são aceitos sem verificação detalhada. Assim, o cliente pode reenviar no Update o recurso exatamente como o recebeu.

### 5.4 Regras de negócio (422)

| Regra | Exemplo recusado |
|---|---|
| `birthDate` não pode estar no futuro (compara só a precisão informada) | `birthDate: "2999-01-01"` |
| `deceasedDateTime` não pode estar no futuro nem antes de `birthDate` | nascimento em 2000, óbito em 1999 |
| **pat-1** (FHIR): o contato precisa ter nome, telecom, endereço ou organização | `contact: [{ relationship: [...] }]` |
| **cpt-2** (FHIR): telecom com `value` precisa de `system` | `telecom: [{ value: "123" }]` |
| `maritalStatus` com o sistema `v3-MaritalStatus` precisa usar um código desse sistema (A, D, I, L, M, C, P, T, U, S, W, UNK) | `code: "XX"` |

### 5.5 Integração

```
POST /Patient            lerCorpoJson → validarMinimo → validarPaciente → criar
PUT  /Patient/<ID>       lerCorpoJson → validarMinimo → identifier = ID → validarPaciente → atualizar
```

Em `server.js`:

```js
const { validarPaciente } = require('./src/validacao/validarPaciente');
const servidor = criarServidor({ armazenamento, validar: validarPaciente });
```

`criarServidor` repassa `validar` para `criarRotasCreateRead` e `criarRotasUpdateDelete`. No Create, um recurso recusado pela validação **não consome ID**, porque a validação roda antes de `armazenamento.criar`.

---

## 6. Matriz de códigos

| HTTP | Update | Delete | `issue[0].code` |
|---|---|---|---|
| 200 | atualizado | — | — |
| 204 | — | excluído (ou já não existia) | — |
| 400 | ID inválido, Content-Type, corpo vazio, não é Patient, `identifier` ≠ ID, estrutura inválida | ID inválido | `invalid` / `structure` |
| 404 | ID inexistente ou excluído | — | `not-found` |
| 413 | corpo > 1 MB | — | `too-costly` |
| 422 | regra de negócio | — | `business-rule` |
| 500 | falha no armazenamento | falha no armazenamento | `exception` |

---

## 7. Testes

`npm test` roda tudo com `node:test`, sem dependências. Os testes sobem o servidor numa porta livre com um armazenamento em memória que se comporta como `storage.js`, mas não grava em disco.

**`test/updateDelete.test.js`**
- PUT com `identifier` igual ao ID → 200, recurso alterado no Read seguinte.
- PUT substitui o recurso (campo omitido some).
- PUT aceita `identifier` simplificado.
- PUT com `identifier` diferente ou ausente → 400, e o recurso não muda.
- PUT com ID inválido (`abc`, `0`, `-1`, `01`, `1.5`) → 400.
- PUT em ID inexistente → 404; em ID excluído → 404 (não recria).
- PUT com Content-Type errado, JSON malformado ou `resourceType` errado → 400.
- PUT com dados inválidos → 400 ou 422, e o recurso não muda.
- DELETE → 204 sem corpo, Read seguinte → 410, ID some do PatientIDs.
- DELETE repetido ou em ID inexistente → 204.
- DELETE com ID inválido → 400.

**`test/validarPaciente.test.js`**
- Recursos válidos: paciente completo como o cliente envia, paciente como o servidor devolve, só `resourceType`, datas parciais.
- 11 casos de 400 e 5 casos de 422 (as regras das seções 5.3 e 5.4).
- Integração: POST e PUT com o validador plugado.

---

## 8. Decisões de projeto

- **Delete responde 204** entre as opções permitidas (200, 204, 202): a exclusão é imediata e não há o que devolver no corpo.
- **Read após Delete responde 410**, e não 404, para diferenciar "excluído" de "nunca existiu".
- **Update em ID inexistente responde 404** em vez de criar o recurso, para manter a geração de IDs exclusivamente no Create.
- **Validação manual**, sem bibliotecas de schema, seguindo a regra de não usar frameworks. Cobre os elementos do Patient usados pelo cliente e as invariantes mais relevantes do FHIR. Não consulta servidores de terminologia: códigos de value sets extensíveis (por exemplo, idioma) não são conferidos.
