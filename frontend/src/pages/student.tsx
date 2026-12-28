import { LoadingBlock } from "@/components/im/ds";
import { lazy, Suspense } from "react";
import { PageHeader } from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
const StudentInCampusTraining = lazy(() =>
  import("@/components/im/InCampusTraining").then((m) => ({ default: m.StudentInCampusTraining })),
);
const StudentPlaceProposals = lazy(() =>
  import("@/components/im/PlaceProposals").then((m) => ({ default: m.StudentPlaceProposals })),
);
const ChatWorkspace = lazy(() =>
  import("@/components/im/ChatWorkspace").then((m) => ({ default: m.ChatWorkspace })),
);
const AccessibilityMap = lazy(() =>
  import("@/components/im/AccessibilityMap").then((m) => ({ default: m.AccessibilityMap })),
);
const ProfileEditor = lazy(() =>
  import("@/components/im/ProfileEditor").then((m) => ({ default: m.ProfileEditor })),
);
const StudentOverview = lazy(() =>
  import("@/components/im/StudentOverview").then((m) => ({ default: m.StudentOverview })),
);
const StudentDashboard = lazy(() =>
  import("@/components/im/StudentDashboard").then((m) => ({ default: m.StudentDashboard })),
);
const StudentCompetencies = lazy(() =>
  import("@/components/im/StudentCompetencies").then((m) => ({ default: m.StudentCompetencies })),
);
const RequirementWorkspace = lazy(() =>
  import("@/components/im/RequirementWorkspace").then((m) => ({ default: m.RequirementWorkspace })),
);
const NotificationList = lazy(() =>
  import("@/components/im/NotificationList").then((m) => ({ default: m.NotificationList })),
);
const MonitoringWorkspace = lazy(() =>
  import("@/components/im/MonitoringWorkspace").then((m) => ({ default: m.MonitoringWorkspace })),
);

function StudentSectionBody({ section }: { section: string }) {
  switch (section) {
    case "inbox":
      return <ChatWorkspace />;
    case "":
      return <StudentDashboard />;
    case "internship":
      return (
        <>
          <StudentInCampusTraining />
          <StudentPlaceProposals />
          <MonitoringWorkspace />
        </>
      );
    case "profile":
      return <ProfileEditor role="student" />;
    case "competencies":
      return <StudentCompetencies />;
    case "opportunities":
      return (
        <>
          <StudentOverview opportunities />
          <p className="mt-6 rounded-xl border bg-card p-4 text-sm">
            Cannot find the company you want?{" "}
            <a className="font-semibold text-brand hover:underline" href="/student/internship">
              Propose a place
            </a>{" "}
            in My Internship. Your coordinator will review it.
          </p>
        </>
      );
    case "recommendations":
      return <StudentOverview recommendations />;
    case "requirements":
      return <RequirementWorkspace />;
    case "notifications":
      return <NotificationList />;
    case "map":
      return (
        <>
          <PageHeader title="Accessibility map" />
          <AccessibilityMap />
        </>
      );
    default:
      return <PageHeader title="Not found" subtitle="This student page does not exist." />;
  }
}

export function StudentSection(props: { section: string }) {
  return (
    <Suspense fallback={<LoadingBlock label="Loading…" />}>
      <StudentSectionBody {...props} />
    </Suspense>
  );
}
