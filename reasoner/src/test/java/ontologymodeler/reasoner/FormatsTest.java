package ontologymodeler.reasoner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.NTriplesDocumentFormat;
import org.semanticweb.owlapi.formats.RDFJsonLDDocumentFormat;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDisjointUnionAxiom;
import org.semanticweb.owlapi.model.OWLDocumentFormat;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyCreationException;

/**
 * The app's other export formats (written by `npm run fixtures`) must say exactly what its Turtle says: the OWL API
 * reads each one, strictly as that format, and finds the same axioms and ontology annotations.
 */
class FormatsTest {

    static OWLOntology load(String file, OWLDocumentFormat format) throws Exception {
        String text = OntologyReasonerTest.resource(file);
        var manager = OWLManager.createOWLOntologyManager();
        // imports are kept as declarations, never fetched
        manager.setOntologyLoaderConfiguration(manager.getOntologyLoaderConfiguration()
            .addIgnoredImport(IRI.create("https://example.org/other")));
        try {
            return manager.loadOntologyFromOntologyDocument(new StringDocumentSource(text, IRI.create("urn:test:" + file), format, null));
        } catch (OWLOntologyCreationException e) {
            throw new AssertionError(file + " could not be read: " + e.getMessage(), e);
        }
    }

    static Set<String> axioms(OWLOntology o) {
        return o.axioms().map(Object::toString).collect(Collectors.toCollection(TreeSet::new));
    }

    @ParameterizedTest
    @CsvSource({
        "clinical, owl", "clinical, omn", "clinical, nt", "clinical, jsonld",
        "order, owl", "order, omn", "order, nt", "order, jsonld",
        "features, owl", "features, omn", "features, nt", "features, jsonld",
        "expressivity, owl", "expressivity, omn", "expressivity, nt", "expressivity, jsonld",
    })
    void sameAxiomsAsTurtle(String sample, String ext) throws Exception {
        OWLOntology turtle = load(sample + ".ttl", new TurtleDocumentFormat());
        OWLDocumentFormat format = switch (ext) {
            case "owl" -> new RDFXMLDocumentFormat();
            case "omn" -> new ManchesterSyntaxDocumentFormat();
            case "nt" -> new NTriplesDocumentFormat();
            default -> new RDFJsonLDDocumentFormat();
        };
        OWLOntology other = load(sample + "." + ext, format);
        Set<String> expected = axioms(turtle);
        if (ext.equals("omn")) {
            // the Manchester file states a disjoint union as its two parts, which the OWL API can read
            for (OWLDisjointUnionAxiom u : turtle.axioms(AxiomType.DISJOINT_UNION).toList()) {
                expected.remove(u.toString());
                expected.add(u.getOWLEquivalentClassesAxiom().toString());
                expected.add(u.getOWLDisjointClassesAxiom().toString());
            }
        }
        Set<String> actual = axioms(other);
        assertTrue(expected.size() > 40, "the sample has axioms");
        Set<String> missing = new TreeSet<>(expected);
        missing.removeAll(actual);
        Set<String> extra = new TreeSet<>(actual);
        extra.removeAll(expected);
        assertEquals("", String.join("\n", missing), ext + ": axioms missing");
        assertEquals("", String.join("\n", extra), ext + ": axioms added");
        assertEquals(turtle.annotationsAsList().toString(), other.annotationsAsList().toString(), ext + ": ontology annotations");
        assertEquals(turtle.getOntologyID(), other.getOntologyID());
        assertEquals(turtle.importsDeclarations().toList(), other.importsDeclarations().toList(), ext + ": imports");
    }
}
