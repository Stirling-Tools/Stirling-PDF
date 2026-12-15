import { describe, expect, test, vi } from "vitest";
import { runPdfJs } from "@editor/tools/formFill/pdfJsInterpreter";

function makeRoots() {
  const calls: string[] = [];
  const app = {
    print: vi.fn(() => calls.push("app.print")),
    alert: vi.fn((msg: unknown) => calls.push(`app.alert:${String(msg)}`)),
    execMenuItem: vi.fn((item: string) => calls.push(`exec:${item}`)),
  };
  const doc = {
    print: vi.fn(() => calls.push("doc.print")),
    submitForm: vi.fn((url: string) => calls.push(`submit:${url}`)),
    resetForm: vi.fn(() => calls.push("doc.resetForm")),
    dirty: false,
  };
  const event: Record<string, unknown> = { value: "", rc: true };
  return { app, doc, event, calls };
}

describe("runPdfJs", () => {
  test("executes this.print() button actions", () => {
    const roots = makeRoots();
    runPdfJs("this.print();", roots);
    expect(roots.doc.print).toHaveBeenCalledTimes(1);
    expect(roots.calls).toEqual(["doc.print"]);
  });

  test("executes app.alert and execMenuItem with literal arguments", () => {
    const roots = makeRoots();
    runPdfJs(`app.alert("Hello; world"); app.execMenuItem('Print');`, roots);
    expect(roots.calls).toEqual(["app.alert:Hello; world", "exec:Print"]);
  });

  test("executes submitForm and resetForm sequences", () => {
    const roots = makeRoots();
    runPdfJs(
      'this.submitForm("https://example.com/f"); this.resetForm()',
      roots,
    );
    expect(roots.calls).toEqual([
      "submit:https://example.com/f",
      "doc.resetForm",
    ]);
  });

  test("applies event assignments with literal values", () => {
    const roots = makeRoots();
    runPdfJs('event.value = "done"; event.rc = false;', roots);
    expect(roots.event.value).toBe("done");
    expect(roots.event.rc).toBe(false);
  });

  test("decodes object-form submitForm arguments", () => {
    const roots = makeRoots();
    runPdfJs('this.submitForm({cURL: "https://example.com/f"});', roots);
    expect(roots.doc.submitForm).toHaveBeenCalledWith({
      cURL: "https://example.com/f",
    });
  });

  test("does not execute actions inside comments", () => {
    const roots = makeRoots();
    runPdfJs("// Disabled; this.resetForm();\nthis.print();", roots);
    expect(roots.calls).toEqual(["doc.print"]);
  });

  test("runs calls after a semicolon-free comment line", () => {
    const roots = makeRoots();
    runPdfJs("// Print the form\nthis.print({bUI: true});", roots);
    expect(roots.doc.print).toHaveBeenCalledWith({ bUI: true });
  });

  test("skips concatenated string arguments instead of partial literals", () => {
    const roots = makeRoots();
    runPdfJs('this.print("https://example.com/" + "x");', roots);
    expect(roots.doc.print).not.toHaveBeenCalled();
  });

  test("decodes hex and unicode escapes in string literals", () => {
    const roots = makeRoots();
    runPdfJs(
      'app.execMenuItem("\\x50rint"); this.submitForm("https://example.com/\\u0066");',
      roots,
    );
    expect(roots.calls).toEqual(["exec:Print", "submit:https://example.com/f"]);
  });

  test("skips assignments with unsupported right-hand sides", () => {
    const roots = makeRoots();
    runPdfJs('event.value = "keep"; event.value = someCall();', roots);
    expect(roots.event.value).toBe("keep");
    runPdfJs("event.value = undefined;", roots);
    expect(roots.event.value).toBeUndefined();
  });

  test("executes newline-separated calls as separate statements", () => {
    const roots = makeRoots();
    runPdfJs("this.print()\nthis.resetForm()", roots);
    expect(roots.calls).toEqual(["doc.print", "doc.resetForm"]);
  });

  test("does not execute the body of a skipped conditional", () => {
    const roots = makeRoots();
    runPdfJs("if (false)\nthis.resetForm();", roots);
    expect(roots.doc.resetForm).not.toHaveBeenCalled();

    runPdfJs("if (true) this.print();\nthis.resetForm();", roots);
    expect(roots.doc.print).not.toHaveBeenCalled();
    expect(roots.doc.resetForm).toHaveBeenCalledTimes(1);
  });

  test("skips unsupported statements without throwing", () => {
    const roots = makeRoots();
    expect(() => runPdfJs("while(true){} someGlobal()", roots)).not.toThrow();
    expect(roots.calls).toEqual([]);
  });
});
