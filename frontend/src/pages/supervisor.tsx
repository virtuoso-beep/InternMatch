import { LoadingBlock } from "@/components/im/ds";
import { lazy, Suspense } from "react";
import { PageHeader } from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
const AssignedInterns = lazy(() =>
  import("@/components/im/AssignedInterns").then((m) => ({ default: m.AssignedInterns })),
);
const ChatWorkspace = lazy(() =>
  import("@/components/im/ChatWorkspace").then((m) => ({ default: m.ChatWorkspace })),
);
const NotificationList = lazy(() =>
  import("@/components/im/NotificationList").then((m) => ({ default: m.NotificationList })),
);
const MoaWorkspace = lazy(() =>
  import("@/components/im/MoaWorkspace").then((m) => ({ default: m.MoaWorkspace })),
);
const SupervisorDashboard = lazy(() =>
  import("@/components/im/SupervisorDashboard").then((m) => ({ default: m.SupervisorDashboard })),
);
const MonitoringWorkspace = lazy(() =>
  import("@/components/im/MonitoringWorkspace").then((m) => ({ default: m.MonitoringWorkspace })),
);
const OpportunityWorkspace = lazy(() =>
  import("@/components/im/OpportunityWorkspace").then((m) => ({ default: m.OpportunityWorkspace })),
);
const HostWorkspace = lazy(() =>
  import("@/components/im/HostWorkspace").then((m) => ({ default: m.HostWorkspace })),
);
const ProfileEditor = lazy(() =>
  import("@/components/im/ProfileEditor").then((m) => ({ default: m.ProfileEditor })),
);

function SupervisorSectionBody({ section }: { section: string }) {
  switch (section) {
    case "inbox":
      return <ChatWorkspace />;
    case "notifications":
      return <NotificationList />;
    case "profile":
      return <ProfileEditor role="supervisor" />;
    case "":
      return <SupervisorDashboard />;
    case "interns":
      return <AssignedInterns />;
    case "attendance":
      return <MonitoringWorkspace key="attendance" view="attendance" />;
    case "evaluations":
      return <MonitoringWorkspace key="evaluations" view="evaluations" />;
    case "company":
      return <HostWorkspace />;
    case "opportunities":
      return <OpportunityWorkspace />;
    case "moa":
      return <MoaWorkspace />;
    default:
      return <PageHeader title="Not found" subtitle="This supervisor page does not exist." />;
  }
}

export function SupervisorSection(props: { section: string }) {
  return (
    <Suspense fallback={<LoadingBlock label="Loading…" />}>
      <SupervisorSectionBody {...props} />
    </Suspense>
  );
}
