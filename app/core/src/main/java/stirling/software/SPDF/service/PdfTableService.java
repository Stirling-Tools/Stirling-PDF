package stirling.software.SPDF.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.IntFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;

import technology.tabula.ObjectExtractor;
import technology.tabula.Page;
import technology.tabula.RectangularTextContainer;
import technology.tabula.Table;
import technology.tabula.extractors.SpreadsheetExtractionAlgorithm;

@Service
@RequiredArgsConstructor
public class PdfTableService {

    public static final Pattern SHEET_NAME = Pattern.compile("Page (\\d+)(?: Table (\\d+))?");

    private static final Pattern NOT_A_WORD = Pattern.compile("[^\\p{L}\\p{N}]+");

    private static final double ALREADY_FOUND = 0.5;

    private final OfficeConversionService officeConversionService;

    public void extract(PDDocument document, List<Integer> pages, Path target) throws IOException {
        officeConversionService.convertTables(document, pages, target);
        boolean relative = !OfficeConversionService.consecutive(pages);
        Map<Integer, List<List<List<String>>>> ruled = ruledTables(document, pages);
        if (ruled.isEmpty() && !relative) {
            return;
        }
        try (XSSFWorkbook workbook = open(target)) {
            if (!rebuild(workbook, pages, relative, ruled, page -> pageWords(document, page))) {
                return;
            }
            try (OutputStream out = Files.newOutputStream(target)) {
                workbook.write(out);
            }
        }
    }

    private static XSSFWorkbook open(Path xlsx) throws IOException {
        try (InputStream in = Files.newInputStream(xlsx)) {
            return new XSSFWorkbook(in);
        }
    }

    private static boolean rebuild(
            XSSFWorkbook workbook,
            List<Integer> pages,
            boolean relative,
            Map<Integer, List<List<List<String>>>> ruled,
            IntFunction<Map<String, Integer>> textOf) {
        DataFormatter formatter = new DataFormatter(Locale.ROOT);
        Map<Integer, TreeMap<Integer, String>> found = new TreeMap<>();
        TreeMap<Integer, Map<String, Integer>> foundWords = new TreeMap<>();
        List<String> placeholders = new ArrayList<>();
        for (Sheet sheet : workbook) {
            Matcher m = SHEET_NAME.matcher(sheet.getSheetName());
            if (!m.matches()) {
                placeholders.add(sheet.getSheetName());
                continue;
            }
            int sheetPage = Integer.parseInt(m.group(1));
            int page = relative ? pages.get(sheetPage - 1) : sheetPage;
            int table = m.group(2) == null ? 0 : Integer.parseInt(m.group(2));
            found.computeIfAbsent(page, p -> new TreeMap<>()).put(table, sheet.getSheetName());
            Map<String, Integer> words = foundWords.computeIfAbsent(page, p -> new HashMap<>());
            for (Row row : sheet) {
                for (Cell cell : row) {
                    addWords(words, formatter.formatCellValue(cell));
                }
            }
        }

        Map<String, Integer> everywhere = new HashMap<>();
        foundWords
                .values()
                .forEach(words -> words.forEach((w, n) -> everywhere.merge(w, n, Integer::sum)));
        Map<Integer, List<List<List<String>>>> added = new TreeMap<>();
        ruled.forEach(
                (page, tables) -> {
                    Map<String, Integer> words =
                            foundWords.containsKey(page)
                                    ? foundWords.get(page)
                                    : carriedOver(foundWords.floorEntry(page), page, textOf);
                    for (List<List<String>> table : tables) {
                        if (table.size() < 2
                                && shareOfWordsIn(table, everywhere) >= ALREADY_FOUND) {
                            continue;
                        }
                        if (words.isEmpty() || shareOfWordsIn(table, words) < ALREADY_FOUND) {
                            added.computeIfAbsent(page, p -> new ArrayList<>()).add(table);
                        }
                    }
                });
        if (added.isEmpty() && !relative) {
            return false;
        }
        if (!added.isEmpty()) {
            for (String name : placeholders) {
                Sheet sheet = workbook.getSheet(name);
                if (sheet.getPhysicalNumberOfRows() == 0) {
                    workbook.removeSheetAt(workbook.getSheetIndex(sheet));
                }
            }
        }

        Map<Integer, List<String>> byPage = new TreeMap<>();
        found.forEach((page, tables) -> byPage.put(page, new ArrayList<>(tables.values())));
        int fresh = 0;
        for (var entry : added.entrySet()) {
            for (List<List<String>> table : entry.getValue()) {
                String name = "~ruled " + fresh++;
                write(workbook.createSheet(name), table);
                byPage.computeIfAbsent(entry.getKey(), p -> new ArrayList<>()).add(name);
            }
        }

        Map<String, String> finalNames = new LinkedHashMap<>();
        int parked = 0;
        for (var entry : byPage.entrySet()) {
            List<String> sheets = entry.getValue();
            for (int t = 0; t < sheets.size(); t++) {
                String park = "~park " + parked++;
                workbook.setSheetName(workbook.getSheetIndex(sheets.get(t)), park);
                finalNames.put(park, name(entry.getKey(), sheets.size() == 1 ? 0 : t + 1));
            }
        }
        int order = 0;
        for (var entry : finalNames.entrySet()) {
            workbook.setSheetName(workbook.getSheetIndex(entry.getKey()), entry.getValue());
            workbook.setSheetOrder(entry.getValue(), order++);
        }
        if (workbook.getNumberOfSheets() > 0) {
            workbook.setActiveSheet(0);
            workbook.setSelectedTab(0);
        }
        return true;
    }

