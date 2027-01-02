import { SYNTHETIC_ROLES } from "@/lib/synthetic";
import { cx } from "./ui";
import { Select } from "./Select";
import { useSessionUser } from "./SessionGuard";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { type useBatch, studentsIn } from "./useBatch";
import { useSemesterInBar } from "./look";

/**
 * Dashboards, laid out like the other pages: the Batch dropdown on the LEFT under the title (BatchSelect, passed
 * as PageHeader `aside`, same small style as the History term dropdown) and the "Include test data" switch on the
 * RIGHT with the other buttons (TestDataSwitch).
 */
export function BatchSelect({ state }: { state: ReturnType<typeof useBatch> }) {
  const [testData] = useIncludeSynthetic();
  const { batches, selected, setSelected, current } = state;
  const inTopBar = useSemesterInBar();
  if (inTopBar || !batches || batches.length === 0) return null;
  return (
    <div className="w-full sm:w-[25rem]">
      <Select
        aria-label="Batch"
        className="h-9 w-full rounded-lg border-0 bg-muted px-2.5 text-xs font-medium text-foreground"
        value={selected === null ? "" : String(selected)}
        onChange={(event) => setSelected(event.target.value ? Number(event.target.value) : null)}
      >
        {batches.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label_with_dates}
            {item.id === current ? " · current" : ""}
            {item.is_synthetic ? " · test data" : ""}
            {studentsIn(item, testData)
              ? ` · ${studentsIn(item, testData)} ${studentsIn(item, testData) === 1 ? "student" : "students"}`
              : " · no students yet"}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function TestDataSwitch() {
  const user = useSessionUser();
  const [testData, setTestData] = useIncludeSynthetic();
  const canSeeTestData = SYNTHETIC_ROLES.includes(user.role);
  return (
    <>
      {canSeeTestData && (
        <button
          type="button"
          role="switch"
          aria-checked={testData}
          onClick={() => setTestData(!testData)}
          title={
            testData
              ? "Test data is shown. Click to hide it."
              : "Only real data is shown. Click to include test data."
          }
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm transition-colors hover:bg-muted"
        >
          <span
            aria-hidden="true"
            className={cx(
              "relative h-4 w-7 rounded-full transition-colors duration-200",
              testData ? "bg-brand-solid" : "bg-muted-foreground/30",
            )}
          >
            <span
              className={cx(
                "absolute top-0.5 size-3 rounded-full bg-white shadow transition-[left] duration-200",
                testData ? "left-3.5" : "left-0.5",
              )}
            />
          </span>
          Include test data
        </button>
      )}
    </>
  );
}
