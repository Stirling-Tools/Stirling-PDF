import { useRef, useState, type DragEvent } from "react";

interface Props {
  onFile: (file: File) => void;
  current: string | null;
}

function firstPdf(files: FileList | null): File | null {
  const f = files?.[0];
  return f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) ? f : null;
}

export function UploadDrop({ onFile, current }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rejected, setRejected] = useState(false);

  const take = (files: FileList | null) => {
    const f = firstPdf(files);
    setRejected(!f);
    if (f) onFile(f);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };

  return (
    <div
      className={`dropzone ${over ? "over" : ""} ${current ? "selected" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      onClick={() => input.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && input.current?.click()}
    >
      <strong>Upload your own PDF</strong>
      <span className="muted">{current ? current : "Drop a PDF here or click to choose"}</span>
      {rejected && <span className="danger-text">That is not a PDF</span>}
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => take(e.target.files)} />
    </div>
  );
}