    private static Map<String, Integer> carriedOver(
            Map.Entry<Integer, Map<String, Integer>> held,
            int page,
            IntFunction<Map<String, Integer>> textOf) {
        if (held == null) {
            return Map.of();
        }
        Map<String, Integer> left = new HashMap<>(held.getValue());
        for (int p = held.getKey(); p < page; p++) {
            textOf.apply(p).forEach((word, n) -> left.merge(word, -n, Integer::sum));
        }
        left.values().removeIf(n -> n <= 0);
        return left;
    }

    private static Map<String, Integer> pageWords(PDDocument document, int page) {
        Map<String, Integer> words = new HashMap<>();
        try {
            PDFTextStripper stripper = new PDFTextStripper();
            stripper.setStartPage(page);
            stripper.setEndPage(page);
            addWords(words, stripper.getText(document));
        } catch (IOException e) {
            return Map.of();
        }
        return words;
    }

    private static void write(Sheet sheet, List<List<String>> rows) {
        for (int r = 0; r < rows.size(); r++) {
            Row row = sheet.createRow(r);
            for (int c = 0; c < rows.get(r).size(); c++) {
                row.createCell(c).setCellValue(rows.get(r).get(c));
            }
        }
    }

    private static double shareOfWordsIn(List<List<String>> table, Map<String, Integer> words) {
        Map<String, Integer> own = new HashMap<>();
        for (List<String> row : table) {
            for (String cell : row) {
                addWords(own, cell);
            }
        }
        int total = 0;
        int shared = 0;
        for (var entry : own.entrySet()) {
            total += entry.getValue();
            shared += Math.min(entry.getValue(), words.getOrDefault(entry.getKey(), 0));
        }
        return total == 0 ? 1 : shared / (double) total;
    }

    private static void addWords(Map<String, Integer> words, String text) {
        for (String word : NOT_A_WORD.split(text.toLowerCase(Locale.ROOT))) {
            if (!word.isEmpty()) {
                words.merge(word, 1, Integer::sum);
            }
        }
    }

    private static Map<Integer, List<List<List<String>>>> ruledTables(
            PDDocument document, List<Integer> pages) throws IOException {
        Map<Integer, List<List<List<String>>>> found = new LinkedHashMap<>();
        SpreadsheetExtractionAlgorithm lattice = new SpreadsheetExtractionAlgorithm();
        ObjectExtractor extractor = new ObjectExtractor(document);
        for (int pageNumber : pages) {
            Page page = extractor.extract(pageNumber);
            List<List<List<String>>> tables = new ArrayList<>();
            for (Table table : lattice.extract(page)) {
                List<List<String>> rows = new ArrayList<>();
                boolean filled = false;
                for (List<RectangularTextContainer> cells : table.getRows()) {
                    List<String> row = new ArrayList<>();
                    for (RectangularTextContainer cell : cells) {
                        String text = cell.getText();
                        row.add(text);
                        filled |= !text.isBlank();
                    }
                    rows.add(row);
                }
                if (filled) {
                    tables.add(rows);
                }
            }
            if (!tables.isEmpty()) {
                found.put(pageNumber, tables);
            }
        }
        return found;
    }

    private static String name(int page, int table) {
        return table == 0
                ? String.format(Locale.ROOT, "Page %d", page)
                : String.format(Locale.ROOT, "Page %d Table %d", page, table);
    }
}
