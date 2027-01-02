import { LoadingBlock } from "@/components/im/ds";
import { Check, Minus } from "lucide-react";
import { Fragment, useState, lazy, Suspense } from "react";
import { useSimpleLook } from "@/components/im/look";
import { pageRows } from "@/lib/smallScreen";
import {
  Button,
  downloadText,
  Card,
  CardTitle,
  ListPager,
  ListToolbar,
  PageHeader,
  Pill,
  Row,
  Table,
} from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
const AdminTerms = lazy(() =>
  import("@/components/im/AdminWorkspace").then((m) => ({ default: m.AdminTerms })),
);
const AdminSettings = lazy(() =>
  import("@/components/im/AdminWorkspace").then((m) => ({ default: m.AdminSettings })),
);
const AdminOverview = lazy(() =>
  import("@/components/im/AdminOverview").then((m) => ({ default: m.AdminOverview })),
);
const ExcelImportWorkspace = lazy(() =>
  import("@/components/im/ExcelImportWorkspace").then((m) => ({ default: m.ExcelImportWorkspace })),
);
const ImportHistory = lazy(() =>
  import("@/components/im/ImportHistory").then((m) => ({ default: m.ImportHistory })),
);
const BackupHistory = lazy(() =>
  import("@/components/im/BackupHistory").then((m) => ({ default: m.BackupHistory })),
);
const NotificationList = lazy(() =>
  import("@/components/im/NotificationList").then((m) => ({ default: m.NotificationList })),
);
const ChatSettings = lazy(() =>
  import("@/components/im/ChatWorkspace").then((m) => ({ default: m.ChatSettings })),
);
const PlacementListReview = lazy(() =>
  import("@/components/im/PlacementListReview").then((m) => ({ default: m.PlacementListReview })),
);
const MoaWorkspace = lazy(() =>
  import("@/components/im/MoaWorkspace").then((m) => ({ default: m.MoaWorkspace })),
);
const ProgramMonitoringSettings = lazy(() =>
  import("@/components/im/ProgramMonitoringSettings").then((m) => ({
    default: m.ProgramMonitoringSettings,
  })),
);
const ProgramRegistry = lazy(() =>
  import("@/components/im/ProgramRegistry").then((m) => ({ default: m.ProgramRegistry })),
);
const AuditLog = lazy(() =>
  import("@/components/im/AuditLog").then((m) => ({ default: m.AuditLog })),
);
const OpportunityWorkspace = lazy(() =>
  import("@/components/im/OpportunityWorkspace").then((m) => ({ default: m.OpportunityWorkspace })),
);
const HostWorkspace = lazy(() =>
  import("@/components/im/HostWorkspace").then((m) => ({ default: m.HostWorkspace })),
);
const AccountRegistry = lazy(() =>
  import("@/components/im/AccountRegistry").then((m) => ({ default: m.AccountRegistry })),
);
const ProfileEditor = lazy(() =>
  import("@/components/im/ProfileEditor").then((m) => ({ default: m.ProfileEditor })),
);

function AdminSectionBody({ section }: { section: string }) {
  switch (section) {
    case "chat-settings":
      return <ChatSettings />;
    case "notifications":
      return <NotificationList />;
    case "monitoring-settings":
      return <ProgramMonitoringSettings />;
    case "profile":
      return <ProfileEditor role="admin" />;
    case "":
      return <AdminOverview />;
    case "students":
      return <AccountRegistry studentsOnly />;
    case "student-import":
      return <StudentImportPage />;
    case "terms":
      return <AdminTerms />;
    case "settings":
      return <AdminSettings />;
    case "users":
      return <AccountRegistry />;
    case "roles":
      return <Roles />;
    case "opportunities":
      return <OpportunityWorkspace />;
    case "hosts":
      return <HostWorkspace />;
    case "programs":
      return <Programs />;
    case "moa":
      return <MoaWorkspace />;
    case "placement-lists":
      return <PlacementListReview />;
    case "audit":
      return <AuditLog />;
    case "backup":
      return <Backup />;
    default:
      return <PageHeader title="Not found" subtitle="This admin page does not exist." />;
  }
}

