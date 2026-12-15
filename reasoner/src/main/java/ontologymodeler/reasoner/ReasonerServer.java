package ontologymodeler.reasoner;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.semanticweb.owlapi.model.OWLOntologyCreationException;

/**
 * The reasoner's HTTP interface, for the Ontology Modeler's dev server to call. It listens on 127.0.0.1 only.
 *
 * <pre>
 * GET  /health   → { ok, reasoner }
 * POST /reason   body: Turtle               → OntologyReasoner.Result
 * POST /explain  body: { turtle, question }  → { explanations: [[{ text, iris }]] }
 * POST /validate body: { data, shapes }     → ShaclValidation.Report (SHACL)
 * </pre>
 *
 * Port: the first argument, else REASONER_PORT, else 8095.
 */
public final class ReasonerServer {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int MAX_BODY = 32 * 1024 * 1024;
    private static final long TIMEOUT_SECONDS = Long.getLong("reasoner.timeoutSeconds", 120);

    /** One reasoning job at a time: HermiT is memory-hungry and the app runs one model. */
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "reasoner");
        t.setDaemon(true);
        return t;
    });

    private ReasonerServer() {
    }

    /** The body of a /validate request: Turtle data (with the ontology) and Turtle shapes. */
    public record ValidateRequest(String data, String shapes) {
    }

    /** The body of an /explain request. */
    public record ExplainRequest(String turtle, OntologyReasoner.Question question) {
    }

    /** Start the server. */
    public static void main(String[] args) throws IOException {
        int port = args.length > 0 ? Integer.parseInt(args[0])
                : Integer.parseInt(System.getenv().getOrDefault("REASONER_PORT", "8095"));
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 0);
        server.setExecutor(Executors.newFixedThreadPool(4));

        // anything else, including a browser opening the address: say what this is
        server.createContext("/", ex -> send(ex, ex.getRequestURI().getPath().equals("/") ? 200 : 404, Map.of(
                "service", "Ontology Modeler reasoner (" + OntologyReasoner.version() + ")",
                "endpoints", List.of("GET /health", "POST /reason (Turtle)", "POST /explain ({ turtle, question })", "POST /validate ({ data, shapes })"))));
        server.createContext("/health", ex -> {
            if (!method(ex, "GET")) return;
            send(ex, 200, Map.of("ok", true, "reasoner", OntologyReasoner.version()));
        });
        server.createContext("/reason", ex -> {
            if (!method(ex, "POST")) return;
            String turtle = body(ex);
            if (turtle == null) return;
            run(ex, () -> OntologyReasoner.reason(turtle));
        });
        server.createContext("/explain", ex -> {
            if (!method(ex, "POST")) return;
            String text = body(ex);
            if (text == null) return;
            ExplainRequest req;
            try {
                req = JSON.readValue(text, ExplainRequest.class);
            } catch (IOException e) {
                send(ex, 400, Map.of("error", "The request isn't valid JSON: " + firstLine(e.getMessage())));
                return;
            }
            if (req.turtle() == null || req.question() == null) {
                send(ex, 400, Map.of("error", "Send { turtle, question }."));
                return;
            }
            run(ex, () -> Map.of("explanations", OntologyReasoner.explain(req.turtle(), req.question())));
        });
        server.createContext("/validate", ex -> {
            if (!method(ex, "POST")) return;
            String text = body(ex);
            if (text == null) return;
            ValidateRequest req;
            try {
                req = JSON.readValue(text, ValidateRequest.class);
            } catch (IOException e) {
                send(ex, 400, Map.of("error", "The request isn't valid JSON: " + firstLine(e.getMessage())));
                return;
            }
            if (req.data() == null || req.shapes() == null) {
                send(ex, 400, Map.of("error", "Send { data, shapes }."));
                return;
            }
            run(ex, () -> ShaclValidation.validate(req.data(), req.shapes()));
        });
        server.start();
        System.out.println("Ontology Modeler reasoner (" + OntologyReasoner.version() + ") on http://127.0.0.1:" + port);
    }

    /** Run one job on the worker with a time limit, and answer with its result or a readable error. */
    private static void run(HttpExchange ex, Callable<Object> job) throws IOException {
        Future<Object> f = WORKER.submit(job);
        try {
            send(ex, 200, f.get(TIMEOUT_SECONDS, TimeUnit.SECONDS));
        } catch (TimeoutException e) {
            f.cancel(true);
            send(ex, 504, Map.of("error", "Reasoning took longer than " + TIMEOUT_SECONDS + " s and was stopped."));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            send(ex, 503, Map.of("error", "The reasoner was interrupted."));
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof OWLOntologyCreationException) {
                send(ex, 400, Map.of("error", "The ontology couldn't be read: " + firstLine(cause.getMessage())));
            } else if (cause instanceof IllegalArgumentException) {
                send(ex, 400, Map.of("error", cause.getMessage()));
            } else {
                cause.printStackTrace();
                send(ex, 500, Map.of("error", cause.getClass().getSimpleName() + ": " + firstLine(cause.getMessage())));
            }
        }
    }

    private static boolean method(HttpExchange ex, String expected) throws IOException {
        if (ex.getRequestMethod().equalsIgnoreCase(expected)) return true;
        ex.getResponseHeaders().add("Allow", expected);
        send(ex, 405, Map.of("error", "Use " + expected + "."));
        return false;
    }

    /** The request body as text, or null after answering 413 when it is too large. */
    private static String body(HttpExchange ex) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            byte[] bytes = in.readNBytes(MAX_BODY + 1);
            if (bytes.length > MAX_BODY) {
                send(ex, 413, Map.of("error", "The ontology is larger than 32 MB."));
                return null;
            }
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    private static void send(HttpExchange ex, int status, Object payload) throws IOException {
        byte[] out = JSON.writeValueAsBytes(payload);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(status, out.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(out);
        }
    }

    private static String firstLine(String s) {
        if (s == null) return "";
        String line = s.lines().findFirst().orElse("");
        return line.length() > 300 ? line.substring(0, 300) + "…" : line;
    }

}
