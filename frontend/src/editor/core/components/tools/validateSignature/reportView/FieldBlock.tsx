import React from "react";
import "@editor/components/tools/validateSignature/reportView/styles.css";

/** One label and value row. Belongs in a `<dl className="field-list">`. */
const FieldBlock = (label: string, value: React.ReactNode) => {
  const displayValue =
    value === null || value === undefined || value === "" ? "-" : value;

  return (
    <div className="field-row" key={label}>
      <dt className="field-label">{label}</dt>
      <dd className="field-value">{displayValue}</dd>
    </div>
  );
};

export default FieldBlock;
