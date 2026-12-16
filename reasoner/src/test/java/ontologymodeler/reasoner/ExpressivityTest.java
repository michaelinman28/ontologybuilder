package ontologymodeler.reasoner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import ontologymodeler.reasoner.OntologyReasoner.Result;

/**
 * Reasons over the expressivity model (tests/fixtures/expressivity.ts, written by `npm run fixtures`): limits on
 * values (facets), disjoint properties and nested class expressions, all as the app exports them.
 */
class ExpressivityTest {

    static final String EX = "https://example.org/expressivity#";
    static final String XSD = "http://www.w3.org/2001/XMLSchema#";
    static String model;
    static Result result;

    @BeforeAll
    static void classify() throws Exception {
        model = OntologyReasonerTest.resource("expressivity.ttl");
        result = OntologyReasoner.reason(model);
        System.out.println(result);
    }

    static boolean hasType(Result r, String individual, String cls) {
        return r.types().stream().anyMatch(t -> t.individual().equals(EX + individual) && t.cls().equals(EX + cls));
    }

    static Result with(String extra) throws Exception {
        return OntologyReasoner.reason(model + "\n" + extra + "\n");
    }

    @Test
    void isConsistentWithNoEmptyClasses() {
        assertTrue(result.consistent());
        assertEquals(List.of(), result.unsatisfiable());
    }

    @Test
    void classifiesThroughNestedExpressionsAndFacets() {
        // Patient and (hasCondition some (Condition and (severity value Severe)))
        assertTrue(hasType(result, "Ann", "CriticalPatient"), "Ann has a severe condition");
        // Person and (age some xsd:integer[>= 65]); Ann is 70
        assertTrue(hasType(result, "Ann", "Elder"), "Ann is 70");
        assertFalse(hasType(result, "Bob", "Elder"), "Bob's age isn't known");
        // Practitioner ⊑ inverse treatedBy some Patient: nothing new to infer for Bob, who is stated a Practitioner
        assertFalse(hasType(result, "Bob", "CriticalPatient"));
    }

    @Test
    void aValueOutsideTheLimitsIsInconsistent() throws Exception {
        // Person: age only xsd:integer[>= 0, <= 150], and age has at most one value
        Result r = with("<" + EX + "Carl> a <" + EX + "Person> ; <" + EX + "age> \"200\"^^<" + XSD + "integer> .");
        assertFalse(r.consistent(), "200 is above the limit");
        // Person: staffCode only xsd:string[pattern "[A-Z]{3}[0-9]+"]
        Result p = with("<" + EX + "Dee> a <" + EX + "Person> ; <" + EX + "staffCode> \"doc\" .");
        assertFalse(p.consistent(), "doc doesn't match the pattern");
        Result ok = with("<" + EX + "Eve> a <" + EX + "Person> ; <" + EX + "age> \"40\"^^<" + XSD + "integer> ; <" + EX + "staffCode> \"EVE7\" .");
        assertTrue(ok.consistent());
    }

    @Test
    void disjointPropertiesCantShareAPairOrAValue() throws Exception {
        // treatedBy is disjoint with referredBy
        assertFalse(with("<" + EX + "Ann> <" + EX + "referredBy> <" + EX + "Bob> .").consistent());
        // nickname is disjoint with name; Bob's name is "Bob Jones"
        assertFalse(with("<" + EX + "Bob> <" + EX + "nickname> \"Bob Jones\" .").consistent());
        assertTrue(with("<" + EX + "Bob> <" + EX + "nickname> \"Bobby\" .").consistent());
    }

    @Test
    void contradictoryLimitsLeaveAClassEmpty() throws Exception {
        // an Elder (aged 65 or more) whose age is below 18: no one can be one
        Result r = with("<" + EX + "YoungElder> a <http://www.w3.org/2002/07/owl#Class> ;"
                + " <http://www.w3.org/2000/01/rdf-schema#subClassOf> <" + EX + "Elder> ,"
                + " [ a <http://www.w3.org/2002/07/owl#Restriction> ; <http://www.w3.org/2002/07/owl#onProperty> <" + EX + "age> ;"
                + " <http://www.w3.org/2002/07/owl#someValuesFrom> [ a <http://www.w3.org/2000/01/rdf-schema#Datatype> ;"
                + " <http://www.w3.org/2002/07/owl#onDatatype> <" + XSD + "integer> ;"
                + " <http://www.w3.org/2002/07/owl#withRestrictions> ( [ <" + XSD + "maxExclusive> \"18\"^^<" + XSD + "integer> ] ) ] ] .");
        assertTrue(r.consistent());
        assertEquals(List.of(EX + "YoungElder"), r.unsatisfiable());
    }
}
