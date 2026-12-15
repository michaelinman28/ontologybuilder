import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../src/lib/samples'
import {
  checkQuads,
  csvToQuads,
  detectDataFormat,
  guessClass,
  jsonLdContext,
  parseCsv,
  problemsCsv,
  readRdf,
  suggestMapping,
} from '../src/lib/dataFile'
import { fileProblemTip } from '../src/lib/fixTips'
import { factory, parse, shapesFor } from '../src/lib/shaclLocal'
import { toTurtle } from '../src/lib/turtle'
import { Validator } from 'shacl-engine'

const { meta, nodes, edges } = SAMPLES.find((s) => s.id === 'clinical')!.model
const NS = 'https://example.org/clinical#'

const checkCsv = async (name: string, csv: string, closed = false) => {
  const table = parseCsv(csv)
  const mapping = suggestMapping(table, guessClass(name, table.headers, nodes, edges)!, nodes, edges)
  const rows = csvToQuads(table, mapping, meta, nodes, edges)
  return { mapping, rows, result: await checkQuads(rows.quads, meta, nodes, edges, { closed, rowsOf: rows.rowsOf }) }
}
const kinds = (r: { problems: { focus: string; property?: string; constraint?: string }[] }, focus: string) =>
  r.problems.filter((p) => p.focus === focus).map((p) => `${p.property}:${p.constraint}`).sort()

const PATIENTS = [
  'id,personId,givenName,familyName,birthDate,gender,medicalRecordNumber,hasPrimaryPhysician',
  'AnaSilva,P-3001,Ana,Silva,1990-04-02,female,MRN-1,DrAmaraOkoye',
  'BenCole,P-3002,Ben,Cole,02/03/1990,unknownish,,',
  'CaraDiaz,P-3003,"Cara ""CJ""",Diaz,,female,MRN-1,',
].join('\r\n')

describe('reading data files', () => {
  it('reads CSV with quotes, other separators and line breaks in cells', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n1,"two\nlines"\n')).toEqual({ headers: ['a', 'b'], rows: [['x, y', 'say "hi"'], ['1', 'two\nlines']] })
    expect(parseCsv('a;b\n1;2').rows).toEqual([['1', '2']])
    expect(parseCsv('a\tb\n1\t2').rows).toEqual([['1', '2']])
  })

  it('tells the format from the name, else the text', () => {
    expect(detectDataFormat('x.csv', '')).toBe('csv')
    expect(detectDataFormat('x.jsonld', '')).toBe('jsonld')
    expect(detectDataFormat('', '{"@id": "x"}')).toBe('jsonld')
    expect(detectDataFormat('', '<?xml version="1.0"?><rdf:RDF/>')).toBe('rdfxml')
    expect(detectDataFormat('', '@prefix ex: <x#> .')).toBe('turtle')
    expect(detectDataFormat('', '<a> <b> "x, y" .')).toBe('turtle')
    expect(detectDataFormat('', 'ex:a ex:b ex:c , ex:d .')).toBe('turtle')
    expect(detectDataFormat('', 'id,name\nX,Y')).toBe('csv')
    expect(detectDataFormat('', 'id\tname')).toBe('csv')
  })

  it('reads Turtle and JSON-LD (with the model’s context) to the same statements', async () => {
    const ttl = `@prefix ex: <${NS}> . ex:AnaSilva a ex:Patient ; ex:givenName "Ana" ; ex:birthDate "1990-04-02"^^<http://www.w3.org/2001/XMLSchema#date> ; ex:hasPrimaryPhysician ex:DrAmaraOkoye .`
    const json = JSON.stringify({ ...jsonLdContext(meta, nodes, edges), id: 'care:AnaSilva', type: 'Patient', givenName: 'Ana', birthDate: '1990-04-02', hasPrimaryPhysician: 'DrAmaraOkoye' })
    const norm = (qs: Awaited<ReturnType<typeof readRdf>>) => qs.map((q) => `${q.subject.value} ${q.predicate.value} ${q.object.value} ${q.object.termType === 'Literal' ? q.object.datatype.value : ''}`).sort()
    const a = norm(await readRdf(ttl, 'turtle'))
    expect(a).toHaveLength(4)
    expect(norm(await readRdf(json, 'jsonld'))).toEqual(a)
  })

  it('never fetches a JSON-LD context from the web', async () => {
    await expect(readRdf('{"@context": "https://schema.org/", "@type": "Person"}', 'jsonld')).rejects.toThrow(/aren't fetched/)
  })
})

