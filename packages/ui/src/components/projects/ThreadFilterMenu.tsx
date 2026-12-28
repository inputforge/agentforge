import { Check, ListFilter } from "lucide-react";

import { setThreadFilter, THREAD_FILTERS, useThreadFilter } from "../../hooks/useThreadFilter";
import { ActionMenu } from "../ui/ActionMenu";

export function ThreadFilterMenu() {
  const filter = useThreadFilter((s) => s.filter);
  return (
    <ActionMenu label="Filter threads" icon={ListFilter} active={filter !== "All threads"}>
      {(close) =>
        THREAD_FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            className="btn-ghost"
            aria-pressed={filter === option}
            onClick={() => {
              setThreadFilter(option);
              close();
            }}
          >
            <span className="w-4">{filter === option && <Check size={16} />}</span>
            {option}
          </button>
        ))
      }
    </ActionMenu>
  );
}
