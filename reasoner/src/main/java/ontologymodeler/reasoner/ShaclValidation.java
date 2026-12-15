package ontologymodeler.reasoner;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

import org.apache.jena.rdf.model.Model;
import org.apache.jena.rdf.model.ModelFactory;
import org.apache.jena.rdf.model.RDFNode;
import org.apache.jena.rdf.model.Resource;
import org.apache.jena.rdf.model.Statement;
import org.apache.jena.riot.RiotException;
import org.apache.jena.vocabulary.RDF;
import org.topbraid.shacl.validation.ValidationUtil;
import org.topbraid.shacl.vocabulary.SH;

/**
 * Validates data against SHACL shapes with TopQuadrant's SHACL engine (SHACL Core and SHACL-SPARQL).
 * The data should include the ontology, whose rdfs:subClassOf statements decide which shapes apply.
 */
public final class ShaclValidation {

    private ShaclValidation() {
    }

    /** One problem found: what, where, and which rule. Optional fields are null when absent. */
    public record Problem(String severity, String focusNode, String path, String value, String message, String shape, String constraint) {
    }

    /** The outcome: whether the data conforms, and the problems sorted by focus node. */
    public record Report(boolean conforms, long elapsedMs, List<Problem> problems) {
    }

    /** Thrown when the data or the shapes aren't valid Turtle. */
    public static final class InvalidInput extends IllegalArgumentException {
        InvalidInput(String what, RiotException e) {
            super("The " + what + " couldn't be read: " + e.getMessage());
        }
    }

    /** Validate Turtle data against Turtle shapes. */
    public static Report validate(String data, String shapes) {
        long start = System.nanoTime();
        Model dataModel = read(data, "data");
        Model shapesModel = read(shapes, "shapes");
        Resource report = ValidationUtil.validateModel(dataModel, shapesModel, true);
        Model m = report.getModel();
        boolean conforms = report.hasLiteral(SH.conforms, true);
        List<Problem> problems = new ArrayList<>();
        for (Statement st : m.listStatements(report, SH.result, (RDFNode) null).toList()) {
            Resource r = st.getResource();
            problems.add(new Problem(
                    text(r, SH.resultSeverity).map(ShaclValidation::localName).orElse("Violation"),
                    text(r, SH.focusNode).orElse(null),
                    path(r.getPropertyResourceValue(SH.resultPath)),
                    text(r, SH.value).orElse(null),
                    text(r, SH.resultMessage).orElse(null),
                    text(r, SH.sourceShape).orElse(null),
                    text(r, SH.sourceConstraintComponent).map(ShaclValidation::localName).orElse(null)));
        }
        problems.sort(Comparator.comparing((Problem p) -> String.valueOf(p.focusNode())).thenComparing(p -> String.valueOf(p.path())));
        return new Report(conforms, (System.nanoTime() - start) / 1_000_000, problems);
    }

    private static Model read(String turtle, String what) {
        Model m = ModelFactory.createDefaultModel();
        try {
            m.read(new StringReader(turtle), null, "TTL");
        } catch (RiotException e) {
            throw new InvalidInput(what, e);
        }
        return m;
    }

    /** An IRI or a literal's text; blank nodes have no useful name. */
    private static Optional<String> text(Resource r, org.apache.jena.rdf.model.Property p) {
        Statement s = r.getProperty(p);
        if (s == null) return Optional.empty();
        RDFNode o = s.getObject();
        if (o.isURIResource()) return Optional.of(o.asResource().getURI());
        if (o.isLiteral()) return Optional.of(o.asLiteral().getLexicalForm());
        return Optional.empty();
    }

    /** A result path as text: an IRI, or "^iri" for an inverse path. */
    private static String path(Resource p) {
        if (p == null) return null;
        if (p.isURIResource()) return p.getURI();
        Resource inv = p.getPropertyResourceValue(SH.inversePath);
        if (inv != null && inv.isURIResource()) return "^" + inv.getURI();
        Resource first = p.getPropertyResourceValue(RDF.first);
        return first != null && first.isURIResource() ? first.getURI() + "/…" : null;
    }

    private static String localName(String iri) {
        int i = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
        return iri.substring(i + 1).replace("ConstraintComponent", "");
    }
}
