package ontologymodeler.reasoner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

/** SHACL shapes exported by the app, checked against the samples' individuals and against broken data. */
class ShaclValidationTest {

    private static final String CARE = "https://example.org/clinical#";

    private static ShaclValidation.Report clinical(String extraData) throws Exception {
        return ShaclValidation.validate(OntologyReasonerTest.resource("clinical.ttl") + "\n" + extraData,
                OntologyReasonerTest.resource("clinical.shapes.ttl"));
    }

    private static List<ShaclValidation.Problem> about(ShaclValidation.Report r, String local) {
        return r.problems().stream().filter(p -> (CARE + local).equals(p.focusNode())).toList();
    }

    private static boolean has(List<ShaclValidation.Problem> ps, String path, String constraint) {
        return ps.stream().anyMatch(p -> (CARE + path).equals(p.path()) && constraint.equals(p.constraint()));
    }

    @Test
    void samplesConform() throws Exception {
        for (String s : new String[] {"clinical", "order"}) {
            ShaclValidation.Report r = ShaclValidation.validate(OntologyReasonerTest.resource(s + ".ttl"),
                    OntologyReasonerTest.resource(s + ".shapes.ttl"));
            assertTrue(r.conforms(), s + ": " + r.problems());
        }
    }

    @Test
    void reportsMissingWrongAndTooManyValues() throws Exception {
        ShaclValidation.Report r = clinical("""
                care:Bob a care:Patient ;
                    care:personId "P-3001" ;
                    care:bloodType "Z+" ;
                    care:birthDate "1990-01-01"^^xsd:date, "1991-01-01"^^xsd:date .
                """);
        assertFalse(r.conforms());
        List<ShaclValidation.Problem> bob = about(r, "Bob");
        assertTrue(has(bob, "medicalRecordNumber", "MinCount"), bob.toString()); // required, from Patient
        assertTrue(has(bob, "bloodType", "In"), bob.toString()); // not one of BloodType's values
        assertTrue(has(bob, "birthDate", "MaxCount"), bob.toString()); // single-valued, from Person
        assertTrue(bob.stream().allMatch(p -> p.message() != null && !p.message().isBlank()));
    }

    @Test
    void reportsDuplicateKeysAndDisjointClasses() throws Exception {
        ShaclValidation.Report r = clinical("""
                care:OtherHospital a care:Hospital ;
                    care:organizationId "ORG-0001" ;
                    care:name "Copy" .
                care:Confused a care:Building, care:Patient ;
                    care:locationCode "X" ; care:name "X" ;
                    care:personId "P-9" ; care:medicalRecordNumber "M-9" .
                """);
        assertTrue(about(r, "OtherHospital").stream().anyMatch(p -> "SPARQL".equals(p.constraint())), r.problems().toString());
        assertTrue(about(r, "Confused").stream().anyMatch(p -> "Not".equals(p.constraint())), r.problems().toString());
    }

    @Test
    void checksRestrictions() throws Exception {
        // an inpatient encounter must take place at some ward; a building isn't one
        ShaclValidation.Report r = clinical("""
                care:Stay a care:InpatientEncounter ;
                    care:encounterId "ENC-2" ; care:start "2024-01-01T00:00:00Z"^^xsd:dateTime ; care:status "finished" ;
                    care:encounterFor care:MariaOkafor ;
                    care:takesPlaceAt care:MainBuilding .
                """);
        assertTrue(has(about(r, "Stay"), "takesPlaceAt", "QualifiedMinCount"), r.problems().toString());
    }

    @Test
    void rejectsInvalidTurtle() {
        assertThrows(ShaclValidation.InvalidInput.class, () -> ShaclValidation.validate("not turtle {", "@prefix sh: <x> ."));
    }

    @Test
    void reportsOnlyWhatTheShapesSay() throws Exception {
        ShaclValidation.Report r = clinical("");
        assertTrue(r.conforms());
        assertEquals(0, r.problems().size());
    }
}
