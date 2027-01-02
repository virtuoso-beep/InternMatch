import { useEffect, useRef, useState } from "react";
import { History, Upload } from "lucide-react";
import { Button, Modal } from "./ui";
import { useSessionUser } from "./SessionGuard";
import { ExcelImportWorkspace, type ImportModule } from "./ExcelImportWorkspace";
import { StudentImport } from "./StudentImport";
import { QuickImport } from "./QuickImport";
import { AppLink } from "./ds";
import { MoreMenu } from "./MoreMenu";

export function ExcelImportButton({
  module,
  onImported,
}: {
  module: ImportModule;
  onImported: () => void;
}) {
  const user = useSessionUser();
  const [open, setOpen] = useState(false);
  const callback = useRef(onImported);
  callback.current = onImported;
  useEffect(() => {
    const refresh = () => callback.current();
    const storage = (event: StorageEvent) => {
      if (event.key === "internmatch:records-imported") refresh();
    };
    window.addEventListener("internmatch:records-imported", refresh);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("internmatch:records-imported", refresh);
      window.removeEventListener("storage", storage);
    };
  }, []);
  if (user.role !== "coordinator" && !(user.role === "admin" && module === "student")) return null;
  const title = module === "student" ? "Import students" : "Import from Excel";
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Upload size={16} aria-hidden="true" />
        {module === "student" ? "Import students" : "Import Excel"}
      </Button>
      {/* Every Import button has its history next to it (one page, one tab per import type). */}
      {user.role === "coordinator" && (
        <MoreMenu>
          <AppLink
            to={`/coordinator/import-history?type=${module}`}
            className="min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm text-foreground hover:bg-muted"
          >
            <History size={16} aria-hidden="true" />
            Import history
          </AppLink>
        </MoreMenu>
      )}
      <Modal open={open} onClose={() => setOpen(false)} size="lg" title={title}>
        <section aria-label={`Import ${module} records`}>
          {module === "student" ? (
            <StudentImport />
          ) : (
            <div className="space-y-4">
              <QuickImport module={module} />
              <details className="rounded-lg border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  Map the columns yourself (for files that do not follow the template)
                </summary>
                <div className="mt-3">
                  <ExcelImportWorkspace module={module} />
                </div>
              </details>
            </div>
          )}
        </section>
      </Modal>
    </>
  );
}
