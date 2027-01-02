import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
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
import { PlacementListTables } from "./PlacementListTables";
import {
  LIST_TONE,
  changeSummary,
  fileUrl,
  slipUrl,
  when,
  type BatchState,
  type ListChange,
  type ListStudent,
  type ListVersion,
  type NotReady,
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
        title={user.role === "dean" ? "Final lists" : "Final Placement Lists"}
        subtitle={
          user.role === "dean"
            ? "Students and their companies, sent by the coordinators. Approve a list, or return it with remarks."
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
                    <td className="px-4 py-2">
                      <div>
                        Version {r.version}
                        <span className="block text-xs text-muted-foreground">
                          {r.changes?.length
                            ? changeSummary(r.changes)
                            : r.finished
                              ? "For records"
                              : r.student_count !== null &&
                                `${r.student_count} ${r.student_count === 1 ? "student" : "students"}`}
                        </span>
                      </div>
                    </td>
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

type Detail = {
  students: ListStudent[] | null;
  changes: ListChange[];
  not_ready: NotReady | null;
};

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
  const [rows, setRows] = useState<Detail | null>(null);
  const [failed, setFailed] = useState("");
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    let active = true;
    api<Detail>(`/placement-lists/${item.id}/students`)
      .then((r) => active && setRows(r))
      .catch((e: Error) => active && setFailed(e.message));
    return () => {
      active = false;
    };
  }, [item.id]);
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
        {item.finished && <p className="text-sm">For records: internship already finished.</p>}
        {failed && <p role="alert">{failed}</p>}
        {!rows && !failed && <p role="status">Loading…</p>}
        {rows?.students && (
          <PlacementListTables
            students={rows.students}
            changes={rows.changes}
            notReady={rows.not_ready}
            perPage={8}
          />
        )}
        {rows && !rows.students && item.is_pdf && (
          <iframe
            title={`Preview of ${item.file_name}`}
            src={fileUrl(item.id)}
            className="h-[28rem] w-full rounded-lg border border-border"
          />
        )}
        <a
          href={fileUrl(item.id, !item.is_pdf)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <FileText size={15} aria-hidden="true" />
          {item.is_pdf ? "Open the list (PDF)" : `Download ${item.file_name}`}
        </a>
        {item.coordinator_notes && (
          <p className="text-sm whitespace-pre-wrap">
            Note from {item.submitted_by}: {item.coordinator_notes}
          </p>
        )}
        {item.dean_remarks && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
            Dean's remarks: {item.dean_remarks}
          </p>
        )}
        {history && history.versions.length > 1 && (
          <div>
            <p className="mb-2 text-sm font-semibold">All lists sent</p>
            <VersionHistory versions={history.versions} />
          </div>
        )}
        {item.can_review && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <ConfirmButton
              variant="primary"
              title={
                item.changes?.length
                  ? "Approve these changes?"
                  : "Approve this final placement list?"
              }
              description={`${item.program}, ${item.batch}, version ${item.version}. ${
                item.finished
                  ? "The internship is finished, so this is for records. Your approval carries today's date."
                  : item.changes?.length
                    ? "The changed students can then start."
                    : "The students on the list can then start."
              }`}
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
