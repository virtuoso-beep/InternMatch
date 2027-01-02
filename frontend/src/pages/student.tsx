import { LoadingBlock } from "@/components/im/ds";
import { lazy, Suspense } from "react";
import { PageHeader } from "@/components/im/ui";

// Each screen's code is loaded only when that screen is opened (faster first load).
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
const StudentInternship = lazy(() =>
  import("@/components/im/StudentInternship").then((m) => ({ default: m.StudentInternship })),
);
const StudentOpenings = lazy(() =>
  import("@/components/im/StudentOpenings").then((m) => ({ default: m.StudentOpenings })),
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

function StudentSectionBody({ section }: { section: string }) {
  switch (section) {
    case "inbox":
      return <ChatWorkspace />;
    case "":
      return <StudentDashboard />;
    case "internship":
      return <StudentInternship />;
    case "profile":
      return <ProfileEditor role="student" />;
    case "competencies":
      return <StudentCompetencies />;
    case "opportunities":
      return <StudentOpenings />;
    case "recommendations":
      return <StudentOverview recommendations />;
    case "requirements":
      return <RequirementWorkspace />;
    case "notifications":
      return <NotificationList />;
    case "map":
      return (
        <>
          <PageHeader title="Map" subtitle="Companies near you." />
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