function Roles() {
  const simple = useSimpleLook();
  const [search, setSearch] = useState("");
  const roles = ["Student", "Coordinator", "Supervisor", "Dean", "Admin"];
  const permissions: [string, string, string[]][] = [
    ["Manage own profile", "Only the signed-in account.", roles],
    ["Manage own competencies", "Student’s own competency records.", ["Student"]],
    ["Submit own requirements", "Student’s own enrollment records.", ["Student"]],
    ["View own placement", "Student’s own placement.", ["Student"]],
    [
      "View program records",
      "Assigned programs; Dean access is limited to permitted summaries and approved reports.",
      ["Coordinator", "Dean"],
    ],
    [
      "Decide placements",
      "Coordinator’s assigned programs; capacity, Memorandum of Agreement and readiness checks apply.",
      ["Coordinator"],
    ],
    ["Review requirements", "Coordinator’s assigned programs.", ["Coordinator"]],
    [
      "View reports",
      "Assigned programs; Dean sees coordinator-approved snapshots only.",
      ["Coordinator", "Dean"],
    ],
    ["View audit trail", "Authorized system or program scope.", ["Coordinator", "Dean", "Admin"]],
    [
      "Manage hosts",
      "Coordinator program scope or administrator registry access.",
      ["Coordinator", "Admin"],
    ],
    ["Manage assigned host", "Only assigned host establishments.", ["Supervisor"]],
    ["Monitor assigned interns", "Only assigned placements.", ["Supervisor"]],
    ["Submit evaluations", "Assigned internships and configured rubrics.", ["Supervisor"]],
    [
      "Manage accounts",
      "Account administration does not grant placement approval; only an administrator can create or change administrator accounts.",
      ["Coordinator", "Admin"],
    ],
    [
      "Manage academic records",
      "Programs and terms; coordinators are limited to their assigned programs for program records.",
      ["Coordinator", "Admin"],
    ],
    [
      "Manage system",
      "System configuration and backups; no access to conversation content.",
      ["Coordinator", "Admin"],
    ],
  ];
  const visible = permissions.filter(([name, scope]) =>
    `${name} ${scope}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  if (simple) return <SimpleRoles permissions={permissions} />;
  return (
    <>
      <PageHeader
        title="Roles & permissions"
        subtitle="Role capabilities and record-level restrictions. This is a read-only reference; account roles are managed in User Accounts."
      />
      <div className="mb-5 flex flex-wrap gap-3">
        <label className="text-sm">
          Find permission
          <input
            type="search"
            className="ml-2 rounded border p-2"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <Button variant="outline" onClick={() => setSearch("")}>
          Clear search
        </Button>
      </div>
      <Card>
        <p className="mb-4 text-sm text-muted-foreground">
          Administrators cannot approve placements or submit supervisor evaluations. Each allowed
          capability remains subject to server-side policies and assignments.
        </p>
        <Table head={["Permission / scope", ...roles]}>
          {visible.map(([name, scope, allowed]) => (
            <Row key={name}>
              <td>
                <p className="font-semibold">{name}</p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">{scope}</p>
              </td>
              {roles.map((role) => (
                <td key={role}>
                  <Pill tone={allowed.includes(role) ? "success" : "muted"}>
                    {allowed.includes(role) ? "Allowed" : "Not granted"}
                  </Pill>
                </td>
              ))}
            </Row>
          ))}
        </Table>
        {!visible.length && <p>No permissions match your search.</p>}
      </Card>
    </>
  );
}
/** The coordinator's view: one question per line, checked for each role. */
function SimpleRoles({ permissions }: { permissions: [string, string, string[]][] }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const found = permissions.filter(([name, scope]) =>
    `${name} ${scope}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const columns = ["Student", "Coordinator", "Admin", "Supervisor", "Dean"];
  return (
    <>
      <PageHeader title="Roles and permissions" subtitle="What each role can do." />
      <ListToolbar
        search={{
          value: search,
          onChange: (value) => {
            setSearch(value);
            setPage(1);
          },
          placeholder: "Search by what a person can do",
        }}
      />
      <Card>
        {found.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing matches your search.</p>
        ) : (
          <Table head={["Can they…", ...columns]}>
            {pageRows(found, page, 20).map(([name, scope, allowed]) => (
              <Row key={name}>
                <td>
                  <div>
                    <span className="font-semibold">{name}</span>
                    <span className="block max-w-md text-xs text-muted-foreground">{scope}</span>
                  </div>
                </td>
                {columns.map((role) => (
                  <td key={role}>
                    {allowed.includes(role) ? (
                      <Check size={19} aria-hidden="true" className="text-success" />
                    ) : (
                      <Minus size={19} aria-hidden="true" className="text-muted-foreground/50" />
                    )}
                    <span className="sr-only">{allowed.includes(role) ? "Yes" : "No"}</span>
                  </td>
                ))}
              </Row>
            ))}
          </Table>
        )}
      </Card>
      <ListPager
        page={page}
        lastPage={1}
        total={found.length}
        perPage={20}
        noun="permissions"
        onPage={setPage}
      />
      <p className="mt-3 text-sm text-muted-foreground">
        Read only. Change a person's role in User Accounts.
      </p>
    </>
  );
}
function Programs() {
  return <ProgramRegistry />;
}

