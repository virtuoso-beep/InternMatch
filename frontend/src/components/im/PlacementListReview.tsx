import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { listApi, api, mutate } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  FilterTabs,
  FormField,
  FormModal,
  ListPager,
  Modal,
  PageHeader,
  Pill,
} from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { VersionHistory } from "./FinalPlacementList";
import {
  LIST_TONE,
  fileUrl,
  slipUrl,
  when,
  type BatchState,
  type ListVersion,
} from "./placementListShared";

type Page = {
  data: (ListVersion & { program_id: number; academic_term_id: number })[];
  last_page: number;
  total: number;
  counts: { pending: number; history: number };
};

/**
 * Dean: final placement lists waiting for approval, and decided ones (history). Open one to preview the PDF,
 * download the file, read the coordinator's notes and the version history, then approve or return it with remarks.
 * Admin: the same lists, view only.
 */
export function PlacementListReview() {
  const user = useSessionUser();
  const [tab, setTab] = useState("pending");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState<Page["data"][number] | null>(null);
  useEffect(() => {
    let active = true;
    listApi<Page>(`/placement-lists?tab=${tab}&page=${page}`)
      .then((r) => active && setData(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [tab, page, revision]);
  return (
    <>
      <PageHeader
        title="Final Placement Lists"
        subtitle={
          user.role === "dean"
            ? "Final placement lists the coordinators submitted. Approve them, or return them with remarks."
            : "Final placement lists of every program (view only)."
        }
      />
      <div className="mb-3">
        <FilterTabs
          label="Show lists"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
          options={[
            ["pending", "Pending Approvals", data?.counts.pending ?? 0],
            ["history", "History", data?.counts.history ?? 0],
          ]}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading…</p>}
      {data && data.data.length === 0 && (
        <Card className="py-10 text-center text-sm text-muted-foreground">
          {tab === "pending" ? "No list is waiting for approval." : "No decided lists yet."}
        </Card>
      )}
      {data && data.data.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Program</th>
                  <th className="px-4 py-2 font-medium">Batch</th>
                  <th className="px-4 py-2 font-medium">Version</th>
                  <th className="px-4 py-2 font-medium">Submitted by</th>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.data.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="px-4 py-2 font-medium">{r.program}</td>
                    <td className="px-4 py-2">{r.batch}</td>
                    <td className="px-4 py-2">Version {r.version}</td>
                    <td className="px-4 py-2">{r.submitted_by}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{when(r.submitted_at)}</td>
                    <td className="px-4 py-2">
                      <Pill tone={LIST_TONE[r.status]}>{r.status_label}</Pill>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => setOpen(r)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border px-4 py-2">
            <ListPager
              page={page}
              lastPage={data.last_page}
              total={data.total}
              perPage={10}
              noun="lists"
              onPage={setPage}
            />
          </div>
        </Card>
      )}
      {open && (
        <ListDetail
          item={open}
          onClose={() => setOpen(null)}
          onDecided={() => {
            setOpen(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function ListDetail({
  item,
  onClose,
  onDecided,
}: {
  item: Page["data"][number];
  onClose: () => void;
  onDecided: () => void;
}) {
  const [history, setHistory] = useState<BatchState | null>(null);
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    let active = true;
    api<BatchState>(
      `/placement-lists/batch?program_id=${item.program_id}&academic_term_id=${item.academic_term_id}`,
    )
      .then((r) => active && setHistory(r))
      .catch(() => active && setHistory(null));
    return () => {
      active = false;
    };
  }, [item.program_id, item.academic_term_id]);
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`${item.program} · ${item.batch} · Version ${item.version}`}
      description={`Submitted by ${item.submitted_by} on ${when(item.submitted_at)}`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={LIST_TONE[item.status]}>{item.status_label}</Pill>
          {item.reviewed_at && (
            <span className="text-sm text-muted-foreground">
              {item.status === "approved" ? "Approved" : "Returned"} by {item.reviewed_by} on{" "}
              {when(item.reviewed_at)}
            </span>
          )}
          {item.status === "approved" && (
            <a
              href={slipUrl(item.id)}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-medium text-primary hover:underline"
            >
              Approval slip (PDF)
            </a>
          )}
        </div>
        {item.is_pdf ? (
          <iframe
            title={`Preview of ${item.file_name}`}
            src={fileUrl(item.id)}
            className="h-[28rem] w-full rounded-lg border border-border"
          />
        ) : (
          <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
            {item.file_name}: Word and Excel files cannot be previewed here. Download the file to
            read it.
          </p>
        )}
        <a
          href={fileUrl(item.id, true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
        >
          <Download size={15} aria-hidden="true" />
          Download {item.file_name}
        </a>
        <div>
          <p className="text-sm font-semibold">Coordinator's notes</p>
          <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">
            {item.coordinator_notes ?? "No notes."}
          </p>
        </div>
        {item.dean_remarks && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
            Dean's remarks: {item.dean_remarks}
          </p>
        )}
        <div>
          <p className="mb-2 text-sm font-semibold">Version history</p>
          {history ? (
            <VersionHistory versions={history.versions} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </div>
        {item.can_review && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <ConfirmButton
              variant="primary"
              title="Approve this final placement list?"
              description={`${item.program}, ${item.batch}, version ${item.version}. The list is locked and the coordinators can start the deployment.`}
              confirmLabel="Approve"
              success="Final placement list approved"
              onConfirm={() => mutate(`/placement-lists/${item.id}/approve`, {})}
              onDone={onDecided}
            >
              Approve
            </ConfirmButton>
            <Button variant="outline" onClick={() => setReturning(true)}>
              Return for Revision
            </Button>
          </div>
        )}
      </div>
      {returning && (
        <ReturnForm id={item.id} onClose={() => setReturning(false)} onDone={onDecided} />
      )}
    </Modal>
  );
}

function ReturnForm({
  id,
  onClose,
  onDone,
}: {
  id: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Return for Revision"
      description="The coordinators see your remarks and submit a corrected version."
      submitLabel="Return for Revision"
      busy={busy}
      error={error}
      submitDisabled={remarks.trim().length < 3}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placement-lists/${id}/return`, { remarks: remarks.trim() });
          toast.success("Returned for revision");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not return the list."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="Remarks" required helper="What the coordinators need to change.">
        <textarea
          rows={4}
          maxLength={2000}
          className={inputClass}
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
        />
      </FormField>
    </FormModal>
  );
}
