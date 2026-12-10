import { MessageSquarePlus } from "lucide-react";
import { useCallback } from "react";

import { useStore } from "../../store";

export function NewThreadButton({ projectId }: { projectId: string }) {
  const openNewThread = useStore((s) => s.openNewThread);
  const handleClick = useCallback(() => openNewThread({ projectId }), [openNewThread, projectId]);
  return (
    <button type="button" className="btn-secondary" onClick={handleClick}>
      <MessageSquarePlus size={16} />
      New thread
    </button>
  );
}