function Backup() {
  const checklist = `InternMatch backup and recovery checklist

This checklist is guidance, not a backup or verification record.

1. Confirm the deployment, database, backup destination, retention and recovery targets with the system operator.
2. Back up the database and all uploaded documents, including private files. Use deploy/recovery.py backup; it includes both private and public document directories.
3. Retain the application version and securely preserve the encryption key and required configuration with restricted access.
4. Record the timestamp, artifact sizes, checksums and backup result. Confirm that both database and document archives are readable.
5. Restore into an isolated environment first. Check account sign-in, program assignments, placements, hours, evaluations, reports and private document downloads.
6. Record recovery duration and verification results before accepting the restore point.

Local backup history is connected to this screen. Scheduling runs through Windows Task Scheduler. Administrators restore a tested backup from this page; the restore can be undone for 7 days.
`;
  return (
    <>
      <PageHeader
        title="Backup & recovery"
        subtitle="Test a backup, then restore it when needed."
      />
      <BackupHistory />
      <div className="mt-5">
        <Card>
          <CardTitle>Keep a copy somewhere else</CardTitle>
          <p className="my-3 text-sm">
            Backups are stored on the same computer as the system. Copy them to another drive
            regularly: they do not protect against loss of this computer. The system settings (.env)
            are not in the backups and must be kept separately.
          </p>
          <Button
            variant="outline"
            onClick={() => downloadText("internmatch-recovery-checklist.txt", checklist)}
          >
            Download recovery checklist
          </Button>
        </Card>
      </div>
    </>
  );
}

function StudentImportPage() {
  const simple = useSimpleLook();
  // Each step of the coordinator's import is a card of its own.
  const Box = simple ? Fragment : Card;
  const [tab, setTab] = useState("import");
  return (
    <>
      <PageHeader
        title={simple ? "Import students" : "Student Import"}
        subtitle={
          simple
            ? "Add many students at once from an Excel file."
            : "Import student lists and provision accounts after validation"
        }
        action={
          simple && (
            <Button
              variant="outline"
              onClick={() => setTab(tab === "import" ? "history" : "import")}
            >
              {tab === "import" ? "Past imports" : "Back to import"}
            </Button>
          )
        }
      />
      <Box>
        {!simple && (
          <div role="tablist" aria-label="Student import" className="mb-5 flex border-b">
            {[
              ["import", "Import Students"],
              ["history", "Import History"],
            ].map(([key, label]) => (
              <button
                role="tab"
                key={key}
                aria-selected={tab === key}
                className={`border-b-2 px-4 py-3 text-sm ${tab === key ? "border-brand font-bold text-brand" : "border-transparent"}`}
                onClick={() => setTab(key!)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div hidden={tab !== "import"}>
          <ExcelImportWorkspace module="student" />
        </div>
        {tab === "history" && <ImportHistory module="student" />}
      </Box>
    </>
  );
}

export function AdminSection(props: { section: string }) {
  return (
    <Suspense fallback={<LoadingBlock label="Loading…" />}>
      <AdminSectionBody {...props} />
    </Suspense>
  );
}
