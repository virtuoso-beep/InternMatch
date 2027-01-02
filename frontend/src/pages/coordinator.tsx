import { LoadingBlock } from "@/components/im/ds";
import { useEffect, useState, lazy, Suspense } from "react";
import { PageHeader } from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
const FinalPlacementList = lazy(() =>
  import("@/components/im/FinalPlacementList").then((m) => ({ default: m.FinalPlacementList })),
);
const DeanApprovals = lazy(() =>
  import("@/components/im/DeanApprovals").then((m) => ({ default: m.DeanApprovals })),
);
// Administration screens reuse the admin pages; reached from the coordinator dashboard, not the sidebar.
const AdminSection = lazy(() => import("@/pages/admin").then((m) => ({ default: m.AdminSection })));
const CoordinatorPlaceProposals = lazy(() =>
  import("@/components/im/PlaceProposals").then((m) => ({ default: m.CoordinatorPlaceProposals })),
);
const CoordinatorStudents = lazy(() =>
  import("@/components/im/CoordinatorRecords").then((m) => ({ default: m.CoordinatorStudents })),
);
const CoordinatorRecommendations = lazy(() =>
  import("@/components/im/RecommendationsPage").then((m) => ({
    default: m.RecommendationsPage,
  })),
);
const ChatWorkspace = lazy(() =>
  import("@/components/im/ChatWorkspace").then((m) => ({ default: m.ChatWorkspace })),
);
const NotificationList = lazy(() =>
  import("@/components/im/NotificationList").then((m) => ({ default: m.NotificationList })),
);
const AllocationWorkspace = lazy(() =>
  import("@/components/im/AllocationWorkspace").then((m) => ({ default: m.AllocationWorkspace })),
);
const CoordinatorAnalytics = lazy(() =>
  import("@/components/im/CoordinatorAnalytics").then((m) => ({ default: m.CoordinatorAnalytics })),
);
const AiMatchingModel = lazy(() =>
  import("@/components/im/AiMatchingModel").then((m) => ({ default: m.AiMatchingModel })),
);
const MoaWorkspace = lazy(() =>
  import("@/components/im/MoaWorkspace").then((m) => ({ default: m.MoaWorkspace })),
);
const CoordinatorDashboard = lazy(() =>
  import("@/components/im/CoordinatorDashboard").then((m) => ({ default: m.CoordinatorDashboard })),
);
const InternshipProgress = lazy(() =>
  import("@/components/im/InternshipProgress").then((m) => ({ default: m.InternshipProgress })),
);
const CoordinatorEvaluations = lazy(() =>
  import("@/components/im/CoordinatorEvaluations").then((m) => ({
    default: m.CoordinatorEvaluations,
  })),
);
const ProgramMonitoringSettings = lazy(() =>
  import("@/components/im/ProgramMonitoringSettings").then((m) => ({
    default: m.ProgramMonitoringSettings,
  })),
);
const OpportunityWorkspace = lazy(() =>
  import("@/components/im/OpportunityWorkspace").then((m) => ({ default: m.OpportunityWorkspace })),
);
const RequirementWorkspace = lazy(() =>
  import("@/components/im/RequirementWorkspace").then((m) => ({ default: m.RequirementWorkspace })),
);
const HostWorkspace = lazy(() =>
  import("@/components/im/HostWorkspace").then((m) => ({ default: m.HostWorkspace })),
);
const AccessibilityMap = lazy(() =>
  import("@/components/im/AccessibilityMap").then((m) => ({ default: m.AccessibilityMap })),
);
const SettingsHome = lazy(() =>
  import("@/components/im/SettingsHome").then((m) => ({ default: m.SettingsHome })),
);
const ProfileEditor = lazy(() =>
  import("@/components/im/ProfileEditor").then((m) => ({ default: m.ProfileEditor })),
);
const ImportHistoryPage = lazy(() =>
  import("@/components/im/ImportHistory").then((m) => ({ default: m.ImportHistoryPage })),
);

function CoordinatorSectionBody({ section }: { section: string }) {
  const [importRevision, setImportRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setImportRevision((value) => value + 1);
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
  switch (section) {
    case "dean-approvals":
      return <DeanApprovals />;
    case "placement-list":
      return <FinalPlacementList />;
    case "inbox":
      return <ChatWorkspace />;
    case "notifications":
      return <NotificationList />;
    case "moa":
      return <MoaWorkspace />;
    case "profile":
      return <ProfileEditor role="coordinator" />;
    case "":
      return <CoordinatorDashboard key={importRevision} />;
    case "recommendations":
      return <CoordinatorRecommendations />;
    case "approvals":
      return (
        <>
          <AllocationWorkspace
            key={importRevision}
            studentProposals={
              // Its own boundary: while this part loads, the rest of the page stays visible.
              <Suspense fallback={null}>
                <CoordinatorPlaceProposals />
              </Suspense>
            }
          />
        </>
      );
    case "students":
      return <CoordinatorStudents />;
    case "import-history":
      return <ImportHistoryPage />;
    case "opportunities":
      return <OpportunityWorkspace />;
    case "hosts":
      return <HostWorkspace />;
    case "progress":
      return <InternshipProgress key={`progress-${importRevision}`} />;
    case "requirements":
      return <RequirementWorkspace />;
    case "evaluations":
      return <CoordinatorEvaluations key="evaluations" />;
    case "monitoring-settings":
      return <ProgramMonitoringSettings />;
    case "analytics":
      return <CoordinatorAnalytics />;
    case "ai-model":
      return <AiMatchingModel />;
    case "map":
      return (
        <>
          <PageHeader title="Map" subtitle="Where your companies are." />
          <AccessibilityMap key={importRevision} />
        </>
      );
    case "all-settings":
      return <SettingsHome />;
    case "users":
    case "roles":
    case "student-import":
    case "programs":
    case "terms":
    case "chat-settings":
    case "backup":
    case "settings":
      return <AdminSection section={section} />;
    default:
      return <PageHeader title="Not found" subtitle="This coordinator page does not exist." />;
  }
}

export function CoordinatorSection(props: { section: string }) {
  return (
    <Suspense fallback={<LoadingBlock label="Loading…" />}>
      <CoordinatorSectionBody {...props} />
    </Suspense>
  );
}
