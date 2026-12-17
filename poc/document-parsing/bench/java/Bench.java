// Java bench on JPDFium: raw text, basic or advanced markdown converter, N threads, one unit per file.
// Usage: java -cp <proprietary runtime classpath> Bench.java <text|basic|advanced> <threads> <outdir|-> <file>...
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import stirling.software.common.pdf.PdfMarkdownConverter;
import stirling.software.jpdfium.PdfDocument;
import stirling.software.jpdfium.text.PageText;
import stirling.software.jpdfium.text.PdfTextExtractor;
import stirling.software.proprietary.pdf.AdvancedPdfMarkdownConverter;

public class Bench {
    public static void main(String[] a) throws Exception {
        String mode = a[0], outdir = a[2];
        int threads = Integer.parseInt(a[1]);
        List<String> files = Arrays.asList(a).subList(3, a.length);
        var basic = new PdfMarkdownConverter();
        var advanced = new AdvancedPdfMarkdownConverter();
        var pool = Executors.newFixedThreadPool(threads);
        var rows = new ConcurrentLinkedQueue<String>();
        // BENCH_WARMUP=1: one untimed pass first, so JIT and native unpacking are out of the timing.
        if ("1".equals(System.getenv("BENCH_WARMUP"))) {
            var warm = new ArrayList<Future<?>>();
            for (String f : files) warm.add(pool.submit(() -> { try (PdfDocument d = PdfDocument.open(Path.of(f))) { advanced.convert(d); } catch (Throwable e) { } return null; }));
            for (var fu : warm) fu.get();
        }
        long t0 = System.nanoTime();
        var futures = new ArrayList<Future<?>>();
        for (String f : files) {
            futures.add(pool.submit(() -> {
                long s = System.nanoTime();
                String name = Path.of(f).getFileName().toString();
                try (PdfDocument doc = PdfDocument.open(Path.of(f))) {
                    int pages = doc.pageCount();
                    String text = switch (mode) {
                        case "basic" -> basic.convert(doc);
                        case "advanced" -> advanced.convert(doc);
                        default -> {
                            var sb = new StringBuilder();
                            for (PageText pt : PdfTextExtractor.extractAll(doc)) sb.append(pt.plainText()).append('\f');
                            yield sb.toString();
                        }
                    };
                    if (!outdir.equals("-")) Files.writeString(Path.of(outdir, name + ".txt"), text);
                    rows.add(String.format("{\"file\":\"%s\",\"ms\":%.1f,\"pages\":%d,\"chars\":%d}", name, (System.nanoTime() - s) / 1e6, pages, text.length()));
                } catch (Throwable e) {
                    rows.add(String.format("{\"file\":\"%s\",\"ms\":%.1f,\"error\":\"%s\"}", name, (System.nanoTime() - s) / 1e6,
                            String.valueOf(e).replace("\\", "/").replace("\"", "'")));
                }
            }));
        }
        for (var fu : futures) fu.get();
        pool.shutdown();
        double wall = (System.nanoTime() - t0) / 1e6;
        long pages = rows.stream().mapToLong(r -> r.contains("\"pages\":") ? Long.parseLong(r.replaceAll(".*\"pages\":(\\d+).*", "$1")) : 0).sum();
        System.out.printf("{\"engine\":\"java-%s\",\"threads\":%d,\"wall_ms\":%.1f,\"pages\":%d,\"pages_per_s\":%.1f,\"files\":[%s]}%n",
                mode, threads, wall, pages, pages / (wall / 1e3), String.join(",", rows));
        System.exit(0);
    }
}
