import { hasFacts, normalizeFacts } from "../../lib/facts";
import { Empty } from "../common/Feedback";
import { AttachmentsSection, HiddenTextSection, LinksSection, MetadataSection, OutlineSection, SignaturesSection } from "./FactsSections";
import type { TabProps } from "./tabTypes";

export function FactsTab({ doc, onJump }: TabProps) {
  if (!hasFacts(doc.facts)) return <Empty>This engine does not report PDF facts. Run fast or auto to read them.</Empty>;
  const facts = normalizeFacts(doc.facts);
  return (
    <div className="tab-body">
      <HiddenTextSection items={facts.hiddenText} onJump={onJump} />
      <MetadataSection facts={facts} />
      <OutlineSection items={facts.outline} onJump={onJump} />
      <AttachmentsSection items={facts.attachments} />
      <SignaturesSection sig={facts.signatures} />
      <LinksSection facts={facts} onJump={onJump} />
    </div>
  );
}
