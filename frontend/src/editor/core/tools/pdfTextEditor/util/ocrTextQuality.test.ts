import { describe, expect, test } from "vitest";
import {
  ocrTextStats,
  textLooksGarbled,
} from "@editor/tools/pdfTextEditor/util/ocrTextQuality";

const repeat = (text: string, times: number) =>
  Array.from({ length: times }, () => text).join(" ");

const garbled = (text: string) => textLooksGarbled(ocrTextStats(text));

describe("telling OCR text that reads as words from text that does not", () => {
  test("trusts plain prose", () => {
    expect(
      garbled(
        repeat(
          "This report summarises how the regional teams performed during the third quarter, and it is set out by region.",
          6,
        ),
      ),
    ).toBe(false);
  });

  test("trusts prose in French", () => {
    expect(
      garbled(
        repeat(
          "Le rapport présente les résultats des équipes pour le troisième trimestre et les actions de la revue.",
          6,
        ),
      ),
    ).toBe(false);
  });

  test("flags a page read upside down, whose words are letters in no language", () => {
    expect(
      garbled(
        repeat(
          "reqmeides yg eye pessevord stmnyaz epusoxe saul ytoddns ayy Suypeo INOYPA JOS Taatep aTueyp srauroysny S3ay YPN Supper",
          5,
        ),
      ),
    ).toBe(true);
  });

  test("flags a page read with another language's model", () => {
    expect(
      garbled(
        "HRAARSS at EFHARREMARAMAAST REL SHANABHRM AU, DEtRER. ENS MEHR, EFHARMAMASRBRRARRRT, RHRTSTAXNRD, MH CAS SRARPMANRSHtRHK, BREAAMAARMRARY, ETARARTMETFSCEMERN ADMD RR, AVEEMSREHRP, BR AASMBH, ESP AMALRES. MURA RD, ARR RAAB fo BIR AARESASSSM ANIME, ASA ARE. HER, BS. RR BAS Rie, SRRHAHS. MP. HERES SAEs FEAEA-APEMERRALMECN, THOR EMSAM AMER, Wie BMBLSMRUML, HEML, FARALMAMFR HERS RANI RS Fo BER AMARSRER. BRMASRS. BER AMES EAN AIRE Rik teM BE. AMAR BFHEAER, BHERAETA, FAMEEHMER. BRR PRES, RRA SMR AML MRA ARIA. AH EAL, TESS SEHR ANTEMERSREA ES, MUA TESSANARA. RABSQWANBANTSNAR, THEA.",
      ),
    ).toBe(true);
  });

  test("flags a page too blurred to read, where most words come out as fragments", () => {
    expect(
      garbled(
        repeat("Qe ur ae il vf Tl ns re: th oe 2 rt ma Wy Pe ot Ue ha", 4),
      ),
    ).toBe(true);
  });

  test("trusts a receipt of names, codes, prices and addresses", () => {
    expect(
      garbled(
        repeat(
          "Invoice 3907 Ref A7 Qty 2 Price $432.42 Total $2,627.22 Mr Smith SW1Y 6QT London paid 3rd June ops@example.com Order 19DB07D",
          5,
        ),
      ),
    ).toBe(false);
  });

  test("leaves Chinese text to its own model", () => {
    expect(garbled(repeat("人人生而自由，在尊严和权利上一律平等。", 40))).toBe(
      false,
    );
  });

  test("leaves a short page alone, as a few words say too little", () => {
    expect(garbled("reqmeides yg eye pessevord stmnyaz")).toBe(false);
  });
});