describe('CSV columns', () => {
  it('finds the class from the file name, else from the columns, and matches columns by name', () => {
    const t = parseCsv(PATIENTS)
    expect(guessClass('patients.csv', t.headers, nodes, edges)).toBe('k-patient')
    expect(guessClass('export.csv', ['licenseNumber', 'specialty', 'personId'], nodes, edges)).toBe('k-physician')
    const m = suggestMapping(t, 'k-patient', nodes, edges)
    expect(m.columns.map((c) => c.kind)).toEqual(['id', 'data', 'data', 'data', 'data', 'data', 'data', 'link'])
    expect(m.columns[4]).toMatchObject({ name: 'birthDate', range: 'date' })
  })

  it('names rows by the ID column, else by row number, and notes rows that merge', () => {
    const { rows } = { rows: csvToQuads(parseCsv('givenName\nAna\nBen'), { classId: 'k-patient', columns: [{ kind: 'data', name: 'givenName', range: 'string' }] }, meta, nodes, edges) }
    expect([...rows.rowsOf.keys()]).toEqual([`${NS}PatientRow1`, `${NS}PatientRow2`])
    expect(rows.notes.join(' ')).toMatch(/row number/)
    const merged = csvToQuads(parseCsv('id\nX\nX'), { classId: 'k-patient', columns: [{ kind: 'id' }] }, meta, nodes, edges)
    expect(merged.notes[0]).toMatch(/Rows 1, 2 have the same name/)
  })

  it('states inverse links from the other side', () => {
    const t = parseCsv('id,hasEncounter\nAnaSilva,Adm9')
    const m = suggestMapping(t, 'k-patient', nodes, edges)
    expect(m.columns[1]).toMatchObject({ kind: 'link', name: 'hasEncounter', inverse: true })
    const q = csvToQuads(t, m, meta, nodes, edges).quads.find((x) => x.predicate.value.endsWith('encounterFor'))!
    expect([q.subject.value, q.object.value]).toEqual([`${NS}Adm9`, `${NS}AnaSilva`])
  })
})

describe('checking a data file', () => {
  it('reports each row’s problems, and only the file’s', async () => {
    const { result } = await checkCsv('patients.csv', PATIENTS)
    expect(result.individuals).toBe(3)
    expect(result.typed).toBe(3)
    // the canvas's individuals aren't reported, and links to them resolve (DrAmaraOkoye is a Physician)
    expect(result.problems.every((p) => ['AnaSilva', 'BenCole', 'CaraDiaz'].includes(p.focus))).toBe(true)
    expect(kinds(result, 'AnaSilva')).toEqual([])
    expect(kinds(result, 'BenCole')).toEqual(['birthDate:Datatype', 'gender:In', 'medicalRecordNumber:MinCount'])
    expect(kinds(result, 'CaraDiaz')).toEqual(['medicalRecordNumber:Key'])
    expect(result.problems.find((p) => p.focus === 'BenCole')!.rows).toEqual([2])
  })

  it('checks Turtle, including links to things that aren’t what the model says', async () => {
    const quads = await readRdf(`@prefix ex: <${NS}> .
      ex:Zed a ex:Patient ; ex:personId "P-9" ; ex:givenName "Zed" ; ex:familyName "Ng" ; ex:medicalRecordNumber "MRN-9" ;
        ex:hasPrimaryPhysician ex:CardiacWard .`, 'turtle')
    const r = await checkQuads(quads, meta, nodes, edges)
    expect(kinds(r, 'Zed')).toEqual(['hasPrimaryPhysician:Class'])
    expect(r.problems[0]).toMatchObject({ valueNode: 'ki-cardward', classIds: ['k-patient'], node: undefined })
  })

  it('reports properties the model doesn’t name when asked', async () => {
    const csv = 'id,personId,givenName,familyName,medicalRecordNumber\nAnaSilva,P-1,Ana,Silva,M-1'
    const t = parseCsv(csv)
    const m = suggestMapping(t, 'k-patient', nodes, edges)
    const quads = csvToQuads(t, m, meta, nodes, edges).quads
    const { DataFactory: f } = await import('n3')
    quads.push(f.quad(quads[0].subject, f.namedNode(`${NS}shoeSize`), f.literal('42')))
    expect((await checkQuads(quads, meta, nodes, edges)).problems).toEqual([])
    expect(kinds(await checkQuads(quads, meta, nodes, edges, { closed: true }), 'AnaSilva')).toEqual(['shoeSize:Closed'])
  })

  it('closed shapes let a member of a subclass use the subclass’s properties', async () => {
    const ontology = parse(toTurtle(meta, nodes, edges))
    const report = await new Validator(shapesFor(meta, nodes, edges, ontology, true), { factory }).validate({ dataset: ontology })
    const closed = report.results
      .filter((r) => r.focusNode?.term.value === `${NS}MariaOkafor` && r.constraintComponent?.value.endsWith('ClosedConstraintComponent'))
      .map((r) => r.path?.[0]?.predicates[0]?.value)
    expect(closed).toEqual([])
  })

  it('says that nothing applies when the file uses none of the model’s classes', async () => {
    const r = await checkQuads(await readRdf('<https://other.org/x> a <https://other.org/Thing> .', 'turtle'), meta, nodes, edges)
    expect(r).toMatchObject({ conforms: true, individuals: 1, typed: 0 })
  })

  it('gives tips whose fixes change the model, and a CSV of the problems', async () => {
    const { result } = await checkCsv('patients.csv', PATIENTS)
    const missing = result.problems.find((p) => p.constraint === 'MinCount')!
    const tip = fileProblemTip(missing, { nodes, edges })
    expect(tip.text).toMatch(/BenCole has no medicalRecordNumber, which every Patient must have. Fill it in, in the file/)
    expect(tip.fixes).toEqual([expect.objectContaining({ kind: 'makeOptional', cls: 'k-patient' })])
    const notListed = fileProblemTip(result.problems.find((p) => p.constraint === 'In')!, { nodes, edges })
    expect(notListed.fixes[0]).toMatchObject({ kind: 'addEnumValue', value: 'unknownish' })
    const csv = problemsCsv(result.problems, nodes)
    expect(csv.split('\n')[0]).toBe('severity,individual,rows,property,value,problem,rule')
    expect(csv).toMatch(/Violation,BenCole,2,gender,unknownish,/)
  })
})
