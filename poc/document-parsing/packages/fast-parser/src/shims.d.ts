// The modern pdf.js build ships no types; it has the same API as the legacy build.
declare module 'pdfjs-dist/build/pdf.mjs' {
  export * from 'pdfjs-dist/legacy/build/pdf.mjs';
}
