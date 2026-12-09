import React from "react";

interface SubcategoryHeaderProps {
  label: string;
  mt?: string | number;
  mb?: string | number;
}

/** The heading over a group of tools in a tool list, e.g. "Signing". */
export const SubcategoryHeader: React.FC<SubcategoryHeaderProps> = ({
  label,
  mt = 0,
  mb = 0,
}) => (
  <div
    style={{
      marginTop: mt,
      marginBottom: mb,
      padding: "0.25rem 0 0.35rem 0.5rem",
      fontSize: "0.68rem",
      fontWeight: 600,
      textTransform: "uppercase",
      letterSpacing: "0.06em",
      color: "var(--c-text-subtle)",
    }}
  >
    {label}
  </div>
);

export default SubcategoryHeader;
