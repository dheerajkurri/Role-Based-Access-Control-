import { useDeletions } from "./deletions";

export default function DeleteBadge({ view }) {
  const { pending } = useDeletions(view);
  if (!pending) return null;
  return <span className="badge bad" style={{ marginLeft: "auto" }}>{pending} new</span>;
}