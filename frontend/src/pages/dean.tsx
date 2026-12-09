import { LoadingBlock } from "@/components/im/ds";
import { lazy, Suspense } from "react";
import { PageHeader } from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
const PlacementListReview = lazy(() =>
  import("@/components/im/PlacementListReview").then((m) => ({ default: m.PlacementListReview })),
);
const DeanApprovals = lazy(() =>
  import("@/components/im/DeanApprovals").then((m) => ({ default: m.DeanApprovals })),
);
const DeanEndorsements = lazy(() =>
  import("@/components/im/EndorsementWorkspace").then((m) => ({ default: m.DeanEndorsements })),
);
const NotificationList = lazy(() =>
  import("@/components/im/NotificationList").then((m) => ({ default: m.NotificationList })),
);
const ChatWorkspace = lazy(() =>
  import("@/components/im/ChatWorkspace").then((m) => ({ default: m.ChatWorkspace })),
);
const DeanDashboard = lazy(() =>
  import("@/components/im/DeanDashboard").then((m) => ({ default: m.DeanDashboard })),
);
const ProfileEditor = lazy(() =>
  import("@/components/im/ProfileEditor").then((m) => ({ default: m.ProfileEditor })),
);
const ReportWorkspace = lazy(() =>
  import("@/components/im/ReportWorkspace").then((m) => ({ default: m.ReportWorkspace })),
);
const ProgramAnalytics = lazy(() =>
  import("@/components/im/ProgramAnalytics").then((m) => ({ default: m.ProgramAnalytics })),
);
const AuditLog = lazy(() =>
  import("@/components/im/AuditLog").then((m) => ({ default: m.AuditLog })),
);

function DeanSectionBody({ section }: { section: string }) {
  switch (section) {
    case "approvals":
      return <DeanApprovals />;
    case "placement-lists":
      return <PlacementListReview />;
    case "inbox":
      return <ChatWorkspace />;
    case "notifications":
      return <NotificationList />;
    case "profile":
      return <ProfileEditor role="dean" />;
    case "":
      return <DeanDashboard />;
    case "hosts":
      return (
        <>
          <ProgramAnalytics section={section} />
          <DeanEndorsements />
        </>
      );
    case "performance":
    case "equity":
    case "analytics":
      return <ProgramAnalytics section={section} />;
    case "accreditation":
      return (
        <ReportWorkspace
          key="accreditation"
          title="Accreditation reports"
          presentation="accreditation"
        />
      );
    case "export":
      return <ReportWorkspace key="export" title="Export data" presentation="export" />;
    case "audit":
      return <AuditLog />;
    default:
      return <PageHeader title="Not found" subtitle="This dean page does not exist." />;
  }
}

export function DeanSection(props: { section: string }) {
  return (
    <Suspense fallback={<LoadingBlock label="Loading…" />}>
      <DeanSectionBody {...props} />
    </Suspense>
  );
}
