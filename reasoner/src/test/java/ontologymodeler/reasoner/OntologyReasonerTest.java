package ontologymodeler.reasoner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import ontologymodeler.reasoner.OntologyReasoner.Question;
import ontologymodeler.reasoner.OntologyReasoner.Result;
import ontologymodeler.reasoner.OntologyReasoner.Statement;

/** Runs the reasoner over the app's samples, written by `npm run fixtures`. */
class OntologyReasonerTest {

    static final String CARE = "https://example.org/clinical#";
    static String clinical;
    static Result result;

    @BeforeAll
    static void classify() throws Exception {
        clinical = resource("clinical.ttl");
        result = OntologyReasoner.reason(clinical);
        System.out.println(result);
    }

    static String resource(String name) throws IOException {
        try (InputStream in = OntologyReasonerTest.class.getResourceAsStream("/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    static boolean hasType(Result r, String individual, String cls) {
        return r.types().stream().anyMatch(t -> t.individual().equals(CARE + individual) && t.cls().equals(CARE + cls));
    }

    @Test
    void clinicalSampleIsConsistentWithNoEmptyClasses() {
        assertTrue(result.consistent());
        assertEquals(List.of(), result.unsatisfiable());
    }

    @Test
    void classifiesIndividualsIntoDefinedClasses() {
        assertTrue(hasType(result, "MariaOkafor", "HighRiskPatient"), "Maria has a severe condition");
        assertTrue(hasType(result, "MariasHeartFailure", "SevereCondition"), "its severity is severe");
        assertFalse(hasType(result, "MariaOkafor", "PolypharmacyPatient"), "she has fewer than five prescriptions");
    }

    @Test
    void infersFactsFromAChain() {
        assertTrue(result.facts().stream().anyMatch(f -> f.subject().equals(CARE + "MariaOkafor")
                && f.property().equals(CARE + "receivedCareFrom") && f.object().equals(CARE + "StMarysHospital")),
                "hasEncounter then providedBy ⇒ receivedCareFrom");
    }

    @Test
    void doesNotRepeatStatedFactsOrTheirInverses() {
        // conditionOf is stated from the condition; hasCondition the other way round is the same fact
        assertFalse(result.facts().stream().anyMatch(f -> f.property().equals(CARE + "hasCondition")));
        assertFalse(result.facts().stream().anyMatch(f -> f.property().equals(CARE + "hasPrimaryPhysician")));
    }

    @Test
    void explainsAType() throws Exception {
        List<List<Statement>> why = OntologyReasoner.explain(clinical,
                new Question("type", null, null, CARE + "MariaOkafor", CARE + "HighRiskPatient", null, null, null));
        assertFalse(why.isEmpty());
        String text = String.join("\n", why.get(0).stream().map(Statement::text).toList());
        System.out.println(text);
        assertTrue(text.contains("HighRiskPatient"), text);
        assertTrue(text.contains("MariasHeartFailure"), text);
    }

    @Test
    void reportsAndExplainsAnInconsistency() throws Exception {
        // MariaOkafor is also stated to be a Hospital, and Person and Organization are disjoint
        String broken = clinical + "\n<" + CARE + "MariaOkafor> a <" + CARE + "Hospital> .\n";
        Result r = OntologyReasoner.reason(broken);
        assertFalse(r.consistent());
        List<List<Statement>> why = OntologyReasoner.explain(broken, new Question("inconsistent", null, null, null, null, null, null, null));
        assertFalse(why.isEmpty());
        String text = String.join("\n", why.get(0).stream().map(Statement::text).toList());
        System.out.println(text);
        assertTrue(text.contains("Hospital"), text);
        assertTrue(text.contains("MariaOkafor"), text);
    }

    @Test
    void reportsAClassThatCanHaveNoMembers() throws Exception {
        String broken = clinical + "\n<" + CARE + "Orphan> a <http://www.w3.org/2002/07/owl#Class> ;"
                + " <http://www.w3.org/2000/01/rdf-schema#subClassOf> <" + CARE + "Patient>, <" + CARE + "Hospital> .\n";
        Result r = OntologyReasoner.reason(broken);
        assertTrue(r.consistent());
        assertEquals(List.of(CARE + "Orphan"), r.unsatisfiable());
        List<List<Statement>> why = OntologyReasoner.explain(broken, new Question("unsatisfiable", null, null, null, CARE + "Orphan", null, null, null));
        assertFalse(why.isEmpty());
    }

    @Test
    void orderSampleIsConsistent() throws Exception {
        assertTrue(OntologyReasoner.reason(resource("order.ttl")).consistent());
    }

    @Test
    void reasonsWithOutsideTermsWithoutLoadingImports() throws Exception {
        String ttl = """
                @prefix ex: <https://example.org/x#> .
                @prefix foaf: <http://xmlns.com/foaf/0.1/> .
                @prefix owl: <http://www.w3.org/2002/07/owl#> .
                @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
                <https://example.org/x> a owl:Ontology ; owl:imports <http://xmlns.com/foaf/0.1/>, <https://unreachable.invalid/onto> .
                foaf:Person a owl:Class .
                ex:Patient a owl:Class ; rdfs:subClassOf foaf:Person .
                foaf:knows a owl:ObjectProperty .
                ex:Sociable a owl:Class ; owl:equivalentClass [ a owl:Class ; owl:intersectionOf ( foaf:Person
                    [ a owl:Restriction ; owl:onProperty foaf:knows ; owl:someValuesFrom owl:Thing ] ) ] .
                ex:Ana a owl:NamedIndividual, ex:Patient ; foaf:knows ex:Bo .
                ex:Bo a owl:NamedIndividual .
                """;
        long start = System.nanoTime();
        Result r = OntologyReasoner.reason(ttl);
        assertTrue(r.consistent());
        assertTrue(r.types().stream().anyMatch(t -> t.individual().equals("https://example.org/x#Ana") && t.cls().equals("https://example.org/x#Sociable")), r.types().toString());
        assertTrue(r.notes().stream().anyMatch(n -> n.contains("2 imported ontologies weren't loaded")), r.notes().toString());
        assertTrue((System.nanoTime() - start) / 1_000_000 < 5_000, "no time spent fetching imports");
    }
}
