package ontologymodeler.reasoner;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;

import org.semanticweb.HermiT.ReasonerFactory;
import org.semanticweb.owl.explanation.api.Explanation;
import org.semanticweb.owl.explanation.api.ExplanationException;
import org.semanticweb.owl.explanation.api.ExplanationGenerator;
import org.semanticweb.owl.explanation.api.ExplanationGeneratorFactory;
import org.semanticweb.owl.explanation.impl.blackbox.Configuration;
import org.semanticweb.owl.explanation.impl.blackbox.DivideAndConquerContractionStrategy;
import org.semanticweb.owl.explanation.impl.blackbox.InitialEntailmentCheckStrategy;
import org.semanticweb.owl.explanation.impl.blackbox.StructuralTypePriorityExpansionStrategy;
import org.semanticweb.owl.explanation.impl.blackbox.checker.BlackBoxExplanationGeneratorFactory;
import org.semanticweb.owl.explanation.impl.blackbox.checker.SatisfiabilityEntailmentCheckerFactory;
import org.semanticweb.owl.explanation.impl.blackbox.checker.InconsistentOntologyExplanationGeneratorFactory;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.manchestersyntax.renderer.ManchesterOWLSyntaxOWLObjectRendererImpl;
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLClassExpression;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLDatatype;
import org.semanticweb.owlapi.model.OWLEntity;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLObjectPropertyExpression;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyCreationException;
import org.semanticweb.owlapi.model.OWLOntologyLoaderConfiguration;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.reasoner.InferenceType;
import org.semanticweb.owlapi.vocab.OWL2Datatype;
import org.semanticweb.owlapi.reasoner.OWLReasoner;
import org.semanticweb.owlapi.reasoner.OWLReasonerFactory;
import org.semanticweb.owlapi.util.SimpleShortFormProvider;

/**
 * Runs HermiT over an ontology given as Turtle and reports what it infers beyond what the ontology states:
 * consistency, classes that can have no members, new superclasses and equivalences, new types of individuals and
 * new facts between them. Explanations (justifications) are computed on request, one inference at a time.
 */
public final class OntologyReasoner {

    /** Most explanations returned for one inference. */
    static final int MAX_EXPLANATIONS = 3;

    private static final String VERSION = "HermiT 1.4.5.519";
    /**
     * HermiT, set to treat values of datatypes outside OWL 2's datatype map (xsd:date, xsd:time, …) as opaque
     * instead of refusing the ontology. This applies to the reasoners the explanation generators create, too.
     */
    private static final OWLReasonerFactory FACTORY = new ReasonerFactory() {
        @Override
        protected OWLReasoner createHermiTOWLReasoner(org.semanticweb.HermiT.Configuration config, OWLOntology ontology) {
            config.ignoreUnsupportedDatatypes = true;
            return super.createHermiTOWLReasoner(config, ontology);
        }
    };
    private static final Supplier<OWLOntologyManager> MANAGERS = OWLManager::createOWLOntologyManager;

    private OntologyReasoner() {
    }

    /** The reasoner's name and version, as reported to the app. */
    public static String version() {
        return VERSION;
    }

    /** Parse Turtle into a fresh ontology (its imports are not loaded). */
    static OWLOntology load(String turtle) throws OWLOntologyCreationException {
        OWLOntologyManager m = MANAGERS.get();
        // imported ontologies are never fetched (the service makes no web requests): each one the document names
        // is ignored; notes() tells the user
        var config = new OWLOntologyLoaderConfiguration();
        for (String iri : importsIn(turtle)) config = config.addIgnoredImport(IRI.create(iri));
        m.setOntologyLoaderConfiguration(config); // imports are loaded with the manager's configuration
        var source = new StringDocumentSource(turtle, IRI.create("urn:ontology-modeler:input"), new TurtleDocumentFormat(), null);
        return m.loadOntologyFromOntologyDocument(source, config);
    }

    /** The owl:imports a Turtle document states, read without loading them. */
    static List<String> importsIn(String turtle) {
        var model = org.apache.jena.rdf.model.ModelFactory.createDefaultModel();
        try {
            model.read(new java.io.StringReader(turtle), "urn:ontology-modeler:input", "TTL");
        } catch (org.apache.jena.riot.RiotException e) {
            return List.of(); // the OWL API reports the syntax error
        }
        return model.listObjectsOfProperty(org.apache.jena.vocabulary.OWL2.imports).toList().stream()
                .filter(n -> n.isURIResource()).map(n -> n.asResource().getURI()).toList();
    }

