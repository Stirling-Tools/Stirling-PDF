import { useState } from "react";
import type { FeatureInfo } from "../../lib/features/registry";
import type { FeatureCapability, Sample } from "../../types";
import { Segmented } from "../common/Segmented";
import { FeatureFrame } from "./FeatureFrame";
import { PrefillPanel } from "./PrefillPanel";
import { RedactPanel } from "./RedactPanel";

export function RedactDemo({ info, samples, redact, fill }: { info: FeatureInfo; samples: Sample[]; redact: FeatureCapability; fill: FeatureCapability }) {
  const [tab, setTab] = useState<"redact" | "fill">("redact");
  return (
    <FeatureFrame info={info} controls={<Segmented label="Task" value={tab} onChange={setTab} options={[{ id: "redact", label: "Redact" }, { id: "fill", label: "Pre-fill a form" }]} />}>
      {tab === "redact" ? <RedactPanel samples={samples} cap={redact} /> : <PrefillPanel cap={fill} />}
    </FeatureFrame>
  );
}
