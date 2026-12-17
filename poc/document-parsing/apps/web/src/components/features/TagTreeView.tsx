import type { TagNode } from "../../lib/features/tagTree";
import { preview } from "../../lib/format";

interface Props {
  node: TagNode;
  hover: string | null;
  onHover: (key: string | null) => void;
  depth?: number;
}

export function TagTreeView({ node, hover, onHover, depth = 0 }: Props) {
  return (
    <li className={`fx-tag ${hover === node.key ? "active" : ""}`}>
      <span className="fx-tag-row" onMouseEnter={() => node.box && onHover(node.key)} onMouseLeave={() => onHover(null)}>
        <span className={`fx-role fx-role-${node.role.replace(/\d/, "")}`}>{node.role}</span>
        {node.text && <span className="fx-tag-text">{preview(node.text, 70)}</span>}
        {node.warn && <span className="fx-tag-warn">{node.warn}</span>}
      </span>
      {node.children.length > 0 && depth < 8 && (
        <ul>
          {node.children.map((c) => (
            <TagTreeView key={c.key} node={c} hover={hover} onHover={onHover} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function findNode(node: TagNode, key: string | null): TagNode | null {
  if (!key) return null;
  if (node.key === key) return node;
  for (const c of node.children) {
    const hit = findNode(c, key);
    if (hit) return hit;
  }
  return null;
}