    private static OWLReasoner reasonerFor(OWLOntology ont) {
        var config = new org.semanticweb.HermiT.Configuration();
        config.throwInconsistentOntologyException = false;
        config.ignoreUnsupportedDatatypes = true;
        return FACTORY.createReasoner(ont, config);
    }

    // ---------------------------------------------------------------- results

    /** A class that turns out to be below another one (or the same as it). */
    public record ClassPair(String sub, String sup) {
    }

    /** An individual found to be a member of a class. */
    public record TypeOf(String individual, String cls) {
    }

    /** A fact between two individuals that follows from the ontology. */
    public record Fact(String subject, String property, String object) {
    }

    /** Everything the reasoner found, by IRI. Lists are empty when the ontology is inconsistent. */
    public record Result(
            String reasoner,
            boolean consistent,
            long elapsedMs,
            List<String> unsatisfiable,
            List<ClassPair> subClassOf,
            List<List<String>> equivalent,
            List<TypeOf> types,
            List<Fact> facts,
            List<String> notes) {
    }

    /** Classify the ontology and collect the inferences that were not stated. */
    public static Result reason(String turtle) throws OWLOntologyCreationException {
        long start = System.nanoTime();
        OWLOntology ont = load(turtle);
        OWLReasoner r = reasonerFor(ont);
        List<String> notes = notes(ont);
        try {
            if (!r.isConsistent()) {
                return new Result(VERSION, false, ms(start), List.of(), List.of(), List.of(), List.of(), List.of(), notes);
            }
            r.precomputeInferences(InferenceType.CLASS_HIERARCHY, InferenceType.CLASS_ASSERTIONS, InferenceType.OBJECT_PROPERTY_HIERARCHY);

            Set<OWLClass> unsat = r.getUnsatisfiableClasses().getEntitiesMinusBottom();
            List<OWLClass> classes = ont.classesInSignature()
                    .filter(c -> !c.isOWLThing() && !c.isOWLNothing())
                    .sorted(Comparator.comparing(c -> c.getIRI().toString()))
                    .toList();

            // superclasses and equivalences the ontology doesn't state
            List<ClassPair> subs = new ArrayList<>();
            List<List<String>> equivalent = new ArrayList<>();
            for (OWLClass c : classes) {
                if (unsat.contains(c)) continue;
                Set<OWLClass> told = toldSupers(ont, c);
                r.getSuperClasses(c, true).entities()
                        .filter(s -> !s.isOWLThing() && !told.contains(s))
                        .sorted(Comparator.comparing(s -> s.getIRI().toString()))
                        .forEach(s -> subs.add(new ClassPair(iri(c), iri(s))));
                Set<OWLClass> eq = r.getEquivalentClasses(c).getEntitiesMinus(c);
                eq.removeIf(OWLClass::isOWLThing);
                // report each group once, from its first member
                if (!eq.isEmpty() && eq.stream().allMatch(o -> o.getIRI().compareTo(c.getIRI()) > 0)) {
                    List<String> group = new ArrayList<>();
                    group.add(iri(c));
                    eq.stream().map(OntologyReasoner::iri).sorted().forEach(group::add);
                    equivalent.add(group);
                }
            }

            // new, most specific types of individuals
            List<TypeOf> types = new ArrayList<>();
            List<OWLNamedIndividual> individuals = ont.individualsInSignature()
                    .sorted(Comparator.comparing(i -> i.getIRI().toString()))
                    .toList();
            for (OWLNamedIndividual i : individuals) {
                Set<OWLClass> implied = new HashSet<>();
                ont.classAssertionAxioms(i).map(a -> a.getClassExpression()).filter(OWLClassExpression::isNamed)
                        .map(OWLClassExpression::asOWLClass).forEach(a -> {
                            implied.add(a);
                            implied.addAll(r.getEquivalentClasses(a).getEntities());
                            r.getSuperClasses(a, false).entities().forEach(implied::add);
                        });
                r.getTypes(i, true).entities()
                        .filter(t -> !t.isOWLThing() && !implied.contains(t))
                        .sorted(Comparator.comparing(t -> t.getIRI().toString()))
                        .forEach(t -> types.add(new TypeOf(iri(i), iri(t))));
            }

            // facts between individuals that aren't stated, nor stated the other way round
            Set<String> stated = new HashSet<>();
            ont.axioms(AxiomType.OBJECT_PROPERTY_ASSERTION).forEach(a -> {
                if (a.getProperty().isNamed() && a.getSubject().isNamed() && a.getObject().isNamed()) {
                    stated.add(key(a.getSubject().asOWLNamedIndividual(), a.getProperty().asOWLObjectProperty(), a.getObject().asOWLNamedIndividual()));
                }
            });
            Map<OWLObjectProperty, Set<OWLObjectProperty>> inverses = toldInverses(ont);
            Set<OWLObjectProperty> symmetric = ont.axioms(AxiomType.SYMMETRIC_OBJECT_PROPERTY)
                    .map(a -> a.getProperty()).filter(OWLObjectPropertyExpression::isNamed)
                    .map(OWLObjectPropertyExpression::asOWLObjectProperty).collect(Collectors.toSet());
            List<OWLObjectProperty> props = ont.objectPropertiesInSignature()
                    .filter(p -> !p.isOWLTopObjectProperty() && !p.isOWLBottomObjectProperty())
                    .sorted(Comparator.comparing(p -> p.getIRI().toString()))
                    .toList();
            List<Fact> facts = new ArrayList<>();
            for (OWLNamedIndividual s : individuals) {
                for (OWLObjectProperty p : props) {
                    Set<OWLNamedIndividual> objects = new java.util.TreeSet<>(Comparator.comparing(o -> o.getIRI().toString()));
                    r.getObjectPropertyValues(s, p).entities().forEach(objects::add);
                    for (OWLNamedIndividual o : objects) {
                        if (stated.contains(key(s, p, o))) continue;
                        if (symmetric.contains(p) && stated.contains(key(o, p, s))) continue;
                        if (inverses.getOrDefault(p, Set.of()).stream().anyMatch(q -> stated.contains(key(o, q, s)))) continue;
                        facts.add(new Fact(iri(s), iri(p), iri(o)));
                    }
                }
            }

            List<String> unsatIris = unsat.stream().map(OntologyReasoner::iri).sorted().toList();
            return new Result(VERSION, true, ms(start), unsatIris, subs, equivalent, types, facts, notes);
        } finally {
            r.dispose();
        }
    }

    /** Things the user should know about how the reasoner read the ontology. */
    private static List<String> notes(OWLOntology ont) {
        Set<OWLDatatype> defined = ont.axioms(AxiomType.DATATYPE_DEFINITION).map(a -> a.getDatatype()).collect(Collectors.toSet());
        List<String> odd = ont.datatypesInSignature()
                .filter(d -> !d.isRDFPlainLiteral() && !d.isTopDatatype() && !OWL2Datatype.isBuiltIn(d.getIRI()) && !defined.contains(d))
                .map(d -> "xsd:" + d.getIRI().getRemainder().orElse(d.getIRI().toString()))
                .sorted().toList();
        List<String> notes = new ArrayList<>();
        if (!odd.isEmpty()) notes.add(String.join(", ", odd) + (odd.size() == 1 ? " isn't" : " aren't")
                + " among OWL 2's datatypes, so the reasoner treated those values as opaque (no checks on them)."
                + " xsd:dateTime is the OWL 2 type for dates and times.");
        long imports = ont.importsDeclarations().count();
        if (imports > 0) notes.add((imports == 1 ? "The imported ontology wasn't" : "The " + imports + " imported ontologies weren't")
                + " loaded (the reasoner doesn't fetch from the web): outside terms mean only what this model says about them.");
        return notes;
    }

    /** Named superclasses the ontology states, including the named parts of a definition. */
    private static Set<OWLClass> toldSupers(OWLOntology ont, OWLClass c) {
        Set<OWLClass> told = new HashSet<>();
        ont.subClassAxiomsForSubClass(c).map(a -> a.getSuperClass()).filter(OWLClassExpression::isNamed)
                .forEach(s -> told.add(s.asOWLClass()));
        ont.equivalentClassesAxioms(c).forEach(ax -> ax.classExpressions().filter(e -> !e.equals(c)).forEach(e -> {
            if (e.isNamed()) told.add(e.asOWLClass());
            else e.asConjunctSet().stream().filter(OWLClassExpression::isNamed).forEach(x -> told.add(x.asOWLClass()));
        }));
        return told;
    }

    /** Inverse property pairs the ontology states, both ways round. */
    private static Map<OWLObjectProperty, Set<OWLObjectProperty>> toldInverses(OWLOntology ont) {
        Map<OWLObjectProperty, Set<OWLObjectProperty>> out = new HashMap<>();
        ont.axioms(AxiomType.INVERSE_OBJECT_PROPERTIES).forEach(a -> {
            if (a.getFirstProperty().isNamed() && a.getSecondProperty().isNamed()) {
                OWLObjectProperty p = a.getFirstProperty().asOWLObjectProperty();
                OWLObjectProperty q = a.getSecondProperty().asOWLObjectProperty();
                out.computeIfAbsent(p, k -> new HashSet<>()).add(q);
                out.computeIfAbsent(q, k -> new HashSet<>()).add(p);
            }
        });
        return out;
    }

    // ---------------------------------------------------------------- explanations

    /** One statement of an explanation: its Manchester syntax text and the IRIs it mentions. */
    public record Statement(String text, List<String> iris) {
    }

    /** What to explain. Which fields are used depends on {@code kind}. */
    public record Question(String kind, String sub, String sup, String individual, String cls, String subject, String property, String object) {
    }

    /**
     * Justifications for one inference: each is a smallest set of the ontology's statements from which it follows.
     *
     * @param kind one of subClassOf, equivalent, type, fact, unsatisfiable, inconsistent
     */
    public static List<List<Statement>> explain(String turtle, Question q) throws OWLOntologyCreationException, ExplanationException {
        OWLOntology ont = load(turtle);
        OWLDataFactory df = ont.getOWLOntologyManager().getOWLDataFactory();
        OWLAxiom entailment = switch (q.kind()) {
            case "subClassOf" -> df.getOWLSubClassOfAxiom(df.getOWLClass(need(q.sub(), "sub")), df.getOWLClass(need(q.sup(), "sup")));
            case "equivalent" -> df.getOWLEquivalentClassesAxiom(df.getOWLClass(need(q.sub(), "sub")), df.getOWLClass(need(q.sup(), "sup")));
            case "type" -> df.getOWLClassAssertionAxiom(df.getOWLClass(need(q.cls(), "cls")), df.getOWLNamedIndividual(need(q.individual(), "individual")));
            case "fact" -> df.getOWLObjectPropertyAssertionAxiom(df.getOWLObjectProperty(need(q.property(), "property")),
                    df.getOWLNamedIndividual(need(q.subject(), "subject")), df.getOWLNamedIndividual(need(q.object(), "object")));
            case "unsatisfiable" -> df.getOWLSubClassOfAxiom(df.getOWLClass(need(q.cls(), "cls")), df.getOWLNothing());
            case "inconsistent" -> df.getOWLSubClassOfAxiom(df.getOWLThing(), df.getOWLNothing());
            default -> throw new IllegalArgumentException("unknown kind: " + q.kind());
        };
        ExplanationGeneratorFactory<OWLAxiom> genFactory = q.kind().equals("inconsistent")
                ? new InconsistentOntologyExplanationGeneratorFactory(FACTORY, df, MANAGERS, 60_000)
                : justifications();
        ExplanationGenerator<OWLAxiom> gen = genFactory.createExplanationGenerator(ont);
        Set<Explanation<OWLAxiom>> found = gen.getExplanations(entailment, MAX_EXPLANATIONS);

        ManchesterOWLSyntaxOWLObjectRendererImpl renderer = new ManchesterOWLSyntaxOWLObjectRendererImpl();
        renderer.setShortFormProvider(new SimpleShortFormProvider());
        return found.stream()
                .sorted(Comparator.comparingInt(Explanation::getSize))
                .map(ex -> ex.getAxioms().stream()
                        .map(ax -> new Statement(renderer.render(ax), ax.signature()
                                .filter(e -> !e.isBuiltIn() && !e.isOWLDatatype())
                                .map(OWLEntity::getIRI).map(IRI::toString).distinct().sorted().toList()))
                        .sorted(Comparator.comparing(Statement::text))
                        .toList())
                .toList();
    }

    /**
     * The standard black-box justification finder. Built by hand: owlexplanation 5.0.0's ExplanationManager leaves
     * the expansion strategy's initial-check setting null, which fails on the first call.
     */
    private static ExplanationGeneratorFactory<OWLAxiom> justifications() {
        Configuration<OWLAxiom> config = new Configuration<>(
                new SatisfiabilityEntailmentCheckerFactory(FACTORY, MANAGERS),
                new StructuralTypePriorityExpansionStrategy<>(InitialEntailmentCheckStrategy.PERFORM, MANAGERS),
                new DivideAndConquerContractionStrategy<>(),
                MANAGERS);
        return new BlackBoxExplanationGeneratorFactory<>(config);
    }

    // ---------------------------------------------------------------- helpers

    private static IRI need(String value, String field) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException("missing " + field);
        return IRI.create(value);
    }

    private static String iri(OWLEntity e) {
        return e.getIRI().toString();
    }

    private static String key(OWLNamedIndividual s, OWLObjectProperty p, OWLNamedIndividual o) {
        return s.getIRI() + "|" + p.getIRI() + "|" + o.getIRI();
    }

    private static long ms(long start) {
        return (System.nanoTime() - start) / 1_000_000;
    }

}
